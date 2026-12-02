import type { FollowedPlayer, ParsedGame } from '../types'
import { parsePgnGames } from './pgn'
import { normalizeName } from './utils'

export interface OnlineHandles {
  lichessUser: string | null
  chessComUser: string | null
}

export interface OnlineSyncSummary {
  fetched: number
  added: number
  duplicates: number
  sources: {
    broadcasts: number
    lichessUser: number
    chessCom: number
  }
}

export interface OnlineGameStore {
  getPlayerOnlineHandles(playerId: string): OnlineHandles
  getPlayerTournamentHistory(playerId: string): Array<{ name: string }>
  saveGame(game: ParsedGame, tournamentId?: string | null): Promise<{ id: string; duplicate: boolean }>
  linkGameToPlayer(gameId: string, playerId: string): Promise<void>
}

interface BroadcastSearchResponse {
  currentPageResults?: Array<{
    tour?: {
      id?: string
      name?: string
      info?: {
        players?: string
      }
    }
  }>
}

function cleanHandle(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim().replace(/^@/, '')
  if (!trimmed) return null
  // Extract username if user pasted full profile URL
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const url = new URL(trimmed)
      const parts = url.pathname.split('/').filter(Boolean)
      if (url.hostname.includes('lichess.org') && parts[0] === '@' && parts[1]) return parts[1]
      if (url.hostname.includes('lichess.org') && parts[0]?.startsWith('@')) return parts[0].slice(1)
      if (url.hostname.includes('chess.com') && parts[0] === 'member' && parts[1]) return parts[1]
      if (parts.at(-1)) return parts.at(-1) ?? null
    }
  } catch {
    // Fall through to plain username
  }
  return trimmed.replace(/[^A-Za-z0-9_-]/g, '') || null
}

function nameTokens(raw: string): string[] {
  return normalizeName(raw)
    .split(/\s+/)
    .filter((t) => t.length >= 2)
}

function extractPgnTag(pgn: string, tag: string): string | null {
  const match = pgn.match(new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`, 'i'))
  return match?.[1]?.trim() || null
}

/**
 * Checks whether a broadcast PGN game belongs to the followed player.
 * Uses FIDE ID when present in PGN headers, otherwise requires strict token overlap
 * including the primary surname token to prevent false positives.
 */
export function doesGameMatchFollowedPlayer(
  player: Pick<FollowedPlayer, 'name' | 'fideId'>,
  game: Pick<ParsedGame, 'white' | 'black' | 'pgn'>
): boolean {
  const fide = player.fideId?.replace(/\D/g, '')
  if (fide) {
    const wFide = extractPgnTag(game.pgn, 'WhiteFideId')?.replace(/\D/g, '')
    const bFide = extractPgnTag(game.pgn, 'BlackFideId')?.replace(/\D/g, '')
    if (wFide === fide || bFide === fide) return true
    if (wFide && bFide && wFide !== fide && bFide !== fide) return false
  }

  const playerTokens = nameTokens(player.name)
  if (!playerTokens.length) return false

  // Primary surname is the first token before comma when formatted as "SURNAME, Name"
  const surnamePart = player.name.includes(',') ? player.name.split(',')[0] : player.name
  const primarySurname = nameTokens(surnamePart)[0] ?? playerTokens[0]

  const matchesSide = (sideName: string): boolean => {
    const sideTokens = nameTokens(sideName)
    if (!sideTokens.length) return false
    const sideSet = new Set(sideTokens)
    if (!sideSet.has(primarySurname)) return false
    let hits = 0
    for (const token of playerTokens) {
      if (sideSet.has(token)) hits += 1
    }
    const minRequired = playerTokens.length === 1 ? 1 : 2
    return hits >= minRequired && hits / Math.min(playerTokens.length, sideTokens.length) >= 0.65
  }

  return matchesSide(game.white) || matchesSide(game.black)
}

function buildBroadcastQueries(
  player: Pick<FollowedPlayer, 'name'>,
  recentTournamentName?: string | null
): string[] {
  const queries: string[] = []
  if (player.name.includes(',')) {
    const [last, first] = player.name.split(',').map((s) => s.trim())
    const lastFirst = `${last.split(/\s+/)[0] ?? ''} ${first.split(/\s+/)[0] ?? ''}`.trim()
    if (lastFirst.length >= 4) queries.push(lastFirst)
  } else {
    const parts = player.name.trim().split(/\s+/).slice(0, 2).join(' ')
    if (parts.length >= 4) queries.push(parts)
  }

  if (recentTournamentName) {
    const cleanTour = recentTournamentName
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .slice(0, 3)
      .join(' ')
    if (cleanTour.length >= 5 && !queries.includes(cleanTour)) {
      queries.push(cleanTour)
    }
  }
  return queries
}

export async function fetchLichessBroadcastGamesForPlayer(
  player: Pick<FollowedPlayer, 'name' | 'fideId'>,
  recentTournamentName?: string | null,
  signal?: AbortSignal
): Promise<ParsedGame[]> {
  const queries = buildBroadcastQueries(player, recentTournamentName)
  if (!queries.length) return []

  const tourIds = new Set<string>()
  for (const q of queries) {
    if (signal?.aborted) break
    try {
      const res = await fetch(`https://lichess.org/api/broadcast/search?q=${encodeURIComponent(q)}`, { signal })
      if (!res.ok) continue
      const data = (await res.json()) as BroadcastSearchResponse
      for (const item of data.currentPageResults ?? []) {
        const id = item.tour?.id
        if (!id) continue
        tourIds.add(id)
        if (tourIds.size >= 4) break
      }
    } catch {
      // Ignore transient network errors per query
    }
    if (tourIds.size >= 4) break
  }

  const matched: ParsedGame[] = []
  for (const tourId of tourIds) {
    if (signal?.aborted) break
    try {
      const res = await fetch(`https://lichess.org/api/broadcast/${encodeURIComponent(tourId)}.pgn`, {
        headers: { Accept: 'application/x-chess-pgn' },
        signal
      })
      if (!res.ok) continue
      const pgnText = await res.text()
      const { games } = parsePgnGames(pgnText, 'lichess')
      for (const game of games) {
        if (doesGameMatchFollowedPlayer(player, game)) {
          matched.push(game)
        }
      }
    } catch {
      // Ignore individual broadcast download errors
    }
  }
  return matched
}

export async function fetchLichessUserGames(
  username: string,
  maxGames = 40,
  signal?: AbortSignal
): Promise<ParsedGame[]> {
  const clean = cleanHandle(username)
  if (!clean) return []
  const res = await fetch(
    `https://lichess.org/api/games/user/${encodeURIComponent(clean)}?max=${maxGames}&clocks=false&evals=false&opening=true`,
    { headers: { Accept: 'application/x-chess-pgn' }, signal }
  )
  if (!res.ok) {
    if (res.status === 404) return []
    throw new Error(`lichess-http-${res.status}`)
  }
  const pgn = await res.text()
  return parsePgnGames(pgn, 'lichess').games
}

export async function fetchChessComUserGames(
  username: string,
  maxArchives = 2,
  maxGames = 50,
  signal?: AbortSignal
): Promise<ParsedGame[]> {
  const clean = cleanHandle(username)?.toLowerCase()
  if (!clean) return []
  const archivesRes = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(clean)}/games/archives`,
    { signal }
  )
  if (!archivesRes.ok) {
    if (archivesRes.status === 404) return []
    throw new Error(`chesscom-http-${archivesRes.status}`)
  }
  const data = (await archivesRes.json()) as { archives?: string[] }
  const archives = (data.archives ?? []).slice(-maxArchives).reverse()
  const collected: ParsedGame[] = []

  for (const archiveUrl of archives) {
    if (signal?.aborted || collected.length >= maxGames) break
    try {
      const pgnRes = await fetch(`${archiveUrl}/pgn`, { signal })
      if (!pgnRes.ok) continue
      const pgnText = await pgnRes.text()
      const { games } = parsePgnGames(pgnText, 'chess.com')
      for (const g of games) {
        collected.push(g)
        if (collected.length >= maxGames) break
      }
    } catch {
      // Ignore individual archive failure
    }
  }
  return collected
}

export async function syncPlayerOnlineGames(
  store: OnlineGameStore,
  player: Pick<FollowedPlayer, 'id' | 'name' | 'fideId'>,
  options?: { signal?: AbortSignal; maxUserGames?: number }
): Promise<OnlineSyncSummary> {
  const handles = store.getPlayerOnlineHandles(player.id)
  const history = store.getPlayerTournamentHistory(player.id)
  const latestTournament = history[0]?.name ?? null

  const broadcastGames = await fetchLichessBroadcastGamesForPlayer(player, latestTournament, options?.signal)
  const lichessUserGames = handles.lichessUser
    ? await fetchLichessUserGames(handles.lichessUser, options?.maxUserGames ?? 40, options?.signal).catch(() => [])
    : []
  const chessComGames = handles.chessComUser
    ? await fetchChessComUserGames(handles.chessComUser, 2, options?.maxUserGames ?? 50, options?.signal).catch(() => [])
    : []

  const all = [...broadcastGames, ...lichessUserGames, ...chessComGames]
  let added = 0
  let duplicates = 0

  for (const parsed of all) {
    if (options?.signal?.aborted) break
    const saved = await store.saveGame(parsed)
    await store.linkGameToPlayer(saved.id, player.id)
    if (saved.duplicate) duplicates += 1
    else added += 1
  }

  return {
    fetched: all.length,
    added,
    duplicates,
    sources: {
      broadcasts: broadcastGames.length,
      lichessUser: lichessUserGames.length,
      chessCom: chessComGames.length
    }
  }
}

export { cleanHandle }
