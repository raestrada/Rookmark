import { normalizeName } from './utils'

/**
 * Generic shape used by the player picker. Both `FollowedPlayer` and the
 * database `PlayerDirectoryEntry` satisfy it.
 */
export interface PlayerSearchItem {
  id: string
  name: string
  normalizedName?: string | null
  federation?: string | null
  club?: string | null
  fideId?: string | null
  rating?: number | null
  fideRating?: number | null
  isFollowed?: boolean
  isPrimary?: boolean
}

export function tokenizePlayerQuery(query: string): string[] {
  return normalizeName(query).split(/\s+/).filter(Boolean)
}

function startsWord(text: string, token: string): boolean {
  return text.startsWith(token) || text.includes(` ${token}`)
}

/**
 * Score how well a player matches a free-text query. A negative score means
 * the player must be filtered out. The score intentionally favors exact name
 * matches, then name prefixes and word starts, and only then federation,
 * club or FIDE metadata.
 */
export function scorePlayerMatch(player: PlayerSearchItem, query: string): number {
  const tokens = tokenizePlayerQuery(query)
  if (!tokens.length) return 0

  const joined = tokens.join(' ')
  const name = player.normalizedName?.trim() || normalizeName(player.name)
  const federation = normalizeName(player.federation ?? '')
  const club = player.club ?? ''
  const fideId = player.fideId?.trim() ?? ''
  const haystack = normalizeName([player.name, federation, club, fideId].filter(Boolean).join(' '))

  if (!tokens.every((token) => haystack.includes(token))) return -1

  let score = 0
  if (name === joined) score += 1200
  else if (name.startsWith(joined)) score += 850
  else if (name.includes(joined)) score += 560
  else score += 220

  for (const token of tokens) {
    if (startsWord(name, token)) score += 130
    else if (name.includes(token)) score += 65
    else score += 15
  }

  if (fideId) {
    const normalizedFide = normalizeName(fideId)
    if (normalizedFide === joined) score += 900
    else if (tokens.every((token) => normalizedFide.includes(token))) score += 140
  }

  if (federation && tokens.length === 1 && federation === tokens[0]) score += 180
  if (club) {
    const normalizedClub = normalizeName(club)
    if (tokens.every((token) => normalizedClub.includes(token))) score += 60
  }

  return score
}

/**
 * Filters and sorts candidates by match quality, then by product priority:
 * primary favorite, followed player, rating and finally name.
 */
export function rankPlayerMatches<T extends PlayerSearchItem>(
  players: readonly T[],
  query: string,
  limit = 40
): T[] {
  return players
    .map((player) => ({ player, score: scorePlayerMatch(player, query) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      if (Boolean(b.player.isPrimary) !== Boolean(a.player.isPrimary)) {
        return b.player.isPrimary ? 1 : -1
      }
      if (Boolean(b.player.isFollowed) !== Boolean(a.player.isFollowed)) {
        return b.player.isFollowed ? 1 : -1
      }
      const ratingDiff =
        (b.player.fideRating ?? b.player.rating ?? 0) - (a.player.fideRating ?? a.player.rating ?? 0)
      if (ratingDiff !== 0) return ratingDiff
      return a.player.name.localeCompare(b.player.name, 'es', { sensitivity: 'base' })
    })
    .slice(0, limit)
    .map((entry) => entry.player)
}
