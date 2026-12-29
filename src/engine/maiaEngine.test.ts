import { describe, expect, it } from 'vitest'
import {
  MAIA_MOVE_SPACE_SIZE,
  decodeMaiaBatchOutputs,
  decodeMaiaOutputs,
  encodeFenToMaiaTokens,
  maiaIndexToUci,
  mirrorFen,
  mirrorMoveUci,
  uciToMaiaIndex
} from './maiaEngine'

describe('maiaEngine', () => {
  it('maps UCI moves and underpromotions to exact CSSLab Maia vocabulary indices (0..4351)', () => {
    expect(uciToMaiaIndex('a1a1')).toBe(0)
    expect(uciToMaiaIndex('e2e4')).toBe(12 * 64 + 28)
    expect(uciToMaiaIndex('h8h8')).toBe(4095)
    expect(uciToMaiaIndex('g7g8q')).toBe(4312)
    expect(uciToMaiaIndex('h7a8q')).toBe(4320)
    expect(uciToMaiaIndex('h7h8n')).toBe(4351)

    for (const uci of ['a1a1', 'e2e4', 'g1f3', 'g7g8q', 'g7g8n', 'h7a8r', 'h7h8b']) {
      const idx = uciToMaiaIndex(uci)!
      expect(maiaIndexToUci(idx)).toBe(uci)
    }
    expect(maiaIndexToUci(MAIA_MOVE_SPACE_SIZE)).toBeNull()
  })

  it('mirrors FEN and UCI moves symmetrically across rank axis', () => {
    const startAfterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'
    const mirrored = mirrorFen(startAfterE4)
    expect(mirrored).toBe('rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR w KQkq e6 0 1')
    expect(mirrorFen(mirrored)).toBe(startAfterE4)
    expect(mirrorMoveUci('e7e5')).toBe('e2e4')
    expect(mirrorMoveUci('a2a1q')).toBe('a7a8q')
  })

  it('encodes 64x12 board tokens and 20 legal moves for startpos and Black turns', () => {
    const startpos = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
    const encW = encodeFenToMaiaTokens(startpos)
    expect(encW.isMirrored).toBe(false)
    expect(encW.tokens).toHaveLength(64 * 12)
    expect(encW.legalIndices).toHaveLength(20)
    // a1 White rook (channel 3 at square 0)
    expect(encW.tokens[0 * 12 + 3]).toBe(1.0)
    // e1 White king (channel 5 at square 4)
    expect(encW.tokens[4 * 12 + 5]).toBe(1.0)

    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const encB = encodeFenToMaiaTokens(afterE4)
    expect(encB.isMirrored).toBe(true)
    expect(encB.legalIndices).toHaveLength(20)
    expect(encB.legalIndices.some((m) => m.uci === 'e7e5' && m.san === 'e5')).toBe(true)
  })

  it('masks illegal moves, normalizes policy softmax, and converts WDL to White POV', () => {
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const { isMirrored, legalIndices } = encodeFenToMaiaTokens(afterE4)
    const logitsMove = new Float32Array(MAIA_MOVE_SPACE_SIZE).fill(-5)
    // Boost illegal move a1a1 super high to verify masking ignores it!
    logitsMove[0] = 500
    // Boost c7c5 (canonical c2c4 for Black mirrored)
    const c5CanonIdx = uciToMaiaIndex(mirrorMoveUci('c7c5'))!
    logitsMove[c5CanonIdx] = 4.0

    // Side to move (Black) logitsValue: [loss=0, draw=0, win=3]
    const logitsValue = new Float32Array([0, 0, 3])
    const decoded = decodeMaiaOutputs(logitsMove, logitsValue, legalIndices, isMirrored)

    expect(decoded.moves[0].uci).toBe('c7c5')
    expect(decoded.moves[0].san).toBe('c5')
    const sumProb = decoded.moves.reduce((s, m) => s + m.prob, 0)
    expect(sumProb).toBeCloseTo(1.0, 5)
    // Black win probability should be highest since isMirrored=true and pWin was highest
    expect(decoded.wdlWhite.blackWin).toBeGreaterThan(0.85)
    expect(decoded.wdlWhite.whiteWin + decoded.wdlWhite.draw + decoded.wdlWhite.blackWin).toBeCloseTo(1.0, 5)
  })

  it('decodes batched Maia outputs across mixed White and Black positions', () => {
    const startpos = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const encW = encodeFenToMaiaTokens(startpos)
    const encB = encodeFenToMaiaTokens(afterE4)

    const logitsMoveBatch = new Float32Array(2 * MAIA_MOVE_SPACE_SIZE).fill(-6)
    logitsMoveBatch[uciToMaiaIndex('e2e4')!] = 5.0
    logitsMoveBatch[MAIA_MOVE_SPACE_SIZE + uciToMaiaIndex(mirrorMoveUci('c7c5'))!] = 4.5

    const logitsValueBatch = new Float32Array([
      -1,
      0,
      3, // White winning
      -1,
      0,
      3 // Black (STM, mirrored) winning
    ])

    const decoded = decodeMaiaBatchOutputs(logitsMoveBatch, logitsValueBatch, [
      { isMirrored: encW.isMirrored, legalIndices: encW.legalIndices },
      { isMirrored: encB.isMirrored, legalIndices: encB.legalIndices }
    ])

    expect(decoded).toHaveLength(2)
    expect(decoded[0].moves[0].uci).toBe('e2e4')
    expect(decoded[0].wdlWhite.whiteWin).toBeGreaterThan(0.85)
    expect(decoded[1].moves[0].uci).toBe('c7c5')
    expect(decoded[1].wdlWhite.blackWin).toBeGreaterThan(0.85)
  })
})
