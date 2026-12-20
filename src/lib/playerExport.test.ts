import { describe, expect, it } from 'vitest'
import type { FollowedPlayer, Game, PlayerClub } from '../types'
import type { PlayerCoachingProfile } from '../engine/playerProfile'
import type { TournamentHistoryPoint } from '../engine/tournamentProfile'
import type { CombinedEloEstimate, PlayerFideProfile } from './fide'
import { buildPgnBundle, buildPlayerProfileHtml } from './playerExport'

const player: FollowedPlayer = {
  id: 'fide-3490440',
  fideId: '3490440',
  name: 'Estrada Cortes, <Victoria>',
  normalizedName: 'estrada cortes victoria',
  federation: 'CHI',
  title: 'WFM',
  sex: 'F',
  birthYear: 2017,
  club: 'Club De Ajedrez Chile',
  note: null,
  followedAt: '2026-01-01T00:00:00.000Z',
  tournamentsCount: 31,
  averageScore: null,
  averageScorePercent: 35.4,
  latestTournament: 'Sudamericano'
}

const fide: PlayerFideProfile = {
  fideId: '3490440',
  name: 'Estrada Cortes, Victoria Sofia',
  federation: 'CHI',
  title: 'WFM',
  birthYear: 2017,
  standard: null,
  rapid: null,
  blitz: 1428,
  updatedAt: '2026-12-01T00:00:00.000Z'
}

const clubs: PlayerClub[] = [
  {
    playerId: player.id,
    club: 'Club De Ajedrez Chile',
    normalizedClub: 'club de ajedrez chile',
    firstSeen: '2026-01-01',
    lastSeen: '2026-11-15',
    lastTournamentId: 't1',
    lastTournamentDate: '2026-11-15',
    observations: 5
  }
]

const tournaments: TournamentHistoryPoint[] = [
  {
    id: 't1',
    name: 'Sudamericano U10F',
    dateText: '2026-11-15',
    rank: 2,
    playersCount: 40,
    points: 6.5,
    totalRounds: 9,
    performance: 1500,
    scorePercent: 72.2,
    isFinal: true,
    currentRound: 9,
    federation: 'CHI'
  }
]

const sides = {
  games: 18,
  wins: 5,
  draws: 2,
  losses: 11,
  scorePercent: 33.3,
  avgAccuracy: 80.9,
  avgAcpl: 50
}

const profile: PlayerCoachingProfile = {
  totalGames: 18,
  analyzedGames: 18,
  pendingGames: 0,
  excludedAnomalousGames: 0,
  estimatedElo: 1505,
  avgOpponentElo: null,
  opponentEloCount: 0,
  overall: sides,
  asWhite: sides,
  asBlack: sides,
  totalBlunders: 10,
  totalMistakes: 12,
  totalInaccuracies: 20,
  totalBrilliant: 3,
  totalProphylactic: 42,
  totalSacrifices: 1,
  phases: {
    opening: { gamesWithPhase: 18, moves: 200, avgAccuracy: 85, avgAcpl: 30, blunders: 1, mistakes: 2 },
    middlegame: { gamesWithPhase: 18, moves: 400, avgAccuracy: 80, avgAcpl: 50, blunders: 5, mistakes: 6 },
    endgame: { gamesWithPhase: 10, moves: 150, avgAccuracy: 78, avgAcpl: 60, blunders: 4, mistakes: 4 }
  },
  reachedDistribution: { opening: 0, middlegame: 8, endgame: 10 },
  style: { tactical: 60, positional: 55, aggressiveness: 65, prophylaxis: 50, endgame: 58 },
  archetype: {
    id: 'attacker',
    nameEs: 'Atacante dinámico',
    nameEn: 'Dynamic attacker',
    reference: 'Mikhail Tal',
    summaryEs: '',
    summaryEn: '',
    howToPlayAgainstEs: '',
    howToPlayAgainstEn: '',
    dynamicAxis: 60,
    initiativeAxis: 70,
    confidence: 'medium'
  },
  repertoireWhite: [
    { eco: 'C50', name: 'Italian Game', family: 'open', games: 4, wins: 2, draws: 1, losses: 1, scorePercent: 62.5, avgAccuracy: 84 }
  ],
  repertoireBlack: [],
  process: {
    trimmedAcpl85: 15.4,
    blunderTaxCp: 34.8,
    medianCpl: 2,
    cleanMoveRate: 84.3,
    robustAccuracy85: 89.2,
    ceilingSfElo: 1730,
    growthGapElo: 225,
    advantagedGames: 11,
    advantageRate: 61,
    convertedWins: 7,
    conversionRate: 64,
    letSlipGames: 3,
    blunderAnatomy: {
      total: 10,
      byPhase: { opening: 1, middlegame: 8, endgame: 1 },
      byContext: { winning: 4, equal: 4, losing: 2 }
    },
    coachDiagnosisEs: null,
    coachDiagnosisEn: null
  },
  humanLens: null,
  games: [
    {
      game: {
        id: 'g1',
        tournamentId: 't1',
        white: 'Estrada Cortes, Victoria Sofia',
        black: 'Rey, Paula',
        event: 'Sudamericano U10F',
        site: null,
        date: '2026-11-15',
        result: '1-0',
        round: '6',
        pgn: '[Event "Sudamericano U10F"]\n\n1. e4 e5 1-0',
        source: 'chess-results',
        lichessId: null,
        lichessUrl: null,
        importedAt: '2026-11-16T00:00:00.000Z'
      },
      side: 'w',
      outcome: 'win',
      analyzed: true,
      depth: 12,
      accuracy: 76,
      acpl: 40,
      blunders: 1,
      mistakes: 2,
      inaccuracies: 3,
      brilliantMoves: 1,
      prophylacticMoves: 2,
      openingEco: 'C50',
      openingName: 'Italian Game',
      reachedPhase: 'endgame',
      plies: 80,
      anomaly: null
    }
  ]
}

const combinedElo: CombinedEloEstimate = { elo: 1505, source: 'blended' }

describe('playerExport', () => {
  it('builds a standalone HTML profile with FIDE data and escaped text', () => {
    const html = buildPlayerProfileHtml({
      player,
      fide,
      clubs,
      tournaments,
      profile,
      combinedElo,
      locale: 'es',
      isEs: true,
      generatedAt: new Date('2026-12-07T12:00:00.000Z')
    })

    expect(html).toContain('<!doctype html>')
    expect(html).toContain('Estrada Cortes, &lt;Victoria&gt;')
    expect(html).not.toContain('<Victoria>')
    expect(html).toContain('1428')
    expect(html).toContain('Sudamericano U10F')
    expect(html).toContain('Club De Ajedrez Chile')
    expect(html).toContain('Atacante dinámico')
    expect(html).toContain('Italian Game')
    expect(html).toContain('Rey, Paula')
  })

  it('builds a multi-game PGN bundle without empty games', () => {
    const makeGame = (id: string, pgn: string): Game => ({
      id,
      tournamentId: null,
      white: 'White',
      black: 'Black',
      event: null,
      site: null,
      date: null,
      result: '1-0',
      round: null,
      pgn,
      source: 'test',
      lichessId: null,
      lichessUrl: null,
      importedAt: '2026-01-01T00:00:00.000Z'
    })

    const bundle = buildPgnBundle([
      makeGame('a', '1. e4 e5 1-0'),
      makeGame('b', '   '),
      makeGame('c', '1. d4 d5 0-1\n')
    ])

    expect(bundle).toBe('1. e4 e5 1-0\n\n1. d4 d5 0-1')
  })
})
