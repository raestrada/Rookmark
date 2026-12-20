import { Chess } from 'chess.js'
import type { GamePhase, GameTimeControl, MoveAnalysis } from '../types'
import { computeLichessAccuracy, type FullGameAnalysis } from './analysis'
import type { MaiaEngine, MaiaEvaluation } from './maiaEngine'
import { estimateEloFromAcpl } from './strengthModel'

export const HUMAN_LENS_VERSION = 1
export const MAIA_LENS_ELO_GRID = [800, 1200, 1600, 2000, 2450] as const

export type HumanMoveTag = 'mature' | 'creative' | 'venom'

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
  humanWinPctAfter: number | null
  sfWinPctAfter: number | null
  practicalVenom: number | null
  tags: HumanMoveTag[]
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
    venomMoves: 0
  }
}

function finalizeSideSummary(
  entries: Array<{ drop: number; llVec: number[]; match1600: boolean; tags: HumanMoveTag[] }>,
  timeControl: GameTimeControl
): HumanSideSummary {
  if (entries.length === 0) return emptySideSummary()

  const llSum = MAIA_LENS_ELO_GRID.map(() => 0)
  let matches = 0
  let matureMoves = 0
  let creativeMoves = 0
  let venomMoves = 0

  for (const e of entries) {
    for (let k = 0; k < MAIA_LENS_ELO_GRID.length; k += 1) {
      llSum[k] += e.llVec[k]
    }
    if (e.match1600) matches += 1
    if (e.tags.includes('mature')) matureMoves += 1
    if (e.tags.includes('creative')) creativeMoves += 1
    if (e.tags.includes('venom')) venomMoves += 1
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
    venomMoves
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

/**
 * Runs Maia-3 ONNX in batched mode over a Stockfish-analyzed game to produce
 * human-aligned Elo estimates, ceiling Elo, and move-level insights (mature, creative, venom).
 */
export async function analyzeGameHumanLens(
  maia: MaiaEngine,
  analysis: FullGameAnalysis,
  options?: {
    bookPlies?: number
    timeControl?: GameTimeControl
    onProgress?: (done: number, total: number) => void
    shouldStop?: () => boolean
  }
): Promise<HumanGameLens> {
  const minPly = Math.max(6, options?.bookPlies ?? 0)
  const timeControl: GameTimeControl = options?.timeControl ?? 'standard'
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
  const afterFenSet = new Set<string>()
  for (const m of eligibleMoves) {
    beforeFenSet.add(m.fenBefore)
    if (m.fenAfter && Math.abs(m.scoreBeforeWhite) < 400 && (m.winPercentDrop ?? 99) <= 8 && hasAnyLegalMove(m.fenAfter)) {
      afterFenSet.add(m.fenAfter)
    }
  }

  const beforeFens = [...beforeFenSet]
  const extraAfterFens = [...afterFenSet].filter((f) => !beforeFenSet.has(f))

  const beforeItems: Array<{ fen: string; eloSelf: number; eloOppo: number }> = []
  for (const fen of beforeFens) {
    for (const elo of MAIA_LENS_ELO_GRID) {
      beforeItems.push({ fen, eloSelf: elo, eloOppo: elo })
    }
  }

  const afterItems = extraAfterFens.map((fen) => ({ fen, eloSelf: 1600, eloOppo: 1600 }))
  const totalInferences = beforeItems.length + afterItems.length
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
  const expectedWhiteAt1600 = new Map<string, number>()
  const nElos = MAIA_LENS_ELO_GRID.length
  for (let i = 0; i < beforeFens.length; i += 1) {
    const evals = beforeEvals.slice(i * nElos, (i + 1) * nElos)
    const fen = beforeFens[i]
    beforeMap.set(fen, evals)
    const wdl1600 = evals[2]?.wdlWhite
    if (wdl1600) {
      expectedWhiteAt1600.set(fen, (wdl1600.whiteWin + 0.5 * wdl1600.draw) * 100)
    }
  }

  if (afterItems.length > 0) {
    for (let i = 0; i < afterItems.length; i += chunkItems) {
      if (options?.shouldStop?.()) throw new Error('human-lens-stopped')
      const slice = afterItems.slice(i, i + chunkItems)
      const out = await maia.evaluateBatch(slice, chunkItems)
      for (let j = 0; j < slice.length; j += 1) {
        const wdl = out[j]?.wdlWhite
        if (wdl) {
          expectedWhiteAt1600.set(slice[j].fen, (wdl.whiteWin + 0.5 * wdl.draw) * 100)
        }
      }
      completed += slice.length
      options?.onProgress?.(completed, totalInferences)
    }
  }

  const whiteEntries: Array<{ drop: number; llVec: number[]; match1600: boolean; tags: HumanMoveTag[] }> = []
  const blackEntries: Array<{ drop: number; llVec: number[]; match1600: boolean; tags: HumanMoveTag[] }> = []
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

    let humanWinPctAfter: number | null = null
    let sfWinPctAfter: number | null = null
    let practicalVenom: number | null = null

    if (m.fenAfter && m.scoreAfterWhite !== null && Math.abs(m.scoreBeforeWhite) < 400 && (m.winPercentDrop ?? 99) <= 8) {
      const whiteHumanAfter = expectedWhiteAt1600.get(m.fenAfter)
      if (whiteHumanAfter !== undefined) {
        humanWinPctAfter = round1(m.color === 'w' ? whiteHumanAfter : 100 - whiteHumanAfter)
        const sfWhiteAfter = sfWinPercentWhite(m.scoreAfterWhite)
        sfWinPctAfter = round1(m.color === 'w' ? sfWhiteAfter : 100 - sfWhiteAfter)
        practicalVenom = round1(humanWinPctAfter - sfWinPctAfter)
      }
    }

    const tags = classifyHumanMoveTags({
      winPercentDrop: m.winPercentDrop,
      scoreBeforeWhite: m.scoreBeforeWhite,
      probAt1200,
      probAt2450,
      practicalVenom
    })

    const bucket = m.color === 'w' ? whiteEntries : blackEntries
    bucket.push({
      drop: m.winPercentDrop ?? 0,
      llVec,
      match1600,
      tags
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
      humanWinPctAfter,
      sfWinPctAfter,
      practicalVenom,
      tags
    })
  }

  return {
    version: HUMAN_LENS_VERSION,
    analyzedAt: new Date().toISOString(),
    eloGrid: [...MAIA_LENS_ELO_GRID],
    white: finalizeSideSummary(whiteEntries, timeControl),
    black: finalizeSideSummary(blackEntries, timeControl),
    moves: insights
  }
}
