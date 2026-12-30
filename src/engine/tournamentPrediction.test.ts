import { describe, expect, it } from 'vitest'
import {
  buildInitialLiveState,
  buildStockfishCalibrator,
  computeRecencyWeightedPerformance,
  davidsonOutcomeProbs,
  defaultIterationsForField,
  estimateBayesianEffectiveElo,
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

    const players = [makePlayer('a', 1800), makePlayer('b', 1700), makePlayer('c', 1650), makePlayer('d', 1600)]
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

  it('models Davidson ternary probabilities with White advantage and skill-scaled draw rates', () => {
    const youthEqual = davidsonOutcomeProbs(1400, 1400)
    const gmEqual = davidsonOutcomeProbs(2700, 2700)
    const mismatch = davidsonOutcomeProbs(2000, 1400)

    expect(youthEqual.winWhite + youthEqual.draw + youthEqual.winBlack).toBeCloseTo(1, 6)
    expect(youthEqual.winWhite).toBeGreaterThan(youthEqual.winBlack) // White advantage
    expect(gmEqual.draw).toBeGreaterThan(youthEqual.draw) // Higher Elo -> more draws
    expect(mismatch.draw).toBeLessThan(youthEqual.draw) // Mismatch suppresses draws
  })

  it('applies Bayesian shrinkage so few PGNs cannot overestimate effective Elo', () => {
    const twoPgns = estimateBayesianEffectiveElo({
      primaryAnchor: 1450,
      unratedAnchor: 1200,
      stockfishElo: 2050,
      analyzedGames: 2,
      avgPerformance: null,
      playedTournaments: 0
    })
    expect(twoPgns.usedStockfish).toBe(false)
    expect(twoPgns.effectiveElo).toBe(1450)
    expect(twoPgns.sigma).toBe(70)

    const fourPgns = estimateBayesianEffectiveElo({
      primaryAnchor: 1450,
      unratedAnchor: 1200,
      stockfishElo: 2050,
      analyzedGames: 4,
      avgPerformance: null,
      playedTournaments: 0
    })
    expect(fourPgns.usedStockfish).toBe(true)
    expect(fourPgns.effectiveElo).toBeLessThan(1480) // Bounded & shrunk

    const unratedFewPgns = estimateBayesianEffectiveElo({
      primaryAnchor: null,
      unratedAnchor: 1300,
      stockfishElo: 1440,
      analyzedGames: 4,
      avgPerformance: null,
      playedTournaments: 0
    })
    expect(unratedFewPgns.effectiveElo).toBeLessThan(1330) // Anchored to unratedAnchor

    const deepSample = estimateBayesianEffectiveElo({
      primaryAnchor: 1450,
      unratedAnchor: 1200,
      stockfishElo: 1700,
      analyzedGames: 20,
      avgPerformance: 1620,
      playedTournaments: 8
    })
    expect(deepSample.effectiveElo).toBeGreaterThan(fourPgns.effectiveElo)
    expect(deepSample.sigma).toBe(46)
  })

  it('calibrates inflated Stockfish ACPL Elo onto the FIDE scale without bias', () => {
    const calibrate = buildStockfishCalibrator([
      { fide: 1800, sf: 1920 },
      { fide: 1700, sf: 1875 },
      { fide: 1568, sf: 1900 },
      { fide: 1310, sf: 1800 },
      { fide: 1411, sf: 1780 }
    ])
    expect(calibrate(1745)).toBeLessThan(1480)
    expect(calibrate(1920)).toBeGreaterThan(1600)
  })

  it('weights recent tournament performances higher than older ones and modulates draw rate', () => {
    const refMs = Date.parse('2026-12-01')
    const rec = computeRecencyWeightedPerformance(
      [
        { performance: 1300, dateText: '2024-06-01', isFinal: true },
        { performance: 1700, dateText: '2026-11-15', isFinal: true }
      ],
      refMs
    )
    expect(rec.count).toBe(2)
    expect(rec.performance!).toBeGreaterThan(1600)

    const aggressive = davidsonOutcomeProbs(1500, 1500, 0.78)
    const solid = davidsonOutcomeProbs(1500, 1500, 1.24)
    expect(solid.draw).toBeGreaterThan(aggressive.draw)
  })

  it('produces a concrete realistic single-tournament scenario with discrete points', () => {
    const players = [
      makePlayer('p1', 1800),
      makePlayer('p2', 1650),
      makePlayer('p3', 1550),
      makePlayer('p4', 1500),
      makePlayer('p5', 1400),
      makePlayer('p6', 1350)
    ]
    const res = runSwissMonteCarlo({
      tournamentId: 't-scen',
      timeControl: 'standard',
      mode: 'pre-tournament',
      totalRounds: 7,
      completedRounds: 0,
      players,
      iterations: 200,
      seed: 777
    })
    expect(res.sampleScenario).toBeTruthy()
    expect(res.sampleScenario!.standings).toHaveLength(6)
    for (const row of res.sampleScenario!.standings) {
      expect(row.points * 2).toBe(Math.round(row.points * 2)) // Half-point increments
      expect(row.wins + row.draws + row.losses).toBe(7)
    }
  })

  it('reconstructs exact played opponents and Buchholz history in live mode', () => {
    const players = [
      makePlayer('a', 1700, { currentPoints: 2.0 }),
      makePlayer('b', 1700, { currentPoints: 2.0 }),
      makePlayer('c', 1650, { currentPoints: 1.0 }),
      makePlayer('d', 1650, { currentPoints: 1.0 }),
      makePlayer('e', 1600, { currentPoints: 0.0 }),
      makePlayer('f', 1600, { currentPoints: 0.0 })
    ]

    const initialLiveState = buildInitialLiveState(
      [
        { round: 1, whitePlayerId: 'a', blackPlayerId: 'c', result: '1-0' },
        { round: 1, whitePlayerId: 'd', blackPlayerId: 'b', result: '0-1' },
        { round: 1, whitePlayerId: 'e', blackPlayerId: 'f', result: '*' }, // Unfinished ignored
        { round: 2, whitePlayerId: 'a', blackPlayerId: 'b', result: '1/2-1/2' },
        { round: 3, whitePlayerId: 'c', blackPlayerId: 'd', result: '1-0' } // Future round ignored
      ],
      players,
      2
    )
    expect(initialLiveState).toHaveLength(3)
    expect(initialLiveState.map((r) => r.wScore)).toEqual([1, 0, 0.5])

    const res = runSwissMonteCarlo({
      tournamentId: 't-live-state',
      timeControl: 'standard',
      mode: 'live',
      totalRounds: 4,
      completedRounds: 2,
      players,
      initialLiveState,
      iterations: 150,
      seed: 314
    })
    expect(res.remainingRounds).toBe(2)
    expect(res.sampleScenario).toBeTruthy()
    const rowA = res.sampleScenario!.standings.find((r) => r.playerId === 'a')!
    // Player A had 1 win + 1 draw already + 2 simulated rounds = 4 total games
    expect(rowA.wins + rowA.draws + rowA.losses).toBe(4)
    expect(rowA.buchholzCut1).toBeGreaterThan(0)
  })
})
