import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import type { MoveAnalysis } from '../types'
import {
  MAIA_LENS_ELO_GRID,
  analyzeGameHumanLens,
  classifyHumanMoveTags,
  classifyPracticalMoveVerdict,
  computePlayerCompetitiveProcess,
  computeTrimmedAcpl85,
  estimateCeilingEloFromTrim85,
  estimateMaiaEloFromLogLikelihood,
  maiaBlitzToOtbElo,
  type HumanGameLens
} from './humanLens'
import type { FullGameAnalysis } from './analysis'
import type { MaiaEvaluation } from './maiaEngine'

function makeMove(overrides: Partial<MoveAnalysis>): MoveAnalysis {
  return {
    ply: 10,
    moveNumber: 5,
    color: 'w',
    san: 'Nf3',
    uci: 'g1f3',
    fenBefore: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1',
    fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 1',
    scoreBeforeWhite: 20,
    scoreAfterWhite: 20,
    bestMoveUci: 'g1f3',
    bestMoveSan: 'Nf3',
    centipawnLoss: 5,
    winPercentDrop: 0.5,
    classification: 'good',
    phase: 'middlegame',
    ...overrides
  }
}

describe('humanLens', () => {
  it('computes trimmed ACPL 85% and calibrated ceiling Elo without inflation', () => {
    const cpls = [0, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 450, 600]
    const trim = computeTrimmedAcpl85(cpls)
    // 14 moves -> keep floor(14 * 0.85) = 11 cleanest moves
    expect(trim).toBeCloseTo((0 + 0 + 2 + 4 + 6 + 8 + 10 + 12 + 14 + 16 + 18) / 11, 1)

    const ceil = estimateCeilingEloFromTrim85(15.4, 1430)
    expect(ceil).toBeGreaterThan(1650)
    expect(ceil).toBeLessThan(1850)
    expect(estimateCeilingEloFromTrim85(10, 1600)).toBe(1946)
    expect(estimateCeilingEloFromTrim85(80, 1500)).toBe(1500)
    expect(computeTrimmedAcpl85([0, 0, 0])).toBeNull()
  })

  it('detects advantage generation, conversion, let-slip games, and blunder anatomy', () => {
    const game1Moves: MoveAnalysis[] = [
      makeMove({
        ply: 12,
        color: 'w',
        scoreBeforeWhite: 180,
        scoreAfterWhite: 190,
        centipawnLoss: 0,
        winPercentDrop: 0,
        classification: 'best'
      }),
      makeMove({
        ply: 14,
        color: 'w',
        scoreBeforeWhite: 240,
        scoreAfterWhite: -300,
        centipawnLoss: 540,
        winPercentDrop: 40,
        classification: 'blunder',
        phase: 'middlegame'
      })
    ]
    const game2Moves: MoveAnalysis[] = [
      makeMove({
        ply: 10,
        color: 'w',
        scoreBeforeWhite: 160,
        scoreAfterWhite: 320,
        centipawnLoss: 0,
        winPercentDrop: 0,
        classification: 'best'
      }),
      makeMove({
        ply: 40,
        color: 'w',
        scoreBeforeWhite: 40,
        scoreAfterWhite: -250,
        centipawnLoss: 290,
        winPercentDrop: 22,
        classification: 'blunder',
        phase: 'endgame'
      })
    ]

    const proc = computePlayerCompetitiveProcess(
      [
        { side: 'w', outcome: 'loss', acpl: 90, moves: game1Moves },
        { side: 'w', outcome: 'win', acpl: 30, moves: game2Moves }
      ],
      1420
    )

    expect(proc.advantagedGames).toBe(2)
    expect(proc.advantageRate).toBe(100)
    expect(proc.convertedWins).toBe(1)
    expect(proc.conversionRate).toBe(50)
    expect(proc.letSlipGames).toBe(1)
    expect(proc.blunderAnatomy.total).toBe(2)
    expect(proc.blunderAnatomy.byPhase.middlegame).toBe(1)
    expect(proc.blunderAnatomy.byPhase.endgame).toBe(1)
    expect(proc.blunderAnatomy.byContext.winning).toBe(1)
    expect(proc.blunderAnatomy.byContext.equal).toBe(1)
    expect(proc.coachDiagnosisEs).toBeTruthy()
  })

  it('estimates Maia MLE Elo smoothly with prior and detects top saturation', () => {
    // Peak clearly around 1600 on MAIA_LENS_ELO_GRID = [800, 1200, 1600, 2000, 2450]
    const llMid = [-790, -730, -712, -725, -788]
    const estMid = estimateMaiaEloFromLogLikelihood(llMid, 500, MAIA_LENS_ELO_GRID)
    expect(estMid.maiaElo).toBeGreaterThan(1500)
    expect(estMid.maiaElo).toBeLessThan(1750)
    expect(estMid.saturatedTop).toBe(false)

    // Monotonically rising log-likelihood -> saturates at top
    const llTop = [-500, -450, -400, -340, -300]
    const estTop = estimateMaiaEloFromLogLikelihood(llTop, 250, MAIA_LENS_ELO_GRID)
    expect(estTop.maiaElo).toBeGreaterThanOrEqual(2360)
    expect(estTop.saturatedTop).toBe(true)

    expect(maiaBlitzToOtbElo(1634, 'standard')).toBeCloseTo(1395, -1)
    expect(maiaBlitzToOtbElo(1918, 'standard')).toBeCloseTo(1610, -1)
    expect(maiaBlitzToOtbElo(1634, 'blitz')).toBeLessThan(1500)
  })

  it('classifies mature, creative, and practical venom moves accurately', () => {
    const tags = classifyHumanMoveTags({
      winPercentDrop: 0.0,
      scoreBeforeWhite: 40,
      probAt1200: 0.03,
      probAt2450: 0.24,
      practicalVenom: 15.5
    })
    expect(tags).toEqual(expect.arrayContaining(['mature', 'creative', 'venom']))

    const blunderTags = classifyHumanMoveTags({
      winPercentDrop: 25.0,
      scoreBeforeWhite: 40,
      probAt1200: 0.02,
      probAt2450: 0.4,
      practicalVenom: 20
    })
    expect(blunderTags).toHaveLength(0)
  })

  it('classifies practical rescues, anti-prep exits, and missed handbrakes in Phase 2', () => {
    const rescue = classifyPracticalMoveVerdict({
      ply: 22,
      color: 'w',
      san: 'Ne4',
      classification: 'inaccuracy',
      bestMoveSan: 'Rd1',
      scoreBeforeWhite: 20,
      scoreAfterWhite: -15,
      centipawnLoss: 35,
      winPercentDrop: 4.2,
      probAt1600: 0.28,
      humanWinPctAfter: 59.5,
      humanWinDelta: 2.0,
      practicalVenom: 11.4,
      exitedOpponentBook: false
    })
    expect(rescue.verdict).toBe('practical_rescue')
    expect(rescue.reasonEs).toContain('Buena decisión práctica')

    const antiPrep = classifyPracticalMoveVerdict({
      ply: 10,
      color: 'w',
      san: 'c3',
      classification: 'inaccuracy',
      bestMoveSan: 'Nc3',
      scoreBeforeWhite: 30,
      scoreAfterWhite: 0,
      centipawnLoss: 30,
      winPercentDrop: 2.8,
      probAt1600: 0.06,
      humanWinPctAfter: 51,
      humanWinDelta: -0.5,
      practicalVenom: 1.0,
      exitedOpponentBook: true
    })
    expect(antiPrep.verdict).toBe('anti_prep_exit')

    const handbrake = classifyPracticalMoveVerdict({
      ply: 30,
      color: 'w',
      san: 'Qh6',
      classification: 'mistake',
      bestMoveSan: 'Qd6',
      scoreBeforeWhite: 240,
      scoreAfterWhite: 30,
      centipawnLoss: 210,
      winPercentDrop: 18.0,
      probAt1600: 0.15,
      humanWinPctAfter: 52,
      humanWinDelta: -18,
      practicalVenom: 0,
      exitedOpponentBook: false
    })
    expect(handbrake.verdict).toBe('missed_handbrake')
    expect(handbrake.reasonEs).toContain('Qd6')
  })

  it('computes Phase 2 practicalAccuracy and verdict counts during analyzeGameHumanLens', async () => {
    const fenBefore = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const fenAfter = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
    const full: FullGameAnalysis = {
      moves: [
        makeMove({
          ply: 10,
          color: 'w',
          san: 'e4',
          uci: 'e7e5',
          bestMoveUci: 'e7e5',
          fenBefore,
          fenAfter,
          scoreBeforeWhite: 10,
          scoreAfterWhite: -30,
          centipawnLoss: 40,
          winPercentDrop: 4.5,
          classification: 'inaccuracy'
        })
      ],
      whiteAccuracy: 70,
      blackAccuracy: 80,
      whiteAcpl: 40,
      blackAcpl: 20,
      whiteBlunders: 0,
      blackBlunders: 0,
      whiteMistakes: 0,
      blackMistakes: 0,
      whiteInaccuracies: 1,
      blackInaccuracies: 0,
      keyMoment: null,
      depth: 12
    }

    const mockMaia = {
      evaluateBatch: async (items: Array<{ fen: string }>): Promise<MaiaEvaluation[]> =>
        items.map((item) => ({
          moves: [{ index: 0, uci: 'e7e5', san: 'e5', from: 'e7', to: 'e5', prob: 0.35 }],
          wdlWhite:
            item.fen === fenAfter
              ? { whiteWin: 0.56, draw: 0.16, blackWin: 0.28 } // 64% human white score vs ~47% SF
              : { whiteWin: 0.45, draw: 0.2, blackWin: 0.35 }
        }))
    }

    const lens = await analyzeGameHumanLens(mockMaia, full, { bookPlies: 6 })
    expect(lens.version).toBe(5)
    expect(lens.white.practicalRescues).toBe(1)
    expect(lens.white.practicalAccuracy).not.toBeNull()
    expect(lens.white.practicalAccuracy!).toBeGreaterThan(80)
    expect(lens.moves[0].practicalVerdict).toBe('practical_rescue')
    expect(lens.moves[0].bestMoveProb1600).toBeCloseTo(0.35, 2)
    expect(lens.moves[0].humanWinPctBefore).not.toBeNull()
    expect(lens.moves[0].humanWinPctAfter).not.toBeNull()
    expect(lens.moves[0].humanWinDelta).not.toBeNull()
  })

  it('computes continuous humanWinPct and normalized policy entropy across high-advantage moves', async () => {
    const fenBefore = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const fenAfter = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
    const full: FullGameAnalysis = {
      moves: [
        makeMove({
          ply: 12,
          color: 'w',
          san: 'e4',
          uci: 'e7e5',
          bestMoveUci: 'e7e5',
          fenBefore,
          fenAfter,
          scoreBeforeWhite: 620,
          scoreAfterWhite: 640,
          centipawnLoss: 0,
          winPercentDrop: 0,
          classification: 'best'
        })
      ],
      whiteAccuracy: 95,
      blackAccuracy: 70,
      whiteAcpl: 10,
      blackAcpl: 80,
      whiteBlunders: 0,
      blackBlunders: 1,
      whiteMistakes: 0,
      blackMistakes: 0,
      whiteInaccuracies: 0,
      blackInaccuracies: 0,
      keyMoment: null,
      depth: 12
    }

    const mockMaia = {
      evaluateBatch: async (items: Array<{ fen: string; eloSelf: number }>): Promise<MaiaEvaluation[]> =>
        items.map((item) => ({
          moves: [
            { index: 0, uci: 'e7e5', san: 'e5', from: 'e7', to: 'e5', prob: 0.7 },
            { index: 1, uci: 'c7c5', san: 'c5', from: 'c7', to: 'c5', prob: 0.3 }
          ],
          wdlWhite:
            item.fen === fenAfter
              ? { whiteWin: 0.85, draw: 0.1, blackWin: 0.05 }
              : { whiteWin: item.eloSelf >= 2000 ? 0.82 : 0.76, draw: 0.12, blackWin: 0.12 }
        }))
    }

    const lens = await analyzeGameHumanLens(mockMaia, full, { bookPlies: 6, whiteOpponentMaiaElo: 1800 })
    const ins = lens.moves[0]
    expect(ins.policyEntropy1600).toBeGreaterThan(0.8)
    expect(ins.policyEntropy1600).toBeLessThanOrEqual(1)
    expect(ins.humanWinPctBefore).toBeCloseTo(85, 0)
    expect(ins.humanWinPctAfter).toBeCloseTo(90, 0)
    expect(ins.bestMoveProb1600).toBeCloseTo(0.7, 2)
  })

  it('emits partial checkpoints and resumes without re-evaluating completed moves', async () => {
    const chess = new Chess()
    const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6']
    const moves: MoveAnalysis[] = sans.map((san, index) => {
      const fenBefore = chess.fen()
      const played = chess.move(san)
      const fenAfter = chess.fen()
      const uci = `${played.from}${played.to}${played.promotion ?? ''}`
      return makeMove({
        ply: 9 + index,
        moveNumber: 5 + Math.floor(index / 2),
        color: index % 2 === 0 ? 'w' : 'b',
        san: played.san,
        uci,
        fenBefore,
        fenAfter,
        bestMoveUci: uci,
        bestMoveSan: played.san,
        scoreBeforeWhite: 20,
        scoreAfterWhite: 10,
        centipawnLoss: 10,
        winPercentDrop: 1,
        classification: 'good'
      })
    })
    const full: FullGameAnalysis = {
      moves,
      whiteAccuracy: 80,
      blackAccuracy: 80,
      whiteAcpl: 20,
      blackAcpl: 20,
      whiteBlunders: 0,
      blackBlunders: 0,
      whiteMistakes: 0,
      blackMistakes: 0,
      whiteInaccuracies: 0,
      blackInaccuracies: 0,
      keyMoment: null,
      depth: 12
    }
    const evaluatedFens = new Set<string>()
    const mockMaia = {
      evaluateBatch: async (items: Array<{ fen: string }>): Promise<MaiaEvaluation[]> => {
        for (const item of items) evaluatedFens.add(item.fen)
        return items.map((item) => {
          const position = new Chess(item.fen)
          const legal = position.moves({ verbose: true })
          return {
            moves: legal.map((m, index) => ({
              index,
              uci: `${m.from}${m.to}${m.promotion ?? ''}`,
              san: m.san,
              from: m.from,
              to: m.to,
              prob: index === 0 ? 0.5 : 0.5 / Math.max(1, legal.length - 1)
            })),
            wdlWhite: { whiteWin: 0.45, draw: 0.2, blackWin: 0.35 }
          }
        })
      }
    }

    let stop = false
    let partial: HumanGameLens | null = null
    await expect(
      analyzeGameHumanLens(mockMaia, full, {
        moveChunkSize: 2,
        shouldStop: () => stop,
        onPartial: async (lens) => {
          if (partial) return
          partial = lens
          stop = true
        }
      })
    ).rejects.toThrow('human-lens-stopped')

    expect(partial).not.toBeNull()
    expect(partial!.complete).toBe(false)
    expect(partial!.moves).toHaveLength(2)
    expect(partial!.progress).toEqual({ movesDone: 2, movesTotal: moves.length })
    expect(partial!.resumeKey).toBeTruthy()

    evaluatedFens.clear()
    const resumed = await analyzeGameHumanLens(mockMaia, full, {
      moveChunkSize: 2,
      previousLens: partial!
    })
    expect(resumed.complete).toBe(true)
    expect(resumed.moves).toHaveLength(moves.length)
    expect(resumed.progress).toEqual({ movesDone: moves.length, movesTotal: moves.length })
    // Completed moves are skipped; only the boundary FEN shared with the next move may be re-evaluated.
    expect(evaluatedFens.has(moves[0].fenBefore)).toBe(false)
    expect(evaluatedFens.size).toBeLessThan(moves.length + 1)
  })
})
