/* eslint-disable no-undef */
/**
 * Optional Maia Neural Engine Web Worker (onnxruntime-web WASM + IndexedDB cache).
 * Loaded on demand only when the user enables Maia in the Live Match Simulator.
 */

const MAX_MEMORY_PAGES = 4096 // 256 MB cap to avoid mobile/iOS OOM
const NativeMemory = WebAssembly.Memory
WebAssembly.Memory = function Memory(descriptor) {
  return new NativeMemory(
    descriptor && descriptor.shared && descriptor.maximum > MAX_MEMORY_PAGES
      ? { ...descriptor, maximum: MAX_MEMORY_PAGES }
      : descriptor
  )
}
WebAssembly.Memory.prototype = NativeMemory.prototype

const ORT_CDN_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/'
const DB_NAME = 'RookmarkMaiaModels'
const STORE_NAME = 'models'
const MODEL_KEY = 'maia3-simplified-v1'

let ortLoaded = false
let session = null
let activeModelUrl = null
let activeModelVersion = null

function ensureOrt() {
  if (!ortLoaded) {
    importScripts(`${ORT_CDN_BASE}ort.wasm.min.js`)
    ort.env.wasm.wasmPaths = ORT_CDN_BASE
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    ortLoaded = true
  }
  return ort
}

function openModelDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
    request.onupgradeneeded = (event) => {
      const db = event.target.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
  })
}

async function getCachedModelBuffer(expectedUrl, expectedVersion) {
  const db = await openModelDb()
  const record = await new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME], 'readonly')
    const req = tx.objectStore(STORE_NAME).get(MODEL_KEY)
    req.onsuccess = () => resolve(req.result || null)
    req.onerror = () => reject(req.error)
  })
  db.close()

  if (!record) return null
  if (record.url !== expectedUrl || record.version !== expectedVersion) {
    await deleteCachedModel()
    return null
  }
  return record.data instanceof Blob ? await record.data.arrayBuffer() : record.data
}

function putRecord(db, record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME], 'readwrite')
    let reqErr = null
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(reqErr || tx.error)
    const req = tx.objectStore(STORE_NAME).put(record)
    req.onerror = () => {
      reqErr = req.error
    }
  })
}

async function saveCachedModel(url, version, arrayBuffer) {
  const db = await openModelDb()
  const base = {
    id: MODEL_KEY,
    url,
    version,
    timestamp: Date.now(),
    size: arrayBuffer.byteLength
  }
  try {
    await putRecord(db, { ...base, data: new Blob([arrayBuffer]) })
    db.close()
    return
  } catch {
    // Safari private mode can reject Blob in IndexedDB; store raw buffer instead
  }
  try {
    await putRecord(db, { ...base, data: arrayBuffer })
  } finally {
    db.close()
  }
}

async function deleteCachedModel() {
  const db = await openModelDb()
  await new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME], 'readwrite')
    const req = tx.objectStore(STORE_NAME).delete(MODEL_KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || req.error)
  })
  db.close()
}

async function initSessionFromBuffer(arrayBuffer) {
  const ORT = ensureOrt()
  if (session && typeof session.release === 'function') {
    await session.release().catch(() => undefined)
  }
  session = await ORT.InferenceSession.create(arrayBuffer, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'basic'
  })
}

self.onmessage = async (event) => {
  const msg = event.data
  try {
    switch (msg.type) {
      case 'init': {
        activeModelUrl = msg.modelUrl
        activeModelVersion = msg.modelVersion
        postMessage({ type: 'status', status: 'loading' })
        const cached = await getCachedModelBuffer(activeModelUrl, activeModelVersion)
        if (cached) {
          await initSessionFromBuffer(cached)
          postMessage({ type: 'status', status: 'ready' })
        } else {
          postMessage({ type: 'status', status: 'no-cache' })
        }
        break
      }

      case 'download': {
        if (msg.modelUrl) activeModelUrl = msg.modelUrl
        if (msg.modelVersion) activeModelVersion = msg.modelVersion
        postMessage({ type: 'status', status: 'downloading' })
        postMessage({ type: 'progress', progress: 0 })

        const res = await fetch(activeModelUrl, { cache: 'no-cache' })
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching Maia model`)

        let bytes
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader()
          const contentLen = res.headers.get('Content-Encoding')
            ? Number(msg.expectedBytes || 0)
            : Number(res.headers.get('Content-Length') || msg.expectedBytes || 0)
          let received = 0
          let lastPct = 0
          let lastAt = 0

          if (contentLen > 0) {
            let buffer = new Uint8Array(contentLen)
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              if (received + value.length > buffer.length) {
                const grown = new Uint8Array(Math.max(buffer.length * 2, received + value.length))
                grown.set(buffer.subarray(0, received))
                buffer = grown
              }
              buffer.set(value, received)
              received += value.length
              const pct = Math.min(99, Math.floor((received / contentLen) * 100))
              const now = Date.now()
              if (pct > lastPct && now - lastAt >= 200) {
                postMessage({ type: 'progress', progress: pct })
                lastPct = pct
                lastAt = now
              }
            }
            bytes = received === buffer.length ? buffer : buffer.slice(0, received)
          } else {
            const chunks = []
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              chunks.push(value)
              received += value.length
            }
            bytes = new Uint8Array(received)
            let offset = 0
            for (const chunk of chunks) {
              bytes.set(chunk, offset)
              offset += chunk.length
            }
            chunks.length = 0
          }
        } else {
          bytes = new Uint8Array(await res.arrayBuffer())
        }

        try {
          await saveCachedModel(activeModelUrl, activeModelVersion, bytes.buffer)
        } catch {
          // Non-fatal if browser denies IndexedDB quota; keep in memory for session
        }

        await initSessionFromBuffer(bytes.buffer)
        postMessage({ type: 'progress', progress: 100 })
        postMessage({ type: 'status', status: 'ready' })
        break
      }

      case 'clear-cache': {
        if (session && typeof session.release === 'function') {
          await session.release().catch(() => undefined)
        }
        session = null
        await deleteCachedModel().catch(() => undefined)
        postMessage({ type: 'progress', progress: 0 })
        postMessage({ type: 'status', status: 'no-cache' })
        break
      }

      case 'inference': {
        if (!session) {
          throw new Error('Maia model is not initialized')
        }
        const ORT = ensureOrt()
        const feeds = {
          tokens: new ORT.Tensor('float32', new Float32Array(msg.tokens), [1, 64, 12]),
          elo_self: new ORT.Tensor('float32', new Float32Array([msg.eloSelf]), [1]),
          elo_oppo: new ORT.Tensor('float32', new Float32Array([msg.eloOppo]), [1])
        }
        const out = await session.run(feeds)
        const logitsMove = new Float32Array(out.logits_move.data)
        const logitsValue = new Float32Array(out.logits_value.data)
        feeds.tokens?.dispose?.()
        feeds.elo_self?.dispose?.()
        feeds.elo_oppo?.dispose?.()
        out.logits_move?.dispose?.()
        out.logits_value?.dispose?.()
        postMessage(
          {
            type: 'inference-result',
            id: msg.id,
            logitsMove: logitsMove.buffer,
            logitsValue: logitsValue.buffer
          },
          [logitsMove.buffer, logitsValue.buffer]
        )
        break
      }

      case 'inference-batch': {
        if (!session) {
          throw new Error('Maia model is not initialized')
        }
        const batchSize = Number(msg.batchSize || 0)
        if (!Number.isInteger(batchSize) || batchSize <= 0) {
          throw new Error('Invalid Maia batchSize')
        }
        const ORT = ensureOrt()
        const feeds = {
          tokens: new ORT.Tensor('float32', new Float32Array(msg.tokens), [batchSize, 64, 12]),
          elo_self: new ORT.Tensor('float32', new Float32Array(msg.eloSelf), [batchSize]),
          elo_oppo: new ORT.Tensor('float32', new Float32Array(msg.eloOppo), [batchSize])
        }
        const out = await session.run(feeds)
        const logitsMove = new Float32Array(out.logits_move.data)
        const logitsValue = new Float32Array(out.logits_value.data)
        feeds.tokens?.dispose?.()
        feeds.elo_self?.dispose?.()
        feeds.elo_oppo?.dispose?.()
        out.logits_move?.dispose?.()
        out.logits_value?.dispose?.()
        postMessage(
          {
            type: 'inference-batch-result',
            id: msg.id,
            batchSize,
            logitsMove: logitsMove.buffer,
            logitsValue: logitsValue.buffer
          },
          [logitsMove.buffer, logitsValue.buffer]
        )
        break
      }
    }
  } catch (err) {
    postMessage({
      type: 'error',
      id: msg && msg.id ? msg.id : undefined,
      message: err instanceof Error ? err.message : String(err)
    })
  }
}
