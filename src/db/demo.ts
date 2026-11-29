import type { ParsedPlayer, ParsedTournament } from '../types'
import { parsePgnGames } from '../lib/pgn'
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
}

function player(input: DemoPlayer): ParsedPlayer {
  return {
    name: input.name,
    fideId: null,
    federation: input.fed,
    title: input.title ?? null,
    sex: null,
    birthYear: input.born,
    club: null,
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
  { name: 'Lucía Valdés', fed: 'ESP', title: 'IM', born: 2001, rank: 1, fide: 2440, national: 2360, points: 7.5, performance: 2512 },
  { name: 'Mateus Ferreira', fed: 'BRA', title: 'GM', born: 1998, rank: 2, fide: 2590, national: 2510, points: 7, performance: 2540 },
  { name: 'Anika Sharma', fed: 'IND', title: 'IM', born: 2004, rank: 3, fide: 2435, national: null, points: 6.5, performance: 2461 },
  { name: 'Noah Berg', fed: 'NOR', title: 'FM', born: 2007, rank: 4, fide: 2370, national: 2410, points: 6.5, performance: 2404 },
  { name: 'Tomás Rivas', fed: 'ARG', title: 'IM', born: 1996, rank: 5, fide: 2450, national: 2420, points: 6, performance: 2398 },
  { name: 'Clara Weiss', fed: 'GER', title: 'FM', born: 1995, rank: 6, fide: 2390, national: 2350, points: 6, performance: 2377 },
  { name: 'Sofia Petrova', fed: 'BUL', title: 'WGM', born: 2000, rank: 7, fide: 2320, national: null, points: 5.5, performance: 2355 },
  { name: 'Viktor Novak', fed: 'CZE', title: 'IM', born: 1979, rank: 8, fide: 2410, national: 2380, points: 5.5, performance: 2330 },
  { name: 'Amara Diallo', fed: 'SEN', title: 'WIM', born: 2002, rank: 9, fide: 2210, national: null, points: 5, performance: 2295 },
  { name: 'Idris Elamin', fed: 'EGY', title: null, born: 2006, rank: 10, fide: 2225, national: 2190, points: 5, performance: 2286 },
  { name: 'Lucas Martin', fed: 'FRA', title: 'IM', born: 1988, rank: 11, fide: 2482, national: 2440, points: 5, performance: 2341 },
  { name: 'Maya Cohen', fed: 'ISR', title: 'WFM', born: 2008, rank: 12, fide: 2180, national: null, points: 4.5, performance: 2240 },
  { name: 'Kenji Mori', fed: 'JPN', title: 'CM', born: 2009, rank: 13, fide: 2150, national: 2110, points: 4.5, performance: 2202 },
  { name: 'Hannah Kim', fed: 'KOR', title: null, born: 2003, rank: 14, fide: 2110, national: null, points: 4, performance: 2167 },
  { name: 'Diego Salas', fed: 'PER', title: null, born: 2010, rank: 15, fide: 2050, national: 2020, points: 4, performance: 2151 },
  { name: 'Elif Demir', fed: 'TUR', title: null, born: 2012, rank: 16, fide: 1900, national: 1840, points: 3.5, performance: 2110 }
]

const BLITZ_PLAYERS: DemoPlayer[] = [
  { name: 'Marina Costa', fed: 'BRA', title: 'WIM', born: 1999, rank: 1, fide: 2280, national: 2410, points: 8.5, performance: 2391 },
  { name: 'João Almeida', fed: 'BRA', title: 'FM', born: 1994, rank: 2, fide: 2360, national: 2450, points: 8, performance: 2388 },
  { name: 'Lucía Valdés', fed: 'ESP', title: 'IM', born: 2001, rank: 3, fide: 2440, national: 2360, points: 7.5, performance: 2375 },
  { name: 'Beatriz Nunes', fed: 'BRA', title: null, born: 2006, rank: 4, fide: 2040, national: 2180, points: 7, performance: 2310 },
  { name: 'Rafael Lima', fed: 'BRA', title: 'CM', born: 1991, rank: 5, fide: 2190, national: 2300, points: 6.5, performance: 2260 },
  { name: 'Camila Rocha', fed: 'BRA', title: null, born: 2008, rank: 6, fide: 1870, national: 2090, points: 6.5, performance: 2240 },
  { name: 'Pedro Barros', fed: 'BRA', title: null, born: 1987, rank: 7, fide: 2120, national: 2200, points: 6, performance: 2205 },
  { name: 'Luiza Prado', fed: 'BRA', title: null, born: 2011, rank: 8, fide: 1750, national: 1980, points: 6, performance: 2170 },
  { name: 'Gabriel Mendes', fed: 'BRA', title: null, born: 2002, rank: 9, fide: 1980, national: 2140, points: 5.5, performance: 2146 },
  { name: 'Ana Clara Luz', fed: 'BRA', title: null, born: 2010, rank: 10, fide: 1810, national: 2010, points: 5, performance: 2105 },
  { name: 'Thiago Ramos', fed: 'BRA', title: null, born: 1997, rank: 11, fide: 1900, national: 2050, points: 5, performance: 2077 },
  { name: 'Isabela Freitas', fed: 'BRA', title: null, born: 2013, rank: 12, fide: 1600, national: 1880, points: 4, performance: 1990 }
]

const JUNIOR_PLAYERS: DemoPlayer[] = [
  { name: 'Elias Solberg', fed: 'NOR', title: 'CM', born: 2009, rank: 1, fide: 2180, national: 2260, points: 7, performance: 2200 },
  { name: 'Ingrid Dahl', fed: 'NOR', title: null, born: 2010, rank: 2, fide: 1940, national: 2140, points: 6.5, performance: 2090 },
  { name: 'Oskar Lund', fed: 'NOR', title: null, born: 2011, rank: 3, fide: 1880, national: 2060, points: 6.5, performance: 2050 },
  { name: 'Maja Nilsen', fed: 'NOR', title: null, born: 2009, rank: 4, fide: 2010, national: 2200, points: 6, performance: 2020 },
  { name: 'Erik Haugen', fed: 'NOR', title: null, born: 2012, rank: 5, fide: 1760, national: 1980, points: 6, performance: 1980 },
  { name: 'Sigrid Vik', fed: 'NOR', title: null, born: 2013, rank: 6, fide: 1600, national: 1840, points: 5.5, performance: 1950 },
  { name: 'Jonas Aas', fed: 'NOR', title: null, born: 2010, rank: 7, fide: 1830, national: 2020, points: 5, performance: 1920 },
  { name: 'Live Strand', fed: 'NOR', title: null, born: 2014, rank: 8, fide: 1560, national: 1790, points: 5, performance: 1900 },
  { name: 'Emil Fjell', fed: 'NOR', title: null, born: 2011, rank: 9, fide: 1720, national: 1920, points: 4.5, performance: 1880 },
  { name: 'Nora Moen', fed: 'NOR', title: null, born: 2012, rank: 10, fide: 1640, national: 1860, points: 4.5, performance: 1865 },
  { name: 'Aksel Holm', fed: 'NOR', title: null, born: 2015, rank: 11, fide: null, national: 1620, points: 4, performance: 1800 },
  { name: 'Thea Berg', fed: 'NOR', title: null, born: 2014, rank: 12, fide: 1450, national: 1680, points: 3.5, performance: 1740 }
]

const DEMO_GAMES = [
  {
    pgn: `[Event "Rookmark demo · Vienna"]
[Site "Vienna AUT"]
[Date "1910.??.??"]
[Round "?"]
[White "Réti, Richard"]
[Black "Tartakower, Savielly"]
[Result "1-0"]

1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nf6 5. Qd3 e5 6. dxe5 Qa5+ 7. Bd2 Qxe5 8. O-O-O Nxe4 9. Qd8+ Kxd8 10. Bg5+ Kc7 11. Bd8# 1-0`,
    source: 'demo-public-domain'
  },
  {
    pgn: `[Event "Rookmark demo · The Opera Game"]
[Site "Paris FRA"]
[Date "1858.??.??"]
[Round "?"]
[White "Morphy, Paul"]
[Black "Duke of Brunswick and Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`,
    source: 'demo-public-domain'
  }
]

export async function seedDemoData(db: RookmarkDatabase): Promise<number> {
  const tournaments: Array<{ parsed: ParsedTournament; name: string; date: string; rounds: number }> = [
    {
      parsed: { name: 'Rookmark Open · Demo 2026', federation: 'ESP', players: OPEN_PLAYERS.map(player), sheetNames: ['Demo'], warnings: [] },
      name: 'Rookmark Open · Demo 2026',
      date: '2026-05-18',
      rounds: 9
    },
    {
      parsed: { name: 'Costa Verde Blitz · Demo 2026', federation: 'BRA', players: BLITZ_PLAYERS.map(player), sheetNames: ['Demo'], warnings: [] },
      name: 'Costa Verde Blitz · Demo 2026',
      date: '2026-09-06',
      rounds: 9
    },
    {
      parsed: { name: 'Northern Lights Junior · Demo 2026', federation: 'NOR', players: JUNIOR_PLAYERS.map(player), sheetNames: ['Demo'], warnings: [] },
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

  for (const game of DEMO_GAMES) {
    for (const parsed of parsePgnGames(game.pgn, game.source).games) {
      await db.saveGame(parsed, firstTournamentId)
    }
  }

  return tournaments.length
}
