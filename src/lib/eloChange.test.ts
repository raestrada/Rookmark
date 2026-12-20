import { describe, expect, it } from 'vitest'
import {
  computeCumulativeEloChanges,
  eloChangeForPlayer,
  eloProjection,
  expectedScore,
  pairingEloInfo,
  scoreFromResult
} from './eloChange'

describe('eloChange', () => {
  it('computes Elo expectations and win/draw/loss deltas', () => {
    expect(expectedScore(1800, 1800)).toBe(0.5)
    expect(expectedScore(2200, 1800)).toBeGreaterThan(0.9)
    expect(eloProjection(1800, 1800)).toMatchObject({
      k: 20,
      win: 10,
      draw: 0,
      loss: -10
    })
    expect(eloProjection(2100, 1800, 15).k).toBe(40)
    expect(eloProjection(2450, 2200).k).toBe(10)
  })

  it('reads standard, draw and forfeit results and keeps scheduled games without actual delta', () => {
    expect(scoreFromResult('1-0', 'white')).toBe(1)
    expect(scoreFromResult('1-0', 'black')).toBe(0)
    expect(scoreFromResult('½-½', 'white')).toBe(0.5)
    expect(scoreFromResult('*', 'white')).toBeNull()

    const scheduled = pairingEloInfo({ result: '*' }, { white: 1800, black: 1700 })
    expect(scheduled.white.actual).toBeNull()
    expect(scheduled.black.actual).toBeNull()
    expect(scheduled.white.projection?.win).toBeGreaterThan(0)
    expect(scheduled.white.projection?.loss).toBeLessThan(0)

    const played = pairingEloInfo({ result: '1-0' }, { white: 1800, black: 1700 })
    expect(played.white.actual).toBeGreaterThan(0)
    expect(played.black.actual).toBeLessThan(0)
  })

  it('accumulates Elo changes by player through a round and falls back to roster ratings', () => {
    const roster = [
      { id: 'a', name: 'Player A', ratingUsed: 1800, age: null },
      { id: 'b', name: 'Player B', ratingUsed: 1700, age: null }
    ]
    const pairings = [
      {
        round: 1,
        whiteName: 'Player A',
        blackName: 'Player B',
        whiteRating: null,
        blackRating: null,
        result: '1-0',
        whitePlayerId: 'a',
        blackPlayerId: 'b'
      },
      {
        round: 2,
        whiteName: 'Player B',
        blackName: 'Player A',
        whiteRating: 1700,
        blackRating: 1800,
        result: '1/2-1/2',
        whitePlayerId: 'b',
        blackPlayerId: 'a'
      },
      {
        round: 3,
        whiteName: 'Player A',
        blackName: 'Player B',
        whiteRating: 1800,
        blackRating: 1700,
        result: '*'
      }
    ]

    const afterRound1 = computeCumulativeEloChanges(pairings, roster, 1)
    expect(eloChangeForPlayer(afterRound1, { id: 'a', name: 'Player A' })).toBeGreaterThan(0)
    expect(eloChangeForPlayer(afterRound1, { id: 'b', name: 'Player B' })).toBeLessThan(0)

    const allRounds = computeCumulativeEloChanges(pairings, roster)
    expect(eloChangeForPlayer(allRounds, { name: 'Player A' })).not.toBeNull()
    expect(eloChangeForPlayer(allRounds, { name: 'Unknown' })).toBeNull()
  })
})
