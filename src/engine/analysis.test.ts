import { describe, expect, it } from 'vitest'
import {
  analyzeFullGame,
  detectGamePhases,
  evaluationBarPercent,
  formatEvaluation,
  lineToCentipawns,
  MOVE_NOTATION,
  uciToSan,
  uciVariationToSan
} from './analysis'
import { detectOpening } from './openings'
import { detectPlayerSide } from './playerProfile'
import type { EngineEvaluation } from '../types'
import type { StockfishEngine } from './stockfish'
import { buildReplay } from '../lib/pgn'
import { START_FEN } from '../lib/utils'

describe('engine analysis helpers', () => {
  it('normalizes centipawn and mate lines', () => {
    expect(lineToCentipawns({ multipv: 1, depth: 12, scoreType: 'cp', score: 42, pv: [] })).toBe(42)
    expect(lineToCentipawns({ multipv: 1, depth: 12, scoreType: 'mate', score: 2, pv: [] })).toBe(9980)
    expect(lineToCentipawns({ multipv: 1, depth: 12, scoreType: 'mate', score: -3, pv: [] })).toBe(-10030)
  })

  it('formats evaluations for display', () => {
    expect(formatEvaluation(125)).toBe('+1.25')
    expect(formatEvaluation(-40)).toBe('−0.40')
    expect(formatEvaluation(9980)).toBe('+M1')
  })

  it('maps evaluations to a White-perspective bar', () => {
    expect(evaluationBarPercent(0)).toBe(50)
    expect(evaluationBarPercent(100)).toBeGreaterThan(50)
    expect(evaluationBarPercent(-100)).toBeLessThan(50)
    expect(evaluationBarPercent(500)).toBeGreaterThan(evaluationBarPercent(300))
    expect(evaluationBarPercent(9_980)).toBe(99)
    expect(evaluationBarPercent(-10_010)).toBe(1)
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
})
