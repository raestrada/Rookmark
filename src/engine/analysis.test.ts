import { describe, expect, it } from 'vitest'
import {
  analyzeFullGame,
  computeLichessAccuracy,
  detectGamePhases,
  enrichGameAnalysis,
  evaluationBarPercent,
  formatEvaluation,
  getDisplayMoveCategory,
  lineToCentipawns,
  MOVE_NOTATION,
  STYLE_METRICS_VERSION,
  summarizeEvaluatedGame,
  uciToSan,
  uciVariationToSan,
  type FullGameAnalysis
} from './analysis'
import { detectOpening, getBookPlyCount } from './openings'
import { detectPlayerSide } from './playerProfile'
import type { EngineEvaluation } from '../types'
import type { StockfishEngine } from './stockfish'
import { buildReplay } from '../lib/pgn'
import { START_FEN } from '../lib/utils'

describe('engine analysis helpers', () => {
  it('normalizes centipawn and mate lines', () => {
    expect(lineToCentipawns({ multipv: 1, depth: 12, scoreType: 'cp', score: 42, pv: [] })).toBe(42)
    expect(lineToCentipawns({ multipv: 1, depth: 12, scoreType: 'mate', score: 2, pv: [] })).toBe(9980)
    expect(lineToCentipawns({ multipv: 1, depth: 12, scoreType: 'mate', score: -3, pv: [] })).toBe(-9970)
    expect(lineToCentipawns({ multipv: 1, depth: 12, scoreType: 'mate', score: -1, pv: [] })).toBeLessThan(
      lineToCentipawns({ multipv: 1, depth: 12, scoreType: 'mate', score: -3, pv: [] })
    )
  })

  it('formats evaluations for display', () => {
    expect(formatEvaluation(125)).toBe('+1.25')
    expect(formatEvaluation(-40)).toBe('−0.40')
    expect(formatEvaluation(9980)).toBe('+M2')
    expect(formatEvaluation(-9970)).toBe('−M3')
  })

  it('maps evaluations to a White-perspective bar with the Lichess curve', () => {
    expect(evaluationBarPercent(0)).toBe(50)
    expect(evaluationBarPercent(100)).toBeCloseTo(59.1, 0)
    expect(evaluationBarPercent(-100)).toBeCloseTo(40.9, 0)
    expect(evaluationBarPercent(300)).toBeCloseTo(75.1, 0)
    expect(evaluationBarPercent(500)).toBeCloseTo(86.3, 0)
    expect(evaluationBarPercent(9_980)).toBe(100)
    expect(evaluationBarPercent(-9_990)).toBe(0)
  })

  it('converts an engine move to SAN', () => {
    expect(uciToSan(START_FEN, 'e2e4')).toBe('e4')
    expect(uciToSan(START_FEN, 'g1f3')).toBe('Nf3')
    expect(uciToSan(START_FEN, 'e2e5')).toBeNull()
  })

  it('converts a complete principal variation to SAN', () => {
    expect(uciVariationToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6'])).toEqual([
      'e4',
      'e5',
      'Nf3',
      'Nc6'
    ])
  })

  it('uses standard annotation glyphs for every classification', () => {
    expect(MOVE_NOTATION.best).toBe('!')
    expect(MOVE_NOTATION.inaccuracy).toBe('?!')
    expect(MOVE_NOTATION.mistake).toBe('?')
    expect(MOVE_NOTATION.blunder).toBe('??')
  })

  it('reports each move as soon as it is classified', async () => {
    const replay = buildReplay('1. e4 e5 2. Nf3')
    const evaluations: EngineEvaluation[] = [
      { depth: 8, lines: [{ multipv: 1, depth: 8, scoreType: 'cp', score: 18, pv: [] }], bestMove: 'e2e4' },
      { depth: 8, lines: [{ multipv: 1, depth: 8, scoreType: 'cp', score: -12, pv: [] }], bestMove: 'e7e5' },
      { depth: 8, lines: [{ multipv: 1, depth: 8, scoreType: 'cp', score: 16, pv: [] }], bestMove: 'g1f3' },
      { depth: 8, lines: [{ multipv: 1, depth: 8, scoreType: 'cp', score: -20, pv: [] }], bestMove: 'b8c6' }
    ]
    let cursor = 0
    const fakeEngine = {
      evaluate: async () => evaluations[cursor++]
    } as unknown as StockfishEngine
    const reported: string[] = []

    const result = await analyzeFullGame(
      fakeEngine,
      replay,
      8,
      () => undefined,
      () => false,
      (move) => reported.push(move.san)
    )

    expect(reported).toEqual(['e4', 'e5', 'Nf3'])
    expect(result.moves).toHaveLength(replay.moves.length)
    expect(result.opening?.eco).toBe('C40')
    expect(result.reachedPhase).toBe('opening')
    expect(result.phaseStats?.white.opening.moves).toBe(2)
    expect(result.style?.white.aggressiveness).toBeGreaterThanOrEqual(0)
  })

  it('detects openings and defenses from SAN moves', () => {
    expect(detectOpening(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'])?.eco).toBe('C50')
    expect(detectOpening(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'])?.name).toContain('Najdorf')
    expect(detectOpening(['d4', 'd5', 'Bf4'])?.name).toBe('London System')
    expect(detectOpening(['e4', 'e6', 'd4', 'd5', 'e5'])?.eco).toBe('C02')
  })

  it('detects opening, middlegame, and endgame phases monotonically', () => {
    const replay = buildReplay('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7')
    const info = detectGamePhases(replay.positions)
    expect(info.reachedPhase).toBe('opening')
    expect(info.phases).toHaveLength(replay.moves.length)
  })

  it('matches player side across reversed First/Last name formats', () => {
    const player = { name: 'ESTRADA CORTES, Victoria Sofia', normalizedName: 'estrada cortes victoria sofia' }
    const asWhite = {
      id: 'g1',
      tournamentId: null,
      white: 'Victoria Sofia Estrada Cortes',
      black: 'Opponent Name',
      event: null,
      site: null,
      date: null,
      result: '1-0',
      round: null,
      pgn: '',
      source: 'pgn',
      lichessId: null,
      lichessUrl: null,
      importedAt: ''
    }
    const asBlack = { ...asWhite, white: 'Opponent Name', black: 'Estrada Cortes, Victoria Sofia' }
    expect(detectPlayerSide(player, asWhite)).toBe('w')
    expect(detectPlayerSide(player, asBlack)).toBe('b')
  })

  it('upgrades legacy style metrics without ratio-crushing prophylaxis or inflating decided positions', () => {
    const replay = buildReplay('1. e4 e5 2. Nf3 Nc6')
    const legacy: FullGameAnalysis = {
      moves: [
        {
          ply: 1,
          moveNumber: 1,
          color: 'w',
          san: 'e4',
          uci: 'e2e4',
          fenBefore: replay.positions[0],
          fenAfter: replay.positions[1],
          scoreBeforeWhite: -120,
          scoreAfterWhite: -120,
          bestMoveUci: 'e2e4',
          bestMoveSan: 'e4',
          centipawnLoss: 0,
          winPercentDrop: 0,
          classification: 'best',
          phase: 'middlegame',
          secondBestGap: 80
        },
        {
          ply: 2,
          moveNumber: 1,
          color: 'b',
          san: 'e5',
          uci: 'e7e5',
          fenBefore: replay.positions[1],
          fenAfter: replay.positions[2],
          scoreBeforeWhite: 800,
          scoreAfterWhite: 800,
          bestMoveUci: 'e7e5',
          bestMoveSan: 'e5',
          centipawnLoss: 0,
          winPercentDrop: 0,
          classification: 'best',
          phase: 'endgame',
          secondBestGap: 300
        },
        {
          ply: 3,
          moveNumber: 2,
          color: 'w',
          san: 'Nf3',
          uci: 'g1f3',
          fenBefore: replay.positions[2],
          fenAfter: replay.positions[3],
          scoreBeforeWhite: 20,
          scoreAfterWhite: -260,
          bestMoveUci: 'f3e5',
          bestMoveSan: 'Nxe5',
          centipawnLoss: 280,
          winPercentDrop: 25,
          classification: 'blunder',
          phase: 'middlegame',
          secondBestGap: 200
        }
      ],
      whiteAccuracy: 70,
      blackAccuracy: 95,
      whiteAcpl: 140,
      blackAcpl: 0,
      whiteBlunders: 1,
      blackBlunders: 0,
      whiteMistakes: 0,
      blackMistakes: 0,
      whiteInaccuracies: 0,
      blackInaccuracies: 0,
      keyMoment: null,
      depth: 12,
      opening: null,
      reachedPhase: 'endgame',
      style: {
        white: {
          tacticalScore: 99,
          positionalScore: 70,
          aggressiveness: 10,
          prophylaxisScore: 5,
          endgameScore: 95,
          brilliantMoves: 0,
          prophylacticMoves: 0,
          tacticalOpportunities: 0,
          sacrifices: 0
        },
        black: {
          tacticalScore: 99,
          positionalScore: 95,
          aggressiveness: 10,
          prophylaxisScore: 5,
          endgameScore: 99,
          brilliantMoves: 0,
          prophylacticMoves: 0,
          tacticalOpportunities: 0,
          sacrifices: 0
        }
      }
    }

    const upgraded = enrichGameAnalysis(replay, legacy)
    expect(upgraded.styleVersion).toBe(STYLE_METRICS_VERSION)
    // White defended accurately on move 1 (-120 cp) -> prophylaxis should not be crushed to 5
    expect(upgraded.style?.white.prophylaxisScore).toBeGreaterThanOrEqual(80)
    // White blundered on a disputed tactical move (gap=200, drop=25) -> tacticalScore must reflect the miss
    expect(upgraded.style?.white.tacticalScore).toBeLessThan(50)
    // Black's only tactical/endgame move was in an already decided (+800) position -> excluded from tactical & endgame
    expect(upgraded.style?.black.tacticalScore).toBeNull()
    expect(upgraded.style?.black.endgameScore).toBeNull()
  })

  it('detects opening book ply counts and Chessis-style display categories', () => {
    expect(getBookPlyCount(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'a5'])).toBe(7)
    const baseMove = {
      ply: 3,
      moveNumber: 2,
      color: 'w' as const,
      san: 'Nf3',
      uci: 'g1f3',
      fenBefore: '',
      fenAfter: '',
      scoreBeforeWhite: 20,
      scoreAfterWhite: 20,
      bestMoveUci: 'g1f3',
      bestMoveSan: 'Nf3',
      centipawnLoss: 0,
      winPercentDrop: 0,
      classification: 'best' as const,
      secondBestGap: 30
    }
    expect(getDisplayMoveCategory(baseMove, 6)).toBe('book')
    expect(getDisplayMoveCategory({ ...baseMove, ply: 12, secondBestGap: 180 }, 6)).toBe('great')
    expect(getDisplayMoveCategory({ ...baseMove, ply: 12, tags: ['brilliant'] }, 6)).toBe('brilliant')
    expect(getDisplayMoveCategory({ ...baseMove, ply: 3, classification: 'blunder' }, 6)).toBe('blunder')
  })

  it('awards 0 cpLoss / 0 winDrop on #1 best moves and clamps ACPL at ±1000', () => {
    const replay = buildReplay('1. e4 e5 2. Nf3')
    const evaluations = [
      // White plays e2e4 (#1 best move), even if eval fluctuates 80 -> 25 cp loss must be 0
      { score: 80, bestMove: 'e2e4', secondBestGap: 40 },
      // Black plays e7e5 (not #1), position jumps from +25 to +1400 -> clamped to +1000 before delta
      { score: 25, bestMove: 'c7c5', secondBestGap: 20 },
      { score: 1400, bestMove: 'g1f3', secondBestGap: 10 },
      { score: 1400, bestMove: null, secondBestGap: null }
    ]
    const result = summarizeEvaluatedGame(replay, evaluations, 12)
    expect(result.engineName).toBe('Stockfish 19 NNUE')
    expect(result.moves[0].classification).toBe('best')
    expect(result.moves[0].centipawnLoss).toBe(0)
    expect(result.moves[0].winPercentDrop).toBe(0)
    // Black's 1...e5 loss should clamp 1400 -> 1000 so delta = 1000 - 25 = 975 (not 1375)
    expect(result.moves[1].centipawnLoss).toBe(975)
    expect(result.whiteAccuracy).toBe(100)
    expect(computeLichessAccuracy(result.moves, 'w')).toBe(100)
  })
})
