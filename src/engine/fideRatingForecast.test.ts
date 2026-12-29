import { describe, expect, it } from 'vitest'
import type { PlayerPairingHistory } from '../types'
import { dpFromScore, estimateNextMonthFideRating, parseTournamentEndDate } from './fideRatingForecast'

const NOW = new Date(2026, 11, 19, 12, 0, 0)

function pairing(input: {
  tournamentId?: string
  tournamentName?: string
  dateText?: string
  round: number
  opponentRating: number | null
  result: string
  white?: boolean
}): PlayerPairingHistory {
  const white = input.white !== false
  return {
    id: `p-${input.tournamentId ?? 't1'}-${input.round}`,
    tournamentId: input.tournamentId ?? 't1',
    tournamentName: input.tournamentName ?? 'Torneo Clásico Diciembre',
    dateText: input.dateText ?? '2026-12-05 to 2026-12-06',
    round: input.round,
    board: 1,
    whiteName: white ? 'Player One' : 'Opponent',
    blackName: white ? 'Opponent' : 'Player One',
    whiteRating: white ? 1800 : input.opponentRating,
    blackRating: white ? input.opponentRating : 1800,
    whitePlayerId: white ? 'p1' : 'opp',
    blackPlayerId: white ? 'opp' : 'p1',
    result: input.result
  }
}

describe('fideRatingForecast', () => {
  it('parses tournament end dates and clamps performance dp', () => {
    expect(parseTournamentEndDate('2026-12-19 to 2026-12-20')?.getDate()).toBe(20)
    expect(parseTournamentEndDate('05.12.2026')?.getMonth()).toBe(11)
    expect(dpFromScore(0.5)).toBe(0)
    expect(dpFromScore(1)).toBe(800)
    expect(dpFromScore(0)).toBe(-800)
  })

  it('projects next month rating from completed current-month pairings', () => {
    const forecast = estimateNextMonthFideRating({
      player: { id: 'p1', name: 'Player One', birthYear: 1990 },
      profile: { standard: 1800, rapid: null, blitz: null },
      tournaments: [
        {
          id: 't1',
          name: 'Torneo Clásico Diciembre',
          dateText: '2026-12-05 to 2026-12-06',
          performance: 1900,
          points: 1.5,
          totalRounds: 2,
          currentRound: 2,
          isFinal: true
        }
      ],
      pairings: [
        pairing({ round: 1, opponentRating: 1800, result: '1-0' }),
        pairing({ round: 2, opponentRating: 1800, result: '1/2-1/2' })
      ],
      now: NOW
    })

    expect(forecast.currentMonthKey).toBe('2026-12')
    expect(forecast.nextMonthKey).toBe('2027-01')
    expect(forecast.standard).toMatchObject({
      status: 'rated',
      startRating: 1800,
      startRatingSource: 'fide',
      projectedRating: 1810,
      calculatedRating: 1810,
      change: 10,
      published: true,
      kFactor: 20,
      games: 2,
      currentMonthGames: 2,
      tournaments: 1
    })
    expect(forecast.rapid.status).toBe('no-rating')
    expect(forecast.rapid.projectedRating).toBeNull()
    expect(forecast.rapid.startRating).toBe(1800)
    expect(forecast.rapid.startRatingSource).toBe('standard-fallback')
  })

  it('uses the FIDE initial rating formula for unrated players and ignores a zero first event', () => {
    const zeroEvent = [
      pairing({
        tournamentId: 't0',
        tournamentName: 'Torneo Clásico Octubre',
        dateText: '2026-10-01',
        round: 1,
        opponentRating: 1600,
        result: '0-1'
      }),
      pairing({
        tournamentId: 't0',
        tournamentName: 'Torneo Clásico Octubre',
        dateText: '2026-10-01',
        round: 2,
        opponentRating: 1600,
        result: '0-1'
      })
    ]
    const currentEvent = [
      pairing({ round: 1, opponentRating: 1600, result: '1-0' }),
      pairing({ round: 2, opponentRating: 1600, result: '1-0' }),
      pairing({ round: 3, opponentRating: 1600, result: '1-0' }),
      pairing({ round: 4, opponentRating: 1600, result: '1-0' }),
      pairing({ round: 5, opponentRating: 1600, result: '0-1' }),
      pairing({ round: 6, opponentRating: 1600, result: '0-1' })
    ]
    const forecast = estimateNextMonthFideRating({
      player: { id: 'p1', name: 'Player One', birthYear: 2012 },
      profile: null,
      tournaments: [
        {
          id: 't0',
          name: 'Torneo Clásico Octubre',
          dateText: '2026-10-01',
          performance: 1600,
          points: 0,
          totalRounds: 2,
          currentRound: 2,
          isFinal: true
        },
        {
          id: 't1',
          name: 'Torneo Clásico Diciembre',
          dateText: '2026-12-05 to 2026-12-06',
          performance: 1800,
          points: 4,
          totalRounds: 6,
          currentRound: 6,
          isFinal: true
        }
      ],
      pairings: [...zeroEvent, ...currentEvent],
      now: NOW
    })

    expect(forecast.standard).toMatchObject({
      status: 'new-rating',
      startRating: null,
      published: true,
      projectedRating: 1739,
      games: 6,
      currentMonthGames: 6,
      tournaments: 1,
      discardedZeroEvent: true,
      gamesNeeded: 0
    })
  })

  it('reports how many rated games an unrated player still needs', () => {
    const forecast = estimateNextMonthFideRating({
      player: { id: 'p1', name: 'Player One', birthYear: 2012 },
      profile: null,
      tournaments: [
        {
          id: 't1',
          name: 'Torneo Clásico Diciembre',
          dateText: '2026-12-05',
          performance: 1900,
          points: 3,
          totalRounds: 5,
          currentRound: 3,
          isFinal: false
        }
      ],
      pairings: [
        pairing({ round: 1, opponentRating: 1700, result: '1-0' }),
        pairing({ round: 2, opponentRating: 1700, result: '1-0' }),
        pairing({ round: 3, opponentRating: 1700, result: '1-0' })
      ],
      now: NOW
    })
    expect(forecast.standard.status).toBe('needs-more-games')
    expect(forecast.standard.projectedRating).toBeNull()
    expect(forecast.standard.games).toBe(3)
    expect(forecast.standard.gamesNeeded).toBe(2)
    expect(forecast.standard.calculatedRating).not.toBeNull()
  })

  it('uses the tournament performance fallback when no pairings were imported', () => {
    const forecast = estimateNextMonthFideRating({
      player: { id: 'p1', name: 'Player One', birthYear: 1990 },
      profile: { standard: 1800, rapid: null, blitz: null },
      tournaments: [
        {
          id: 't1',
          name: 'IRT Clásico Diciembre',
          dateText: '2026-12-11 to 2026-12-13',
          performance: 2200,
          points: 5,
          totalRounds: 5,
          currentRound: 5,
          isFinal: true
        }
      ],
      pairings: [],
      now: NOW
    })
    expect(forecast.standard.status).toBe('rated')
    expect(forecast.standard.games).toBe(5)
    expect(forecast.standard.change).toBe(9)
    expect(forecast.standard.projectedRating).toBe(1809)
  })

  it('detects rapid events and uses the standard rating when rapid is unrated', () => {
    const forecast = estimateNextMonthFideRating({
      player: { id: 'p1', name: 'Player One', birthYear: 1990 },
      profile: { standard: 1800, rapid: null, blitz: null },
      tournaments: [
        {
          id: 't1',
          name: 'Torneo Rápido Diciembre',
          dateText: '2026-12-12',
          performance: null,
          points: null,
          totalRounds: null,
          currentRound: 1,
          isFinal: false
        }
      ],
      pairings: [
        pairing({
          tournamentName: 'Torneo Rápido Diciembre',
          round: 1,
          opponentRating: 1800,
          result: '1-0'
        })
      ],
      now: NOW
    })
    expect(forecast.standard.status).toBe('no-games')
    expect(forecast.rapid).toMatchObject({
      status: 'rated',
      startRating: 1800,
      startRatingSource: 'standard-fallback',
      change: 10,
      projectedRating: 1810
    })
  })
})
