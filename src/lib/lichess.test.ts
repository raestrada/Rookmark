import { describe, expect, it } from 'vitest'
import { extractLichessGameId, parseLichessTarget } from './lichess'

describe('Lichess URL parsing', () => {
  it('parses a normal game URL and a raw game ID', () => {
    expect(parseLichessTarget('https://lichess.org/1EErB5jc')).toMatchObject({
      kind: 'game',
      gameId: '1EErB5jc'
    })
    expect(parseLichessTarget('https://lichess.org/game/export/1EErB5jc')).toMatchObject({
      kind: 'game',
      gameId: '1EErB5jc',
      url: 'https://lichess.org/1EErB5jc'
    })
    expect(extractLichessGameId('1EErB5jc')).toBe('1EErB5jc')
  })

  it('parses a broadcast round game URL', () => {
    const url = 'https://lichess.org/broadcast/she-plays-2026/round-2/UhqU6xUT/1jjw7sMm'
    expect(parseLichessTarget(url)).toEqual({
      kind: 'broadcast',
      roundId: 'UhqU6xUT',
      gameId: '1jjw7sMm',
      url
    })
  })

  it('rejects non-Lichess URLs and broadcast rounds without a game', () => {
    expect(parseLichessTarget('https://example.com/game/1EErB5jc')).toBeNull()
    expect(parseLichessTarget('https://lichess.org/broadcast/she-plays-2026/round-2/UhqU6xUT')).toBeNull()
  })
})
