import type { ParsedGame } from '../types'
import { parsePgnGames, buildReplay } from './pgn'
import { normalizeName } from './utils'

export interface LichessMasterMatch {
  id: string
  url: string
  pgn: string
  white?: string
  black?: string
  year?: number
}

export function extractLichessGameId(input: string): string | null {
  const trimmed = input.trim()
  if (/^[A-Za-z0-9]{8,12}$/.test(trimmed)) return trimmed
  const match = trimmed.match(/lichess\.org\/(?:game\/export\/|game\/|broadcast\/[^/]+\/[^/]+\/)?([A-Za-z0-9]{8,12})/)
  return match?.[1] ?? null
}

export async function fetchLichessGame(input: string): Promise<{ game: ParsedGame; errors: string[] }> {
  const id = extractLichessGameId(input)
  if (!id) throw new Error('invalid-lichess')
  const response = await fetch(`https://lichess.org/game/export/${id}?clocks=false&evals=false`, {
    headers: { Accept: 'application/x-chess-pgn' }
  })
  if (!response.ok) throw new Error('lichess-not-found')
  const pgn = await response.text()
  const { games, errors } = parsePgnGames(pgn, 'lichess', id)
  if (!games[0]) throw new Error('invalid-pgn')
  return { game: { ...games[0], lichessId: id, source: 'lichess' }, errors }
}

function namesMatch(pgn: string, white: string, black: string): boolean {
  const { games } = parsePgnGames(pgn, 'lichess')
  const game = games[0]
  if (!game) return false
  const a = new Set([normalizeName(game.white), normalizeName(game.black)])
  const b = [normalizeName(white), normalizeName(black)]
  return b.every((name) => [...a].some((candidate) => candidate.includes(name) || name.includes(candidate)))
}

/**
 * Chess-Results OTB games are not searchable globally on Lichess. This checks
 * whether the exact move sequence exists in Lichess's OTB masters database.
 * A negative result only means "not found", never "not on Lichess".
 */
export async function findLichessMasterGame(
  replay: ReturnType<typeof buildReplay>
): Promise<LichessMasterMatch | null> {
  if (replay.moves.length < 2) return null
  const play = replay.moves.map((move) => move.uci).join(',')
  const params = new URLSearchParams({ play, topGames: '15' })
  const response = await fetch(`https://explorer.lichess.ovh/masters?${params.toString()}`)
  if (!response.ok) throw new Error('masters-failed')
  const data = (await response.json()) as {
    topGames?: Array<{ id: string; white?: { name: string }; black?: { name: string }; year?: number }>
  }
  const candidates = data.topGames ?? []
  for (const candidate of candidates) {
    try {
      const pgnResponse = await fetch(`https://explorer.lichess.ovh/masters/pgn/${candidate.id}`)
      if (!pgnResponse.ok) continue
      const pgn = await pgnResponse.text()
      const candidateReplay = buildReplay(pgn)
      if (
        candidateReplay.moves.length === replay.moves.length &&
        candidateReplay.moves.every((move, index) => move.uci === replay.moves[index]?.uci) &&
        namesMatch(pgn, replay.white, replay.black)
      ) {
        return {
          id: candidate.id,
          url: `https://lichess.org/${candidate.id}`,
          pgn,
          white: candidate.white?.name,
          black: candidate.black?.name,
          year: candidate.year
        }
      }
    } catch {
      // Try the next candidate.
    }
  }
  return null
}
