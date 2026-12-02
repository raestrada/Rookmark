import { describe, expect, it } from 'vitest'
import { normalizeFenKey, searchGamesByPosition, searchGamesByPositionAsync } from './positionSearch'
import type { Game } from '../types'

function makeGame(id: string, pgn: string, result = '1-0'): Game {
  return {
    id,
    tournamentId: null,
    white: 'Player A',
    black: 'Player B',
    event: 'Test',
    site: 'Test',
    date: '2026.11.01',
    result,
    round: '1',
    pgn,
    source: 'pgn',
    lichessId: null,
    lichessUrl: null,
    importedAt: '2026-11-01T00:00:00Z'
  }
}

describe('positionSearch', () => {
  it('normalizes FEN to first 3 fields for transposition matching', () => {
    const a = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'
    const b = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 5'
    expect(normalizeFenKey(a)).toBe(normalizeFenKey(b))
  })

  it('finds games reaching a target FEN and aggregates next-move stats', () => {
    const g1 = makeGame('g1', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0', '1-0')
    const g2 = makeGame('g2', '1. e4 e5 2. Nf3 Nf6 3. Nxe5 d6 0-1', '0-1')
    const g3 = makeGame('g3', '1. d4 d5 2. c4 e6 1/2-1/2', '1/2-1/2')

    // After 1. e4 e5 2. Nf3
    const afterNf3 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'
    const res = searchGamesByPosition(afterNf3, [g1, g2, g3])

    expect(res.totalMatches).toBe(2)
    expect(res.matches.map((m) => m.gameId)).toEqual(['g1', 'g2'])
    expect(res.matches[0].ply).toBe(3)
    expect(res.nextMoves).toHaveLength(2)
    expect(res.nextMoves.find((m) => m.san === 'Nc6')?.whiteScorePercent).toBe(100)
    expect(res.nextMoves.find((m) => m.san === 'Nf6')?.whiteScorePercent).toBe(0)
  })

  it('matches synchronous results cleanly via searchGamesByPositionAsync with progress and cancellation', async () => {
    const g1 = makeGame('g1', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0', '1-0')
    const g2 = makeGame('g2', '1. e4 e5 2. Nf3 Nf6 3. Nxe5 d6 0-1', '0-1')
    const g3 = makeGame('g3', '1. d4 d5 2. c4 e6 1/2-1/2', '1/2-1/2')
    const afterNf3 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'

    const steps: Array<[number, number]> = []
    const asyncRes = await searchGamesByPositionAsync(afterNf3, [g1, g2, g3], [], {
      batchSize: 1,
      onProgress: (scanned, total) => steps.push([scanned, total])
    })

    expect(steps).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3]
    ])
    expect(asyncRes).toEqual(searchGamesByPosition(afterNf3, [g1, g2, g3]))

    const ac = new AbortController()
    ac.abort()
    await expect(searchGamesByPositionAsync(afterNf3, [g1, g2, g3], [], { signal: ac.signal })).rejects.toMatchObject({
      name: 'AbortError'
    })
  })
})
