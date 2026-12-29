import { describe, expect, it } from 'vitest'
import { calculateRound1Pairing, detectTournamentTimeControl, pickRatingForTimeControl } from './swissPairing'
import type { TournamentPlayer } from '../types'

function p(id: string, name: string, fideRating: number | null, title: string | null = null): TournamentPlayer {
  return {
    id,
    tournamentId: 't1',
    fideId: null,
    name,
    normalizedName: name.toLowerCase(),
    federation: 'CHI',
    title,
    sex: 'F',
    birthYear: 2007,
    club: null,
    rank: null,
    ratingUsed: fideRating,
    fideRating,
    nationalRating: null,
    points: 0,
    performance: null,
    board: null,
    age: 10,
    rawJson: null
  }
}

describe('swissPairing Round 1', () => {
  it('detects tournament time control and picks matching FIDE rating', () => {
    expect(detectTournamentTimeControl('FESTIVAL DEMO BLITZ U12')).toBe('blitz')
    expect(detectTournamentTimeControl('Torneo Rápido Nacional')).toBe('rapid')
    expect(detectTournamentTimeControl('FESTIVAL DEMO U12')).toBe('standard')
    expect(pickRatingForTimeControl({ standard: 1500, rapid: 1400, blitz: 1600 }, 'blitz')).toBe(1600)
  })

  it('never uses a blitz rating to seed a classical event', () => {
    expect(pickRatingForTimeControl({ standard: null, rapid: null, blitz: 1310 }, 'standard')).toBeNull()
    expect(pickRatingForTimeControl({ standard: null, rapid: 1400, blitz: 1310 }, 'standard')).toBeNull()
    expect(pickRatingForTimeControl({ standard: 1500, rapid: null, blitz: 1310 }, 'blitz')).toBe(1310)
    expect(pickRatingForTimeControl({ standard: 1500, rapid: null, blitz: 1310 }, 'rapid')).toBeNull()
  })

  it('supports both board-1 color conventions used by Swiss-Manager', () => {
    const players = [
      p('p1', 'Player A', 1600),
      p('p2', 'Player B', 1500),
      p('p3', 'Player C', 1400),
      p('p4', 'Player D', 1300)
    ]
    const top = calculateRound1Pairing('t1', players, 'standard', 0, 'top')
    const bottom = calculateRound1Pairing('t1', players, 'standard', 0, 'bottom')
    expect(top.boards[0].white.name).toBe('Player A')
    expect(top.boards[0].black.name).toBe('Player C')
    expect(bottom.boards[0].white.name).toBe('Player C')
    expect(bottom.boards[0].black.name).toBe('Player A')
    expect(bottom.boards[1].white.name).toBe('Player B')
    expect(bottom.firstBoardColor).toBe('bottom')
  })

  it('pairs S1 vs S2 with alternating Round 1 colors and bye for odd players', () => {
    const players = [
      p('p3', 'Player C', 1400),
      p('p1', 'Player A', 1700, 'WFM'),
      p('p5', 'Player E', 1200),
      p('p2', 'Player B', 1600),
      p('p4', 'Player D', 1300)
    ]
    const r1 = calculateRound1Pairing('t1', players, 'standard', 5)
    expect(r1.boards).toHaveLength(2)
    // Sorted order: A(1700), B(1600), C(1400), D(1300), E(1200) -> S1=[A,B], S2=[C,D], bye=E
    expect(r1.boards[0].white.name).toBe('Player A')
    expect(r1.boards[0].black.name).toBe('Player C')
    // Board 2 alternates color: S2[1] (D) is White vs S1[1] (B) Black
    expect(r1.boards[1].white.name).toBe('Player D')
    expect(r1.boards[1].black.name).toBe('Player B')
    expect(r1.byePlayer?.name).toBe('Player E')
  })
})
