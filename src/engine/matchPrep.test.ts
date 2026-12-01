import { describe, expect, it } from 'vitest'
import { buildMatchPrepReport } from './matchPrep'
import { STYLE_METRICS_VERSION, type FullGameAnalysis } from './analysis'
import { buildReplay } from '../lib/pgn'
import type { FollowedPlayer, Game } from '../types'

function makePlayer(id: string, name: string): FollowedPlayer {
  return {
    id,
    fideId: null,
    name,
    normalizedName: name.toLowerCase(),
    federation: 'CHI',
    title: null,
    sex: null,
    birthYear: 2015,
    club: null,
    note: null,
    followedAt: '2026-01-01',
    tournamentsCount: 5,
    averageScore: 4,
    averageScorePercent: 60,
    latestTournament: null
  }
}

describe('buildMatchPrepReport', () => {
  it('detects asymmetric style edges, repertoire targets, and early opponent vulnerabilities', () => {
    const me = makePlayer('p1', 'Victoria Estrada')
    const opp = makePlayer('p2', 'Amelia Ng')

    const oppPgn = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+ 8. Nbxd2 d5'
    const replay = buildReplay(oppPgn)

    const oppGame: Game = {
      id: 'g-opp-1',
      tournamentId: null,
      white: 'Some Opponent',
      black: 'Amelia Ng',
      event: 'Panamericano Sub-10',
      site: null,
      date: '2026-07-01',
      result: '1-0',
      round: '3',
      pgn: oppPgn,
      source: 'lichess',
      lichessId: null,
      lichessUrl: null,
      importedAt: '2026-07-02'
    }

    const oppAnalysis: FullGameAnalysis = {
      moves: replay.moves.map((m, idx) => ({
        ply: idx + 1,
        moveNumber: Math.floor(idx / 2) + 1,
        color: m.color,
        san: m.san,
        uci: m.uci,
        fenBefore: replay.positions[idx],
        fenAfter: m.after,
        scoreBeforeWhite: idx === 11 ? 30 : 20,
        scoreAfterWhite: idx === 11 ? 260 : 20,
        bestMoveUci: idx === 11 ? 'c5b6' : m.uci,
        bestMoveSan: idx === 11 ? 'Bb6' : m.san,
        centipawnLoss: idx === 11 ? 230 : 5,
        winPercentDrop: idx === 11 ? 18 : 0.2,
        classification: idx === 11 ? 'blunder' : 'best',
        phase: idx < 12 ? 'opening' : 'middlegame',
        secondBestGap: idx === 11 ? 210 : 30
      })),
      whiteAccuracy: 92,
      blackAccuracy: 64,
      whiteAcpl: 15,
      blackAcpl: 110,
      whiteBlunders: 0,
      blackBlunders: 1,
      whiteMistakes: 0,
      blackMistakes: 0,
      whiteInaccuracies: 0,
      blackInaccuracies: 0,
      keyMoment: null,
      depth: 14,
      styleVersion: STYLE_METRICS_VERSION,
      opening: { eco: 'C54', name: 'Italian Game: Giuoco Piano', family: 'open', matchedPlies: 8 },
      reachedPhase: 'middlegame',
      phaseStats: {
        white: {
          opening: { moves: 6, accuracy: 92, acpl: 15, blunders: 0, mistakes: 0 },
          middlegame: { moves: 2, accuracy: 92, acpl: 15, blunders: 0, mistakes: 0 },
          endgame: { moves: 0, accuracy: null, acpl: null, blunders: 0, mistakes: 0 }
        },
        black: {
          opening: { moves: 6, accuracy: 64, acpl: 110, blunders: 1, mistakes: 0 },
          middlegame: { moves: 2, accuracy: 80, acpl: 30, blunders: 0, mistakes: 0 },
          endgame: { moves: 0, accuracy: null, acpl: null, blunders: 0, mistakes: 0 }
        }
      },
      style: {
        white: {
          tacticalScore: 80,
          positionalScore: 80,
          aggressiveness: 40,
          prophylaxisScore: 78,
          endgameScore: 82,
          brilliantMoves: 0,
          prophylacticMoves: 2,
          tacticalOpportunities: 2,
          sacrifices: 0
        },
        black: {
          tacticalScore: 65,
          positionalScore: 68,
          aggressiveness: 55,
          prophylaxisScore: 64,
          endgameScore: 56,
          brilliantMoves: 0,
          prophylacticMoves: 1,
          tacticalOpportunities: 2,
          sacrifices: 0
        }
      }
    }

    const myGame: Game = { ...oppGame, id: 'g-me-1', white: 'Victoria Estrada', black: 'Another Player', result: '1-0' }
    const myAnalysis: FullGameAnalysis = {
      ...oppAnalysis,
      style: {
        ...oppAnalysis.style!,
        white: {
          tacticalScore: 75,
          positionalScore: 72,
          aggressiveness: 42,
          prophylaxisScore: 74,
          endgameScore: 81,
          brilliantMoves: 0,
          prophylacticMoves: 3,
          tacticalOpportunities: 2,
          sacrifices: 0
        }
      }
    }

    const report = buildMatchPrepReport({
      player: me,
      opponent: opp,
      ourColor: 'w',
      playerGames: [myGame],
      opponentGames: [oppGame],
      playerAnalyses: new Map([['g-me-1', { depth: 14, analyzedAt: '2026-07-02', analysis: myAnalysis }]]),
      opponentAnalyses: new Map([['g-opp-1', { depth: 14, analyzedAt: '2026-07-02', analysis: oppAnalysis }]])
    })

    expect(report.oppColor).toBe('b')
    expect(report.edges.some((e) => e.id === 'endgame-edge')).toBe(true)
    expect(report.edges.some((e) => e.id === 'tactics-edge')).toBe(true)
    expect(report.repertoireTargets[0]?.eco).toBe('C54')
    expect(report.repertoireTargets[0]?.verdict).toBe('target')
    expect(report.vulnerabilities).toHaveLength(1)
    expect(report.vulnerabilities[0].playedSan).toBe('Bb4+')
    expect(report.vulnerabilities[0].bestMoveSan).toBe('Bb6')
    expect(report.vulnerabilities[0].centipawnLoss).toBe(230)
  })
})
