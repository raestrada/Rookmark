export interface TournamentStatPlayer {
  ratingUsed: number | null
  fideRating?: number | null
  age?: number | null
  title?: string | null
  federation?: string | null
}

export interface RatingBandStat {
  id: string
  labelEs: string
  labelEn: string
  count: number
  percent: number
}

export interface FederationStat {
  code: string
  count: number
}

export interface TournamentStats {
  players: number
  ratedPlayers: number
  unratedPlayers: number
  averageRating: number | null
  averageFideRating: number | null
  averageAge: number | null
  medianRating: number | null
  minRating: number | null
  maxRating: number | null
  titledPlayers: number
  bands: RatingBandStat[]
  federations: FederationStat[]
}

const RATING_BANDS: Array<{ id: string; labelEs: string; labelEn: string; min: number; max: number | null }> = [
  { id: 'under-1200', labelEs: '< 1200', labelEn: '< 1200', min: 1, max: 1200 },
  { id: '1200-1399', labelEs: '1200–1399', labelEn: '1200–1399', min: 1200, max: 1400 },
  { id: '1400-1599', labelEs: '1400–1599', labelEn: '1400–1599', min: 1400, max: 1600 },
  { id: '1600-1799', labelEs: '1600–1799', labelEn: '1600–1799', min: 1600, max: 1800 },
  { id: '1800-1999', labelEs: '1800–1999', labelEn: '1800–1999', min: 1800, max: 2000 },
  { id: '2000-2199', labelEs: '2000–2199', labelEn: '2000–2199', min: 2000, max: 2200 },
  { id: '2200-plus', labelEs: '2200+', labelEn: '2200+', min: 2200, max: null }
]

function roundOne(value: number): number {
  return Math.round(value * 10) / 10
}

export function calculateTournamentStats(players: TournamentStatPlayer[]): TournamentStats {
  const ratings = players
    .map((player) => player.ratingUsed)
    .filter((rating): rating is number => rating !== null && rating > 0)
    .sort((a, b) => a - b)
  const fideRatings = players
    .map((player) => player.fideRating ?? null)
    .filter((rating): rating is number => rating !== null && rating > 0)
  const ages = players
    .map((player) => player.age ?? null)
    .filter((age): age is number => age !== null && age > 0)
  const average = (values: number[]): number | null =>
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  const median =
    ratings.length === 0
      ? null
      : ratings.length % 2 === 1
        ? ratings[(ratings.length - 1) / 2]
        : (ratings[ratings.length / 2 - 1] + ratings[ratings.length / 2]) / 2
  const total = players.length
  const bands: RatingBandStat[] = RATING_BANDS.map((band) => {
    const count = ratings.filter(
      (rating) => rating >= band.min && (band.max === null || rating < band.max)
    ).length
    return {
      id: band.id,
      labelEs: band.labelEs,
      labelEn: band.labelEn,
      count,
      percent: total ? roundOne((count / total) * 100) : 0
    }
  })
  const unratedCount = players.filter(
    (player) => player.ratingUsed === null || player.ratingUsed <= 0
  ).length
  bands.push({
    id: 'unrated',
    labelEs: 'Sin Elo',
    labelEn: 'Unrated',
    count: unratedCount,
    percent: total ? roundOne((unratedCount / total) * 100) : 0
  })
  const federationCounts = new Map<string, number>()
  for (const player of players) {
    const code = player.federation?.trim().toUpperCase()
    if (!code) continue
    federationCounts.set(code, (federationCounts.get(code) ?? 0) + 1)
  }
  const federations = [...federationCounts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
  const averageRating = average(ratings)
  const averageFideRating = average(fideRatings)
  const averageAge = average(ages)
  return {
    players: total,
    ratedPlayers: ratings.length,
    unratedPlayers: unratedCount,
    averageRating: averageRating === null ? null : roundOne(averageRating),
    averageFideRating: averageFideRating === null ? null : roundOne(averageFideRating),
    averageAge: averageAge === null ? null : roundOne(averageAge),
    medianRating: median === null ? null : roundOne(median),
    minRating: ratings.length ? ratings[0] : null,
    maxRating: ratings.length ? ratings[ratings.length - 1] : null,
    titledPlayers: players.filter((player) => Boolean(player.title?.trim())).length,
    bands,
    federations
  }
}
