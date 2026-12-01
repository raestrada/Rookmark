import { describe, expect, it } from 'vitest'
import {
  defaultIterationsForField,
  runSwissMonteCarlo,
  runSwissMonteCarloAsync,
  type SimulationInputPlayer
} from './tournamentPrediction'

function makePlayer(id: string, elo: number, opts?: Partial<SimulationInputPlayer>): SimulationInputPlayer {
  return {
    playerId: id,
    name: `Player ${id}`,
    federation: 'CHI',
    title: null,
    fideId: null,
    seedRank: null,
    actualRank: null,
    currentPoints: null,
    seedElo: elo,
    fideElo: elo,
    stockfishElo: null,
    avgPerformance: null,
    effectiveElo: elo,
    sigma: 50,
    isFollowed: false,
    isPrimaryFavorite: false,
    signals: ['FIDE'],
    ...opts
  }
}

describe('tournament Swiss Monte Carlo prediction', () => {
  it('ranks higher-rated favorite first with probabilities summing near 100%', () => {
    const players = [
      makePlayer('top', 2000, { isFollowed: true }),
      makePlayer('mid1', 1750),
      makePlayer('mid2', 1700),
      makePlayer('mid3', 1650),
      makePlayer('low1', 1450),
      makePlayer('low2', 1400)
    ]

    const result = runSwissMonteCarlo({
      tournamentId: 't1',
      timeControl: 'standard',
      mode: 'pre-tournament',
      totalRounds: 7,
      completedRounds: 0,
      players,
      iterations: 400,
      seed: 42
    })

    expect(result.players[0].playerId).toBe('top')
    expect(result.players[0].winProb).toBeGreaterThan(50)
    expect(result.players[0].podiumProb).toBeGreaterThan(85)
    expect(result.followedSummary).toHaveLength(1)
    const sumWin = result.players.reduce((acc, p) => acc + p.winProb, 0)
    expect(sumWin).toBeGreaterThan(99)
    expect(sumWin).toBeLessThan(101)
  })

  it('respects current points in live mode for remaining rounds', () => {
    const players = [
      makePlayer('leader', 1600, { currentPoints: 5.0 }),
      makePlayer('chaser', 1650, { currentPoints: 3.0 }),
      makePlayer('other1', 1600, { currentPoints: 2.5 }),
      makePlayer('other2', 1550, { currentPoints: 2.0 })
    ]

    const result = runSwissMonteCarlo({
      tournamentId: 't2',
      timeControl: 'rapid',
      mode: 'live',
      totalRounds: 7,
      completedRounds: 5,
      players,
      iterations: 300,
      seed: 123
    })

    expect(result.remainingRounds).toBe(2)
    expect(result.players[0].playerId).toBe('leader')
    expect(result.players[0].expectedPoints).toBeGreaterThanOrEqual(5.0)
    expect(result.players[0].winProb).toBeGreaterThan(75)
  })

  it('scales default iterations adaptively and streams progress in async mode', async () => {
    expect(defaultIterationsForField(18)).toBe(3000)
    expect(defaultIterationsForField(60)).toBe(2500)
    expect(defaultIterationsForField(120)).toBe(2000)

    const players = [
      makePlayer('a', 1800),
      makePlayer('b', 1700),
      makePlayer('c', 1650),
      makePlayer('d', 1600)
    ]
    const updates: number[] = []
    const res = await runSwissMonteCarloAsync({
      tournamentId: 't3',
      timeControl: 'standard',
      mode: 'pre-tournament',
      totalRounds: 7,
      completedRounds: 0,
      players,
      iterations: 450,
      seed: 99,
      onProgress: (p) => updates.push(p.done)
    })

    expect(updates.length).toBeGreaterThanOrEqual(2)
    expect(updates.at(-1)).toBe(450)
    expect(res.iterations).toBe(450)
  })
})
