import { describe, expect, it } from 'vitest'
import { computeRoundPerformance, performanceForPlayer } from './roundPerformance'

describe('computeRoundPerformance', () => {
  it('computes tournament performance through a round from pairing results', () => {
    const pairings = [
      {
        round: 1,
        whiteName: 'Player A',
        blackName: 'Rival One',
        whiteRating: 1800,
        blackRating: 1600,
        result: '1-0',
        whitePlayerId: 'a',
        blackPlayerId: 'r1'
      },
      {
        round: 2,
        whiteName: 'Rival Two',
        blackName: 'Player A',
        whiteRating: 1800,
        blackRating: 1800,
        result: '1/2-1/2',
        whitePlayerId: 'r2',
        blackPlayerId: 'a'
      },
      {
        round: 3,
        whiteName: 'Player A',
        blackName: 'Rival Three',
        whiteRating: 1800,
        blackRating: 2000,
        result: '*',
        whitePlayerId: 'a',
        blackPlayerId: 'r3'
      }
    ]
    const roster = [
      { id: 'a', name: 'Player A', ratingUsed: 1800 },
      { id: 'r1', name: 'Rival One', ratingUsed: 1600 },
      { id: 'r2', name: 'Rival Two', ratingUsed: 1800 },
      { id: 'r3', name: 'Rival Three', ratingUsed: 2000 }
    ]

    const afterRound1 = computeRoundPerformance(pairings, roster, 1)
    expect(performanceForPlayer(afterRound1, { id: 'a', name: 'Player A' })).toBe(2400)
    expect(performanceForPlayer(afterRound1, { name: 'Rival One' })).toBe(1000)

    const throughRound2 = computeRoundPerformance(pairings, roster, 2)
    expect(performanceForPlayer(throughRound2, { id: 'a', name: 'Player A' })).toBe(1891)
    expect(performanceForPlayer(throughRound2, { name: 'Rival Two' })).toBe(1800)
    expect(afterRound1.gamesById.get('a')).toBe(1)
    expect(performanceForPlayer(throughRound2, { name: 'Unknown' })).toBeNull()
  })

  it('skips unplayed games and opponents without a rating', () => {
    const summary = computeRoundPerformance(
      [
        {
          round: 1,
          whiteName: 'Unrated Rival',
          blackName: 'Player A',
          whiteRating: 0,
          blackRating: 1800,
          result: '0-1',
          whitePlayerId: 'u',
          blackPlayerId: 'a'
        }
      ],
      [{ id: 'a', name: 'Player A', ratingUsed: 1800 }]
    )
    expect(performanceForPlayer(summary, { id: 'a', name: 'Player A' })).toBeNull()
  })
})
