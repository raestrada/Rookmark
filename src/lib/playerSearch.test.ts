import { describe, expect, it } from 'vitest'
import { rankPlayerMatches, scorePlayerMatch, type PlayerSearchItem } from './playerSearch'

const players: PlayerSearchItem[] = [
  {
    id: 'carlsen',
    name: 'Carlsen, Magnus',
    normalizedName: 'carlsen magnus',
    federation: 'NOR',
    rating: 2830
  },
  {
    id: 'carlsen-jr',
    name: 'Carlsen, Magnus Jr',
    normalizedName: 'carlsen magnus jr',
    federation: 'NOR',
    rating: 2100
  },
  {
    id: 'perez',
    name: 'Pérez, Ana',
    normalizedName: 'perez ana',
    federation: 'PER',
    rating: 2200,
    isFollowed: true
  },
  {
    id: 'other',
    name: 'Other, Player',
    normalizedName: 'other player',
    federation: 'USA',
    rating: 2400
  },
  {
    id: 'primary',
    name: 'Zeta, Primary',
    normalizedName: 'zeta primary',
    federation: 'ARG',
    rating: 2000,
    isFollowed: true,
    isPrimary: true
  }
]

describe('playerSearch', () => {
  it('ranks an exact name match first', () => {
    expect(rankPlayerMatches(players, 'carlsen magnus')[0].id).toBe('carlsen')
  })

  it('matches tokens in any order', () => {
    expect(rankPlayerMatches(players, 'magnus carlsen')[0].id).toBe('carlsen')
  })

  it('normalizes accents', () => {
    expect(rankPlayerMatches(players, 'perez')[0].id).toBe('perez')
    expect(scorePlayerMatch(players[2], 'PÉREZ')).toBeGreaterThan(0)
  })

  it('finds players by federation, club and FIDE id', () => {
    expect(rankPlayerMatches(players, 'PER').some((p) => p.id === 'perez')).toBe(true)
    expect(rankPlayerMatches(players, '1503014')).toEqual([])
    expect(
      rankPlayerMatches(
        [
          {
            id: 'fide',
            name: 'Fide Player',
            normalizedName: 'fide player',
            fideId: '1503014'
          }
        ],
        '1503014'
      )[0].id
    ).toBe('fide')
  })

  it('returns no matches for unknown tokens', () => {
    expect(rankPlayerMatches(players, 'zzzzz')).toEqual([])
  })

  it('orders followed, primary and rating before rating alone when the query is empty', () => {
    const ordered = rankPlayerMatches(players, '')
    expect(ordered[0].id).toBe('primary')
    expect(ordered[1].id).toBe('perez')
    expect(ordered[2].id).toBe('carlsen')
  })

  it('respects the result limit', () => {
    expect(rankPlayerMatches(players, '', 1)).toHaveLength(1)
  })
})
