import { Chess } from 'chess.js'
import type { EngineEvaluation, EngineLine } from '../types'
import { asset } from '../lib/assets'

type MessageHandler = (line: string) => void

interface SearchAccumulator {
  lines: Map<number, EngineLine>
  exactByPv: Map<number, boolean>
  bestMove: string | null
  ponder: string | null
  depth: number
}

export class StockfishEngine {
  private worker: Worker | null = null
  private readyPromise: Promise<void> | null = null
  private handlers = new Set<MessageHandler>()
  private availableOptions = new Set<string>()
  private queue: Promise<unknown> = Promise.resolve()
  private search: SearchAccumulator | null = null
  private searchResolve: ((value: EngineEvaluation) => void) | null = null
  private searchReject: ((reason: Error) => void) | null = null
  private pendingStops = 0
  private initTimer: number | null = null
  private idleTimer: number | null = null
  private readonly idleTimeoutMs: number
  private destroyed = false
  private currentMultiPv = 3

  constructor(idleTimeoutMs = 60_000) {
    this.idleTimeoutMs = idleTimeoutMs
  }

  private scheduleIdleSuspend(): void {
    if (this.idleTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    if (this.idleTimeoutMs <= 0 || typeof window === 'undefined') return
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null
      if (this.search || this.searchReject) return
      if (this.worker) {
        this.worker.terminate()
        this.worker = null
        this.readyPromise = null
        this.currentMultiPv = 3
      }
    }, this.idleTimeoutMs)
  }

  private clearIdleSuspend(): void {
    if (this.idleTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  async init(): Promise<void> {
    if (this.destroyed) throw new Error('engine-destroyed')
    if (this.readyPromise) return this.readyPromise
    this.availableOptions.clear()
    this.readyPromise = new Promise<void>((resolve, reject) => {
      let settled = false
      const failInit = (err: Error) => {
        if (settled) return
        settled = true
        if (this.initTimer !== null) {
          window.clearTimeout(this.initTimer)
          this.initTimer = null
        }
        this.worker?.terminate()
        this.worker = null
        this.readyPromise = null
        reject(err)
      }

      try {
        // Use stockfish-19-lite-single.js directly as the Worker entrypoint so it
        // automatically resolves its sibling stockfish-19-lite-single.wasm relative URL.
        this.worker = new Worker(asset('engine/stockfish-19-lite-single.js'))
      } catch (error) {
        failInit(error instanceof Error ? error : new Error('worker'))
        return
      }

      this.initTimer = window.setTimeout(() => failInit(new Error('engine-timeout')), 20_000)
      let uciReady = false

      this.worker.onerror = (event) => {
        const err = new Error(event.message || 'engine-worker-error')
        if (!settled) {
          failInit(err)
          return
        }
        if (this.searchReject) {
          const rej = this.searchReject
          this.search = null
          this.searchResolve = null
          this.searchReject = null
          rej(err)
        }
      }

      this.worker.onmessage = (event: MessageEvent) => {
        const line = String(event.data)
        for (const handler of this.handlers) handler(line)
        if (line.startsWith('option name ')) {
          const optMatch = line.match(/^option name (.+?) type\b/)
          if (optMatch) this.availableOptions.add(optMatch[1].trim())
        } else if (line === 'uciok') {
          uciReady = true
          if (this.availableOptions.has('UCI_AnalyseMode')) {
            this.worker?.postMessage('setoption name UCI_AnalyseMode value true')
          }
          if (this.availableOptions.has('Contempt')) {
            this.worker?.postMessage('setoption name Contempt value 0')
          }
          if (this.availableOptions.has('Analysis Contempt')) {
            this.worker?.postMessage('setoption name Analysis Contempt value Off')
          }
          if (this.availableOptions.has('UCI_ShowWDL')) {
            this.worker?.postMessage('setoption name UCI_ShowWDL value true')
          }
          if (this.availableOptions.has('Hash')) {
            this.worker?.postMessage('setoption name Hash value 16')
          }
          this.worker?.postMessage('setoption name MultiPV value 3')
          this.worker?.postMessage('isready')
        } else if (line === 'readyok' && uciReady) {
          if (this.initTimer !== null) {
            window.clearTimeout(this.initTimer)
            this.initTimer = null
          }
          settled = true
          this.pendingStops = 0
          this.worker?.postMessage('ucinewgame')
          resolve()
        } else if (line.startsWith('bestmove')) {
          this.finishSearch(line)
        } else if (line.startsWith('info') && this.search && this.pendingStops === 0) {
          this.parseInfo(line, this.search)
        }
      }

      this.worker.postMessage('uci')
    })
    return this.readyPromise
  }

  onMessage(handler: MessageHandler): () => void {
    this.handlers.add(handler)
    return () => this.handlers.delete(handler)
  }

  private parseInfo(line: string, accumulator: SearchAccumulator): void {
    const depth = Number(line.match(/\bdepth (\d+)/)?.[1] ?? 0)
    const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1)
    const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)/)
    if (!scoreMatch) return

    const isBound = /\b(?:lowerbound|upperbound)\b/.test(line)
    const prev = accumulator.lines.get(multipv)
    const prevExact = accumulator.exactByPv.get(multipv) ?? false
    if (prev) {
      if (depth < prev.depth) return
      if (isBound && prevExact && depth === prev.depth) return
    }

    const pvMatch = line.match(/\bpv (.+)$/)
    const wdlMatch = line.match(/\bwdl (\d+) (\d+) (\d+)/)
    const lineData: EngineLine = {
      multipv,
      depth,
      scoreType: scoreMatch[1] as 'cp' | 'mate',
      score: Number(scoreMatch[2]),
      pv: pvMatch ? pvMatch[1].trim().split(/\s+/) : [],
      ...(wdlMatch
        ? { wdl: [Number(wdlMatch[1]), Number(wdlMatch[2]), Number(wdlMatch[3])] as [number, number, number] }
        : {})
    }
    accumulator.lines.set(multipv, lineData)
    accumulator.exactByPv.set(multipv, !isBound)
    accumulator.depth = Math.max(accumulator.depth, depth)
  }

  private finishSearch(line: string): void {
    if (this.pendingStops > 0) {
      this.pendingStops -= 1
      return
    }
    if (!this.search) return
    const parts = line.split(/\s+/)
    this.search.bestMove = parts[1] && parts[1] !== '(none)' ? parts[1] : null
    this.search.ponder = parts[3] && parts[2] === 'ponder' ? parts[3] : null
    const result: EngineEvaluation = {
      depth: this.search.depth,
      bestMove: this.search.bestMove,
      lines: [...this.search.lines.values()].sort((a, b) => a.multipv - b.multipv),
      ponder: this.search.ponder
    }
    const resolve = this.searchResolve
    this.search = null
    this.searchResolve = null
    this.searchReject = null
    this.scheduleIdleSuspend()
    resolve?.(result)
  }

  evaluate(fen: string, depth = 14, multiPv = 3): Promise<EngineEvaluation> {
    try {
      const chess = new Chess(fen)
      if (chess.isGameOver()) {
        const score = chess.isCheckmate() ? -1 : 0
        return Promise.resolve({
          depth: 0,
          bestMove: null,
          lines: [
            {
              multipv: 1,
              depth: 0,
              scoreType: chess.isCheckmate() ? 'mate' : 'cp',
              score,
              pv: []
            }
          ]
        })
      }
    } catch {
      // Let Stockfish report invalid FEN through its own error path.
    }

    const clampedMultiPv = Math.max(1, Math.min(10, Math.round(multiPv)))
    this.clearIdleSuspend()
    const run = async () => {
      await this.init()
      if (!this.worker) throw new Error('engine-not-ready')
      if (this.search) this.stop()
      if (clampedMultiPv !== this.currentMultiPv) {
        this.worker.postMessage(`setoption name MultiPV value ${clampedMultiPv}`)
        this.currentMultiPv = clampedMultiPv
      }
      return new Promise<EngineEvaluation>((resolve, reject) => {
        this.search = { lines: new Map(), exactByPv: new Map(), bestMove: null, ponder: null, depth: 0 }
        this.searchResolve = resolve
        this.searchReject = reject
        this.worker?.postMessage(`position fen ${fen}`)
        this.worker?.postMessage(`go depth ${Math.max(1, depth)}`)
      })
    }
    const task = this.queue.then(run)
    this.queue = task.catch(() => undefined)
    return task
  }

  stop(): void {
    if (this.search || this.searchReject) {
      this.pendingStops += 1
      this.worker?.postMessage('stop')
      const rej = this.searchReject
      this.search = null
      this.searchResolve = null
      this.searchReject = null
      rej?.(new Error('analysis-stopped'))
    }
  }

  destroy(): void {
    this.destroyed = true
    this.currentMultiPv = 3
    this.clearIdleSuspend()
    if (this.initTimer !== null) window.clearTimeout(this.initTimer)
    this.stop()
    this.worker?.terminate()
    this.worker = null
    this.readyPromise = null
  }
}
