import { Chess } from 'chess.js'
import type { EngineEvaluation, EngineLine, MoveAnalysis } from '../types'
import type { GameReplay } from '../lib/pgn'
import type { StockfishEngine } from './stockfish'

export interface FullGameAnalysis {
  moves: MoveAnalysis[]
  whiteAccuracy: number
  blackAccuracy: number
  whiteAcpl: number
  blackAcpl: number
  whiteBlunders: number
  blackBlunders: number
  whiteMistakes: number
  blackMistakes: number
  whiteInaccuracies: number
  blackInaccuracies: number
  keyMoment: MoveAnalysis | null
  depth: number
}

export type MoveClassification = MoveAnalysis['classification']

/**
 * Standard chess annotation glyphs. Kept textual on purpose: coaches and
 * strong players read `!`, `?!`, `?` and `??` faster than any icon set.
 */
export const MOVE_NOTATION: Record<MoveClassification, string> = {
  best: '!',
  good: '=',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
  unknown: '·'
}

export function lineToCentipawns(line: EngineLine): number {
  if (line.scoreType === 'cp') return line.score
  if (line.score > 0) return 10_000 - Math.min(line.score, 100) * 10
  if (line.score < 0) return -10_000 - Math.min(Math.abs(line.score), 100) * 10
  return 0
}

export function lineToWhite(line: EngineLine, fen: string): number {
  const turn = fen.split(' ')[1] === 'b' ? -1 : 1
  return lineToCentipawns(line) * turn
}

export function evaluationWhite(evaluation: EngineEvaluation, fen: string): number {
  const line = evaluation.lines[0]
  if (!line) return 0
  return lineToWhite(line, fen)
}

export function uciVariationToSan(fen: string, pv: string[], limit = 12): string[] {
  const chess = new Chess(fen)
  const moves: string[] = []
  for (const uci of pv.slice(0, limit)) {
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      })
      if (!move) break
      moves.push(move.san)
    } catch {
      break
    }
  }
  return moves
}

export function formatEvaluation(cpWhite: number): string {
  if (Math.abs(cpWhite) >= 9_000) {
    const plies = Math.round((10_000 - Math.abs(cpWhite)) / 10)
    return `${cpWhite > 0 ? '+' : '−'}M${Math.max(1, Math.ceil(plies / 2))}`
  }
  return `${cpWhite >= 0 ? '+' : '−'}${(Math.abs(cpWhite) / 100).toFixed(2)}`
}

/**
 * Share of the vertical evaluation bar occupied by White, from 0 to 100.
 * Uses a square-root scale capped at 20 pawns so ordinary advantages move the
 * bar clearly while completely lost positions still saturate at the ends.
 * Always measured from White's point of view; a flipped board only changes
 * which end of the bar is drawn at the bottom.
 */
export function evaluationBarPercent(cpWhite: number): number {
  if (Math.abs(cpWhite) >= 9_000) return cpWhite > 0 ? 99 : 1
  const curved = Math.sqrt(Math.min(Math.abs(cpWhite), 2_000) / 2_000)
  const share = 48 * curved
  return Math.max(2, Math.min(98, 50 + (cpWhite >= 0 ? share : -share)))
}

export function uciToSan(fen: string, uci: string | null): string | null {
  if (!uci) return null
  try {
    const chess = new Chess(fen)
    const from = uci.slice(0, 2)
    const to = uci.slice(2, 4)
    const promotion = uci[4]
    const move = chess.move({ from, to, ...(promotion ? { promotion } : {}) })
    return move?.san ?? null
  } catch {
    return null
  }
}

function winPercent(cpWhite: number): number {
  if (Math.abs(cpWhite) >= 9_000) return cpWhite > 0 ? 100 : 0
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cpWhite)) - 1)
}

function moverWinPercent(cpWhite: number, color: 'w' | 'b'): number {
  const white = winPercent(cpWhite)
  return color === 'w' ? white : 100 - white
}

function accuracyFromDrop(averageDrop: number): number {
  if (!Number.isFinite(averageDrop)) return 0
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * averageDrop) - 3.1669))
}

function classify(drop: number, best: boolean): MoveAnalysis['classification'] {
  if (best) return 'best'
  if (drop >= 20) return 'blunder'
  if (drop >= 10) return 'mistake'
  if (drop >= 5) return 'inaccuracy'
  return 'good'
}

function buildMoveAnalysis(
  replay: GameReplay,
  evaluations: Array<{ score: number; bestMove: string | null }>,
  index: number
): MoveAnalysis {
  const move = replay.moves[index]
  const before = evaluations[index]
  const after = evaluations[index + 1]
  const fenBefore = replay.positions[index]
  const scoreBeforeWhite = before?.score ?? 0
  const scoreAfterWhite = after?.score ?? null
  const rawLoss =
    scoreAfterWhite === null
      ? 0
      : move.color === 'w'
        ? scoreBeforeWhite - scoreAfterWhite
        : scoreAfterWhite - scoreBeforeWhite
  const centipawnLoss = Math.max(0, Math.min(2_000, Math.round(rawLoss)))
  const winPercentDrop =
    scoreAfterWhite === null
      ? null
      : Math.max(
          0,
          Math.min(
            100,
            moverWinPercent(scoreBeforeWhite, move.color) - moverWinPercent(scoreAfterWhite, move.color)
          )
        )
  const best = Boolean(before?.bestMove && before.bestMove === move.uci)
  return {
    ply: index + 1,
    moveNumber: Math.floor(index / 2) + 1,
    color: move.color,
    san: move.san,
    uci: move.uci,
    fenBefore,
    fenAfter: move.after,
    scoreBeforeWhite,
    scoreAfterWhite,
    bestMoveUci: before?.bestMove ?? null,
    bestMoveSan: uciToSan(fenBefore, before?.bestMove ?? null),
    centipawnLoss,
    winPercentDrop,
    classification: classify(winPercentDrop ?? 0, best)
  }
}

export async function analyzeFullGame(
  engine: StockfishEngine,
  replay: GameReplay,
  depth: number,
  onProgress: (current: number, total: number) => void,
  shouldStop: () => boolean,
  onMoveClassified?: (move: MoveAnalysis) => void
): Promise<FullGameAnalysis> {
  const evaluations: Array<{ score: number; bestMove: string | null }> = []
  const total = replay.positions.length

  for (let index = 0; index < total; index += 1) {
    if (shouldStop()) throw new Error('analysis-stopped')
    const evaluation = await engine.evaluate(replay.positions[index], depth)
    evaluations.push({
      score: evaluationWhite(evaluation, replay.positions[index]),
      bestMove: evaluation.bestMove
    })
    if (index > 0) onMoveClassified?.(buildMoveAnalysis(replay, evaluations, index - 1))
    onProgress(index + 1, total)
  }

  const moves: MoveAnalysis[] = replay.moves.map((_, index) => buildMoveAnalysis(replay, evaluations, index))

  const group = (color: 'w' | 'b') => moves.filter((move) => move.color === color)
  const ACPL = (color: 'w' | 'b') => {
    const groupMoves = group(color)
    if (!groupMoves.length) return 0
    return groupMoves.reduce((sum, move) => sum + (move.centipawnLoss ?? 0), 0) / groupMoves.length
  }
  const averageDrop = (color: 'w' | 'b') => {
    const groupMoves = group(color)
    if (!groupMoves.length) return 0
    return groupMoves.reduce((sum, move) => sum + (move.winPercentDrop ?? 0), 0) / groupMoves.length
  }
  const count = (color: 'w' | 'b', type: MoveAnalysis['classification']) =>
    group(color).filter((move) => move.classification === type).length
  const whiteAcpl = ACPL('w')
  const blackAcpl = ACPL('b')
  const keyMoment =
    [...moves].sort((a, b) => (b.winPercentDrop ?? 0) - (a.winPercentDrop ?? 0))[0] ?? null

  return {
    moves,
    whiteAccuracy: accuracyFromDrop(averageDrop('w')),
    blackAccuracy: accuracyFromDrop(averageDrop('b')),
    whiteAcpl,
    blackAcpl,
    whiteBlunders: count('w', 'blunder'),
    blackBlunders: count('b', 'blunder'),
    whiteMistakes: count('w', 'mistake'),
    blackMistakes: count('b', 'mistake'),
    whiteInaccuracies: count('w', 'inaccuracy'),
    blackInaccuracies: count('b', 'inaccuracy'),
    keyMoment,
    depth
  }
}
