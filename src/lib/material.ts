import { Chess } from 'chess.js'

export type MaterialPiece = 'p' | 'n' | 'b' | 'r' | 'q'

export interface MaterialState {
  whiteMaterial: number
  blackMaterial: number
  /** Positive means White is ahead in material points. */
  advantageWhite: number
  /** Black pieces captured by White. */
  capturedByWhite: MaterialPiece[]
  /** White pieces captured by Black. */
  capturedByBlack: MaterialPiece[]
}

const PIECE_VALUES: Record<MaterialPiece, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9
}

const INITIAL_COUNTS: Record<MaterialPiece, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1
}

const PIECE_ORDER: MaterialPiece[] = ['q', 'r', 'b', 'n', 'p']

function emptyMaterialState(): MaterialState {
  return {
    whiteMaterial: 0,
    blackMaterial: 0,
    advantageWhite: 0,
    capturedByWhite: [],
    capturedByBlack: []
  }
}

/**
 * Computes current material totals, the point advantage, and the list of
 * missing pieces per side from a FEN position (kings excluded).
 */
export function materialFromFen(fen: string): MaterialState {
  if (!fen) return emptyMaterialState()
  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return emptyMaterialState()
  }

  const counts: Record<'w' | 'b', Record<MaterialPiece, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 }
  }
  let whiteMaterial = 0
  let blackMaterial = 0

  for (const row of chess.board()) {
    for (const square of row) {
      if (!square || square.type === 'k') continue
      const piece = square.type as MaterialPiece
      const value = PIECE_VALUES[piece] ?? 0
      counts[square.color][piece] += 1
      if (square.color === 'w') whiteMaterial += value
      else blackMaterial += value
    }
  }

  const missing = (color: 'w' | 'b'): MaterialPiece[] => {
    const list: MaterialPiece[] = []
    for (const piece of PIECE_ORDER) {
      const lost = Math.max(0, INITIAL_COUNTS[piece] - counts[color][piece])
      for (let i = 0; i < lost; i += 1) list.push(piece)
    }
    return list
  }

  return {
    whiteMaterial,
    blackMaterial,
    advantageWhite: whiteMaterial - blackMaterial,
    capturedByWhite: missing('b'),
    capturedByBlack: missing('w')
  }
}

export function materialLabel(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}
