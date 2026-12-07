import type { FollowedPlayer, Game, GamePhase } from '../types'
import { buildReplay } from '../lib/pgn'
import { normalizeName } from '../lib/utils'
import { enrichGameAnalysis, isAnalysisEnriched, type FullGameAnalysis } from './analysis'
import { classifyPlayerArchetype, type PlayerArchetype } from './playerArchetype'
import type { OpeningFamily } from './openings'
import {
  computeRecencyWeightedStockfishElo,
  estimateEloFromAcpl,
  parseStrengthDateMs
} from './strengthModel'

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
  dateMs?: number | null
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

export function detectPlayerSide(player: Pick<FollowedPlayer, 'name' | 'normalizedName'>, game: Game): PlayerSide | null {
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

function avg(values: number[]): number | null {
  if (!values.length) return null
  return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10
}

function buildSideRecord(items: PlayerGameSummary[]): SideRecord {
  const wins = items.filter((i) => i.outcome === 'win').length
  const draws = items.filter((i) => i.outcome === 'draw').length
  const losses = items.filter((i) => i.outcome === 'loss').length
  const decided = wins + draws + losses
  const scorePercent = decided ? Math.round(((wins + draws * 0.5) / decided) * 100) : 0
  const validForEngine = items.filter((i) => !i.anomaly)
  const accs = validForEngine.map((i) => i.accuracy).filter((v): v is number => v !== null)
  const acpls = validForEngine.map((i) => i.acpl).filter((v): v is number => v !== null)
  return {
    games: items.length,
    wins,
    draws,
    losses,
    scorePercent,
    avgAccuracy: avg(accs),
    avgAcpl: avg(acpls) !== null ? Math.round(avg(acpls)!) : null
  }
}

export interface PlayerCoachingProfileOptions {
  tournamentDates?: Map<string, string | null>
  birthYear?: number | null
  referenceDateMs?: number
}

export function buildPlayerCoachingProfile(
  player: FollowedPlayer,
  games: Game[],
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>,
  options?: PlayerCoachingProfileOptions
): PlayerCoachingProfile {
  const summaries: PlayerGameSummary[] = []

  const phaseAccs: Record<GamePhase, number[]> = { opening: [], middlegame: [], endgame: [] }
  const phaseAcpls: Record<GamePhase, number[]> = { opening: [], middlegame: [], endgame: [] }
  const phaseMoves: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const phaseBlunders: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const phaseMistakes: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const reachedDistribution = { opening: 0, middlegame: 0, endgame: 0 }

  const tacticalScores: number[] = []
  const positionalScores: number[] = []
  const aggressivenessScores: number[] = []
  const prophylaxisScores: number[] = []
  const endgameScores: number[] = []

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
    wins: number
    draws: number
    losses: number
    accs: number[]
  }
  const repWhite = new Map<string, RepAcc>()
  const repBlack = new Map<string, RepAcc>()

  for (const game of games) {
    const side = detectPlayerSide(player, game)
    const outcome = gameOutcome(game.result, side)
    const cached = analyses.get(game.id)
    const fallbackDateText = game.tournamentId ? options?.tournamentDates?.get(game.tournamentId) ?? null : null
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

    if (!enriched || !side) {
      summaries.push({
        game,
        side,
        outcome,
        analyzed: false,
        depth: cached?.depth ?? null,
        accuracy: enriched && side ? Math.round((side === 'w' ? enriched.whiteAccuracy : enriched.blackAccuracy) * 10) / 10 : null,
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
        dateMs
      })
      continue
    }

    const plies = enriched.moves.length
    const anomaly = detectGameAnomaly(plies)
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

      if (sidePhases) {
        for (const phase of ['opening', 'middlegame', 'endgame'] as GamePhase[]) {
          const pm = sidePhases[phase]
          if (pm.moves > 0) {
            phaseMoves[phase] += pm.moves
            phaseBlunders[phase] += pm.blunders
            phaseMistakes[phase] += pm.mistakes
            if (pm.accuracy !== null) phaseAccs[phase].push(pm.accuracy)
            if (pm.acpl !== null) phaseAcpls[phase].push(pm.acpl)
          }
        }
      }

      if (sideStyle) {
        if (sideStyle.tacticalScore !== null) tacticalScores.push(sideStyle.tacticalScore)
        if (sideStyle.positionalScore !== null) positionalScores.push(sideStyle.positionalScore)
        aggressivenessScores.push(sideStyle.aggressiveness)
        if (sideStyle.prophylaxisScore !== null) prophylaxisScores.push(sideStyle.prophylaxisScore)
        if (sideStyle.endgameScore !== null) endgameScores.push(sideStyle.endgameScore)
      }

      if (enriched.opening) {
        const map = isWhite ? repWhite : repBlack
        const key = `${enriched.opening.eco}|${enriched.opening.name}`
        const existing = map.get(key) ?? {
          eco: enriched.opening.eco,
          name: enriched.opening.name,
          family: enriched.opening.family,
          games: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          accs: []
        }
        existing.games += 1
        if (outcome === 'win') existing.wins += 1
        else if (outcome === 'draw') existing.draws += 1
        else if (outcome === 'loss') existing.losses += 1
        existing.accs.push(accuracy)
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
      dateMs
    })
  }

  const toRepRows = (map: Map<string, RepAcc>): OpeningRepertoireRow[] =>
    [...map.values()]
      .map((entry) => {
        const decided = entry.wins + entry.draws + entry.losses
        return {
          eco: entry.eco,
          name: entry.name,
          family: entry.family,
          games: entry.games,
          wins: entry.wins,
          draws: entry.draws,
          losses: entry.losses,
          scorePercent: decided ? Math.round(((entry.wins + entry.draws * 0.5) / decided) * 100) : 0,
          avgAccuracy: avg(entry.accs)
        }
      })
      .sort((a, b) => b.games - a.games || b.scorePercent - a.scorePercent)

  const makePhaseSummary = (phase: GamePhase): PhaseSummary => ({
    gamesWithPhase: phaseAccs[phase].length,
    moves: phaseMoves[phase],
    avgAccuracy: avg(phaseAccs[phase]),
    avgAcpl: avg(phaseAcpls[phase]) !== null ? Math.round(avg(phaseAcpls[phase])!) : null,
    blunders: phaseBlunders[phase],
    mistakes: phaseMistakes[phase]
  })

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
  const estimatedElo =
    analyzedGames > 0
      ? computeRecencyWeightedStockfishElo(sfSamples, {
          birthYear: options?.birthYear ?? player.birthYear,
          referenceDateMs: options?.referenceDateMs
        }).elo
      : null

  const pgnOpponentElos: number[] = []
  for (const s of summaries) {
    if (!s.side) continue
    const tag = s.side === 'w' ? 'BlackElo' : 'WhiteElo'
    const match = s.game.pgn.match(new RegExp(`\\[${tag}\\s+"(\\d{3,4})"\\]`))
    const elo = match ? Number(match[1]) : NaN
    if (Number.isFinite(elo) && elo >= 400 && elo <= 2900) pgnOpponentElos.push(elo)
  }
  const avgOpponentElo = pgnOpponentElos.length
    ? Math.round(pgnOpponentElos.reduce((sum, v) => sum + v, 0) / pgnOpponentElos.length)
    : null

  const style = {
    tactical: avg(tacticalScores) !== null ? Math.round(avg(tacticalScores)!) : null,
    positional: avg(positionalScores) !== null ? Math.round(avg(positionalScores)!) : null,
    aggressiveness: avg(aggressivenessScores) !== null ? Math.round(avg(aggressivenessScores)!) : null,
    prophylaxis: avg(prophylaxisScores) !== null ? Math.round(avg(prophylaxisScores)!) : null,
    endgame: avg(endgameScores) !== null ? Math.round(avg(endgameScores)!) : null
  }
  const repertoireWhite = toRepRows(repWhite)
  const repertoireBlack = toRepRows(repBlack)
  const archetype = classifyPlayerArchetype({
    analyzedGames,
    style,
    repertoireWhite,
    repertoireBlack
  })

  return {
    totalGames: games.length,
    analyzedGames,
    pendingGames: Math.max(0, games.length - analyzedGames - excludedAnomalousGames),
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
    games: summaries
  }
}
