import { Chess } from 'chess.js'
import type { ParsedGame } from '../types'
import { createFrameBudget } from './asyncYield'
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
  const chunks = normalized
    .split(/\n{2,}(?=\[[A-Za-z0-9_]+\s+")/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
  const merged: string[] = []
  for (const chunk of chunks) {
    const prev = merged[merged.length - 1]
    // If previous chunk is headers-only (no blank line + movetext yet), attach movetext/next headers to it
    if (prev && !/\n\s*\n/.test(prev) && !/^\[[A-Za-z0-9_]+\s+"/m.test(chunk)) {
      merged[merged.length - 1] = `${prev}\n\n${chunk}`
    } else {
      merged.push(chunk)
    }
  }
  return merged
}

function stripCommentsAndVariations(pgn: string): string {
  let headerEnd = pgn.search(/\n\s*\n/)
  let headersPart = headerEnd >= 0 ? pgn.slice(0, headerEnd) : ''
  let movesPart = headerEnd >= 0 ? pgn.slice(headerEnd) : pgn
  if (headerEnd === -1 && /^\[[A-Za-z0-9_]+\s+"/m.test(pgn)) {
    const lines = pgn.split('\n')
    let lastHeaderIdx = -1
    for (let i = 0; i < lines.length; i += 1) {
      if (/^\[[A-Za-z0-9_]+\s+".*"\]\s*$/.test(lines[i].trim())) lastHeaderIdx = i
      else break
    }
    if (lastHeaderIdx >= 0) {
      headersPart = lines.slice(0, lastHeaderIdx + 1).join('\n')
      movesPart = lines.slice(lastHeaderIdx + 1).join('\n')
    }
  }
  // Remove { ... } comments and ; EOL comments
  movesPart = movesPart.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ')
  // Remove nested ( ... ) RAV variations iteratively
  let prev = ''
  while (prev !== movesPart) {
    prev = movesPart
    movesPart = movesPart.replace(/\([^()]*\)/g, ' ')
  }
  // Remove NAGs like $1, $14
  movesPart = movesPart.replace(/\$\d+/g, ' ')
  return headersPart ? `${headersPart}\n\n${movesPart.trim()}` : movesPart.trim()
}

function loadPgnLenient(chess: Chess, pgn: string): string {
  try {
    chess.loadPgn(pgn, { strict: false })
    return pgn
  } catch {
    const cleaned = stripCommentsAndVariations(pgn)
    chess.loadPgn(cleaned, { strict: false })
    return cleaned
  }
}

const REPLAY_LRU_LIMIT = 160
const replayCache = new Map<string, GameReplay>()

export function clearReplayCache(): void {
  replayCache.clear()
}

function replayCacheKey(pgn: string): string {
  return `${pgn.length}:${hashString(pgn)}`
}

function parseSinglePgnChunk(chunk: string, source: string, lichessId: string | null): ParsedGame {
  const chess = new Chess()
  const loadedChunk = loadPgnLenient(chess, chunk)
  const headers = chess.getHeaders()
  const history = chess.history({ verbose: true })
  if (history.length === 0) {
    throw new Error('A game without moves was skipped.')
  }
  const normalized = loadedChunk.replace(/\s+/g, ' ')
  const white = header(headers, 'White') ?? 'White'
  const black = header(headers, 'Black') ?? 'Black'
  const gameUrl = header(headers, 'GameURL')
  const site = header(headers, 'Site')
  const lichessUrl = gameUrl?.startsWith('https://lichess.org/')
    ? gameUrl
    : site?.match(/https:\/\/lichess\.org\/(?:game\/export\/)?[A-Za-z0-9]{8,12}$/)?.[0] ?? null
  const urlId = lichessUrl?.match(/\/([A-Za-z0-9]{8,12})\/?$/)?.[1] ?? null
  const plies = history.length
  const headerResult = header(headers, 'Result') ?? '*'
  // The final position is ground truth: broadcasts and manual entries often
  // store the opposite result. If the game ends in mate, trust the mate.
  const mateResult = chess.isCheckmate() ? (chess.turn() === 'w' ? '0-1' : '1-0') : null
  let result = headerResult
  let storedPgn = loadedChunk
  if (mateResult && mateResult !== headerResult) {
    result = mateResult
    storedPgn = loadedChunk.replace(/^\[Result\s+"[^"]*"\]$/m, `[Result "${mateResult}"]`)
    if (storedPgn === loadedChunk) {
      // No header line: fix the movetext terminator instead.
      storedPgn = `${loadedChunk.trimEnd().replace(/\s*(1-0|0-1|1\/2-1\/2|\*)\s*$/, '')} ${mateResult}`
    }
  }
  const uciMoves = history.map((move) => `${move.from}${move.to}${move.promotion ?? ''}`).join(' ')
  const identityKey = hashString(`${canonicalName(white)}|${canonicalName(black)}|${uciMoves}`)
  return {
    id: `game-${hashString(normalized)}`,
    white,
    black,
    event: header(headers, 'Event'),
    site,
    date: header(headers, 'Date')?.replace(/\./g, '-') ?? null,
    round: header(headers, 'Round'),
    result,
    pgn: storedPgn,
    source,
    lichessId: lichessId ?? urlId,
    lichessUrl,
    plies,
    identityKey
  }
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
      games.push(parseSinglePgnChunk(chunk, source, lichessId))
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'Invalid PGN')
    }
  }
  return { games, errors }
}

export async function parsePgnGamesAsync(
  pgn: string,
  source = 'pgn',
  lichessId: string | null = null,
  options?: {
    onProgress?: (done: number, total: number) => void
    signal?: AbortSignal
  }
): Promise<{ games: ParsedGame[]; errors: string[] }> {
  const chunks = splitPgnText(pgn)
  const games: ParsedGame[] = []
  const errors: string[] = []
  const budget = createFrameBudget(10)
  for (let i = 0; i < chunks.length; i += 1) {
    options?.signal?.throwIfAborted()
    try {
      games.push(parseSinglePgnChunk(chunks[i], source, lichessId))
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'Invalid PGN')
    }
    if ((i + 1) % 8 === 0 || i === chunks.length - 1) {
      options?.onProgress?.(i + 1, chunks.length)
    }
    if (i < chunks.length - 1) {
      await budget.maybeYield(options?.signal)
    }
  }
  return { games, errors }
}

export function buildReplay(pgn: string): GameReplay {
  const key = replayCacheKey(pgn)
  const cached = replayCache.get(key)
  if (cached) {
    replayCache.delete(key)
    replayCache.set(key, cached)
    return cached
  }

  const parser = new Chess()
  loadPgnLenient(parser, pgn)
  const headers = parser.getHeaders()
  const startFen = header(headers, 'FEN') ?? START_FEN
  const sans = parser.history()
  const replay = new Chess(startFen, { skipValidation: true })
  const positions: string[] = [startFen]
  const moves: ReplayMove[] = []

  for (const san of sans) {
    const before = positions[positions.length - 1]
    const move = replay.move(san, { strict: false })
    if (!move) throw new Error(`Illegal move in PGN: ${san}`)
    const after = replay.fen()
    moves.push({
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ''}`,
      color: move.color,
      from: move.from,
      to: move.to,
      before,
      after
    })
    positions.push(after)
  }

  const built: GameReplay = {
    headers,
    startFen,
    positions,
    moves,
    white: header(headers, 'White') ?? 'White',
    black: header(headers, 'Black') ?? 'Black',
    result: header(headers, 'Result') ?? '*'
  }
  replayCache.set(key, built)
  while (replayCache.size > REPLAY_LRU_LIMIT) {
    const oldest = replayCache.keys().next().value
    if (oldest === undefined) break
    replayCache.delete(oldest)
  }
  return built
}

function canonicalName(value: string): string {
  return normalizeName(value)
    .split(' ')
    .filter(Boolean)
    .sort()
    .join(' ')
}

export function gameIdentityKey(pgn: string): string {
  const replay = buildReplay(pgn)
  const moves = replay.moves.map((move) => move.uci).join(' ')
  // Name order varies between sources ("Name Surname" vs "Surname, Name"), so the
  // identity uses the sorted token set to avoid the same game being stored twice.
  return hashString(`${canonicalName(replay.white)}|${canonicalName(replay.black)}|${moves}`)
}

/** True when the movetext shows a game that ended on the clock (not a truncated feed). */
export function isTimeForfeit(pgn: string): boolean {
  return /\[%clk\s+0?0:00(:00)?\]/.test(pgn) || /\[Termination\s+"time forfeit"\]/i.test(pgn)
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
