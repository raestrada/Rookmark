import { describe, expect, it } from 'vitest'
import { START_FEN } from './utils'
import { materialFromFen } from './material'

describe('materialFromFen', () => {
  it('starts balanced with no captured pieces', () => {
    const state = materialFromFen(START_FEN)
    expect(state.whiteMaterial).toBe(39)
    expect(state.blackMaterial).toBe(39)
    expect(state.advantageWhite).toBe(0)
    expect(state.capturedByWhite).toEqual([])
    expect(state.capturedByBlack).toEqual([])
  })

  it('detects captured pieces and the point advantage for either side', () => {
    // Black is missing queen (9) and a pawn (1); White is missing a knight (3).
    const fen = 'rnb1kbnr/pppp1ppp/8/8/8/8/PPPPPPPP/RNBQKB1R w KQkq - 0 1'
    const state = materialFromFen(fen)
    expect(state.advantageWhite).toBe(7)
    expect(state.capturedByWhite).toEqual(['q', 'p'])
    expect(state.capturedByBlack).toEqual(['n'])

    const whiteBehind = materialFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1')
    expect(whiteBehind.advantageWhite).toBe(-1)
    expect(whiteBehind.capturedByBlack).toEqual(['p'])
    expect(whiteBehind.capturedByWhite).toEqual([])
  })

  it('returns a safe empty state for invalid FENs', () => {
    const state = materialFromFen('not-a-fen')
    expect(state.advantageWhite).toBe(0)
    expect(state.capturedByWhite).toEqual([])
    expect(state.capturedByBlack).toEqual([])
  })
})
