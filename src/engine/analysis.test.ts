import { describe, expect, it } from 'vitest'
import { formatEvaluation, lineToCentipawns, uciToSan, uciVariationToSan } from './analysis'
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
})
