import { Chess } from 'chess.js'
import type { ParsedGame } from '../types'
import { cleanText, hashString, normalizeName, START_FEN } from './utils'

export interface ReplayMove {
  san: string
  uci: string
  color: 'w' | 'b'
  from: string
  to: string
  before: string
  after: string
}

export interface GameReplay {
  headers: Record<string, string>
  startFen: string
  positions: string[]
  moves: ReplayMove[]
  white: string
  black: string
  result: string
}

function header(headers: Record<string, string>, name: string): string | null {
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return cleanText(found?.[1])
}

export function getHeader(headers: Record<string, string>, name: string): string | null {
  return header(headers, name)
}

export function splitPgnText(pgn: string): string[] {
  const normalized = pgn.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const starts: number[] = []
  const eventPattern = /^\[Event\s+"/gm
  let match: RegExpExecArray | null
  while ((match = eventPattern.exec(normalized)) !== null) starts.push(match.index)
  if (starts.length === 0) return [normalized]
  return starts
    .map((start, index) => normalized.slice(start, starts[index + 1]).trim())
    .filter(Boolean)
}

export function parsePgnGames(
  pgn: string,
  source = 'pgn',
  lichessId: string | null = null
): { games: ParsedGame[]; errors: string[] } {
  const games: ParsedGame[] = []
  const errors: string[] = []
  for (const chunk of splitPgnText(pgn)) {
    try {
      const chess = new Chess()
      chess.loadPgn(chunk, { strict: false })
      const headers = chess.getHeaders()
      if (chess.history().length === 0) {
        errors.push('A game without moves was skipped.')
        continue
      }
      const normalized = chunk.replace(/\s+/g, ' ')
      const white = header(headers, 'White') ?? 'White'
      const black = header(headers, 'Black') ?? 'Black'
      const gameUrl = header(headers, 'GameURL')
      const site = header(headers, 'Site')
      const lichessUrl = gameUrl?.startsWith('https://lichess.org/')
        ? gameUrl
        : site?.match(/https:\/\/lichess\.org\/(?:game\/export\/)?[A-Za-z0-9]{8,12}$/)?.[0] ?? null
      const urlId = lichessUrl?.match(/\/([A-Za-z0-9]{8,12})\/?$/)?.[1] ?? null
      games.push({
        id: `game-${hashString(normalized)}`,
        white,
        black,
        event: header(headers, 'Event'),
        site,
        date: header(headers, 'Date')?.replace(/\./g, '-') ?? null,
        round: header(headers, 'Round'),
        result: header(headers, 'Result') ?? '*',
        pgn: chunk,
        source,
        lichessId: lichessId ?? urlId,
        lichessUrl
      })
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'Invalid PGN')
    }
  }
  return { games, errors }
}

export function buildReplay(pgn: string): GameReplay {
  const parser = new Chess()
  parser.loadPgn(pgn, { strict: false })
  const headers = parser.getHeaders()
  const startFen = header(headers, 'FEN') ?? START_FEN
  const sans = parser.history()
  const replay = new Chess(startFen, { skipValidation: true })
  const positions: string[] = [startFen]
  const moves: ReplayMove[] = []

  for (const san of sans) {
    const before = replay.fen()
    const move = replay.move(san, { strict: false })
    if (!move) throw new Error(`Illegal move in PGN: ${san}`)
    moves.push({
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ''}`,
      color: move.color,
      from: move.from,
      to: move.to,
      before,
      after: replay.fen()
    })
    positions.push(replay.fen())
  }

  return {
    headers,
    startFen,
    positions,
    moves,
    white: header(headers, 'White') ?? 'White',
    black: header(headers, 'Black') ?? 'Black',
    result: header(headers, 'Result') ?? '*'
  }
}

export function gameIdentityKey(pgn: string): string {
  const replay = buildReplay(pgn)
  const moves = replay.moves.map((move) => move.uci).join(' ')
  return hashString(`${normalizeName(replay.white)}|${normalizeName(replay.black)}|${moves}`)
}

export function gameMatchesPlayer(game: ParsedGame, query: string): boolean {
  const normalized = normalizeName(query)
  if (!normalized) return true
  return normalizeName(`${game.white} ${game.black} ${game.event ?? ''}`).includes(normalized)
}

export function compareReplayMoves(replayA: GameReplay, pgnB: string): boolean {
  try {
    const replayB = buildReplay(pgnB)
    if (replayA.moves.length !== replayB.moves.length) return false
    return replayA.moves.every((move, index) => move.uci === replayB.moves[index]?.uci)
  } catch {
    return false
  }
}
