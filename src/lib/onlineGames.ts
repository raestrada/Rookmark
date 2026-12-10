import type { FollowedPlayer, ParsedGame } from '../types'
import { isTimeForfeit, parsePgnGames, splitPgnText } from './pgn'
import { normalizeName } from './utils'
import { fetchChessResultsGamesByFideId } from './chessResultsPgns'

export interface OnlineHandles {
  lichessUser: string | null
  chessComUser: string | null
}

export interface OnlineSyncSummary {
  fetched: number
  added: number
  duplicates: number
  discarded: number
  sources: {
    chessResults: number
    broadcasts: number
    lichessUser: number
    chessCom: number
  }
}

export interface OnlineSyncProgress {
  phase: 'chessresults' | 'broadcasts' | 'lichess' | 'chesscom' | 'saving'
  detail?: string
  index?: number
  total?: number
  added: number
  duplicates: number
  discarded: number
  fetched: number
}

export interface OnlineGameStore {
  getPlayerOnlineHandles(playerId: string): OnlineHandles
  getPlayerTournamentHistory(playerId: string): Array<{ name: string; dateText?: string | null }>
  saveGame(game: ParsedGame, tournamentId?: string | null): Promise<{ id: string; duplicate: boolean }>
  linkGameToPlayer(gameId: string, playerId: string): Promise<void>
  batch?<T>(work: () => T | Promise<T>): Promise<T>
}

interface BroadcastSearchResponse {
  currentPageResults?: Array<{
    tour?: {
      id?: string
      name?: string
      info?: {
        players?: string
        location?: string
      }
    }
  }>
}

/** Minimum half-moves for a game to be considered complete. */
const MIN_PLIES = 4
/** Max broadcast tours probed per player sync. */
const MAX_TOURS = 8
/** Hard wall-clock budget for the slow broadcast PGN downloads. */
const BROADCAST_BUDGET_MS = 30_000
/** Per-tour PGN download timeout; a huge tour must not block the whole sync. */
const BROADCAST_TOUR_TIMEOUT_MS = 12_000
/** How many recent tournaments are turned into search queries. */
const MAX_TOURNAMENT_QUERIES = 8
/** Minimum spacing between Lichess API calls, in ms. */
const MIN_REQUEST_GAP = 320
/** Session cache of matched broadcast games per player+tour. */
const broadcastCache = new Map<string, { at: number; games: ParsedGame[] }>()
const CACHE_TTL = 30 * 60 * 1000

let lastRequestAt = 0

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeoutSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function abortError(): Error {
  const err = new Error('aborted')
  err.name = 'AbortError'
  return err
}

async function rateLimitedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const { signal } = init
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (signal?.aborted) throw abortError()
    const wait = Math.max(0, lastRequestAt + MIN_REQUEST_GAP - Date.now())
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()
    const res = await fetch(url, init)
    if (res.status !== 429 && res.status !== 503) return res
    // Respect Retry-After when the server advertises it, otherwise back off.
    const retryAfter = Number(res.headers.get('Retry-After'))
    const backoff = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt
    await sleep(Math.min(backoff, 8000))
  }
  throw new Error('rate-limited')
}

export function cleanHandle(raw: string | null | undefined): string | null {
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

const NAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'van', 'von', 'da', 'di', 'dos', 'das', 'do'])

/**
 * Splits a display name into tokens and surname tokens.
 * Handles "Surname, Given", "Given Surname Surname" and the "(P)" suffixes used by
 * some clubs to mark the "principiante" category.
 */
export function playerNameInfo(raw: string): {
  tokens: Set<string>
  surnames: string[]
  givenNames: string[]
} {
  const cleaned = raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim()
  const tokens = nameTokens(cleaned)
  if (!tokens.length) return { tokens: new Set(), surnames: [], givenNames: [] }
  const commaIdx = cleaned.indexOf(',')
  if (commaIdx > 0) {
    const before = nameTokens(cleaned.slice(0, commaIdx))
    const after = nameTokens(cleaned.slice(commaIdx + 1))
    const surnames = before.length ? before : tokens.slice(0, 1)
    return { tokens: new Set(tokens), surnames, givenNames: after }
  }
  const significant = tokens.filter((t) => !NAME_PARTICLES.has(t))
  const surnames = (significant.length >= 3 ? significant.slice(-2) : significant).slice(0, 3)
  const surnameSet = new Set(surnames)
  const givenNames = tokens.filter((t) => !surnameSet.has(t))
  return { tokens: new Set(tokens), surnames, givenNames }
}

function extractPgnTag(pgn: string, tag: string): string | null {
  const match = pgn.match(new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`, 'i'))
  return match?.[1]?.trim() || null
}

/**
 * Checks whether a PGN game belongs to the followed player.
 *
 * Uses FIDE IDs from the PGN headers when available (a side with a different FIDE ID
 * cannot be the player), then falls back to a surname-aware token comparison that
 * tolerates reversed name order, missing middle names and shortened surnames.
 */
export function doesGameMatchFollowedPlayer(
  player: Pick<FollowedPlayer, 'name' | 'fideId'>,
  game: Pick<ParsedGame, 'white' | 'black' | 'pgn'>
): boolean {
  const fide = player.fideId?.replace(/\D/g, '') || null
  const whiteFide = extractPgnTag(game.pgn, 'WhiteFideId')?.replace(/\D/g, '') || null
  const blackFide = extractPgnTag(game.pgn, 'BlackFideId')?.replace(/\D/g, '') || null

  if (fide && (whiteFide === fide || blackFide === fide)) return true

  const { tokens: playerTokens, surnames, givenNames } = playerNameInfo(player.name)
  if (!playerTokens.size) return false
  const surnameList = [...new Set(surnames.map((s) => s.toLowerCase()))]
  const firstSurname = surnameList[0] ?? null
  const givenList = [...new Set(givenNames.map((g) => g.toLowerCase()))]
  const minHits = playerTokens.size >= 2 ? 2 : 1

  const sideMatches = (sideName: string, sideFide: string | null): boolean => {
    // A known FIDE ID that differs from the player's rules that side out.
    if (fide && sideFide && sideFide !== fide) return false
    const sideTokens = new Set(nameTokens(sideName))
    if (!sideTokens.size) return false

    // The given name must appear: this is what separates siblings that share
    // both surnames (e.g. "Herrera Catrilef, Camila" vs "... Alison").
    if (givenList.length && !givenList.some((g) => sideTokens.has(g))) return false

    const surnameHits = surnameList.filter((s) => sideTokens.has(s)).length
    if (!surnameHits) return false
    // When only one surname matches and the player has several, it must be the
    // paternal (first) one, otherwise "Puebla Guzman, Nicolas" would match
    // "Villanueva Guzman, Nicolas Andres".
    if (surnameHits === 1 && surnameList.length > 1 && firstSurname && !sideTokens.has(firstSurname)) return false

    let hits = 0
    for (const token of sideTokens) {
      if (playerTokens.has(token)) hits += 1
    }
    if (hits < minHits) return false
    const smaller = Math.min(playerTokens.size, sideTokens.size)
    return hits / smaller >= 0.6
  }

  return sideMatches(game.white, whiteFide) || sideMatches(game.black, blackFide)
}

const STOPWORDS = new Set([
  'torneo', 'tournament', 'open', 'abierto', 'irt', 'copa', 'cup', 'memorial', 'campeonato',
  'championship', 'nacional', 'national', 'regional', 'internacional', 'international',
  'escolar', 'school', 'estudiantil', 'juvenil', 'youth', 'festival', 'club', 'ajedrez',
  'chess', 'femenino', 'femenina', 'absoluto', 'absoluta', 'sub', 'blitz', 'rapido', 'rapida',
  'rapid', 'clasico', 'clasica', 'standard', 'etapa', 'fecha', 'jornada', 'final', 'copa',
  'categoria', 'categorias', 'u08', 'u09', 'u10', 'u11', 'u12', 'u13', 'u14', 'u15', 'u16',
  'u17', 'u18', 'inf', 'wsp', 'informes', 'inscripciones'
])

/** Condenses a tournament name into a short, distinctive search phrase. */
export function condenseTournamentName(raw: string): string | null {
  const words = raw
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !STOPWORDS.has(w.toLowerCase()))
  if (!words.length) return null
  // Keep the longest (most distinctive) words, preserving their original order.
  const distinct = words.filter((w, i) => words.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i)
  if (distinct.length < 2) return distinct[0] ?? null
  const ranked = [...distinct].sort((a, b) => b.length - a.length).slice(0, 3)
  const ordered = distinct.filter((w) => ranked.includes(w))
  return ordered.join(' ')
}

function buildBroadcastQueries(
  player: Pick<FollowedPlayer, 'name'>,
  tournamentNames: Array<string | null | undefined>
): string[] {
  const queries: string[] = []
  const push = (value: string | null | undefined) => {
    const clean = value?.trim()
    if (clean && clean.length >= 4 && !queries.some((q) => q.toLowerCase() === clean.toLowerCase())) {
      queries.push(clean)
    }
  }

  // Tournament names are the strongest signal: broadcast tours are named after events.
  for (const name of tournamentNames.slice(0, MAX_TOURNAMENT_QUERIES)) {
    if (name) push(condenseTournamentName(name))
  }

  const { surnames } = playerNameInfo(player.name)
  if (player.name.includes(',')) {
    const [last, first] = player.name.split(',').map((s) => s.trim())
    const firstGiven = first.split(/\s+/)[0] ?? ''
    if (last && firstGiven) push(`${last} ${firstGiven}`)
    push(last)
  } else {
    const parts = player.name.trim().split(/\s+/)
    if (parts.length >= 2) push(`${parts.at(-1)} ${parts[0]}`)
    if (surnames.length) push(surnames.join(' '))
  }

  return queries
}

export async function fetchLichessBroadcastGamesForPlayer(
  player: Pick<FollowedPlayer, 'name' | 'fideId' | 'id'>,
  recentTournamentNames: Array<string | null | undefined> = [],
  signal?: AbortSignal,
  onTourProgress?: (progress: { index: number; total: number; tourName: string }) => void
): Promise<ParsedGame[]> {
  const queries = buildBroadcastQueries(player, recentTournamentNames)
  if (!queries.length) return []

  const tourIds = new Set<string>()
  const tourNames = new Map<string, string>()
  for (const q of queries) {
    if (signal?.aborted) break
    if (tourIds.size >= MAX_TOURS) break
    for (const page of [1, 2]) {
      if (signal?.aborted || tourIds.size >= MAX_TOURS) break
      try {
        const res = await rateLimitedFetch(
          `https://lichess.org/api/broadcast/search?q=${encodeURIComponent(q)}&page=${page}`,
          { signal: withTimeoutSignal(signal, 12_000) }
        )
        if (!res.ok) break
        const data = (await res.json()) as BroadcastSearchResponse
        const results = data.currentPageResults ?? []
        if (!results.length) break
        for (const item of results) {
          const id = item.tour?.id
          if (id) {
            tourIds.add(id)
            if (item.tour?.name) tourNames.set(id, item.tour.name)
          }
          if (tourIds.size >= MAX_TOURS) break
        }
      } catch (error) {
        if (signal?.aborted) throw error
        break
      }
    }
  }

  const matched: ParsedGame[] = []
  const tourList = [...tourIds]
  const startedAt = Date.now()
  for (let index = 0; index < tourList.length; index += 1) {
    if (signal?.aborted) break
    if (Date.now() - startedAt > BROADCAST_BUDGET_MS) break
    const tourId = tourList[index]
    onTourProgress?.({
      index: index + 1,
      total: tourList.length,
      tourName: tourNames.get(tourId) ?? tourId
    })
    const cacheKey = `${player.id}|${tourId}`
    const cached = broadcastCache.get(cacheKey)
    if (cached && Date.now() - cached.at < CACHE_TTL) {
      matched.push(...cached.games)
      continue
    }
    try {
      const res = await rateLimitedFetch(`https://lichess.org/api/broadcast/${encodeURIComponent(tourId)}.pgn`, {
        headers: { Accept: 'application/x-chess-pgn' },
        signal: withTimeoutSignal(signal, BROADCAST_TOUR_TIMEOUT_MS)
      })
      if (!res.ok) continue
      const pgnText = await res.text()
      const candidateChunks = splitPgnText(pgnText).filter((chunk) =>
        doesGameMatchFollowedPlayer(player, {
          white: extractPgnTag(chunk, 'White') ?? '',
          black: extractPgnTag(chunk, 'Black') ?? '',
          pgn: chunk
        })
      )
      const { games } = candidateChunks.length
        ? parsePgnGames(candidateChunks.join('\n\n'), 'lichess')
        : { games: [] }
      const mine = games.filter((game) => doesGameMatchFollowedPlayer(player, game))
      broadcastCache.set(cacheKey, { at: Date.now(), games: mine })
      matched.push(...mine)
    } catch (error) {
      if (signal?.aborted) throw error
      // Ignore individual broadcast download errors/timeouts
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
  const res = await rateLimitedFetch(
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
  const archivesRes = await rateLimitedFetch(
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
      const pgnRes = await rateLimitedFetch(`${archiveUrl}/pgn`, { signal })
      if (!pgnRes.ok) continue
      const pgnText = await pgnRes.text()
      const { games } = parsePgnGames(pgnText, 'chess.com')
      for (const g of games) {
        collected.push(g)
        if (collected.length >= maxGames) break
      }
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error
      // Ignore individual archive failure
    }
  }
  return collected
}

/**
 * Drops clearly truncated feeds (1-3 half-moves) unless the clock shows a real
 * time forfeit. Broadcasts occasionally publish a board that never started.
 */
export function isUsableGame(game: ParsedGame): boolean {
  if (!game.plies) return true
  if (game.plies >= MIN_PLIES) return true
  return isTimeForfeit(game.pgn)
}

export async function syncPlayerOnlineGames(
  store: OnlineGameStore,
  player: Pick<FollowedPlayer, 'id' | 'name' | 'fideId'>,
  options?: {
    signal?: AbortSignal
    maxUserGames?: number
    onProgress?: (progress: OnlineSyncProgress) => void
  }
): Promise<OnlineSyncSummary> {
  const handles = store.getPlayerOnlineHandles(player.id)
  const history = store.getPlayerTournamentHistory(player.id)
  const tournamentNames = history.slice(0, MAX_TOURNAMENT_QUERIES).map((t) => t.name)
  const baseProgress = { added: 0, duplicates: 0, discarded: 0, fetched: 0 }
  const fideId = player.fideId?.replace(/\D+/g, '') || null

  let chessResultsGames: ParsedGame[] = []
  if (fideId && fideId.length >= 4) {
    options?.onProgress?.({ phase: 'chessresults', ...baseProgress })
    try {
      const result = await fetchChessResultsGamesByFideId(fideId, options?.signal)
      chessResultsGames = result.games
    } catch {
      chessResultsGames = []
    }
  }

  options?.onProgress?.({
    phase: 'broadcasts',
    ...baseProgress,
    fetched: chessResultsGames.length
  })
  const broadcastGames =
    chessResultsGames.length >= 10
      ? []
      : await fetchLichessBroadcastGamesForPlayer(
          player,
          tournamentNames,
          options?.signal,
          (progress) =>
            options?.onProgress?.({
              phase: 'broadcasts',
              detail: `${progress.tourName} (${progress.index}/${progress.total})`,
              ...baseProgress,
              fetched: chessResultsGames.length
            })
        )
  let lichessUserGames: ParsedGame[] = []
  if (handles.lichessUser) {
    options?.onProgress?.({
      phase: 'lichess',
      ...baseProgress,
      fetched: chessResultsGames.length + broadcastGames.length
    })
    lichessUserGames = await fetchLichessUserGames(
      handles.lichessUser,
      options?.maxUserGames ?? 40,
      options?.signal
    ).catch(() => [])
  }
  let chessComGames: ParsedGame[] = []
  if (handles.chessComUser) {
    options?.onProgress?.({
      phase: 'chesscom',
      ...baseProgress,
      fetched: chessResultsGames.length + broadcastGames.length + lichessUserGames.length
    })
    chessComGames = await fetchChessComUserGames(
      handles.chessComUser,
      2,
      options?.maxUserGames ?? 50,
      options?.signal
    ).catch(() => [])
  }

  const all = [...chessResultsGames, ...broadcastGames, ...lichessUserGames, ...chessComGames]
  let added = 0
  let duplicates = 0
  let discarded = 0

  const runBatched = <T>(work: () => Promise<T>): Promise<T> =>
    store.batch ? store.batch(work) : work()

  await runBatched(async () => {
    for (let index = 0; index < all.length; index += 1) {
      const parsed = all[index]
      if (options?.signal?.aborted) break
      if (!isUsableGame(parsed)) {
        discarded += 1
      } else {
        const saved = await store.saveGame(parsed)
        await store.linkGameToPlayer(saved.id, player.id)
        if (saved.duplicate) duplicates += 1
        else added += 1
      }
      options?.onProgress?.({
        phase: 'saving',
        index: index + 1,
        total: all.length,
        added,
        duplicates,
        discarded,
        fetched: all.length
      })
    }
  })

  return {
    fetched: all.length,
    added,
    duplicates,
    discarded,
    sources: {
      chessResults: chessResultsGames.length,
      broadcasts: broadcastGames.length,
      lichessUser: lichessUserGames.length,
      chessCom: chessComGames.length
    }
  }
}
