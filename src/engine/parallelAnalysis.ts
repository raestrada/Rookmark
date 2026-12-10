import type { Game } from '../types'
import { buildReplay } from '../lib/pgn'
import { analyzeFullGame, type FullGameAnalysis } from './analysis'
import { StockfishEngine } from './stockfish'

export interface ParallelAnalysisProgress {
  completed: number
  total: number
  activeCount: number
  gameTitle: string | null
  ply: number
  totalPlies: number
  percent: number
}

export interface ParallelAnalysisResult {
  completed: number
  skipped: number
}

export interface RunParallelAnalysisParams {
  games: Game[]
  depth: number
  signal: AbortSignal
  onProgress?: (progress: ParallelAnalysisProgress) => void
  onResult: (game: Game, result: FullGameAnalysis) => Promise<void>
  concurrency?: number
}

export function defaultAnalysisConcurrency(): number {
  const cores =
    typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
      ? navigator.hardwareConcurrency
      : 4
  return Math.max(1, Math.min(4, Math.floor(cores / 2)))
}

/**
 * Runs independent games on a small pool of Stockfish workers. Each game is
 * still analyzed sequentially, so results are identical to a single-engine
 * run; only different games run at the same time. Results are handed to
 * `onResult` immediately, which persists them one by one.
 */
export async function runParallelAnalysis(
  params: RunParallelAnalysisParams
): Promise<ParallelAnalysisResult> {
  const { games, depth, signal } = params
  if (!games.length) return { completed: 0, skipped: 0 }

  const concurrency = Math.max(
    1,
    Math.min(params.concurrency ?? defaultAnalysisConcurrency(), games.length)
  )
  const engines = Array.from({ length: concurrency }, () => new StockfishEngine(0))
  const active = new Map<string, { title: string; ply: number; totalPlies: number }>()
  let nextIndex = 0
  let completed = 0
  let skipped = 0

  const emit = (gameTitle: string | null, ply = 0, totalPlies = 1) => {
    const activeFraction = [...active.values()].reduce(
      (sum, item) => sum + Math.min(1, item.ply / Math.max(1, item.totalPlies)),
      0
    )
    const percent = Math.min(
      100,
      Math.round(((completed + activeFraction) / Math.max(1, games.length)) * 100)
    )
    params.onProgress?.({
      completed,
      total: games.length,
      activeCount: active.size,
      gameTitle,
      ply,
      totalPlies,
      percent
    })
  }

  const onAbort = () => engines.forEach((engine) => engine.stop())
  signal.addEventListener('abort', onAbort)

  try {
    await Promise.all(engines.map((engine) => engine.init()))
    emit(null)

    const workers = engines.map(async (engine) => {
      while (!signal.aborted) {
        const index = nextIndex
        nextIndex += 1
        if (index >= games.length) break
        const game = games[index]
        let replay
        try {
          replay = buildReplay(game.pgn)
        } catch {
          skipped += 1
          completed += 1
          emit(`${game.white} vs ${game.black}`)
          continue
        }

        const title = `${game.white} vs ${game.black}`
        const totalPlies = Math.max(1, replay.positions.length)
        active.set(game.id, { title, ply: 0, totalPlies })
        emit(title, 0, totalPlies)

        try {
          const result = await analyzeFullGame(
            engine,
            replay,
            depth,
            (current, total) => {
              active.set(game.id, { title, ply: current, totalPlies: Math.max(1, total) })
              emit(title, current, Math.max(1, total))
            },
            () => signal.aborted
          )
          if (signal.aborted) break
          await params.onResult(game, result)
          completed += 1
        } catch (error) {
          if (signal.aborted || (error as Error)?.message === 'analysis-stopped') break
          console.error(error)
          skipped += 1
          completed += 1
        } finally {
          active.delete(game.id)
          emit(title)
        }
      }
    })

    await Promise.all(workers)
  } finally {
    signal.removeEventListener('abort', onAbort)
    engines.forEach((engine) => engine.destroy())
  }

  return { completed, skipped }
}
