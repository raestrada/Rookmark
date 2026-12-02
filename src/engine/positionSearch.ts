import type { FollowedPlayer, Game } from '../types'
import { buildReplay } from '../lib/pgn'
import { detectPlayerSide } from './playerProfile'

export interface PositionNextMoveStat {
  san: string
  uci: string
  games: number
  whiteWins: number
  draws: number
  blackWins: number
  whiteScorePercent: number
}

export interface PositionGameMatch {
  gameId: string
  white: string
  black: string
  result: string
  date: string | null
  event: string | null
  ply: number
  nextMoveSan: string | null
  followedMatches: Array<{ id: string; name: string; side: 'w' | 'b' }>
}

export interface PositionSearchResult {
  normalizedFen: string
  scannedGames: number
  totalMatches: number
  nextMoves: PositionNextMoveStat[]
  matches: PositionGameMatch[]
}

interface CachedGameFens {
  normalizedFens: string[]
  nextMoves: Array<{ san: string; uci: string }>
}

const REPLAY_CACHE_LIMIT = 600
const replayFenCache = new Map<string, CachedGameFens>()

function getCachedGameFens(game: Game): CachedGameFens | null {
  const cacheKey = `${game.id}:${game.pgn.length}`
  const existing = replayFenCache.get(cacheKey)
  if (existing) {
    replayFenCache.delete(cacheKey)
    replayFenCache.set(cacheKey, existing)
    return existing
  }
  try {
    const replay = buildReplay(game.pgn)
    const entry: CachedGameFens = {
      normalizedFens: replay.positions.map(normalizeFenKey),
      nextMoves: replay.moves.map((m) => ({ san: m.san, uci: m.uci }))
    }
    replayFenCache.set(cacheKey, entry)
    while (replayFenCache.size > REPLAY_CACHE_LIMIT) {
      const oldestKey = replayFenCache.keys().next().value
      if (oldestKey === undefined) break
      replayFenCache.delete(oldestKey)
    }
    return entry
  } catch {
    return null
  }
}

/**
 * Normalizes a FEN to its transposition-invariant core:
 * piece placement + active color + castling availability (first 3 fields).
 */
export function normalizeFenKey(fen: string): string {
  const parts = fen.trim().split(/\s+/)
  if (parts.length < 3) return fen.trim()
  return `${parts[0]} ${parts[1]} ${parts[2]}`
}

interface MutableMoveAgg {
  san: string
  uci: string
  games: number
  whiteWins: number
  draws: number
  blackWins: number
}

function scanSingleGame(
  game: Game,
  targetKey: string,
  following: FollowedPlayer[],
  moveMap: Map<string, MutableMoveAgg>,
  matches: PositionGameMatch[]
): void {
  const cached = getCachedGameFens(game)
  if (!cached) return

  const matchedPly = cached.normalizedFens.indexOf(targetKey)
  if (matchedPly < 0) return

  const nextMove = cached.nextMoves[matchedPly] ?? null
  const cleanResult = game.result.trim()

  if (nextMove) {
    const existing = moveMap.get(nextMove.san) ?? {
      san: nextMove.san,
      uci: nextMove.uci,
      games: 0,
      whiteWins: 0,
      draws: 0,
      blackWins: 0
    }
    existing.games += 1
    if (cleanResult === '1-0') existing.whiteWins += 1
    else if (cleanResult === '0-1') existing.blackWins += 1
    else if (cleanResult === '1/2-1/2' || cleanResult === '½-½') existing.draws += 1
    moveMap.set(nextMove.san, existing)
  }

  const followedMatches: Array<{ id: string; name: string; side: 'w' | 'b' }> = []
  for (const f of following) {
    const side = detectPlayerSide(f, game)
    if (side) followedMatches.push({ id: f.id, name: f.name, side })
  }

  matches.push({
    gameId: game.id,
    white: game.white,
    black: game.black,
    result: game.result,
    date: game.date,
    event: game.event,
    ply: matchedPly,
    nextMoveSan: nextMove?.san ?? null,
    followedMatches
  })
}

function finalizePositionSearch(
  targetKey: string,
  scannedGames: number,
  moveMap: Map<string, MutableMoveAgg>,
  matches: PositionGameMatch[]
): PositionSearchResult {
  const nextMoves: PositionNextMoveStat[] = [...moveMap.values()]
    .map((m) => {
      const decided = m.whiteWins + m.draws + m.blackWins
      return {
        ...m,
        whiteScorePercent: decided > 0 ? Math.round(((m.whiteWins + m.draws * 0.5) / decided) * 100) : 50
      }
    })
    .sort((a, b) => b.games - a.games || b.whiteScorePercent - a.whiteScorePercent)

  return {
    normalizedFen: targetKey,
    scannedGames,
    totalMatches: matches.length,
    nextMoves,
    matches
  }
}

export function searchGamesByPosition(
  targetFen: string,
  games: Game[],
  following: FollowedPlayer[] = []
): PositionSearchResult {
  const targetKey = normalizeFenKey(targetFen)
  const moveMap = new Map<string, MutableMoveAgg>()
  const matches: PositionGameMatch[] = []

  for (const game of games) {
    scanSingleGame(game, targetKey, following, moveMap, matches)
  }

  return finalizePositionSearch(targetKey, games.length, moveMap, matches)
}

export async function searchGamesByPositionAsync(
  targetFen: string,
  games: Game[],
  following: FollowedPlayer[] = [],
  opts: {
    batchSize?: number
    onProgress?: (scanned: number, total: number) => void
    signal?: AbortSignal
  } = {}
): Promise<PositionSearchResult> {
  const targetKey = normalizeFenKey(targetFen)
  const batchSize = Math.max(1, opts.batchSize ?? 25)
  const moveMap = new Map<string, MutableMoveAgg>()
  const matches: PositionGameMatch[] = []
  const total = games.length

  opts.onProgress?.(0, total)

  for (let start = 0; start < total; start += batchSize) {
    if (opts.signal?.aborted) {
      throw new DOMException('Position search aborted', 'AbortError')
    }
    const end = Math.min(total, start + batchSize)
    for (let i = start; i < end; i += 1) {
      scanSingleGame(games[i], targetKey, following, moveMap, matches)
    }
    opts.onProgress?.(end, total)
    if (end < total) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }

  if (opts.signal?.aborted) {
    throw new DOMException('Position search aborted', 'AbortError')
  }

  return finalizePositionSearch(targetKey, total, moveMap, matches)
}
