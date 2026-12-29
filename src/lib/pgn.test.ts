import { describe, expect, it } from 'vitest'
import { buildReplay, clearReplayCache, gameIdentityKey, parsePgnGames, parsePgnGamesAsync, splitPgnText } from './pgn'

const GAME_ONE = `[Event "Demo One"]
[Site "Local"]
[Date "2026.01.02"]
[Round "1"]
[White "Player A"]
[Black "Player B"]
[Result "1-0"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`

const GAME_TWO = `[Event "Demo Two"]
[Site "Local"]
[Date "2026.01.03"]
[Round "1"]
[White "Player C"]
[Black "Player D"]
[Result "0-1"]

1. f3 e5 2. g4 Qh4# 0-1`

describe('PGN parsing', () => {
  it('splits a multi-game file', () => {
    expect(splitPgnText(`${GAME_ONE}\n\n${GAME_TWO}`)).toHaveLength(2)
  })

  it('parses headers and games', () => {
    const { games, errors } = parsePgnGames(`${GAME_ONE}\n\n${GAME_TWO}`)
    expect(errors).toEqual([])
    expect(games).toHaveLength(2)
    expect(games[0]).toMatchObject({
      event: 'Demo One',
      white: 'Player A',
      black: 'Player B',
      result: '1-0',
      date: '2026-01-02'
    })
  })

  it('keeps the original Lichess broadcast URL from a round PGN', () => {
    const broadcastPgn = GAME_ONE.replace(
      '[Site "Local"]',
      '[Site "Talca, Chile"]\n[BroadcastURL "https://lichess.org/broadcast/she-plays-2026/round-2/UhqU6xUT"]\n[GameURL "https://lichess.org/broadcast/she-plays-2026/round-2/UhqU6xUT/1jjw7sMm"]'
    )
    const { games } = parsePgnGames(broadcastPgn, 'lichess')
    expect(games[0]).toMatchObject({
      lichessId: '1jjw7sMm',
      lichessUrl: 'https://lichess.org/broadcast/she-plays-2026/round-2/UhqU6xUT/1jjw7sMm'
    })
  })

  it('builds every position including start and mate', () => {
    const replay = buildReplay(GAME_ONE)
    expect(replay.moves.map((move) => move.san)).toEqual(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'])
    expect(replay.positions).toHaveLength(8)
    expect(replay.positions[7]).toContain(' b ')
  })

  it('deduplicates the same game imported with different PGN metadata and clock comments', () => {
    const plain = GAME_ONE
    const enriched = GAME_ONE.replace(
      '[Site "Local"]',
      '[Site "https://lichess.org/broadcast/demo/round-1/UhqU6xUT/1jjw7sMm"]'
    )
      .replace('1. e4 e5', '1. e4 { [%clk 1:00:00] } e5 { [%clk 1:00:00] }')
      .replace(
        '[Result "1-0"]',
        '[Result "1-0"]\n[GameURL "https://lichess.org/broadcast/demo/round-1/UhqU6xUT/1jjw7sMm"]'
      )
    expect(gameIdentityKey(enriched)).toBe(gameIdentityKey(plain))
  })

  it('rejects invalid chess instead of silently importing it', () => {
    const invalid = GAME_ONE.replace('1. e4 e5', '1. e4 e5 2. Ke3')
    const parsed = parsePgnGames(invalid)
    expect(parsed.games).toHaveLength(0)
    expect(parsed.errors.length).toBeGreaterThan(0)
  })

  it('treats reversed name order as the same game', () => {
    const a = `[White "Anna Christina Ballesteros Guevara"]
[Black "Rival Uno"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0`
    const b = `[White "Ballesteros Guevara, Anna Christina"]
[Black "Uno, Rival"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0`
    expect(gameIdentityKey(a)).toBe(gameIdentityKey(b))
  })

  it('fixes a result that contradicts the checkmate on the board', () => {
    const wrong = `[White "Loser"]
[Black "Winner"]
[Result "1-0"]

1. f3 e5 2. g4 Qh4# 1-0`
    const { games } = parsePgnGames(wrong)
    expect(games).toHaveLength(1)
    expect(games[0].result).toBe('0-1')
    expect(games[0].pgn).toContain('[Result "0-1"]')
    expect(games[0].plies).toBe(4)
  })

  it('caches parsed replays in LRU cache and invalidates via clearReplayCache()', () => {
    clearReplayCache()
    const first = buildReplay(GAME_ONE)
    const second = buildReplay(GAME_ONE)
    expect(second).toBe(first)

    clearReplayCache()
    const third = buildReplay(GAME_ONE)
    expect(third).not.toBe(first)
    expect(third.positions).toEqual(first.positions)
  })

  it('parses multi-game PGN asynchronously matching sync output and reporting progress', async () => {
    const syncParsed = parsePgnGames(`${GAME_ONE}\n\n${GAME_TWO}`, 'pgn')
    const progressCalls: Array<[number, number]> = []
    const asyncParsed = await parsePgnGamesAsync(`${GAME_ONE}\n\n${GAME_TWO}`, 'pgn', null, {
      onProgress: (done, total) => progressCalls.push([done, total])
    })

    expect(asyncParsed.errors).toEqual(syncParsed.errors)
    expect(asyncParsed.games).toHaveLength(syncParsed.games.length)
    expect(asyncParsed.games[0].identityKey).toBe(gameIdentityKey(GAME_ONE))
    expect(progressCalls.length).toBeGreaterThan(0)
    expect(progressCalls[progressCalls.length - 1]).toEqual([2, 2])
  })
})
