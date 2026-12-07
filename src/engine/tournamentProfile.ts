export interface TournamentHistoryPoint {
  id: string
  name: string
  dateText: string | null
  rank: number | null
  playersCount: number
  points: number | null
  totalRounds: number | null
  performance: number | null
  fideRating?: number | null
  ratingUsed?: number | null
  scorePercent: number | null
  isFinal?: boolean
  currentRound?: number | null
  federation?: string | null
  opponentElo?: number | null
}

export interface TournamentResult extends TournamentHistoryPoint {
  scorePercent: number | null
  rankPercentile: number | null
}

export interface BestRank {
  id: string
  name: string
  rank: number
  playersCount: number
  percentile: number | null
}

export interface TournamentProfile {
  results: TournamentResult[]
  totalTournaments: number
  scoredTournaments: number
  finalTournaments: number
  partialTournaments: number
  totalPoints: number
  totalRounds: number
  overallScorePercent: number | null
  averageScorePercent: number | null
  averagePerformance: number | null
  bestPerformance: number | null
  bestRank: BestRank | null
  averageRankPercentile: number | null
  podiumFinishes: number
  top10PercentFinishes: number
  top25PercentFinishes: number
  scoreSpread: number | null
  last5ScorePercent: number | null
  previous5ScorePercent: number | null
  trend: number | null
  bestScore: TournamentResult | null
  startedTournaments: number
  firstYear: number | null
  lastYear: number | null
  yearsPlaying: number | null
  totalTournamentGames: number
  avgTournamentsPerYear: number | null
  avgGamesPerYear: number | null
  averageOpponentElo: number | null
  opponentEloSamples: number
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function average(values: number[]): number | null {
  if (!values.length) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function parseDateTimestamp(raw: string | null | undefined): number {
  if (!raw) return 0
  const iso = raw.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime()
  const dmy = raw.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/)
  if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])).getTime()
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

function scorePercentOf(
  points: number | null,
  rounds: number | null,
  fallback: number | null
): number | null {
  if (points !== null && rounds !== null && rounds > 0) {
    return round1(clamp((points / rounds) * 100, 0, 100))
  }
  return fallback
}

function rankPercentileOf(rank: number | null, playersCount: number): number | null {
  if (rank === null || playersCount <= 1) return null
  return round1(clamp(((playersCount - rank) / (playersCount - 1)) * 100, 0, 100))
}

export function isTournamentUnstarted(t: Pick<TournamentHistoryPoint, 'isFinal' | 'currentRound'>): boolean {
  return t.isFinal === false && (t.currentRound === undefined || t.currentRound === null || t.currentRound <= 0)
}

/**
 * Builds tournament-only metrics. Everything here can be computed from imported
 * Chess-Results snapshots, without PGN files or a Stockfish analysis.
 */
export function buildTournamentProfile(tournaments: TournamentHistoryPoint[]): TournamentProfile {
  const results: TournamentResult[] = tournaments
    .map((tournament) => {
      const unstarted = isTournamentUnstarted(tournament)
      return {
        ...tournament,
        scorePercent: unstarted ? null : scorePercentOf(tournament.points, tournament.totalRounds, tournament.scorePercent),
        rankPercentile: unstarted ? null : rankPercentileOf(tournament.rank, tournament.playersCount)
      }
    })
    .sort((a, b) => {
      const dateDiff = parseDateTimestamp(b.dateText) - parseDateTimestamp(a.dateText)
      return dateDiff !== 0 ? dateDiff : a.name.localeCompare(b.name)
    })

  const startedResults = results.filter((tournament) => !isTournamentUnstarted(tournament))
  const scored = startedResults.filter((tournament) => tournament.scorePercent !== null)
  const chronological = [...scored].sort((a, b) => {
    const dateDiff = parseDateTimestamp(a.dateText) - parseDateTimestamp(b.dateText)
    return dateDiff !== 0 ? dateDiff : a.name.localeCompare(b.name)
  })

  const weighted = startedResults.filter(
    (tournament) => tournament.points !== null && tournament.totalRounds !== null && tournament.totalRounds > 0
  )
  const totalPoints = weighted.reduce((sum, tournament) => sum + (tournament.points ?? 0), 0)
  const totalRounds = weighted.reduce((sum, tournament) => sum + (tournament.totalRounds ?? 0), 0)
  const overallScorePercent =
    totalRounds > 0 ? round1(clamp((totalPoints / totalRounds) * 100, 0, 100)) : null

  const scorePercents = scored.map((tournament) => tournament.scorePercent as number)
  const averageScorePercent = average(scorePercents)
  const performances = startedResults
    .map((tournament) => tournament.performance)
    .filter((value): value is number => value !== null)
  const averagePerformance = average(performances)
  const percentileValues = startedResults
    .map((tournament) => tournament.rankPercentile)
    .filter((value): value is number => value !== null)

  const ranked = startedResults.filter((tournament) => tournament.rank !== null && tournament.playersCount > 0)
  let bestRank: BestRank | null = null
  for (const tournament of ranked) {
    const candidate: BestRank = {
      id: tournament.id,
      name: tournament.name,
      rank: tournament.rank as number,
      playersCount: tournament.playersCount,
      percentile: tournament.rankPercentile
    }
    if (
      bestRank === null ||
      candidate.rank < bestRank.rank ||
      (candidate.rank === bestRank.rank && (candidate.percentile ?? -1) > (bestRank.percentile ?? -1))
    ) {
      bestRank = candidate
    }
  }

  const mean = averageScorePercent ?? 0
  const scoreSpread =
    scorePercents.length >= 2
      ? round1(Math.sqrt(scorePercents.reduce((sum, value) => sum + (value - mean) ** 2, 0) / scorePercents.length))
      : null

  const last5 = chronological.slice(-5)
  const previous5 = chronological.length > 5 ? chronological.slice(-10, -5) : []
  const last5ScorePercent = average(last5.map((tournament) => tournament.scorePercent as number))
  const previous5ScorePercent = average(previous5.map((tournament) => tournament.scorePercent as number))
  const trend =
    last5ScorePercent !== null && previous5ScorePercent !== null
      ? round1(last5ScorePercent - previous5ScorePercent)
      : null

  const bestScore =
    [...scored].sort(
      (a, b) =>
        (b.scorePercent as number) - (a.scorePercent as number) ||
        (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER)
    )[0] ?? null

  const validTimestamps = startedResults
    .map((t) => parseDateTimestamp(t.dateText))
    .filter((ts) => ts > 0)
  const validYears = validTimestamps.map((ts) => new Date(ts).getFullYear())
  const firstYear = validYears.length ? Math.min(...validYears) : null
  const lastYear = validYears.length ? Math.max(...validYears) : null
  const yearsPlaying =
    firstYear !== null && lastYear !== null ? Math.max(1, lastYear - firstYear + 1) : null
  const spanYearsForAvg =
    validTimestamps.length >= 2
      ? Math.max(1, (Math.max(...validTimestamps) - Math.min(...validTimestamps)) / (365.25 * 86400 * 1000))
      : yearsPlaying ?? 1

  const totalTournamentGames = startedResults.reduce((sum, t) => {
    const r = t.isFinal ? (t.totalRounds ?? t.currentRound ?? null) : (t.currentRound ?? null)
    if (r !== null && r > 0) return sum + r
    if (t.points !== null && t.points > 0) return sum + Math.ceil(t.points)
    return sum
  }, 0)

  const avgTournamentsPerYear =
    startedResults.length > 0 && yearsPlaying !== null
      ? round1(startedResults.length / spanYearsForAvg)
      : null
  const avgGamesPerYear =
    totalTournamentGames > 0 && yearsPlaying !== null
      ? round1(totalTournamentGames / spanYearsForAvg)
      : null

  // Opponent Elo estimation: direct opponentElo if present, else FIDE Rp - dp(p) inversion
  const fideDp = (scoreRatio: number): number => {
    if (scoreRatio >= 0.999) return 800
    if (scoreRatio <= 0.001) return -800
    return -400 * Math.log10(1 / scoreRatio - 1)
  }
  const opponentElos: number[] = []
  for (const t of startedResults) {
    if (t.opponentElo && t.opponentElo >= 400 && t.opponentElo <= 2900) {
      opponentElos.push(t.opponentElo)
      continue
    }
    if (t.performance && t.scorePercent !== null) {
      const p = clamp(t.scorePercent / 100, 0, 1)
      const inferred = Math.round(t.performance - fideDp(p))
      if (inferred >= 400 && inferred <= 2900) {
        opponentElos.push(inferred)
      }
    }
  }
  const avgOpp = average(opponentElos)

  return {
    results,
    totalTournaments: results.length,
    scoredTournaments: scored.length,
    finalTournaments: results.filter((tournament) => tournament.isFinal).length,
    partialTournaments: results.filter((tournament) => !tournament.isFinal).length,
    totalPoints,
    totalRounds,
    overallScorePercent,
    averageScorePercent: averageScorePercent !== null ? round1(averageScorePercent) : null,
    averagePerformance: averagePerformance !== null ? Math.round(averagePerformance) : null,
    bestPerformance: performances.length ? Math.max(...performances) : null,
    bestRank,
    averageRankPercentile: percentileValues.length
      ? round1(percentileValues.reduce((sum, value) => sum + value, 0) / percentileValues.length)
      : null,
    podiumFinishes: startedResults.filter((tournament) => tournament.rank !== null && tournament.rank <= 3).length,
    top10PercentFinishes: percentileValues.filter((value) => value >= 90).length,
    top25PercentFinishes: percentileValues.filter((value) => value >= 75).length,
    scoreSpread,
    last5ScorePercent: last5ScorePercent !== null ? round1(last5ScorePercent) : null,
    previous5ScorePercent: previous5ScorePercent !== null ? round1(previous5ScorePercent) : null,
    trend,
    bestScore,
    startedTournaments: startedResults.length,
    firstYear,
    lastYear,
    yearsPlaying,
    totalTournamentGames,
    avgTournamentsPerYear,
    avgGamesPerYear,
    averageOpponentElo: avgOpp !== null ? Math.round(avgOpp) : null,
    opponentEloSamples: opponentElos.length
  }
}
