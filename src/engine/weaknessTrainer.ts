import { Chess } from 'chess.js'
import type { FollowedPlayer, Game, GamePhase } from '../types'
import { buildReplay, getHeader } from '../lib/pgn'
import { normalizeName, START_FEN } from '../lib/utils'
import type { FullGameAnalysis } from './analysis'
import { detectOpening } from './openings'
import { detectGameAnomaly, detectPlayerSide, type PlayerCoachingProfile } from './playerProfile'

export type WeaknessKind = 'opening' | 'phase' | 'conversion' | 'defense'
export type CloneEloPreset = 'learning' | 'challenge' | 'actual'
export type TrainingStartMode = 'start' | 'key_position'

export interface DetectedWeakness {
  id: string
  kind: WeaknessKind
  titleEs: string
  titleEn: string
  subtitleEs: string
  subtitleEn: string
  severity: number
  games: number
  scorePercent: number | null
  avgAcpl: number | null
  side?: 'w' | 'b'
  eco?: string
  openingName?: string
  phase?: GamePhase
}

export interface RecommendedClonePlan {
  learningElo: number
  challengeElo: number
  actualOpponentElo: number
  recommendedPreset: CloneEloPreset
  reasonEs: string
  reasonEn: string
}

export interface TrainingGameRecommendation {
  game: Game
  source: 'player' | 'library'
  playerSide: 'w' | 'b'
  opponentName: string
  opponentElo: number | null
  eco: string | null
  openingName: string | null
  analyzed: boolean
  plies: number
  score: number
  reasonsEs: string[]
  reasonsEn: string[]
  clonePlan: RecommendedClonePlan
  keyPly: number
  keyFen: string
  keyMovesSan: string[]
  keyReasonEs: string
  keyReasonEn: string
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function round25(v: number): number {
  return Math.round(v / 25) * 25
}

const KEYWORD_ALIASES: Array<{ terms: string[]; match: string[] }> = [
  { terms: ['francesa', 'french', 'frances'], match: ['french', 'francesa', 'c0', 'c1'] },
  {
    terms: ['caro', 'caro-kann', 'carokann', 'caro kann'],
    match: ['caro-kann', 'caro', 'b10', 'b11', 'b12', 'b13', 'b14', 'b15', 'b16', 'b17', 'b18', 'b19']
  },
  {
    terms: ['siciliana', 'sicilian'],
    match: ['sicilian', 'siciliana', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9']
  },
  { terms: ['italiana', 'italian'], match: ['italian', 'giuoco', 'c50', 'c53', 'c54', 'c55'] },
  { terms: ['espanola', 'española', 'ruy lopez', 'spanish'], match: ['ruy lopez', 'spanish', 'c6', 'c7', 'c8', 'c9'] },
  { terms: ['londres', 'london'], match: ['london', 'londres', 'd02'] },
  {
    terms: ['india de rey', 'kings indian', "king's indian", 'kid'],
    match: ["king's indian", 'kings indian', 'e6', 'e7', 'e8', 'e9']
  },
  {
    terms: ['gambito de dama', 'queens gambit', "queen's gambit"],
    match: ["queen's gambit", 'queens gambit', 'd06', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6']
  },
  { terms: ['eslava', 'slav'], match: ['slav', 'eslava', 'd1'] },
  { terms: ['escandinava', 'scandinavian'], match: ['scandinavian', 'escandinava', 'b01'] },
  { terms: ['pirc', 'moderna', 'modern'], match: ['pirc', 'modern', 'b06', 'b07', 'b08', 'b09'] },
  { terms: ['holandesa', 'dutch'], match: ['dutch', 'holandesa', 'a8', 'a9'] },
  { terms: ['inglesa', 'english'], match: ['english', 'inglesa', 'a1', 'a2', 'a3'] },
  { terms: ['nimzo'], match: ['nimzo-indian', 'nimzo', 'e2', 'e3', 'e4', 'e5'] },
  { terms: ['petroff', 'petrov', 'rusa'], match: ['petrov', 'petroff', 'russian', 'c42', 'c43'] },
  { terms: ['philidor'], match: ['philidor', 'c41'] }
]

const PHASE_LABEL_ES: Record<GamePhase, string> = {
  opening: 'Apertura',
  middlegame: 'Medio juego',
  endgame: 'Finales'
}

const PHASE_LABEL_EN: Record<GamePhase, string> = {
  opening: 'Opening',
  middlegame: 'Middlegame',
  endgame: 'Endgames'
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

export function weaknessMatchesQuery(weakness: DetectedWeakness, query: string): boolean {
  const q = normalizeQuery(query)
  if (!q) return true
  const hay = normalizeQuery(
    [
      weakness.titleEs,
      weakness.titleEn,
      weakness.subtitleEs,
      weakness.subtitleEn,
      weakness.openingName ?? '',
      weakness.eco ?? '',
      weakness.phase ?? '',
      weakness.kind
    ].join(' ')
  )
  if (hay.includes(q)) return true

  if (q.includes('final') || q.includes('endgame')) {
    if (weakness.phase === 'endgame' || hay.includes('endgame') || hay.includes('finales')) return true
  }
  if (q.includes('medio') || q.includes('middle')) {
    if (weakness.phase === 'middlegame' || hay.includes('middlegame') || hay.includes('medio juego')) return true
  }
  if (q.includes('conver') && weakness.kind === 'conversion') return true
  if ((q.includes('defens') || q.includes('presion') || q.includes('pressure')) && weakness.kind === 'defense') {
    return true
  }
  if (
    (q.includes('apertura') || q.includes('opening')) &&
    (weakness.kind === 'opening' || weakness.phase === 'opening')
  ) {
    return true
  }

  const tokens = q.split(/\s+/).filter((token) => token.length >= 2)
  if (tokens.length > 1 && tokens.every((token) => hay.includes(token))) return true

  for (const alias of KEYWORD_ALIASES) {
    if (alias.terms.some((term) => q.includes(normalizeQuery(term)))) {
      if (alias.match.some((match) => hay.includes(normalizeQuery(match)))) return true
    }
  }
  return false
}

export function detectPlayerWeaknesses(profile: PlayerCoachingProfile): DetectedWeakness[] {
  const out: DetectedWeakness[] = []
  const overallAcpl = profile.overall.avgAcpl ?? 55
  const overallAcc = profile.overall.avgAccuracy ?? 75

  // 1) Opening repertoire weaknesses by color (White & Black)
  const scanSide = (rows: PlayerCoachingProfile['repertoireWhite'], side: 'w' | 'b') => {
    for (const row of rows) {
      if (row.games < 2) continue
      const accGap = row.avgAccuracy !== null ? Math.max(0, overallAcc - row.avgAccuracy) : 0
      const lowScore = row.scorePercent < 52
      const lowAcc = row.avgAccuracy !== null && row.avgAccuracy < overallAcc - 4
      if (!lowScore && !lowAcc) continue
      const severity = Math.round((Math.max(0, 58 - row.scorePercent) * 1.15 + accGap * 1.8) * 10) / 10
      const sideLabelEs = side === 'w' ? 'Blancas' : 'Negras'
      const sideLabelEn = side === 'w' ? 'White' : 'Black'
      out.push({
        id: `opening:${side}:${row.eco}:${normalizeQuery(row.name)}`,
        kind: 'opening',
        titleEs: `${row.name} (${sideLabelEs})`,
        titleEn: `${row.name} (${sideLabelEn})`,
        subtitleEs: `${row.eco} · ${row.games} part. · ${row.scorePercent}% pts${row.avgAccuracy !== null ? ` · ${row.avgAccuracy}% prec.` : ''}`,
        subtitleEn: `${row.eco} · ${row.games} games · ${row.scorePercent}% score${row.avgAccuracy !== null ? ` · ${row.avgAccuracy}% acc.` : ''}`,
        severity,
        games: row.games,
        scorePercent: row.scorePercent,
        avgAcpl: null,
        side,
        eco: row.eco,
        openingName: row.name
      })
    }
  }

  scanSide(profile.repertoireWhite, 'w')
  scanSide(profile.repertoireBlack, 'b')

  // 2) Game-phase weaknesses (opening, middlegame, endgame)
  const phaseOrder: GamePhase[] = ['opening', 'middlegame', 'endgame']
  const eligiblePhases = phaseOrder
    .map((phase) => ({ phase, stats: profile.phases[phase] }))
    .filter((p) => p.stats.gamesWithPhase >= 2 && p.stats.avgAcpl !== null)
    .sort((a, b) => (b.stats.avgAcpl ?? 0) - (a.stats.avgAcpl ?? 0))

  for (let i = 0; i < eligiblePhases.length; i += 1) {
    const { phase, stats } = eligiblePhases[i]
    const acpl = stats.avgAcpl ?? overallAcpl
    const gap = acpl - overallAcpl
    if (gap < 5 && i > 0) continue
    const severity =
      Math.round(Math.max(12, 22 + gap * 1.4 + (stats.blunders / Math.max(1, stats.gamesWithPhase)) * 6) * 10) / 10
    out.push({
      id: `phase:${phase}`,
      kind: 'phase',
      titleEs: PHASE_LABEL_ES[phase],
      titleEn: PHASE_LABEL_EN[phase],
      subtitleEs: `${stats.gamesWithPhase} part. · ACPL ${acpl}${stats.avgAccuracy !== null ? ` · ${stats.avgAccuracy}% prec.` : ''}`,
      subtitleEn: `${stats.gamesWithPhase} games · ACPL ${acpl}${stats.avgAccuracy !== null ? ` · ${stats.avgAccuracy}% acc.` : ''}`,
      severity,
      games: stats.gamesWithPhase,
      scorePercent: null,
      avgAcpl: acpl,
      phase
    })
  }

  // 3) Competitive process: conversion of winning advantages
  if (profile.process.advantagedGames >= 2 && (profile.process.conversionRate ?? 100) < 70) {
    const conv = profile.process.conversionRate ?? 0
    const severity = Math.round((Math.max(0, 75 - conv) * 0.9 + profile.process.advantagedGames * 1.5) * 10) / 10
    out.push({
      id: 'conversion:main',
      kind: 'conversion',
      titleEs: 'Conversión de ventajas',
      titleEn: 'Advantage conversion',
      subtitleEs: `${profile.process.advantagedGames} part. con ventaja · ${conv}% convertidas`,
      subtitleEn: `${profile.process.advantagedGames} advantaged games · ${conv}% converted`,
      severity,
      games: profile.process.advantagedGames,
      scorePercent: conv,
      avgAcpl: null
    })
  }

  // 4) Competitive process: defense under pressure / equal-or-losing errors
  const ba = profile.process.blunderAnatomy
  if (ba.total >= 3) {
    const defShare = (ba.byContext.equal + ba.byContext.losing) / ba.total
    if (defShare >= 0.55) {
      const pct = Math.round(defShare * 100)
      out.push({
        id: 'defense:main',
        kind: 'defense',
        titleEs: 'Defensa bajo presión',
        titleEn: 'Defense under pressure',
        subtitleEs: `${pct}% de los blunders en posiciones igualadas o inferiores (${ba.byContext.equal + ba.byContext.losing}/${ba.total})`,
        subtitleEn: `${pct}% of blunders occur in equal or worse positions (${ba.byContext.equal + ba.byContext.losing}/${ba.total})`,
        severity: Math.round((20 + defShare * 35) * 10) / 10,
        games: profile.analyzedGames,
        scorePercent: null,
        avgAcpl: null
      })
    }
  }

  out.sort((a, b) => b.severity - a.severity || b.games - a.games)

  // Guarantee baseline options when a player has few/no analyzed games yet
  const ensured = [...out]
  const baselinePhases: GamePhase[] = ['opening', 'middlegame', 'endgame']
  for (const phase of baselinePhases) {
    if (ensured.length >= 3) break
    if (ensured.some((w) => w.kind === 'phase' && w.phase === phase)) continue
    ensured.push({
      id: `phase:${phase}`,
      kind: 'phase',
      titleEs: PHASE_LABEL_ES[phase],
      titleEn: PHASE_LABEL_EN[phase],
      subtitleEs: 'Práctica general recomendada',
      subtitleEn: 'Recommended baseline practice',
      severity: phase === 'endgame' ? 10 : phase === 'middlegame' ? 9 : 8,
      games: profile.phases[phase].gamesWithPhase,
      scorePercent: null,
      avgAcpl: profile.phases[phase].avgAcpl,
      phase
    })
  }

  return ensured
}

export function computeRecommendedCloneElo(params: {
  playerElo: number
  opponentElo: number | null
  weaknessScorePercent: number | null
}): RecommendedClonePlan {
  const playerElo = clamp(Math.round(params.playerElo || 1450), 700, 2600)
  const rawOpp = params.opponentElo && Number.isFinite(params.opponentElo) ? params.opponentElo : null
  const actualOpponentElo = clamp(Math.round(rawOpp ?? playerElo + 50), 800, 2600)
  const lowScore = params.weaknessScorePercent !== null && params.weaknessScorePercent < 30

  const learningElo = clamp(round25(lowScore ? playerElo - 50 : playerElo + 75), 800, 2400)
  const challengeCap = Math.min(rawOpp ?? playerElo + 180, playerElo + 180)
  const challengeElo = clamp(round25(challengeCap), Math.min(2450, learningElo + 50), 2500)

  const reasonEs = lowScore
    ? `Score bajo (<30%) en esta debilidad: arrancamos en ${learningElo} (−50) para fijar planes antes de subir.`
    : `Zona de aprendizaje (+75 sobre tu Elo ${playerElo}): rival exigente pero ganable (${learningElo}).`
  const reasonEn = lowScore
    ? `Low score (<30%) in this weakness: starting at ${learningElo} (−50) to build confidence first.`
    : `Learning zone (+75 above your Elo ${playerElo}): challenging yet winnable (${learningElo}).`

  return {
    learningElo,
    challengeElo,
    actualOpponentElo,
    recommendedPreset: 'learning',
    reasonEs,
    reasonEn
  }
}

function queryMatchesGame(
  query: string,
  eco: string | null,
  openingName: string | null,
  phaseHints: { hasEndgame: boolean; hasMiddlegame: boolean; hadAdvantage: boolean; hadDefenseError: boolean }
): { matched: boolean; scoreBonus: number; labelEs?: string; labelEn?: string } {
  const q = normalizeQuery(query)
  if (!q) return { matched: true, scoreBonus: 0 }

  // Phase / topic keywords
  if (q.includes('final') || q.includes('endgame')) {
    return phaseHints.hasEndgame
      ? { matched: true, scoreBonus: 42, labelEs: 'Llega al final', labelEn: 'Reaches an endgame' }
      : { matched: false, scoreBonus: 0 }
  }
  if (q.includes('medio') || q.includes('middle')) {
    return phaseHints.hasMiddlegame
      ? { matched: true, scoreBonus: 36, labelEs: 'Medio juego rico', labelEn: 'Rich middlegame' }
      : { matched: false, scoreBonus: 0 }
  }
  if (q.includes('conver')) {
    return phaseHints.hadAdvantage
      ? { matched: true, scoreBonus: 42, labelEs: 'Ventaja a convertir', labelEn: 'Advantage to convert' }
      : { matched: false, scoreBonus: 0 }
  }
  if (q.includes('defens') || q.includes('presion') || q.includes('pressure')) {
    return phaseHints.hadDefenseError
      ? { matched: true, scoreBonus: 42, labelEs: 'Defensa bajo presión', labelEn: 'Defense under pressure' }
      : { matched: false, scoreBonus: 0 }
  }
  if (q.includes('apertura') || q.includes('opening')) {
    return { matched: true, scoreBonus: 20, labelEs: 'Estudio de apertura', labelEn: 'Opening study' }
  }

  const hay = normalizeQuery(`${eco ?? ''} ${openingName ?? ''}`)
  if (hay && hay.includes(q)) {
    return { matched: true, scoreBonus: 44, labelEs: 'Coincide con tu búsqueda', labelEn: 'Matches your search' }
  }

  for (const alias of KEYWORD_ALIASES) {
    if (alias.terms.some((t) => q.includes(normalizeQuery(t)))) {
      if (alias.match.some((m) => hay.includes(normalizeQuery(m)))) {
        return {
          matched: true,
          scoreBonus: 44,
          labelEs: 'Coincide con el tema buscado',
          labelEn: 'Matches target opening/defense'
        }
      }
      return { matched: false, scoreBonus: 0 }
    }
  }

  return { matched: false, scoreBonus: 0 }
}

function extractKeyPosition(params: {
  game: Game
  analysis: FullGameAnalysis | null
  playerSide: 'w' | 'b'
  focusKind: WeaknessKind
  focusPhase?: GamePhase
}): {
  keyPly: number
  keyFen: string
  keyMovesSan: string[]
  keyReasonEs: string
  keyReasonEn: string
} {
  const { game, analysis, playerSide, focusKind, focusPhase } = params
  let replay
  try {
    replay = buildReplay(game.pgn)
  } catch {
    return {
      keyPly: 0,
      keyFen: START_FEN,
      keyMovesSan: [],
      keyReasonEs: 'Inicio desde jugada 1.',
      keyReasonEn: 'Starts from move 1.'
    }
  }

  const allSans = replay.moves.map((m) => m.san)
  if (allSans.length < 4) {
    return {
      keyPly: 0,
      keyFen: replay.startFen || START_FEN,
      keyMovesSan: [],
      keyReasonEs: 'Inicio desde jugada 1.',
      keyReasonEn: 'Starts from move 1.'
    }
  }

  const ownMoves = analysis?.moves.filter((m) => (m.ply % 2 === 1 ? 'w' : 'b') === playerSide) ?? []
  const firstCritical = ownMoves.find((m) => {
    const drop = m.winPercentDrop ?? 0
    if (drop < 10) return false
    if (focusKind === 'opening') return m.ply <= 20
    if (focusKind === 'phase' && focusPhase) return m.phase === focusPhase
    if (focusKind === 'conversion') {
      const moverCp = playerSide === 'w' ? m.scoreBeforeWhite : -m.scoreBeforeWhite
      return moverCp >= 150
    }
    if (focusKind === 'defense') {
      const moverCp = playerSide === 'w' ? m.scoreBeforeWhite : -m.scoreBeforeWhite
      return moverCp <= 60
    }
    return true
  })

  let targetPly: number
  let keyReasonEs: string
  let keyReasonEn: string

  if (focusKind === 'opening') {
    const base = firstCritical ? firstCritical.ply - 2 : 12
    targetPly = clamp(base, 6, Math.min(16, allSans.length - 2))
    keyReasonEs = `Tabiya de apertura (jugada ${Math.ceil(targetPly / 2)}): asegura llegar al esquema exacto.`
    keyReasonEn = `Opening tabiya (move ${Math.ceil(targetPly / 2)}): guarantees reaching the exact structure.`
  } else if (firstCritical) {
    targetPly = clamp(firstCritical.ply - 2, 2, allSans.length - 2)
    keyReasonEs = `2 medias jugadas antes del momento crítico (jugada ${Math.ceil(firstCritical.ply / 2)}).`
    keyReasonEn = `2 plies before the critical moment (move ${Math.ceil(firstCritical.ply / 2)}).`
  } else if (focusKind === 'phase' && focusPhase === 'endgame') {
    const firstEg = analysis?.moves.find((m) => m.phase === 'endgame')?.ply
    targetPly = clamp(firstEg ?? Math.round(allSans.length * 0.65), 2, allSans.length - 2)
    keyReasonEs = `Entrada al final (jugada ${Math.ceil(targetPly / 2)}).`
    keyReasonEn = `Endgame transition (move ${Math.ceil(targetPly / 2)}).`
  } else if (focusKind === 'phase' && focusPhase === 'middlegame') {
    targetPly = clamp(20, 6, Math.max(6, allSans.length - 4))
    keyReasonEs = `Inicio del medio juego (jugada ${Math.ceil(targetPly / 2)}).`
    keyReasonEn = `Middlegame start (move ${Math.ceil(targetPly / 2)}).`
  } else {
    targetPly = clamp(12, 4, Math.max(4, allSans.length - 2))
    keyReasonEs = `Posición clave (jugada ${Math.ceil(targetPly / 2)}).`
    keyReasonEn = `Key position (move ${Math.ceil(targetPly / 2)}).`
  }

  // Ensure the prefix replays cleanly from the standard start position
  const chess = new Chess()
  const keyMovesSan: string[] = []
  if (replay.startFen === START_FEN) {
    for (let i = 0; i < Math.min(targetPly, allSans.length); i += 1) {
      try {
        const mv = chess.move(allSans[i])
        if (!mv) break
        keyMovesSan.push(mv.san)
      } catch {
        break
      }
    }
  }

  return {
    keyPly: keyMovesSan.length,
    keyFen: chess.fen(),
    keyMovesSan,
    keyReasonEs,
    keyReasonEn
  }
}

const WHITE_ELO_RE = /\[WhiteElo\s+"([^"]+)"\]/i
const BLACK_ELO_RE = /\[BlackElo\s+"([^"]+)"\]/i
const ECO_RE = /\[ECO\s+"([^"]+)"\]/i
const OPENING_RE = /\[Opening\s+"([^"]+)"\]/i

function parseHeaderInt(pgn: string, re: RegExp): number | null {
  const match = pgn.match(re)
  if (!match) return null
  const val = Number.parseInt(match[1], 10)
  return Number.isFinite(val) && val > 0 ? val : null
}

function parseHeaderStr(pgn: string, re: RegExp): string | null {
  const match = pgn.match(re)
  const val = match?.[1]?.trim()
  return val && val !== '?' ? val : null
}

function getGameOpeningAndElos(
  game: Game,
  analysis: FullGameAnalysis | null
): {
  eco: string | null
  openingName: string | null
  whiteElo: number | null
  blackElo: number | null
  plies: number
} {
  const whiteElo = parseHeaderInt(game.pgn, WHITE_ELO_RE)
  const blackElo = parseHeaderInt(game.pgn, BLACK_ELO_RE)
  const headerEco = parseHeaderStr(game.pgn, ECO_RE)
  const headerOpening = parseHeaderStr(game.pgn, OPENING_RE)
  let eco = analysis?.opening?.eco ?? headerEco
  let openingName = analysis?.opening?.name ?? headerOpening
  let plies = analysis?.moves.length ?? 0

  if (plies < 16 || !eco || !openingName) {
    try {
      const replay = buildReplay(game.pgn)
      plies = Math.max(plies, replay.moves.length)
      if (!eco) eco = getHeader(replay.headers, 'ECO')
      if (!openingName) openingName = getHeader(replay.headers, 'Opening')
      if (!eco || !openingName) {
        const detected = detectOpening(
          replay.moves.slice(0, 16).map((m) => m.san),
          { ...(eco ? { eco } : {}), ...(openingName ? { opening: openingName } : {}) }
        )
        if (detected) {
          eco = eco ?? detected.eco
          openingName = openingName ?? detected.name
        }
      }
    } catch {
      // Ignore malformed PGNs
    }
  }

  return { eco, openingName, whiteElo, blackElo, plies }
}

function openingBaseName(name: string): string {
  return name.split(':')[0].trim()
}

export function searchTrainingTopics(params: {
  query: string
  side: 'all' | 'w' | 'b'
  weaknesses: DetectedWeakness[]
  profile: PlayerCoachingProfile
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>
  playerGames: Game[]
  libraryGames?: Game[]
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
  limit?: number
}): DetectedWeakness[] {
  const { side, weaknesses, profile, player, playerGames, analyses } = params
  const limit = Math.max(1, params.limit ?? 5)
  const trimmed = params.query.trim()

  const sideOk = (wSide?: 'w' | 'b') => side === 'all' || !wSide || wSide === side

  if (!trimmed) {
    return weaknesses.filter((w) => sideOk(w.side)).slice(0, limit)
  }

  const out: DetectedWeakness[] = []
  const seenKeys = new Set<string>()
  const seenBaseNames = new Set<string>()

  const addOpening = (item: DetectedWeakness) => {
    const base = normalizeQuery(openingBaseName(item.openingName ?? item.titleEn))
    const key = `opening:${item.side ?? 'any'}:${base}`
    if (seenKeys.has(key)) return
    if (!item.side && seenBaseNames.has(base)) return
    seenKeys.add(key)
    if (base) seenBaseNames.add(base)
    out.push(item)
  }

  // 1) Matching already-detected weaknesses
  for (const w of weaknesses) {
    if (!sideOk(w.side)) continue
    if (!weaknessMatchesQuery(w, trimmed)) continue
    if (w.kind === 'opening') {
      addOpening(w)
    } else if (!seenKeys.has(w.id)) {
      seenKeys.add(w.id)
      out.push(w)
    }
  }

  // 2) Matching openings from the player's full repertoire (even if not flagged as weaknesses)
  const scanRepertoire = (rows: PlayerCoachingProfile['repertoireWhite'], repSide: 'w' | 'b') => {
    if (side !== 'all' && side !== repSide) return
    const sideLabelEs = repSide === 'w' ? 'Blancas' : 'Negras'
    const sideLabelEn = repSide === 'w' ? 'White' : 'Black'
    for (const row of rows) {
      const baseName = openingBaseName(row.name)
      const candidate: DetectedWeakness = {
        id: `search:rep:${repSide}:${row.eco}:${normalizeQuery(baseName)}`,
        kind: 'opening',
        titleEs: `${row.name} (${sideLabelEs})`,
        titleEn: `${row.name} (${sideLabelEn})`,
        subtitleEs: `${row.eco} · ${row.games} part. · ${row.scorePercent}% pts${row.avgAccuracy !== null ? ` · ${row.avgAccuracy}% prec.` : ''}`,
        subtitleEn: `${row.eco} · ${row.games} games · ${row.scorePercent}% score${row.avgAccuracy !== null ? ` · ${row.avgAccuracy}% acc.` : ''}`,
        severity: Math.max(1, 50 - row.scorePercent * 0.4 + Math.min(row.games, 10)),
        games: row.games,
        scorePercent: row.scorePercent,
        avgAcpl: null,
        side: repSide,
        eco: row.eco,
        openingName: baseName
      }
      if (!weaknessMatchesQuery(candidate, trimmed)) continue
      addOpening(candidate)
    }
  }

  scanRepertoire(profile.repertoireWhite, 'w')
  scanRepertoire(profile.repertoireBlack, 'b')

  // 3) Matching openings discovered directly in playerGames and libraryGames
  const grouped = new Map<
    string,
    {
      eco: string | null
      openingName: string
      side?: 'w' | 'b'
      count: number
      fromPlayer: boolean
    }
  >()

  const inspectGames = (games: Game[], isPlayerSource: boolean) => {
    for (const game of games) {
      const analysis = analyses.get(game.id)?.analysis ?? null
      const meta = getGameOpeningAndElos(game, analysis)
      if (!meta.openingName || meta.plies < 16 || detectGameAnomaly(meta.plies) !== null) continue
      const detectedSide = isPlayerSource ? detectPlayerSide(player, game) : null
      if (isPlayerSource && !detectedSide) continue
      if (side !== 'all' && isPlayerSource && detectedSide !== side) continue

      const qRes = queryMatchesGame(trimmed, meta.eco, meta.openingName, {
        hasEndgame: false,
        hasMiddlegame: false,
        hadAdvantage: false,
        hadDefenseError: false
      })
      if (!qRes.matched) continue

      const baseName = openingBaseName(meta.openingName)
      const normBase = normalizeQuery(baseName)
      if (!normBase) continue

      const topicSide: 'w' | 'b' | undefined = isPlayerSource
        ? (detectedSide ?? undefined)
        : side !== 'all'
          ? side
          : undefined
      const key = `${topicSide ?? 'any'}:${normBase}`
      const existing = grouped.get(key)
      if (existing) {
        existing.count += 1
        existing.eco = existing.eco ?? meta.eco
        existing.fromPlayer = existing.fromPlayer || isPlayerSource
      } else {
        grouped.set(key, {
          eco: meta.eco,
          openingName: baseName,
          side: topicSide,
          count: 1,
          fromPlayer: isPlayerSource
        })
      }
    }
  }

  inspectGames(playerGames, true)
  inspectGames(params.libraryGames ?? [], false)

  const sortedGroups = [...grouped.values()].sort(
    (a, b) => (b.fromPlayer ? 1 : 0) - (a.fromPlayer ? 1 : 0) || b.count - a.count
  )

  for (const g of sortedGroups) {
    const sideLabelEs = g.side === 'w' ? ' (Blancas)' : g.side === 'b' ? ' (Negras)' : ''
    const sideLabelEn = g.side === 'w' ? ' (White)' : g.side === 'b' ? ' (Black)' : ''
    const sourceEs = g.fromPlayer ? 'disponibles' : 'en biblioteca'
    const sourceEn = g.fromPlayer ? 'available' : 'in library'
    const candidate: DetectedWeakness = {
      id: `search:game:${g.side ?? 'any'}:${normalizeQuery(g.openingName)}`,
      kind: 'opening',
      titleEs: `${g.openingName}${sideLabelEs}`,
      titleEn: `${g.openingName}${sideLabelEn}`,
      subtitleEs: `${g.eco ? `${g.eco} · ` : ''}${g.count} part. ${sourceEs}`,
      subtitleEn: `${g.eco ? `${g.eco} · ` : ''}${g.count} ${g.count === 1 ? 'game' : 'games'} ${sourceEn}`,
      severity: g.count + (g.fromPlayer ? 5 : 0),
      games: g.count,
      scorePercent: null,
      avgAcpl: null,
      ...(g.side ? { side: g.side } : {}),
      ...(g.eco ? { eco: g.eco } : {}),
      openingName: g.openingName
    }
    addOpening(candidate)
  }

  // 4) Phase / theme keyword fallback topics
  const nq = normalizeQuery(trimmed)
  const addPhaseFallback = (phase: GamePhase) => {
    const id = `phase:${phase}`
    if (seenKeys.has(id) || out.some((item) => item.kind === 'phase' && item.phase === phase)) return
    const stats = profile.phases[phase]
    seenKeys.add(id)
    out.push({
      id,
      kind: 'phase',
      titleEs: PHASE_LABEL_ES[phase],
      titleEn: PHASE_LABEL_EN[phase],
      subtitleEs: stats.gamesWithPhase > 0 ? `${stats.gamesWithPhase} part. · Práctica por tema` : 'Práctica por tema',
      subtitleEn: stats.gamesWithPhase > 0 ? `${stats.gamesWithPhase} games · Topic practice` : 'Topic practice',
      severity: 5,
      games: stats.gamesWithPhase,
      scorePercent: null,
      avgAcpl: stats.avgAcpl,
      phase
    })
  }

  if (nq.includes('final') || nq.includes('endgame')) {
    addPhaseFallback('endgame')
  }
  if (nq.includes('medio') || nq.includes('middle')) {
    addPhaseFallback('middlegame')
  }
  if (nq.includes('apertura') || nq.includes('opening')) {
    if (!out.some((item) => item.kind === 'opening' || item.phase === 'opening')) {
      addPhaseFallback('opening')
    }
  }
  if (nq.includes('conver') && !out.some((item) => item.kind === 'conversion')) {
    out.push({
      id: 'conversion:main',
      kind: 'conversion',
      titleEs: 'Conversión de ventajas',
      titleEn: 'Advantage conversion',
      subtitleEs: 'Práctica por tema',
      subtitleEn: 'Topic practice',
      severity: 5,
      games: profile.process.advantagedGames,
      scorePercent: profile.process.conversionRate,
      avgAcpl: null
    })
  }
  if (
    (nq.includes('defens') || nq.includes('presion') || nq.includes('pressure')) &&
    !out.some((item) => item.kind === 'defense')
  ) {
    out.push({
      id: 'defense:main',
      kind: 'defense',
      titleEs: 'Defensa bajo presión',
      titleEn: 'Defense under pressure',
      subtitleEs: 'Práctica por tema',
      subtitleEn: 'Topic practice',
      severity: 5,
      games: profile.analyzedGames,
      scorePercent: null,
      avgAcpl: null
    })
  }

  return out.slice(0, limit)
}

export function findBestTrainingGames(params: {
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>
  profile: PlayerCoachingProfile
  weakness: DetectedWeakness | null
  customQuery?: string
  customSide?: 'all' | 'w' | 'b'
  playerGames: Game[]
  libraryGames?: Game[]
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
  playerElo: number
  limit?: number
}): TrainingGameRecommendation[] {
  const { player, weakness, playerGames, analyses, playerElo } = params
  const limit = Math.max(1, params.limit ?? 3)
  const customQuery = params.customQuery?.trim() ?? ''
  const customSide = params.customSide ?? 'all'
  const usingCustom = customQuery.length > 0

  const seenIds = new Set<string>()
  const candidates: Array<{ game: Game; source: 'player' | 'library' }> = []
  for (const g of playerGames) {
    if (seenIds.has(g.id)) continue
    seenIds.add(g.id)
    candidates.push({ game: g, source: 'player' })
  }
  for (const g of params.libraryGames ?? []) {
    if (seenIds.has(g.id)) continue
    seenIds.add(g.id)
    candidates.push({ game: g, source: 'library' })
  }

  const scored: TrainingGameRecommendation[] = []

  for (const { game, source } of candidates) {
    const analysis = analyses.get(game.id)?.analysis ?? null
    const meta = getGameOpeningAndElos(game, analysis)
    const plies = meta.plies
    if (plies < 16 || detectGameAnomaly(plies) !== null) continue

    let playerSide: 'w' | 'b'
    if (source === 'player') {
      const detected = detectPlayerSide(player, game)
      if (!detected) continue
      playerSide = detected
    } else {
      if (customSide !== 'all') {
        playerSide = customSide
      } else if (weakness?.side) {
        playerSide = weakness.side
      } else {
        const wDiff = Math.abs((meta.whiteElo ?? playerElo) - playerElo)
        const bDiff = Math.abs((meta.blackElo ?? playerElo) - playerElo)
        playerSide = wDiff <= bDiff ? 'w' : 'b'
      }
    }

    if (customSide !== 'all' && playerSide !== customSide) {
      continue
    }

    const eco = meta.eco
    const openingName = meta.openingName

    const ownMoves = analysis?.moves.filter((m) => (m.ply % 2 === 1 ? 'w' : 'b') === playerSide) ?? []
    const oppMoves = analysis?.moves.filter((m) => (m.ply % 2 === 1 ? 'w' : 'b') !== playerSide) ?? []
    const instructiveErrors = ownMoves.filter((m) => (m.winPercentDrop ?? 0) >= 10).length
    const hasEndgame = Boolean(analysis?.moves.some((m) => m.phase === 'endgame')) || plies >= 64
    const hasMiddlegame = Boolean(analysis?.moves.some((m) => m.phase === 'middlegame')) || plies >= 28
    const hadAdvantage = ownMoves.some((m) => {
      const cp = playerSide === 'w' ? m.scoreBeforeWhite : -m.scoreBeforeWhite
      return cp >= 150
    })
    const hadDefenseError = ownMoves.some((m) => {
      const cp = playerSide === 'w' ? m.scoreBeforeWhite : -m.scoreBeforeWhite
      return cp <= 60 && (m.winPercentDrop ?? 0) >= 10
    })
    const opponentAcpl = oppMoves.length
      ? oppMoves.reduce((s, m) => s + Math.min(300, Math.max(0, m.centipawnLoss ?? 0)), 0) / oppMoves.length
      : null

    const opponentName = playerSide === 'w' ? game.black : game.white
    const opponentElo = playerSide === 'w' ? meta.blackElo : meta.whiteElo

    let score = 0
    const reasonsEs: string[] = []
    const reasonsEn: string[] = []
    let focusKind: WeaknessKind = weakness?.kind ?? 'phase'
    let focusPhase: GamePhase | undefined = weakness?.phase

    if (usingCustom) {
      const qRes = queryMatchesGame(customQuery, eco, openingName, {
        hasEndgame,
        hasMiddlegame,
        hadAdvantage,
        hadDefenseError
      })
      if (!qRes.matched) continue
      score += qRes.scoreBonus
      if (qRes.labelEs && qRes.labelEn) {
        reasonsEs.push(qRes.labelEs)
        reasonsEn.push(qRes.labelEn)
      }
      const nq = normalizeQuery(customQuery)
      if (nq.includes('final') || nq.includes('endgame')) {
        focusKind = 'phase'
        focusPhase = 'endgame'
      } else if (nq.includes('medio') || nq.includes('middle')) {
        focusKind = 'phase'
        focusPhase = 'middlegame'
      } else if (nq.includes('conver')) {
        focusKind = 'conversion'
      } else if (nq.includes('defens') || nq.includes('presion')) {
        focusKind = 'defense'
      } else {
        focusKind = 'opening'
      }
    } else if (weakness) {
      if (weakness.kind === 'opening') {
        const ecoMatch = Boolean(weakness.eco && eco && eco.toUpperCase() === weakness.eco.toUpperCase())
        const nameMatch = Boolean(
          weakness.openingName &&
          openingName &&
          normalizeQuery(openingName).includes(normalizeQuery(weakness.openingName.split(':')[0]))
        )
        const sideMatch = !weakness.side || playerSide === weakness.side
        if ((ecoMatch || nameMatch) && sideMatch) {
          score += 42
          reasonsEs.push(`Misma apertura (${eco ?? openingName})`)
          reasonsEn.push(`Exact opening (${eco ?? openingName})`)
        } else if (ecoMatch || nameMatch) {
          score += 22
        } else {
          continue
        }
      } else if (weakness.kind === 'phase') {
        if (weakness.phase === 'endgame' && hasEndgame) {
          score += 38
          reasonsEs.push('Llega a un final instructivo')
          reasonsEn.push('Reaches an instructive endgame')
        } else if (weakness.phase === 'middlegame' && hasMiddlegame) {
          score += 34
          reasonsEs.push('Medio juego con decisiones clave')
          reasonsEn.push('Middlegame with key decisions')
        } else if (weakness.phase === 'opening') {
          score += 28
          reasonsEs.push('Esquema claro de apertura')
          reasonsEn.push('Clear opening structure')
        } else {
          continue
        }
      } else if (weakness.kind === 'conversion') {
        if (hadAdvantage) {
          score += 42
          reasonsEs.push('Incluye ventaja clara para convertir')
          reasonsEn.push('Includes a clear edge to convert')
        } else {
          continue
        }
      } else if (weakness.kind === 'defense') {
        if (hadDefenseError) {
          score += 42
          reasonsEs.push('Momento crítico de defensa bajo presión')
          reasonsEn.push('Critical defense moment under pressure')
        } else {
          continue
        }
      }
    }

    // Own-game priority
    if (source === 'player') {
      score += 8
      reasonsEs.push('Partida propia')
      reasonsEn.push('Your own game')
    } else {
      reasonsEs.push('De la biblioteca analizada')
      reasonsEn.push('From analyzed library')
    }

    // Zone of proximal development for opponent Elo
    if (opponentElo !== null && Number.isFinite(opponentElo)) {
      const diff = opponentElo - playerElo
      if (diff >= -50 && diff <= 200) {
        score += 24
        reasonsEs.push(`Rival en rango de aprendizaje (${opponentElo})`)
        reasonsEn.push(`Opponent in learning zone (${opponentElo})`)
      } else if (Math.abs(diff) <= 300) {
        score += 10
      } else if (Math.abs(diff) > 350) {
        score -= 10
      }
    }

    // Pedagogical quality signals
    if (analysis) {
      score += 16
      reasonsEs.push('Análisis completo listo')
      reasonsEn.push('Full analysis ready')
    }
    if (plies >= 28 && plies <= 120) {
      score += 14
    } else if (plies >= 20) {
      score += 6
    }
    if (instructiveErrors >= 1 && instructiveErrors <= 3) {
      score += 12
      reasonsEs.push(
        `${instructiveErrors} momento${instructiveErrors === 1 ? '' : 's'} crítico${instructiveErrors === 1 ? '' : 's'} claro${instructiveErrors === 1 ? '' : 's'}`
      )
      reasonsEn.push(`${instructiveErrors} clear critical moment${instructiveErrors === 1 ? '' : 's'}`)
    } else if (instructiveErrors > 3) {
      score += 4
    }
    if (opponentAcpl !== null && opponentAcpl <= 65) {
      score += 8
    }

    const clonePlan = computeRecommendedCloneElo({
      playerElo,
      opponentElo,
      weaknessScorePercent: usingCustom ? null : (weakness?.scorePercent ?? null)
    })

    const key = extractKeyPosition({
      game,
      analysis,
      playerSide,
      focusKind,
      focusPhase
    })

    scored.push({
      game,
      source,
      playerSide,
      opponentName: opponentName || (source === 'player' ? 'Rival' : 'Opponent'),
      opponentElo,
      eco,
      openingName,
      analyzed: Boolean(analysis),
      plies,
      score: Math.round(score * 10) / 10,
      reasonsEs: reasonsEs.slice(0, 4),
      reasonsEn: reasonsEn.slice(0, 4),
      clonePlan,
      ...key
    })
  }

  // Deduplicate identical normalized opponent+opening duplicates if needed, keep highest score
  scored.sort((a, b) => b.score - a.score || (b.analyzed ? 1 : 0) - (a.analyzed ? 1 : 0) || b.plies - a.plies)
  const unique: TrainingGameRecommendation[] = []
  const seenKey = new Set<string>()
  for (const item of scored) {
    const k = `${item.game.id}:${normalizeName(item.opponentName)}`
    if (seenKey.has(k)) continue
    seenKey.add(k)
    unique.push(item)
    if (unique.length >= limit) break
  }

  return unique
}
