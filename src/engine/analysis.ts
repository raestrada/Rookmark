import { Chess } from 'chess.js'
import type { EngineEvaluation, EngineLine, GamePhase, MoveAnalysis, MoveTag } from '../types'
import type { GameReplay } from '../lib/pgn'
import type { StockfishEngine } from './stockfish'
import { detectOpening, type DetectedOpening } from './openings'
import type { HumanGameLens } from './humanLens'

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

export const STYLE_METRICS_VERSION = 2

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
  engineName?: string
  styleVersion?: number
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
  humanLens?: HumanGameLens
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

export type DisplayMoveCategory =
  'brilliant' | 'great' | 'book' | 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | 'unknown'

export const DISPLAY_MOVE_GLYPH: Record<DisplayMoveCategory, string> = {
  brilliant: '!!',
  great: '!',
  book: '📖',
  best: '★',
  good: '✓',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
  unknown: '·'
}

export function getDisplayMoveCategory(move: MoveAnalysis, bookPlies: number): DisplayMoveCategory {
  if (move.tags?.includes('brilliant')) return 'brilliant'
  if (move.ply <= bookPlies && move.classification !== 'blunder' && move.classification !== 'mistake') {
    return 'book'
  }
  if (
    move.classification === 'best' &&
    (move.secondBestGap ?? 0) >= 140 &&
    Math.abs(move.scoreBeforeWhite ?? 0) < 450
  ) {
    return 'great'
  }
  return move.classification
}

export function lineToCentipawns(line: EngineLine): number {
  if (line.scoreType === 'cp') return line.score
  if (line.score > 0) return 10_000 - Math.min(line.score, 100) * 10
  if (line.score < 0) return -10_000 + Math.min(Math.abs(line.score), 100) * 10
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
    const moves = Math.max(1, Math.round((10_000 - Math.abs(cpWhite)) / 10))
    return `${cpWhite > 0 ? '+' : '−'}M${moves}`
  }
  return `${cpWhite >= 0 ? '+' : '−'}${(Math.abs(cpWhite) / 100).toFixed(2)}`
}

export function evaluationBarPercent(cpWhite: number): number {
  // Lichess eval gauge: the same logistic win-probability curve used for
  // accuracy (Win% = 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1)).
  return winPercent(cpWhite)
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

function clampCpForAcpl(cp: number): number {
  return Math.max(-1_000, Math.min(1_000, cp))
}

export function moveAccuracyFromDrop(drop: number): number {
  if (!Number.isFinite(drop)) return 100
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, drop)) - 3.1669 + 1))
}

/**
 * Official Lichess Accuracy% formula:
 *   50% volatility-weighted mean + 50% harmonic mean of per-move accuracies.
 * Sliding volatility window over White's win% curve emphasizes critical positions
 * while rewarding steady technique via the harmonic mean.
 */
export function computeLichessAccuracy(
  subset: MoveAnalysis[],
  color: 'w' | 'b',
  contextMoves: MoveAnalysis[] = subset
): number {
  const valid = subset.filter((m) => m.color === color && m.scoreAfterWhite !== null)
  if (!valid.length) return 0

  const series = contextMoves.length ? contextMoves : subset
  const allWinPcts = series.map((m) => winPercent(m.scoreBeforeWhite))
  const last = series[series.length - 1]
  if (last?.scoreAfterWhite !== null && last?.scoreAfterWhite !== undefined) {
    allWinPcts.push(winPercent(last.scoreAfterWhite))
  }
  const plyToIndex = new Map<number, number>()
  series.forEach((m, idx) => plyToIndex.set(m.ply, idx))
  const winSize = Math.max(2, Math.min(8, Math.floor(series.length / 10)))

  let weightedSum = 0
  let weightTotal = 0
  let invAccSum = 0

  for (let i = 0; i < valid.length; i += 1) {
    const move = valid[i]
    const acc = moveAccuracyFromDrop(move.winPercentDrop ?? 0)
    const idx = plyToIndex.get(move.ply) ?? i
    const start = Math.max(0, idx - Math.floor(winSize / 2))
    const end = Math.min(allWinPcts.length, start + winSize)
    const window = allWinPcts.slice(start, end)
    let vol = 0.5
    if (window.length >= 2) {
      const mean = window.reduce((s, v) => s + v, 0) / window.length
      const variance = window.reduce((s, v) => s + (v - mean) ** 2, 0) / window.length
      vol = Math.sqrt(variance)
    }
    const weight = Math.max(0.5, Math.min(12, vol))
    weightedSum += acc * weight
    weightTotal += weight
    invAccSum += 1 / Math.max(1, acc)
  }

  const weightedMean = weightTotal > 0 ? weightedSum / weightTotal : 0
  const harmonicMean = valid.length / Math.max(1e-9, invAccSum)
  return Math.max(0, Math.min(100, (weightedMean + harmonicMean) / 2))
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
      (totalNonPawn <= 24 ||
        (mat.queens === 0 && totalNonPawn <= 30) ||
        (mat.whiteNonPawn <= 12 && mat.blackNonPawn <= 12))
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

const DISPUTED_EVAL_CAP = 450

function isQuietSan(san: string | null | undefined): boolean {
  if (!san) return false
  return !san.includes('x') && !san.includes('+') && !san.includes('#')
}

function isLuftOrCastleSan(san: string | null | undefined, color: 'w' | 'b'): boolean {
  if (!san) return false
  if (san === 'O-O' || san === 'O-O-O') return true
  if (color === 'w') return san === 'h3' || san === 'a3' || san === 'Kh1' || san === 'Kh2'
  return san === 'h6' || san === 'a6' || san === 'Kh8' || san === 'Kh7'
}

/**
 * Unbiased tactical opportunity detector: determined strictly by the position
 * before the move (disputed evaluation + sharp gap or forcing best move),
 * independent of whether the player found or missed the tactic.
 */
function isTacticalOpportunity(move: MoveAnalysis, secondBestGap: number | null): boolean {
  if (Math.abs(move.scoreBeforeWhite ?? 0) >= DISPUTED_EVAL_CAP) return false
  if (secondBestGap === null) return false
  if (secondBestGap >= 140) return true
  const bestSan = move.bestMoveSan ?? ''
  const bestForcing = bestSan.includes('x') || bestSan.includes('+') || bestSan.includes('#')
  return bestForcing && secondBestGap >= 90
}

/**
 * Unbiased prophylaxis/defense opportunity detector: determined by the position
 * before the move (defending under pressure or needing a preventive quiet move),
 * capturing both accurate defenses and missed threats without survivorship bias.
 */
function isProphylaxisOrDefenseOpportunity(move: MoveAnalysis, secondBestGap: number | null): boolean {
  if (Math.abs(move.scoreBeforeWhite ?? 0) >= DISPUTED_EVAL_CAP) return false
  const moverBefore = move.color === 'w' ? (move.scoreBeforeWhite ?? 0) : -(move.scoreBeforeWhite ?? 0)
  // 1. Defending under real opponent pressure (-400 to -40 cp)
  if (moverBefore <= -40 && moverBefore >= -400) return true
  // 2. Preventive / prophylactic quiet move required in balanced or slightly better position
  if (moverBefore > -40 && moverBefore <= 250) {
    const bestSan = move.bestMoveSan ?? ''
    if (isQuietSan(bestSan) && ((secondBestGap ?? 0) >= 60 || isLuftOrCastleSan(bestSan, move.color))) {
      return true
    }
  }
  return false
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
  const moverScoreAfter =
    move.scoreAfterWhite !== null
      ? move.color === 'w'
        ? move.scoreAfterWhite
        : -move.scoreAfterWhite
      : moverScoreBefore
  const drop = move.winPercentDrop ?? 0

  // Material change on the move + whether the moved piece is left en prise / sacrificed
  const matBefore = materialSummary(fenBefore)
  const matAfter = materialSummary(fenAfter)
  const ownMatDiff =
    move.color === 'w' ? matAfter.whiteTotal - matBefore.whiteTotal : matAfter.blackTotal - matBefore.blackTotal
  const oppMatDiff =
    move.color === 'w' ? matAfter.blackTotal - matBefore.blackTotal : matAfter.whiteTotal - matBefore.whiteTotal

  // Check if moved piece is attacked by opponent after the move without equal capture
  let isSacrifice = false
  if (drop <= 3 && moverScoreAfter >= -80) {
    try {
      const afterBoard = new Chess(fenAfter)
      const movedPiece = afterBoard.get(toSquare as Parameters<Chess['get']>[0])
      const movedVal = movedPiece ? (PIECE_VALUES[movedPiece.type] ?? 0) : 0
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
      (secondBestGap !== null &&
        secondBestGap >= 180 &&
        moverScoreBefore < 500 &&
        moverScoreAfter >= 100 &&
        (isCapture || isCheck || isSacrifice)))
  ) {
    tags.push('brilliant')
  }

  // Tactical: disputed sharp position or forcing best move (unbiased: includes missed tactics too)
  if (isTacticalOpportunity(move, secondBestGap)) {
    tags.push('tactical')
  }

  // Aggressive: checks, sacrifices, captures or advances into opponent territory
  if (
    isCheck ||
    isSacrifice ||
    (isCapture && isInEnemyHalf(toSquare, move.color)) ||
    (!isCastle && isInEnemyHalf(toSquare, move.color) && !move.san.startsWith('K'))
  ) {
    tags.push('aggressive')
  }

  // Prophylactic / preventive quiet move executed accurately
  const isQuietGood =
    !isCapture && !isCheck && drop <= 2.5 && (move.classification === 'best' || move.classification === 'good')
  if (isQuietGood && isProphylaxisOrDefenseOpportunity(move, secondBestGap)) {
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
    const acpl = subset.reduce((s, m) => s + (m.centipawnLoss ?? 0), 0) / subset.length
    return {
      moves: subset.length,
      accuracy: Math.round(computeLichessAccuracy(subset, color, moves) * 10) / 10,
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

function buildStyleMetrics(moves: MoveAnalysis[], color: 'w' | 'b', _phases: PhaseBreakdown): StyleMetrics {
  const sideMoves = moves.filter((m) => m.color === color)
  const total = sideMoves.length || 1
  const disputedMoves = sideMoves.filter((m) => Math.abs(m.scoreBeforeWhite ?? 0) < DISPUTED_EVAL_CAP)

  const tacticalMoves = disputedMoves.filter((m) => isTacticalOpportunity(m, m.secondBestGap ?? null))
  const positionalDisputed = disputedMoves.filter((m) => !isTacticalOpportunity(m, m.secondBestGap ?? null))
  const positionalMoves = positionalDisputed.length
    ? positionalDisputed
    : sideMoves.filter((m) => !isTacticalOpportunity(m, m.secondBestGap ?? null))
  const prophylaxisOpportunities = disputedMoves.filter((m) =>
    isProphylaxisOrDefenseOpportunity(m, m.secondBestGap ?? null)
  )
  const endgameDisputed = disputedMoves.filter((m) => m.phase === 'endgame')

  const aggressiveMoves = sideMoves.filter((m) => m.tags?.includes('aggressive'))
  const prophylacticMoves = sideMoves.filter((m) => m.tags?.includes('prophylactic'))
  const brilliantMoves = sideMoves.filter((m) => m.tags?.includes('brilliant')).length
  const sacrifices = sideMoves.filter((m) => m.tags?.includes('sacrifice')).length

  const accFor = (subset: MoveAnalysis[]): number | null => {
    if (!subset.some((m) => m.scoreAfterWhite !== null)) return null
    return Math.round(computeLichessAccuracy(subset, color, moves))
  }

  const aggressiveRatio = aggressiveMoves.length / total
  const checksBonus = sideMoves.filter((m) => m.san.includes('+') || m.san.includes('#')).length / total
  const aggressiveness = Math.max(
    0,
    Math.min(100, Math.round((aggressiveRatio * 1.45 + checksBonus * 0.9 + (sacrifices / total) * 1.5) * 100))
  )

  return {
    tacticalScore: accFor(tacticalMoves),
    positionalScore: accFor(positionalMoves),
    aggressiveness,
    prophylaxisScore: accFor(prophylaxisOpportunities),
    endgameScore: endgameDisputed.length >= 2 ? accFor(endgameDisputed) : null,
    brilliantMoves,
    prophylacticMoves: prophylacticMoves.length,
    tacticalOpportunities: tacticalMoves.length,
    sacrifices
  }
}

export function buildMoveAnalysis(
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
  const best = Boolean(before?.bestMove && before.bestMove === move.uci)
  const clampedBefore = clampCpForAcpl(scoreBeforeWhite)
  const clampedAfter = scoreAfterWhite === null ? null : clampCpForAcpl(scoreAfterWhite)
  const rawLoss =
    best || clampedAfter === null ? 0 : move.color === 'w' ? clampedBefore - clampedAfter : clampedAfter - clampedBefore
  const centipawnLoss = best ? 0 : Math.max(0, Math.min(2_000, Math.round(rawLoss)))
  const winPercentDrop = best
    ? 0
    : scoreAfterWhite === null
      ? null
      : Math.max(
          0,
          Math.min(100, moverWinPercent(scoreBeforeWhite, move.color) - moverWinPercent(scoreAfterWhite, move.color))
        )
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
export function isAnalysisEnriched(analysis: FullGameAnalysis): boolean {
  return Boolean(
    analysis.styleVersion === STYLE_METRICS_VERSION &&
    analysis.opening !== undefined &&
    analysis.phaseStats &&
    analysis.style &&
    analysis.reachedPhase
  )
}

export function enrichGameAnalysis(replay: GameReplay, analysis: FullGameAnalysis): FullGameAnalysis {
  const needsStyleUpgrade = analysis.styleVersion !== STYLE_METRICS_VERSION
  if (isAnalysisEnriched(analysis)) {
    return analysis
  }
  const phaseInfo = detectGamePhases(replay.positions)
  const enrichedMoves = analysis.moves.map((m, idx) => {
    const phase = m.phase ?? phaseInfo.phases[idx] ?? 'opening'
    const tags =
      needsStyleUpgrade || !m.tags ? computeMoveTags(m, m.fenBefore, m.fenAfter, m.secondBestGap ?? null) : m.tags
    return { ...m, phase, tags }
  })
  const whitePhases = buildPhaseBreakdown(enrichedMoves, 'w')
  const blackPhases = buildPhaseBreakdown(enrichedMoves, 'b')
  return {
    ...analysis,
    styleVersion: STYLE_METRICS_VERSION,
    moves: enrichedMoves,
    opening:
      analysis.opening !== undefined
        ? analysis.opening
        : detectOpening(
            replay.moves.map((m) => m.san),
            replay.headers
          ),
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
    const evaluation = await engine.evaluate(fen, depth, 2)
    const line1 = evaluation.lines[0]
    const line2 = evaluation.lines[1]
    const secondBestGap = line1 && line2 ? Math.abs(lineToCentipawns(line1) - lineToCentipawns(line2)) : null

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

  return summarizeEvaluatedGame(replay, evaluations, depth, phaseInfo)
}

export function summarizeEvaluatedGame(
  replay: GameReplay,
  evaluations: Array<{ score: number; bestMove: string | null; secondBestGap: number | null }>,
  depth: number,
  phaseInfo = detectGamePhases(replay.positions)
): FullGameAnalysis {
  const moves: MoveAnalysis[] = replay.moves.map((_, index) =>
    buildMoveAnalysis(replay, evaluations, index, phaseInfo.phases[index] ?? 'opening')
  )

  const group = (color: 'w' | 'b') => moves.filter((move) => move.color === color)
  const ACPL = (color: 'w' | 'b') => {
    const groupMoves = group(color)
    if (!groupMoves.length) return 0
    return groupMoves.reduce((sum, move) => sum + (move.centipawnLoss ?? 0), 0) / groupMoves.length
  }
  const count = (color: 'w' | 'b', type: MoveAnalysis['classification']) =>
    group(color).filter((move) => move.classification === type).length
  const whiteAcpl = ACPL('w')
  const blackAcpl = ACPL('b')
  const keyMoment = [...moves].sort((a, b) => (b.winPercentDrop ?? 0) - (a.winPercentDrop ?? 0))[0] ?? null

  const opening = detectOpening(
    replay.moves.map((m) => m.san),
    replay.headers
  )
  const whitePhases = buildPhaseBreakdown(moves, 'w')
  const blackPhases = buildPhaseBreakdown(moves, 'b')

  return {
    moves,
    whiteAccuracy: computeLichessAccuracy(moves, 'w'),
    blackAccuracy: computeLichessAccuracy(moves, 'b'),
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
    engineName: 'Stockfish 19 NNUE',
    styleVersion: STYLE_METRICS_VERSION,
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
