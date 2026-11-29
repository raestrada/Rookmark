import { Chess } from 'chess.js'
import type { EngineEvaluation, EngineLine, GamePhase, MoveAnalysis, MoveTag } from '../types'
import type { GameReplay } from '../lib/pgn'
import type { StockfishEngine } from './stockfish'
import { detectOpening, type DetectedOpening } from './openings'

export interface PhaseMetrics {
  moves: number
  accuracy: number | null
  acpl: number | null
  blunders: number
  mistakes: number
}

export interface PhaseBreakdown {
  opening: PhaseMetrics
  middlegame: PhaseMetrics
  endgame: PhaseMetrics
}

export interface StyleMetrics {
  tacticalScore: number | null
  positionalScore: number | null
  aggressiveness: number
  prophylaxisScore: number | null
  endgameScore: number | null
  brilliantMoves: number
  prophylacticMoves: number
  tacticalOpportunities: number
  sacrifices: number
}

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
  opening?: DetectedOpening | null
  reachedPhase?: GamePhase
  phaseTransitions?: {
    middlegamePly: number | null
    endgamePly: number | null
  }
  phaseStats?: {
    white: PhaseBreakdown
    black: PhaseBreakdown
  }
  style?: {
    white: StyleMetrics
    black: StyleMetrics
  }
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

const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

function materialSummary(fen: string): {
  whiteNonPawn: number
  blackNonPawn: number
  whiteTotal: number
  blackTotal: number
  queens: number
  backRankUndeveloped: number
} {
  const placement = fen.split(' ')[0] ?? ''
  const ranks = placement.split('/')
  let whiteNonPawn = 0
  let blackNonPawn = 0
  let whiteTotal = 0
  let blackTotal = 0
  let queens = 0
  let backRankUndeveloped = 0

  ranks.forEach((rank, rIdx) => {
    for (const ch of rank) {
      if (ch >= '1' && ch <= '8') continue
      const lower = ch.toLowerCase()
      const val = PIECE_VALUES[lower] ?? 0
      const isWhite = ch === ch.toUpperCase()
      if (isWhite) {
        whiteTotal += val
        if (lower !== 'p') whiteNonPawn += val
        if (rIdx === 7 && (lower === 'n' || lower === 'b')) backRankUndeveloped += 1
      } else {
        blackTotal += val
        if (lower !== 'p') blackNonPawn += val
        if (rIdx === 0 && (lower === 'n' || lower === 'b')) backRankUndeveloped += 1
      }
      if (lower === 'q') queens += 1
    }
  })

  return { whiteNonPawn, blackNonPawn, whiteTotal, blackTotal, queens, backRankUndeveloped }
}

/**
 * Determine the phase of every ply in a game (opening -> middlegame -> endgame).
 * Monotonic: once a game enters middlegame or endgame it never reverts.
 */
export function detectGamePhases(positions: string[]): {
  phases: GamePhase[]
  reachedPhase: GamePhase
  middlegamePly: number | null
  endgamePly: number | null
} {
  const phases: GamePhase[] = []
  let current: GamePhase = 'opening'
  let middlegamePly: number | null = null
  let endgamePly: number | null = null

  for (let i = 0; i < Math.max(0, positions.length - 1); i += 1) {
    const ply = i + 1
    const mat = materialSummary(positions[i])
    const totalNonPawn = mat.whiteNonPawn + mat.blackNonPawn

    if (
      current !== 'endgame' &&
      (totalNonPawn <= 24 || (mat.queens === 0 && totalNonPawn <= 30) || (mat.whiteNonPawn <= 12 && mat.blackNonPawn <= 12))
    ) {
      current = 'endgame'
      endgamePly = ply
    } else if (
      current === 'opening' &&
      (ply >= 21 || totalNonPawn <= 54 || (ply >= 13 && mat.backRankUndeveloped <= 3))
    ) {
      current = 'middlegame'
      middlegamePly = ply
    }

    phases.push(current)
  }

  return {
    phases,
    reachedPhase: current,
    middlegamePly,
    endgamePly
  }
}

function isInEnemyHalf(square: string, color: 'w' | 'b'): boolean {
  const rank = Number(square[1])
  if (!Number.isFinite(rank)) return false
  return color === 'w' ? rank >= 5 : rank <= 4
}

function computeMoveTags(
  move: MoveAnalysis,
  fenBefore: string,
  fenAfter: string,
  secondBestGap: number | null
): MoveTag[] {
  const tags: MoveTag[] = []
  const isCapture = move.san.includes('x')
  const isCheck = move.san.includes('+') || move.san.includes('#')
  const isCastle = move.san === 'O-O' || move.san === 'O-O-O'
  const toSquare = move.uci.slice(2, 4)
  const moverScoreBefore = move.color === 'w' ? move.scoreBeforeWhite : -move.scoreBeforeWhite
  const moverScoreAfter = move.scoreAfterWhite !== null ? (move.color === 'w' ? move.scoreAfterWhite : -move.scoreAfterWhite) : moverScoreBefore
  const drop = move.winPercentDrop ?? 0

  // Material change on the move + whether the moved piece is left en prise / sacrificed
  const matBefore = materialSummary(fenBefore)
  const matAfter = materialSummary(fenAfter)
  const ownMatDiff =
    move.color === 'w'
      ? matAfter.whiteTotal - matBefore.whiteTotal
      : matAfter.blackTotal - matBefore.blackTotal
  const oppMatDiff =
    move.color === 'w'
      ? matAfter.blackTotal - matBefore.blackTotal
      : matAfter.whiteTotal - matBefore.whiteTotal

  // Check if moved piece is attacked by opponent after the move without equal capture
  let isSacrifice = false
  if (drop <= 3 && moverScoreAfter >= -80) {
    try {
      const afterBoard = new Chess(fenAfter)
      const movedPiece = afterBoard.get(toSquare as Parameters<Chess['get']>[0])
      const movedVal = movedPiece ? PIECE_VALUES[movedPiece.type] ?? 0 : 0
      if (movedVal >= 3) {
        const oppMoves = afterBoard.moves({ verbose: true })
        const canCaptureMoved = oppMoves.some((m) => m.to === toSquare)
        const capturedVal = Math.abs(oppMatDiff)
        if (canCaptureMoved && movedVal - capturedVal >= 2 && ownMatDiff <= 0) {
          isSacrifice = true
        }
      }
    } catch {
      // Ignore invalid FEN edge cases
    }
  }

  if (isSacrifice) tags.push('sacrifice')

  // Brilliant (!!): sound sacrifice OR only-move winning tactic (large 2nd-best gap) with near-zero drop
  if (
    drop <= 1.5 &&
    (move.classification === 'best' || (move.centipawnLoss ?? 999) <= 15) &&
    ((isSacrifice && moverScoreAfter >= -50) ||
      (secondBestGap !== null && secondBestGap >= 180 && moverScoreBefore < 500 && moverScoreAfter >= 100 && (isCapture || isCheck || isSacrifice)))
  ) {
    tags.push('brilliant')
  }

  // Tactical: sharp position (high 2nd-best gap) or forcing move with significant stakes
  if ((secondBestGap !== null && secondBestGap >= 140) || isCheck || isSacrifice) {
    tags.push('tactical')
  }

  // Aggressive: checks, sacrifices, captures or advances into opponent territory
  if (isCheck || isSacrifice || (isCapture && isInEnemyHalf(toSquare, move.color)) || (!isCastle && isInEnemyHalf(toSquare, move.color) && !move.san.startsWith('K'))) {
    tags.push('aggressive')
  }

  // Prophylactic / preventive quiet move: castling, luft (h3/a3/h6/a6), or accurate quiet move under pressure
  const isLuft =
    (move.color === 'w' && (move.san === 'h3' || move.san === 'a3' || move.san === 'Kh1' || move.san === 'Kh2')) ||
    (move.color === 'b' && (move.san === 'h6' || move.san === 'a6' || move.san === 'Kh8' || move.san === 'Kh7'))
  const isQuietGood = !isCapture && !isCheck && drop <= 2.5 && (move.classification === 'best' || move.classification === 'good')
  if (isQuietGood && (isCastle || isLuft || (moverScoreBefore <= 80 && moverScoreBefore >= -300 && !isInEnemyHalf(toSquare, move.color)))) {
    tags.push('prophylactic')
  }

  return tags
}

function buildPhaseBreakdown(moves: MoveAnalysis[], color: 'w' | 'b'): PhaseBreakdown {
  const summarize = (phase: GamePhase): PhaseMetrics => {
    const subset = moves.filter((m) => m.color === color && m.phase === phase)
    if (!subset.length) {
      return { moves: 0, accuracy: null, acpl: null, blunders: 0, mistakes: 0 }
    }
    const avgDrop = subset.reduce((s, m) => s + (m.winPercentDrop ?? 0), 0) / subset.length
    const acpl = subset.reduce((s, m) => s + (m.centipawnLoss ?? 0), 0) / subset.length
    return {
      moves: subset.length,
      accuracy: Math.round(accuracyFromDrop(avgDrop) * 10) / 10,
      acpl: Math.round(acpl),
      blunders: subset.filter((m) => m.classification === 'blunder').length,
      mistakes: subset.filter((m) => m.classification === 'mistake').length
    }
  }
  return {
    opening: summarize('opening'),
    middlegame: summarize('middlegame'),
    endgame: summarize('endgame')
  }
}

function buildStyleMetrics(moves: MoveAnalysis[], color: 'w' | 'b', phases: PhaseBreakdown): StyleMetrics {
  const sideMoves = moves.filter((m) => m.color === color)
  const total = sideMoves.length || 1

  const tacticalMoves = sideMoves.filter((m) => m.tags?.includes('tactical'))
  const positionalMoves = sideMoves.filter((m) => !m.tags?.includes('tactical'))
  const aggressiveMoves = sideMoves.filter((m) => m.tags?.includes('aggressive'))
  const prophylacticMoves = sideMoves.filter((m) => m.tags?.includes('prophylactic'))
  const brilliantMoves = sideMoves.filter((m) => m.tags?.includes('brilliant')).length
  const sacrifices = sideMoves.filter((m) => m.tags?.includes('sacrifice')).length

  const accFor = (subset: MoveAnalysis[]): number | null => {
    if (!subset.length) return null
    const avgDrop = subset.reduce((s, m) => s + (m.winPercentDrop ?? 0), 0) / subset.length
    return Math.round(accuracyFromDrop(avgDrop))
  }

  const aggressiveRatio = aggressiveMoves.length / total
  const checksBonus = sideMoves.filter((m) => m.san.includes('+') || m.san.includes('#')).length / total
  const aggressiveness = Math.max(0, Math.min(100, Math.round((aggressiveRatio * 1.45 + checksBonus * 0.9 + (sacrifices / total) * 1.5) * 100)))

  const prophylaxisRatio = prophylacticMoves.length / total
  const prophylaxisScore = prophylacticMoves.length
    ? Math.max(0, Math.min(100, Math.round(Math.min(1, prophylaxisRatio * 3.2) * (accFor(prophylacticMoves) ?? 75))))
    : 0

  return {
    tacticalScore: accFor(tacticalMoves),
    positionalScore: accFor(positionalMoves),
    aggressiveness,
    prophylaxisScore,
    endgameScore: phases.endgame.accuracy !== null ? Math.round(phases.endgame.accuracy) : null,
    brilliantMoves,
    prophylacticMoves: prophylacticMoves.length,
    tacticalOpportunities: tacticalMoves.length,
    sacrifices
  }
}

function buildMoveAnalysis(
  replay: GameReplay,
  evaluations: Array<{ score: number; bestMove: string | null; secondBestGap: number | null }>,
  index: number,
  phase: GamePhase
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
  const secondBestGap = before?.secondBestGap ?? null

  const base: MoveAnalysis = {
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
    classification: classify(winPercentDrop ?? 0, best),
    phase,
    secondBestGap
  }
  base.tags = computeMoveTags(base, fenBefore, move.after, secondBestGap)
  return base
}

/**
 * Enrich an older cached FullGameAnalysis (saved before phase/opening/style existed)
 * without re-running Stockfish.
 */
export function enrichGameAnalysis(replay: GameReplay, analysis: FullGameAnalysis): FullGameAnalysis {
  if (analysis.opening !== undefined && analysis.phaseStats && analysis.style && analysis.reachedPhase) {
    return analysis
  }
  const phaseInfo = detectGamePhases(replay.positions)
  const enrichedMoves = analysis.moves.map((m, idx) => {
    const phase = m.phase ?? phaseInfo.phases[idx] ?? 'opening'
    const tags = m.tags ?? computeMoveTags(m, m.fenBefore, m.fenAfter, m.secondBestGap ?? null)
    return { ...m, phase, tags }
  })
  const whitePhases = buildPhaseBreakdown(enrichedMoves, 'w')
  const blackPhases = buildPhaseBreakdown(enrichedMoves, 'b')
  return {
    ...analysis,
    moves: enrichedMoves,
    opening: analysis.opening !== undefined ? analysis.opening : detectOpening(replay.moves.map((m) => m.san), replay.headers),
    reachedPhase: phaseInfo.reachedPhase,
    phaseTransitions: {
      middlegamePly: phaseInfo.middlegamePly,
      endgamePly: phaseInfo.endgamePly
    },
    phaseStats: { white: whitePhases, black: blackPhases },
    style: {
      white: buildStyleMetrics(enrichedMoves, 'w', whitePhases),
      black: buildStyleMetrics(enrichedMoves, 'b', blackPhases)
    }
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
  const evaluations: Array<{ score: number; bestMove: string | null; secondBestGap: number | null }> = []
  const total = replay.positions.length
  const phaseInfo = detectGamePhases(replay.positions)

  for (let index = 0; index < total; index += 1) {
    if (shouldStop()) throw new Error('analysis-stopped')
    const fen = replay.positions[index]
    const evaluation = await engine.evaluate(fen, depth)
    const line1 = evaluation.lines[0]
    const line2 = evaluation.lines[1]
    const secondBestGap =
      line1 && line2 ? Math.abs(lineToCentipawns(line1) - lineToCentipawns(line2)) : null

    evaluations.push({
      score: evaluationWhite(evaluation, fen),
      bestMove: evaluation.bestMove,
      secondBestGap
    })
    if (index > 0) {
      const movePhase = phaseInfo.phases[index - 1] ?? 'opening'
      onMoveClassified?.(buildMoveAnalysis(replay, evaluations, index - 1, movePhase))
    }
    onProgress(index + 1, total)
  }

  const moves: MoveAnalysis[] = replay.moves.map((_, index) =>
    buildMoveAnalysis(replay, evaluations, index, phaseInfo.phases[index] ?? 'opening')
  )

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

  const opening = detectOpening(replay.moves.map((m) => m.san), replay.headers)
  const whitePhases = buildPhaseBreakdown(moves, 'w')
  const blackPhases = buildPhaseBreakdown(moves, 'b')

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
    depth,
    opening,
    reachedPhase: phaseInfo.reachedPhase,
    phaseTransitions: {
      middlegamePly: phaseInfo.middlegamePly,
      endgamePly: phaseInfo.endgamePly
    },
    phaseStats: { white: whitePhases, black: blackPhases },
    style: {
      white: buildStyleMetrics(moves, 'w', whitePhases),
      black: buildStyleMetrics(moves, 'b', blackPhases)
    }
  }
}
