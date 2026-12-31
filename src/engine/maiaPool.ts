import { MaiaEngine, type MaiaEngineStatus, type MaiaEvaluation, type MaiaSnapshot } from './maiaEngine'

export interface MaiaEngineLike {
  getSnapshot(): MaiaSnapshot
  subscribe(listener: (snap: MaiaSnapshot) => void): () => void
  init(): void
  download(): void
  evaluateBatch(
    items: Array<{ fen: string; eloSelf: number; eloOppo: number }>,
    chunkSize?: number
  ): Promise<MaiaEvaluation[]>
  destroy(): void
}

export function defaultMaiaConcurrency(): number {
  const cores =
    typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
      ? navigator.hardwareConcurrency
      : 4
  // Each Maia ONNX worker loads its own WASM session; keep a small memory-safe pool.
  return Math.max(1, Math.min(3, Math.floor(cores / 2)))
}

function waitForWorkerReady(engine: MaiaEngine, timeoutMs = 60_000): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let unsub: (() => void) | null = null
    const finish = (ready: boolean) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      unsub?.()
      resolve(ready)
    }
    unsub = engine.subscribe((snap) => {
      if (snap.status === 'ready') finish(true)
      else if (snap.status === 'no-cache' || snap.status === 'error') finish(false)
    })
    timer = setTimeout(() => finish(false), timeoutMs)
    const current = engine.getSnapshot()
    if (current.status === 'idle' || current.status === 'error') {
      engine.init()
    } else if (current.status === 'ready') {
      finish(true)
    } else if (current.status === 'no-cache') {
      finish(false)
    }
  })
}

/**
 * Runs several Maia-3 Web Workers in parallel. The primary engine owns the
 * model download/progress UI; the extra workers reuse the cached ONNX model
 * from IndexedDB and fall back cleanly to fewer workers if caching is blocked.
 */
export class MaiaEnginePool implements MaiaEngineLike {
  private readonly primary: MaiaEngine
  private secondaries: MaiaEngine[]
  private workers: MaiaEngine[] | null = null
  private workersPromise: Promise<MaiaEngine[]> | null = null
  private readonly idle: MaiaEngine[] = []
  private readonly waiters: Array<(engine: MaiaEngine) => void> = []
  private destroyed = false

  constructor(workerCount = defaultMaiaConcurrency()) {
    const count = Math.max(1, Math.floor(workerCount))
    this.primary = new MaiaEngine()
    // Extra workers stay loaded while the page is open so batch/progress resumes
    // do not need to re-read the 45 MB ONNX model from IndexedDB.
    this.secondaries = Array.from({ length: Math.max(0, count - 1) }, () => new MaiaEngine(0))
  }

  getSnapshot(): MaiaSnapshot {
    return this.primary.getSnapshot()
  }

  subscribe(listener: (snap: MaiaSnapshot) => void): () => void {
    return this.primary.subscribe(listener)
  }

  init(): void {
    this.primary.init()
  }

  download(): void {
    this.primary.download()
  }

  clearCache(): void {
    for (const engine of this.secondaries) engine.destroy()
    this.secondaries = []
    this.workers = null
    this.workersPromise = null
    this.idle.length = 0
    this.primary.clearCache()
  }

  private ensureWorkers(): Promise<MaiaEngine[]> {
    if (this.workers) return Promise.resolve(this.workers)
    if (this.workersPromise) return this.workersPromise
    this.workersPromise = (async () => {
      const ready: MaiaEngine[] = [this.primary]
      if (this.primary.getSnapshot().status === 'ready' && this.secondaries.length > 0) {
        const extra = await Promise.all(
          this.secondaries.map(async (engine) => {
            const ok = await waitForWorkerReady(engine)
            if (ok) return engine
            engine.destroy()
            return null
          })
        )
        for (const engine of extra) {
          if (engine) ready.push(engine)
        }
      }
      if (this.destroyed) {
        for (const engine of ready) engine.destroy()
        return [this.primary]
      }
      this.workers = ready
      this.idle.push(...ready)
      return ready
    })()
    return this.workersPromise
  }

  private acquire(workers: MaiaEngine[]): Promise<MaiaEngine> {
    const available = this.idle.pop()
    if (available) return Promise.resolve(available)
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        const index = this.waiters.indexOf(wrapped)
        if (index >= 0) this.waiters.splice(index, 1)
        resolve(workers[0])
      }, 30_000)
      const wrapped = (engine: MaiaEngine) => {
        clearTimeout(timeout)
        resolve(engine)
      }
      this.waiters.push(wrapped)
    })
  }

  private release(engine: MaiaEngine): void {
    const waiter = this.waiters.shift()
    if (waiter) waiter(engine)
    else this.idle.push(engine)
  }

  /** Reserves one worker for a whole game so N games can run concurrently. */
  async runExclusive<T>(task: (engine: MaiaEngine) => Promise<T>): Promise<T> {
    const workers = await this.ensureWorkers()
    const engine = await this.acquire(workers)
    try {
      return await task(engine)
    } finally {
      this.release(engine)
    }
  }

  async evaluateBatch(
    items: Array<{ fen: string; eloSelf: number; eloOppo: number }>,
    chunkSize = 20
  ): Promise<MaiaEvaluation[]> {
    if (items.length === 0) return []
    const workers = await this.ensureWorkers()
    const safeChunk = Math.max(1, Math.min(64, Math.floor(chunkSize)))
    if (workers.length === 1 || items.length <= 8) {
      return this.primary.evaluateBatch(items, safeChunk)
    }
    const targetChunk = Math.max(1, Math.min(safeChunk, Math.ceil(items.length / workers.length)))
    const chunks: Array<{ start: number; items: Array<{ fen: string; eloSelf: number; eloOppo: number }> }> = []
    for (let i = 0; i < items.length; i += targetChunk) {
      chunks.push({ start: i, items: items.slice(i, i + targetChunk) })
    }
    const results: MaiaEvaluation[] = new Array(items.length)
    let next = 0
    await Promise.all(
      workers.map(async (engine) => {
        while (true) {
          const index = next
          next += 1
          if (index >= chunks.length) break
          const chunk = chunks[index]
          const out = await engine.evaluateBatch(chunk.items, targetChunk)
          for (let j = 0; j < out.length; j += 1) {
            results[chunk.start + j] = out[j]
          }
        }
      })
    )
    return results
  }

  destroy(): void {
    this.destroyed = true
    this.waiters.splice(0).forEach((resolve) => resolve(this.primary))
    for (const engine of this.secondaries) engine.destroy()
    this.primary.destroy()
    this.workers = null
    this.workersPromise = null
    this.idle.length = 0
  }
}

export type { MaiaEngineStatus, MaiaEvaluation, MaiaSnapshot }
