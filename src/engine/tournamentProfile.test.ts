import { describe, expect, it } from 'vitest'
import { buildTournamentProfile, type TournamentHistoryPoint } from './tournamentProfile'

function event(
  overrides: Partial<TournamentHistoryPoint> & Pick<TournamentHistoryPoint, 'id' | 'name'>
): TournamentHistoryPoint {
  return {
    dateText: '2024-01-01',
    rank: null,
    playersCount: 20,
    points: null,
    totalRounds: null,
    performance: null,
    scorePercent: null,
    isFinal: true,
    currentRound: null,
    federation: null,
    ...overrides
  }
}

describe('buildTournamentProfile', () => {
  it('computes weighted score, performance and rank metrics from tournaments only', () => {
    const profile = buildTournamentProfile([
      event({
        id: 'a',
        name: 'Open A',
        dateText: '2024-03-01',
        points: 7,
        totalRounds: 9,
        rank: 1,
        playersCount: 20,
        performance: 2200
      }),
      event({
        id: 'b',
        name: 'Open B',
        dateText: '2024-02-01',
        points: 4,
        totalRounds: 7,
        rank: 5,
        playersCount: 20,
        performance: 2000
      }),
      event({
        id: 'c',
        name: 'Open C',
        dateText: '2024-01-01',
        points: null,
        totalRounds: 5,
        rank: null,
        playersCount: 30,
        performance: null,
        isFinal: false,
        currentRound: 3
      })
    ])

    expect(profile.totalTournaments).toBe(3)
    expect(profile.scoredTournaments).toBe(2)
    expect(profile.finalTournaments).toBe(2)
    expect(profile.partialTournaments).toBe(1)
    expect(profile.totalPoints).toBe(11)
    expect(profile.totalRounds).toBe(16)
    expect(profile.overallScorePercent).toBe(68.8)
    expect(profile.averageScorePercent).toBe(67.5)
    expect(profile.averagePerformance).toBe(2100)
    expect(profile.bestPerformance).toBe(2200)
    expect(profile.bestRank).toMatchObject({ id: 'a', rank: 1, playersCount: 20, percentile: 100 })
    expect(profile.averageRankPercentile).toBe(89.5)
    expect(profile.podiumFinishes).toBe(1)
    expect(profile.top10PercentFinishes).toBe(1)
    expect(profile.top25PercentFinishes).toBe(2)
    expect(profile.bestScore?.id).toBe('a')
    expect(profile.results.map((tournament) => tournament.id)).toEqual(['a', 'b', 'c'])
  })

  it('does not invent a weighted score when rounds are missing', () => {
    const profile = buildTournamentProfile([
      event({ id: 'a', name: 'No rounds', points: 5, totalRounds: null, scorePercent: 62 }),
      event({ id: 'b', name: 'No points', points: null, totalRounds: 9 })
    ])

    expect(profile.totalPoints).toBe(0)
    expect(profile.totalRounds).toBe(0)
    expect(profile.overallScorePercent).toBeNull()
    expect(profile.scoredTournaments).toBe(1)
    expect(profile.results.find((tournament) => tournament.id === 'a')?.scorePercent).toBe(62)
  })

  it('computes score spread and a ten-tournament trend', () => {
    const points = [4, 4, 4, 4, 4, 8, 8, 8, 8, 8]
    const profile = buildTournamentProfile(
      points.map((value, index) =>
        event({
          id: `t${index}`,
          name: `Tournament ${index + 1}`,
          dateText: `2024-${String(index + 1).padStart(2, '0')}-01`,
          points: value,
          totalRounds: 10,
          rank: 10,
          playersCount: 30
        })
      )
    )

    expect(profile.overallScorePercent).toBe(60)
    expect(profile.scoreSpread).toBe(20)
    expect(profile.last5ScorePercent).toBe(80)
    expect(profile.previous5ScorePercent).toBe(40)
    expect(profile.trend).toBe(40)
  })

  it('returns a safe empty profile', () => {
    const profile = buildTournamentProfile([])

    expect(profile.totalTournaments).toBe(0)
    expect(profile.overallScorePercent).toBeNull()
    expect(profile.averagePerformance).toBeNull()
    expect(profile.bestRank).toBeNull()
    expect(profile.scoreSpread).toBeNull()
    expect(profile.last5ScorePercent).toBeNull()
    expect(profile.trend).toBeNull()
  })

  it('ignores unstarted starting-rank tournaments for podiums, bestRank, and scores', () => {
    const profile = buildTournamentProfile([
      event({
        id: 'upcoming',
        name: 'Torneo Demo (Lista inicial)',
        dateText: '2026-12-03',
        points: 0,
        totalRounds: 9,
        rank: 2,
        playersCount: 30,
        isFinal: false,
        currentRound: 0
      }),
      event({
        id: 'played',
        name: 'Nacional Sub-10',
        dateText: '2026-08-01',
        points: 6.5,
        totalRounds: 7,
        rank: 1,
        playersCount: 25,
        isFinal: true
      })
    ])

    expect(profile.totalTournaments).toBe(2)
    expect(profile.scoredTournaments).toBe(1)
    expect(profile.podiumFinishes).toBe(1)
    expect(profile.bestRank?.id).toBe('played')
    expect(profile.totalPoints).toBe(6.5)
    expect(profile.totalRounds).toBe(7)
    expect(profile.yearsPlaying).toBe(1)
    expect(profile.avgTournamentsPerYear).toBe(1)
    expect(profile.avgGamesPerYear).toBe(7)
  })

  it('estimates average opponent Elo from performance and scorePercent', () => {
    const profile = buildTournamentProfile([
      event({
        id: 't1',
        name: 'IRT Test',
        dateText: '2025-01-10',
        points: 3.5,
        totalRounds: 7,
        performance: 1600,
        playersCount: 20,
        isFinal: true
      }),
      event({
        id: 't2',
        name: 'IRT Test 2',
        dateText: '2026-01-10',
        points: 5,
        totalRounds: 7,
        performance: 1650,
        playersCount: 20,
        isFinal: true
      })
    ])
    expect(profile.yearsPlaying).toBe(2)
    expect(profile.totalTournamentGames).toBe(14)
    expect(profile.avgTournamentsPerYear).toBe(2)
    expect(profile.avgGamesPerYear).toBe(14)
    expect(profile.averageOpponentElo).toBeGreaterThan(1500)
    expect(profile.averageOpponentElo).toBeLessThan(1650)
  })
})
