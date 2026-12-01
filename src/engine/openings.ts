export type OpeningFamily = 'open' | 'semi-open' | 'closed' | 'semi-closed' | 'flank'

export interface DetectedOpening {
  eco: string
  name: string
  family: OpeningFamily
  matchedPlies: number
}

interface OpeningEntry {
  eco: string
  name: string
  family: OpeningFamily
  /** Space-separated SAN moves (without move numbers) */
  moves: string
}

/**
 * Curated local ECO opening & defense repertoire (A00–E99).
 * Matched by longest exact SAN prefix so every game gets an accurate
 * opening/defense classification completely offline.
 */
const OPENING_BOOK: OpeningEntry[] = [
  // Open Games (1. e4 e5) — C20–C99
  { eco: 'C20', name: "King's Pawn Game", family: 'open', moves: 'e4 e5' },
  { eco: 'C21', name: 'Center Game', family: 'open', moves: 'e4 e5 d4 exd4' },
  { eco: 'C22', name: 'Center Game Accepted', family: 'open', moves: 'e4 e5 d4 exd4 Qxd4' },
  { eco: 'C23', name: "Bishop's Opening", family: 'open', moves: 'e4 e5 Bc4' },
  { eco: 'C25', name: 'Vienna Game', family: 'open', moves: 'e4 e5 Nc3' },
  { eco: 'C26', name: 'Vienna Game: Falkbeer', family: 'open', moves: 'e4 e5 Nc3 Nf6' },
  { eco: 'C27', name: 'Vienna Gambit', family: 'open', moves: 'e4 e5 Nc3 Nf6 f4' },
  { eco: 'C30', name: "King's Gambit", family: 'open', moves: 'e4 e5 f4' },
  { eco: 'C33', name: "King's Gambit Accepted", family: 'open', moves: 'e4 e5 f4 exf4' },
  { eco: 'C40', name: "King's Knight Opening", family: 'open', moves: 'e4 e5 Nf3' },
  { eco: 'C41', name: 'Philidor Defense', family: 'open', moves: 'e4 e5 Nf3 d6' },
  { eco: 'C42', name: "Petrov's Defense", family: 'open', moves: 'e4 e5 Nf3 Nf6' },
  { eco: 'C44', name: 'Scotch Game', family: 'open', moves: 'e4 e5 Nf3 Nc6 d4' },
  { eco: 'C45', name: 'Scotch Game: Classical', family: 'open', moves: 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4' },
  { eco: 'C46', name: 'Three Knights Opening', family: 'open', moves: 'e4 e5 Nf3 Nc6 Nc3' },
  { eco: 'C47', name: 'Four Knights Game', family: 'open', moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6' },
  { eco: 'C48', name: 'Four Knights: Spanish', family: 'open', moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5' },
  { eco: 'C50', name: 'Italian Game', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bc4' },
  { eco: 'C50', name: 'Italian Game: Giuoco Piano', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5' },
  { eco: 'C51', name: 'Evans Gambit', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4' },
  { eco: 'C53', name: 'Giuoco Piano: Classical', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3' },
  { eco: 'C54', name: 'Giuoco Pianissimo', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3' },
  { eco: 'C55', name: 'Italian Game: Two Knights Defense', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6' },
  { eco: 'C57', name: 'Two Knights: Fried Liver / Knight Attack', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5' },
  { eco: 'C60', name: 'Ruy Lopez (Spanish)', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bb5' },
  { eco: 'C65', name: 'Ruy Lopez: Berlin Defense', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bb5 Nf6' },
  { eco: 'C68', name: 'Ruy Lopez: Exchange Variation', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6' },
  { eco: 'C70', name: 'Ruy Lopez: Morphy Defense', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4' },
  { eco: 'C78', name: 'Ruy Lopez: Morphy Defense, Nf6', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6' },
  { eco: 'C84', name: 'Ruy Lopez: Closed', family: 'open', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7' },

  // Semi-Open Games (1. e4 other) — B00–B99, C00–C19
  { eco: 'B00', name: "King's Pawn Opening", family: 'semi-open', moves: 'e4' },
  { eco: 'B01', name: 'Scandinavian Defense', family: 'semi-open', moves: 'e4 d5' },
  { eco: 'B01', name: 'Scandinavian Defense: Main Line', family: 'semi-open', moves: 'e4 d5 exd5 Qxd5' },
  { eco: 'B01', name: 'Scandinavian Defense: Modern', family: 'semi-open', moves: 'e4 d5 exd5 Nf6' },
  { eco: 'B02', name: "Alekhine's Defense", family: 'semi-open', moves: 'e4 Nf6' },
  { eco: 'B06', name: 'Modern Defense', family: 'semi-open', moves: 'e4 g6' },
  { eco: 'B07', name: 'Pirc Defense', family: 'semi-open', moves: 'e4 d6 d4 Nf6' },
  { eco: 'B07', name: 'Pirc Defense', family: 'semi-open', moves: 'e4 d6' },
  { eco: 'B10', name: 'Caro-Kann Defense', family: 'semi-open', moves: 'e4 c6' },
  { eco: 'B12', name: 'Caro-Kann: Advance Variation', family: 'semi-open', moves: 'e4 c6 d4 d5 e5' },
  { eco: 'B13', name: 'Caro-Kann: Exchange Variation', family: 'semi-open', moves: 'e4 c6 d4 d5 exd5 cxd5' },
  { eco: 'B15', name: 'Caro-Kann: Main Line', family: 'semi-open', moves: 'e4 c6 d4 d5 Nc3' },
  { eco: 'B20', name: 'Sicilian Defense', family: 'semi-open', moves: 'e4 c5' },
  { eco: 'B21', name: 'Sicilian: Smith-Morra Gambit', family: 'semi-open', moves: 'e4 c5 d4 cxd4 c3' },
  { eco: 'B22', name: 'Sicilian: Alapin Variation', family: 'semi-open', moves: 'e4 c5 c3' },
  { eco: 'B23', name: 'Sicilian: Closed', family: 'semi-open', moves: 'e4 c5 Nc3' },
  { eco: 'B27', name: 'Sicilian: Hyperaccelerated Dragon', family: 'semi-open', moves: 'e4 c5 Nf3 g6' },
  { eco: 'B30', name: 'Sicilian: Rossolimo / Old Sicilian', family: 'semi-open', moves: 'e4 c5 Nf3 Nc6' },
  { eco: 'B31', name: 'Sicilian: Rossolimo Attack', family: 'semi-open', moves: 'e4 c5 Nf3 Nc6 Bb5' },
  { eco: 'B32', name: 'Sicilian: Open', family: 'semi-open', moves: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4' },
  { eco: 'B40', name: 'Sicilian: French Variation', family: 'semi-open', moves: 'e4 c5 Nf3 e6' },
  { eco: 'B50', name: 'Sicilian Defense: Open', family: 'semi-open', moves: 'e4 c5 Nf3 d6' },
  { eco: 'B51', name: 'Sicilian: Moscow Variation', family: 'semi-open', moves: 'e4 c5 Nf3 d6 Bb5+' },
  { eco: 'B54', name: 'Sicilian: Open', family: 'semi-open', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4' },
  { eco: 'B70', name: 'Sicilian: Dragon Variation', family: 'semi-open', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6' },
  { eco: 'B90', name: 'Sicilian: Najdorf Variation', family: 'semi-open', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6' },
  { eco: 'C00', name: 'French Defense', family: 'semi-open', moves: 'e4 e6' },
  { eco: 'C00', name: 'French Defense: King’s Indian Attack', family: 'semi-open', moves: 'e4 e6 d3' },
  { eco: 'C01', name: 'French Defense: Exchange Variation', family: 'semi-open', moves: 'e4 e6 d4 d5 exd5 exd5' },
  { eco: 'C02', name: 'French Defense: Advance Variation', family: 'semi-open', moves: 'e4 e6 d4 d5 e5' },
  { eco: 'C03', name: 'French Defense: Tarrasch Variation', family: 'semi-open', moves: 'e4 e6 d4 d5 Nd2' },
  { eco: 'C10', name: 'French Defense: Classical / Rubinstein', family: 'semi-open', moves: 'e4 e6 d4 d5 Nc3' },
  { eco: 'C15', name: 'French Defense: Winawer Variation', family: 'semi-open', moves: 'e4 e6 d4 d5 Nc3 Bb4' },

  // Closed Games (1. d4 d5) — D00–D69
  { eco: 'D00', name: "Queen's Pawn Game", family: 'closed', moves: 'd4 d5' },
  { eco: 'D02', name: 'London System', family: 'closed', moves: 'd4 d5 Bf4' },
  { eco: 'D02', name: 'London System', family: 'closed', moves: 'd4 d5 Nf3 Nf6 Bf4' },
  { eco: 'D04', name: 'Colle System', family: 'closed', moves: 'd4 d5 Nf3 Nf6 e3' },
  { eco: 'D06', name: "Queen's Gambit", family: 'closed', moves: 'd4 d5 c4' },
  { eco: 'D10', name: 'Slav Defense', family: 'closed', moves: 'd4 d5 c4 c6' },
  { eco: 'D20', name: "Queen's Gambit Accepted", family: 'closed', moves: 'd4 d5 c4 dxc4' },
  { eco: 'D30', name: "Queen's Gambit Declined", family: 'closed', moves: 'd4 d5 c4 e6' },
  { eco: 'D35', name: "Queen's Gambit Declined: Exchange", family: 'closed', moves: 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5' },
  { eco: 'D43', name: 'Semi-Slav Defense', family: 'closed', moves: 'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6' },

  // Semi-Closed / Indian Defenses (1. d4 other) — A40–A99, D70–D99, E00–E99
  { eco: 'A40', name: "Queen's Pawn Opening", family: 'semi-closed', moves: 'd4' },
  { eco: 'A45', name: 'Trompowsky Attack', family: 'semi-closed', moves: 'd4 Nf6 Bg5' },
  { eco: 'A46', name: 'London System (Indian)', family: 'semi-closed', moves: 'd4 Nf6 Bf4' },
  { eco: 'A46', name: 'London System (Indian)', family: 'semi-closed', moves: 'd4 Nf6 Nf3 e6 Bf4' },
  { eco: 'A48', name: 'London System (vs ...g6)', family: 'semi-closed', moves: 'd4 Nf6 Nf3 g6 Bf4' },
  { eco: 'A56', name: 'Benoni Defense', family: 'semi-closed', moves: 'd4 Nf6 c4 c5' },
  { eco: 'A57', name: 'Benko Gambit', family: 'semi-closed', moves: 'd4 Nf6 c4 c5 d5 b5' },
  { eco: 'A80', name: 'Dutch Defense', family: 'semi-closed', moves: 'd4 f5' },
  { eco: 'D80', name: 'Grünfeld Defense', family: 'semi-closed', moves: 'd4 Nf6 c4 g6 Nc3 d5' },
  { eco: 'E00', name: 'Catalan Opening', family: 'semi-closed', moves: 'd4 Nf6 c4 e6 g3' },
  { eco: 'E11', name: 'Bogo-Indian Defense', family: 'semi-closed', moves: 'd4 Nf6 c4 e6 Nf3 Bb4+' },
  { eco: 'E12', name: "Queen's Indian Defense", family: 'semi-closed', moves: 'd4 Nf6 c4 e6 Nf3 b6' },
  { eco: 'E20', name: 'Nimzo-Indian Defense', family: 'semi-closed', moves: 'd4 Nf6 c4 e6 Nc3 Bb4' },
  { eco: 'E60', name: "King's Indian Defense", family: 'semi-closed', moves: 'd4 Nf6 c4 g6' },
  { eco: 'E61', name: "King's Indian Defense: Classical", family: 'semi-closed', moves: 'd4 Nf6 c4 g6 Nc3 Bg7' },

  // Flank Openings — A00–A39
  { eco: 'A00', name: 'Irregular / Flank Opening', family: 'flank', moves: 'g3' },
  { eco: 'A01', name: "Nimzo-Larsen Attack", family: 'flank', moves: 'b3' },
  { eco: 'A02', name: "Bird's Opening", family: 'flank', moves: 'f4' },
  { eco: 'A04', name: 'Réti Opening', family: 'flank', moves: 'Nf3' },
  { eco: 'A09', name: 'Réti Opening: Advance', family: 'flank', moves: 'Nf3 d5 c4' },
  { eco: 'A10', name: 'English Opening', family: 'flank', moves: 'c4' },
  { eco: 'A15', name: 'English Opening: Anglo-Indian', family: 'flank', moves: 'c4 Nf6' },
  { eco: 'A20', name: 'English Opening: Reversed Sicilian', family: 'flank', moves: 'c4 e5' },
  { eco: 'A30', name: 'English Opening: Symmetrical', family: 'flank', moves: 'c4 c5' }
]

const BOOK_INDEX = OPENING_BOOK.map((entry) => ({
  ...entry,
  tokens: entry.moves.split(' ')
})).sort((a, b) => b.tokens.length - a.tokens.length)

function familyFromEco(eco: string): OpeningFamily {
  const letter = eco[0]?.toUpperCase()
  const num = Number(eco.slice(1, 3))
  if (letter === 'C' && num >= 20) return 'open'
  if (letter === 'B' || (letter === 'C' && num < 20)) return 'semi-open'
  if (letter === 'D' && num < 70) return 'closed'
  if (letter === 'E' || (letter === 'D' && num >= 70) || (letter === 'A' && num >= 40)) return 'semi-closed'
  return 'flank'
}

export function detectOpening(
  sanMoves: string[],
  headers?: Record<string, string>
): DetectedOpening | null {
  const cleanMoves = sanMoves.slice(0, 16).map((m) => m.replace(/[+#?!]+$/g, ''))
  for (const entry of BOOK_INDEX) {
    if (entry.tokens.length > cleanMoves.length) continue
    let match = true
    for (let i = 0; i < entry.tokens.length; i += 1) {
      if (cleanMoves[i] !== entry.tokens[i].replace(/[+#?!]+$/g, '')) {
        match = false
        break
      }
    }
    if (match) {
      return {
        eco: headers?.ECO || entry.eco,
        name: headers?.Opening || entry.name,
        family: entry.family,
        matchedPlies: entry.tokens.length
      }
    }
  }

  if (headers?.ECO || headers?.Opening) {
    const eco = headers.ECO || 'A00'
    return {
      eco,
      name: headers.Opening || eco,
      family: familyFromEco(eco),
      matchedPlies: 0
    }
  }

  return null
}

/**
 * Returns the maximum number of opening plies from move 1 that match
 * any known opening book prefix (Chessis/Chess.com-style "Book move" detection).
 */
export function getBookPlyCount(sanMoves: string[]): number {
  const cleanMoves = sanMoves.slice(0, 18).map((m) => m.replace(/[+#?!]+$/g, ''))
  let maxMatched = 0
  for (const entry of BOOK_INDEX) {
    let matched = 0
    const limit = Math.min(entry.tokens.length, cleanMoves.length)
    while (matched < limit && cleanMoves[matched] === entry.tokens[matched].replace(/[+#?!]+$/g, '')) {
      matched += 1
    }
    if (matched > maxMatched) maxMatched = matched
  }
  return maxMatched
}
