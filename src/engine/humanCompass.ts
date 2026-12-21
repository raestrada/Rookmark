import { Chess, type Move } from 'chess.js'
import type { EngineEvaluation, FollowedPlayer, Game, GameTimeControl } from '../types'
import { estimateCombinedElo, type PlayerFideProfile } from '../lib/fide'
import { formatEvaluation, lineToWhite, type FullGameAnalysis } from './analysis'
import { classifyChessSchool, type ChessSchoolId } from './chessSchool'
import { sfWinPercentWhite } from './humanLens'
import type { MaiaEngine, MaiaEvaluation } from './maiaEngine'
import { buildPlayerOpeningTree, type OpeningTreeNode } from './openingTree'
import type { ArchetypeId } from './playerArchetype'
import { buildPlayerCoachingProfile } from './playerProfile'
import { normalizeFenKey } from './positionSearch'

export type CompassIntent = 'balanced' | 'venom' | 'beauty' | 'anti_prep' | 'close_out'

export const COMPASS_INTENT_ORDER: CompassIntent[] = [
  'balanced',
  'venom',
  'beauty',
  'anti_prep',
  'close_out'
]

export const COMPASS_INTENT_LABELS: Record<
  CompassIntent,
  {
    es: string
    en: string
    shortEs: string
    shortEn: string
    maxWinDropPct: number
  }
> = {
  balanced: {
    es: 'Equilibrado',
    en: 'Balanced',
    shortEs: 'Equil.',
    shortEn: 'Balanced',
    maxWinDropPct: 4.0
  },
  venom: {
    es: 'Veneno / Ganar',
    en: 'Venom / Play for win',
    shortEs: 'Veneno',
    shortEn: 'Venom',
    maxWinDropPct: 6.0
  },
  beauty: {
    es: 'Jugar bonito / Creativo',
    en: 'Creative / Aesthetic',
    shortEs: 'Bonito',
    shortEn: 'Creative',
    maxWinDropPct: 4.0
  },
  anti_prep: {
    es: 'Sacar de teoría',
    en: 'Anti-prep / Out of book',
    shortEs: 'Anti-teoría',
    shortEn: 'Anti-prep',
    maxWinDropPct: 4.5
  },
  close_out: {
    es: 'Cerrar ventaja (Freno de mano)',
    en: 'Close out (Handbrake)',
    shortEs: 'Cerrar',
    shortEn: 'Close out',
    maxWinDropPct: 2.0
  }
}

export type CompassBadge =
  | 'top_practical'
  | 'top_engine'
  | 'fragile'
  | 'venom'
  | 'mature'
  | 'creative'
  | 'exits_book'
  | 'weak_line'
  | 'pet_line'
  | 'anti_module'
  | 'style_fit'
  | 'handbrake'

export interface CompassBookMoveStat {
  san: string
  games: number
  scorePercent: number
}

export interface CompassStyleVector {
  tactical: number
  positional: number
  aggressiveness: number
  prophylaxis: number
  endgame: number
}

export interface CompassActorProfile {
  mode: 'db' | 'manual'
  playerId: string | null
  name: string
  targetOtbElo: number
  ceilingOtbElo: number
  maiaElo: number
  maiaCeilingElo: number
  archetype: ArchetypeId
  school: ChessSchoolId
  style: CompassStyleVector
  needsConversionBrake: boolean
  conversionRate: number | null
  bookIndex: Map<string, CompassBookMoveStat[]>
  bookPositionsCount: number
  analyzedGames: number
}

export interface CompassSubScores {
  venom: number
  playability: number
  beauty: number
  style: number
  antiPrep: number
}

export interface CompassCandidate {
  uci: string
  san: string
  from: string
  to: string
  pv: string[]
  sfRank: number
  compassRank: number
  sfEvalWhiteCp: number
  sfEvalLabel: string
  sfWinPct: number
  winDropPct: number
  inSafeCorridor: boolean
  humanWinPct: number
  humanDrawPct: number
  humanLossPct: number
  humanExpectedScore: number
  practicalVenom: number
  probSelf: number
  probCeiling: number
  probOppRoot: number
  prob1200: number
  prob2450: number
  maturityRatio: number
  oppBestReplySan: string | null
  oppBestDefenseProb: number | null
  ourFollowUpSan: string | null
  ourFollowUpProb: number | null
  isFragile: boolean
  bookStatus: 'exits_book' | 'weak_line' | 'known_line' | 'pet_line' | null
  oppBookGames: number
  oppBookScorePct: number | null
  practicalScore: number
  subScores: CompassSubScores
  badges: CompassBadge[]
  reasonEs: string
  reasonEn: string
}

export interface CompassEvaluationResult {
  fen: string
  turn: 'w' | 'b'
  ply: number
  intent: CompassIntent
  effectiveMaxWinDropPct: number
  handbrakeRecommended: boolean
  moverName: string
  defenderName: string
  moverOtbElo: number
  defenderOtbElo: number
  candidates: CompassCandidate[]
}

const MAIA_PROB_FLOOR = 0.008

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function round1(v: number): number {
  return Math.round(v * 10) / 10
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000
}

/**
 * Exact inverse of `maiaBlitzToOtbElo` in `src/engine/humanLens.ts`.
 */
export function otbToMaiaBlitzElo(otbElo: number, timeControl: GameTimeControl = 'standard'): number {
  if (timeControl === 'blitz') {
    return clamp(Math.round(otbElo + 195), 600, 2600)
  }
  if (timeControl === 'rapid') {
    return clamp(Math.round(800 + (otbElo - 700) / 0.78), 600, 2600)
  }
  return clamp(Math.round(800 + (otbElo - 760) / 0.76), 600, 2600)
}

/**
 * Indexes an OpeningTreeNode by normalized FEN (ignoring halfmove/fullmove counters)
 * so repertoire checks match transpositions accurately.
 */
export function indexCompassBookTree(root: OpeningTreeNode): Map<string, CompassBookMoveStat[]> {
  const merged = new Map<string, Map<string, { san: string; games: number; weightedScore: number }>>()

  const walk = (node: OpeningTreeNode) => {
    if (node.children.length === 0) return
    const fenKey = normalizeFenKey(node.fen)
    let bucket = merged.get(fenKey)
    if (!bucket) {
      bucket = new Map()
      merged.set(fenKey, bucket)
    }
    for (const child of node.children) {
      const existing = bucket.get(child.san) ?? { san: child.san, games: 0, weightedScore: 0 }
      existing.games += child.games
      existing.weightedScore += child.games * child.scorePercent
      bucket.set(child.san, existing)
      walk(child)
    }
  }

  walk(root)

  const out = new Map<string, CompassBookMoveStat[]>()
  for (const [fenKey, bucket] of merged.entries()) {
    const opts = [...bucket.values()]
      .map((item) => ({
        san: item.san,
        games: item.games,
        scorePercent: item.games > 0 ? Math.round(item.weightedScore / item.games) : 50
      }))
      .sort((a, b) => b.games - a.games || b.scorePercent - a.scorePercent)
    out.set(fenKey, opts)
  }
  return out
}

const ARCHETYPE_BASE_STYLE: Record<ArchetypeId, CompassStyleVector> = {
  universal: { tactical: 65, positional: 65, aggressiveness: 50, prophylaxis: 65, endgame: 65 },
  attacker: { tactical: 76, positional: 52, aggressiveness: 84, prophylaxis: 42, endgame: 50 },
  tactician: { tactical: 88, positional: 50, aggressiveness: 72, prophylaxis: 48, endgame: 52 },
  endgame_technician: { tactical: 56, positional: 78, aggressiveness: 38, prophylaxis: 72, endgame: 90 },
  prophylactic: { tactical: 54, positional: 82, aggressiveness: 34, prophylaxis: 88, endgame: 72 },
  practical_fighter: { tactical: 72, positional: 66, aggressiveness: 68, prophylaxis: 60, endgame: 62 }
}

const SCHOOL_STYLE_SHIFT: Record<ChessSchoolId, CompassStyleVector> = {
  preclassical: { tactical: 6, positional: -6, aggressiveness: 10, prophylaxis: -8, endgame: -6 },
  romantic: { tactical: 10, positional: -8, aggressiveness: 14, prophylaxis: -10, endgame: -8 },
  classical: { tactical: -4, positional: 10, aggressiveness: -8, prophylaxis: 8, endgame: 8 },
  hypermodern: { tactical: 0, positional: 10, aggressiveness: -2, prophylaxis: 10, endgame: 4 },
  universal: { tactical: 2, positional: 2, aggressiveness: 0, prophylaxis: 2, endgame: 2 },
  soviet: { tactical: 6, positional: 6, aggressiveness: 4, prophylaxis: 6, endgame: 6 },
  contemporary: { tactical: 8, positional: 6, aggressiveness: 2, prophylaxis: 6, endgame: 6 }
}

export function deriveManualStyleVector(archetype: ArchetypeId, school: ChessSchoolId): CompassStyleVector {
  const base = ARCHETYPE_BASE_STYLE[archetype]
  const shift = SCHOOL_STYLE_SHIFT[school]
  return {
    tactical: clamp(Math.round(base.tactical + shift.tactical), 25, 95),
    positional: clamp(Math.round(base.positional + shift.positional), 25, 95),
    aggressiveness: clamp(Math.round(base.aggressiveness + shift.aggressiveness), 25, 95),
    prophylaxis: clamp(Math.round(base.prophylaxis + shift.prophylaxis), 25, 95),
    endgame: clamp(Math.round(base.endgame + shift.endgame), 25, 95)
  }
}

export function buildManualCompassActor(params: {
  name?: string
  targetOtbElo: number
  archetype?: ArchetypeId
  school?: ChessSchoolId
  timeControl?: GameTimeControl
}): CompassActorProfile {
  const archetype = params.archetype ?? 'universal'
  const school = params.school ?? 'universal'
  const timeControl = params.timeControl ?? 'standard'
  const targetOtbElo = clamp(Math.round(params.targetOtbElo), 650, 2600)
  const ceilingOtbElo = clamp(targetOtbElo + 140, 650, 2850)
  return {
    mode: 'manual',
    playerId: null,
    name: params.name?.trim() || `Elo ${targetOtbElo}`,
    targetOtbElo,
    ceilingOtbElo,
    maiaElo: otbToMaiaBlitzElo(targetOtbElo, timeControl),
    maiaCeilingElo: otbToMaiaBlitzElo(ceilingOtbElo, timeControl),
    archetype,
    school,
    style: deriveManualStyleVector(archetype, school),
    needsConversionBrake: false,
    conversionRate: null,
    bookIndex: new Map(),
    bookPositionsCount: 0,
    analyzedGames: 0
  }
}

export function buildCompassActorFromDbPlayer(params: {
  player: FollowedPlayer
  games: Game[]
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
  fide: PlayerFideProfile | null
  colorFilter?: 'all' | 'w' | 'b'
  timeControl?: GameTimeControl
  maxBookPlies?: number
}): CompassActorProfile {
  const { player, games, analyses, fide } = params
  const timeControl = params.timeControl ?? 'standard'
  const colorFilter = params.colorFilter ?? 'all'
  const maxBookPlies = params.maxBookPlies ?? 24

  const profile = buildPlayerCoachingProfile(player, games, analyses)
  const schoolProfile = classifyChessSchool(profile)
  const combined = estimateCombinedElo({
    stockfishElo: profile.estimatedElo,
    fideProfile: fide,
    averagePerformance: null
  }).elo

  const rawTarget = combined ?? profile.humanLens?.otbEquivalentElo ?? profile.estimatedElo ?? 1450
  const targetOtbElo = clamp(Math.round(rawTarget), 650, 2600)
  const rawCeiling = Math.max(
    targetOtbElo,
    profile.process.ceilingSfElo ?? 0,
    profile.humanLens?.otbCeilingElo ?? 0,
    targetOtbElo + 80
  )
  const ceilingOtbElo = clamp(Math.round(rawCeiling), 650, 2850)

  const tree = buildPlayerOpeningTree(player, games, colorFilter, maxBookPlies)
  const bookIndex = indexCompassBookTree(tree)

  const conversionRate = profile.process.conversionRate
  const needsConversionBrake =
    (profile.process.advantagedGames >= 2 && (conversionRate ?? 100) <= 65) ||
    profile.process.letSlipGames >= 2

  return {
    mode: 'db',
    playerId: player.id,
    name: player.name,
    targetOtbElo,
    ceilingOtbElo,
    maiaElo: otbToMaiaBlitzElo(targetOtbElo, timeControl),
    maiaCeilingElo: otbToMaiaBlitzElo(ceilingOtbElo, timeControl),
    archetype: profile.archetype?.id ?? 'universal',
    school: schoolProfile?.primary ?? 'universal',
    style: {
      tactical: profile.style.tactical ?? 60,
      positional: profile.style.positional ?? 60,
      aggressiveness: profile.style.aggressiveness ?? 50,
      prophylaxis: profile.style.prophylaxis ?? 60,
      endgame: profile.style.endgame ?? 60
    },
    needsConversionBrake,
    conversionRate,
    bookIndex,
    bookPositionsCount: bookIndex.size,
    analyzedGames: profile.analyzedGames
  }
}

interface ParsedMoveMeta {
  uci: string
  san: string
  from: string
  to: string
  promotion?: string
  moveObj: Move
  fenAfter: string
  isCheckmate: boolean
  isDraw: boolean
  isGameOver: boolean
  followUpFen: string | null
  followUpUci: string | null
  followUpSan: string | null
  replyUci: string | null
  replySan: string | null
  sfRank: number
  sfEvalWhiteCp: number
  sfEvalLabel: string
  sfWinPct: number
  winDropPct: number
  moverCpAfter: number
  inSafeCorridor: boolean
  pv: string[]
  materialAfterNonPawn: number
  queensOnBoardAfter: boolean
}

function countNonPawnMaterial(chess: Chess): { nonPawn: number; queens: boolean } {
  let nonPawn = 0
  let queens = false
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.type === 'k' || sq.type === 'p') continue
      if (sq.type === 'q') {
        nonPawn += 9
        queens = true
      } else if (sq.type === 'r') {
        nonPawn += 5
      } else {
        nonPawn += 3
      }
    }
  }
  return { nonPawn, queens }
}

function tryUciMove(chess: Chess, uci: string | undefined): Move | null {
  if (!uci || uci.length < 4) return null
  try {
    return chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci[4] ? { promotion: uci[4] } : {})
    })
  } catch {
    return null
  }
}

function hasAtLeastTwoMoves(fen: string): boolean {
  try {
    return new Chess(fen).moves().length >= 2
  } catch {
    return false
  }
}

interface IntentWeights {
  venom: number
  playability: number
  beauty: number
  style: number
  antiPrep: number
}

function getIntentWeights(intent: CompassIntent, handbrakeActive: boolean): IntentWeights {
  if (intent === 'close_out') {
    return { venom: 0.08, playability: 0.56, beauty: 0.04, style: 0.24, antiPrep: 0.08 }
  }
  if (handbrakeActive && intent === 'balanced') {
    return { venom: 0.14, playability: 0.48, beauty: 0.08, style: 0.22, antiPrep: 0.08 }
  }
  switch (intent) {
    case 'venom':
      return { venom: 0.52, playability: 0.20, beauty: 0.08, style: 0.10, antiPrep: 0.10 }
    case 'beauty':
      return { venom: 0.15, playability: 0.20, beauty: 0.45, style: 0.14, antiPrep: 0.06 }
    case 'anti_prep':
      return { venom: 0.18, playability: 0.16, beauty: 0.10, style: 0.10, antiPrep: 0.46 }
    case 'balanced':
    default:
      return { venom: 0.30, playability: 0.30, beauty: 0.16, style: 0.14, antiPrep: 0.10 }
  }
}

function computeStyleScore(params: {
  meta: ParsedMoveMeta
  moverProfile: CompassActorProfile
  defenderProfile: CompassActorProfile
  baseMaterialNonPawn: number
  queensBefore: boolean
  handbrakeActive: boolean
  probSelf: number
  maturityRatio: number
}): { score: number; tagsHandbrake: boolean; styleFit: boolean } {
  const { meta, moverProfile, defenderProfile, baseMaterialNonPawn, queensBefore, handbrakeActive } = params
  const m = meta.moveObj
  const agg = (moverProfile.style.aggressiveness - 50) / 50
  const tac = (moverProfile.style.tactical - 50) / 50
  const pos = (moverProfile.style.positional - 50) / 50
  const pro = (moverProfile.style.prophylaxis - 50) / 50
  const end = (moverProfile.style.endgame - 50) / 50

  let score = 50
  const isCheck = m.san.includes('+') || m.san.includes('#')
  const isCapture = Boolean(m.captured)
  const isCastle = m.san === 'O-O' || m.san === 'O-O-O'
  const isTradeDown = meta.materialAfterNonPawn < baseMaterialNonPawn
  const tradesQueens = queensBefore && !meta.queensOnBoardAfter
  const isQuiet = !isCapture && !isCheck && !m.promotion

  // Aggression / tactics / initiative
  if (isCheck) score += 10 * agg + 12 * tac - (handbrakeActive ? 4 : 0)
  if (isCapture) score += 6 * agg + 6 * tac
  if (m.piece === 'p' && !isCapture) {
    const destRank = Number(m.to[1])
    const pushedFar = (m.color === 'w' && destRank >= 5) || (m.color === 'b' && destRank <= 4)
    if (pushedFar) score += 10 * agg
  }

  // Prophylaxis / positional / quiet
  if (isCastle) score += 14 * Math.max(0.2, pro) + 8 * pos
  if (isQuiet) score += 8 * pro + 8 * pos
  if (isQuiet && (m.piece === 'k' || m.piece === 'n' || m.piece === 'b' || m.piece === 'r')) {
    score += 5 * pro
  }

  // Endgame / queen trade affinity + opponent matchup asymmetry
  const endgameEdge = (moverProfile.style.endgame - defenderProfile.style.endgame) / 25
  if (tradesQueens) {
    score += 14 * end + 8 * clamp(endgameEdge, -1, 1)
    if (handbrakeActive) score += 20
  } else if (isTradeDown) {
    score += 6 * end + 5 * clamp(endgameEdge, -1, 1)
    if (handbrakeActive) score += 12
  } else if (agg > 0.25 && queensBefore && !handbrakeActive) {
    // Attackers prefer keeping queens when fighting for initiative
    score += 6 * agg
  }

  // If opponent is weaker tactically, slightly prefer sharp forcing moves when not closing out
  const tacEdge = (moverProfile.style.tactical - defenderProfile.style.tactical) / 25
  if (!handbrakeActive && tacEdge > 0.2 && (isCheck || isCapture)) {
    score += 6 * clamp(tacEdge, 0, 1)
  }

  // School nuance
  if (moverProfile.school === 'romantic' || moverProfile.school === 'preclassical') {
    if (isCheck || isCapture) score += 8
  } else if (moverProfile.school === 'classical' || moverProfile.school === 'hypermodern') {
    if (isQuiet) score += 8
  } else if (moverProfile.school === 'soviet') {
    if (params.maturityRatio >= 1.6) score += 7
  } else if (moverProfile.school === 'contemporary') {
    score += clamp((2.5 - meta.winDropPct) * 4, -8, 10)
  }

  // Handbrake bonus for quiet/safe/simplifying moves that protect a clear lead
  const tagsHandbrake =
    handbrakeActive &&
    meta.winDropPct <= 2.5 &&
    (tradesQueens || isTradeDown || isCastle || (isQuiet && params.probSelf >= 0.16))
  if (tagsHandbrake) {
    score += 12
  }

  const finalScore = clamp(round1(score), 0, 100)
  return { score: finalScore, tagsHandbrake, styleFit: finalScore >= 64 }
}

function buildReasons(params: {
  meta: ParsedMoveMeta
  badges: CompassBadge[]
  defenderProfile: CompassActorProfile
  humanWinPct: number
  humanDrawPct: number
  practicalVenom: number
  oppBestReplySan: string | null
  oppBestDefenseProb: number | null
  ourFollowUpSan: string | null
  ourFollowUpProb: number | null
  probSelf: number
  probOppRoot: number
  prob1200: number
  prob2450: number
  maturityRatio: number
  oppBookGames: number
  oppBookScorePct: number | null
}): { es: string; en: string } {
  const {
    meta,
    badges,
    defenderProfile,
    humanWinPct,
    humanDrawPct,
    practicalVenom,
    oppBestReplySan,
    oppBestDefenseProb,
    ourFollowUpSan,
    ourFollowUpProb,
    probSelf,
    prob1200,
    prob2450,
    maturityRatio,
    oppBookGames,
    oppBookScorePct
  } = params

  const partsEs: string[] = []
  const partsEn: string[] = []

  if (!meta.inSafeCorridor) {
    partsEs.push(`Fuera del corredor seguro (−${round1(meta.winDropPct)}% Win SF).`)
    partsEn.push(`Outside the safe corridor (−${round1(meta.winDropPct)}% SF Win).`)
  }

  if (badges.includes('handbrake')) {
    partsEs.push(`Freno de mano: consolida la ventaja (${meta.sfEvalLabel}) reduciendo contrajuego.`)
    partsEn.push(`Handbrake: consolidates the advantage (${meta.sfEvalLabel}) while cutting counterplay.`)
  }

  if (badges.includes('weak_line') && oppBookScorePct !== null) {
    partsEs.push(`Línea débil del rival (${oppBookScorePct}% score en ${oppBookGames} part.).`)
    partsEn.push(`Opponent weak line (${oppBookScorePct}% score in ${oppBookGames} games).`)
  } else if (badges.includes('exits_book')) {
    partsEs.push(`Saca a ${defenderProfile.name} de su repertorio registrado.`)
    partsEn.push(`Takes ${defenderProfile.name} out of their recorded repertoire.`)
  } else if (badges.includes('anti_module')) {
    partsEs.push(`Desviación sana anti-módulo (solo ${Math.round(params.probOppRoot * 100)}% esperada a Elo ${defenderProfile.targetOtbElo}).`)
    partsEn.push(`Sound anti-engine sideline (only ${Math.round(params.probOppRoot * 100)}% expected at Elo ${defenderProfile.targetOtbElo}).`)
  }

  if (badges.includes('venom') && oppBestReplySan && oppBestDefenseProb !== null) {
    const defPct = Math.round(oppBestDefenseProb * 100)
    partsEs.push(
      `Veneno +${round1(practicalVenom)}%: la defensa ${oppBestReplySan} solo la encuentra el ${defPct}% a Elo ${defenderProfile.targetOtbElo}.`
    )
    partsEn.push(
      `Venom +${round1(practicalVenom)}%: the defense ${oppBestReplySan} is only found ${defPct}% of the time at Elo ${defenderProfile.targetOtbElo}.`
    )
  } else if (badges.includes('venom')) {
    partsEs.push(`Presión práctica +${round1(practicalVenom)}% sobre la eval. de Stockfish (${round1(humanWinPct)}% esperado humano).`)
    partsEn.push(`Practical pressure +${round1(practicalVenom)}% above Stockfish eval (${round1(humanWinPct)}% human expected score).`)
  }

  if (badges.includes('fragile') && ourFollowUpSan && ourFollowUpProb !== null) {
    partsEs.push(`Exige acertar ${ourFollowUpSan} (${Math.round(ourFollowUpProb * 100)}% prob. humana).`)
    partsEn.push(`Requires finding ${ourFollowUpSan} (${Math.round(ourFollowUpProb * 100)}% human prob.).`)
  }

  if (badges.includes('mature')) {
    partsEs.push(`Jugada madura: ${Math.round(prob1200 * 100)}% en 1200 → ${Math.round(prob2450 * 100)}% en 2450 (${round1(maturityRatio)}x).`)
    partsEn.push(`Mature move: ${Math.round(prob1200 * 100)}% at 1200 → ${Math.round(prob2450 * 100)}% at 2450 (${round1(maturityRatio)}x).`)
  } else if (badges.includes('creative')) {
    partsEs.push(`Sorpresa estética sana (${Math.round(prob1200 * 100)}% en 1200, ${round1(meta.winDropPct)}% caída SF).`)
    partsEn.push(`Sound creative idea (${Math.round(prob1200 * 100)}% at 1200, ${round1(meta.winDropPct)}% SF drop).`)
  }

  if (badges.includes('pet_line') && oppBookScorePct !== null) {
    partsEs.push(`Ojo: línea cómoda del rival (${oppBookScorePct}% en ${oppBookGames} part.).`)
    partsEn.push(`Heads up: opponent comfort line (${oppBookScorePct}% in ${oppBookGames} games).`)
  }

  if (partsEs.length === 0) {
    if (meta.sfRank === 1) {
      partsEs.push(`Mejor jugada de Stockfish (${meta.sfEvalLabel}); ${round1(humanDrawPct)}% tablas humanas y ${Math.round(probSelf * 100)}% natural para ti.`)
      partsEn.push(`Top Stockfish choice (${meta.sfEvalLabel}); ${round1(humanDrawPct)}% human draw rate and ${Math.round(probSelf * 100)}% natural for you.`)
    } else {
      partsEs.push(`Alternativa segura (−${round1(meta.winDropPct)}% Win SF) con ${round1(humanWinPct)}% esperado humano vs Elo ${defenderProfile.targetOtbElo}.`)
      partsEn.push(`Sound alternative (−${round1(meta.winDropPct)}% SF Win) with ${round1(humanWinPct)}% human score vs Elo ${defenderProfile.targetOtbElo}.`)
    }
  }

  return {
    es: partsEs.slice(0, 2).join(' '),
    en: partsEn.slice(0, 2).join(' ')
  }
}

/**
 * Evaluates Stockfish's top MultiPV candidate moves through Maia-3 and player/opponent
 * statistical profiles in a single batched ONNX inference pass.
 */
export async function evaluateHumanCompassPosition(params: {
  fen: string
  ply: number
  sfEvaluation: EngineEvaluation
  maia: Pick<MaiaEngine, 'evaluateBatch'>
  moverProfile: CompassActorProfile
  defenderProfile: CompassActorProfile
  intent: CompassIntent
}): Promise<CompassEvaluationResult> {
  const { fen, ply, sfEvaluation, maia, moverProfile, defenderProfile, intent } = params
  const rootChess = new Chess(fen)
  const turn = rootChess.turn()
  const { nonPawn: baseMaterialNonPawn, queens: queensBefore } = countNonPawnMaterial(rootChess)

  const sortedLines = [...sfEvaluation.lines]
    .filter((l) => l.pv.length > 0 && l.pv[0].length >= 4)
    .sort((a, b) => a.multipv - b.multipv)

  if (sortedLines.length === 0) {
    return {
      fen,
      turn,
      ply,
      intent,
      effectiveMaxWinDropPct: COMPASS_INTENT_LABELS[intent].maxWinDropPct,
      handbrakeRecommended: false,
      moverName: moverProfile.name,
      defenderName: defenderProfile.name,
      moverOtbElo: moverProfile.targetOtbElo,
      defenderOtbElo: defenderProfile.targetOtbElo,
      candidates: []
    }
  }

  const bestCpWhite = lineToWhite(sortedLines[0], fen)
  const bestSfWinPct = turn === 'w' ? sfWinPercentWhite(bestCpWhite) : 100 - sfWinPercentWhite(bestCpWhite)
  const moverCpBefore = turn === 'w' ? bestCpWhite : -bestCpWhite
  const handbrakeRecommended =
    moverCpBefore >= 180 && (moverProfile.needsConversionBrake || intent === 'close_out')
  const baseMaxDrop = COMPASS_INTENT_LABELS[intent].maxWinDropPct
  const effectiveMaxWinDropPct =
    handbrakeRecommended && intent === 'balanced' ? Math.min(baseMaxDrop, 2.5) : baseMaxDrop

  const seenUci = new Set<string>()
  const parsed: ParsedMoveMeta[] = []

  for (let i = 0; i < sortedLines.length; i += 1) {
    const line = sortedLines[i]
    const firstUci = line.pv[0]
    if (seenUci.has(firstUci)) continue
    const clone = new Chess(fen)
    const moveObj = tryUciMove(clone, firstUci)
    if (!moveObj) continue
    seenUci.add(firstUci)

    const fenAfter = clone.fen()
    const isCheckmate = clone.isCheckmate()
    const isDraw = !isCheckmate && clone.isDraw()
    const isGameOver = clone.isGameOver()
    const { nonPawn: materialAfterNonPawn, queens: queensOnBoardAfter } = countNonPawnMaterial(clone)

    let replyUci: string | null = null
    let replySan: string | null = null
    let followUpFen: string | null = null
    let followUpUci: string | null = null
    let followUpSan: string | null = null

    if (!isGameOver && line.pv.length >= 2) {
      const replyMove = tryUciMove(clone, line.pv[1])
      if (replyMove) {
        replyUci = `${replyMove.from}${replyMove.to}${replyMove.promotion ?? ''}`
        replySan = replyMove.san
        if (line.pv.length >= 3 && !clone.isGameOver()) {
          const tempFollowFen = clone.fen()
          const followMove = tryUciMove(clone, line.pv[2])
          if (followMove) {
            followUpFen = tempFollowFen
            followUpUci = `${followMove.from}${followMove.to}${followMove.promotion ?? ''}`
            followUpSan = followMove.san
          }
        }
      }
    }

    const sfEvalWhiteCp = lineToWhite(line, fen)
    const sfWinPct = turn === 'w' ? sfWinPercentWhite(sfEvalWhiteCp) : 100 - sfWinPercentWhite(sfEvalWhiteCp)
    const winDropPct = Math.max(0, bestSfWinPct - sfWinPct)
    const moverCpAfter = turn === 'w' ? sfEvalWhiteCp : -sfEvalWhiteCp
    const sfRank = parsed.length + 1
    const throwsClearLead = moverCpBefore >= 180 && moverCpAfter < 85
    const inSafeCorridor =
      sfRank === 1 || (winDropPct <= effectiveMaxWinDropPct && !throwsClearLead)

    parsed.push({
      uci: firstUci,
      san: moveObj.san,
      from: moveObj.from,
      to: moveObj.to,
      promotion: moveObj.promotion,
      moveObj,
      fenAfter,
      isCheckmate,
      isDraw,
      isGameOver,
      followUpFen,
      followUpUci,
      followUpSan,
      replyUci,
      replySan,
      sfRank,
      sfEvalWhiteCp,
      sfEvalLabel: formatEvaluation(sfEvalWhiteCp),
      sfWinPct: round1(sfWinPct),
      winDropPct: round1(winDropPct),
      moverCpAfter,
      inSafeCorridor,
      pv: line.pv,
      materialAfterNonPawn,
      queensOnBoardAfter
    })
  }

  // Keep up to 5 safe corridor candidates (always keeping Stockfish #1).
  // If fewer than 2 are safe, include the closest out-of-corridor move for comparison.
  const safeList = parsed.filter((c) => c.inSafeCorridor).slice(0, 5)
  const selected: ParsedMoveMeta[] = [...safeList]
  if (selected.length < 2 && parsed.length > selected.length) {
    const nextUnsafe = parsed.find((c) => !c.inSafeCorridor)
    if (nextUnsafe) selected.push(nextUnsafe)
  }

  if (selected.length === 0) {
    return {
      fen,
      turn,
      ply,
      intent,
      effectiveMaxWinDropPct,
      handbrakeRecommended,
      moverName: moverProfile.name,
      defenderName: defenderProfile.name,
      moverOtbElo: moverProfile.targetOtbElo,
      defenderOtbElo: defenderProfile.targetOtbElo,
      candidates: []
    }
  }

  // Build single batched Maia-3 request (<= 17 items total)
  const batchItems: Array<{ fen: string; eloSelf: number; eloOppo: number }> = [
    { fen, eloSelf: moverProfile.maiaElo, eloOppo: defenderProfile.maiaElo }, // 0: self
    { fen, eloSelf: moverProfile.maiaCeilingElo, eloOppo: defenderProfile.maiaElo }, // 1: ceiling
    { fen, eloSelf: defenderProfile.maiaElo, eloOppo: moverProfile.maiaElo }, // 2: opp root
    { fen, eloSelf: 1200, eloOppo: 1200 }, // 3: 1200
    { fen, eloSelf: 2450, eloOppo: 2450 } // 4: 2450
  ]

  const afterIndex: Array<number | null> = []
  const followIndex: Array<number | null> = []

  for (const meta of selected) {
    if (!meta.isGameOver) {
      afterIndex.push(batchItems.length)
      batchItems.push({
        fen: meta.fenAfter,
        eloSelf: defenderProfile.maiaElo,
        eloOppo: moverProfile.maiaElo
      })
    } else {
      afterIndex.push(null)
    }

    if (meta.followUpFen && meta.followUpUci && hasAtLeastTwoMoves(meta.followUpFen)) {
      followIndex.push(batchItems.length)
      batchItems.push({
        fen: meta.followUpFen,
        eloSelf: moverProfile.maiaCeilingElo,
        eloOppo: defenderProfile.maiaElo
      })
    } else {
      followIndex.push(null)
    }
  }

  const evals: MaiaEvaluation[] = await maia.evaluateBatch(batchItems, 20)
  const rootSelf = evals[0]
  const rootCeiling = evals[1]
  const rootOpp = evals[2]
  const root1200 = evals[3]
  const root2450 = evals[4]

  const findProb = (ev: MaiaEvaluation | undefined, uci: string | null): number => {
    if (!ev || !uci) return 0
    return ev.moves.find((m) => m.uci === uci)?.prob ?? 0
  }

  const rootFenKey = normalizeFenKey(fen)
  const oppMovesAtRoot =
    defenderProfile.bookPositionsCount > 0 && ply <= 24
      ? defenderProfile.bookIndex.get(rootFenKey) ?? []
      : []

  const weights = getIntentWeights(intent, handbrakeRecommended)
  const rawCandidates: CompassCandidate[] = []

  for (let i = 0; i < selected.length; i += 1) {
    const meta = selected[i]
    const probSelf = findProb(rootSelf, meta.uci)
    const probCeiling = findProb(rootCeiling, meta.uci)
    const probOppRoot = findProb(rootOpp, meta.uci)
    const prob1200 = findProb(root1200, meta.uci)
    const prob2450 = findProb(root2450, meta.uci)
    const maturityRatio = round1(prob2450 / Math.max(MAIA_PROB_FLOOR, prob1200))

    let humanWinPct = 50
    let humanDrawPct = 0
    let humanLossPct = 50
    let oppBestDefenseProb: number | null = null

    if (meta.isCheckmate) {
      humanWinPct = 100
      humanDrawPct = 0
      humanLossPct = 0
    } else if (meta.isDraw) {
      humanWinPct = 0
      humanDrawPct = 100
      humanLossPct = 0
    } else {
      const aIdx = afterIndex[i]
      const evAfter = aIdx !== null ? evals[aIdx] : undefined
      if (evAfter) {
        const wdl = evAfter.wdlWhite
        const winP = turn === 'w' ? wdl.whiteWin : wdl.blackWin
        const lossP = turn === 'w' ? wdl.blackWin : wdl.whiteWin
        humanWinPct = round1(winP * 100)
        humanDrawPct = round1(wdl.draw * 100)
        humanLossPct = round1(lossP * 100)
        if (meta.replyUci) {
          oppBestDefenseProb = round4(findProb(evAfter, meta.replyUci))
        }
      }
    }

    const humanExpectedScore = round1(humanWinPct + 0.5 * humanDrawPct)
    const practicalVenom = round1(humanExpectedScore - meta.sfWinPct)

    let ourFollowUpProb: number | null = null
    let isFragile = false
    const fIdx = followIndex[i]
    if (fIdx !== null && meta.followUpUci) {
      const evFollow = evals[fIdx]
      if (evFollow) {
        const p = findProb(evFollow, meta.followUpUci)
        const topNatural = evFollow.moves[0]?.prob ?? 0
        ourFollowUpProb = round4(p)
        isFragile = p < 0.14 && (topNatural >= 0.32 || probCeiling < 0.08)
      }
    }

    // Repertoire / anti-prep lookup against defender's empirical DB tree
    let bookStatus: CompassCandidate['bookStatus'] = null
    let oppBookGames = 0
    let oppBookScorePct: number | null = null

    if (defenderProfile.bookPositionsCount > 0 && ply <= 24) {
      const afterKey = normalizeFenKey(meta.fenAfter)
      const matched = oppMovesAtRoot.find((m) => m.san === meta.san)
      const repliesAtAfter = defenderProfile.bookIndex.get(afterKey) ?? []
      if (matched) {
        oppBookGames = matched.games
        oppBookScorePct = matched.scorePercent
        if (matched.scorePercent <= 42) bookStatus = 'weak_line'
        else if (matched.games >= 2 && matched.scorePercent >= 65) bookStatus = 'pet_line'
        else bookStatus = 'known_line'
      } else if (oppMovesAtRoot.length > 0 && repliesAtAfter.length === 0) {
        bookStatus = 'exits_book'
      }
    }

    const isAntiModule =
      ply <= 24 &&
      meta.inSafeCorridor &&
      meta.winDropPct <= 3.5 &&
      probOppRoot <= 0.12 &&
      probSelf <= 0.25 &&
      humanDrawPct <= 36

    // Sub-scores normalized to 0..100
    const venomScore = clamp(
      round1(
        50 +
          practicalVenom * 2.1 +
          (humanExpectedScore - 50) * 0.45 +
          (oppBestDefenseProb !== null ? (0.35 - oppBestDefenseProb) * 40 : 0) -
          (humanDrawPct > 35 ? (humanDrawPct - 35) * 0.75 : 0)
      ),
      0,
      100
    )

    const playabilityScore = clamp(
      round1(
        48 +
          probSelf * 65 +
          probCeiling * 25 +
          (ourFollowUpProb !== null ? ourFollowUpProb * 35 : 8) -
          (isFragile ? 28 : 0) -
          meta.winDropPct * 6.5
      ),
      0,
      100
    )

    const isMature =
      meta.inSafeCorridor && meta.winDropPct <= 3.0 && prob2450 >= 0.18 && maturityRatio >= 2.2
    const isCreative =
      meta.inSafeCorridor && meta.winDropPct <= 2.5 && prob1200 <= 0.08 && !isFragile

    const beautyScore = clamp(
      round1(
        35 +
          clamp((maturityRatio - 1) * 18, -10, 40) +
          prob2450 * 45 +
          (isCreative ? 24 : 0) +
          (isMature ? 18 : 0) -
          meta.winDropPct * 5
      ),
      0,
      100
    )

    const styleEval = computeStyleScore({
      meta,
      moverProfile,
      defenderProfile,
      baseMaterialNonPawn,
      queensBefore,
      handbrakeActive: handbrakeRecommended,
      probSelf,
      maturityRatio
    })

    let antiPrepScore = 48
    if (bookStatus === 'weak_line') antiPrepScore = 96
    else if (bookStatus === 'exits_book') antiPrepScore = 90
    else if (bookStatus === 'pet_line') antiPrepScore = 18
    else if (bookStatus === 'known_line') antiPrepScore = 40
    else if (isAntiModule) antiPrepScore = 84
    else if (ply <= 24) antiPrepScore = clamp(round1(70 - probOppRoot * 95), 25, 82)
    else antiPrepScore = clamp(round1(55 - probOppRoot * 40), 25, 75)

    const practicalScore = round1(
      weights.venom * venomScore +
        weights.playability * playabilityScore +
        weights.beauty * beautyScore +
        weights.style * styleEval.score +
        weights.antiPrep * antiPrepScore
    )

    const badges: CompassBadge[] = []
    if (meta.sfRank === 1) badges.push('top_engine')
    if (styleEval.tagsHandbrake) badges.push('handbrake')
    if (meta.inSafeCorridor && practicalVenom >= 8.0 && meta.winDropPct <= 6.0) badges.push('venom')
    if (isFragile) badges.push('fragile')
    if (isMature) badges.push('mature')
    if (isCreative) badges.push('creative')
    if (bookStatus === 'weak_line') badges.push('weak_line')
    else if (bookStatus === 'exits_book') badges.push('exits_book')
    else if (bookStatus === 'pet_line') badges.push('pet_line')
    else if (isAntiModule) badges.push('anti_module')
    if (styleEval.styleFit && badges.length < 4) badges.push('style_fit')

    const reason = buildReasons({
      meta,
      badges,
      defenderProfile,
      humanWinPct,
      humanDrawPct,
      practicalVenom,
      oppBestReplySan: meta.replySan,
      oppBestDefenseProb,
      ourFollowUpSan: meta.followUpSan,
      ourFollowUpProb,
      probSelf,
      probOppRoot,
      prob1200,
      prob2450,
      maturityRatio,
      oppBookGames,
      oppBookScorePct
    })

    rawCandidates.push({
      uci: meta.uci,
      san: meta.san,
      from: meta.from,
      to: meta.to,
      pv: meta.pv,
      sfRank: meta.sfRank,
      compassRank: 0,
      sfEvalWhiteCp: meta.sfEvalWhiteCp,
      sfEvalLabel: meta.sfEvalLabel,
      sfWinPct: meta.sfWinPct,
      winDropPct: meta.winDropPct,
      inSafeCorridor: meta.inSafeCorridor,
      humanWinPct,
      humanDrawPct,
      humanLossPct,
      humanExpectedScore,
      practicalVenom,
      probSelf: round4(probSelf),
      probCeiling: round4(probCeiling),
      probOppRoot: round4(probOppRoot),
      prob1200: round4(prob1200),
      prob2450: round4(prob2450),
      maturityRatio,
      oppBestReplySan: meta.replySan,
      oppBestDefenseProb,
      ourFollowUpSan: meta.followUpSan,
      ourFollowUpProb,
      isFragile,
      bookStatus,
      oppBookGames,
      oppBookScorePct,
      practicalScore,
      subScores: {
        venom: venomScore,
        playability: playabilityScore,
        beauty: beautyScore,
        style: styleEval.score,
        antiPrep: antiPrepScore
      },
      badges,
      reasonEs: reason.es,
      reasonEn: reason.en
    })
  }

  // Safe corridor moves ALWAYS outrank unsafe comparison moves
  rawCandidates.sort((a, b) => {
    if (a.inSafeCorridor !== b.inSafeCorridor) return a.inSafeCorridor ? -1 : 1
    if (Math.abs(b.practicalScore - a.practicalScore) > 0.05) {
      return b.practicalScore - a.practicalScore
    }
    return a.sfRank - b.sfRank
  })

  const finalized = rawCandidates.map((c, idx) => {
    const badges = idx === 0 && c.inSafeCorridor ? (['top_practical', ...c.badges] as CompassBadge[]) : c.badges
    return {
      ...c,
      compassRank: idx + 1,
      badges
    }
  })

  return {
    fen,
    turn,
    ply,
    intent,
    effectiveMaxWinDropPct,
    handbrakeRecommended,
    moverName: moverProfile.name,
    defenderName: defenderProfile.name,
    moverOtbElo: moverProfile.targetOtbElo,
    defenderOtbElo: defenderProfile.targetOtbElo,
    candidates: finalized
  }
}
