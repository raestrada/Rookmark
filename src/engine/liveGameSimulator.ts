import { Chess, type Move } from 'chess.js'
import type { EngineEvaluation, EngineLine, FollowedPlayer, Game, GamePhase } from '../types'
import { formatEvaluation, lineToCentipawns, lineToWhite, type FullGameAnalysis } from './analysis'
import { CHESS_SCHOOL_INFO, classifyChessSchool, type ChessSchoolId } from './chessSchool'
import { otbToMaiaBlitzElo } from './humanCompass'
import type { BlunderAnatomy } from './humanLens'
import { buildPlayerOpeningTree, buildPlayerOpeningTreeAsync, type OpeningTreeNode } from './openingTree'
import type { ArchetypeId } from './playerArchetype'
import { buildPlayerCoachingProfile, detectGameAnomaly, type PlayerCoachingProfile } from './playerProfile'
import { normalizeFenKey } from './positionSearch'
import type { MaiaEvaluation } from './maiaEngine'
import { estimateCombinedElo, type PlayerFideProfile } from '../lib/fide'
import { START_FEN } from '../lib/utils'

export type TimeControlPresetId = 'classical' | 'rapid' | 'blitz'

export interface TimeControlPreset {
  id: TimeControlPresetId
  labelEs: string
  labelEn: string
  pgnHeader: string
  initialSec: number
  incrementSec: number
}

export const TIME_CONTROL_PRESETS: Record<TimeControlPresetId, TimeControlPreset> = {
  classical: {
    id: 'classical',
    labelEs: 'Clásico 90+30',
    labelEn: 'Classical 90+30',
    pgnHeader: '5400+30',
    initialSec: 5400,
    incrementSec: 30
  },
  rapid: {
    id: 'rapid',
    labelEs: 'Rápido 15+10',
    labelEn: 'Rapid 15+10',
    pgnHeader: '900+10',
    initialSec: 900,
    incrementSec: 10
  },
  blitz: {
    id: 'blitz',
    labelEs: 'Blitz 3+2',
    labelEn: 'Blitz 3+2',
    pgnHeader: '180+2',
    initialSec: 180,
    incrementSec: 2
  }
}

export interface BookMoveOption {
  san: string
  games: number
  scorePercent: number
}

export type MaiaCloneProfile = 'sparring' | 'calibrated'

export interface PlayerSimModel {
  id: string
  name: string
  side: 'w' | 'b'
  rating: number
  ceilingRating: number
  maiaElo: number
  maiaCeilingElo: number
  phaseAcpl: {
    opening: number
    middlegame: number
    endgame: number
  }
  blunderRate: number
  blunderAnatomy: BlunderAnatomy
  conversionRate: number | null
  needsConversionBrake: boolean
  humanRates: {
    mature: number
    creative: number
    venom: number
  }
  style: {
    aggressiveness: number
    tactical: number
    positional: number
    prophylaxis: number
    endgame: number
  }
  archetypeId: ArchetypeId
  archetypeLabel: string | null
  archetypeConfidence: 'high' | 'medium' | 'low'
  schoolId: ChessSchoolId
  schoolLabel: string | null
  analyzedGames: number
  bookPositions: number
  bookIndex: Map<string, BookMoveOption[]>
}

export interface PositionComplexity {
  score: number
  legalMoves: number
  captures: number
  checks: number
  sharpness: number
}

export interface MoveCandidateProb {
  uci: string
  san: string
  from: string
  to: string
  evalLabel: string
  winDrop: number
  prob: number
}

export type MoveSelectionSource = 'book' | 'maia' | 'boltzmann' | 'blunder'

export interface SelectedHumanMove {
  uci: string
  san: string
  from: string
  to: string
  promotion?: string
  source: MoveSelectionSource
  evalWhiteCp: number
  winPercentWhite: number
  complexity: PositionComplexity
  phase: GamePhase
  spentSeconds: number
  candidates: MoveCandidateProb[]
  reasonEs: string
  reasonEn: string
}

export interface MonteCarloProjection {
  whiteWinPct: number
  drawPct: number
  blackWinPct: number
  trials: number
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

/**
 * Invert Rookmark's calibrated ACPL->Elo curve (`3600 - 770 * ln(acpl / 10)`).
 */
export function acplFromElo(rating: number): number {
  return clamp(Math.round(10 * Math.exp((3600 - rating) / 770)), 14, 240)
}

/**
 * Standard Lichess / Maia-2 centipawn-to-win-probability sigmoid (White POV, 0..100).
 */
export function cpToWinPercent(cpWhite: number): number {
  const c = clamp(cpWhite, -2000, 2000)
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1)
}

function indexBookTree(root: OpeningTreeNode): Map<string, BookMoveOption[]> {
  const merged = new Map<string, Map<string, { san: string; games: number; weightedScore: number }>>()

  const walk = (node: OpeningTreeNode) => {
    if (node.children.length > 0) {
      const fenKey = normalizeFenKey(node.fen)
      let bucket = merged.get(fenKey)
      if (!bucket) {
        bucket = new Map()
        merged.set(fenKey, bucket)
      }
      for (const child of node.children) {
        const existing = bucket.get(child.san) ?? { san: child.san, games: 0, weightedScore: 0 }
        existing.games += child.games
        existing.weightedScore += child.games * child.scorePercent
        bucket.set(child.san, existing)
      }
      for (const child of node.children) {
        walk(child)
      }
    }
  }

  walk(root)

  const out = new Map<string, BookMoveOption[]>()
  for (const [fenKey, bucket] of merged.entries()) {
    const opts = [...bucket.values()]
      .map((item) => ({
        san: item.san,
        games: item.games,
        scorePercent: item.games > 0 ? Math.round(item.weightedScore / item.games) : 50
      }))
      .sort((a, b) => b.games - a.games || b.scorePercent - a.scorePercent)
    out.set(fenKey, opts)
  }
  return out
}

function assembleSimModelFromProfile(
  player: FollowedPlayer,
  profile: PlayerCoachingProfile,
  tree: OpeningTreeNode,
  fide: PlayerFideProfile | null,
  side: 'w' | 'b',
  isEs: boolean
): PlayerSimModel {
  const combined = estimateCombinedElo({
    stockfishElo: profile.estimatedElo,
    fideProfile: fide,
    averagePerformance: null
  }).elo
  const rating = combined ?? profile.humanLens?.otbEquivalentElo ?? profile.estimatedElo ?? 1450
  const ceilingRating = clamp(
    Math.round(Math.max(rating, profile.process.ceilingSfElo ?? 0, profile.humanLens?.otbCeilingElo ?? 0)),
    650,
    2850
  )
  const maiaElo = profile.humanLens?.maiaBlitzElo ?? otbToMaiaBlitzElo(rating, 'standard')
  const maiaCeilingElo = otbToMaiaBlitzElo(ceilingRating, 'standard')
  const baseAcpl = profile.overall.avgAcpl ?? acplFromElo(rating)

  const phaseAcpl = {
    opening:
      profile.phases.opening.gamesWithPhase >= 2 && profile.phases.opening.avgAcpl !== null
        ? clamp(profile.phases.opening.avgAcpl, 12, 240)
        : clamp(Math.round(baseAcpl * 0.78), 12, 220),
    middlegame:
      profile.phases.middlegame.gamesWithPhase >= 2 && profile.phases.middlegame.avgAcpl !== null
        ? clamp(profile.phases.middlegame.avgAcpl, 14, 240)
        : clamp(baseAcpl, 14, 240),
    endgame:
      profile.phases.endgame.gamesWithPhase >= 2 && profile.phases.endgame.avgAcpl !== null
        ? clamp(profile.phases.endgame.avgAcpl, 14, 250)
        : clamp(Math.round(baseAcpl * 1.08), 14, 250)
  }

  let validAnalyzedMoves = 0
  for (const g of profile.games) {
    if (!g.analyzed || detectGameAnomaly(g.plies)) continue
    validAnalyzedMoves += Math.max(1, Math.round((g.plies ?? 40) / 2))
  }
  const eloFallbackBlunderRate = clamp(0.11 - ((rating - 1000) / 1800) * 0.095, 0.01, 0.12)
  const blunderRate =
    validAnalyzedMoves >= 40 ? clamp(profile.totalBlunders / validAnalyzedMoves, 0.008, 0.14) : eloFallbackBlunderRate

  const bookIndex = indexBookTree(tree)

  const archetypeId: ArchetypeId = profile.archetype?.id ?? 'universal'
  const archetypeLabel = profile.archetype ? (isEs ? profile.archetype.nameEs : profile.archetype.nameEn) : null
  const schoolProfile = classifyChessSchool(profile)
  const schoolId: ChessSchoolId = schoolProfile?.primary ?? 'universal'
  const schoolLabel = schoolProfile ? (isEs ? CHESS_SCHOOL_INFO[schoolId].es : CHESS_SCHOOL_INFO[schoolId].en) : null
  const conversionRate = profile.process.conversionRate
  const needsConversionBrake = profile.process.advantagedGames >= 2 && (conversionRate ?? 100) < 65

  return {
    id: player.id,
    name: player.name,
    side,
    rating,
    ceilingRating,
    maiaElo,
    maiaCeilingElo,
    phaseAcpl,
    blunderRate,
    blunderAnatomy: profile.process.blunderAnatomy,
    conversionRate,
    needsConversionBrake,
    humanRates: {
      mature: profile.humanLens?.matureRate ?? 0,
      creative: profile.humanLens?.creativeRate ?? 0,
      venom: profile.humanLens?.venomRate ?? 0
    },
    style: {
      aggressiveness: profile.style.aggressiveness ?? 50,
      tactical: profile.style.tactical ?? 50,
      positional: profile.style.positional ?? 50,
      prophylaxis: profile.style.prophylaxis ?? 50,
      endgame: profile.style.endgame ?? 50
    },
    archetypeId,
    archetypeLabel,
    archetypeConfidence: profile.archetype?.confidence ?? 'low',
    schoolId,
    schoolLabel,
    analyzedGames: profile.analyzedGames,
    bookPositions: bookIndex.size,
    bookIndex
  }
}

export function buildPlayerSimModel(
  player: FollowedPlayer,
  games: Game[],
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>,
  fide: PlayerFideProfile | null,
  side: 'w' | 'b',
  isEs: boolean
): PlayerSimModel {
  const profile = buildPlayerCoachingProfile(player, games, analyses, {
    fideRating: fide?.standard ?? fide?.rapid ?? fide?.blitz ?? null
  })
  const tree = buildPlayerOpeningTree(player, games, side, 24)
  return assembleSimModelFromProfile(player, profile, tree, fide, side, isEs)
}

export async function buildPlayerSimModelPairAsync(
  player: FollowedPlayer,
  games: Game[],
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>,
  fide: PlayerFideProfile | null,
  isEs: boolean,
  options?: {
    signal?: AbortSignal
    onProgress?: (done: number, total: number) => void
  }
): Promise<{ w: PlayerSimModel; b: PlayerSimModel }> {
  const profile = buildPlayerCoachingProfile(player, games, analyses, {
    fideRating: fide?.standard ?? fide?.rapid ?? fide?.blitz ?? null
  })
  const totalSteps = Math.max(1, games.length * 2)
  const treeW = await buildPlayerOpeningTreeAsync(player, games, 'w', 24, {
    signal: options?.signal,
    onProgress: (done) => options?.onProgress?.(done, totalSteps)
  })
  const treeB = await buildPlayerOpeningTreeAsync(player, games, 'b', 24, {
    signal: options?.signal,
    onProgress: (done) => options?.onProgress?.(games.length + done, totalSteps)
  })
  return {
    w: assembleSimModelFromProfile(player, profile, treeW, fide, 'w', isEs),
    b: assembleSimModelFromProfile(player, profile, treeB, fide, 'b', isEs)
  }
}

export function detectCurrentPhase(chess: Chess, ply: number): GamePhase {
  let whiteNonPawn = 0
  let blackNonPawn = 0
  let queens = 0
  let backRankUndeveloped = 0
  const ranks = chess.fen().split(' ')[0].split('/')
  for (let rIdx = 0; rIdx < ranks.length; rIdx += 1) {
    for (const ch of ranks[rIdx]) {
      if (ch >= '1' && ch <= '8') continue
      const lower = ch.toLowerCase()
      if (lower === 'p' || lower === 'k') continue
      if (lower === 'q') queens += 1
      const val = lower === 'q' ? 9 : lower === 'r' ? 5 : 3
      const white = ch === ch.toUpperCase()
      if (white) {
        whiteNonPawn += val
        if (rIdx === 7 && (lower === 'n' || lower === 'b')) backRankUndeveloped += 1
      } else {
        blackNonPawn += val
        if (rIdx === 0 && (lower === 'n' || lower === 'b')) backRankUndeveloped += 1
      }
    }
  }
  const totalNonPawn = whiteNonPawn + blackNonPawn
  if (totalNonPawn <= 24 || (queens === 0 && totalNonPawn <= 30) || (whiteNonPawn <= 12 && blackNonPawn <= 12)) {
    return 'endgame'
  }
  if (ply >= 21 || totalNonPawn <= 54 || (ply >= 13 && backRankUndeveloped <= 3)) {
    return 'middlegame'
  }
  return 'opening'
}

export function computePositionComplexity(chess: Chess, topLines: EngineLine[]): PositionComplexity {
  const verbose = chess.moves({ verbose: true })
  const legalMoves = verbose.length
  let captures = 0
  let checks = 0
  for (const m of verbose) {
    if (m.captured) captures += 1
    if (m.san.includes('+') || m.san.includes('#')) checks += 1
  }
  let sharpness = 0
  if (topLines.length >= 2) {
    const c1 = lineToCentipawns(topLines[0])
    const c2 = lineToCentipawns(topLines[1])
    sharpness = clamp(Math.abs(c1 - c2) / 220, 0, 1)
  }
  const branchFactor = clamp(legalMoves / 48, 0, 1)
  const tensionFactor = legalMoves > 0 ? clamp((captures * 1.4 + checks * 2.2) / (legalMoves * 0.65), 0, 1) : 0
  const score = clamp(0.35 * branchFactor + 0.4 * tensionFactor + 0.25 * sharpness, 0, 1)
  return { score, legalMoves, captures, checks, sharpness }
}

function uciToMove(chess: Chess, uci: string): Move | null {
  if (!uci || uci.length < 4) return null
  const from = uci.slice(0, 2)
  const to = uci.slice(2, 4)
  const promotion = uci.length > 4 ? uci[4] : undefined
  const clone = new Chess(chess.fen())
  try {
    return clone.move({ from, to, ...(promotion ? { promotion } : {}) })
  } catch {
    return null
  }
}

function sampleWeighted<T>(items: Array<{ item: T; weight: number }>, rng: () => number): T {
  const total = items.reduce((s, e) => s + Math.max(0, e.weight), 0)
  if (total <= 0) return items[0].item
  let roll = rng() * total
  for (const entry of items) {
    roll -= Math.max(0, entry.weight)
    if (roll <= 0) return entry.item
  }
  return items[items.length - 1].item
}

/**
 * Computes contextual blunder probability using the player's empirical BlunderAnatomy
 * (by phase and game state), Regan-style positional difficulty, and time pressure.
 */
export function computeContextualBlunderProb(params: {
  model: PlayerSimModel
  phase: GamePhase
  moverCpBefore: number
  complexityScore: number
  maiaDifficulty: number
  timePressure: boolean
}): number {
  const { model, phase, moverCpBefore, complexityScore, maiaDifficulty, timePressure } = params
  const context: 'winning' | 'equal' | 'losing' =
    moverCpBefore >= 150 ? 'winning' : moverCpBefore >= -120 ? 'equal' : 'losing'

  let phaseMult = 1
  let ctxMult = 1
  const total = model.blunderAnatomy.total
  if (total >= 3) {
    phaseMult = clamp((model.blunderAnatomy.byPhase[phase] / total) * 3, 0.5, 1.85)
    ctxMult = clamp((model.blunderAnatomy.byContext[context] / total) * 3, 0.5, 1.9)
  }

  const difficultyScale = 0.65 + 0.75 * clamp(complexityScore, 0, 1) + 0.45 * clamp(maiaDifficulty, 0, 1)
  const clockScale = timePressure ? 1.45 : 1
  return clamp(model.blunderRate * phaseMult * ctxMult * difficultyScale * clockScale, 0.004, 0.28)
}

/**
 * Computes the effective Maia-3 query Elo for a given position and context.
 * In `calibrated` (M3d) mode, always returns the player's fixed P85 ceiling Elo.
 * In `sparring` mode, gently pulls query Elo from ceiling toward baseline Maia Elo
 * when entering empirical BlunderAnatomy vulnerabilities, conversion trouble, or time pressure.
 */
export function computeEffectiveMaiaQueryElo(params: {
  model: PlayerSimModel
  phase: GamePhase
  moverCpBefore: number
  timePressure: boolean
  maiaProfile?: MaiaCloneProfile
}): { queryElo: number; fragility: number } {
  const { model, phase, moverCpBefore, timePressure } = params
  const profile = params.maiaProfile ?? 'sparring'
  if (profile === 'calibrated') {
    return { queryElo: model.maiaCeilingElo, fragility: 0 }
  }

  const context: 'winning' | 'equal' | 'losing' =
    moverCpBefore >= 150 ? 'winning' : moverCpBefore >= -120 ? 'equal' : 'losing'

  let fragility = 0
  const total = model.blunderAnatomy.total
  if (total >= 3) {
    const phaseShare = model.blunderAnatomy.byPhase[phase] / total
    const ctxShare = model.blunderAnatomy.byContext[context] / total
    if (phaseShare > 0.4) {
      fragility += clamp((phaseShare - 0.35) * 1.1, 0, 0.45)
    }
    if (ctxShare > 0.4) {
      fragility += clamp((ctxShare - 0.35) * 1.1, 0, 0.45)
    }
  }
  if (moverCpBefore >= 150 && model.needsConversionBrake) {
    fragility += 0.35
  }
  if (timePressure) {
    fragility += 0.35
  }
  fragility = clamp(fragility, 0, 1)

  const span = Math.max(0, model.maiaCeilingElo - model.maiaElo)
  const drop = fragility * span + (timePressure && fragility >= 0.5 ? 60 : 0)
  const queryElo = clamp(Math.round(model.maiaCeilingElo - drop), 1100, 2600)
  return { queryElo, fragility }
}

function computeStyleMultiplier(move: Move, model: PlayerSimModel, opponentModel?: PlayerSimModel): number {
  let factor = 1
  const aggr = (model.style.aggressiveness - 50) / 50
  const tact = (model.style.tactical - 50) / 50
  const pos = (model.style.positional - 50) / 50
  const pro = (model.style.prophylaxis - 50) / 50
  const end = (model.style.endgame - 50) / 50
  const isCheck = move.san.includes('+') || move.san.includes('#')
  const isCapture = Boolean(move.captured)
  const isQuiet = !isCapture && !isCheck && !move.promotion

  if (isCheck) {
    factor += 0.2 * tact + 0.14 * aggr
  }
  if (isCapture) {
    factor += 0.16 * aggr + 0.11 * tact - 0.08 * pos
    if (move.piece === 'q' && move.captured === 'q') {
      const oppEnd = opponentModel?.style.endgame ?? 50
      const endEdge = (model.style.endgame - oppEnd) / 50
      factor += 0.22 * end + 0.14 * clamp(endEdge, -1, 1)
    }
  }
  if (move.san === 'O-O' || move.san === 'O-O-O') {
    factor += 0.16 * pos + 0.12 * pro
  }
  if (isQuiet) {
    factor += 0.12 * pro + 0.08 * pos
  }
  if (!isCapture && (move.piece === 'n' || move.piece === 'b')) {
    factor += 0.06 * pos
  }

  // Archetype & historical chess school bias
  if (model.archetypeId === 'attacker' || model.archetypeId === 'tactician') {
    if (isCheck || isCapture) factor += 0.12
  } else if (model.archetypeId === 'prophylactic') {
    if (isQuiet) factor += 0.12
  } else if (model.archetypeId === 'endgame_technician') {
    if (isCapture && move.captured === move.piece) factor += 0.12
  }

  if (model.schoolId === 'romantic' || model.schoolId === 'preclassical') {
    if (isCheck || isCapture) factor += 0.1
  } else if (model.schoolId === 'classical' || model.schoolId === 'hypermodern') {
    if (isQuiet) factor += 0.1
  } else if (model.schoolId === 'soviet') {
    if (isQuiet || isCheck) factor += 0.05
  }

  return clamp(factor, 0.52, 1.95)
}

function estimateThinkSeconds(
  phase: GamePhase,
  complexity: PositionComplexity,
  source: MoveSelectionSource,
  remainingClockSec: number,
  initialClockSec: number,
  rng: () => number
): number {
  if (source === 'book') {
    const base = initialClockSec >= 1800 ? 12 : initialClockSec >= 600 ? 4 : 1.5
    return Math.max(1, Math.round(base * (0.6 + 0.8 * rng())))
  }
  const phaseScale = phase === 'opening' ? 0.55 : phase === 'middlegame' ? 1.15 : 0.85
  const budget = Math.max(1.5, remainingClockSec / 28)
  const raw = budget * phaseScale * (0.45 + 1.1 * complexity.score) * (0.65 + 0.7 * rng())
  return Math.max(1, Math.min(Math.max(1, remainingClockSec * 0.25), Math.round(raw)))
}

export function selectHumanMove(params: {
  chess: Chess
  fen: string
  ply: number
  model: PlayerSimModel
  evaluation: EngineEvaluation
  remainingClockSec: number
  initialClockSec: number
  maia?: MaiaEvaluation | null
  opponentRating?: number
  opponentModel?: PlayerSimModel
  maiaMode?: boolean
  maiaProfile?: MaiaCloneProfile
  rng?: () => number
}): SelectedHumanMove {
  const { chess, fen, ply, model, evaluation, remainingClockSec, initialClockSec, maia, opponentModel } = params
  const maiaProfile: MaiaCloneProfile = params.maiaProfile ?? 'sparring'
  const rng = params.rng ?? Math.random
  const phase = detectCurrentPhase(chess, ply)
  const sortedLines = [...evaluation.lines].sort((a, b) => a.multipv - b.multipv)
  const complexity = computePositionComplexity(chess, sortedLines)
  const evalWhiteCp = lineToWhite(sortedLines[0] ?? { multipv: 1, depth: 0, scoreType: 'cp', score: 0, pv: [] }, fen)
  const winPercentWhite = cpToWinPercent(evalWhiteCp)
  const moverTurn = chess.turn()
  const moverCpBefore = moverTurn === 'w' ? evalWhiteCp : -evalWhiteCp
  const timePressure = initialClockSec > 0 && remainingClockSec / initialClockSec < 0.15

  // Precompute Stockfish MultiPV lookup once for Safe Book24 and Maia Clone layers
  const sfLineMap = new Map<string, { cpWhite: number; moverWin: number }>()
  let sfBestUci: string | null = null
  let bestMoverWin = -Infinity
  for (const line of sortedLines) {
    const uci = line.pv[0]
    if (!uci) continue
    const cpWhiteLine = lineToWhite(line, fen)
    const moverWin = moverTurn === 'w' ? cpToWinPercent(cpWhiteLine) : 100 - cpToWinPercent(cpWhiteLine)
    if (!sfLineMap.has(uci)) {
      sfLineMap.set(uci, { cpWhite: cpWhiteLine, moverWin })
    }
    if (moverWin > bestMoverWin) {
      bestMoverWin = moverWin
      sfBestUci = uci
    }
  }

  // Stage 1: legacy fast-mode opening repertoire lookup (Maia clone M3d is book-free)
  if (!params.maiaMode && !maia && ply < 24) {
    const rawBookOpts = model.bookIndex.get(normalizeFenKey(fen)) ?? []
    const legalMoves = chess.moves({ verbose: true })
    const legalBySan = new Map(legalMoves.map((m) => [m.san, m]))
    const validBook = rawBookOpts
      .map((opt) => ({ opt, move: legalBySan.get(opt.san) }))
      .filter((x): x is { opt: BookMoveOption; move: Move } => Boolean(x.move))

    if (validBook.length > 0) {
      const topGames = validBook[0].opt.games
      const bookAdherence = topGames >= 2 ? 0.86 : 0.68
      if (rng() < bookAdherence) {
        const weightedBook = validBook.map(({ opt, move }) => ({
          item: { opt, move },
          weight: (opt.games + 0.35) * (0.7 + 0.6 * (opt.scorePercent / 100))
        }))
        const totalW = weightedBook.reduce((s, w) => s + w.weight, 0)
        const chosen = sampleWeighted(weightedBook, rng)
        const candidates: MoveCandidateProb[] = weightedBook.slice(0, 5).map((w) => {
          const matchedLine = sortedLines.find(
            (l) => l.pv[0] === `${w.item.move.from}${w.item.move.to}${w.item.move.promotion ?? ''}`
          )
          const lineCp = matchedLine ? lineToWhite(matchedLine, fen) : evalWhiteCp
          return {
            uci: `${w.item.move.from}${w.item.move.to}${w.item.move.promotion ?? ''}`,
            san: w.item.move.san,
            from: w.item.move.from,
            to: w.item.move.to,
            evalLabel: formatEvaluation(lineCp),
            winDrop: 0,
            prob: Math.round((w.weight / Math.max(1e-9, totalW)) * 100) / 100
          }
        })
        const spentSeconds = estimateThinkSeconds(phase, complexity, 'book', remainingClockSec, initialClockSec, rng)
        const totalInPos = validBook.reduce((s, b) => s + b.opt.games, 0)
        return {
          uci: `${chosen.move.from}${chosen.move.to}${chosen.move.promotion ?? ''}`,
          san: chosen.move.san,
          from: chosen.move.from,
          to: chosen.move.to,
          ...(chosen.move.promotion ? { promotion: chosen.move.promotion } : {}),
          source: 'book',
          evalWhiteCp,
          winPercentWhite,
          complexity,
          phase,
          spentSeconds,
          candidates,
          reasonEs: `Elegida de su repertorio real (${chosen.opt.games} de ${totalInPos} partidas en esta posición).`,
          reasonEn: `Sampled from empirical repertoire (${chosen.opt.games} of ${totalInPos} real games here).`
        }
      }
    }
  }

  // Stage 1.5: Maia-3 Clone (`calibrated` = exact paper M3d; `sparring` = safe Book24 + style steering + contextual fragility)
  if (maia && maia.moves.length > 0) {
    const legalMoves = chess.moves({ verbose: true })
    const legalByUci = new Map(legalMoves.map((m) => [`${m.from}${m.to}${m.promotion ?? ''}`, m]))
    const maiaProbMap = new Map(maia.moves.map((m) => [m.uci, m.prob]))

    // Layer 1 (Sparring mode only): Safe empirical opening repertoire (Book24, N >= 2, SF safety filter)
    if (maiaProfile === 'sparring' && ply < 24) {
      const rawBookOpts = model.bookIndex.get(normalizeFenKey(fen)) ?? []
      const legalBySan = new Map(legalMoves.map((m) => [m.san, m]))
      const safeBook = rawBookOpts
        .map((opt) => {
          const move = legalBySan.get(opt.san)
          if (!move) return null
          const uci = `${move.from}${move.to}${move.promotion ?? ''}`
          const sfEntry = sfLineMap.get(uci)
          const maiaProb = maiaProbMap.get(uci) ?? 0
          const isSafe =
            (sfEntry !== undefined && Math.max(0, bestMoverWin - sfEntry.moverWin) <= 8.0) ||
            (sfEntry === undefined && maiaProb >= 0.04)
          return isSafe ? { opt, move, uci, sfEntry } : null
        })
        .filter(
          (
            x
          ): x is {
            opt: BookMoveOption
            move: Move
            uci: string
            sfEntry: { cpWhite: number; moverWin: number } | undefined
          } => Boolean(x)
        )

      const totalGamesInPos = safeBook.reduce((s, b) => s + b.opt.games, 0)
      if (totalGamesInPos >= 2) {
        const adherence = clamp(totalGamesInPos / (totalGamesInPos + 1.5), 0.55, 0.88)
        if (rng() < adherence) {
          const weightedBook = safeBook.map((item) => ({
            item,
            weight: (item.opt.games + 0.35) * (0.75 + 0.5 * (item.opt.scorePercent / 100))
          }))
          const totalW = weightedBook.reduce((s, w) => s + w.weight, 0)
          const chosen = sampleWeighted(weightedBook, rng)
          const candidates: MoveCandidateProb[] = weightedBook.slice(0, 5).map((w) => {
            const winDrop = w.item.sfEntry ? Math.max(0, bestMoverWin - w.item.sfEntry.moverWin) : 0
            return {
              uci: w.item.uci,
              san: w.item.move.san,
              from: w.item.move.from,
              to: w.item.move.to,
              evalLabel: w.item.sfEntry ? formatEvaluation(w.item.sfEntry.cpWhite) : formatEvaluation(evalWhiteCp),
              winDrop: Math.round(winDrop * 10) / 10,
              prob: Math.round((w.weight / Math.max(1e-9, totalW)) * 100) / 100
            }
          })
          const spentSeconds = estimateThinkSeconds(phase, complexity, 'book', remainingClockSec, initialClockSec, rng)
          return {
            uci: chosen.uci,
            san: chosen.move.san,
            from: chosen.move.from,
            to: chosen.move.to,
            ...(chosen.move.promotion ? { promotion: chosen.move.promotion } : {}),
            source: 'book',
            evalWhiteCp,
            winPercentWhite,
            complexity,
            phase,
            spentSeconds,
            candidates,
            reasonEs: `Sparring · Repertorio real (${chosen.opt.games} de ${totalGamesInPos} partidas, filtro seguro SF).`,
            reasonEn: `Sparring · Empirical repertoire (${chosen.opt.games} of ${totalGamesInPos} games, SF safety filter).`
          }
        }
      }
    }

    const ceilingSkill = clamp((model.ceilingRating - 900) / 1400, 0, 1)
    const confidenceScale =
      model.archetypeConfidence === 'high' ? 1.0 : model.archetypeConfidence === 'medium' ? 0.65 : 0.3
    const { queryElo, fragility } = computeEffectiveMaiaQueryElo({
      model,
      phase,
      moverCpBefore,
      timePressure,
      maiaProfile
    })
    const temp = maiaProfile === 'sparring' && fragility > 0.2 ? 1 + 0.22 * fragility : 1

    const maiaWeighted = maia.moves
      .map((cand) => {
        const moveObj = legalByUci.get(cand.uci)
        if (!moveObj) return null
        const sfEntry = sfLineMap.get(cand.uci)
        const winDrop = sfEntry ? Math.max(0, bestMoverWin - sfEntry.moverWin) : 0
        const bestBoost = cand.uci === sfBestUci ? 1 + 0.42 * ceilingSkill : 1

        let styleMult = 1
        if (maiaProfile === 'sparring') {
          const inSafeCorridor = sfEntry ? winDrop <= 5.5 : cand.prob >= 0.12
          if (inSafeCorridor) {
            const rawStyle = computeStyleMultiplier(moveObj, model, opponentModel)
            styleMult = clamp(1 + (rawStyle - 1) * 0.42 * confidenceScale, 0.82, 1.25)
            if (model.humanRates.creative >= 0.12 && cand.prob >= 0.05 && cand.prob < 0.25) {
              styleMult *= 1 + clamp(model.humanRates.creative * 0.35, 0, 0.12)
            }
            if (
              model.humanRates.venom >= 0.1 &&
              sfEntry &&
              winDrop <= 2.5 &&
              (moveObj.captured || moveObj.san.includes('+'))
            ) {
              styleMult *= 1 + clamp(model.humanRates.venom * 0.3, 0, 0.1)
            }
            styleMult = clamp(styleMult, 0.8, 1.3)
          }
        }

        const baseWeight = Math.max(1e-6, cand.prob) * bestBoost * styleMult
        const weight = temp > 1 ? Math.pow(baseWeight, 1 / temp) : baseWeight
        return {
          cand,
          moveObj,
          winDrop,
          hasSfEval: Boolean(sfEntry),
          styleMult,
          weight
        }
      })
      .filter(
        (
          x
        ): x is {
          cand: (typeof maia.moves)[number]
          moveObj: Move
          winDrop: number
          hasSfEval: boolean
          styleMult: number
          weight: number
        } => Boolean(x)
      )
      .sort((a, b) => b.weight - a.weight)

    if (maiaWeighted.length > 0) {
      const totalMaiaW = maiaWeighted.reduce((s, w) => s + w.weight, 0)
      const chosen = sampleWeighted(
        maiaWeighted.map((w) => ({ item: w, weight: w.weight })),
        rng
      )
      const chosenPct = Math.round((chosen.weight / Math.max(1e-9, totalMaiaW)) * 100)
      const spentSeconds = estimateThinkSeconds(phase, complexity, 'maia', remainingClockSec, initialClockSec, rng)
      const candidates: MoveCandidateProb[] = maiaWeighted.slice(0, 5).map((w) => {
        const matched = sfLineMap.get(w.cand.uci)
        return {
          uci: w.cand.uci,
          san: w.cand.san,
          from: w.cand.from,
          to: w.cand.to,
          evalLabel: matched ? formatEvaluation(matched.cpWhite) : 'Maia',
          winDrop: Math.round(w.winDrop * 10) / 10,
          prob: Math.round((w.weight / Math.max(1e-9, totalMaiaW)) * 100) / 100
        }
      })
      const rankIdx = maiaWeighted.findIndex((w) => w.cand.uci === chosen.cand.uci)
      const oppoStr = params.opponentRating ? ` vs ${params.opponentRating}` : ''
      let reasonEs: string
      let reasonEn: string
      if (maiaProfile === 'calibrated') {
        const boostPct = Math.round(0.42 * ceilingSkill * 100)
        reasonEs = `Clon M3d SF×Maia-3 (Maia techo ${model.maiaCeilingElo}${oppoStr}, boost SF ${boostPct}%, #${rankIdx + 1}, ${chosenPct}% prob.).`
        reasonEn = `M3d clone SF×Maia-3 (Maia ceiling ${model.maiaCeilingElo}${oppoStr}, SF boost ${boostPct}%, #${rankIdx + 1}, ${chosenPct}% prob.).`
      } else {
        const extrasEs: string[] = []
        const extrasEn: string[] = []
        if (Math.abs(chosen.styleMult - 1) >= 0.04) {
          const styleName = model.archetypeLabel ?? model.schoolLabel
          if (styleName) {
            extrasEs.push(`estilo ${styleName}`)
            extrasEn.push(`style ${styleName}`)
          }
        }
        if (fragility >= 0.35) {
          if (timePressure) {
            extrasEs.push('apuro de tiempo')
            extrasEn.push('time trouble')
          } else if (moverCpBefore >= 150 && model.needsConversionBrake) {
            extrasEs.push('fragilidad en conversión')
            extrasEn.push('conversion fragility')
          } else {
            extrasEs.push('fragilidad contextual')
            extrasEn.push('contextual fragility')
          }
        }
        const suffixEs = extrasEs.length > 0 ? ` · ${extrasEs.join(', ')}` : ''
        const suffixEn = extrasEn.length > 0 ? ` · ${extrasEn.join(', ')}` : ''
        reasonEs = `Clon Sparring SF×Maia-3 (Maia ${queryElo}${oppoStr}, #${rankIdx + 1}, ${chosenPct}% prob.${suffixEs}).`
        reasonEn = `Sparring clone SF×Maia-3 (Maia ${queryElo}${oppoStr}, #${rankIdx + 1}, ${chosenPct}% prob.${suffixEn}).`
      }
      return {
        uci: chosen.cand.uci,
        san: chosen.cand.san,
        from: chosen.cand.from,
        to: chosen.cand.to,
        ...(chosen.cand.promotion ? { promotion: chosen.cand.promotion } : {}),
        source: 'maia',
        evalWhiteCp,
        winPercentWhite,
        complexity,
        phase,
        spentSeconds,
        candidates,
        reasonEs,
        reasonEn
      }
    }
  }

  // Stage 2: Maia-2 / Boltzmann softmax policy over MultiPV engine candidates
  const resolvedLines = sortedLines
    .map((line) => {
      const uci = line.pv[0]
      if (!uci) return null
      const move = uciToMove(chess, uci)
      if (!move) return null
      const cpWhiteLine = lineToWhite(line, fen)
      const moverWin = moverTurn === 'w' ? cpToWinPercent(cpWhiteLine) : 100 - cpToWinPercent(cpWhiteLine)
      return { line, uci, move, cpWhiteLine, moverWin }
    })
    .filter((x): x is { line: EngineLine; uci: string; move: Move; cpWhiteLine: number; moverWin: number } =>
      Boolean(x)
    )

  if (resolvedLines.length === 0) {
    const fallback = chess.moves({ verbose: true })[0]
    return {
      uci: `${fallback.from}${fallback.to}${fallback.promotion ?? ''}`,
      san: fallback.san,
      from: fallback.from,
      to: fallback.to,
      ...(fallback.promotion ? { promotion: fallback.promotion } : {}),
      source: 'boltzmann',
      evalWhiteCp,
      winPercentWhite,
      complexity,
      phase,
      spentSeconds: 2,
      candidates: [
        {
          uci: `${fallback.from}${fallback.to}${fallback.promotion ?? ''}`,
          san: fallback.san,
          from: fallback.from,
          to: fallback.to,
          evalLabel: formatEvaluation(evalWhiteCp),
          winDrop: 0,
          prob: 1
        }
      ],
      reasonEs: 'Única jugada legal disponible.',
      reasonEn: 'Only legal move available.'
    }
  }

  const stage2BestMoverWin = Math.max(...resolvedLines.map((r) => r.moverWin))
  const phaseAcpl = model.phaseAcpl[phase]
  const tau = clamp(phaseAcpl / 26, 1.4, 9.5) * (1 + 0.45 * complexity.score) * (timePressure ? 1.35 : 1)
  const blunderProb = clamp(model.blunderRate * (0.7 + 1.1 * complexity.score) * (timePressure ? 1.55 : 1), 0.005, 0.22)

  const triggerBlunder = resolvedLines.length > 1 && rng() < blunderProb

  const weighted = resolvedLines.map((entry, idx) => {
    const winDrop = Math.max(0, stage2BestMoverWin - entry.moverWin)
    const styleMult = computeStyleMultiplier(entry.move, model, opponentModel)
    let weight: number
    if (triggerBlunder) {
      // Shift probability mass away from top engine choice onto realistic human slips
      weight = idx === 0 ? 0.06 : Math.exp(-winDrop / Math.max(6, tau * 2.2)) * (0.8 + idx * 0.35) * styleMult
    } else {
      weight = Math.exp(-winDrop / tau) * styleMult
    }
    return { entry, winDrop, weight }
  })

  const totalWeight = weighted.reduce((s, w) => s + w.weight, 0)
  const chosenItem = sampleWeighted(
    weighted.map((w) => ({ item: w, weight: w.weight })),
    rng
  )

  const isBlunderSource = triggerBlunder && chosenItem.winDrop >= 4
  const source: MoveSelectionSource = isBlunderSource ? 'blunder' : 'boltzmann'
  const chosenIndex = resolvedLines.findIndex((r) => r.uci === chosenItem.entry.uci)
  const spentSeconds = estimateThinkSeconds(phase, complexity, source, remainingClockSec, initialClockSec, rng)

  const candidates: MoveCandidateProb[] = weighted
    .map((w) => ({
      uci: w.entry.uci,
      san: w.entry.move.san,
      from: w.entry.move.from,
      to: w.entry.move.to,
      evalLabel: formatEvaluation(w.entry.cpWhiteLine),
      winDrop: Math.round(w.winDrop * 10) / 10,
      prob: Math.round((w.weight / Math.max(1e-9, totalWeight)) * 100) / 100
    }))
    .sort((a, b) => b.prob - a.prob)

  const chosenProbPct = Math.round((chosenItem.weight / Math.max(1e-9, totalWeight)) * 100)
  const reasonEs = isBlunderSource
    ? `Error humano calibrado (complejidad ${Math.round(complexity.score * 100)}%, −${chosenItem.winDrop.toFixed(1)}% prob. triunfo${timePressure ? ', apuro de tiempo' : ''}).`
    : `Política Boltzmann/Maia (ACPL ${phase} ${phaseAcpl}, candidato #${chosenIndex + 1} con ${chosenProbPct}% prob.).`
  const reasonEn = isBlunderSource
    ? `Calibrated human slip (complexity ${Math.round(complexity.score * 100)}%, −${chosenItem.winDrop.toFixed(1)}% win chance${timePressure ? ', time trouble' : ''}).`
    : `Boltzmann/Maia policy (${phase} ACPL ${phaseAcpl}, #${chosenIndex + 1} candidate at ${chosenProbPct}% prob.).`

  return {
    uci: chosenItem.entry.uci,
    san: chosenItem.entry.move.san,
    from: chosenItem.entry.move.from,
    to: chosenItem.entry.move.to,
    ...(chosenItem.entry.move.promotion ? { promotion: chosenItem.entry.move.promotion } : {}),
    source,
    evalWhiteCp,
    winPercentWhite,
    complexity,
    phase,
    spentSeconds,
    candidates,
    reasonEs,
    reasonEn
  }
}

function gaussianNoise(rng: () => number): number {
  const u1 = Math.max(1e-7, rng())
  const u2 = rng()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

/**
 * Fast 400-trial live Monte Carlo rollout estimating W/D/L probabilities
 * from the current board evaluation, ply, player ACPL/blunder profiles, and clocks.
 */
export function runLiveMonteCarloProjection(params: {
  evalWhiteCp: number
  ply: number
  whiteModel: PlayerSimModel
  blackModel: PlayerSimModel
  whiteClockSec: number
  blackClockSec: number
  maiaWdlWhite?: { whiteWin: number; draw: number; blackWin: number } | null
  trials?: number
  rng?: () => number
}): MonteCarloProjection {
  const trials = Math.max(50, params.trials ?? 400)
  const rng = params.rng ?? Math.random

  const avgElo = (params.whiteModel.rating + params.blackModel.rating) / 2
  const baseDrawLikelihood = clamp(0.12 + ((avgElo - 1200) / 1400) * 0.28, 0.08, 0.44)
  const phaseKey: GamePhase = params.ply < 16 ? 'opening' : params.ply < 50 ? 'middlegame' : 'endgame'
  const whiteAcpl = params.whiteModel.phaseAcpl[phaseKey]
  const blackAcpl = params.blackModel.phaseAcpl[phaseKey]

  // Higher rating / lower ACPL produces small steady positive drift over weaker opponent
  const skillDriftPerMove = clamp((blackAcpl - whiteAcpl) * 0.032, -2.2, 2.2)
  const remainingFullMoves = clamp(Math.round((84 - params.ply) / 2), 6, 36)
  const baseStartWin = cpToWinPercent(params.evalWhiteCp)
  const whiteStepSigma = clamp(whiteAcpl / 24, 1.2, 6.2) * (params.whiteClockSec < 45 ? 1.25 : 1)
  const blackStepSigma = clamp(blackAcpl / 24, 1.2, 6.2) * (params.blackClockSec < 45 ? 1.25 : 1)

  let whiteWins = 0
  let draws = 0
  let blackWins = 0

  for (let t = 0; t < trials; t += 1) {
    let winPct = baseStartWin
    for (let m = 0; m < remainingFullMoves; m += 1) {
      winPct += skillDriftPerMove * 0.45
      // White turn error / fluctuation
      const wErr = rng() < params.whiteModel.blunderRate * 0.8 ? -(8 + rng() * 14) : gaussianNoise(rng) * whiteStepSigma
      // Black turn error / fluctuation (helps White winPct)
      const bErr = rng() < params.blackModel.blunderRate * 0.8 ? 8 + rng() * 14 : gaussianNoise(rng) * blackStepSigma
      winPct = clamp(winPct + wErr + bErr, 1, 99)
      if (winPct >= 95 || winPct <= 5) break
    }

    const closeness = 1 - clamp(Math.abs(winPct - 50) / 36, 0, 1)
    const endgameBonus = clamp(params.ply / 120, 0, 0.14)
    const pDraw = clamp((baseDrawLikelihood + endgameBonus) * closeness * 1.45, 0.02, 0.65)
    const r = rng()
    if (r < pDraw) {
      draws += 1
    } else if (rng() * 100 < winPct) {
      whiteWins += 1
    } else {
      blackWins += 1
    }
  }

  const sfWhiteWinPct = (whiteWins / trials) * 100
  const sfDrawPct = (draws / trials) * 100

  let whiteWinPct: number
  let drawPct: number
  if (params.maiaWdlWhite) {
    const mW = clamp(params.maiaWdlWhite.whiteWin * 100, 0, 100)
    const mD = clamp(params.maiaWdlWhite.draw * 100, 0, 100)
    whiteWinPct = Math.round(0.55 * mW + 0.45 * sfWhiteWinPct)
    drawPct = Math.round(0.55 * mD + 0.45 * sfDrawPct)
  } else {
    whiteWinPct = Math.round(sfWhiteWinPct)
    drawPct = Math.round(sfDrawPct)
  }
  const blackWinPct = Math.max(0, 100 - whiteWinPct - drawPct)
  if (whiteWinPct + drawPct > 100) {
    drawPct = Math.max(0, 100 - whiteWinPct)
  }
  return { whiteWinPct, drawPct, blackWinPct, trials }
}

export interface SeriesGameSummary {
  gameNumber: number
  whiteId: string
  whiteName: string
  blackId: string
  blackName: string
  result: '1-0' | '0-1' | '1/2-1/2'
  plies: number
  reasonEs: string
  reasonEn: string
  openingLabel: string | null
  pgn: string
  savedGameId?: string | null
}

export interface SeriesScoreSummary {
  playerAId: string
  playerAName: string
  playerBId: string
  playerBName: string
  scoreA: number
  scoreB: number
  winsA: number
  draws: number
  winsB: number
  completedGames: number
  totalGames: number
}

/**
 * Aggregate alternating-color N-game match score cleanly for Player A vs Player B.
 */
export function computeSeriesScore(
  playerA: { id: string; name: string },
  playerB: { id: string; name: string },
  games: SeriesGameSummary[],
  totalGames: number
): SeriesScoreSummary {
  let scoreA = 0
  let scoreB = 0
  let winsA = 0
  let draws = 0
  let winsB = 0

  for (const g of games) {
    const aIsWhite = g.whiteId === playerA.id
    if (g.result === '1/2-1/2') {
      draws += 1
      scoreA += 0.5
      scoreB += 0.5
    } else if ((g.result === '1-0' && aIsWhite) || (g.result === '0-1' && !aIsWhite)) {
      winsA += 1
      scoreA += 1
    } else {
      winsB += 1
      scoreB += 1
    }
  }

  return {
    playerAId: playerA.id,
    playerAName: playerA.name,
    playerBId: playerB.id,
    playerBName: playerB.name,
    scoreA,
    scoreB,
    winsA,
    draws,
    winsB,
    completedGames: games.length,
    totalGames
  }
}

export function buildSimulatedPgn(params: {
  whiteName: string
  blackName: string
  whiteRating: number
  blackRating: number
  movesSan: string[]
  result: string
  timeControl: TimeControlPreset
  round?: string | number
}): string {
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '.')
  const movetext: string[] = []
  for (let i = 0; i < params.movesSan.length; i += 1) {
    if (i % 2 === 0) movetext.push(`${Math.floor(i / 2) + 1}. ${params.movesSan[i]}`)
    else movetext.push(params.movesSan[i])
  }
  movetext.push(params.result)

  return [
    `[Event "Rookmark Live Monte Carlo Simulation"]`,
    `[Site "Rookmark Local Simulator"]`,
    `[Date "${today}"]`,
    `[Round "${params.round !== undefined ? String(params.round) : '-'}"]`,
    `[White "${params.whiteName}"]`,
    `[Black "${params.blackName}"]`,
    `[WhiteElo "${Math.round(params.whiteRating)}"]`,
    `[BlackElo "${Math.round(params.blackRating)}"]`,
    `[TimeControl "${params.timeControl.pgnHeader}"]`,
    `[Annotator "Rookmark Cognitive Clone (Stockfish x Maia-3)"]`,
    `[Result "${params.result}"]`,
    '',
    movetext.join(' ')
  ].join('\n')
}
