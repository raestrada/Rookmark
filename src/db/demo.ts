import { Chess } from 'chess.js'
import { enrichGameAnalysis, uciToSan, type FullGameAnalysis } from '../engine/analysis'
import { detectOpening } from '../engine/openings'
import { buildReplay, parsePgnGames } from '../lib/pgn'
import type { PlayerFideProfile } from '../lib/fide'
import type { MoveAnalysis, ParsedPlayer, ParsedTournament } from '../types'
import type { RookmarkDatabase } from './database'

interface DemoPlayer {
  name: string
  fed: string
  title?: string | null
  born: number
  rank: number
  fide: number | null
  national: number | null
  points: number
  performance: number
  fideId?: string | null
  club?: string | null
}

function player(input: DemoPlayer): ParsedPlayer {
  return {
    name: input.name,
    fideId: input.fideId ?? null,
    federation: input.fed,
    title: input.title ?? null,
    sex: null,
    birthYear: input.born,
    club: input.club ?? null,
    rank: input.rank,
    ratingUsed: input.fide ?? input.national,
    fideRating: input.fide,
    nationalRating: input.national,
    points: input.points,
    performance: input.performance,
    board: input.rank,
    raw: { demo: true }
  }
}

const OPEN_PLAYERS: DemoPlayer[] = [
  {
    name: 'Lucía Valdés',
    fed: 'ESP',
    title: 'IM',
    born: 2001,
    rank: 1,
    fide: 2440,
    national: 2360,
    points: 7.5,
    performance: 2512,
    fideId: '99900001',
    club: 'Club Diagonal Demo'
  },
  {
    name: 'Mateus Ferreira',
    fed: 'BRA',
    title: 'GM',
    born: 1998,
    rank: 2,
    fide: 2590,
    national: 2510,
    points: 7,
    performance: 2540,
    fideId: '99900002',
    club: 'Academia Torre Demo'
  },
  {
    name: 'Anika Sharma',
    fed: 'IND',
    title: 'IM',
    born: 2004,
    rank: 3,
    fide: 2435,
    national: null,
    points: 6.5,
    performance: 2461,
    fideId: '99900003',
    club: 'Caissa Club Demo'
  },
  {
    name: 'Noah Berg',
    fed: 'NOR',
    title: 'FM',
    born: 2007,
    rank: 4,
    fide: 2370,
    national: 2410,
    points: 6.5,
    performance: 2404
  },
  {
    name: 'Tomás Rivas',
    fed: 'ARG',
    title: 'IM',
    born: 1996,
    rank: 5,
    fide: 2450,
    national: 2420,
    points: 6,
    performance: 2398
  },
  {
    name: 'Clara Weiss',
    fed: 'GER',
    title: 'FM',
    born: 1995,
    rank: 6,
    fide: 2390,
    national: 2350,
    points: 6,
    performance: 2377
  },
  {
    name: 'Sofia Petrova',
    fed: 'BUL',
    title: 'WGM',
    born: 2000,
    rank: 7,
    fide: 2320,
    national: null,
    points: 5.5,
    performance: 2355
  },
  {
    name: 'Viktor Novak',
    fed: 'CZE',
    title: 'IM',
    born: 1979,
    rank: 8,
    fide: 2410,
    national: 2380,
    points: 5.5,
    performance: 2330
  },
  {
    name: 'Amara Diallo',
    fed: 'SEN',
    title: 'WIM',
    born: 2002,
    rank: 9,
    fide: 2210,
    national: null,
    points: 5,
    performance: 2295
  },
  {
    name: 'Idris Elamin',
    fed: 'EGY',
    title: null,
    born: 2006,
    rank: 10,
    fide: 2225,
    national: 2190,
    points: 5,
    performance: 2286
  },
  {
    name: 'Lucas Martin',
    fed: 'FRA',
    title: 'IM',
    born: 1988,
    rank: 11,
    fide: 2482,
    national: 2440,
    points: 5,
    performance: 2341
  },
  {
    name: 'Maya Cohen',
    fed: 'ISR',
    title: 'WFM',
    born: 2008,
    rank: 12,
    fide: 2180,
    national: null,
    points: 4.5,
    performance: 2240
  },
  {
    name: 'Kenji Mori',
    fed: 'JPN',
    title: 'CM',
    born: 2009,
    rank: 13,
    fide: 2150,
    national: 2110,
    points: 4.5,
    performance: 2202
  },
  {
    name: 'Hannah Kim',
    fed: 'KOR',
    title: null,
    born: 2003,
    rank: 14,
    fide: 2110,
    national: null,
    points: 4,
    performance: 2167
  },
  {
    name: 'Diego Salas',
    fed: 'PER',
    title: null,
    born: 2010,
    rank: 15,
    fide: 2050,
    national: 2020,
    points: 4,
    performance: 2151
  },
  {
    name: 'Elif Demir',
    fed: 'TUR',
    title: null,
    born: 2012,
    rank: 16,
    fide: 1900,
    national: 1840,
    points: 3.5,
    performance: 2110
  }
]

const BLITZ_PLAYERS: DemoPlayer[] = [
  {
    name: 'Marina Costa',
    fed: 'BRA',
    title: 'WIM',
    born: 1999,
    rank: 1,
    fide: 2280,
    national: 2410,
    points: 8.5,
    performance: 2391
  },
  {
    name: 'João Almeida',
    fed: 'BRA',
    title: 'FM',
    born: 1994,
    rank: 2,
    fide: 2360,
    national: 2450,
    points: 8,
    performance: 2388
  },
  {
    name: 'Lucía Valdés',
    fed: 'ESP',
    title: 'IM',
    born: 2001,
    rank: 3,
    fide: 2440,
    national: 2360,
    points: 7.5,
    performance: 2375,
    fideId: '99900001'
  },
  {
    name: 'Beatriz Nunes',
    fed: 'BRA',
    title: null,
    born: 2006,
    rank: 4,
    fide: 2040,
    national: 2180,
    points: 7,
    performance: 2310
  },
  {
    name: 'Rafael Lima',
    fed: 'BRA',
    title: 'CM',
    born: 1991,
    rank: 5,
    fide: 2190,
    national: 2300,
    points: 6.5,
    performance: 2260
  },
  {
    name: 'Camila Rocha',
    fed: 'BRA',
    title: null,
    born: 2008,
    rank: 6,
    fide: 1870,
    national: 2090,
    points: 6.5,
    performance: 2240
  },
  {
    name: 'Pedro Barros',
    fed: 'BRA',
    title: null,
    born: 1987,
    rank: 7,
    fide: 2120,
    national: 2200,
    points: 6,
    performance: 2205
  },
  {
    name: 'Luiza Prado',
    fed: 'BRA',
    title: null,
    born: 2011,
    rank: 8,
    fide: 1750,
    national: 1980,
    points: 6,
    performance: 2170
  },
  {
    name: 'Gabriel Mendes',
    fed: 'BRA',
    title: null,
    born: 2002,
    rank: 9,
    fide: 1980,
    national: 2140,
    points: 5.5,
    performance: 2146
  },
  {
    name: 'Ana Clara Luz',
    fed: 'BRA',
    title: null,
    born: 2010,
    rank: 10,
    fide: 1810,
    national: 2010,
    points: 5,
    performance: 2105
  },
  {
    name: 'Thiago Ramos',
    fed: 'BRA',
    title: null,
    born: 1997,
    rank: 11,
    fide: 1900,
    national: 2050,
    points: 5,
    performance: 2077
  },
  {
    name: 'Isabela Freitas',
    fed: 'BRA',
    title: null,
    born: 2013,
    rank: 12,
    fide: 1600,
    national: 1880,
    points: 4,
    performance: 1990
  }
]

const JUNIOR_PLAYERS: DemoPlayer[] = [
  {
    name: 'Elias Solberg',
    fed: 'NOR',
    title: 'CM',
    born: 2009,
    rank: 1,
    fide: 2180,
    national: 2260,
    points: 7,
    performance: 2200
  },
  {
    name: 'Ingrid Dahl',
    fed: 'NOR',
    title: null,
    born: 2010,
    rank: 2,
    fide: 1940,
    national: 2140,
    points: 6.5,
    performance: 2090
  },
  {
    name: 'Oskar Lund',
    fed: 'NOR',
    title: null,
    born: 2011,
    rank: 3,
    fide: 1880,
    national: 2060,
    points: 6.5,
    performance: 2050
  },
  {
    name: 'Maja Nilsen',
    fed: 'NOR',
    title: null,
    born: 2009,
    rank: 4,
    fide: 2010,
    national: 2200,
    points: 6,
    performance: 2020
  },
  {
    name: 'Erik Haugen',
    fed: 'NOR',
    title: null,
    born: 2012,
    rank: 5,
    fide: 1760,
    national: 1980,
    points: 6,
    performance: 1980
  },
  {
    name: 'Sigrid Vik',
    fed: 'NOR',
    title: null,
    born: 2013,
    rank: 6,
    fide: 1600,
    national: 1840,
    points: 5.5,
    performance: 1950
  },
  {
    name: 'Jonas Aas',
    fed: 'NOR',
    title: null,
    born: 2010,
    rank: 7,
    fide: 1830,
    national: 2020,
    points: 5,
    performance: 1920
  },
  {
    name: 'Live Strand',
    fed: 'NOR',
    title: null,
    born: 2014,
    rank: 8,
    fide: 1560,
    national: 1790,
    points: 5,
    performance: 1900
  },
  {
    name: 'Emil Fjell',
    fed: 'NOR',
    title: null,
    born: 2011,
    rank: 9,
    fide: 1720,
    national: 1920,
    points: 4.5,
    performance: 1880
  },
  {
    name: 'Nora Moen',
    fed: 'NOR',
    title: null,
    born: 2012,
    rank: 10,
    fide: 1640,
    national: 1860,
    points: 4.5,
    performance: 1865
  },
  {
    name: 'Aksel Holm',
    fed: 'NOR',
    title: null,
    born: 2015,
    rank: 11,
    fide: null,
    national: 1620,
    points: 4,
    performance: 1800
  },
  {
    name: 'Thea Berg',
    fed: 'NOR',
    title: null,
    born: 2014,
    rank: 12,
    fide: 1450,
    national: 1680,
    points: 3.5,
    performance: 1740
  }
]

interface DemoGameSpec {
  pgn: string
  source: string
  mistakes: Array<{ ply: number; cpLoss: number; winDrop: number; bestDropKind: 'blunder' | 'mistake' }>
}

const DEMO_GAMES: DemoGameSpec[] = [
  {
    source: 'demo-synthetic',
    pgn: `[Event "Rookmark Open · Demo 2026"]
[Site "Madrid ESP"]
[Date "2026.05.18"]
[Round "1"]
[White "Lucía Valdés"]
[Black "Tomás Rivas"]
[Result "1-0"]

1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nf6 5. Qd3 e5 6. dxe5 Qa5+ 7. Bd2 Qxe5 8. O-O-O Nxe4 9. Qd8+ Kxd8 10. Bg5+ Kc7 11. Bd8# 1-0`,
    mistakes: [{ ply: 16, cpLoss: 650, winDrop: 46, bestDropKind: 'blunder' }]
  },
  {
    source: 'demo-synthetic',
    pgn: `[Event "Rookmark Open · Demo 2026"]
[Site "Madrid ESP"]
[Date "2026.05.19"]
[Round "2"]
[White "Mateus Ferreira"]
[Black "Lucía Valdés"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`,
    mistakes: [{ ply: 18, cpLoss: 290, winDrop: 24, bestDropKind: 'blunder' }]
  },
  {
    source: 'demo-synthetic',
    pgn: `[Event "Rookmark Open · Demo 2026"]
[Site "Madrid ESP"]
[Date "2026.05.20"]
[Round "3"]
[White "Anika Sharma"]
[Black "Noah Berg"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+ 8. Nbxd2 d5 9. exd5 Nxd5 10. Qb3 Na5 11. Qa4+ c6 12. Bxd5 Qxd5 13. O-O O-O 14. Rfe1 b6 15. Re5 Qd6 16. Rae1 Be6 17. Qc2 h6 18. Ne4 Qd7 19. Ng3 Rfd8 20. Nh5 Bg4 21. Re7 Qd5 22. R1e5 Qxa2 23. Nh4 Qa1+ 24. Re1 Qxe1+ 25. Rxe1 Bxh5 26. Qc3 1-0`,
    mistakes: [{ ply: 28, cpLoss: 135, winDrop: 13, bestDropKind: 'mistake' }]
  },
  {
    source: 'demo-synthetic',
    pgn: `[Event "Rookmark Open · Demo 2026"]
[Site "Madrid ESP"]
[Date "2026.05.21"]
[Round "4"]
[White "Lucía Valdés"]
[Black "Anika Sharma"]
[Result "1/2-1/2"]

1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Rc1 c6 8. Bd3 dxc4 9. Bxc4 Nd5 10. Bxe7 Qxe7 11. O-O Nxc3 12. Rxc3 e5 13. dxe5 Nxe5 14. Nxe5 Qxe5 15. f4 Qe7 16. Qh5 Be6 17. Bxe6 Qxe6 18. f5 Qxa2 19. f6 Qxb2 20. Qg5 g6 21. Qh6 Qxg2+ 22. Kxg2 Kh8 23. Qg7# 1-0`,
    mistakes: [{ ply: 38, cpLoss: 340, winDrop: 29, bestDropKind: 'blunder' }]
  },
  {
    source: 'demo-synthetic',
    pgn: `[Event "Rookmark Open · Demo 2026"]
[Site "Madrid ESP"]
[Date "2026.05.22"]
[Round "5"]
[White "Clara Weiss"]
[Black "Mateus Ferreira"]
[Result "0-1"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7 9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 b4 13. Ne2 Ne8 14. f4 a5 15. f5 a4 16. Nbd4 exd4 17. Nxd4 Bxa2 18. Nc6 Qc7 19. Nxe7+ Kh8 20. g6 Bb3 21. Bd3 a3 22. bxa3 Rxa3 23. Qg2 Ra2 24. Kd2 Bxc2 25. Bxc2 Qxc2+ 0-1`,
    mistakes: [{ ply: 31, cpLoss: 260, winDrop: 23, bestDropKind: 'blunder' }]
  },
  {
    source: 'demo-synthetic',
    pgn: `[Event "Rookmark Open · Demo 2026"]
[Site "Madrid ESP"]
[Date "2026.05.23"]
[Round "6"]
[White "Viktor Novak"]
[Black "Anika Sharma"]
[Result "0-1"]

1. c4 Nf6 2. Nc3 e6 3. e4 d5 4. e5 d4 5. exf6 dxc3 6. bxc3 Qxf6 7. d4 c5 8. Nf3 h6 9. Bd3 Nc6 10. Be4 cxd4 11. cxd4 Bb4+ 12. Bd2 Bxd2+ 13. Qxd2 O-O 14. O-O Rd8 15. Bxc6 bxc6 16. Qa5 Bb7 17. Rfd1 c5 18. Qxc5 Bxf3 19. gxf3 Rac8 20. Qa5 Rxc4 21. Qxa7 Rcxd4 22. Rxd4 Rxd4 0-1`,
    mistakes: [{ ply: 29, cpLoss: 170, winDrop: 14, bestDropKind: 'mistake' }]
  },
  {
    source: 'demo-synthetic',
    pgn: `[Event "Costa Verde Blitz · Demo 2026"]
[Site "Florianopolis BRA"]
[Date "2026.09.06"]
[Round "4"]
[White "Lucía Valdés"]
[Black "Marina Costa"]
[Result "1-0"]

1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 g6 5. Nc3 Bg7 6. Be3 Nf6 7. Bc4 O-O 8. Bb3 Qa5 9. O-O d6 10. h3 Bd7 11. f4 Nxd4 12. Bxd4 Bc6 13. Qd3 Rad8 14. Rae1 e5 15. fxe5 dxe5 16. Bf2 Rxd3 17. cxd3 Qd8 18. Rd1 Nh5 19. Bxa7 Nf4 20. Bc5 Qg5 21. Rf2 Nxh3+ 22. Kf1 Nxf2 23. Kxf2 Rd8 24. Kg1 1-0`,
    mistakes: [{ ply: 30, cpLoss: 195, winDrop: 18, bestDropKind: 'mistake' }]
  },
  {
    source: 'demo-synthetic',
    pgn: `[Event "Rookmark Open · Demo 2026"]
[Site "Madrid ESP"]
[Date "2026.05.24"]
[Round "7"]
[White "Mateus Ferreira"]
[Black "Sofia Petrova"]
[Result "1-0"]

1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O 6. Be2 e5 7. O-O Nc6 8. d5 Ne7 9. Ne1 Nd7 10. Be3 f5 11. f3 f4 12. Bf2 g5 13. Rc1 Ng6 14. c5 Nxc5 15. b4 Na6 16. Nb5 Bd7 17. Nxa7 Nxb4 18. Qb3 Na6 19. Qxb7 Nc5 20. Bxc5 dxc5 21. Nc6 Bxc6 22. dxc6 Rxa2 23. Bc4+ Kh8 24. Bxa2 1-0`,
    mistakes: [{ ply: 42, cpLoss: 420, winDrop: 36, bestDropKind: 'blunder' }]
  }
]

function pickLegalAlternativeMove(fen: string, playedUci: string): string {
  try {
    const chess = new Chess(fen)
    const legal = chess.moves({ verbose: true })
    const alt = legal.find((m) => `${m.from}${m.to}${m.promotion ?? ''}` !== playedUci)
    if (alt) return `${alt.from}${alt.to}${alt.promotion ?? ''}`
  } catch {
    // ignore
  }
  return playedUci
}

function buildDemoAnalysis(spec: DemoGameSpec): FullGameAnalysis {
  const replay = buildReplay(spec.pgn)
  const mistakeMap = new Map(spec.mistakes.map((m) => [m.ply, m]))
  let evalWhite = 25

  const moves: MoveAnalysis[] = replay.moves.map((move, index) => {
    const ply = index + 1
    const moveNumber = Math.floor(index / 2) + 1
    const mistake = mistakeMap.get(ply)
    const before = evalWhite

    let cpLoss = (index * 7) % 18
    let winDrop = Number((cpLoss * 0.14).toFixed(1))
    let bestMoveUci = move.uci
    let classification: MoveAnalysis['classification'] = cpLoss < 6 ? 'best' : 'good'

    if (mistake) {
      cpLoss = mistake.cpLoss
      winDrop = mistake.winDrop
      bestMoveUci = pickLegalAlternativeMove(move.before, move.uci)
      classification = mistake.bestDropKind
    }

    const signedDelta = move.color === 'w' ? -cpLoss + 8 : cpLoss - 8
    evalWhite = Math.max(-900, Math.min(900, before + signedDelta))

    return {
      ply,
      moveNumber,
      color: move.color,
      san: move.san,
      uci: move.uci,
      fenBefore: move.before,
      fenAfter: move.after,
      scoreBeforeWhite: before,
      scoreAfterWhite: evalWhite,
      bestMoveUci,
      bestMoveSan: uciToSan(move.before, bestMoveUci) ?? move.san,
      centipawnLoss: cpLoss,
      winPercentDrop: winDrop,
      classification
    }
  })

  const sideStats = (color: 'w' | 'b') => {
    const subset = moves.filter((m) => m.color === color)
    const avgAcpl = subset.length ? subset.reduce((s, m) => s + (m.centipawnLoss ?? 0), 0) / subset.length : 0
    const avgDrop = subset.length ? subset.reduce((s, m) => s + (m.winPercentDrop ?? 0), 0) / subset.length : 0
    const acc = Math.max(55, Math.min(98, 103.1668 * Math.exp(-0.04354 * avgDrop) - 3.1669))
    return {
      acc: Number(acc.toFixed(1)),
      acpl: Number(avgAcpl.toFixed(1)),
      blunders: subset.filter((m) => m.classification === 'blunder').length,
      mistakes: subset.filter((m) => m.classification === 'mistake').length,
      inaccuracies: subset.filter((m) => m.classification === 'inaccuracy').length
    }
  }

  const wStats = sideStats('w')
  const bStats = sideStats('b')
  const keyMoment = [...moves].sort((a, b) => (b.winPercentDrop ?? 0) - (a.winPercentDrop ?? 0))[0] ?? null
  const opening = detectOpening(
    replay.moves.map((m) => m.san),
    replay.headers
  )

  const base: FullGameAnalysis = {
    moves,
    whiteAccuracy: wStats.acc,
    blackAccuracy: bStats.acc,
    whiteAcpl: wStats.acpl,
    blackAcpl: bStats.acpl,
    whiteBlunders: wStats.blunders,
    blackBlunders: bStats.blunders,
    whiteMistakes: wStats.mistakes,
    blackMistakes: bStats.mistakes,
    whiteInaccuracies: wStats.inaccuracies,
    blackInaccuracies: bStats.inaccuracies,
    keyMoment,
    depth: 12,
    opening
  }

  return enrichGameAnalysis(replay, base)
}

function buildDemoAiHtml(title: string, badge: string, bullets: string[]): string {
  return [
    `<div class="ai-card ai-card--lead">`,
    `  <h3>${title}</h3>`,
    `  <p><span class="ai-badge ai-badge--accent">${badge}</span> · <em>Muestra de demostración generada como ejemplo (sin clave API externa).</em></p>`,
    `  <ul>${bullets.map((b) => `<li>${b}</li>`).join('')}</ul>`,
    `</div>`
  ].join('\n')
}

export async function seedDemoData(db: RookmarkDatabase): Promise<number> {
  return db.batch(async () => {
    const tournaments: Array<{ parsed: ParsedTournament; name: string; date: string; rounds: number }> = [
      {
        parsed: {
          name: 'Rookmark Open · Demo 2026',
          federation: 'ESP',
          players: OPEN_PLAYERS.map(player),
          sheetNames: ['Demo'],
          warnings: []
        },
        name: 'Rookmark Open · Demo 2026',
        date: '2026-05-18',
        rounds: 9
      },
      {
        parsed: {
          name: 'Costa Verde Blitz · Demo 2026',
          federation: 'BRA',
          players: BLITZ_PLAYERS.map(player),
          sheetNames: ['Demo'],
          warnings: []
        },
        name: 'Costa Verde Blitz · Demo 2026',
        date: '2026-09-06',
        rounds: 9
      },
      {
        parsed: {
          name: 'Northern Lights Junior · Demo 2026',
          federation: 'NOR',
          players: JUNIOR_PLAYERS.map(player),
          sheetNames: ['Demo'],
          warnings: []
        },
        name: 'Northern Lights Junior · Demo 2026',
        date: '2026-11-07',
        rounds: 7
      }
    ]

    let firstTournamentId: string | null = null
    for (const [index, tournament] of tournaments.entries()) {
      const id = await db.importTournament(tournament.parsed, {
        name: tournament.name,
        dateText: tournament.date,
        filename: 'rookmark-demo',
        isDemo: true,
        sourceKey: `demo:${tournament.name}`,
        round: tournament.rounds,
        totalRounds: tournament.rounds,
        isFinal: true,
        lastSourceUpdate: tournament.date,
        snapshotType: 'final'
      })
      if (index === 0) firstTournamentId = id
    }

    // Follow the 3 flagship demo players by default and seed their FIDE cache
    const targetNames = ['Lucía Valdés', 'Mateus Ferreira', 'Anika Sharma']
    const openPlayers = firstTournamentId ? db.getTournamentPlayers(firstTournamentId) : []
    const followedByName = new Map<string, string>()
    const alreadyFollowed = db.followedIds()

    for (const targetName of targetNames) {
      const row = openPlayers.find((p) => p.name === targetName)
      if (!row) continue
      followedByName.set(targetName, row.id)
      if (!alreadyFollowed.has(row.id)) {
        await db.toggleFollow(row.id)
      }
      const meta = OPEN_PLAYERS.find((p) => p.name === targetName)
      if (meta?.fideId) {
        const profile: PlayerFideProfile = {
          fideId: meta.fideId,
          name: row.name,
          federation: meta.fed,
          title: meta.title ?? null,
          birthYear: meta.born,
          standard: meta.fide,
          rapid: meta.fide ? meta.fide - 35 : null,
          blitz: meta.fide ? meta.fide - 60 : null,
          updatedAt: new Date().toISOString()
        }
        await db.savePlayerFideProfile(row.id, profile)
      }
    }

    const luciaId = followedByName.get('Lucía Valdés')
    const mateusId = followedByName.get('Mateus Ferreira')
    const anikaId = followedByName.get('Anika Sharma')
    if (luciaId) {
      await db.setSetting('primary_favorite_player_id', luciaId)
    }

    // Save rich legal PGN games, link to followed players, and store full Stockfish-style analyses
    for (const spec of DEMO_GAMES) {
      for (const parsed of parsePgnGames(spec.pgn, spec.source).games) {
        const saved = await db.saveGame(parsed, firstTournamentId)
        const whiteId = followedByName.get(parsed.white)
        const blackId = followedByName.get(parsed.black)
        if (whiteId) await db.linkGameToPlayer(saved.id, whiteId)
        if (blackId && blackId !== whiteId) await db.linkGameToPlayer(saved.id, blackId)
        const analysis = buildDemoAnalysis(spec)
        await db.saveGameAnalysis(saved.id, analysis.depth, analysis)
      }
    }

    // Pre-seed realistic Demo AI Coach insights for the 3 followed players
    if (luciaId) {
      const html = buildDemoAiHtml('Opinión del Maestro · Lucía Valdés (Demo IA)', 'Elo estimado: ~2475', [
        '<strong>Fortaleza principal:</strong> iniciativa directa en estructuras abiertas con <code>1. e4</code> y transición rápida hacia ataques al enroque.',
        '<strong>Área de mejora:</strong> precisión defensiva cuando recibe contrajuego en el flanco de dama tras enroques opuestos.',
        '<strong>Plan sugerido:</strong> repasar los errores marcados en el Entrenador SRS y validar variantes de Caro-Kann con Blancas.'
      ])
      await db.setSetting(
        `ai_coach_thread:${luciaId}`,
        JSON.stringify([
          {
            id: 'demo-coach-lucia',
            role: 'assistant',
            rawContent: html,
            html,
            suggestions: ['¿Qué aperturas me dan mejor porcentaje con blancas?', '¿En qué fase pierdo más centipeones?']
          }
        ])
      )
    }

    if (mateusId) {
      const html = buildDemoAiHtml('Opinión del Maestro · Mateus Ferreira (Demo IA)', 'Elo estimado: ~2580', [
        '<strong>Fortaleza principal:</strong> técnica sólida en el medio juego con peones centrales y alta presión en posiciones de India de Rey.',
        '<strong>Área de mejora:</strong> evitar entregas prematuras antes de completar el desarrollo de la torre de dama.'
      ])
      await db.setSetting(
        `ai_coach_thread:${mateusId}`,
        JSON.stringify([{ id: 'demo-coach-mateus', role: 'assistant', rawContent: html, html, suggestions: [] }])
      )
    }

    if (anikaId) {
      const html = buildDemoAiHtml('Opinión del Maestro · Anika Sharma (Demo IA)', 'Elo estimado: ~2445', [
        '<strong>Fortaleza principal:</strong> cálculo táctico en estructuras Italianas y capacidad para convertir ventajas en el final.',
        '<strong>Área de mejora:</strong> vigilar simplificaciones precipitadas cuando la ventaja de espacio favorece sostener la tensión.'
      ])
      await db.setSetting(
        `ai_coach_thread:${anikaId}`,
        JSON.stringify([{ id: 'demo-coach-anika', role: 'assistant', rawContent: html, html, suggestions: [] }])
      )
    }

    // Pre-seed Demo AI H2H comparison thread for Lucía Valdés vs Mateus Ferreira
    if (luciaId && mateusId) {
      const sorted = [luciaId, mateusId].sort()
      const html = buildDemoAiHtml(
        'Veredicto Comparativo H2H · Lucía Valdés vs Mateus Ferreira (Demo IA)',
        'Pronóstico clásico: 58% Ferreira · 27% Tablas · 15% Valdés',
        [
          '<strong>Contraste de estilos:</strong> Lucía busca iniciativa temprana con <code>1. e4</code>; Mateus prefiere desequilibrios estratégicos complejos con Siciliana Najdorf.',
          '<strong>Clave práctica:</strong> puedes lanzar el <em>Simulador de Partida en Vivo</em> o <em>Jugar vs Clon</em> para probar sus repertorios jugada a jugada.'
        ]
      )
      await db.setSetting(
        `ai_compare_thread:${sorted[0]}:${sorted[1]}`,
        JSON.stringify([{ id: 'demo-compare-1', role: 'assistant', rawContent: html, html, suggestions: [] }])
      )
    }

    // Pre-seed Demo AI Tournament prediction narrative
    if (firstTournamentId) {
      const html = buildDemoAiHtml(
        'Veredicto GM del Torneo · Rookmark Open Demo 2026',
        'Favorito: GM Mateus Ferreira (2590)',
        [
          '<strong>Podio proyectado:</strong> Mateus Ferreira (BRA), Lucía Valdés (ESP) y Anika Sharma (IND) concentran las mayores opciones de título.',
          '<strong>Nota demo:</strong> ejecuta <em>Recalcular</em> o explora el <em>Escenario Real</em> ronda por ronda con datos ficticios.'
        ]
      )
      await db.setSetting(
        `ai_tournament_prediction:${firstTournamentId}`,
        JSON.stringify([{ id: 'demo-trn-ai-1', role: 'assistant', rawContent: html, html, suggestions: [] }])
      )
    }

    // Pre-seed a ready-to-view SQL + Stockfish Assistant demo session with SVG bar chart
    const svgDemoChart =
      '<svg viewBox="0 0 640 160" role="img" aria-label="Precisión demo jugadores seguidos">' +
      '<line x1="175" y1="16" x2="175" y2="142" stroke="currentColor" stroke-width="1" opacity="0.35"/>' +
      '<text x="165" y="42" font-size="12" text-anchor="end" fill="currentColor">Lucía Valdés (ESP)</text>' +
      '<rect x="175" y="28" width="275" height="18" rx="4" fill="#2e9d68"/>' +
      '<text x="458" y="42" font-size="12" font-weight="bold" fill="currentColor">86% · 2440 FIDE</text>' +
      '<text x="165" y="78" font-size="12" text-anchor="end" fill="currentColor">Mateus Ferreira (BRA)</text>' +
      '<rect x="175" y="64" width="290" height="18" rx="4" fill="#2563eb"/>' +
      '<text x="473" y="78" font-size="12" font-weight="bold" fill="currentColor">88% · 2590 FIDE</text>' +
      '<text x="165" y="114" font-size="12" text-anchor="end" fill="currentColor">Anika Sharma (IND)</text>' +
      '<rect x="175" y="100" width="268" height="18" rx="4" fill="#d97706"/>' +
      '<text x="451" y="114" font-size="12" font-weight="bold" fill="currentColor">85% · 2435 FIDE</text>' +
      '</svg>'

    const sqlDemoHtml =
      `<h3>Resumen de jugadores seguidos (Modo Demostración)</h3>` +
      `<p>Consulta de ejemplo generada localmente sobre los <strong>3 jugadores seguidos demo</strong> y sus partidas PGN analizadas:</p>` +
      svgDemoChart +
      `<table><thead><tr><th>Jugador</th><th>Fed.</th><th>Elo FIDE</th><th>Puntos Open Demo</th></tr></thead><tbody>` +
      `<tr><td><strong>Lucía Valdés</strong></td><td>ESP</td><td>2440</td><td>7.5 pts</td></tr>` +
      `<tr><td><strong>Mateus Ferreira</strong></td><td>BRA</td><td>2590</td><td>7.0 pts</td></tr>` +
      `<tr><td><strong>Anika Sharma</strong></td><td>IND</td><td>2435</td><td>6.5 pts</td></tr>` +
      `</tbody></table>`

    await db.setSetting(
      'ai_sql_assistant_sessions',
      JSON.stringify([
        {
          id: 'demo-sql-session-1',
          title: '[Demo] Ranking y precisión de los 3 jugadores seguidos',
          createdAt: '2026-12-02T12:00:00.000Z',
          updatedAt: '2026-12-02T12:00:05.000Z',
          turns: [
            {
              id: 'demo-sql-u1',
              role: 'user',
              userText: 'Muestra un resumen y gráfico de los jugadores seguidos en la base demo',
              rawContent: 'Muestra un resumen y gráfico de los jugadores seguidos en la base demo'
            },
            {
              id: 'demo-sql-a1',
              role: 'assistant',
              rawContent: sqlDemoHtml,
              html: sqlDemoHtml,
              suggestions: [
                'Compara las aperturas con blancas vs negras de Lucía Valdés',
                'Lista los errores críticos detectados en las partidas demo'
              ],
              queries: [
                {
                  id: 'demo-sql-q1',
                  toolName: 'run_sql',
                  sql: 'SELECT name, federation, fide_std, tournaments_count, games_count FROM v_followed_players ORDER BY fide_std DESC;',
                  rowCount: 3,
                  rowsPreview: [
                    { name: 'Mateus Ferreira', federation: 'BRA', fide_std: 2590, games_count: 3 },
                    { name: 'Lucía Valdés', federation: 'ESP', fide_std: 2440, games_count: 4 },
                    { name: 'Anika Sharma', federation: 'IND', fide_std: 2435, games_count: 3 }
                  ]
                }
              ]
            }
          ]
        }
      ])
    )

    return tournaments.length
  })
}
