import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import {
  TIME_CONTROL_PRESETS,
  buildPlayerSimModel,
  buildSimulatedPgn,
  computeContextualBlunderProb,
  computeEffectiveMaiaQueryElo,
  computeSeriesScore,
  cpToWinPercent,
  runLiveMonteCarloProjection,
  selectHumanMove
} from './liveGameSimulator'
import type { EngineEvaluation, FollowedPlayer, Game } from '../types'

function makePlayer(id: string, name: string): FollowedPlayer {
  return {
    id,
    fideId: null,
    name,
    normalizedName: name.toLowerCase(),
    federation: 'CHI',
    title: null,
    sex: 'F',
    birthYear: 2007,
    club: null,
    note: null,
    followedAt: '2026-01-01T00:00:00Z',
    tournamentsCount: 2,
    averageScore: 4,
    averageScorePercent: 60,
    latestTournament: null
  }
}

function makeGame(id: string, white: string, black: string, pgn: string, result = '1-0'): Game {
  return {
    id,
    tournamentId: null,
    white,
    black,
    event: 'Test',
    site: 'Local',
    date: '2026.11.01',
    result,
    round: '1',
    pgn,
    source: 'pgn',
    lichessId: null,
    lichessUrl: null,
    importedAt: '2026-11-01T00:00:00Z'
  }
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('liveGameSimulator', () => {
  it('converts centipawns symmetrically into Win%', () => {
    expect(cpToWinPercent(0)).toBeCloseTo(50, 5)
    expect(cpToWinPercent(400)).toBeGreaterThan(78)
    expect(cpToWinPercent(-400)).toBeLessThan(22)
    expect(cpToWinPercent(300) + cpToWinPercent(-300)).toBeCloseTo(100, 5)
  })

  it('builds PlayerSimModel with empirical opening book from stored games', () => {
    const p = makePlayer('p1', 'Rivera, Alex')
    const games = [
      makeGame('g1', 'Rivera, Alex', 'Rival 1', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0', '1-0'),
      makeGame('g2', 'Rivera, Alex', 'Rival 2', '1. e4 c5 2. Nf3 d6 3. d4 cxd4 1-0', '1-0')
    ]
    const model = buildPlayerSimModel(
      p,
      games,
      new Map(),
      {
        fideId: '12345678',
        name: p.name,
        federation: 'CHI',
        birthYear: 2007,
        standard: 1480,
        rapid: 1430,
        blitz: 1420,
        updatedAt: '2026-01-01'
      },
      'w',
      true
    )

    expect(model.rating).toBeGreaterThanOrEqual(1420)
    expect(model.bookPositions).toBeGreaterThan(0)

    const chess = new Chess()
    const evalMock: EngineEvaluation = {
      depth: 8,
      bestMove: 'd2d4',
      lines: [
        { multipv: 1, depth: 8, scoreType: 'cp', score: 30, pv: ['d2d4'] },
        { multipv: 2, depth: 8, scoreType: 'cp', score: 24, pv: ['c2c4'] }
      ]
    }
    const move = selectHumanMove({
      chess,
      fen: chess.fen(),
      ply: 0,
      model,
      evaluation: evalMock,
      remainingClockSec: 900,
      initialClockSec: 900,
      rng: () => 0.1
    })
    expect(move.source).toBe('book')
    expect(move.san).toBe('e4')
  })

  it('produces higher stochastic deviation for weaker (higher ACPL) players in middlegame', () => {
    const gmModel = buildPlayerSimModel(
      makePlayer('gm', 'GM Elite'),
      [],
      new Map(),
      {
        fideId: '1',
        name: 'GM Elite',
        federation: 'CHI',
        birthYear: 1998,
        standard: 2650,
        rapid: null,
        blitz: null,
        updatedAt: '2026-01-01'
      },
      'w',
      false
    )
    const amateurModel = buildPlayerSimModel(
      makePlayer('am', 'Club Amateur'),
      [],
      new Map(),
      {
        fideId: '2',
        name: 'Club Amateur',
        federation: 'CHI',
        birthYear: 2012,
        standard: 1250,
        rapid: null,
        blitz: null,
        updatedAt: '2026-01-01'
      },
      'w',
      false
    )

    const midFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 7'
    const evalMid: EngineEvaluation = {
      depth: 10,
      bestMove: 'c1g5',
      lines: [
        { multipv: 1, depth: 10, scoreType: 'cp', score: 45, pv: ['c1g5'] },
        { multipv: 2, depth: 10, scoreType: 'cp', score: 15, pv: ['h2h3'] },
        { multipv: 3, depth: 10, scoreType: 'cp', score: -40, pv: ['c4b5'] },
        { multipv: 4, depth: 10, scoreType: 'cp', score: -140, pv: ['f3g5'] }
      ]
    }

    let gmTop1 = 0
    let amTop1 = 0
    const trials = 120
    const rngGm = createMulberry32(42)
    const rngAm = createMulberry32(42)
    for (let i = 0; i < trials; i += 1) {
      const mGm = selectHumanMove({
        chess: new Chess(midFen),
        fen: midFen,
        ply: 20,
        model: gmModel,
        evaluation: evalMid,
        remainingClockSec: 600,
        initialClockSec: 900,
        rng: rngGm
      })
      const mAm = selectHumanMove({
        chess: new Chess(midFen),
        fen: midFen,
        ply: 20,
        model: amateurModel,
        evaluation: evalMid,
        remainingClockSec: 600,
        initialClockSec: 900,
        rng: rngAm
      })
      if (mGm.uci === 'c1g5') gmTop1 += 1
      if (mAm.uci === 'c1g5') amTop1 += 1
    }

    expect(gmTop1).toBeGreaterThan(amTop1)
  }, 15_000)

  it('computes calibrated Monte Carlo W/D/L projections summing to 100% and generates valid PGN', () => {
    const whiteModel = buildPlayerSimModel(makePlayer('w', 'Alice'), [], new Map(), null, 'w', true)
    const blackModel = buildPlayerSimModel(makePlayer('b', 'Bob'), [], new Map(), null, 'b', true)

    const whiteAhead = runLiveMonteCarloProjection({
      evalWhiteCp: 360,
      ply: 24,
      whiteModel,
      blackModel,
      whiteClockSec: 600,
      blackClockSec: 600,
      trials: 400,
      rng: createMulberry32(7)
    })
    const blackAhead = runLiveMonteCarloProjection({
      evalWhiteCp: -360,
      ply: 24,
      whiteModel,
      blackModel,
      whiteClockSec: 600,
      blackClockSec: 600,
      trials: 400,
      rng: createMulberry32(7)
    })

    expect(whiteAhead.whiteWinPct + whiteAhead.drawPct + whiteAhead.blackWinPct).toBe(100)
    expect(blackAhead.whiteWinPct + blackAhead.drawPct + blackAhead.blackWinPct).toBe(100)
    expect(whiteAhead.whiteWinPct).toBeGreaterThanOrEqual(70)
    expect(blackAhead.blackWinPct).toBeGreaterThanOrEqual(70)

    const pgn = buildSimulatedPgn({
      whiteName: 'Alice',
      blackName: 'Bob',
      whiteRating: 1650,
      blackRating: 1580,
      movesSan: ['e4', 'e5', 'Nf3', 'Nc6'],
      result: '1-0',
      timeControl: TIME_CONTROL_PRESETS.rapid
    })
    expect(pgn).toContain('[White "Alice"]')
    expect(pgn).toContain('[TimeControl "900+10"]')
    expect(pgn).toContain('1. e4 e5 2. Nf3 Nc6 1-0')
  })

  it('uses optional Maia neural policy probabilities modulated by player style when provided', () => {
    const model = buildPlayerSimModel(makePlayer('w', 'Alice'), [], new Map(), null, 'w', true)
    const midFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 7'
    const evalMock: EngineEvaluation = {
      depth: 7,
      bestMove: 'c1g5',
      lines: [{ multipv: 1, depth: 7, scoreType: 'cp', score: 20, pv: ['c1g5'] }]
    }
    const move = selectHumanMove({
      chess: new Chess(midFen),
      fen: midFen,
      ply: 18,
      model,
      evaluation: evalMock,
      remainingClockSec: 600,
      initialClockSec: 900,
      opponentRating: 1500,
      maia: {
        moves: [
          { index: 0, uci: 'h2h3', san: 'h3', from: 'h2', to: 'h3', prob: 0.72 },
          { index: 1, uci: 'c1g5', san: 'Bg5', from: 'c1', to: 'g5', prob: 0.28 }
        ],
        wdlWhite: { whiteWin: 0.36, draw: 0.32, blackWin: 0.32 }
      },
      rng: () => 0.2
    })
    expect(move.source).toBe('maia')
    expect(move.san).toBe('h3')
    expect(move.reasonEs).toContain('Maia')
  })

  it('aggregates alternating-color N-game match series scores accurately', () => {
    const score = computeSeriesScore(
      { id: 'a', name: 'Alice' },
      { id: 'b', name: 'Bob' },
      [
        {
          gameNumber: 1,
          whiteId: 'a',
          whiteName: 'Alice',
          blackId: 'b',
          blackName: 'Bob',
          result: '1-0',
          plies: 40,
          reasonEs: 'Mate',
          reasonEn: 'Mate',
          openingLabel: null,
          pgn: '1. e4 1-0'
        },
        {
          gameNumber: 2,
          whiteId: 'b',
          whiteName: 'Bob',
          blackId: 'a',
          blackName: 'Alice',
          result: '0-1',
          plies: 52,
          reasonEs: 'Mate',
          reasonEn: 'Mate',
          openingLabel: null,
          pgn: '1. d4 0-1'
        },
        {
          gameNumber: 3,
          whiteId: 'a',
          whiteName: 'Alice',
          blackId: 'b',
          blackName: 'Bob',
          result: '1/2-1/2',
          plies: 60,
          reasonEs: 'Draw',
          reasonEn: 'Draw',
          openingLabel: null,
          pgn: '1. c4 1/2-1/2'
        },
        {
          gameNumber: 4,
          whiteId: 'b',
          whiteName: 'Bob',
          blackId: 'a',
          blackName: 'Alice',
          result: '1-0',
          plies: 36,
          reasonEs: 'Mate',
          reasonEn: 'Mate',
          openingLabel: null,
          pgn: '1. e4 1-0'
        }
      ],
      6
    )

    expect(score.winsA).toBe(2)
    expect(score.draws).toBe(1)
    expect(score.winsB).toBe(1)
    expect(score.scoreA).toBe(2.5)
    expect(score.scoreB).toBe(1.5)
    expect(score.completedGames).toBe(4)
    expect(score.totalGames).toBe(6)
  })

  it('populates calibrated Maia Elo, ceilingRating, schoolId, blunderAnatomy, and 24-ply book', () => {
    const p = makePlayer('p-v2', 'Rivera, Alex')
    const g = makeGame(
      'g-24',
      'Rivera, Alex',
      'Rival',
      '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 7. Re1 a6 8. Bb3 Ba7 9. h3 h6 10. Nbd2 Be6 1-0',
      '1-0'
    )
    const model = buildPlayerSimModel(
      p,
      [g],
      new Map(),
      {
        fideId: '12345678',
        name: p.name,
        federation: 'CHI',
        birthYear: 2008,
        standard: 1450,
        rapid: null,
        blitz: null,
        updatedAt: '2026-12-20'
      },
      'w',
      true
    )

    expect(model.maiaElo).toBeGreaterThan(model.rating) // OTB 1450 -> Maia ~1708
    expect(model.ceilingRating).toBeGreaterThanOrEqual(model.rating)
    expect(model.schoolId).toBeTruthy()
    expect(model.blunderAnatomy).toBeDefined()
    expect(model.bookPositions).toBeGreaterThanOrEqual(10)
  })

  it('concentrates contextual blunder probability in empirical BlunderAnatomy phase and state', () => {
    const model = buildPlayerSimModel(makePlayer('p-ctx', 'Alex'), [], new Map(), null, 'w', true)
    model.blunderRate = 0.05
    model.blunderAnatomy = {
      total: 10,
      byPhase: { opening: 0, middlegame: 9, endgame: 1 },
      byContext: { winning: 7, equal: 3, losing: 0 }
    }

    const mgWinning = computeContextualBlunderProb({
      model,
      phase: 'middlegame',
      moverCpBefore: 240,
      complexityScore: 0.6,
      maiaDifficulty: 0.5,
      timePressure: false
    })
    const endgameLosing = computeContextualBlunderProb({
      model,
      phase: 'endgame',
      moverCpBefore: -240,
      complexityScore: 0.3,
      maiaDifficulty: 0.3,
      timePressure: false
    })

    expect(mgWinning).toBeGreaterThan(endgameLosing * 3)
  })

  it('damps severe Stockfish blunders for high-ceiling clones in hybrid SF x Maia-3 mode', () => {
    const model = buildPlayerSimModel(
      makePlayer('hi', 'Strong Player'),
      [],
      new Map(),
      {
        fideId: '99',
        name: 'Strong Player',
        federation: 'CHI',
        birthYear: 2005,
        standard: 2200,
        rapid: null,
        blitz: null,
        updatedAt: '2026-12-20'
      },
      'w',
      true
    )
    const midFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 7'
    const evalMulti: EngineEvaluation = {
      depth: 10,
      bestMove: 'c1g5',
      lines: [
        { multipv: 1, depth: 10, scoreType: 'cp', score: 40, pv: ['c1g5'] },
        { multipv: 2, depth: 10, scoreType: 'cp', score: 25, pv: ['h2h3'] },
        { multipv: 3, depth: 10, scoreType: 'cp', score: -450, pv: ['c4f7'] } // big blunder
      ]
    }

    const move = selectHumanMove({
      chess: new Chess(midFen),
      fen: midFen,
      ply: 20,
      model,
      evaluation: evalMulti,
      remainingClockSec: 600,
      initialClockSec: 900,
      maia: {
        moves: [
          { index: 0, uci: 'c4f7', san: 'Bxf7+', from: 'c4', to: 'f7', prob: 0.32 },
          { index: 1, uci: 'h2h3', san: 'h3', from: 'h2', to: 'h3', prob: 0.34 },
          { index: 2, uci: 'c1g5', san: 'Bg5', from: 'c1', to: 'g5', prob: 0.34 }
        ],
        wdlWhite: { whiteWin: 0.38, draw: 0.34, blackWin: 0.28 }
      },
      rng: () => 0.99 // avoid contextual slip trigger
    })

    expect(move.source).toBe('maia')
    expect(move.reasonEs).toContain('SF×Maia-3')
    const blunderCand = move.candidates.find((c) => c.uci === 'c4f7')
    const safeCand = move.candidates.find((c) => c.uci === 'c1g5')
    expect(safeCand!.prob).toBeGreaterThan(blunderCand!.prob)
  })

  it('blends Maia-3 WDL cleanly into Monte Carlo live projection summing to 100%', () => {
    const w = buildPlayerSimModel(makePlayer('w', 'Alice'), [], new Map(), null, 'w', true)
    const b = buildPlayerSimModel(makePlayer('b', 'Bob'), [], new Map(), null, 'b', true)

    const proj = runLiveMonteCarloProjection({
      evalWhiteCp: 0,
      ply: 20,
      whiteModel: w,
      blackModel: b,
      whiteClockSec: 600,
      blackClockSec: 600,
      maiaWdlWhite: { whiteWin: 0.72, draw: 0.16, blackWin: 0.12 },
      trials: 200,
      rng: createMulberry32(42)
    })

    expect(proj.whiteWinPct + proj.drawPct + proj.blackWinPct).toBe(100)
    expect(proj.whiteWinPct).toBeGreaterThan(50)
  })

  it('uses safe Book24 in sparring mode (N>=2) and keeps calibrated M3d book-free', () => {
    const p = makePlayer('p-book', 'Rivera, Alex')
    const g1 = makeGame('gb1', 'Rivera, Alex', 'Rival 1', '1. d4 d5 2. Bf4 Nf6 1-0', '1-0')
    const g2 = makeGame('gb2', 'Rivera, Alex', 'Rival 2', '1. d4 Nf6 2. Bf4 d5 1-0', '1-0')
    const model = buildPlayerSimModel(p, [g1, g2], new Map(), null, 'w', true)
    const evalSafe: EngineEvaluation = {
      depth: 8,
      bestMove: 'e2e4',
      lines: [
        { multipv: 1, depth: 8, scoreType: 'cp', score: 35, pv: ['e2e4'] },
        { multipv: 2, depth: 8, scoreType: 'cp', score: 25, pv: ['d2d4'] }
      ]
    }
    const maiaMock = {
      moves: [
        { index: 0, uci: 'e2e4', san: 'e4', from: 'e2', to: 'e4', prob: 0.6 },
        { index: 1, uci: 'd2d4', san: 'd4', from: 'd2', to: 'd4', prob: 0.4 }
      ],
      wdlWhite: { whiteWin: 0.4, draw: 0.3, blackWin: 0.3 }
    }

    const sparringMove = selectHumanMove({
      chess: new Chess(),
      fen: new Chess().fen(),
      ply: 0,
      model,
      evaluation: evalSafe,
      remainingClockSec: 600,
      initialClockSec: 900,
      maia: maiaMock,
      maiaMode: true,
      maiaProfile: 'sparring',
      rng: () => 0.1
    })
    expect(sparringMove.source).toBe('book')
    expect(sparringMove.san).toBe('d4')
    expect(sparringMove.reasonEs).toContain('Sparring')

    const calibratedMove = selectHumanMove({
      chess: new Chess(),
      fen: new Chess().fen(),
      ply: 0,
      model,
      evaluation: evalSafe,
      remainingClockSec: 600,
      initialClockSec: 900,
      maia: maiaMock,
      maiaMode: true,
      maiaProfile: 'calibrated',
      rng: () => 0.1
    })
    expect(calibratedMove.source).toBe('maia')
    expect(calibratedMove.reasonEs).toContain('M3d')
  })

  it('filters out unsafe Book24 moves (>8% winDrop) in sparring mode and falls back to Maia', () => {
    const p = makePlayer('p-unsafebook', 'Rivera, Alex')
    const g1 = makeGame('gu1', 'Rivera, Alex', 'Rival 1', '1. f3 e5 2. g4 Qh4# 0-1', '0-1')
    const g2 = makeGame('gu2', 'Rivera, Alex', 'Rival 2', '1. f3 d5 2. e4 dxe4 0-1', '0-1')
    const model = buildPlayerSimModel(p, [g1, g2], new Map(), null, 'w', true)
    const evalBlunder: EngineEvaluation = {
      depth: 8,
      bestMove: 'e2e4',
      lines: [
        { multipv: 1, depth: 8, scoreType: 'cp', score: 35, pv: ['e2e4'] },
        { multipv: 2, depth: 8, scoreType: 'cp', score: -180, pv: ['f2f3'] }
      ]
    }
    const move = selectHumanMove({
      chess: new Chess(),
      fen: new Chess().fen(),
      ply: 0,
      model,
      evaluation: evalBlunder,
      remainingClockSec: 600,
      initialClockSec: 900,
      maia: {
        moves: [
          { index: 0, uci: 'e2e4', san: 'e4', from: 'e2', to: 'e4', prob: 0.7 },
          { index: 1, uci: 'd2d4', san: 'd4', from: 'd2', to: 'd4', prob: 0.3 }
        ],
        wdlWhite: { whiteWin: 0.4, draw: 0.3, blackWin: 0.3 }
      },
      maiaMode: true,
      maiaProfile: 'sparring',
      rng: () => 0.1
    })
    expect(move.source).toBe('maia')
    expect(move.san).not.toBe('f3')
  })

  it('steers safe-corridor probabilities by style/archetype in sparring mode without boosting blunders', () => {
    const model = buildPlayerSimModel(makePlayer('atk', 'Attacker'), [], new Map(), null, 'w', true)
    model.archetypeId = 'attacker'
    model.archetypeLabel = 'Atacante dinámico'
    model.archetypeConfidence = 'high'
    model.schoolId = 'romantic'
    model.style = { aggressiveness: 95, tactical: 95, positional: 20, prophylaxis: 15, endgame: 30 }

    // Position with a safe capture/check (Bxf7+) or quiet move (h3) and a huge blunder (Qh5 -> wait, pick valid moves)
    const fen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 7'
    const evalMock: EngineEvaluation = {
      depth: 8,
      bestMove: 'h2h3',
      lines: [
        { multipv: 1, depth: 8, scoreType: 'cp', score: 30, pv: ['h2h3'] }, // quiet best
        { multipv: 2, depth: 8, scoreType: 'cp', score: 22, pv: ['c4f7'] }, // safe check+capture (for test mock)
        { multipv: 3, depth: 8, scoreType: 'cp', score: -450, pv: ['d1e2'] } // mocked severe blunder
      ]
    }
    const maiaMock = {
      moves: [
        { index: 0, uci: 'h2h3', san: 'h3', from: 'h2', to: 'h3', prob: 0.34 },
        { index: 1, uci: 'c4f7', san: 'Bxf7+', from: 'c4', to: 'f7', prob: 0.34 },
        { index: 2, uci: 'd1e2', san: 'Qe2', from: 'd1', to: 'e2', prob: 0.32 }
      ],
      wdlWhite: { whiteWin: 0.36, draw: 0.34, blackWin: 0.3 }
    }

    const sparringRes = selectHumanMove({
      chess: new Chess(fen),
      fen,
      ply: 20,
      model,
      evaluation: evalMock,
      remainingClockSec: 600,
      initialClockSec: 900,
      maia: maiaMock,
      maiaMode: true,
      maiaProfile: 'sparring',
      rng: () => 0.5
    })
    const calibratedRes = selectHumanMove({
      chess: new Chess(fen),
      fen,
      ply: 20,
      model,
      evaluation: evalMock,
      remainingClockSec: 600,
      initialClockSec: 900,
      maia: maiaMock,
      maiaMode: true,
      maiaProfile: 'calibrated',
      rng: () => 0.5
    })

    const spSharp = sparringRes.candidates.find((c) => c.uci === 'c4f7')!.prob
    const calSharp = calibratedRes.candidates.find((c) => c.uci === 'c4f7')!.prob
    const spBlunder = sparringRes.candidates.find((c) => c.uci === 'd1e2')!.prob
    const calBlunder = calibratedRes.candidates.find((c) => c.uci === 'd1e2')!.prob
    expect(spSharp).toBeGreaterThan(calSharp)
    expect(spBlunder).toBeLessThanOrEqual(calBlunder)
  })

  it('lowers Maia query Elo under contextual fragility in sparring mode and stays pinned in calibrated mode', () => {
    const model = buildPlayerSimModel(makePlayer('frag', 'Fragile'), [], new Map(), null, 'w', true)
    model.maiaElo = 1550
    model.maiaCeilingElo = 1850
    model.needsConversionBrake = true
    model.blunderAnatomy = {
      total: 10,
      byPhase: { opening: 1, middlegame: 8, endgame: 1 },
      byContext: { winning: 7, equal: 2, losing: 1 }
    }

    const spCalm = computeEffectiveMaiaQueryElo({
      model,
      phase: 'opening',
      moverCpBefore: 0,
      timePressure: false,
      maiaProfile: 'sparring'
    })
    const spVuln = computeEffectiveMaiaQueryElo({
      model,
      phase: 'middlegame',
      moverCpBefore: 240,
      timePressure: true,
      maiaProfile: 'sparring'
    })
    const calVuln = computeEffectiveMaiaQueryElo({
      model,
      phase: 'middlegame',
      moverCpBefore: 240,
      timePressure: true,
      maiaProfile: 'calibrated'
    })

    expect(spCalm.queryElo).toBe(1850)
    expect(spVuln.fragility).toBeGreaterThan(0.7)
    expect(spVuln.queryElo).toBeLessThan(spCalm.queryElo)
    expect(spVuln.queryElo).toBeLessThanOrEqual(1550)
    expect(calVuln.queryElo).toBe(1850)
    expect(calVuln.fragility).toBe(0)
  })
})
