import { describe, expect, it } from 'vitest'
import { extractMistakePuzzles, isPuzzleDue, sortPuzzlesForTraining, updateSrsEntry } from './mistakeTrainer'
import type { FullGameAnalysis } from './analysis'
import type { Game } from '../types'

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

function makeGame(id: string): Game {
  return {
    id,
    tournamentId: null,
    white: 'Estrada Cortes, Victoria',
    black: 'Rival One',
    event: 'Sudamericano U10F',
    site: 'Test',
    date: '2026.11.01',
    result: '0-1',
    round: '3',
    pgn: '[White "Estrada Cortes, Victoria"]\n[Black "Rival One"]\n\n1. e4 e5 0-1',
    source: 'pgn',
    lichessId: null,
    lichessUrl: null,
    importedAt: '2026-11-01T00:00:00Z'
  }
}

function makeAnalysisWithBlunder(): FullGameAnalysis {
  const fillers = Array.from({ length: 12 }, (_, idx) => ({
    ply: idx + 1,
    moveNumber: Math.floor(idx / 2) + 1,
    san: idx % 2 === 0 ? 'e4' : 'e5',
    uci: idx % 2 === 0 ? 'e2e4' : 'e7e5',
    color: (idx % 2 === 0 ? 'w' : 'b') as 'w' | 'b',
    fenBefore: START_FEN,
    fenAfter: START_FEN,
    scoreBeforeWhite: 20,
    scoreAfterWhite: 20,
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    centipawnLoss: 5,
    winPercentDrop: 0.5,
    classification: 'good' as const
  }))

  fillers[4] = {
    ...fillers[4],
    ply: 5,
    moveNumber: 3,
    san: 'Qh5',
    uci: 'd1h5',
    color: 'w',
    bestMoveUci: 'f1c4',
    bestMoveSan: 'Bc4',
    centipawnLoss: 340,
    winPercentDrop: 28.5,
    classification: 'blunder' as unknown as 'good'
  }

  return {
    moves: fillers,
    whiteAccuracy: 70,
    blackAccuracy: 82,
    whiteAcpl: 120,
    blackAcpl: 60,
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

describe('mistakeTrainer', () => {
  it('extracts player blunders/mistakes with valid bestMoveUci and skips opponent errors', () => {
    const player = { name: 'Estrada Cortes, Victoria', normalizedName: 'estrada cortes victoria' }
    const g = makeGame('g1')
    const map = new Map([['g1', { depth: 12, analyzedAt: '2026-11-01', analysis: makeAnalysisWithBlunder() }]])
    const puzzles = extractMistakePuzzles(player, [g], map)
    expect(puzzles).toHaveLength(1)
    expect(puzzles[0].bestMoveUci).toBe('f1c4')
    expect(puzzles[0].playedSan).toBe('Qh5')
    expect(puzzles[0].classification).toBe('blunder')
  })

  it('advances SRS box on solve and resets to 0 on fail', () => {
    const now = new Date('2026-12-02T12:00:00Z')
    const e1 = updateSrsEntry(undefined, true, now)
    expect(e1.box).toBe(1)
    expect(isPuzzleDue(e1, now)).toBe(false)
    const nextDay = new Date('2026-12-03T12:01:00Z')
    expect(isPuzzleDue(e1, nextDay)).toBe(true)

    const eFail = updateSrsEntry(e1, false, nextDay)
    expect(eFail.box).toBe(0)
    expect(eFail.streak).toBe(0)
    expect(isPuzzleDue(eFail, nextDay)).toBe(true)
  })

  it('prioritizes failed due puzzles ahead of future scheduled ones', () => {
    const now = new Date('2026-12-02T12:00:00Z')
    const p1 = {
      id: 'g1:5',
      gameId: 'g1',
      event: null,
      date: null,
      opponent: 'A',
      side: 'w' as const,
      ply: 5,
      moveNumber: 3,
      fen: START_FEN,
      playedSan: 'Qh5',
      playedUci: 'd1h5',
      bestMoveUci: 'f1c4',
      bestMoveSan: 'Bc4',
      classification: 'blunder' as const,
      centipawnLoss: 300,
      winPercentDrop: 25,
      scoreBeforeWhite: 20,
      scoreAfterWhite: -280
    }
    const p2 = { ...p1, id: 'g2:7' }
    const srs = {
      'g1:5': updateSrsEntry(undefined, true, now), // scheduled tomorrow
      'g2:7': updateSrsEntry(undefined, false, now) // failed, due now
    }
    const ordered = sortPuzzlesForTraining([p1, p2], srs, now)
    expect(ordered[0].id).toBe('g2:7')
  })
})
