import { describe, expect, it } from 'vitest'
import {
  buildExercisePlan,
  createExerciseProgress,
  extractExercises,
  extractLibraryExercises,
  recordExerciseResult
} from './exercisePlan'
import type { FullGameAnalysis } from './analysis'
import type { FollowedPlayer, Game, MoveAnalysis } from '../types'

const player = {
  name: 'Test Player',
  normalizedName: 'test player'
} as Pick<FollowedPlayer, 'name' | 'normalizedName'>

const game = {
  id: 'g1',
  white: 'Test Player',
  black: 'Opponent',
  result: '1-0',
  event: 'Test Open',
  date: '2026-01-01',
  pgn: '',
  source: 'pgn',
  importedAt: '2026-01-01T00:00:00Z',
  timeControl: 'standard'
} as Game

function move(overrides: Partial<MoveAnalysis>): MoveAnalysis {
  return {
    ply: 1,
    moveNumber: 1,
    color: 'w',
    san: 'e4',
    uci: 'e2e4',
    fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    scoreBeforeWhite: 0,
    scoreAfterWhite: 0,
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    centipawnLoss: 0,
    winPercentDrop: 0,
    classification: 'best',
    phase: 'opening',
    ...overrides
  }
}

const analysis = {
  moves: [
    move({
      ply: 5,
      moveNumber: 3,
      color: 'w',
      san: 'd4',
      uci: 'd2d4',
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      classification: 'mistake',
      phase: 'opening',
      winPercentDrop: 25,
      centipawnLoss: 220
    }),
    move({
      ply: 30,
      moveNumber: 15,
      color: 'w',
      san: 'Nf5',
      uci: 'e3f5',
      bestMoveUci: 'e3f5',
      classification: 'best',
      phase: 'middlegame',
      scoreBeforeWhite: 120
    }),
    move({
      ply: 90,
      moveNumber: 45,
      color: 'w',
      san: 'Kf2',
      uci: 'g1f2',
      bestMoveUci: 'g1h1',
      bestMoveSan: 'Kh1',
      classification: 'blunder',
      phase: 'endgame',
      winPercentDrop: 35,
      centipawnLoss: 400
    }),
    move({
      ply: 40,
      moveNumber: 20,
      color: 'w',
      san: 'Re1',
      uci: 'f1e1',
      bestMoveUci: 'f1e1',
      classification: 'best',
      phase: 'middlegame',
      scoreBeforeWhite: 40
    })
  ],
  opening: { eco: 'C50', name: 'Italian Game', family: 'open', matchedPlies: 6 },
  phaseTransitions: { middlegamePly: 13, endgamePly: 80 }
} as unknown as FullGameAnalysis

describe('exercise plan', () => {
  it('extracts weaknesses and strengths from analyzed games', () => {
    const exercises = extractExercises(
      player,
      [game],
      new Map([['g1', { depth: 12, analyzedAt: '2026-01-01T00:00:00Z', analysis }]])
    )
    expect(exercises.length).toBe(4)
    expect(exercises.some((exercise) => exercise.category === 'opening' && exercise.kind === 'weakness')).toBe(true)
    expect(exercises.some((exercise) => exercise.category === 'middlegame' && exercise.kind === 'strength')).toBe(true)
    expect(exercises.some((exercise) => exercise.category === 'endgame' && exercise.kind === 'weakness')).toBe(true)
    expect(exercises.every((exercise) => exercise.fen && exercise.bestMoveUci)).toBe(true)
  })

  it('extracts library exercises from other games', () => {
    const library = extractLibraryExercises(
      [game],
      new Map([['g1', { depth: 12, analyzedAt: '2026-01-01T00:00:00Z', analysis }]])
    )
    expect(library.length).toBeGreaterThan(0)
    expect(library.every((exercise) => exercise.source === 'library')).toBe(true)
    expect(library.every((exercise) => exercise.id.startsWith('library:'))).toBe(true)
  })

  it('builds a balanced plan across phases and kinds', () => {
    const exercises = extractExercises(
      player,
      [game],
      new Map([['g1', { depth: 12, analyzedAt: '2026-01-01T00:00:00Z', analysis }]])
    )
    const progress = createExerciseProgress()
    const plan = buildExercisePlan(exercises, progress, 4)
    expect(plan).toHaveLength(4)
    expect(new Set(plan.map((exercise) => exercise.category)).size).toBeGreaterThanOrEqual(2)
    expect(plan.some((exercise) => exercise.kind === 'weakness')).toBe(true)
    expect(plan.some((exercise) => exercise.kind === 'strength')).toBe(true)
  })

  it('updates spaced repetition progress and difficulty', () => {
    const exercises = extractExercises(
      player,
      [game],
      new Map([['g1', { depth: 12, analyzedAt: '2026-01-01T00:00:00Z', analysis }]])
    )
    const progress = createExerciseProgress()
    const next = recordExerciseResult(progress, exercises[0], true)
    expect(next.entries[exercises[0].id]?.solved).toBe(1)
    expect(next.category[exercises[0].category].attempts).toBe(1)
    expect(next.category[exercises[0].category].solved).toBe(1)
    expect(next.difficulty).toBeGreaterThan(progress.difficulty)
  })
})
