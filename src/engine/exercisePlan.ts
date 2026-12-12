import type { FollowedPlayer, Game, GamePhase, MoveAnalysis } from '../types'
import type { FullGameAnalysis } from './analysis'
import { detectPlayerSide } from './playerProfile'
import {
  isPuzzleDue,
  updateSrsEntry,
  type SrsProgressEntry,
  type SrsProgressMap
} from './mistakeTrainer'

export type ExerciseCategory = 'opening' | 'middlegame' | 'endgame'
export type ExerciseKind = 'weakness' | 'strength'

export interface Exercise {
  id: string
  gameId: string
  gameWhite: string
  gameBlack: string
  event: string | null
  date: string | null
  opponent: string
  side: 'w' | 'b'
  ply: number
  moveNumber: number
  fen: string
  playedSan: string
  playedUci: string
  bestMoveUci: string
  bestMoveSan: string | null
  classification: MoveAnalysis['classification']
  centipawnLoss: number
  winPercentDrop: number
  scoreBeforeWhite: number
  category: ExerciseCategory
  kind: ExerciseKind
  difficulty: number
  openingEco: string | null
  openingName: string | null
  phase: GamePhase | null
  brilliant: boolean
  source: 'player' | 'library'
}

export interface ExerciseCategoryProgress {
  attempts: number
  solved: number
  streak: number
}

export interface ExerciseProgress {
  version: 1
  entries: SrsProgressMap
  category: Record<ExerciseCategory, ExerciseCategoryProgress>
  difficulty: number
  updatedAt: string
}

export interface ExerciseCategorySummary {
  category: ExerciseCategory
  total: number
  weaknesses: number
  strengths: number
  due: number
  attempts: number
  solved: number
  accuracy: number | null
}

export interface ExercisePlanSummary {
  categories: ExerciseCategorySummary[]
  total: number
  due: number
  accuracy: number | null
  difficulty: number
}

const CATEGORY_ORDER: ExerciseCategory[] = ['opening', 'middlegame', 'endgame']

function emptyCategoryProgress(): ExerciseCategoryProgress {
  return { attempts: 0, solved: 0, streak: 0 }
}

export function createExerciseProgress(): ExerciseProgress {
  return {
    version: 1,
    entries: {},
    category: {
      opening: emptyCategoryProgress(),
      middlegame: emptyCategoryProgress(),
      endgame: emptyCategoryProgress()
    },
    difficulty: 2,
    updatedAt: new Date().toISOString()
  }
}

export function parseExerciseProgress(raw: string | null): ExerciseProgress {
  if (!raw) return createExerciseProgress()
  try {
    const parsed = JSON.parse(raw) as Partial<ExerciseProgress>
    if (!parsed || typeof parsed !== 'object') return createExerciseProgress()
    const base = createExerciseProgress()
    return {
      version: 1,
      entries: parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : base.entries,
      category: {
        opening: { ...base.category.opening, ...(parsed.category?.opening ?? {}) },
        middlegame: { ...base.category.middlegame, ...(parsed.category?.middlegame ?? {}) },
        endgame: { ...base.category.endgame, ...(parsed.category?.endgame ?? {}) }
      },
      difficulty:
        typeof parsed.difficulty === 'number' && Number.isFinite(parsed.difficulty)
          ? Math.max(1, Math.min(5, parsed.difficulty))
          : base.difficulty,
      updatedAt: parsed.updatedAt ?? base.updatedAt
    }
  } catch {
    return createExerciseProgress()
  }
}

function categoryOf(move: MoveAnalysis): ExerciseCategory {
  if (move.phase === 'opening' || move.phase === 'middlegame' || move.phase === 'endgame') {
    return move.phase
  }
  if (move.ply <= 20) return 'opening'
  if (move.ply >= 80) return 'endgame'
  return 'middlegame'
}

function difficultyFor(move: MoveAnalysis, kind: ExerciseKind): number {
  if (kind === 'weakness') {
    const drop = move.winPercentDrop ?? 0
    return Math.max(1, Math.min(5, 1 + Math.floor(drop / 15)))
  }
  const evalBalance = Math.min(600, Math.abs(move.scoreBeforeWhite ?? 0))
  return Math.max(1, Math.min(5, 1 + Math.floor((600 - evalBalance) / 120)))
}

function strengthRank(exercise: Exercise): number {
  if (exercise.brilliant) return 3
  if (exercise.classification === 'best') return 2
  return 1
}

export function extractExercises(
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>,
  games: Game[],
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>,
  options?: { minWinDrop?: number; maxWeaknessesPerGame?: number; maxStrengthsPerGame?: number }
): Exercise[] {
  const minWinDrop = options?.minWinDrop ?? 10
  const maxWeaknessesPerGame = options?.maxWeaknessesPerGame ?? 3
  const maxStrengthsPerGame = options?.maxStrengthsPerGame ?? 2
  const exercises: Exercise[] = []

  for (const game of games) {
    const analysis = analyses.get(game.id)?.analysis
    if (!analysis?.moves.length) continue
    const side = detectPlayerSide(player, game)
    if (!side) continue
    const opponent = side === 'w' ? game.black : game.white
    const weaknesses: Exercise[] = []
    const strengths: Exercise[] = []

    for (const move of analysis.moves) {
      if (move.color !== side) continue
      if (!move.fenBefore) continue
      const playedUci = move.uci
      const bestMoveUci = move.bestMoveUci ?? (move.classification === 'best' ? playedUci : null)
      if (!bestMoveUci || bestMoveUci.length < 4) continue
      const category = categoryOf(move)
      const opening = analysis.opening ?? null

      const isWeakness =
        (move.classification === 'mistake' || move.classification === 'blunder') &&
        playedUci.slice(0, 4) !== bestMoveUci.slice(0, 4) &&
        ((move.winPercentDrop ?? 0) >= minWinDrop || (move.centipawnLoss ?? 0) >= 120)

      if (isWeakness) {
        weaknesses.push({
          id: `exercise:${game.id}:${move.ply}:weakness`,
          gameId: game.id,
          gameWhite: game.white,
          gameBlack: game.black,
          event: game.event,
          date: game.date,
          opponent,
          side,
          ply: move.ply,
          moveNumber: move.moveNumber,
          fen: move.fenBefore,
          playedSan: move.san,
          playedUci,
          bestMoveUci,
          bestMoveSan: move.bestMoveSan,
          classification: move.classification,
          centipawnLoss: Math.round(move.centipawnLoss ?? 0),
          winPercentDrop: Math.round((move.winPercentDrop ?? 0) * 10) / 10,
          scoreBeforeWhite: move.scoreBeforeWhite ?? 0,
          category,
          kind: 'weakness',
          difficulty: difficultyFor(move, 'weakness'),
          openingEco: opening?.eco ?? null,
          openingName: opening?.name ?? null,
          phase: move.phase ?? null,
          brilliant: move.tags?.includes('brilliant') ?? false,
          source: 'player'
        })
      }

      const isStrength =
        move.ply >= 7 &&
        (move.classification === 'best' ||
          (move.classification === 'good' && (move.secondBestGap ?? 0) >= 120) ||
          (move.tags?.includes('brilliant') ?? false))
      if (isStrength) {
        strengths.push({
          id: `exercise:${game.id}:${move.ply}:strength`,
          gameId: game.id,
          gameWhite: game.white,
          gameBlack: game.black,
          event: game.event,
          date: game.date,
          opponent,
          side,
          ply: move.ply,
          moveNumber: move.moveNumber,
          fen: move.fenBefore,
          playedSan: move.san,
          playedUci,
          bestMoveUci: playedUci,
          bestMoveSan: move.san,
          classification: move.classification,
          centipawnLoss: Math.round(move.centipawnLoss ?? 0),
          winPercentDrop: 0,
          scoreBeforeWhite: move.scoreBeforeWhite ?? 0,
          category,
          kind: 'strength',
          difficulty: difficultyFor(move, 'strength'),
          openingEco: opening?.eco ?? null,
          openingName: opening?.name ?? null,
          phase: move.phase ?? null,
          brilliant: move.tags?.includes('brilliant') ?? false,
          source: 'player'
        })
      }
    }

    weaknesses.sort((a, b) => b.winPercentDrop - a.winPercentDrop || b.difficulty - a.difficulty)
    strengths.sort(
      (a, b) =>
        strengthRank(b) - strengthRank(a) ||
        b.difficulty - a.difficulty ||
        a.moveNumber - b.moveNumber
    )
    exercises.push(...weaknesses.slice(0, maxWeaknessesPerGame))
    exercises.push(...strengths.slice(0, maxStrengthsPerGame))
  }

  return exercises
}

export function extractLibraryExercises(
  games: Game[],
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>,
  options?: { minWinDrop?: number; maxWeaknessesPerGame?: number; maxStrengthsPerGame?: number }
): Exercise[] {
  const minWinDrop = options?.minWinDrop ?? 10
  const maxWeaknessesPerGame = options?.maxWeaknessesPerGame ?? 2
  const maxStrengthsPerGame = options?.maxStrengthsPerGame ?? 2
  const exercises: Exercise[] = []

  for (const game of games) {
    if (!game.white || !game.black || game.white === '?' || game.black === '?') continue
    const analysis = analyses.get(game.id)?.analysis
    if (!analysis?.moves.length) continue
    const weaknesses: Exercise[] = []
    const strengths: Exercise[] = []
    const opening = analysis.opening ?? null

    for (const move of analysis.moves) {
      if (!move.fenBefore) continue
      const side = move.color
      const opponent = side === 'w' ? game.black : game.white
      const playedUci = move.uci
      const bestMoveUci = move.bestMoveUci ?? (move.classification === 'best' ? playedUci : null)
      if (!bestMoveUci || bestMoveUci.length < 4) continue
      const category = categoryOf(move)

      if (
        (move.classification === 'mistake' || move.classification === 'blunder') &&
        playedUci.slice(0, 4) !== bestMoveUci.slice(0, 4) &&
        ((move.winPercentDrop ?? 0) >= minWinDrop || (move.centipawnLoss ?? 0) >= 120)
      ) {
        weaknesses.push({
          id: `library:${game.id}:${move.ply}:weakness:${side}`,
          gameId: game.id,
          gameWhite: game.white,
          gameBlack: game.black,
          event: game.event,
          date: game.date,
          opponent,
          side,
          ply: move.ply,
          moveNumber: move.moveNumber,
          fen: move.fenBefore,
          playedSan: move.san,
          playedUci,
          bestMoveUci,
          bestMoveSan: move.bestMoveSan,
          classification: move.classification,
          centipawnLoss: Math.round(move.centipawnLoss ?? 0),
          winPercentDrop: Math.round((move.winPercentDrop ?? 0) * 10) / 10,
          scoreBeforeWhite: move.scoreBeforeWhite ?? 0,
          category,
          kind: 'weakness',
          difficulty: difficultyFor(move, 'weakness'),
          openingEco: opening?.eco ?? null,
          openingName: opening?.name ?? null,
          phase: move.phase ?? null,
          brilliant: false,
          source: 'library'
        })
      }

      const isStrength =
        move.ply >= 7 &&
        (move.classification === 'best' ||
          (move.classification === 'good' && (move.secondBestGap ?? 0) >= 120) ||
          (move.tags?.includes('brilliant') ?? false))
      if (isStrength) {
        strengths.push({
          id: `library:${game.id}:${move.ply}:strength:${side}`,
          gameId: game.id,
          gameWhite: game.white,
          gameBlack: game.black,
          event: game.event,
          date: game.date,
          opponent,
          side,
          ply: move.ply,
          moveNumber: move.moveNumber,
          fen: move.fenBefore,
          playedSan: move.san,
          playedUci,
          bestMoveUci: playedUci,
          bestMoveSan: move.san,
          classification: move.classification,
          centipawnLoss: Math.round(move.centipawnLoss ?? 0),
          winPercentDrop: 0,
          scoreBeforeWhite: move.scoreBeforeWhite ?? 0,
          category,
          kind: 'strength',
          difficulty: difficultyFor(move, 'strength'),
          openingEco: opening?.eco ?? null,
          openingName: opening?.name ?? null,
          phase: move.phase ?? null,
          brilliant: move.tags?.includes('brilliant') ?? false,
          source: 'library'
        })
      }
    }

    weaknesses.sort((a, b) => b.winPercentDrop - a.winPercentDrop || b.difficulty - a.difficulty)
    strengths.sort((a, b) => strengthRank(b) - strengthRank(a) || b.difficulty - a.difficulty)
    exercises.push(...weaknesses.slice(0, maxWeaknessesPerGame))
    exercises.push(...strengths.slice(0, maxStrengthsPerGame))
  }

  return exercises
}

export function summarizeExercises(
  pool: Exercise[],
  progress: ExerciseProgress,
  now = new Date()
): ExercisePlanSummary {
  const categories = CATEGORY_ORDER.map((category) => {
    const list = pool.filter((exercise) => exercise.category === category)
    const weaknesses = list.filter((exercise) => exercise.kind === 'weakness').length
    const strengths = list.length - weaknesses
    const due = list.filter((exercise) => isPuzzleDue(progress.entries[exercise.id], now)).length
    const stat = progress.category[category]
    return {
      category,
      total: list.length,
      weaknesses,
      strengths,
      due,
      attempts: stat.attempts,
      solved: stat.solved,
      accuracy: stat.attempts > 0 ? stat.solved / stat.attempts : null
    }
  })
  const attempts = categories.reduce((sum, item) => sum + item.attempts, 0)
  const solved = categories.reduce((sum, item) => sum + item.solved, 0)
  return {
    categories,
    total: pool.length,
    due: categories.reduce((sum, item) => sum + item.due, 0),
    accuracy: attempts > 0 ? solved / attempts : null,
    difficulty: progress.difficulty
  }
}

function candidateScore(
  exercise: Exercise,
  progress: ExerciseProgress,
  now: Date
): number {
  const entry = progress.entries[exercise.id]
  const due = isPuzzleDue(entry, now)
  const difficultyPenalty = Math.abs(exercise.difficulty - progress.difficulty)
  let score = 0
  if (due) score += 100
  if (!entry) score += 40
  if (entry?.lastResult === 'failed' && due) score += 30
  if (exercise.source === 'player') score += 24
  score -= difficultyPenalty * 8
  if (exercise.kind === 'weakness') score += exercise.winPercentDrop / 10
  else score += strengthRank(exercise) * 4
  return score
}

function kindQuota(
  category: ExerciseCategory,
  quota: number,
  pool: Exercise[],
  progress: ExerciseProgress
): { weakness: number; strength: number } {
  const list = pool.filter((exercise) => exercise.category === category)
  const weaknesses = list.filter((exercise) => exercise.kind === 'weakness').length
  const strengths = list.length - weaknesses
  if (!weaknesses) return { weakness: 0, strength: quota }
  if (!strengths) return { weakness: quota, strength: 0 }

  const errorShare = weaknesses / Math.max(1, list.length)
  const stat = progress.category[category]
  const accuracy = stat.attempts >= 3 ? stat.solved / Math.max(1, stat.attempts) : null
  let weaknessShare = 0.58 + errorShare * 0.22
  if (accuracy !== null) {
    if (accuracy < 0.6) weaknessShare += 0.12
    else if (accuracy > 0.85) weaknessShare -= 0.12
  }
  weaknessShare = Math.max(0.35, Math.min(0.82, weaknessShare))
  let weakness = Math.max(1, Math.min(quota - 1, Math.round(quota * weaknessShare)))
  let strength = quota - weakness
  if (weakness > weaknesses) {
    strength += weakness - weaknesses
    weakness = weaknesses
  }
  if (strength > strengths) {
    weakness = Math.min(weaknesses, weakness + strength - strengths)
    strength = strengths
  }
  if (quota >= 2 && strengths > 0) {
    strength = Math.max(1, strength)
    weakness = Math.min(weaknesses, Math.max(0, quota - strength))
    strength = Math.min(strengths, quota - weakness)
  }
  return { weakness, strength }
}

export function buildExercisePlan(
  pool: Exercise[],
  progress: ExerciseProgress,
  count = 12,
  excludeIds: Iterable<string> = []
): Exercise[] {
  if (!pool.length) return []
  const now = new Date()
  const excluded = new Set(excludeIds)
  const baseWeights: Record<ExerciseCategory, number> = {
    opening: 0.28,
    middlegame: 0.44,
    endgame: 0.28
  }
  const weights = { ...baseWeights }
  for (const category of CATEGORY_ORDER) {
    const list = pool.filter((exercise) => exercise.category === category)
    if (!list.length) {
      weights[category] = 0
      continue
    }
    const weaknesses = list.filter((exercise) => exercise.kind === 'weakness').length
    const errorShare = weaknesses / Math.max(1, list.length)
    weights[category] = baseWeights[category] * 0.65 + errorShare * 0.35
    const stat = progress.category[category]
    if (stat.attempts >= 3) {
      const accuracy = stat.solved / Math.max(1, stat.attempts)
      if (accuracy < 0.6) weights[category] *= 1.25
      else if (accuracy > 0.85) weights[category] *= 0.82
    }
  }
  const totalWeight = CATEGORY_ORDER.reduce((sum, category) => sum + weights[category], 0)
  if (totalWeight <= 0) return []

  const rawQuotas = CATEGORY_ORDER.map((category) => ({
    category,
    raw: (weights[category] / totalWeight) * count
  }))
  const quotas = rawQuotas.map((item) => ({
    category: item.category,
    quota: Math.floor(item.raw),
    remainder: item.raw - Math.floor(item.raw)
  }))
  let remaining = count - quotas.reduce((sum, item) => sum + item.quota, 0)
  quotas
    .slice()
    .sort((a, b) => b.remainder - a.remainder)
    .forEach((item) => {
      if (remaining <= 0) return
      const target = quotas.find((entry) => entry.category === item.category)
      if (target) {
        target.quota += 1
        remaining -= 1
      }
    })

  const selected: Exercise[] = []
  const selectedIds = new Set<string>()
  for (const category of CATEGORY_ORDER) {
    const quota = quotas.find((item) => item.category === category)?.quota ?? 0
    if (quota <= 0) continue
    const list = pool.filter((exercise) => exercise.category === category)
    if (!list.length) continue
    const split = kindQuota(category, quota, pool, progress)
    const usedInCategory = new Set<string>()
    const pick = (kind: ExerciseKind, amount: number) => {
      if (amount <= 0) return
      const candidates = list
        .filter(
          (exercise) =>
            exercise.kind === kind &&
            !selectedIds.has(exercise.id) &&
            !excluded.has(exercise.id) &&
            !usedInCategory.has(exercise.id)
        )
        .sort((a, b) => candidateScore(b, progress, now) - candidateScore(a, progress, now))
      let added = 0
      for (const exercise of candidates) {
        if (added >= amount) break
        selected.push(exercise)
        selectedIds.add(exercise.id)
        usedInCategory.add(exercise.id)
        added += 1
      }
    }
    pick('weakness', split.weakness)
    pick('strength', split.strength)
    const categorySelected = selected.filter((exercise) => exercise.category === category)
    if (categorySelected.length < quota) {
      const leftovers = list
        .filter(
          (exercise) =>
            !selectedIds.has(exercise.id) &&
            !excluded.has(exercise.id) &&
            !usedInCategory.has(exercise.id)
        )
        .sort((a, b) => candidateScore(b, progress, now) - candidateScore(a, progress, now))
      for (const exercise of leftovers) {
        if (selected.filter((item) => item.category === category).length >= quota) break
        selected.push(exercise)
        selectedIds.add(exercise.id)
      }
    }
  }

  if (selected.length < count) {
    const leftovers = pool
      .filter((exercise) => !selectedIds.has(exercise.id) && !excluded.has(exercise.id))
      .sort((a, b) => candidateScore(b, progress, now) - candidateScore(a, progress, now))
    selected.push(...leftovers.slice(0, count - selected.length))
  }

  const buckets = new Map<ExerciseCategory, Exercise[]>()
  for (const exercise of selected) {
    const list = buckets.get(exercise.category) ?? []
    list.push(exercise)
    buckets.set(exercise.category, list)
  }
  for (const list of buckets.values()) {
    list.sort((a, b) => candidateScore(b, progress, now) - candidateScore(a, progress, now))
  }
  const result: Exercise[] = []
  let index = 0
  while (result.length < selected.length) {
    let added = false
    for (const category of CATEGORY_ORDER) {
      const list = buckets.get(category)
      if (list && index < list.length) {
        result.push(list[index])
        added = true
      }
    }
    if (!added) break
    index += 1
  }
  return result.slice(0, count)
}

export function recordExerciseResult(
  progress: ExerciseProgress,
  exercise: Exercise,
  solved: boolean,
  now = new Date()
): ExerciseProgress {
  const category = progress.category[exercise.category]
  const nextCategory: ExerciseCategoryProgress = {
    attempts: category.attempts + 1,
    solved: category.solved + (solved ? 1 : 0),
    streak: solved ? category.streak + 1 : 0
  }
  const nextDifficulty = Math.max(
    1,
    Math.min(5, progress.difficulty + (solved ? 0.08 : -0.16))
  )
  return {
    ...progress,
    entries: {
      ...progress.entries,
      [exercise.id]: updateSrsEntry(progress.entries[exercise.id], solved, now) as SrsProgressEntry
    },
    category: {
      ...progress.category,
      [exercise.category]: nextCategory
    },
    difficulty: Math.round(nextDifficulty * 100) / 100,
    updatedAt: now.toISOString()
  }
}

export function categoryLabel(category: ExerciseCategory, isEs: boolean): string {
  if (category === 'opening') return isEs ? 'Aperturas' : 'Openings'
  if (category === 'endgame') return isEs ? 'Finales' : 'Endgames'
  return isEs ? 'Medio juego' : 'Middlegame'
}

export function difficultyLabel(difficulty: number): string {
  return `D${Math.max(1, Math.min(5, Math.round(difficulty)))}`
}
