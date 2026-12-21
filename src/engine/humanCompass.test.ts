import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import type { EngineEvaluation, FollowedPlayer, Game, MoveAnalysis } from '../types'
import type { FullGameAnalysis } from './analysis'
import type { MaiaEvaluation } from './maiaEngine'
import { maiaBlitzToOtbElo } from './humanLens'
import {
  buildCompassActorFromDbPlayer,
  buildManualCompassActor,
  evaluateHumanCompassPosition,
  otbToMaiaBlitzElo
} from './humanCompass'
import { normalizeFenKey } from './positionSearch'

function makeMaiaEval(
  fen: string,
  moveProbMap: Record<string, number>,
  wdlWhite: { whiteWin: number; draw: number; blackWin: number }
): MaiaEvaluation {
  const chess = new Chess(fen)
  const legal = chess.moves({ verbose: true })
  const assigned = legal.map((m, idx) => {
    const uci = `${m.from}${m.to}${m.promotion ?? ''}`
    return {
      index: idx,
      uci,
      san: m.san,
      from: m.from,
      to: m.to,
      prob: moveProbMap[uci] ?? 0.01
    }
  })
  const sum = assigned.reduce((s, m) => s + m.prob, 0) || 1
  return {
    moves: assigned.map((m) => ({ ...m, prob: m.prob / sum })).sort((a, b) => b.prob - a.prob),
    wdlWhite
  }
}

function makePlayer(name = 'Estrada, Victoria'): FollowedPlayer {
  return {
    id: 'p1',
    fideId: '3490440',
    name,
    normalizedName: name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
    federation: 'CHI',
    title: null,
    sex: 'F',
    birthYear: 2017,
    club: null,
    note: null,
    followedAt: '2026-12-20',
    tournamentsCount: 2,
    averageScore: null,
    averageScorePercent: null,
    latestTournament: null
  }
}

function makeMockAnalysis(moves: MoveAnalysis[]): FullGameAnalysis {
  return {
    moves,
    whiteAccuracy: 80,
    blackAccuracy: 78,
    whiteAcpl: 45,
    blackAcpl: 50,
    whiteBlunders: 1,
    blackBlunders: 0,
    whiteMistakes: 0,
    blackMistakes: 0,
    whiteInaccuracies: 0,
    blackInaccuracies: 0,
    keyMoment: null,
    depth: 12
  }
}

describe('humanCompass', () => {
  it('inverts maiaBlitzToOtbElo consistently across time controls', () => {
    for (const tc of ['standard', 'rapid', 'blitz'] as const) {
      const otb = 1450
      const maia = otbToMaiaBlitzElo(otb, tc)
      const back = maiaBlitzToOtbElo(maia, tc)
      expect(Math.abs(back - otb)).toBeLessThanOrEqual(10)
    }
    expect(otbToMaiaBlitzElo(300, 'standard')).toBe(600)
    expect(otbToMaiaBlitzElo(2900, 'standard')).toBe(2600)
  })

  it('builds DB actor profiles with transposition-safe book index and conversion handbrake flag', () => {
    const player = makePlayer('Test Player')
    const g1: Game = {
      id: 'g1',
      tournamentId: null,
      white: 'Test Player',
      black: 'Rival One',
      event: null,
      site: null,
      date: '2026-12-01',
      result: '0-1',
      round: null,
      pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 0-1',
      source: 'pgn',
      lichessId: null,
      lichessUrl: null,
      importedAt: '2026-12-01',
      timeControl: 'standard'
    }
    const g2: Game = { ...g1, id: 'g2', result: '1/2-1/2' }
    const mv = (ply: number, before: number, after: number, cls: MoveAnalysis['classification']): MoveAnalysis => ({
      ply,
      moveNumber: Math.ceil(ply / 2),
      color: 'w',
      san: 'e4',
      uci: 'e2e4',
      fenBefore: new Chess().fen(),
      fenAfter: new Chess().fen(),
      scoreBeforeWhite: before,
      scoreAfterWhite: after,
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      centipawnLoss: cls === 'blunder' ? 400 : 0,
      winPercentDrop: cls === 'blunder' ? 30 : 0,
      classification: cls,
      phase: 'middlegame'
    })
    const padMoves = (critical: MoveAnalysis): MoveAnalysis[] => [
      mv(1, 20, 20, 'good'),
      mv(2, 20, 20, 'good'),
      mv(3, 20, 20, 'good'),
      mv(4, 20, 20, 'good'),
      mv(5, 20, 20, 'good'),
      mv(6, 20, 20, 'good'),
      mv(7, 20, 20, 'good'),
      mv(8, 20, 20, 'good'),
      critical
    ]
    const analyses = new Map([
      ['g1', { depth: 12, analyzedAt: '2026-12-01', analysis: makeMockAnalysis(padMoves(mv(10, 220, -250, 'blunder'))) }],
      ['g2', { depth: 12, analyzedAt: '2026-12-01', analysis: makeMockAnalysis(padMoves(mv(10, 230, 50, 'inaccuracy'))) }]
    ])

    const actor = buildCompassActorFromDbPlayer({
      player,
      games: [g1, g2],
      analyses,
      fide: null,
      colorFilter: 'w'
    })

    expect(actor.mode).toBe('db')
    expect(actor.needsConversionBrake).toBe(true)
    expect(actor.bookPositionsCount).toBeGreaterThan(0)
    // Start position e4 recorded with 2 games and 25% score (0 + 0.5) / 2
    const startFenKey = normalizeFenKey(new Chess().fen())
    const e4Stat = actor.bookIndex.get(startFenKey)?.find((m) => m.san === 'e4')
    expect(e4Stat?.games).toBe(2)
    expect(e4Stat?.scorePercent).toBe(25)
  })

  it('promotes a sound venomous move over a fragile drawish #1 engine move, and never promotes blunders', async () => {
    const startFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'
    const sfEval: EngineEvaluation = {
      depth: 16,
      bestMove: 'f1b5',
      lines: [
        // #1: +0.30, fragile follow-up (d2d4 only 6%), drawish 42% draw
        { multipv: 1, depth: 16, scoreType: 'cp', score: 30, pv: ['f1b5', 'a7a6', 'b5a4'] },
        // #2: +0.10, venomous 68% human win, low draw, opponent defense rare (5%)
        { multipv: 2, depth: 16, scoreType: 'cp', score: 10, pv: ['f1c4', 'f8c5', 'c2c3'] },
        // #3: -3.50 blunder -> must stay outside safe corridor
        { multipv: 3, depth: 16, scoreType: 'cp', score: -350, pv: ['f3e5', 'c6e5', 'd2d4'] }
      ]
    }

    const mockMaia = {
      evaluateBatch: async (items: Array<{ fen: string; eloSelf: number; eloOppo: number }>) => {
        return items.map((item) => {
          // Root
          if (item.fen === startFen) {
            return makeMaiaEval(
              item.fen,
              { f1b5: 0.2, f1c4: 0.35, f3e5: 0.02 },
              { whiteWin: 0.35, draw: 0.35, blackWin: 0.3 }
            )
          }
          // Follow-up after Bb5 a6: Ba4 rare/fragile!
          if (item.fen.includes('p1n5/1B')) {
            return makeMaiaEval(
              item.fen,
              { b5a4: 0.04, b5c6: 1.50 },
              { whiteWin: 0.32, draw: 0.42, blackWin: 0.26 }
            )
          }
          // After Bb5 (f1b5): drawish
          if (item.fen.includes('1B2p3')) {
            return makeMaiaEval(
              item.fen,
              { a7a6: 1.5 },
              { whiteWin: 0.30, draw: 0.44, blackWin: 0.26 }
            )
          }
          // After Bc4 (f1c4): venomous!
          if (item.fen.includes('2B1P3') || item.fen.includes('Bc4')) {
            return makeMaiaEval(
              item.fen,
              { f8c5: 0.05 },
              { whiteWin: 0.66, draw: 0.14, blackWin: 0.20 }
            )
          }
          // After Nxe5 blunder: even if fake high wdl, safe corridor must keep it below!
          if (item.fen.includes('4N3')) {
            return makeMaiaEval(
              item.fen,
              { c6e5: 0.01 },
              { whiteWin: 0.90, draw: 0.05, blackWin: 0.05 }
            )
          }
          // Default (after Bc4 Bc5 -> c3 easy follow-up)
          return makeMaiaEval(
            item.fen,
            { c2c3: 0.55 },
            { whiteWin: 0.62, draw: 0.16, blackWin: 0.22 }
          )
        })
      }
    }

    const mover = buildManualCompassActor({ name: 'Victoria', targetOtbElo: 1450 })
    const defender = buildManualCompassActor({ name: 'Rival 1600', targetOtbElo: 1600 })

    const res = await evaluateHumanCompassPosition({
      fen: startFen,
      ply: 4,
      sfEvaluation: sfEval,
      maia: mockMaia,
      moverProfile: mover,
      defenderProfile: defender,
      intent: 'venom'
    })

    expect(res.candidates[0].san).toBe('Bc4')
    expect(res.candidates[0].badges).toContain('top_practical')
    expect(res.candidates[0].badges).toContain('venom')

    const bb5 = res.candidates.find((c) => c.san === 'Bb5')!
    expect(bb5.badges).toContain('top_engine')
    expect(bb5.isFragile).toBe(true)

    // Blunder was excluded from safe corridor
    expect(res.candidates.find((c) => c.san === 'Nxe5')).toBeUndefined()
  })

  it('boosts out-of-book and weak-line candidates against a DB opponent in anti_prep intent', async () => {
    const startFen = new Chess().fen()
    const startKey = normalizeFenKey(startFen)
    const sfEval: EngineEvaluation = {
      depth: 14,
      bestMove: 'e2e4',
      lines: [
        { multipv: 1, depth: 14, scoreType: 'cp', score: 25, pv: ['e2e4', 'e7e5'] },
        { multipv: 2, depth: 14, scoreType: 'cp', score: 15, pv: ['d2d4', 'd7d5'] },
        { multipv: 3, depth: 14, scoreType: 'cp', score: 10, pv: ['c2c4', 'e7e5'] }
      ]
    }
    const mockMaia = {
      evaluateBatch: async (items: Array<{ fen: string; eloSelf: number; eloOppo: number }>) =>
        items.map((i) =>
          makeMaiaEval(
            i.fen,
            { e2e4: 0.4, d2d4: 0.35, c2c4: 0.08 },
            { whiteWin: 0.36, draw: 0.32, blackWin: 0.32 }
          )
        )
    }

    const mover = buildManualCompassActor({ name: 'Me', targetOtbElo: 1600 })
    const defender = buildManualCompassActor({ name: 'Book Opponent', targetOtbElo: 1600 })
    defender.bookIndex.set(startKey, [
      { san: 'e4', games: 10, scorePercent: 78 }, // pet line
      { san: 'd4', games: 5, scorePercent: 25 } // weak line
    ])
    defender.bookPositionsCount = 1

    const res = await evaluateHumanCompassPosition({
      fen: startFen,
      ply: 0,
      sfEvaluation: sfEval,
      maia: mockMaia,
      moverProfile: mover,
      defenderProfile: defender,
      intent: 'anti_prep'
    })

    const e4 = res.candidates.find((c) => c.san === 'e4')!
    const d4 = res.candidates.find((c) => c.san === 'd4')!
    const c4 = res.candidates.find((c) => c.san === 'c4')!

    expect(e4.bookStatus).toBe('pet_line')
    expect(d4.bookStatus).toBe('weak_line')
    expect(c4.bookStatus).toBe('exits_book')
    expect(res.candidates[0].san).toBe('d4')
  })

  it('activates handbrake recommendation at >= +180 cp for players needing conversion brake', async () => {
    const startFen = new Chess().fen()
    const sfEval: EngineEvaluation = {
      depth: 14,
      bestMove: 'e2e4',
      lines: [
        { multipv: 1, depth: 14, scoreType: 'cp', score: 240, pv: ['e2e4', 'e7e5'] },
        { multipv: 2, depth: 14, scoreType: 'cp', score: 15, pv: ['d2d4', 'd7d5'] } // throws clear lead
      ]
    }
    const mockMaia = {
      evaluateBatch: async (items: Array<{ fen: string; eloSelf: number; eloOppo: number }>) =>
        items.map((i) => makeMaiaEval(i.fen, { e2e4: 0.45 }, { whiteWin: 0.72, draw: 0.16, blackWin: 0.12 }))
    }

    const mover = buildManualCompassActor({ name: 'Victoria', targetOtbElo: 1450 })
    mover.needsConversionBrake = true
    const defender = buildManualCompassActor({ name: 'Opponent', targetOtbElo: 1450 })

    const res = await evaluateHumanCompassPosition({
      fen: startFen,
      ply: 20,
      sfEvaluation: sfEval,
      maia: mockMaia,
      moverProfile: mover,
      defenderProfile: defender,
      intent: 'balanced'
    })

    expect(res.handbrakeRecommended).toBe(true)
    expect(res.candidates[0].san).toBe('e4')
    expect(res.candidates[0].badges).toContain('handbrake')
    // d4 dropped winning lead (< +85 cp) so must not be in safe corridor
    expect(res.candidates.find((c) => c.san === 'd4')?.inSafeCorridor).toBe(false)
  })
})
