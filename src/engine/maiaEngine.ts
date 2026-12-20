import { Chess } from 'chess.js'
import { asset } from '../lib/assets'

export const MAIA_MODEL_URL =
  'https://raw.githubusercontent.com/CSSLab/maia-platform-frontend/main/public/maia3/maia3_simplified.onnx'
export const MAIA_MODEL_VERSION = 'maia3-simplified-v1'
export const MAIA_EXPECTED_BYTES = 45_683_801
export const MAIA_MOVE_SPACE_SIZE = 4352

export type MaiaEngineStatus = 'idle' | 'loading' | 'no-cache' | 'downloading' | 'ready' | 'error'

export interface MaiaLegalCandidate {
  index: number
  uci: string
  san: string
  from: string
  to: string
  promotion?: string
}

export interface MaiaMoveProb extends MaiaLegalCandidate {
  prob: number
}

export interface MaiaEvaluation {
  moves: MaiaMoveProb[]
  /** Probabilities from White's point of view (summing to ~1.0). */
  wdlWhite: {
    whiteWin: number
    draw: number
    blackWin: number
  }
}

export interface MaiaSnapshot {
  status: MaiaEngineStatus
  progress: number
  error: string | null
}

const PIECE_CHANNELS = ['P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k'] as const
const PROMO_ORDER = ['q', 'r', 'b', 'n'] as const

export function mirrorSquare(square: string): string {
  if (square.length < 2) return square
  const file = square[0]
  const rank = Number(square[1])
  if (!Number.isFinite(rank) || rank < 1 || rank > 8) return square
  return `${file}${9 - rank}`
}

export function mirrorMoveUci(uci: string): string {
  if (uci.length < 4) return uci
  const promo = uci.length > 4 ? uci.slice(4) : ''
  return `${mirrorSquare(uci.slice(0, 2))}${mirrorSquare(uci.slice(2, 4))}${promo}`
}

function swapRankCase(rankStr: string): string {
  let out = ''
  for (const ch of rankStr) {
    if (ch >= 'A' && ch <= 'Z') out += ch.toLowerCase()
    else if (ch >= 'a' && ch <= 'z') out += ch.toUpperCase()
    else out += ch
  }
  return out
}

function swapCastling(castling: string): string {
  if (!castling || castling === '-') return '-'
  const hasK = castling.includes('K')
  const hasQ = castling.includes('Q')
  const hask = castling.includes('k')
  const hasq = castling.includes('q')
  let out = ''
  if (hask) out += 'K'
  if (hasq) out += 'Q'
  if (hasK) out += 'k'
  if (hasQ) out += 'q'
  return out || '-'
}

export function mirrorFen(fen: string): string {
  const parts = fen.trim().split(/\s+/)
  const [board, turn, castling = '-', ep = '-', half = '0', full = '1'] = parts
  const mirroredBoard = board.split('/').reverse().map(swapRankCase).join('/')
  const mirroredTurn = turn === 'w' ? 'b' : 'w'
  const mirroredCastling = swapCastling(castling)
  const mirroredEp = ep !== '-' ? mirrorSquare(ep) : '-'
  return `${mirroredBoard} ${mirroredTurn} ${mirroredCastling} ${mirroredEp} ${half} ${full}`
}

function squareToIndex(sq: string): number {
  const file = sq.charCodeAt(0) - 97
  const rank = Number(sq[1]) - 1
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return -1
  return rank * 8 + file
}

function indexToSquare(idx: number): string {
  const file = idx % 8
  const rank = Math.floor(idx / 8)
  return `${String.fromCharCode(97 + file)}${rank + 1}`
}

export function uciToMaiaIndex(uci: string): number | null {
  if (uci.length < 4) return null
  const fromStr = uci.slice(0, 2)
  const toStr = uci.slice(2, 4)
  const promo = uci[4]?.toLowerCase()

  if (promo) {
    const promoIdx = PROMO_ORDER.indexOf(promo as (typeof PROMO_ORDER)[number])
    if (promoIdx < 0) return null
    const fromFile = fromStr.charCodeAt(0) - 97
    const toFile = toStr.charCodeAt(0) - 97
    const fromRank = Number(fromStr[1])
    const toRank = Number(toStr[1])
    if (fromFile < 0 || fromFile > 7 || toFile < 0 || toFile > 7 || fromRank !== 7 || toRank !== 8) {
      return null
    }
    return 4096 + (fromFile * 8 + toFile) * 4 + promoIdx
  }

  const fromIdx = squareToIndex(fromStr)
  const toIdx = squareToIndex(toStr)
  if (fromIdx < 0 || toIdx < 0) return null
  return fromIdx * 64 + toIdx
}

export function maiaIndexToUci(index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index >= MAIA_MOVE_SPACE_SIZE) return null
  if (index < 4096) {
    const fromIdx = Math.floor(index / 64)
    const toIdx = index % 64
    return `${indexToSquare(fromIdx)}${indexToSquare(toIdx)}`
  }
  const rem = index - 4096
  const promoIdx = rem % 4
  const sqPair = Math.floor(rem / 4)
  const fromFile = Math.floor(sqPair / 8)
  const toFile = sqPair % 8
  return `${String.fromCharCode(97 + fromFile)}7${String.fromCharCode(97 + toFile)}8${PROMO_ORDER[promoIdx]}`
}

export function encodeFenToMaiaTokens(fen: string): {
  tokens: Float32Array
  isMirrored: boolean
  legalIndices: MaiaLegalCandidate[]
} {
  const realChess = new Chess(fen)
  const isMirrored = realChess.turn() === 'b'
  const canonicalFen = isMirrored ? mirrorFen(realChess.fen()) : realChess.fen()
  const piecePlacement = canonicalFen.split(' ')[0]

  const tokens = new Float32Array(64 * 12)
  const ranks = piecePlacement.split('/')
  for (let rank = 0; rank < 8; rank += 1) {
    const row = 7 - rank
    let file = 0
    for (const ch of ranks[rank]) {
      const code = ch.charCodeAt(0)
      if (code >= 49 && code <= 56) {
        file += code - 48
      } else {
        const pieceIdx = PIECE_CHANNELS.indexOf(ch as (typeof PIECE_CHANNELS)[number])
        if (pieceIdx >= 0) {
          const sq = row * 8 + file
          tokens[sq * 12 + pieceIdx] = 1.0
        }
        file += 1
      }
    }
  }

  const legalIndices: MaiaLegalCandidate[] = []
  for (const m of realChess.moves({ verbose: true })) {
    const realUci = `${m.from}${m.to}${m.promotion ?? ''}`
    const canonicalUci = isMirrored ? mirrorMoveUci(realUci) : realUci
    const idx = uciToMaiaIndex(canonicalUci)
    if (idx !== null) {
      legalIndices.push({
        index: idx,
        uci: realUci,
        san: m.san,
        from: m.from,
        to: m.to,
        ...(m.promotion ? { promotion: m.promotion } : {})
      })
    }
  }

  return { tokens, isMirrored, legalIndices }
}

export function decodeMaiaOutputs(
  logitsMove: Float32Array,
  logitsValue: Float32Array,
  legalIndices: MaiaLegalCandidate[],
  isMirrored: boolean
): MaiaEvaluation {
  // Masked softmax over legal move indices
  let maxMoveLogit = -Infinity
  for (const item of legalIndices) {
    const val = logitsMove[item.index] ?? -1e9
    if (val > maxMoveLogit) maxMoveLogit = val
  }

  const weights: number[] = []
  let weightSum = 0
  for (const item of legalIndices) {
    const raw = logitsMove[item.index] ?? -1e9
    const w = Math.exp(raw - maxMoveLogit)
    weights.push(w)
    weightSum += w
  }

  const moves: MaiaMoveProb[] = legalIndices
    .map((item, i) => ({
      ...item,
      prob: weightSum > 0 ? weights[i] / weightSum : 1 / Math.max(1, legalIndices.length)
    }))
    .sort((a, b) => b.prob - a.prob)

  // Softmax over logitsValue: [loss, draw, win] from side-to-move perspective
  const v0 = logitsValue[0] ?? 0
  const v1 = logitsValue[1] ?? 0
  const v2 = logitsValue[2] ?? 0
  const maxV = Math.max(v0, v1, v2)
  const e0 = Math.exp(v0 - maxV)
  const e1 = Math.exp(v1 - maxV)
  const e2 = Math.exp(v2 - maxV)
  const sumV = e0 + e1 + e2 || 1
  const pLoss = e0 / sumV
  const pDraw = e1 / sumV
  const pWin = e2 / sumV

  const wdlWhite = isMirrored
    ? { whiteWin: pLoss, draw: pDraw, blackWin: pWin }
    : { whiteWin: pWin, draw: pDraw, blackWin: pLoss }

  return { moves, wdlWhite }
}

export function decodeMaiaBatchOutputs(
  logitsMoveBatch: Float32Array,
  logitsValueBatch: Float32Array,
  encodedBatch: Array<{ isMirrored: boolean; legalIndices: MaiaLegalCandidate[] }>
): MaiaEvaluation[] {
  const results: MaiaEvaluation[] = []
  for (let i = 0; i < encodedBatch.length; i += 1) {
    const item = encodedBatch[i]
    if (item.legalIndices.length === 0) {
      results.push({ moves: [], wdlWhite: { whiteWin: 0, draw: 1, blackWin: 0 } })
      continue
    }
    const moveStart = i * MAIA_MOVE_SPACE_SIZE
    const valStart = i * 3
    const logitsMove = logitsMoveBatch.subarray(moveStart, moveStart + MAIA_MOVE_SPACE_SIZE)
    const logitsValue = logitsValueBatch.subarray(valStart, valStart + 3)
    results.push(decodeMaiaOutputs(logitsMove, logitsValue, item.legalIndices, item.isMirrored))
  }
  return results
}

interface PendingEval {
  resolve: (value: { logitsMove: Float32Array; logitsValue: Float32Array }) => void
  reject: (reason: Error) => void
}

export class MaiaEngine {
  private worker: Worker | null = null
  private snapshot: MaiaSnapshot = { status: 'idle', progress: 0, error: null }
  private listeners = new Set<(snap: MaiaSnapshot) => void>()
  private pending = new Map<number, PendingEval>()
  private queue: Promise<unknown> = Promise.resolve()
  private reqSeq = 0
  private destroyed = false
  private clearingCache = false
  private idleTimer: number | null = null
  private readonly idleTimeoutMs: number

  constructor(idleTimeoutMs = 90_000) {
    this.idleTimeoutMs = idleTimeoutMs
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleSuspend(): void {
    this.clearIdleTimer()
    if (this.idleTimeoutMs <= 0 || typeof window === 'undefined') return
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null
      if (this.pending.size > 0) return
      if (this.worker) {
        this.worker.terminate()
        this.worker = null
        this.updateSnapshot({ status: 'idle', progress: 0, error: null })
      }
    }, this.idleTimeoutMs)
  }

  getSnapshot(): MaiaSnapshot {
    return this.snapshot
  }

  subscribe(listener: (snap: MaiaSnapshot) => void): () => void {
    this.listeners.add(listener)
    listener(this.snapshot)
    return () => this.listeners.delete(listener)
  }

  private updateSnapshot(patch: Partial<MaiaSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) {
      listener(this.snapshot)
    }
  }

  private ensureWorker(): Worker {
    if (this.destroyed) throw new Error('maia-engine-destroyed')
    if (this.worker) return this.worker
    const worker = new Worker(asset('engine/maia.worker.js'))
    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as {
        type: string
        status?: MaiaEngineStatus
        progress?: number
        message?: string
        id?: number
        logitsMove?: ArrayBuffer
        logitsValue?: ArrayBuffer
      }
      if (msg.type === 'status' && msg.status) {
        this.updateSnapshot({
          status: msg.status,
          ...(msg.status === 'ready' ? { error: null, progress: 100 } : {})
        })
        if (msg.status === 'no-cache' && !this.pending.size && this.clearingCache) {
          this.clearingCache = false
          this.worker?.terminate()
          this.worker = null
          this.updateSnapshot({ status: 'idle', progress: 0, error: null })
        }
      } else if (msg.type === 'progress' && typeof msg.progress === 'number') {
        this.updateSnapshot({ progress: msg.progress })
      } else if (msg.type === 'error') {
        const message = msg.message || 'Maia worker error'
        if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id)!
          this.pending.delete(msg.id)
          entry.reject(new Error(message))
        } else {
          this.updateSnapshot({ status: 'error', error: message })
        }
      } else if (
        (msg.type === 'inference-result' || msg.type === 'inference-batch-result') &&
        typeof msg.id === 'number'
      ) {
        const entry = this.pending.get(msg.id)
        if (entry && msg.logitsMove && msg.logitsValue) {
          this.pending.delete(msg.id)
          entry.resolve({
            logitsMove: new Float32Array(msg.logitsMove),
            logitsValue: new Float32Array(msg.logitsValue)
          })
        }
      }
    }
    worker.onerror = (err) => {
      const message = err.message || 'Maia worker crashed'
      this.updateSnapshot({ status: 'error', error: message })
      for (const entry of this.pending.values()) {
        entry.reject(new Error(message))
      }
      this.pending.clear()
    }
    this.worker = worker
    return worker
  }

  init(): void {
    if (typeof Worker === 'undefined') {
      this.updateSnapshot({ status: 'error', error: 'Web Workers unavailable in this browser.' })
      return
    }
    this.destroyed = false
    this.clearIdleTimer()
    const worker = this.ensureWorker()
    if (this.snapshot.status !== 'idle' && this.snapshot.status !== 'error') return
    this.updateSnapshot({ status: 'loading', error: null })
    worker.postMessage({
      type: 'init',
      modelUrl: MAIA_MODEL_URL,
      modelVersion: MAIA_MODEL_VERSION
    })
  }

  download(): void {
    this.clearIdleTimer()
    const worker = this.ensureWorker()
    this.updateSnapshot({ status: 'downloading', progress: 0, error: null })
    worker.postMessage({
      type: 'download',
      modelUrl: MAIA_MODEL_URL,
      modelVersion: MAIA_MODEL_VERSION,
      expectedBytes: MAIA_EXPECTED_BYTES
    })
  }

  clearCache(): void {
    this.clearIdleTimer()
    if (!this.worker) return
    this.clearingCache = true
    this.worker.postMessage({ type: 'clear-cache' })
  }

  evaluate(fen: string, eloSelf: number, eloOppo: number): Promise<MaiaEvaluation> {
    this.clearIdleTimer()
    const task = this.queue.then(async () => {
      if (this.snapshot.status !== 'ready') {
        throw new Error('Maia model is not ready yet.')
      }
      const worker = this.ensureWorker()
      const { tokens, isMirrored, legalIndices } = encodeFenToMaiaTokens(fen)
      if (legalIndices.length === 0) {
        return { moves: [], wdlWhite: { whiteWin: 0, draw: 1, blackWin: 0 } }
      }
      const id = ++this.reqSeq
      const tokenCopy = tokens.slice()
      const raw = await new Promise<{ logitsMove: Float32Array; logitsValue: Float32Array }>((resolve, reject) => {
        this.pending.set(id, { resolve, reject })
        worker.postMessage(
          {
            type: 'inference',
            id,
            tokens: tokenCopy.buffer,
            eloSelf,
            eloOppo
          },
          [tokenCopy.buffer]
        )
      })
      this.scheduleIdleSuspend()
      return decodeMaiaOutputs(raw.logitsMove, raw.logitsValue, legalIndices, isMirrored)
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  evaluateBatch(
    items: Array<{ fen: string; eloSelf: number; eloOppo: number }>,
    chunkSize = 20
  ): Promise<MaiaEvaluation[]> {
    this.clearIdleTimer()
    const task = this.queue.then(async () => {
      if (items.length === 0) return []
      if (this.snapshot.status !== 'ready') {
        throw new Error('Maia model is not ready yet.')
      }
      const worker = this.ensureWorker()
      const safeChunk = Math.max(1, Math.min(64, Math.floor(chunkSize)))
      const results: MaiaEvaluation[] = new Array(items.length)
      const emptyEval: MaiaEvaluation = { moves: [], wdlWhite: { whiteWin: 0, draw: 1, blackWin: 0 } }

      const runnable: Array<{
        outIndex: number
        tokens: Float32Array
        isMirrored: boolean
        legalIndices: MaiaLegalCandidate[]
        eloSelf: number
        eloOppo: number
      }> = []

      for (let i = 0; i < items.length; i += 1) {
        const entry = items[i]
        const encoded = encodeFenToMaiaTokens(entry.fen)
        if (encoded.legalIndices.length === 0) {
          results[i] = emptyEval
        } else {
          runnable.push({
            outIndex: i,
            tokens: encoded.tokens,
            isMirrored: encoded.isMirrored,
            legalIndices: encoded.legalIndices,
            eloSelf: entry.eloSelf,
            eloOppo: entry.eloOppo
          })
        }
      }

      for (let start = 0; start < runnable.length; start += safeChunk) {
        const slice = runnable.slice(start, start + safeChunk)
        const bsz = slice.length
        const tokensPacked = new Float32Array(bsz * 64 * 12)
        const eloSelfPacked = new Float32Array(bsz)
        const eloOppoPacked = new Float32Array(bsz)

        for (let b = 0; b < bsz; b += 1) {
          tokensPacked.set(slice[b].tokens, b * 64 * 12)
          eloSelfPacked[b] = slice[b].eloSelf
          eloOppoPacked[b] = slice[b].eloOppo
        }

        const id = ++this.reqSeq
        const raw = await new Promise<{ logitsMove: Float32Array; logitsValue: Float32Array }>((resolve, reject) => {
          this.pending.set(id, { resolve, reject })
          worker.postMessage(
            {
              type: 'inference-batch',
              id,
              batchSize: bsz,
              tokens: tokensPacked.buffer,
              eloSelf: eloSelfPacked.buffer,
              eloOppo: eloOppoPacked.buffer
            },
            [tokensPacked.buffer, eloSelfPacked.buffer, eloOppoPacked.buffer]
          )
        })

        const decoded = decodeMaiaBatchOutputs(
          raw.logitsMove,
          raw.logitsValue,
          slice.map((s) => ({ isMirrored: s.isMirrored, legalIndices: s.legalIndices }))
        )
        for (let b = 0; b < bsz; b += 1) {
          results[slice[b].outIndex] = decoded[b]
        }
      }

      this.scheduleIdleSuspend()
      return results
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  destroy(): void {
    this.destroyed = true
    this.clearingCache = false
    this.clearIdleTimer()
    for (const entry of this.pending.values()) {
      entry.reject(new Error('maia-engine-destroyed'))
    }
    this.pending.clear()
    this.worker?.terminate()
    this.worker = null
    this.listeners.clear()
  }
}
