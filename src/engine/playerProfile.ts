import type { FollowedPlayer, Game, GamePhase } from '../types'
import { buildReplay } from '../lib/pgn'
import { normalizeName } from '../lib/utils'
import { enrichGameAnalysis, isAnalysisEnriched, type FullGameAnalysis } from './analysis'
import { classifyPlayerArchetype, type PlayerArchetype } from './playerArchetype'
import type { OpeningFamily } from './openings'
import {
  computePlayerCompetitiveProcess,
  estimateMaiaEloFromLogLikelihood,
  HUMAN_LENS_VERSION,
  maiaBlitzToOtbElo,
  MAIA_LENS_ELO_GRID,
  type FeaturedHumanMove,
  type PlayerCompetitiveProcess,
  type PlayerHumanLensSummary,
  type ProcessGameInput
} from './humanLens'
import {
  computeGameRecencyWeight,
  computeRecencyWeightedStockfishElo,
  estimateEloFromAcpl,
  parseStrengthDateMs
} from './strengthModel'

export type ProfileTimeWindow = 'weighted' | '6m' | '1y' | 'all'

export interface ProfileEvolutionDeltas {
  comparedGames: { recent: number; previous: number }
  accuracyDelta: number | null
  acplDelta: number | null
  phases: {
    opening: number | null
    middlegame: number | null
    endgame: number | null
  }
  style: {
    tactical: number | null
    positional: number | null
    aggressiveness: number | null
    prophylaxis: number | null
    endgame: number | null
  }
}

export { estimateEloFromAcpl }

export function toTemporalGames(games: PlayerGameSummary[]) {
  return games.map((g) => ({
    acpl: g.acpl,
    accuracy: g.accuracy,
    plies: g.plies,
    date: g.game.date,
    dateMs: g.dateMs,
    source: g.game.source,
    anomaly: g.anomaly,
    analyzed: g.analyzed
  }))
}

export type PlayerSide = 'w' | 'b'

export type GameColorFilter = 'all' | 'w' | 'b'
export type GameSortOrder = 'recent' | 'best' | 'accuracy' | 'brilliant'

export type GameAnomalyReason = 'too_short' | 'too_long'

/** Minimum plies (4 full moves) for an analyzed game to count in Stockfish averages. */
export const MIN_VALID_GAME_PLIES = 8
/** Maximum plies (125 full moves) before flagging a likely DGT transmission loop / corrupted PGN. */
export const MAX_VALID_GAME_PLIES = 250

export function detectGameAnomaly(plies: number | null | undefined): GameAnomalyReason | null {
  if (plies === null || plies === undefined || !Number.isFinite(plies) || plies <= 0) return null
  if (plies < MIN_VALID_GAME_PLIES) return 'too_short'
  if (plies > MAX_VALID_GAME_PLIES) return 'too_long'
  return null
}

/**
 * Composite chess game quality score used to rank "Best games":
 *   Quality = 0.55*Accuracy + max(0, 20 - 0.12*ACPL) + OutcomeBonus (+18 W / +4 D / -10 L)
 *           + min(18, 6*Brilliant) - min(20, 4*Blunders + 1.5*Mistakes) + DepthSolidBonus
 * Anomalous games (< 12 plies or > 250 plies) are penalized (-35) so quick forfeits
 * or corrupted DGT loops never outrank genuine well-played games.
 */
export function computeGameQualityScore(input: {
  analyzed: boolean
  accuracy: number | null
  acpl: number | null
  blunders?: number
  mistakes?: number
  brilliantMoves?: number
  outcome?: 'win' | 'draw' | 'loss' | 'unknown'
  plies?: number | null
  anomaly?: GameAnomalyReason | null
}): number {
  const outcome = input.outcome ?? 'unknown'
  if (!input.analyzed || input.accuracy === null) {
    const base = outcome === 'win' ? 9 : outcome === 'draw' ? 6 : 4
    return input.anomaly ? base - 10 : base
  }

  const accPart = input.accuracy * 0.55
  const acplPart = input.acpl !== null ? Math.max(0, 20 - input.acpl * 0.12) : 0
  const outcomePart = outcome === 'win' ? 18 : outcome === 'draw' ? 4 : outcome === 'loss' ? -10 : 0
  const brilliantPart = Math.min(18, (input.brilliantMoves ?? 0) * 6)
  const errorPenalty = Math.min(20, (input.blunders ?? 0) * 4 + (input.mistakes ?? 0) * 1.5)
  const plies = input.plies ?? null
  const isTooShort = plies !== null && plies < 12
  const lengthPart = plies !== null && plies >= 40 && !input.anomaly ? 4 : 0
  const raw = accPart + acplPart + outcomePart + brilliantPart - errorPenalty + lengthPart

  if (input.anomaly || isTooShort) {
    return Math.round(Math.max(10, Math.min(22, raw - 45)) * 10) / 10
  }

  return Math.round(raw * 10) / 10
}

export interface OpeningRepertoireRow {
  eco: string
  name: string
  family: OpeningFamily
  games: number
  wins: number
  draws: number
  losses: number
  scorePercent: number
  avgAccuracy: number | null
}

export interface PhaseSummary {
  gamesWithPhase: number
  moves: number
  avgAccuracy: number | null
  avgAcpl: number | null
  blunders: number
  mistakes: number
}

export interface SideRecord {
  games: number
  wins: number
  draws: number
  losses: number
  scorePercent: number
  avgAccuracy: number | null
  avgAcpl: number | null
}

export interface PlayerGameSummary {
  game: Game
  side: PlayerSide | null
  outcome: 'win' | 'draw' | 'loss' | 'unknown'
  analyzed: boolean
  depth: number | null
  accuracy: number | null
  acpl: number | null
  blunders: number
  mistakes: number
  inaccuracies: number
  brilliantMoves: number
  prophylacticMoves: number
  openingEco: string | null
  openingName: string | null
  reachedPhase: GamePhase | null
  plies: number | null
  anomaly: GameAnomalyReason | null
  /** Opponent Elo taken from the PGN headers, when present. */
  opponentElo?: number | null
  dateMs?: number | null
}

export function opponentEloFromGame(game: Game, side: PlayerSide | null): number | null {
  if (!side) return null
  const tag = side === 'w' ? 'BlackElo' : 'WhiteElo'
  const match = game.pgn.match(new RegExp(`\\[${tag}\\s+"(\\d{3,4})"\\]`))
  const elo = match ? Number(match[1]) : NaN
  return Number.isFinite(elo) && elo >= 400 && elo <= 2900 ? elo : null
}

export function playerEloFromGame(game: Game, side: PlayerSide | null): number | null {
  if (!side) return null
  const tag = side === 'w' ? 'WhiteElo' : 'BlackElo'
  const match = game.pgn.match(new RegExp(`\\[${tag}\\s+"(\\d{3,4})"\\]`))
  const elo = match ? Number(match[1]) : NaN
  return Number.isFinite(elo) && elo >= 400 && elo <= 2900 ? elo : null
}

export interface PlayerCoachingProfile {
  totalGames: number
  analyzedGames: number
  pendingGames: number
  excludedAnomalousGames: number
  estimatedElo: number | null
  avgOpponentElo: number | null
  opponentEloCount: number
  overall: SideRecord
  asWhite: SideRecord
  asBlack: SideRecord
  totalBlunders: number
  totalMistakes: number
  totalInaccuracies: number
  totalBrilliant: number
  totalProphylactic: number
  totalSacrifices: number
  phases: {
    opening: PhaseSummary
    middlegame: PhaseSummary
    endgame: PhaseSummary
  }
  reachedDistribution: {
    opening: number
    middlegame: number
    endgame: number
  }
  style: {
    tactical: number | null
    positional: number | null
    aggressiveness: number | null
    prophylaxis: number | null
    endgame: number | null
  }
  archetype: PlayerArchetype | null
  repertoireWhite: OpeningRepertoireRow[]
  repertoireBlack: OpeningRepertoireRow[]
  games: PlayerGameSummary[]
  timeWindow?: ProfileTimeWindow
  evolution?: ProfileEvolutionDeltas | null
  unfilteredTotalGames?: number
  process: PlayerCompetitiveProcess
  humanLens: PlayerHumanLensSummary | null
}

function nameTokens(name: string): string[] {
  return normalizeName(name)
    .split(/\s+/)
    .filter((t) => t.length >= 2)
}

function tokenOverlapScore(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0
  const setB = new Set(b)
  let matches = 0
  for (const token of a) {
    if (setB.has(token)) matches += 1
  }
  return matches / Math.min(a.length, b.length)
}

export function detectPlayerSide(
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>,
  game: Game
): PlayerSide | null {
  const playerTokens = nameTokens(player.name)
  const whiteScore = tokenOverlapScore(playerTokens, nameTokens(game.white))
  const blackScore = tokenOverlapScore(playerTokens, nameTokens(game.black))
  if (whiteScore >= 0.5 && whiteScore > blackScore) return 'w'
  if (blackScore >= 0.5 && blackScore > whiteScore) return 'b'
  return null
}

function gameOutcome(result: string, side: PlayerSide | null): 'win' | 'draw' | 'loss' | 'unknown' {
  if (!side) return 'unknown'
  const clean = result.trim()
  if (clean === '1/2-1/2' || clean === '½-½') return 'draw'
  if (clean === '1-0') return side === 'w' ? 'win' : 'loss'
  if (clean === '0-1') return side === 'b' ? 'win' : 'loss'
  return 'unknown'
}

const DAY_MS = 86_400_000

interface WeightedValue {
  value: number
  weight: number
}

function avg(values: number[]): number | null {
  if (!values.length) return null
  return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10
}

function weightedAvg(entries: WeightedValue[]): number | null {
  if (!entries.length) return null
  let sumWV = 0
  let sumW = 0
  for (const e of entries) {
    sumWV += e.value * e.weight
    sumW += e.weight
  }
  if (sumW <= 0) return null
  return Math.round((sumWV / sumW) * 10) / 10
}

interface DatedAnalyzedSample {
  dateMs: number
  accuracy: number
  acpl: number
  phaseAcc: Partial<Record<GamePhase, number>>
  style: {
    tactical: number | null
    positional: number | null
    aggressiveness: number
    prophylaxis: number | null
    endgame: number | null
  } | null
}

function computeDelta(recentVals: number[], prevVals: number[], roundInt = false): number | null {
  if (recentVals.length < 2 || prevVals.length < 2) return null
  const rAvg = recentVals.reduce((s, v) => s + v, 0) / recentVals.length
  const pAvg = prevVals.reduce((s, v) => s + v, 0) / prevVals.length
  const diff = rAvg - pAvg
  return roundInt ? Math.round(diff) : Math.round(diff * 10) / 10
}

function computeEvolutionDeltas(
  datedSamples: DatedAnalyzedSample[],
  window: ProfileTimeWindow,
  refMs: number
): ProfileEvolutionDeltas | null {
  if (datedSamples.length < 4) return null
  const sorted = [...datedSamples].sort((a, b) => a.dateMs - b.dateMs)

  let recent: DatedAnalyzedSample[]
  let previous: DatedAnalyzedSample[]

  if (window === '6m' || window === '1y') {
    const cutoffMs = (window === '6m' ? 183 : 365) * DAY_MS
    recent = sorted.filter((s) => s.dateMs >= refMs - cutoffMs)
    previous = sorted.filter((s) => s.dateMs >= refMs - 2 * cutoffMs && s.dateMs < refMs - cutoffMs)
  } else {
    if (sorted[sorted.length - 1].dateMs - sorted[0].dateMs < 30 * DAY_MS) return null
    const mid = Math.floor(sorted.length / 2)
    previous = sorted.slice(0, mid)
    recent = sorted.slice(mid)
  }

  if (recent.length < 2 || previous.length < 2) return null

  const phaseDelta = (phase: GamePhase) =>
    computeDelta(
      recent.map((s) => s.phaseAcc[phase]).filter((v): v is number => v !== undefined),
      previous.map((s) => s.phaseAcc[phase]).filter((v): v is number => v !== undefined)
    )

  const styleDelta = (key: keyof NonNullable<DatedAnalyzedSample['style']>) =>
    computeDelta(
      recent.map((s) => s.style?.[key] ?? null).filter((v): v is number => v !== null),
      previous.map((s) => s.style?.[key] ?? null).filter((v): v is number => v !== null),
      true
    )

  return {
    comparedGames: { recent: recent.length, previous: previous.length },
    accuracyDelta: computeDelta(
      recent.map((s) => s.accuracy),
      previous.map((s) => s.accuracy)
    ),
    acplDelta: computeDelta(
      recent.map((s) => s.acpl),
      previous.map((s) => s.acpl),
      true
    ),
    phases: {
      opening: phaseDelta('opening'),
      middlegame: phaseDelta('middlegame'),
      endgame: phaseDelta('endgame')
    },
    style: {
      tactical: styleDelta('tactical'),
      positional: styleDelta('positional'),
      aggressiveness: styleDelta('aggressiveness'),
      prophylaxis: styleDelta('prophylaxis'),
      endgame: styleDelta('endgame')
    }
  }
}

function buildSideRecord(items: Array<PlayerGameSummary & { weight: number }>): SideRecord {
  const wins = items.filter((i) => i.outcome === 'win').length
  const draws = items.filter((i) => i.outcome === 'draw').length
  const losses = items.filter((i) => i.outcome === 'loss').length
  const decided = wins + draws + losses
  const scorePercent = decided ? Math.round(((wins + draws * 0.5) / decided) * 100) : 0
  const validForEngine = items.filter((i) => !i.anomaly)
  const accs = validForEngine
    .filter((i): i is PlayerGameSummary & { accuracy: number; weight: number } => i.accuracy !== null)
    .map((i) => ({ value: i.accuracy, weight: i.weight }))
  const acpls = validForEngine
    .filter((i): i is PlayerGameSummary & { acpl: number; weight: number } => i.acpl !== null)
    .map((i) => ({ value: i.acpl, weight: i.weight }))
  const avgAcplVal = weightedAvg(acpls)
  return {
    games: items.length,
    wins,
    draws,
    losses,
    scorePercent,
    avgAccuracy: weightedAvg(accs),
    avgAcpl: avgAcplVal !== null ? Math.round(avgAcplVal) : null
  }
}

export interface PlayerCoachingProfileOptions {
  tournamentDates?: Map<string, string | null>
  birthYear?: number | null
  referenceDateMs?: number
  window?: ProfileTimeWindow
  fideRating?: number | null
}

export function buildPlayerCoachingProfile(
  player: FollowedPlayer,
  games: Game[],
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>,
  options?: PlayerCoachingProfileOptions
): PlayerCoachingProfile {
  const window: ProfileTimeWindow = options?.window ?? 'weighted'
  const refMs = options?.referenceDateMs ?? Date.now()
  const birthYear = options?.birthYear ?? player.birthYear
  const windowCutoffMs = window === '6m' ? refMs - 183 * DAY_MS : window === '1y' ? refMs - 365 * DAY_MS : null

  const summaries: Array<PlayerGameSummary & { weight: number }> = []
  const allDatedSamples: DatedAnalyzedSample[] = []
  const processInputs: ProcessGameInput[] = []
  const hlLlSum = MAIA_LENS_ELO_GRID.map(() => 0)
  const hlCeilLlSum = MAIA_LENS_ELO_GRID.map(() => 0)
  let hlAuditedGames = 0
  let hlEvaluatedMoves = 0
  let hlCeilingMoves = 0
  let hlMatched1600 = 0
  let hlMature = 0
  let hlCreative = 0
  let hlVenom = 0
  const hlFeatured: FeaturedHumanMove[] = []

  const phaseAccs: Record<GamePhase, WeightedValue[]> = { opening: [], middlegame: [], endgame: [] }
  const phaseAcpls: Record<GamePhase, WeightedValue[]> = { opening: [], middlegame: [], endgame: [] }
  const phaseMoves: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const phaseBlunders: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const phaseMistakes: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const reachedDistribution = { opening: 0, middlegame: 0, endgame: 0 }

  const tacticalScores: WeightedValue[] = []
  const positionalScores: WeightedValue[] = []
  const aggressivenessScores: WeightedValue[] = []
  const prophylaxisScores: WeightedValue[] = []
  const endgameScores: WeightedValue[] = []

  let totalBlunders = 0
  let totalMistakes = 0
  let totalInaccuracies = 0
  let totalBrilliant = 0
  let totalProphylactic = 0
  let totalSacrifices = 0

  type RepAcc = {
    eco: string
    name: string
    family: OpeningFamily
    games: number
    weightedGames: number
    wins: number
    draws: number
    losses: number
    accs: WeightedValue[]
  }
  const repWhite = new Map<string, RepAcc>()
  const repBlack = new Map<string, RepAcc>()

  for (const game of games) {
    const side = detectPlayerSide(player, game)
    const outcome = gameOutcome(game.result, side)
    const cached = analyses.get(game.id)
    const fallbackDateText = game.tournamentId ? (options?.tournamentDates?.get(game.tournamentId) ?? null) : null
    const dateMs = parseStrengthDateMs(game.date) ?? parseStrengthDateMs(fallbackDateText)

    let enriched: FullGameAnalysis | null = null
    if (cached) {
      if (isAnalysisEnriched(cached.analysis)) {
        enriched = cached.analysis
      } else {
        try {
          enriched = enrichGameAnalysis(buildReplay(game.pgn), cached.analysis)
        } catch {
          enriched = cached.analysis
        }
      }
    }

    if (enriched && side) {
      const plies = enriched.moves.length
      const anomaly = detectGameAnomaly(plies)
      if (!anomaly && dateMs !== null) {
        const isWhite = side === 'w'
        const sideStyle = isWhite ? enriched.style?.white : enriched.style?.black
        const sidePhases = isWhite ? enriched.phaseStats?.white : enriched.phaseStats?.black
        const phaseAcc: Partial<Record<GamePhase, number>> = {}
        if (sidePhases) {
          for (const phase of ['opening', 'middlegame', 'endgame'] as GamePhase[]) {
            const pm = sidePhases[phase]
            if (pm.moves > 0 && pm.accuracy !== null) phaseAcc[phase] = pm.accuracy
          }
        }
        allDatedSamples.push({
          dateMs,
          accuracy: Math.round((isWhite ? enriched.whiteAccuracy : enriched.blackAccuracy) * 10) / 10,
          acpl: Math.round(isWhite ? enriched.whiteAcpl : enriched.blackAcpl),
          phaseAcc,
          style: sideStyle
            ? {
                tactical: sideStyle.tacticalScore,
                positional: sideStyle.positionalScore,
                aggressiveness: sideStyle.aggressiveness,
                prophylaxis: sideStyle.prophylaxisScore,
                endgame: sideStyle.endgameScore
              }
            : null
        })
      }
    }

    if (windowCutoffMs !== null && (dateMs === null || dateMs < windowCutoffMs)) {
      continue
    }

    if (!enriched || !side) {
      summaries.push({
        game,
        side,
        outcome,
        analyzed: false,
        depth: cached?.depth ?? null,
        accuracy:
          enriched && side
            ? Math.round((side === 'w' ? enriched.whiteAccuracy : enriched.blackAccuracy) * 10) / 10
            : null,
        acpl: enriched && side ? Math.round(side === 'w' ? enriched.whiteAcpl : enriched.blackAcpl) : null,
        blunders: 0,
        mistakes: 0,
        inaccuracies: 0,
        brilliantMoves: 0,
        prophylacticMoves: 0,
        openingEco: enriched?.opening?.eco ?? null,
        openingName: enriched?.opening?.name ?? null,
        reachedPhase: enriched?.reachedPhase ?? null,
        plies: enriched ? enriched.moves.length : null,
        anomaly: enriched ? detectGameAnomaly(enriched.moves.length) : null,
        dateMs,
        weight: 1
      })
      continue
    }

    const plies = enriched.moves.length
    const anomaly = detectGameAnomaly(plies)
    const weight =
      window === 'weighted'
        ? computeGameRecencyWeight({ dateMs, plies, source: game.source }, { referenceDateMs: refMs, birthYear })
        : 1
    const isWhite = side === 'w'
    const accuracy = Math.round((isWhite ? enriched.whiteAccuracy : enriched.blackAccuracy) * 10) / 10
    const acpl = Math.round(isWhite ? enriched.whiteAcpl : enriched.blackAcpl)
    const blunders = isWhite ? enriched.whiteBlunders : enriched.blackBlunders
    const mistakes = isWhite ? enriched.whiteMistakes : enriched.blackMistakes
    const inaccuracies = isWhite ? enriched.whiteInaccuracies : enriched.blackInaccuracies
    const sideStyle = isWhite ? enriched.style?.white : enriched.style?.black
    const sidePhases = isWhite ? enriched.phaseStats?.white : enriched.phaseStats?.black

    if (!anomaly) {
      totalBlunders += blunders
      totalMistakes += mistakes
      totalInaccuracies += inaccuracies
      totalBrilliant += sideStyle?.brilliantMoves ?? 0
      totalProphylactic += sideStyle?.prophylacticMoves ?? 0
      totalSacrifices += sideStyle?.sacrifices ?? 0

      if (enriched.reachedPhase) {
        reachedDistribution[enriched.reachedPhase] += 1
      }

      processInputs.push({
        side,
        outcome,
        acpl: isWhite ? enriched.whiteAcpl : enriched.blackAcpl,
        moves: enriched.moves
      })

      if (enriched.humanLens && enriched.humanLens.version >= HUMAN_LENS_VERSION) {
        const sideLens = isWhite ? enriched.humanLens.white : enriched.humanLens.black
        if (sideLens.evaluatedMoves > 0) {
          hlAuditedGames += 1
          hlEvaluatedMoves += sideLens.evaluatedMoves
          hlCeilingMoves += sideLens.ceilingMoves
          hlMature += sideLens.matureMoves
          hlCreative += sideLens.creativeMoves
          hlVenom += sideLens.venomMoves
          if (sideLens.match1600Pct !== null) {
            hlMatched1600 += (sideLens.match1600Pct / 100) * sideLens.evaluatedMoves
          }
          for (let k = 0; k < MAIA_LENS_ELO_GRID.length; k += 1) {
            hlLlSum[k] += sideLens.logLikelihoodSum[k] ?? 0
            hlCeilLlSum[k] += sideLens.ceilingLogLikelihoodSum[k] ?? 0
          }
          const opponent = isWhite ? game.black : game.white
          for (const hm of enriched.humanLens.moves) {
            if (hm.color === side && hm.tags.length > 0) {
              hlFeatured.push({
                gameId: game.id,
                date: game.date ?? null,
                opponent,
                outcome,
                ply: hm.ply,
                moveNumber: hm.moveNumber,
                color: hm.color,
                san: hm.san,
                probAt1200: hm.probAt1200,
                probAt2450: hm.probAt2450,
                maturityRatio: hm.maturityRatio,
                practicalVenom: hm.practicalVenom,
                tags: hm.tags
              })
            }
          }
        }
      }

      if (sidePhases) {
        for (const phase of ['opening', 'middlegame', 'endgame'] as GamePhase[]) {
          const pm = sidePhases[phase]
          if (pm.moves > 0) {
            phaseMoves[phase] += pm.moves
            phaseBlunders[phase] += pm.blunders
            phaseMistakes[phase] += pm.mistakes
            if (pm.accuracy !== null) phaseAccs[phase].push({ value: pm.accuracy, weight })
            if (pm.acpl !== null) phaseAcpls[phase].push({ value: pm.acpl, weight })
          }
        }
      }

      if (sideStyle) {
        if (sideStyle.tacticalScore !== null) tacticalScores.push({ value: sideStyle.tacticalScore, weight })
        if (sideStyle.positionalScore !== null) positionalScores.push({ value: sideStyle.positionalScore, weight })
        aggressivenessScores.push({ value: sideStyle.aggressiveness, weight })
        if (sideStyle.prophylaxisScore !== null) prophylaxisScores.push({ value: sideStyle.prophylaxisScore, weight })
        if (sideStyle.endgameScore !== null) endgameScores.push({ value: sideStyle.endgameScore, weight })
      }

      if (enriched.opening) {
        const map = isWhite ? repWhite : repBlack
        const key = `${enriched.opening.eco}|${enriched.opening.name}`
        const existing = map.get(key) ?? {
          eco: enriched.opening.eco,
          name: enriched.opening.name,
          family: enriched.opening.family,
          games: 0,
          weightedGames: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          accs: []
        }
        existing.games += 1
        existing.weightedGames += weight
        if (outcome === 'win') existing.wins += 1
        else if (outcome === 'draw') existing.draws += 1
        else if (outcome === 'loss') existing.losses += 1
        existing.accs.push({ value: accuracy, weight })
        map.set(key, existing)
      }
    }

    summaries.push({
      game,
      side,
      outcome,
      analyzed: true,
      depth: cached?.depth ?? enriched.depth,
      accuracy,
      acpl,
      blunders,
      mistakes,
      inaccuracies,
      brilliantMoves: sideStyle?.brilliantMoves ?? 0,
      prophylacticMoves: sideStyle?.prophylacticMoves ?? 0,
      openingEco: enriched.opening?.eco ?? null,
      openingName: enriched.opening?.name ?? null,
      reachedPhase: enriched.reachedPhase ?? null,
      plies,
      anomaly,
      dateMs,
      weight
    })
  }

  const toRepRows = (map: Map<string, RepAcc>): OpeningRepertoireRow[] =>
    [...map.values()]
      .map((entry) => {
        const decided = entry.wins + entry.draws + entry.losses
        return {
          row: {
            eco: entry.eco,
            name: entry.name,
            family: entry.family,
            games: entry.games,
            wins: entry.wins,
            draws: entry.draws,
            losses: entry.losses,
            scorePercent: decided ? Math.round(((entry.wins + entry.draws * 0.5) / decided) * 100) : 0,
            avgAccuracy: weightedAvg(entry.accs)
          },
          weightedGames: entry.weightedGames
        }
      })
      .sort((a, b) =>
        window === 'weighted'
          ? b.weightedGames - a.weightedGames || b.row.games - a.row.games || b.row.scorePercent - a.row.scorePercent
          : b.row.games - a.row.games || b.row.scorePercent - a.row.scorePercent
      )
      .map((item) => item.row)

  const makePhaseSummary = (phase: GamePhase): PhaseSummary => {
    const avgAcplVal = weightedAvg(phaseAcpls[phase])
    return {
      gamesWithPhase: phaseAccs[phase].length,
      moves: phaseMoves[phase],
      avgAccuracy: weightedAvg(phaseAccs[phase]),
      avgAcpl: avgAcplVal !== null ? Math.round(avgAcplVal) : null,
      blunders: phaseBlunders[phase],
      mistakes: phaseMistakes[phase]
    }
  }

  const analyzedGames = summaries.filter((s) => s.analyzed && !s.anomaly).length
  const excludedAnomalousGames = summaries.filter((s) => s.analyzed && s.anomaly !== null).length
  const overall = buildSideRecord(summaries)
  const sfSamples = summaries
    .filter((s) => s.analyzed && !s.anomaly && s.acpl !== null)
    .map((s) => ({
      acpl: s.acpl!,
      plies: s.plies,
      source: s.game.source,
      dateMs: s.dateMs
    }))

  let estimatedElo: number | null = null
  if (analyzedGames > 0 && sfSamples.length > 0) {
    if (window === 'weighted') {
      estimatedElo = computeRecencyWeightedStockfishElo(sfSamples, {
        birthYear,
        referenceDateMs: refMs
      }).elo
    } else if (sfSamples.length === 1) {
      estimatedElo = estimateEloFromAcpl(sfSamples[0].acpl)
    } else {
      const meanElo = sfSamples.reduce((sum, g) => sum + estimateEloFromAcpl(g.acpl), 0) / sfSamples.length
      estimatedElo = Math.max(700, Math.min(2800, Math.round(meanElo / 5) * 5))
    }
  }

  const pgnOpponentElos: number[] = []
  for (const s of summaries) {
    const elo = opponentEloFromGame(s.game, s.side)
    if (elo !== null) pgnOpponentElos.push(elo)
  }
  const avgOpponentElo = pgnOpponentElos.length
    ? Math.round(pgnOpponentElos.reduce((sum, v) => sum + v, 0) / pgnOpponentElos.length)
    : null

  const styleVal = (entries: WeightedValue[]) => {
    const v = weightedAvg(entries)
    return v !== null ? Math.round(v) : null
  }
  const style = {
    tactical: styleVal(tacticalScores),
    positional: styleVal(positionalScores),
    aggressiveness: styleVal(aggressivenessScores),
    prophylaxis: styleVal(prophylaxisScores),
    endgame: styleVal(endgameScores)
  }
  const repertoireWhite = toRepRows(repWhite)
  const repertoireBlack = toRepRows(repBlack)
  const archetype = classifyPlayerArchetype({
    analyzedGames,
    style,
    repertoireWhite,
    repertoireBlack
  })
  const evolution = computeEvolutionDeltas(allDatedSamples, window, refMs)
  const cleanGames: PlayerGameSummary[] = summaries.map(({ weight: _w, ...rest }) => ({
    ...rest,
    opponentElo: opponentEloFromGame(rest.game, rest.side)
  }))

  const process = computePlayerCompetitiveProcess(
    processInputs,
    (() => {
      const ownPgnElos = summaries
        .map((s) => playerEloFromGame(s.game, s.side))
        .filter((v): v is number => v !== null)
        .sort((a, b) => a - b)
      if (ownPgnElos.length >= 3) {
        const mid = Math.floor(ownPgnElos.length / 2)
        return ownPgnElos.length % 2 === 0 ? (ownPgnElos[mid - 1] + ownPgnElos[mid]) / 2 : ownPgnElos[mid]
      }
      if (typeof options?.fideRating === 'number' && Number.isFinite(options.fideRating) && options.fideRating >= 400) {
        return options.fideRating
      }
      return estimatedElo
    })()
  )
  let humanLens: PlayerHumanLensSummary | null = null
  if (hlAuditedGames > 0 && hlEvaluatedMoves > 0) {
    const allEst = estimateMaiaEloFromLogLikelihood(hlLlSum, hlEvaluatedMoves)
    const ceilEst = estimateMaiaEloFromLogLikelihood(hlCeilLlSum, Math.max(1, hlCeilingMoves))
    const tc = games.every((g) => g.timeControl === 'blitz')
      ? 'blitz'
      : games.every((g) => g.timeControl === 'rapid')
        ? 'rapid'
        : 'standard'
    const featuredMoves = [...hlFeatured]
      .sort((a, b) => {
        const scoreA =
          (a.tags.includes('creative') ? 2.5 : 0) +
          (a.tags.includes('mature') ? Math.min(8, a.maturityRatio) : 0) +
          (a.tags.includes('venom') ? (a.practicalVenom ?? 0) * 0.35 : 0)
        const scoreB =
          (b.tags.includes('creative') ? 2.5 : 0) +
          (b.tags.includes('mature') ? Math.min(8, b.maturityRatio) : 0) +
          (b.tags.includes('venom') ? (b.practicalVenom ?? 0) * 0.35 : 0)
        return scoreB - scoreA
      })
      .slice(0, 8)
    humanLens = {
      auditedGames: hlAuditedGames,
      eligibleGames: analyzedGames,
      evaluatedMoves: hlEvaluatedMoves,
      maiaBlitzElo: allEst.maiaElo,
      maiaCeilingBlitzElo: ceilEst.maiaElo,
      otbEquivalentElo: allEst.maiaElo !== null ? maiaBlitzToOtbElo(allEst.maiaElo, tc) : null,
      otbCeilingElo: ceilEst.maiaElo !== null ? maiaBlitzToOtbElo(ceilEst.maiaElo, tc) : null,
      saturatedTop: allEst.saturatedTop,
      match1600Pct: Math.round((hlMatched1600 / hlEvaluatedMoves) * 1000) / 10,
      matureMoves: hlMature,
      creativeMoves: hlCreative,
      venomMoves: hlVenom,
      matureRate: Math.round((hlMature / hlEvaluatedMoves) * 1000) / 10,
      creativeRate: Math.round((hlCreative / hlEvaluatedMoves) * 1000) / 10,
      venomRate: Math.round((hlVenom / hlEvaluatedMoves) * 1000) / 10,
      featuredMoves
    }
  }

  return {
    totalGames: summaries.length,
    analyzedGames,
    pendingGames: Math.max(0, summaries.length - analyzedGames - excludedAnomalousGames),
    excludedAnomalousGames,
    estimatedElo,
    avgOpponentElo,
    opponentEloCount: pgnOpponentElos.length,
    overall,
    asWhite: buildSideRecord(summaries.filter((s) => s.side === 'w')),
    asBlack: buildSideRecord(summaries.filter((s) => s.side === 'b')),
    totalBlunders,
    totalMistakes,
    totalInaccuracies,
    totalBrilliant,
    totalProphylactic,
    totalSacrifices,
    phases: {
      opening: makePhaseSummary('opening'),
      middlegame: makePhaseSummary('middlegame'),
      endgame: makePhaseSummary('endgame')
    },
    reachedDistribution,
    style,
    archetype,
    repertoireWhite,
    repertoireBlack,
    games: cleanGames,
    timeWindow: window,
    evolution,
    unfilteredTotalGames: games.length,
    process,
    humanLens
  }
}
