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

/**
 * Normalizes a FEN to its transposition-invariant core:
 * piece placement + active color + castling availability (first 3 fields).
 */
export function normalizeFenKey(fen: string): string {
  const parts = fen.trim().split(/\s+/)
  if (parts.length < 3) return fen.trim()
  return `${parts[0]} ${parts[1]} ${parts[2]}`
}

export function searchGamesByPosition(
  targetFen: string,
  games: Game[],
  following: FollowedPlayer[] = []
): PositionSearchResult {
  const targetKey = normalizeFenKey(targetFen)
  const moveMap = new Map<
    string,
    { san: string; uci: string; games: number; whiteWins: number; draws: number; blackWins: number }
  >()
  const matches: PositionGameMatch[] = []

  for (const game of games) {
    let replay
    try {
      replay = buildReplay(game.pgn)
    } catch {
      continue
    }

    let matchedPly = -1
    for (let i = 0; i < replay.positions.length; i += 1) {
      if (normalizeFenKey(replay.positions[i]) === targetKey) {
        matchedPly = i
        break
      }
    }
    if (matchedPly < 0) continue

    const nextMove = replay.moves[matchedPly] ?? null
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
    scannedGames: games.length,
    totalMatches: matches.length,
    nextMoves,
    matches
  }
}
