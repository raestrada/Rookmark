import { Chess } from 'chess.js'
import type { GamePhase, GameTimeControl, MoveAnalysis } from '../types'
import { computeLichessAccuracy, type FullGameAnalysis } from './analysis'
import type { MaiaEngine, MaiaEvaluation } from './maiaEngine'
import { normalizeFenKey } from './positionSearch'
import { estimateEloFromAcpl } from './strengthModel'
import { hashString } from '../lib/utils'

export const HUMAN_LENS_VERSION = 5
export const MAIA_LENS_ELO_GRID = [800, 1200, 1600, 2000, 2450] as const

export type HumanMoveTag = 'mature' | 'creative' | 'venom'
export type PracticalMoveVerdict = 'practical_rescue' | 'anti_prep_exit' | 'missed_handbrake'

export interface LensBookMoveStat {
  san: string
  games: number
  scorePercent: number
}

export interface BlunderAnatomy {
  total: number
  byPhase: {
    opening: number
    middlegame: number
    endgame: number
  }
  byContext: {
    winning: number
    equal: number
    losing: number
  }
}

export interface PlayerCompetitiveProcess {
  trimmedAcpl85: number | null
  blunderTaxCp: number | null
  medianCpl: number | null
  cleanMoveRate: number | null
  robustAccuracy85: number | null
  ceilingSfElo: number | null
  anchorElo?: number | null
  growthGapElo: number | null
  advantagedGames: number
  advantageRate: number | null
  convertedWins: number
  conversionRate: number | null
  letSlipGames: number
  blunderAnatomy: BlunderAnatomy
  coachDiagnosisEs: string | null
  coachDiagnosisEn: string | null
}

export interface HumanMoveInsight {
  ply: number
  moveNumber: number
  color: 'w' | 'b'
  san: string
  uci: string
  probAt1200: number
  probAt1600: number
  probAt2450: number
  maturityRatio: number
  humanWinPctBefore?: number | null
  humanWinPctAfter: number | null
  humanWinDelta?: number | null
  sfWinPctAfter: number | null
  practicalVenom: number | null
  tags: HumanMoveTag[]
  practicalVerdict?: PracticalMoveVerdict | null
  practicalReasonEs?: string | null
  practicalReasonEn?: string | null
  bestMoveProb1600?: number | null
  bestMoveProb2450?: number | null
  topMaia1600Uci?: string | null
  topMaia1600Prob?: number | null
  policyEntropy1600?: number | null
  /** Raw Maia policy for the played move across the Elo grid, kept for resumable checkpoints. */
  probAtGrid?: number[]
}

export interface HumanSideSummary {
  evaluatedMoves: number
  maiaBlitzElo: number | null
  maiaCeilingBlitzElo: number | null
  otbEquivalentElo: number | null
  otbCeilingElo: number | null
  saturatedTop: boolean
  logLikelihoodSum: number[]
  ceilingLogLikelihoodSum: number[]
  ceilingMoves: number
  match1600Pct: number | null
  matureMoves: number
  creativeMoves: number
  venomMoves: number
  practicalRescues?: number
  antiPrepExits?: number
  missedHandbrakes?: number
  practicalAccuracy?: number | null
}

export interface HumanLensProgress {
  movesDone: number
  movesTotal: number
}

export interface HumanGameLens {
  version: number
  analyzedAt: string
  eloGrid: number[]
  white: HumanSideSummary
  black: HumanSideSummary
  moves: HumanMoveInsight[]
  /** False while the lens is a resumable partial checkpoint. Absent means complete for legacy lenses. */
  complete?: boolean
  /** Fingerprint of the input analysis/settings so partial checkpoints only resume when still valid. */
  resumeKey?: string
  progress?: HumanLensProgress
}

export function isHumanLensComplete(lens: HumanGameLens | null | undefined): lens is HumanGameLens {
  return Boolean(lens && lens.version >= HUMAN_LENS_VERSION && lens.complete !== false)
}

export interface FeaturedHumanMove {
  gameId: string
  date: string | null
  opponent: string
  outcome: 'win' | 'draw' | 'loss' | 'unknown'
  ply: number
  moveNumber: number
  color: 'w' | 'b'
  san: string
  probAt1200: number
  probAt2450: number
  maturityRatio: number
  practicalVenom: number | null
  tags: HumanMoveTag[]
}

export interface PlayerHumanLensSummary {
  auditedGames: number
  eligibleGames: number
  evaluatedMoves: number
  maiaBlitzElo: number | null
  maiaCeilingBlitzElo: number | null
  otbEquivalentElo: number | null
  otbCeilingElo: number | null
  saturatedTop: boolean
  match1600Pct: number | null
  matureMoves: number
  creativeMoves: number
  venomMoves: number
  matureRate: number | null
  creativeRate: number | null
  venomRate: number | null
  featuredMoves: FeaturedHumanMove[]
}

const MAIA_PRIOR_MEAN = 1600
const MAIA_PRIOR_SIGMA = 340
const MAIA_LOG_PROB_FLOOR = 0.008
const SATURATION_THRESHOLD = 2360

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function round5(value: number): number {
  return Math.round(value / 5) * 5
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

export function sfWinPercentWhite(cpWhite: number): number {
  if (Math.abs(cpWhite) >= 9_000) return cpWhite > 0 ? 100 : 0
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cpWhite)) - 1)
}

/**
 * Computes the trimmed mean ACPL keeping the cleanest 85% of moves.
 */
const TRIM85_ADULT_ACPL_SCALE = 3.237

export function computeTrimmedAcpl85Raw(cpls: number[]): number | null {
  const valid = cpls.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
  if (valid.length < 7) return null
  const keep = Math.max(1, Math.floor(valid.length * 0.85))
  let sum = 0
  for (let i = 0; i < keep; i += 1) sum += valid[i]
  return sum / keep
}

export function computeTrimmedAcpl85(cpls: number[]): number | null {
  const raw = computeTrimmedAcpl85Raw(cpls)
  return raw === null ? null : round1(raw)
}

export function computeMedianCpl(cpls: number[]): number | null {
  const valid = cpls.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
  if (valid.length === 0) return null
  const mid = Math.floor(valid.length / 2)
  const med = valid.length % 2 === 0 ? (valid[mid - 1] + valid[mid]) / 2 : valid[mid]
  return Math.round(med)
}

/**
 * Calibrated empirical OTB ceiling Elo from Trim85 ACPL (paper Eq. 4).
 * Adult standard OTB players average ACPL = 3.237 * Trim85, then pass through
 * the refit Phi_SF curve inside estimateEloFromAcpl.
 */
export function estimateCeilingEloFromTrim85(trim85Acpl: number, floorElo?: number | null): number {
  const scaled = Math.max(0, trim85Acpl) * TRIM85_ADULT_ACPL_SCALE
  const rawCeiling = estimateEloFromAcpl(scaled)
  const floor = floorElo !== null && floorElo !== undefined && Number.isFinite(floorElo) ? floorElo : 600
  return clamp(Math.round(Math.max(floor, rawCeiling)), 600, 2900)
}

/**
 * Computes Lichess Accuracy% after excluding the worst 15% of win% drops for the side,
 * preventing a single blunder from collapsing the harmonic mean on an otherwise strong game.
 */
export function computeRobustAccuracy(moves: MoveAnalysis[], color: 'w' | 'b'): number | null {
  const valid = moves.filter((m) => m.color === color && m.scoreAfterWhite !== null)
  if (valid.length === 0) return null
  const sorted = [...valid].sort((a, b) => (a.winPercentDrop ?? 0) - (b.winPercentDrop ?? 0))
  const keep =
    sorted.length >= 7 ? Math.max(1, Math.floor(sorted.length * 0.85)) : Math.max(1, Math.ceil(sorted.length * 0.85))
  const subset = sorted.slice(0, keep)
  return round1(computeLichessAccuracy(subset, color, moves))
}

export function buildCoachProcessDiagnosis(
  process: Omit<PlayerCompetitiveProcess, 'coachDiagnosisEs' | 'coachDiagnosisEn'>,
  analyzedGames: number
): { es: string | null; en: string | null } {
  if (analyzedGames <= 0) return { es: null, en: null }

  const gap = process.growthGapElo ?? 0
  const adv = process.advantageRate ?? 0
  const totalBl = process.blunderAnatomy.total
  const mgRatio = totalBl > 0 ? process.blunderAnatomy.byPhase.middlegame / totalBl : 0
  const winEqRatio =
    totalBl > 0 ? (process.blunderAnatomy.byContext.winning + process.blunderAnatomy.byContext.equal) / totalBl : 0

  if (gap >= 180 && adv >= 50 && mgRatio >= 0.6) {
    const es =
      winEqRatio >= 0.6
        ? `Techo de comprensión estimado (+${gap} Elo sobre su base): logra ventaja clara en ${adv}% de sus partidas, pero ${Math.round(winEqRatio * 100)}% de sus errores graves ocurren ganando o igualada en medio juego. Prioridad: pausa anti-blunder para cobrar lo que construye.`
        : `Techo de comprensión estimado (+${gap} Elo sobre su base) y buena generación de ventaja (${adv}%). El foco principal es reducir las desconexiones tácticas de medio juego (${process.blunderAnatomy.byPhase.middlegame}/${totalBl} blunders).`
    const en =
      winEqRatio >= 0.6
        ? `Estimated comprehension ceiling (+${gap} Elo above baseline): reaches clear advantage in ${adv}% of games, yet ${Math.round(winEqRatio * 100)}% of blunders happen while winning or equal in the middlegame. Priority: anti-blunder pause to convert what is built.`
        : `Estimated comprehension ceiling (+${gap} Elo above baseline) with strong advantage generation (${adv}%). Main focus: cut middlegame tactical lapses (${process.blunderAnatomy.byPhase.middlegame}/${totalBl} blunders).`
    return { es, en }
  }

  if (process.letSlipGames >= 2 && process.advantagedGames >= 3) {
    return {
      es: `Genera posiciones ganadoras con frecuencia (${adv}% con ≥ +1.5), pero dejó escapar ${process.letSlipGames} de ${process.advantagedGames} partidas donde alcanzó ventaja clara. Entrenar técnica de cierre y profilaxis.`,
      en: `Creates winning positions often (${adv}% reaching ≥ +1.5), but let ${process.letSlipGames} of ${process.advantagedGames} advantaged games slip. Focus on conversion and prophylaxis.`
    }
  }

  if (gap >= 160) {
    return {
      es: `Brecha de crecimiento estimada (+${gap} Elo de techo): la mayor parte de sus jugadas supera su promedio. Recortar el peor 15% de desconexiones es el foco sugerido para este indicador diagnóstico.`,
      en: `Estimated growth gap (+${gap} Elo ceiling): most moves play well above average. Trimming the worst 15% of lapses is the suggested focus for this diagnostic indicator.`
    }
  }

  if (gap > 0 && gap < 90 && analyzedGames >= 4) {
    return {
      es: `Juego muy parejo y estable (brecha de solo +${gap} Elo entre base y techo). Para dar el siguiente salto conviene ampliar planes estratégicos y repertorio.`,
      en: `Very consistent play (only +${gap} Elo gap between baseline and ceiling). To break through, expand strategic plans and repertoire depth.`
    }
  }

  return {
    es:
      process.advantageRate !== null
        ? `Logra ventaja clara (≥ +1.5) en ${process.advantageRate}% de sus partidas analizadas y convierte el ${process.conversionRate ?? 0}%.`
        : null,
    en:
      process.advantageRate !== null
        ? `Reaches a clear advantage (≥ +1.5) in ${process.advantageRate}% of analyzed games and converts ${process.conversionRate ?? 0}%.`
        : null
  }
}

export interface ProcessGameInput {
  side: 'w' | 'b'
  outcome: 'win' | 'draw' | 'loss' | 'unknown'
  acpl: number
  moves: MoveAnalysis[]
}

export function computePlayerCompetitiveProcess(
  games: ProcessGameInput[],
  baseElo: number | null
): PlayerCompetitiveProcess {
  const emptyAnatomy: BlunderAnatomy = {
    total: 0,
    byPhase: { opening: 0, middlegame: 0, endgame: 0 },
    byContext: { winning: 0, equal: 0, losing: 0 }
  }

  if (games.length === 0) {
    return {
      trimmedAcpl85: null,
      blunderTaxCp: null,
      medianCpl: null,
      cleanMoveRate: null,
      robustAccuracy85: null,
      ceilingSfElo: null,
      anchorElo: null,
      growthGapElo: null,
      advantagedGames: 0,
      advantageRate: null,
      convertedWins: 0,
      conversionRate: null,
      letSlipGames: 0,
      blunderAnatomy: emptyAnatomy,
      coachDiagnosisEs: null,
      coachDiagnosisEn: null
    }
  }

  const gameTrims: number[] = []
  const gameAcpls: number[] = []
  const gameRobustAccs: number[] = []
  const allCpls: number[] = []
  let cleanMoves = 0
  let totalMoves = 0
  let advantagedGames = 0
  let convertedWins = 0
  let letSlipGames = 0

  const anatomy: BlunderAnatomy = {
    total: 0,
    byPhase: { opening: 0, middlegame: 0, endgame: 0 },
    byContext: { winning: 0, equal: 0, losing: 0 }
  }

  for (const g of games) {
    const isWhite = g.side === 'w'
    const sideMoves = g.moves.filter((m) => m.color === g.side)
    const cpls = sideMoves.map((m) => m.centipawnLoss ?? 0)
    const trimRaw = computeTrimmedAcpl85Raw(cpls)
    if (trimRaw !== null) gameTrims.push(trimRaw)
    const acplRaw = cpls.length ? cpls.reduce((s, v) => s + v, 0) / cpls.length : g.acpl
    if (Number.isFinite(acplRaw) && acplRaw >= 0) gameAcpls.push(acplRaw)
    const robAcc = computeRobustAccuracy(g.moves, g.side)
    if (robAcc !== null) gameRobustAccs.push(robAcc)

    allCpls.push(...cpls)
    for (const m of sideMoves) {
      totalMoves += 1
      if (m.classification === 'best' || m.classification === 'good') {
        cleanMoves += 1
      }
      if (m.classification === 'blunder') {
        anatomy.total += 1
        const phase: GamePhase = m.phase ?? 'middlegame'
        anatomy.byPhase[phase] += 1
        const moverBefore = isWhite ? m.scoreBeforeWhite : -m.scoreBeforeWhite
        if (moverBefore >= 150) anatomy.byContext.winning += 1
        else if (moverBefore >= -120) anatomy.byContext.equal += 1
        else anatomy.byContext.losing += 1
      }
    }

    let maxAdv = -Infinity
    for (const m of g.moves) {
      if (m.ply >= 8) {
        const before = isWhite ? m.scoreBeforeWhite : -m.scoreBeforeWhite
        if (before > maxAdv) maxAdv = before
        if (m.scoreAfterWhite !== null) {
          const after = isWhite ? m.scoreAfterWhite : -m.scoreAfterWhite
          if (after > maxAdv) maxAdv = after
        }
      }
    }
    if (maxAdv >= 150) {
      advantagedGames += 1
      if (g.outcome === 'win') convertedWins += 1
      if (maxAdv >= 200 && (g.outcome === 'loss' || g.outcome === 'draw')) {
        letSlipGames += 1
      }
    }
  }

  const rawTrimMean = gameTrims.length ? gameTrims.reduce((s, v) => s + v, 0) / gameTrims.length : null
  const trimmedAcpl85 = rawTrimMean !== null ? round1(rawTrimMean) : null
  const avgAcplRaw = gameAcpls.length ? gameAcpls.reduce((s, v) => s + v, 0) / gameAcpls.length : null
  const blunderTaxCp =
    avgAcplRaw !== null && rawTrimMean !== null ? round1(Math.max(0, avgAcplRaw - rawTrimMean)) : null
  const medianCpl = computeMedianCpl(allCpls)
  const cleanMoveRate = totalMoves > 0 ? round1((cleanMoves / totalMoves) * 100) : null
  const robustAccuracy85 = gameRobustAccs.length
    ? round1(gameRobustAccs.reduce((s, v) => s + v, 0) / gameRobustAccs.length)
    : null

  const ceilingSfElo = rawTrimMean !== null ? estimateCeilingEloFromTrim85(rawTrimMean, baseElo) : null
  const growthGapElo =
    ceilingSfElo !== null && baseElo !== null ? Math.max(0, Math.round(ceilingSfElo - baseElo)) : null

  const advantageRate = Math.round((advantagedGames / games.length) * 100)
  const conversionRate = advantagedGames > 0 ? Math.round((convertedWins / advantagedGames) * 100) : null

  const partial: Omit<PlayerCompetitiveProcess, 'coachDiagnosisEs' | 'coachDiagnosisEn'> = {
    trimmedAcpl85,
    blunderTaxCp,
    medianCpl,
    cleanMoveRate,
    robustAccuracy85,
    ceilingSfElo,
    anchorElo: baseElo,
    growthGapElo,
    advantagedGames,
    advantageRate,
    convertedWins,
    conversionRate,
    letSlipGames,
    blunderAnatomy: anatomy
  }

  const diag = buildCoachProcessDiagnosis(partial, games.length)
  return {
    ...partial,
    coachDiagnosisEs: diag.es,
    coachDiagnosisEn: diag.en
  }
}

/**
 * Estimates Maia Blitz Elo via Maximum A Posteriori (MLE + gentle Gaussian prior)
 * with Lagrange parabolic interpolation around the grid peak.
 */
export function estimateMaiaEloFromLogLikelihood(
  llSum: number[],
  nMoves: number,
  grid: readonly number[] = MAIA_LENS_ELO_GRID
): { maiaElo: number | null; saturatedTop: boolean } {
  if (!nMoves || llSum.length !== grid.length || grid.length === 0) {
    return { maiaElo: null, saturatedTop: false }
  }

  const posterior = llSum.map((ll, i) => {
    const z = (grid[i] - MAIA_PRIOR_MEAN) / MAIA_PRIOR_SIGMA
    return ll - 0.5 * z * z
  })

  let bestIdx = 0
  for (let i = 1; i < posterior.length; i += 1) {
    if (posterior[i] > posterior[bestIdx]) bestIdx = i
  }

  let est = grid[bestIdx]
  if (bestIdx > 0 && bestIdx < grid.length - 1) {
    const x1 = grid[bestIdx - 1]
    const x2 = grid[bestIdx]
    const x3 = grid[bestIdx + 1]
    const y1 = posterior[bestIdx - 1]
    const y2 = posterior[bestIdx]
    const y3 = posterior[bestIdx + 1]
    const denom = (x1 - x2) * (x1 - x3) * (x2 - x3)
    if (Math.abs(denom) > 1e-12) {
      const a = (x3 * (y2 - y1) + x2 * (y1 - y3) + x1 * (y3 - y2)) / denom
      const b = (x3 * x3 * (y1 - y2) + x2 * x2 * (y3 - y1) + x1 * x1 * (y2 - y3)) / denom
      if (a < -1e-12) {
        const xv = -b / (2 * a)
        est = clamp(xv, grid[0], grid[grid.length - 1])
      }
    }
  }

  const maiaElo = Math.round(est)
  return {
    maiaElo,
    saturatedTop: maiaElo >= SATURATION_THRESHOLD
  }
}

/**
 * Calibrated conversion from Maia-3 Lichess Blitz scale (600–2600) to FIDE OTB equivalents.
 */
export function maiaBlitzToOtbElo(maiaElo: number, timeControl: GameTimeControl = 'standard'): number {
  if (timeControl === 'blitz') {
    return clamp(round5(maiaElo - 195), 650, 2350)
  }
  if (timeControl === 'rapid') {
    return clamp(round5(700 + 0.78 * (maiaElo - 800)), 650, 2150)
  }
  return clamp(round5(760 + 0.76 * (maiaElo - 800)), 650, 2000)
}

export function classifyHumanMoveTags(params: {
  winPercentDrop: number | null
  scoreBeforeWhite: number
  probAt1200: number
  probAt2450: number
  practicalVenom: number | null
}): HumanMoveTag[] {
  const tags: HumanMoveTag[] = []
  const drop = params.winPercentDrop ?? 99
  const absScore = Math.abs(params.scoreBeforeWhite)
  const maturityRatio = params.probAt2450 / Math.max(MAIA_LOG_PROB_FLOOR, params.probAt1200)

  if (drop <= 3.0 && absScore < 500 && params.probAt2450 >= 0.18 && maturityRatio >= 2.2) {
    tags.push('mature')
  }
  if (drop <= 2.0 && absScore < 450 && params.probAt1200 <= 0.06) {
    tags.push('creative')
  }
  if (drop <= 6.0 && absScore < 400 && params.practicalVenom !== null && params.practicalVenom >= 12.0) {
    tags.push('venom')
  }
  return tags
}

export function classifyPracticalMoveVerdict(params: {
  ply: number
  color: 'w' | 'b'
  san: string
  classification: MoveAnalysis['classification']
  bestMoveSan: string | null
  scoreBeforeWhite: number
  scoreAfterWhite: number | null
  centipawnLoss: number | null
  winPercentDrop: number | null
  probAt1600: number
  humanWinPctAfter: number | null
  humanWinDelta: number | null
  practicalVenom: number | null
  exitedOpponentBook: boolean
}): {
  verdict: PracticalMoveVerdict | null
  reasonEs: string | null
  reasonEn: string | null
} {
  const drop = params.winPercentDrop ?? 0
  const cpl = params.centipawnLoss ?? 0
  const absBefore = Math.abs(params.scoreBeforeWhite)
  const moverBefore = params.color === 'w' ? params.scoreBeforeWhite : -params.scoreBeforeWhite
  const moverAfter =
    params.scoreAfterWhite !== null
      ? params.color === 'w'
        ? params.scoreAfterWhite
        : -params.scoreAfterWhite
      : moverBefore

  // 1. Missed handbrake: clearly winning (>= +1.80) and squandered lead instead of consolidating
  if (moverBefore >= 180 && (drop >= 12 || moverAfter < 85)) {
    const rec = params.bestMoveSan ? ` (${params.bestMoveSan})` : ''
    return {
      verdict: 'missed_handbrake',
      reasonEs: `Faltó freno de mano: con ventaja clara (+${(moverBefore / 100).toFixed(1)}), se dejó escapar iniciativa en lugar de consolidar${rec}.`,
      reasonEn: `Missed handbrake: with a clear advantage (+${(moverBefore / 100).toFixed(1)}), the lead slipped instead of consolidating${rec}.`
    }
  }

  // 2. Healthy anti-prep / out-of-book exit
  const rareHealthySideline =
    params.classification === 'inaccuracy' && params.probAt1600 <= 0.08 && (params.humanWinPctAfter ?? 0) >= 48

  if (
    params.ply <= 24 &&
    drop >= 1.5 &&
    drop <= 6.0 &&
    cpl <= 55 &&
    absBefore < 250 &&
    (params.exitedOpponentBook || rareHealthySideline)
  ) {
    if (params.exitedOpponentBook) {
      return {
        verdict: 'anti_prep_exit',
        reasonEs: `Desviación sana: saca al rival de su repertorio conocido perdiendo solo ${(cpl / 100).toFixed(2)} para el módulo.`,
        reasonEn: `Healthy anti-prep exit: takes the opponent out of book while conceding only ${(cpl / 100).toFixed(2)} to the engine.`
      }
    }
    return {
      verdict: 'anti_prep_exit',
      reasonEs: `Variante anti-teoría sana: solo ${Math.round(params.probAt1600 * 100)}% la espera a nivel 1600 y mantiene juego práctico.`,
      reasonEn: `Healthy sideline: only ${Math.round(params.probAt1600 * 100)}% expected at 1600 while preserving practical play.`
    }
  }

  // 3. Practical rescue: Stockfish flagged ?! / mild drop, yet human expected score stays strong/venomous
  const isRescuableSfFlag = drop >= 3.0 && drop <= 9.5
  const venomBoost = params.practicalVenom ?? 0
  const humanDelta = params.humanWinDelta ?? -99
  if (
    isRescuableSfFlag &&
    cpl <= 85 &&
    absBefore <= 300 &&
    (params.humanWinPctAfter ?? 0) >= 51 &&
    (venomBoost >= 10.0 || (humanDelta >= -1.5 && venomBoost >= 6.0))
  ) {
    return {
      verdict: 'practical_rescue',
      reasonEs: `Buena decisión práctica: aunque Stockfish marca −${(cpl / 100).toFixed(2)}, en Maia sostiene ${Math.round(params.humanWinPctAfter ?? 0)}% esperado (+${round1(venomBoost)}% presión).`,
      reasonEn: `Good practical choice: although Stockfish docks ${(cpl / 100).toFixed(2)}, Maia keeps ${Math.round(params.humanWinPctAfter ?? 0)}% expected score (+${round1(venomBoost)}% pressure).`
    }
  }

  return { verdict: null, reasonEs: null, reasonEn: null }
}

function emptySideSummary(): HumanSideSummary {
  return {
    evaluatedMoves: 0,
    maiaBlitzElo: null,
    maiaCeilingBlitzElo: null,
    otbEquivalentElo: null,
    otbCeilingElo: null,
    saturatedTop: false,
    logLikelihoodSum: MAIA_LENS_ELO_GRID.map(() => 0),
    ceilingLogLikelihoodSum: MAIA_LENS_ELO_GRID.map(() => 0),
    ceilingMoves: 0,
    match1600Pct: null,
    matureMoves: 0,
    creativeMoves: 0,
    venomMoves: 0,
    practicalRescues: 0,
    antiPrepExits: 0,
    missedHandbrakes: 0,
    practicalAccuracy: null
  }
}

function finalizeSideSummary(
  entries: Array<{
    drop: number
    llVec: number[]
    match1600: boolean
    tags: HumanMoveTag[]
    verdict: PracticalMoveVerdict | null
  }>,
  timeControl: GameTimeControl,
  practicalAccuracy: number | null
): HumanSideSummary {
  if (entries.length === 0) return emptySideSummary()

  const llSum = MAIA_LENS_ELO_GRID.map(() => 0)
  let matches = 0
  let matureMoves = 0
  let creativeMoves = 0
  let venomMoves = 0
  let practicalRescues = 0
  let antiPrepExits = 0
  let missedHandbrakes = 0

  for (const e of entries) {
    for (let k = 0; k < MAIA_LENS_ELO_GRID.length; k += 1) {
      llSum[k] += e.llVec[k]
    }
    if (e.match1600) matches += 1
    if (e.tags.includes('mature')) matureMoves += 1
    if (e.tags.includes('creative')) creativeMoves += 1
    if (e.tags.includes('venom')) venomMoves += 1
    if (e.verdict === 'practical_rescue') practicalRescues += 1
    if (e.verdict === 'anti_prep_exit') antiPrepExits += 1
    if (e.verdict === 'missed_handbrake') missedHandbrakes += 1
  }

  const sortedByDrop = [...entries].sort((a, b) => a.drop - b.drop)
  const ceilCount =
    sortedByDrop.length >= 7
      ? Math.max(1, Math.floor(sortedByDrop.length * 0.85))
      : Math.max(1, Math.ceil(sortedByDrop.length * 0.85))
  const ceilLlSum = MAIA_LENS_ELO_GRID.map(() => 0)
  for (let i = 0; i < ceilCount; i += 1) {
    for (let k = 0; k < MAIA_LENS_ELO_GRID.length; k += 1) {
      ceilLlSum[k] += sortedByDrop[i].llVec[k]
    }
  }

  const allEst = estimateMaiaEloFromLogLikelihood(llSum, entries.length)
  const ceilEst = estimateMaiaEloFromLogLikelihood(ceilLlSum, ceilCount)

  return {
    evaluatedMoves: entries.length,
    maiaBlitzElo: allEst.maiaElo,
    maiaCeilingBlitzElo: ceilEst.maiaElo,
    otbEquivalentElo: allEst.maiaElo !== null ? maiaBlitzToOtbElo(allEst.maiaElo, timeControl) : null,
    otbCeilingElo: ceilEst.maiaElo !== null ? maiaBlitzToOtbElo(ceilEst.maiaElo, timeControl) : null,
    saturatedTop: allEst.saturatedTop,
    logLikelihoodSum: llSum.map(round4),
    ceilingLogLikelihoodSum: ceilLlSum.map(round4),
    ceilingMoves: ceilCount,
    match1600Pct: round1((matches / entries.length) * 100),
    matureMoves,
    creativeMoves,
    venomMoves,
    practicalRescues,
    antiPrepExits,
    missedHandbrakes,
    practicalAccuracy
  }
}

function hasAtLeastTwoLegalMoves(fen: string): boolean {
  try {
    return new Chess(fen).moves().length >= 2
  } catch {
    return false
  }
}

function hasAnyLegalMove(fen: string): boolean {
  try {
    return new Chess(fen).moves().length >= 1
  } catch {
    return false
  }
}

function nearestGridIndex(targetElo: number): number {
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < MAIA_LENS_ELO_GRID.length; i += 1) {
    const d = Math.abs(MAIA_LENS_ELO_GRID[i] - targetElo)
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  }
  return best
}

function interpolateGridExpectedWhite(evals: MaiaEvaluation[] | undefined, targetElo: number): number | null {
  if (!evals || evals.length !== MAIA_LENS_ELO_GRID.length) return null
  const xs = MAIA_LENS_ELO_GRID
  const ys = evals.map((ev) => (ev?.wdlWhite ? (ev.wdlWhite.whiteWin + 0.5 * ev.wdlWhite.draw) * 100 : null))
  if (targetElo <= xs[0]) return ys[0]
  const last = xs.length - 1
  if (targetElo >= xs[last]) return ys[last]
  for (let i = 0; i < last; i += 1) {
    if (targetElo >= xs[i] && targetElo <= xs[i + 1]) {
      const y0 = ys[i]
      const y1 = ys[i + 1]
      if (y0 === null || y1 === null) return y0 ?? y1
      const t = (targetElo - xs[i]) / (xs[i + 1] - xs[i])
      return y0 + t * (y1 - y0)
    }
  }
  return ys[nearestGridIndex(targetElo)] ?? null
}

function computeNormalizedPolicyEntropy(ev: MaiaEvaluation | undefined): number | null {
  if (!ev || ev.moves.length < 2) return null
  let h = 0
  for (const m of ev.moves) {
    if (m.prob > 1e-12) h -= m.prob * Math.log(m.prob)
  }
  const maxH = Math.log(ev.moves.length)
  if (maxH <= 1e-9) return 0
  return round4(clamp(h / maxH, 0, 1))
}

function terminalExpectedWhite(fen: string, moverColor: 'w' | 'b'): number | null {
  try {
    const chess = new Chess(fen)
    if (!chess.isGameOver()) return null
    if (chess.isCheckmate()) return moverColor === 'w' ? 100 : 0
    return 50
  } catch {
    return null
  }
}

function computePracticalAccuracyForSide(
  moves: MoveAnalysis[],
  color: 'w' | 'b',
  rescuedPlies: Set<number>
): number | null {
  const sideMoves = moves.filter((m) => m.color === color && m.scoreAfterWhite !== null)
  if (sideMoves.length === 0) return null
  const adjusted = moves.map((m) => {
    if (m.color !== color || !rescuedPlies.has(m.ply)) return m
    return {
      ...m,
      winPercentDrop: m.winPercentDrop !== null ? m.winPercentDrop * 0.35 : m.winPercentDrop
    }
  })
  return round1(computeLichessAccuracy(adjusted, color, moves))
}

export interface AnalyzeGameHumanLensOptions {
  bookPlies?: number
  timeControl?: GameTimeControl
  whiteOpponentMaiaElo?: number
  blackOpponentMaiaElo?: number
  whiteOpponentBook?: Map<string, LensBookMoveStat[]>
  blackOpponentBook?: Map<string, LensBookMoveStat[]>
  /** Previous partial checkpoint for this exact analysis/settings. */
  previousLens?: HumanGameLens
  onProgress?: (done: number, total: number) => void
  /** Called after each chunk of moves with a persisted-ready partial lens. */
  onPartial?: (lens: HumanGameLens) => void | Promise<void>
  shouldStop?: () => boolean
  moveChunkSize?: number
  maiaChunkSize?: number
}

interface SideEntry {
  drop: number
  llVec: number[]
  match1600: boolean
  tags: HumanMoveTag[]
  verdict: PracticalMoveVerdict | null
}

function lensResumeKey(
  eligibleMoves: MoveAnalysis[],
  options: AnalyzeGameHumanLensOptions,
  timeControl: GameTimeControl,
  whiteOppElo: number,
  blackOppElo: number
): string {
  const movesKey = eligibleMoves
    .map((m) =>
      [
        m.ply,
        m.fenBefore,
        m.fenAfter,
        m.uci,
        m.bestMoveUci,
        m.bestMoveSan,
        m.scoreBeforeWhite,
        m.scoreAfterWhite,
        m.winPercentDrop,
        m.classification
      ].join('~')
    )
    .join('|')
  return hashString(
    [
      `v${HUMAN_LENS_VERSION}`,
      `tc:${timeControl}`,
      `wo:${whiteOppElo}`,
      `bo:${blackOppElo}`,
      `wp:${options.whiteOpponentBook?.size ?? 0}`,
      `bp:${options.blackOpponentBook?.size ?? 0}`,
      movesKey
    ].join('||')
  )
}

/**
 * Runs Maia-3 ONNX in batched mode over a Stockfish-analyzed game to produce
 * human-aligned Elo estimates, ceiling Elo, move-level insights (mature, creative, venom),
 * and Phase 2 practical verdicts (practical_rescue, anti_prep_exit, missed_handbrake).
 *
 * Work is processed in move chunks and emitted through `onPartial` so callers can
 * persist progress immediately. A stopped/interrupted run resumes from its last
 * partial lens without re-running completed moves.
 */
export async function analyzeGameHumanLens(
  maia: Pick<MaiaEngine, 'evaluateBatch'>,
  analysis: FullGameAnalysis,
  options?: AnalyzeGameHumanLensOptions
): Promise<HumanGameLens> {
  const minPly = 8
  const timeControl: GameTimeControl = options?.timeControl ?? 'standard'
  const whiteOppElo = clamp(Math.round(options?.whiteOpponentMaiaElo ?? 1600), 600, 2600)
  const blackOppElo = clamp(Math.round(options?.blackOpponentMaiaElo ?? 1600), 600, 2600)
  const eligibleMoves = analysis.moves.filter((m) => m.ply > minPly && m.fenBefore)
  const nElos = MAIA_LENS_ELO_GRID.length

  if (eligibleMoves.length === 0) {
    return {
      version: HUMAN_LENS_VERSION,
      analyzedAt: new Date().toISOString(),
      eloGrid: [...MAIA_LENS_ELO_GRID],
      white: emptySideSummary(),
      black: emptySideSummary(),
      moves: [],
      complete: true,
      progress: { movesDone: 0, movesTotal: 0 }
    }
  }

  const eligibleByPly = new Map(eligibleMoves.map((m) => [m.ply, m]))
  const resumeKey = lensResumeKey(eligibleMoves, options ?? {}, timeControl, whiteOppElo, blackOppElo)
  const previous = options?.previousLens

  const insights = new Map<number, HumanMoveInsight>()
  if (
    previous &&
    previous.version === HUMAN_LENS_VERSION &&
    previous.complete === false &&
    previous.resumeKey === resumeKey
  ) {
    for (const insight of previous.moves ?? []) {
      if (!eligibleByPly.has(insight.ply)) continue
      if (!Array.isArray(insight.probAtGrid) || insight.probAtGrid.length !== nElos) continue
      insights.set(insight.ply, insight)
    }
  }

  const totalMoves = eligibleMoves.length
  const buildLens = (complete: boolean): HumanGameLens => {
    const ordered = [...insights.values()].sort((a, b) => a.ply - b.ply)
    const entriesFor = (color: 'w' | 'b'): { entries: SideEntry[]; rescued: Set<number> } => {
      const entries: SideEntry[] = []
      const rescued = new Set<number>()
      for (const insight of ordered) {
        if (insight.color !== color) continue
        const move = eligibleByPly.get(insight.ply)
        if (!move) continue
        const probs =
          insight.probAtGrid && insight.probAtGrid.length === nElos
            ? insight.probAtGrid
            : [MAIA_LOG_PROB_FLOOR, insight.probAt1200, insight.probAt1600, MAIA_LOG_PROB_FLOOR, insight.probAt2450]
        const llVec = probs.map((p) => Math.log(Math.max(MAIA_LOG_PROB_FLOOR, p)))
        entries.push({
          drop: move.winPercentDrop ?? 0,
          llVec,
          match1600: Boolean(insight.topMaia1600Uci && insight.topMaia1600Uci === insight.uci),
          tags: insight.tags,
          verdict: insight.practicalVerdict ?? null
        })
        if (insight.practicalVerdict === 'practical_rescue' || insight.practicalVerdict === 'anti_prep_exit') {
          rescued.add(insight.ply)
        }
      }
      return { entries, rescued }
    }

    const white = entriesFor('w')
    const black = entriesFor('b')
    const whitePracticalAcc = computePracticalAccuracyForSide(analysis.moves, 'w', white.rescued)
    const blackPracticalAcc = computePracticalAccuracyForSide(analysis.moves, 'b', black.rescued)
    return {
      version: HUMAN_LENS_VERSION,
      analyzedAt: new Date().toISOString(),
      eloGrid: [...MAIA_LENS_ELO_GRID],
      white: finalizeSideSummary(white.entries, timeControl, whitePracticalAcc),
      black: finalizeSideSummary(black.entries, timeControl, blackPracticalAcc),
      moves: ordered,
      complete,
      resumeKey,
      progress: { movesDone: ordered.length, movesTotal: totalMoves }
    }
  }

  const emitProgress = () => options?.onProgress?.(insights.size, totalMoves)
  emitProgress()

  const evalCache = new Map<string, MaiaEvaluation[]>()
  const moveChunkSize = Math.max(1, Math.floor(options?.moveChunkSize ?? 8))
  const maiaChunkSize = Math.max(5, Math.min(64, Math.floor(options?.maiaChunkSize ?? 20)))
  const pendingMoves = eligibleMoves.filter((m) => !insights.has(m.ply))

  for (let index = 0; index < pendingMoves.length; index += moveChunkSize) {
    if (options?.shouldStop?.()) throw new Error('human-lens-stopped')
    const chunkMoves = pendingMoves.slice(index, index + moveChunkSize)
    const neededFens: string[] = []
    const seenFens = new Set<string>()
    const addFen = (fen: string | null | undefined) => {
      if (!fen || seenFens.has(fen) || evalCache.has(fen)) return
      if (!hasAnyLegalMove(fen)) return
      seenFens.add(fen)
      neededFens.push(fen)
    }
    for (const m of chunkMoves) {
      addFen(m.fenBefore)
      addFen(m.fenAfter)
    }

    if (neededFens.length > 0) {
      const gridItems: Array<{ fen: string; eloSelf: number; eloOppo: number }> = []
      for (const fen of neededFens) {
        for (const elo of MAIA_LENS_ELO_GRID) {
          gridItems.push({ fen, eloSelf: elo, eloOppo: elo })
        }
      }
      const out = await maia.evaluateBatch(gridItems, maiaChunkSize)
      for (let f = 0; f < neededFens.length; f += 1) {
        evalCache.set(neededFens[f], out.slice(f * nElos, (f + 1) * nElos))
      }
    }

    for (const m of chunkMoves) {
      const evals = evalCache.get(m.fenBefore)
      if (!evals || evals.length !== nElos) continue

      const rawProbs = evals.map((ev) => ev.moves.find((c) => c.uci === m.uci)?.prob ?? 0)
      const probAtGrid = rawProbs.map((p) => Math.round(p * 1_000_000) / 1_000_000)
      const ev1600 = evals[2]
      const ev2450 = evals[4]
      const top1600 = ev1600?.moves[0]
      const probAt1200 = rawProbs[1] ?? 0
      const probAt1600 = rawProbs[2] ?? 0
      const probAt2450 = rawProbs[4] ?? 0
      const maturityRatio = round1(probAt2450 / Math.max(MAIA_LOG_PROB_FLOOR, probAt1200))

      const bestMoveProb1600 = m.bestMoveUci
        ? round4(ev1600?.moves.find((c) => c.uci === m.bestMoveUci)?.prob ?? 0)
        : null
      const bestMoveProb2450 = m.bestMoveUci
        ? round4(ev2450?.moves.find((c) => c.uci === m.bestMoveUci)?.prob ?? 0)
        : null
      const topMaia1600Uci = top1600?.uci ?? null
      const topMaia1600Prob = top1600 ? round4(top1600.prob) : null
      const policyEntropy1600 = computeNormalizedPolicyEntropy(ev1600)

      const oppElo = m.color === 'w' ? whiteOppElo : blackOppElo
      const whiteHumanBefore = interpolateGridExpectedWhite(evals, oppElo)
      const humanWinPctBefore =
        whiteHumanBefore !== null ? round1(m.color === 'w' ? whiteHumanBefore : 100 - whiteHumanBefore) : null

      let humanWinPctAfter: number | null = null
      let humanWinDelta: number | null = null
      let sfWinPctAfter: number | null = null
      let practicalVenom: number | null = null

      if (m.fenAfter) {
        const afterEvals = evalCache.get(m.fenAfter)
        const whiteHumanAfter = afterEvals
          ? interpolateGridExpectedWhite(afterEvals, oppElo)
          : terminalExpectedWhite(m.fenAfter, m.color)
        if (whiteHumanAfter !== null) {
          humanWinPctAfter = round1(m.color === 'w' ? whiteHumanAfter : 100 - whiteHumanAfter)
          if (humanWinPctBefore !== null) {
            humanWinDelta = round1(humanWinPctAfter - humanWinPctBefore)
          }
        }
      }

      if (m.scoreAfterWhite !== null) {
        const sfWhiteAfter = sfWinPercentWhite(m.scoreAfterWhite)
        sfWinPctAfter = round1(m.color === 'w' ? sfWhiteAfter : 100 - sfWhiteAfter)
        if (humanWinPctAfter !== null) {
          practicalVenom = round1(humanWinPctAfter - sfWinPctAfter)
        }
      }

      const oppBook = m.color === 'w' ? options?.whiteOpponentBook : options?.blackOpponentBook
      let exitedOpponentBook = false
      if (oppBook && oppBook.size > 0 && m.ply <= 24) {
        const beforeKey = normalizeFenKey(m.fenBefore)
        const afterKey = m.fenAfter ? normalizeFenKey(m.fenAfter) : null
        const movesAtBefore = oppBook.get(beforeKey) ?? []
        const matched = movesAtBefore.find((b) => b.san === m.san)
        const repliesAtAfter = afterKey ? (oppBook.get(afterKey) ?? []) : []
        if (movesAtBefore.length > 0 && !matched && repliesAtAfter.length === 0) {
          exitedOpponentBook = true
        }
      }

      const tags = classifyHumanMoveTags({
        winPercentDrop: m.winPercentDrop,
        scoreBeforeWhite: m.scoreBeforeWhite,
        probAt1200,
        probAt2450,
        practicalVenom
      })

      const practical = classifyPracticalMoveVerdict({
        ply: m.ply,
        color: m.color,
        san: m.san,
        classification: m.classification,
        bestMoveSan: m.bestMoveSan,
        scoreBeforeWhite: m.scoreBeforeWhite,
        scoreAfterWhite: m.scoreAfterWhite,
        centipawnLoss: m.centipawnLoss,
        winPercentDrop: m.winPercentDrop,
        probAt1600,
        humanWinPctAfter,
        humanWinDelta,
        practicalVenom,
        exitedOpponentBook
      })

      insights.set(m.ply, {
        ply: m.ply,
        moveNumber: m.moveNumber,
        color: m.color,
        san: m.san,
        uci: m.uci,
        probAt1200: round4(probAt1200),
        probAt1600: round4(probAt1600),
        probAt2450: round4(probAt2450),
        maturityRatio,
        humanWinPctBefore,
        humanWinPctAfter,
        humanWinDelta,
        sfWinPctAfter,
        practicalVenom,
        tags,
        practicalVerdict: practical.verdict,
        practicalReasonEs: practical.reasonEs,
        practicalReasonEn: practical.reasonEn,
        bestMoveProb1600,
        bestMoveProb2450,
        topMaia1600Uci,
        topMaia1600Prob,
        policyEntropy1600,
        probAtGrid
      })
    }

    emitProgress()
    const stopping = options?.shouldStop?.() ?? false
    if (insights.size < totalMoves) {
      await options?.onPartial?.(buildLens(false))
      if (stopping) throw new Error('human-lens-stopped')
    } else if (stopping) {
      // The last chunk finished even though the user pressed Stop; finalize it.
      break
    }
  }

  emitProgress()
  return buildLens(true)
}
