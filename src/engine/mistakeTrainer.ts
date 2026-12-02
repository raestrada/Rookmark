import type { FollowedPlayer, Game } from '../types'
import type { FullGameAnalysis } from './analysis'
import { detectGameAnomaly, detectPlayerSide, type PlayerSide } from './playerProfile'

export interface MistakePuzzle {
  id: string
  gameId: string
  event: string | null
  date: string | null
  opponent: string
  side: PlayerSide
  ply: number
  moveNumber: number
  fen: string
  playedSan: string
  playedUci: string
  bestMoveUci: string
  bestMoveSan: string | null
  classification: 'blunder' | 'mistake'
  centipawnLoss: number
  winPercentDrop: number
  scoreBeforeWhite: number
  scoreAfterWhite: number
}

export interface SrsProgressEntry {
  box: number // 0..5
  dueAt: string // ISO timestamp
  attempts: number
  solved: number
  streak: number
  lastResult: 'solved' | 'failed'
  updatedAt: string
}

export type SrsProgressMap = Record<string, SrsProgressEntry>

const BOX_INTERVAL_DAYS = [0, 1, 3, 7, 14, 30] as const

export function updateSrsEntry(
  prev: SrsProgressEntry | undefined,
  solved: boolean,
  now = new Date()
): SrsProgressEntry {
  const prevBox = prev?.box ?? 0
  const nextBox = solved ? Math.min(BOX_INTERVAL_DAYS.length - 1, prevBox + 1) : 0
  const days = BOX_INTERVAL_DAYS[nextBox]
  const due = new Date(now.getTime() + days * 24 * 60 * 60 * 1000)

  return {
    box: nextBox,
    dueAt: due.toISOString(),
    attempts: (prev?.attempts ?? 0) + 1,
    solved: (prev?.solved ?? 0) + (solved ? 1 : 0),
    streak: solved ? (prev?.streak ?? 0) + 1 : 0,
    lastResult: solved ? 'solved' : 'failed',
    updatedAt: now.toISOString()
  }
}

export function isPuzzleDue(entry: SrsProgressEntry | undefined, now = new Date()): boolean {
  if (!entry) return true
  const ts = Date.parse(entry.dueAt)
  if (!Number.isFinite(ts)) return true
  return ts <= now.getTime()
}

export function extractMistakePuzzles(
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>,
  games: Game[],
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>,
  options?: { minWinDrop?: number; maxPerGame?: number }
): MistakePuzzle[] {
  const minWinDrop = options?.minWinDrop ?? 12
  const maxPerGame = options?.maxPerGame ?? 5
  const puzzles: MistakePuzzle[] = []

  for (const game of games) {
    const cached = analyses.get(game.id)?.analysis
    if (!cached || !cached.moves.length) continue
    if (detectGameAnomaly(cached.moves.length)) continue

    const side = detectPlayerSide(player, game)
    if (!side) continue
    const opponent = side === 'w' ? game.black : game.white

    const gameCandidates: MistakePuzzle[] = []
    for (const move of cached.moves) {
      if (move.color !== side) continue
      if (move.classification !== 'blunder' && move.classification !== 'mistake') continue
      if (!move.bestMoveUci || move.bestMoveUci.length < 4 || !move.fenBefore) continue
      if (move.bestMoveUci.slice(0, 4) === move.uci.slice(0, 4)) continue
      const winDrop = move.winPercentDrop ?? 0
      const cpLoss = move.centipawnLoss ?? 0
      if (winDrop < minWinDrop && cpLoss < 150) continue

      gameCandidates.push({
        id: `${game.id}:${move.ply}`,
        gameId: game.id,
        event: game.event,
        date: game.date,
        opponent,
        side,
        ply: move.ply,
        moveNumber: move.moveNumber,
        fen: move.fenBefore,
        playedSan: move.san,
        playedUci: move.uci,
        bestMoveUci: move.bestMoveUci,
        bestMoveSan: move.bestMoveSan,
        classification: move.classification,
        centipawnLoss: Math.round(cpLoss),
        winPercentDrop: Math.round(winDrop * 10) / 10,
        scoreBeforeWhite: move.scoreBeforeWhite ?? 0,
        scoreAfterWhite: move.scoreAfterWhite ?? 0
      })
    }

    gameCandidates.sort((a, b) => b.winPercentDrop - a.winPercentDrop || b.centipawnLoss - a.centipawnLoss)
    puzzles.push(...gameCandidates.slice(0, maxPerGame))
  }

  return puzzles.sort(
    (a, b) =>
      (a.classification === 'blunder' ? 0 : 1) - (b.classification === 'blunder' ? 0 : 1) ||
      b.winPercentDrop - a.winPercentDrop ||
      b.centipawnLoss - a.centipawnLoss
  )
}

export function sortPuzzlesForTraining(
  puzzles: MistakePuzzle[],
  srs: SrsProgressMap,
  now = new Date()
): MistakePuzzle[] {
  const nowMs = now.getTime()
  const rankBucket = (p: MistakePuzzle): number => {
    const entry = srs[p.id]
    if (!entry) return 1 // New unseen puzzle
    const dueMs = Date.parse(entry.dueAt)
    if (!Number.isFinite(dueMs) || dueMs <= nowMs) {
      return entry.lastResult === 'failed' ? 0 : 1 // Failed due first, then due/new
    }
    return 2 // Scheduled for future
  }

  return [...puzzles].sort((a, b) => {
    const ba = rankBucket(a)
    const bb = rankBucket(b)
    if (ba !== bb) return ba - bb
    if (a.classification !== b.classification) return a.classification === 'blunder' ? -1 : 1
    return b.winPercentDrop - a.winPercentDrop
  })
}
