import { describe, expect, it } from 'vitest'
import {
  analyzeFullGame,
  evaluationBarPercent,
  formatEvaluation,
  lineToCentipawns,
  MOVE_NOTATION,
  uciToSan,
  uciVariationToSan
} from './analysis'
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
  })
})
