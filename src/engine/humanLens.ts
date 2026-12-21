import { Chess } from 'chess.js'
import type { GamePhase, GameTimeControl, MoveAnalysis } from '../types'
import { computeLichessAccuracy, type FullGameAnalysis } from './analysis'
import type { MaiaEngine, MaiaEvaluation } from './maiaEngine'
import { normalizeFenKey } from './positionSearch'
import { estimateEloFromAcpl } from './strengthModel'

export const HUMAN_LENS_VERSION = 2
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

export interface HumanGameLens {
  version: number
  analyzedAt: string
  eloGrid: number[]
  white: HumanSideSummary
  black: HumanSideSummary
  moves: HumanMoveInsight[]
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
export function computeTrimmedAcpl85(cpls: number[]): number | null {
  const valid = cpls.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
  if (valid.length === 0) return null
  const keep = valid.length >= 7 ? Math.max(1, Math.floor(valid.length * 0.85)) : Math.max(1, Math.ceil(valid.length * 0.85))
  let sum = 0
  for (let i = 0; i < keep; i += 1) sum += valid[i]
  return round1(sum / keep)
}

export function computeMedianCpl(cpls: number[]): number | null {
  const valid = cpls.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
  if (valid.length === 0) return null
  const mid = Math.floor(valid.length / 2)
  const med = valid.length % 2 === 0 ? (valid[mid - 1] + valid[mid]) / 2 : valid[mid]
  return Math.round(med)
}

/**
 * Calibrated empirical OTB ceiling Elo from Trim85 ACPL.
 * Low-variance established players average ACPL ≈ 2.45 * Trim85, so we scale
 * before passing through Rookmark's ACPL->Elo curve to avoid inflating ratings.
 */
export function estimateCeilingEloFromTrim85(trim85Acpl: number, floorElo?: number | null): number {
  const scaled = Math.max(0, trim85Acpl) * 2.45
  const rawCeiling = estimateEloFromAcpl(scaled)
  const floor = floorElo !== null && floorElo !== undefined && Number.isFinite(floorElo) ? floorElo : 700
  return clamp(round5(Math.max(floor, rawCeiling)), 700, 2850)
}

/**
 * Computes Lichess Accuracy% after excluding the worst 15% of win% drops for the side,
 * preventing a single blunder from collapsing the harmonic mean on an otherwise strong game.
 */
export function computeRobustAccuracy(moves: MoveAnalysis[], color: 'w' | 'b'): number | null {
  const valid = moves.filter((m) => m.color === color && m.scoreAfterWhite !== null)
  if (valid.length === 0) return null
  const sorted = [...valid].sort((a, b) => (a.winPercentDrop ?? 0) - (b.winPercentDrop ?? 0))
  const keep = sorted.length >= 7 ? Math.max(1, Math.floor(sorted.length * 0.85)) : Math.max(1, Math.ceil(sorted.length * 0.85))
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
        ? `Gran techo de comprensión (+${gap} Elo sobre su base): logra ventaja clara en ${adv}% de sus partidas, pero ${Math.round(winEqRatio * 100)}% de sus errores graves ocurren ganando o igualada en medio juego. Prioridad: pausa anti-blunder para cobrar lo que construye.`
        : `Alto potencial (+${gap} Elo sobre su base) y buena generación de ventaja (${adv}%). El foco principal es reducir las desconexiones tácticas de medio juego (${process.blunderAnatomy.byPhase.middlegame}/${totalBl} blunders).`
    const en =
      winEqRatio >= 0.6
        ? `Strong comprehension ceiling (+${gap} Elo above baseline): reaches clear advantage in ${adv}% of games, yet ${Math.round(winEqRatio * 100)}% of blunders happen while winning or equal in the middlegame. Priority: anti-blunder pause to convert what is built.`
        : `High upside (+${gap} Elo above baseline) with strong advantage generation (${adv}%). Main focus: cut middlegame tactical lapses (${process.blunderAnatomy.byPhase.middlegame}/${totalBl} blunders).`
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
      es: `Brecha de crecimiento alta (+${gap} Elo de techo): la mayor parte de sus jugadas supera su promedio. Recortar el peor 15% de desconexiones dará un salto inmediato en resultados.`,
      en: `Wide growth gap (+${gap} Elo ceiling): most moves play well above average. Trimming the worst 15% of lapses will unlock immediate results.`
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
    const trim = computeTrimmedAcpl85(cpls)
    if (trim !== null) gameTrims.push(trim)
    if (Number.isFinite(g.acpl) && g.acpl >= 0) gameAcpls.push(g.acpl)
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

  const trimmedAcpl85 = gameTrims.length
    ? round1(gameTrims.reduce((s, v) => s + v, 0) / gameTrims.length)
    : null
  const avgAcpl = gameAcpls.length ? gameAcpls.reduce((s, v) => s + v, 0) / gameAcpls.length : null
  const blunderTaxCp =
    avgAcpl !== null && trimmedAcpl85 !== null ? round1(Math.max(0, avgAcpl - trimmedAcpl85)) : null
  const medianCpl = computeMedianCpl(allCpls)
  const cleanMoveRate = totalMoves > 0 ? round1((cleanMoves / totalMoves) * 100) : null
  const robustAccuracy85 = gameRobustAccs.length
    ? round1(gameRobustAccs.reduce((s, v) => s + v, 0) / gameRobustAccs.length)
    : null

  const ceilingSfElo = trimmedAcpl85 !== null ? estimateCeilingEloFromTrim85(trimmedAcpl85, baseElo) : null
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
    params.classification === 'inaccuracy' &&
    params.probAt1600 <= 0.08 &&
    (params.humanWinPctAfter ?? 0) >= 48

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
  const isRescuableSfFlag = params.classification === 'inaccuracy' || (drop >= 3.0 && drop <= 9.5)
  const venomBoost = params.practicalVenom ?? 0
  const humanDelta = params.humanWinDelta ?? -99
  if (
    isRescuableSfFlag &&
    cpl <= 85 &&
    absBefore < 380 &&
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

/**
 * Runs Maia-3 ONNX in batched mode over a Stockfish-analyzed game to produce
 * human-aligned Elo estimates, ceiling Elo, move-level insights (mature, creative, venom),
 * and Phase 2 practical verdicts (practical_rescue, anti_prep_exit, missed_handbrake).
 */
export async function analyzeGameHumanLens(
  maia: Pick<MaiaEngine, 'evaluateBatch'>,
  analysis: FullGameAnalysis,
  options?: {
    bookPlies?: number
    timeControl?: GameTimeControl
    whiteOpponentMaiaElo?: number
    blackOpponentMaiaElo?: number
    whiteOpponentBook?: Map<string, LensBookMoveStat[]>
    blackOpponentBook?: Map<string, LensBookMoveStat[]>
    onProgress?: (done: number, total: number) => void
    shouldStop?: () => boolean
  }
): Promise<HumanGameLens> {
  const minPly = Math.max(6, options?.bookPlies ?? 0)
  const timeControl: GameTimeControl = options?.timeControl ?? 'standard'
  const whiteOppElo = clamp(Math.round(options?.whiteOpponentMaiaElo ?? 1600), 600, 2600)
  const blackOppElo = clamp(Math.round(options?.blackOpponentMaiaElo ?? 1600), 600, 2600)
  const eligibleMoves = analysis.moves.filter((m) => m.ply > minPly && m.fenBefore && hasAtLeastTwoLegalMoves(m.fenBefore))

  if (eligibleMoves.length === 0) {
    return {
      version: HUMAN_LENS_VERSION,
      analyzedAt: new Date().toISOString(),
      eloGrid: [...MAIA_LENS_ELO_GRID],
      white: emptySideSummary(),
      black: emptySideSummary(),
      moves: []
    }
  }

  const beforeFenSet = new Set<string>()
  const afterRequests = new Map<string, { fen: string; elo: number }>()
  for (const m of eligibleMoves) {
    beforeFenSet.add(m.fenBefore)
    if (m.fenAfter && Math.abs(m.scoreBeforeWhite) < 400 && (m.winPercentDrop ?? 99) <= 10 && hasAnyLegalMove(m.fenAfter)) {
      const oppElo = m.color === 'w' ? whiteOppElo : blackOppElo
      const key = `${m.fenAfter}|${oppElo}`
      if (!afterRequests.has(key)) {
        afterRequests.set(key, { fen: m.fenAfter, elo: oppElo })
      }
    }
  }

  const beforeFens = [...beforeFenSet]
  const extraAfterItems = [...afterRequests.entries()].map(([key, val]) => ({
    key,
    fen: val.fen,
    eloSelf: val.elo,
    eloOppo: val.elo
  }))

  const beforeItems: Array<{ fen: string; eloSelf: number; eloOppo: number }> = []
  for (const fen of beforeFens) {
    for (const elo of MAIA_LENS_ELO_GRID) {
      beforeItems.push({ fen, eloSelf: elo, eloOppo: elo })
    }
  }

  const totalInferences = beforeItems.length + extraAfterItems.length
  let completed = 0
  options?.onProgress?.(0, totalInferences)

  const beforeEvals: MaiaEvaluation[] = []
  const chunkItems = 20 // 4 positions x 5 Elos per WASM batch
  for (let i = 0; i < beforeItems.length; i += chunkItems) {
    if (options?.shouldStop?.()) throw new Error('human-lens-stopped')
    const slice = beforeItems.slice(i, i + chunkItems)
    const out = await maia.evaluateBatch(slice, chunkItems)
    beforeEvals.push(...out)
    completed += slice.length
    options?.onProgress?.(completed, totalInferences)
  }

  const beforeMap = new Map<string, MaiaEvaluation[]>()
  const expectedWhiteAtKey = new Map<string, number>()
  const nElos = MAIA_LENS_ELO_GRID.length
  for (let i = 0; i < beforeFens.length; i += 1) {
    const evals = beforeEvals.slice(i * nElos, (i + 1) * nElos)
    const fen = beforeFens[i]
    beforeMap.set(fen, evals)
    for (let k = 0; k < nElos; k += 1) {
      const wdl = evals[k]?.wdlWhite
      if (wdl) {
        expectedWhiteAtKey.set(`${fen}|${MAIA_LENS_ELO_GRID[k]}`, (wdl.whiteWin + 0.5 * wdl.draw) * 100)
      }
    }
  }

  if (extraAfterItems.length > 0) {
    for (let i = 0; i < extraAfterItems.length; i += chunkItems) {
      if (options?.shouldStop?.()) throw new Error('human-lens-stopped')
      const slice = extraAfterItems.slice(i, i + chunkItems)
      const out = await maia.evaluateBatch(
        slice.map((s) => ({ fen: s.fen, eloSelf: s.eloSelf, eloOppo: s.eloOppo })),
        chunkItems
      )
      for (let j = 0; j < slice.length; j += 1) {
        const wdl = out[j]?.wdlWhite
        if (wdl) {
          expectedWhiteAtKey.set(slice[j].key, (wdl.whiteWin + 0.5 * wdl.draw) * 100)
        }
      }
      completed += slice.length
      options?.onProgress?.(completed, totalInferences)
    }
  }

  const whiteEntries: Array<{
    drop: number
    llVec: number[]
    match1600: boolean
    tags: HumanMoveTag[]
    verdict: PracticalMoveVerdict | null
  }> = []
  const blackEntries: Array<{
    drop: number
    llVec: number[]
    match1600: boolean
    tags: HumanMoveTag[]
    verdict: PracticalMoveVerdict | null
  }> = []
  const whiteRescuedPlies = new Set<number>()
  const blackRescuedPlies = new Set<number>()
  const insights: HumanMoveInsight[] = []

  for (const m of eligibleMoves) {
    const evals = beforeMap.get(m.fenBefore)
    if (!evals || evals.length !== nElos) continue

    const probs = evals.map((ev) => ev.moves.find((c) => c.uci === m.uci)?.prob ?? 0)
    const llVec = probs.map((p) => Math.log(Math.max(MAIA_LOG_PROB_FLOOR, p)))
    const top1600 = evals[2]?.moves[0]?.uci
    const match1600 = Boolean(top1600 && top1600 === m.uci)

    const probAt1200 = probs[1] ?? 0
    const probAt1600 = probs[2] ?? 0
    const probAt2450 = probs[4] ?? 0
    const maturityRatio = round1(probAt2450 / Math.max(MAIA_LOG_PROB_FLOOR, probAt1200))

    const oppElo = m.color === 'w' ? whiteOppElo : blackOppElo
    const oppGridElo = MAIA_LENS_ELO_GRID[nearestGridIndex(oppElo)]
    const whiteHumanBefore = expectedWhiteAtKey.get(`${m.fenBefore}|${oppGridElo}`)
    const humanWinPctBefore =
      whiteHumanBefore !== undefined
        ? round1(m.color === 'w' ? whiteHumanBefore : 100 - whiteHumanBefore)
        : null

    let humanWinPctAfter: number | null = null
    let humanWinDelta: number | null = null
    let sfWinPctAfter: number | null = null
    let practicalVenom: number | null = null

    if (m.fenAfter && m.scoreAfterWhite !== null && Math.abs(m.scoreBeforeWhite) < 400 && (m.winPercentDrop ?? 99) <= 10) {
      const whiteHumanAfter = expectedWhiteAtKey.get(`${m.fenAfter}|${oppElo}`)
      if (whiteHumanAfter !== undefined) {
        humanWinPctAfter = round1(m.color === 'w' ? whiteHumanAfter : 100 - whiteHumanAfter)
        if (humanWinPctBefore !== null) {
          humanWinDelta = round1(humanWinPctAfter - humanWinPctBefore)
        }
        const sfWhiteAfter = sfWinPercentWhite(m.scoreAfterWhite)
        sfWinPctAfter = round1(m.color === 'w' ? sfWhiteAfter : 100 - sfWhiteAfter)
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
      const repliesAtAfter = afterKey ? oppBook.get(afterKey) ?? [] : []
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

    if (practical.verdict === 'practical_rescue' || practical.verdict === 'anti_prep_exit') {
      if (m.color === 'w') whiteRescuedPlies.add(m.ply)
      else blackRescuedPlies.add(m.ply)
    }

    const bucket = m.color === 'w' ? whiteEntries : blackEntries
    bucket.push({
      drop: m.winPercentDrop ?? 0,
      llVec,
      match1600,
      tags,
      verdict: practical.verdict
    })

    insights.push({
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
      practicalReasonEn: practical.reasonEn
    })
  }

  const whitePracticalAcc = computePracticalAccuracyForSide(analysis.moves, 'w', whiteRescuedPlies)
  const blackPracticalAcc = computePracticalAccuracyForSide(analysis.moves, 'b', blackRescuedPlies)

  return {
    version: HUMAN_LENS_VERSION,
    analyzedAt: new Date().toISOString(),
    eloGrid: [...MAIA_LENS_ELO_GRID],
    white: finalizeSideSummary(whiteEntries, timeControl, whitePracticalAcc),
    black: finalizeSideSummary(blackEntries, timeControl, blackPracticalAcc),
    moves: insights
  }
}
