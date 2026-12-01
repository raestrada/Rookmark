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

type LichessTarget =
  | { kind: 'game'; gameId: string; url: string }
  | { kind: 'broadcast'; roundId: string; gameId: string; url: string }

export function parseLichessTarget(input: string): LichessTarget | null {
  const trimmed = input.trim()
  if (/^[A-Za-z0-9]{8,12}$/.test(trimmed)) {
    return { kind: 'game', gameId: trimmed, url: `https://lichess.org/${trimmed}` }
  }
  try {
    const url = new URL(trimmed)
    if (!/(^|\.)lichess\.org$/i.test(url.hostname)) return null
    const segments = url.pathname.split('/').filter(Boolean)
    if (segments[0] === 'broadcast' && segments.length >= 5) {
      const gameId = segments.at(-1) ?? ''
      const roundId = segments.at(-2) ?? ''
      if (/^[A-Za-z0-9]{8,12}$/.test(gameId) && /^[A-Za-z0-9]{8,12}$/.test(roundId)) {
        return { kind: 'broadcast', roundId, gameId, url: `${url.origin}${url.pathname}` }
      }
      return null
    }
    if (segments[0] === 'game' && segments[1] === 'export' && segments[2] && /^[A-Za-z0-9]{8,12}$/.test(segments[2])) {
      return { kind: 'game', gameId: segments[2], url: `${url.origin}/${segments[2]}` }
    }
    if (segments[0] === 'game' && segments[1] && /^[A-Za-z0-9]{8,12}$/.test(segments[1])) {
      return { kind: 'game', gameId: segments[1], url: `${url.origin}/${segments[1]}` }
    }
    if (
      (segments.length === 1 || (segments.length === 2 && /^(white|black)$/i.test(segments[1]))) &&
      /^[A-Za-z0-9]{8,12}$/.test(segments[0])
    ) {
      return { kind: 'game', gameId: segments[0], url: `${url.origin}/${segments[0]}` }
    }
  } catch {
    return null
  }
  return null
}

export function extractLichessGameId(input: string): string | null {
  return parseLichessTarget(input)?.gameId ?? null
}

export async function fetchLichessGame(input: string): Promise<{ game: ParsedGame; errors: string[] }> {
  const target = parseLichessTarget(input)
  if (!target) throw new Error('invalid-lichess')

  if (target.kind === 'broadcast') {
    const response = await fetch(
      `https://lichess.org/api/broadcast/round/${target.roundId}.pgn`,
      { headers: { Accept: 'application/x-chess-pgn' } }
    )
    if (!response.ok) throw new Error('lichess-not-found')
    const pgn = await response.text()
    const { games, errors } = parsePgnGames(pgn, 'lichess')
    const game = games.find(
      (candidate) =>
        candidate.lichessId === target.gameId ||
        candidate.lichessUrl?.endsWith(`/${target.gameId}`)
    )
    if (!game) throw new Error('lichess-game-not-found')
    return {
      game: {
        ...game,
        lichessId: target.gameId,
        lichessUrl: target.url,
        source: 'lichess'
      },
      errors
    }
  }

  const response = await fetch(
    `https://lichess.org/game/export/${target.gameId}?clocks=false&evals=false`,
    { headers: { Accept: 'application/x-chess-pgn' } }
  )
  if (!response.ok) throw new Error('lichess-not-found')
  const pgn = await response.text()
  const { games, errors } = parsePgnGames(pgn, 'lichess', target.gameId)
  if (!games[0]) throw new Error('invalid-pgn')
  return {
    game: { ...games[0], lichessId: target.gameId, lichessUrl: target.url, source: 'lichess' },
    errors
  }
}

function namesMatch(pgn: string, white: string, black: string): boolean {
  const { games } = parsePgnGames(pgn, 'lichess')
  const game = games[0]
  if (!game) return false
  const a = [normalizeName(game.white), normalizeName(game.black)].filter(Boolean)
  const b = [normalizeName(white), normalizeName(black)].filter(Boolean)
  if (!a.length || b.length < 2) return false
  return b.every((name) => a.some((candidate) => candidate.includes(name) || name.includes(candidate)))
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
