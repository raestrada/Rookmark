import { describe, expect, it } from 'vitest'
import type { MoveAnalysis } from '../types'
import {
  MAIA_LENS_ELO_GRID,
  classifyHumanMoveTags,
  computePlayerCompetitiveProcess,
  computeTrimmedAcpl85,
  estimateCeilingEloFromTrim85,
  estimateMaiaEloFromLogLikelihood,
  maiaBlitzToOtbElo
} from './humanLens'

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
    expect(estimateCeilingEloFromTrim85(80, 1500)).toBe(1500)
  })

  it('detects advantage generation, conversion, let-slip games, and blunder anatomy', () => {
    const game1Moves: MoveAnalysis[] = [
      makeMove({ ply: 12, color: 'w', scoreBeforeWhite: 180, scoreAfterWhite: 190, centipawnLoss: 0, winPercentDrop: 0, classification: 'best' }),
      makeMove({ ply: 14, color: 'w', scoreBeforeWhite: 240, scoreAfterWhite: -300, centipawnLoss: 540, winPercentDrop: 40, classification: 'blunder', phase: 'middlegame' })
    ]
    const game2Moves: MoveAnalysis[] = [
      makeMove({ ply: 10, color: 'w', scoreBeforeWhite: 160, scoreAfterWhite: 320, centipawnLoss: 0, winPercentDrop: 0, classification: 'best' }),
      makeMove({ ply: 40, color: 'w', scoreBeforeWhite: 40, scoreAfterWhite: -250, centipawnLoss: 290, winPercentDrop: 22, classification: 'blunder', phase: 'endgame' })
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
})
