import { describe, expect, it } from 'vitest'
import type { PlayerCoachingProfile } from './playerProfile'
import { classifyChessSchool } from './chessSchool'

function profile(overrides: Partial<PlayerCoachingProfile> = {}): PlayerCoachingProfile {
  return {
    totalGames: 18,
    analyzedGames: 18,
    pendingGames: 0,
    excludedAnomalousGames: 0,
    estimatedElo: 1500,
    avgOpponentElo: null,
    opponentEloCount: 0,
    overall: {
      games: 18,
      wins: 7,
      draws: 2,
      losses: 9,
      scorePercent: 44,
      avgAccuracy: 79.4,
      avgAcpl: 50
    },
    asWhite: { games: 9, wins: 4, draws: 1, losses: 4, scorePercent: 50, avgAccuracy: 80, avgAcpl: 50 },
    asBlack: { games: 9, wins: 3, draws: 1, losses: 5, scorePercent: 39, avgAccuracy: 78, avgAcpl: 52 },
    totalBlunders: 18,
    totalMistakes: 12,
    totalInaccuracies: 20,
    totalBrilliant: 14,
    totalProphylactic: 42,
    totalSacrifices: 14,
    phases: {
      opening: { gamesWithPhase: 18, moves: 200, avgAccuracy: 82, avgAcpl: 30, blunders: 2, mistakes: 2 },
      middlegame: { gamesWithPhase: 18, moves: 400, avgAccuracy: 80, avgAcpl: 50, blunders: 8, mistakes: 6 },
      endgame: { gamesWithPhase: 10, moves: 150, avgAccuracy: 83, avgAcpl: 45, blunders: 8, mistakes: 4 }
    },
    reachedDistribution: { opening: 0, middlegame: 8, endgame: 10 },
    style: { tactical: 73, positional: 82, aggressiveness: 49, prophylaxis: 76, endgame: 83 },
    archetype: null,
    repertoireWhite: [
      {
        eco: 'C50',
        name: 'Italian Game',
        family: 'open',
        games: 4,
        wins: 2,
        draws: 0,
        losses: 2,
        scorePercent: 50,
        avgAccuracy: 85
      },
      {
        eco: 'C10',
        name: 'French Defense',
        family: 'semi-open',
        games: 3,
        wins: 1,
        draws: 0,
        losses: 2,
        scorePercent: 33,
        avgAccuracy: 78
      }
    ],
    repertoireBlack: [
      {
        eco: 'D04',
        name: "Queen's Pawn Game",
        family: 'closed',
        games: 3,
        wins: 1,
        draws: 1,
        losses: 1,
        scorePercent: 50,
        avgAccuracy: 80
      },
      {
        eco: 'C50',
        name: 'Italian Game',
        family: 'open',
        games: 2,
        wins: 1,
        draws: 0,
        losses: 1,
        scorePercent: 50,
        avgAccuracy: 81
      }
    ],
    games: [],
    ...overrides
  } as unknown as PlayerCoachingProfile
}

describe('classifyChessSchool', () => {
  it('returns a transparent top-two profile for an attacking positional player', () => {
    const result = classifyChessSchool(profile())
    expect(result).not.toBeNull()
    expect(result!.primary).toBe('romantic')
    expect(result!.secondary).toBe('classical')
    expect(result!.confidence).toBe('medium')
    expect(result!.schools[0].score).toBe(100)
    expect(result!.schools).toHaveLength(7)
  })

  it('does not classify players without enough analyzed games', () => {
    expect(classifyChessSchool(profile({ analyzedGames: 1 }))).toBeNull()
  })
})
