import type { PlayerPairingHistory } from '../types'
import { expectedScore, scoreFromResult } from '../lib/eloChange'
import { normalizeName } from '../lib/utils'
import { detectTournamentTimeControl, type TournamentTimeControl } from './swissPairing'

export type FideRatingModality = TournamentTimeControl

export interface FideForecastTournament {
  id: string
  name: string
  dateText: string | null
  performance: number | null
  points: number | null
  totalRounds: number | null
  currentRound?: number | null
  isFinal?: boolean
}

export interface FideForecastProfile {
  standard: number | null
  rapid: number | null
  blitz: number | null
}

export interface FideRatingGame {
  tournamentId: string
  tournamentName: string
  date: Date
  modality: FideRatingModality
  opponentRating: number
  score: number
  estimatedFromTournament: boolean
}

export type FideForecastStatus =
  | 'rated'
  | 'no-games'
  | 'no-rating'
  | 'needs-more-games'
  | 'new-rating'
  | 'below-floor'

export interface FideModalityForecast {
  modality: FideRatingModality
  status: FideForecastStatus
  startRating: number | null
  startRatingSource: 'fide' | 'standard-fallback' | null
  /** Expected rating on the next published list (null if it would not be listed). */
  projectedRating: number | null
  /** Calculated rating even when it falls below the 1400 floor / 5-game threshold. */
  calculatedRating: number | null
  change: number | null
  published: boolean
  kFactor: number | null
  games: number
  currentMonthGames: number
  tournaments: number
  currentMonthTournaments: number
  gamesNeeded: number | null
  discardedZeroEvent: boolean
  seasonStartRating: number | null
  tournamentNames: string[]
}

export interface FideNextMonthForecast {
  currentMonthKey: string
  nextMonthKey: string
  standard: FideModalityForecast
  rapid: FideModalityForecast
  blitz: FideModalityForecast
  hasAnyGames: boolean
  usedTournamentEstimates: boolean
}

function roundHalfAwayFromZero(value: number): number {
  return value >= 0 ? Math.floor(value + 0.5) : Math.ceil(value - 0.5)
}

export function dpFromScore(score: number): number {
  if (score <= 0) return -800
  if (score >= 1) return 800
  const difference = Math.max(-800, Math.min(800, -400 * Math.log10(1 / score - 1)))
  return difference === 0 ? 0 : difference
}

export function parseTournamentEndDate(raw: string | null | undefined): Date | null {
  if (!raw) return null
  const isoMatches = [...raw.matchAll(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/g)]
  if (isoMatches.length) {
    const match = isoMatches[isoMatches.length - 1]
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    return Number.isNaN(date.getTime()) ? null : date
  }
  const dmyMatches = [...raw.matchAll(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/g)]
  if (dmyMatches.length) {
    const match = dmyMatches[dmyMatches.length - 1]
    const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]))
    return Number.isNaN(date.getTime()) ? null : date
  }
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? new Date(parsed) : null
}

export function monthKeyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function nextMonthKeyOf(date: Date): string {
  return monthKeyOf(new Date(date.getFullYear(), date.getMonth() + 1, 1))
}

function sameMonth(date: Date, now: Date): boolean {
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth()
}

export function fideKFactor(rating: number, birthYear: number | null | undefined, year: number): number {
  const age = birthYear ? year - birthYear : null
  if (age !== null && age <= 18 && rating < 2300) return 40
  if (rating >= 2400) return 10
  return 20
}

function effectiveK(baseK: number, games: number): number {
  if (games <= 0) return baseK
  if (baseK * games <= 700) return baseK
  return Math.floor(700 / games)
}

function positiveRating(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && value > 0 ? value : null
}

function prepareGames(
  tournaments: FideForecastTournament[],
  pairings: PlayerPairingHistory[],
  player: { id: string; name: string },
  now: Date
): FideRatingGame[] {
  const tournamentMap = new Map(tournaments.map((tournament) => [tournament.id, tournament]))
  const playerNormalized = normalizeName(player.name)
  const windowStart = new Date(now.getFullYear(), now.getMonth() - 26, 1)
  const windowEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999)
  const inWindow = (date: Date | null): date is Date =>
    Boolean(date && date >= windowStart && date <= windowEnd)
  const games: FideRatingGame[] = []
  const tournamentsWithPairings = new Set<string>()

  for (const pairing of pairings) {
    const tournament = tournamentMap.get(pairing.tournamentId)
    if (!tournament) continue
    const date = parseTournamentEndDate(tournament.dateText ?? pairing.dateText)
    if (!inWindow(date)) continue
    let side: 'white' | 'black' | null = null
    if (pairing.whitePlayerId === player.id) side = 'white'
    else if (pairing.blackPlayerId === player.id) side = 'black'
    else if (normalizeName(pairing.whiteName) === playerNormalized) side = 'white'
    else if (normalizeName(pairing.blackName) === playerNormalized) side = 'black'
    if (!side) continue
    tournamentsWithPairings.add(tournament.id)
    const score = scoreFromResult(pairing.result, side)
    if (score === null) continue
    const opponentRating = positiveRating(
      side === 'white' ? pairing.blackRating : pairing.whiteRating
    )
    if (opponentRating === null) continue
    games.push({
      tournamentId: tournament.id,
      tournamentName: tournament.name,
      date,
      modality: detectTournamentTimeControl(tournament.name),
      opponentRating,
      score,
      estimatedFromTournament: false
    })
  }

  // Fallback for older/manual imports that have no pairing rows: approximate
  // the tournament from its final points and performance rating.
  for (const tournament of tournaments) {
    if (tournamentsWithPairings.has(tournament.id)) continue
    const date = parseTournamentEndDate(tournament.dateText)
    if (!inWindow(date)) continue
    const points = tournament.points
    if (points === null || points < 0) continue
    const rounds = tournament.isFinal
      ? tournament.totalRounds ?? tournament.currentRound ?? null
      : tournament.currentRound ?? tournament.totalRounds ?? null
    if (rounds === null || rounds <= 0) continue
    if (!tournament.performance || tournament.performance <= 0) continue
    const scoreRatio = Math.min(1, Math.max(0, points / rounds))
    const opponentAverage = tournament.performance - dpFromScore(scoreRatio)
    if (!Number.isFinite(opponentAverage) || opponentAverage <= 0) continue
    const gamesCount = Math.max(1, Math.round(rounds))
    const scorePerGame = points / gamesCount
    const modality = detectTournamentTimeControl(tournament.name)
    for (let index = 0; index < gamesCount; index += 1) {
      games.push({
        tournamentId: tournament.id,
        tournamentName: tournament.name,
        date,
        modality,
        opponentRating: Math.round(opponentAverage),
        score: scorePerGame,
        estimatedFromTournament: true
      })
    }
  }

  return games
}

function summarizeGames(games: FideRatingGame[]) {
  const tournamentMap = new Map<string, FideRatingGame['tournamentName']>()
  for (const game of games) tournamentMap.set(game.tournamentId, game.tournamentName)
  return {
    games: games.length,
    tournaments: tournamentMap.size,
    tournamentNames: [...tournamentMap.values()]
  }
}

function computeRatedForecast(
  modality: FideRatingModality,
  startRating: number,
  startRatingSource: 'fide' | 'standard-fallback',
  games: FideRatingGame[],
  now: Date,
  birthYear: number | null | undefined
): FideModalityForecast {
  const monthGames = games.filter(
    (game) => game.modality === modality && sameMonth(game.date, now)
  )
  const summary = summarizeGames(monthGames)
  const base = {
    modality,
    startRating,
    startRatingSource,
    seasonStartRating: startRating,
    currentMonthGames: summary.games,
    currentMonthTournaments: summary.tournaments,
    discardedZeroEvent: false
  }
  if (!monthGames.length) {
    if (startRatingSource === 'standard-fallback') {
      return {
        ...base,
        status: 'no-rating',
        projectedRating: null,
        calculatedRating: null,
        change: null,
        published: false,
        kFactor: null,
        games: 0,
        tournaments: 0,
        gamesNeeded: null,
        tournamentNames: []
      }
    }
    return {
      ...base,
      status: 'no-games',
      projectedRating: startRating,
      calculatedRating: startRating,
      change: 0,
      published: true,
      kFactor: null,
      games: 0,
      tournaments: 0,
      gamesNeeded: null,
      tournamentNames: []
    }
  }
  const baseK = fideKFactor(startRating, birthYear, now.getFullYear())
  const kFactor = effectiveK(baseK, monthGames.length)
  let sum = 0
  for (const game of monthGames) {
    let difference = game.opponentRating - startRating
    if (startRating < 2650 && Math.abs(difference) > 400) {
      difference = Math.sign(difference) * 400
    }
    const expected = expectedScore(startRating, startRating + difference)
    sum += game.score - expected
  }
  const change = roundHalfAwayFromZero(sum * kFactor)
  const calculated = startRating + change
  const published = calculated >= 1400
  return {
    ...base,
    status: published ? 'rated' : 'below-floor',
    projectedRating: published ? calculated : null,
    calculatedRating: calculated,
    change,
    published,
    kFactor,
    games: summary.games,
    tournaments: summary.tournaments,
    gamesNeeded: null,
    tournamentNames: summary.tournamentNames
  }
}

function initialRatingFromGames(games: FideRatingGame[]): number {
  const n = games.length
  const sumOpponents = games.reduce((sum, game) => sum + game.opponentRating, 0)
  const sumScores = games.reduce((sum, game) => sum + game.score, 0)
  const averageWithHypotheticals = (sumOpponents + 3600) / (n + 2)
  const adjustedScore = (sumScores + 1) / (n + 2)
  const raw = Math.round(averageWithHypotheticals + dpFromScore(adjustedScore))
  return Math.min(2200, raw)
}

function computeUnratedForecast(
  modality: FideRatingModality,
  games: FideRatingGame[],
  now: Date
): FideModalityForecast {
  const monthGames = games.filter(
    (game) => game.modality === modality && sameMonth(game.date, now)
  )
  const pooled = games.filter((game) => game.modality === modality)
  const monthSummary = summarizeGames(monthGames)
  const tournaments = new Map<string, { date: Date; games: FideRatingGame[] }>()
  for (const game of pooled) {
    const entry = tournaments.get(game.tournamentId) ?? {
      date: game.date,
      games: []
    }
    entry.games.push(game)
    if (game.date < entry.date) entry.date = game.date
    tournaments.set(game.tournamentId, entry)
  }
  const ordered = [...tournaments.entries()].sort(
    (a, b) => a[1].date.getTime() - b[1].date.getTime() || a[0].localeCompare(b[0])
  )
  let discardedZeroEvent = false
  let usable = pooled
  if (ordered.length) {
    const first = ordered[0][1].games
    const firstScore = first.reduce((sum, game) => sum + game.score, 0)
    if (firstScore === 0) {
      discardedZeroEvent = true
      const firstId = ordered[0][0]
      usable = pooled.filter((game) => game.tournamentId !== firstId)
    }
  }
  const summary = summarizeGames(usable)
  const base = {
    modality,
    startRating: null,
    startRatingSource: null,
    seasonStartRating: null,
    kFactor: null,
    currentMonthGames: monthSummary.games,
    currentMonthTournaments: monthSummary.tournaments,
    discardedZeroEvent
  }
  if (!usable.length) {
    return {
      ...base,
      status: 'no-games',
      projectedRating: null,
      calculatedRating: null,
      change: null,
      published: false,
      games: 0,
      tournaments: 0,
      gamesNeeded: 5,
      tournamentNames: []
    }
  }
  const gamesNeeded = Math.max(0, 5 - usable.length)
  const calculated = initialRatingFromGames(usable)
  if (usable.length < 5) {
    return {
      ...base,
      status: 'needs-more-games',
      projectedRating: null,
      calculatedRating: calculated,
      change: null,
      published: false,
      games: summary.games,
      tournaments: summary.tournaments,
      gamesNeeded,
      tournamentNames: summary.tournamentNames
    }
  }
  if (calculated < 1400) {
    return {
      ...base,
      status: 'below-floor',
      projectedRating: null,
      calculatedRating: calculated,
      change: null,
      published: false,
      games: summary.games,
      tournaments: summary.tournaments,
      gamesNeeded: 0,
      tournamentNames: summary.tournamentNames
    }
  }
  return {
    ...base,
    status: 'new-rating',
    projectedRating: calculated,
    calculatedRating: calculated,
    change: null,
    published: true,
    games: summary.games,
    tournaments: summary.tournaments,
    gamesNeeded: 0,
    tournamentNames: summary.tournamentNames
  }
}

function resolveStartRating(
  modality: FideRatingModality,
  profile: FideForecastProfile | null | undefined
): { rating: number | null; source: 'fide' | 'standard-fallback' | null } {
  if (!profile) return { rating: null, source: null }
  const own = positiveRating(profile[modality])
  if (own !== null) return { rating: own, source: 'fide' }
  if (modality !== 'standard') {
    const standard = positiveRating(profile.standard)
    if (standard !== null) return { rating: standard, source: 'standard-fallback' }
  }
  return { rating: null, source: null }
}

export function estimateNextMonthFideRating(input: {
  player: { id: string; name: string; birthYear?: number | null }
  profile: FideForecastProfile | null | undefined
  tournaments: FideForecastTournament[]
  pairings: PlayerPairingHistory[]
  now?: Date
}): FideNextMonthForecast {
  const now = input.now ?? new Date()
  const games = prepareGames(input.tournaments, input.pairings, input.player, now)
  const forecasts = {} as Record<FideRatingModality, FideModalityForecast>
  for (const modality of ['standard', 'rapid', 'blitz'] as const) {
    const start = resolveStartRating(modality, input.profile)
    if (start.rating !== null && start.source) {
      forecasts[modality] = computeRatedForecast(
        modality,
        start.rating,
        start.source,
        games,
        now,
        input.player.birthYear
      )
    } else {
      forecasts[modality] = computeUnratedForecast(modality, games, now)
    }
  }
  return {
    currentMonthKey: monthKeyOf(now),
    nextMonthKey: nextMonthKeyOf(now),
    standard: forecasts.standard,
    rapid: forecasts.rapid,
    blitz: forecasts.blitz,
    hasAnyGames: games.length > 0,
    usedTournamentEstimates: games.some(
      (game) =>
        game.estimatedFromTournament &&
        (sameMonth(game.date, now) || forecasts[game.modality].startRating === null)
    )
  }
}
