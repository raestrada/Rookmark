import { Chess } from 'chess.js'
import type { FollowedPlayer, Game, ParsedGame } from '../types'
import { buildReplay, parsePgnGames } from '../lib/pgn'
import { detectOpening, type OpeningFamily } from './openings'
import { detectPlayerSide, type PlayerCoachingProfile } from './playerProfile'
import { ARCHETYPE_LABELS, type ArchetypeId, type PlayerArchetype } from './playerArchetype'
import { classifyChessSchool, type ChessSchoolProfile } from './chessSchool'
import { CURATED_MASTER_GAMES, type CuratedMasterGame, type ImprovementFocusId } from './curatedMasterGames'

export type StudyAngle = 'balanced' | 'style' | 'improve'

export interface OpeningSeed {
  eco: string
  name: string
  uci: string
  perspective: 'w' | 'b'
  reason: 'repertoire' | 'weak_opening' | 'style_match' | 'improve_focus'
  family: OpeningFamily
}

export interface PlayerStudyBrief {
  playerId: string
  playerName: string
  shortName: string
  analyzedGames: number
  totalGames: number
  archetype: PlayerArchetype | null
  chessSchool: ChessSchoolProfile | null
  strengthFocus: ImprovementFocusId
  improvementFocus: ImprovementFocusId
  strengthLabelEs: string
  strengthLabelEn: string
  improvementLabelEs: string
  improvementLabelEn: string
  topOpening: { eco: string; name: string; color: 'w' | 'b' } | null
  weakOpening: { eco: string; name: string; color: 'w' | 'b'; scorePercent: number } | null
  seeds: OpeningSeed[]
}

export interface MasterGameRecommendation {
  key: string
  source: 'lichess-masters' | 'curated'
  titleEs: string
  titleEn: string
  white: string
  black: string
  whiteElo?: number
  blackElo?: number
  year?: number
  event?: string
  result: string
  eco: string
  opening: string
  perspective: 'w' | 'b'
  whyEs: string
  whyEn: string
  watchForEs: string[]
  watchForEn: string[]
  lichessId?: string
  lichessUrl?: string
  parsedGame: ParsedGame
  historyReset?: boolean
}

const FOCUS_LABELS: Record<ImprovementFocusId, { es: string; en: string }> = {
  tactics: { es: 'Cálculo táctico', en: 'Tactical calculation' },
  attack: { es: 'Ataque e iniciativa', en: 'Attack & initiative' },
  prophylaxis: { es: 'Profilaxis y defensa', en: 'Prophylaxis & defense' },
  endgame: { es: 'Técnica de finales', en: 'Endgame technique' },
  positional: { es: 'Estrategia posicional', en: 'Positional strategy' },
  opening: { es: 'Salida de apertura', en: 'Opening play' },
  conversion: { es: 'Conversión de ventaja', en: 'Advantage conversion' }
}

const ARCHETYPE_SEEDS: Record<ArchetypeId, OpeningSeed[]> = {
  attacker: [
    {
      eco: 'B90',
      name: 'Sicilian Najdorf',
      uci: 'e2e4,c7c5,g1f3,d7d6,d2d4,c5d4,f3d4,g8f6,b1c3,a7a6',
      perspective: 'w',
      reason: 'style_match',
      family: 'semi-open'
    },
    {
      eco: 'C50',
      name: 'Italian Game',
      uci: 'e2e4,e7e5,g1f3,b8c6,f1c4,f8c5',
      perspective: 'w',
      reason: 'style_match',
      family: 'open'
    },
    {
      eco: 'E61',
      name: "King's Indian Defense",
      uci: 'd2d4,g8f6,c2c4,g7g6,b1c3,f8g7,e2e4,d7d6',
      perspective: 'b',
      reason: 'style_match',
      family: 'semi-closed'
    },
    {
      eco: 'C15',
      name: 'French Winawer',
      uci: 'e2e4,e7e6,d2d4,d7d5,b1c3,f8b4',
      perspective: 'b',
      reason: 'style_match',
      family: 'semi-open'
    }
  ],
  tactician: [
    {
      eco: 'B70',
      name: 'Sicilian Dragon',
      uci: 'e2e4,c7c5,g1f3,d7d6,d2d4,c5d4,f3d4,g8f6,b1c3,g7g6',
      perspective: 'w',
      reason: 'style_match',
      family: 'semi-open'
    },
    {
      eco: 'C45',
      name: 'Scotch Game',
      uci: 'e2e4,e7e5,g1f3,b8c6,d2d4,e5d4,f3d4',
      perspective: 'w',
      reason: 'style_match',
      family: 'open'
    },
    {
      eco: 'D85',
      name: 'Grünfeld Defense',
      uci: 'd2d4,g8f6,c2c4,g7g6,b1c3,d7d5,c4d5,f6d5',
      perspective: 'b',
      reason: 'style_match',
      family: 'semi-closed'
    },
    {
      eco: 'C55',
      name: 'Two Knights Defense',
      uci: 'e2e4,e7e5,g1f3,b8c6,f1c4,g8f6',
      perspective: 'b',
      reason: 'style_match',
      family: 'open'
    }
  ],
  endgame_technician: [
    {
      eco: 'C65',
      name: 'Ruy Lopez: Berlin',
      uci: 'e2e4,e7e5,g1f3,b8c6,f1b5,g8f6',
      perspective: 'w',
      reason: 'style_match',
      family: 'open'
    },
    {
      eco: 'E00',
      name: 'Catalan Opening',
      uci: 'd2d4,g8f6,c2c4,e7e6,g2g3,d7d5',
      perspective: 'w',
      reason: 'style_match',
      family: 'semi-closed'
    },
    {
      eco: 'D30',
      name: "Queen's Gambit Declined",
      uci: 'd2d4,d7d5,c2c4,e7e6,b1c3,g8f6',
      perspective: 'w',
      reason: 'style_match',
      family: 'closed'
    },
    {
      eco: 'B15',
      name: 'Caro-Kann Defense',
      uci: 'e2e4,c7c6,d2d4,d7d5,b1c3,d5e4',
      perspective: 'b',
      reason: 'style_match',
      family: 'semi-open'
    }
  ],
  prophylactic: [
    {
      eco: 'C84',
      name: 'Ruy Lopez: Closed',
      uci: 'e2e4,e7e5,g1f3,b8c6,f1b5,a7a6,b5a4,g8f6,e1g1,f8e7',
      perspective: 'w',
      reason: 'style_match',
      family: 'open'
    },
    {
      eco: 'E12',
      name: "Queen's Indian Defense",
      uci: 'd2d4,g8f6,c2c4,e7e6,g1f3,b7b6',
      perspective: 'b',
      reason: 'style_match',
      family: 'semi-closed'
    },
    {
      eco: 'E20',
      name: 'Nimzo-Indian Defense',
      uci: 'd2d4,g8f6,c2c4,e7e6,b1c3,f8b4',
      perspective: 'b',
      reason: 'style_match',
      family: 'semi-closed'
    },
    {
      eco: 'A15',
      name: 'English Opening',
      uci: 'c2c4,g8f6,b1c3,e7e6',
      perspective: 'w',
      reason: 'style_match',
      family: 'flank'
    }
  ],
  universal: [
    {
      eco: 'C70',
      name: 'Ruy Lopez: Morphy',
      uci: 'e2e4,e7e5,g1f3,b8c6,f1b5,a7a6,b5a4,g8f6',
      perspective: 'w',
      reason: 'style_match',
      family: 'open'
    },
    {
      eco: 'D35',
      name: 'QGD Exchange',
      uci: 'd2d4,d7d5,c2c4,e7e6,b1c3,g8f6,c4d5,e6d5',
      perspective: 'w',
      reason: 'style_match',
      family: 'closed'
    },
    {
      eco: 'B31',
      name: 'Sicilian Rossolimo',
      uci: 'e2e4,c7c5,g1f3,b8c6,f1b5',
      perspective: 'w',
      reason: 'style_match',
      family: 'semi-open'
    },
    {
      eco: 'E20',
      name: 'Nimzo-Indian Defense',
      uci: 'd2d4,g8f6,c2c4,e7e6,b1c3,f8b4',
      perspective: 'b',
      reason: 'style_match',
      family: 'semi-closed'
    }
  ],
  practical_fighter: [
    {
      eco: 'B33',
      name: 'Sicilian Sveshnikov',
      uci: 'e2e4,c7c5,g1f3,b8c6,d2d4,c5d4,f3d4,g8f6,b1c3,e7e5',
      perspective: 'b',
      reason: 'style_match',
      family: 'semi-open'
    },
    {
      eco: 'D43',
      name: 'Semi-Slav Defense',
      uci: 'd2d4,d7d5,c2c4,c7c6,g1f3,g8f6,b1c3,e7e6',
      perspective: 'b',
      reason: 'style_match',
      family: 'closed'
    },
    {
      eco: 'C03',
      name: 'French Tarrasch',
      uci: 'e2e4,e7e6,d2d4,d7d5,b1d2',
      perspective: 'w',
      reason: 'style_match',
      family: 'semi-open'
    },
    {
      eco: 'D02',
      name: 'London System',
      uci: 'd2d4,d7d5,g1f3,g8f6,c1f4',
      perspective: 'w',
      reason: 'style_match',
      family: 'closed'
    }
  ]
}

const FOCUS_SEEDS: Record<ImprovementFocusId, OpeningSeed[]> = {
  tactics: [
    {
      eco: 'B90',
      name: 'Sicilian Najdorf',
      uci: 'e2e4,c7c5,g1f3,d7d6,d2d4,c5d4,f3d4,g8f6,b1c3,a7a6',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'semi-open'
    },
    {
      eco: 'C45',
      name: 'Scotch Game',
      uci: 'e2e4,e7e5,g1f3,b8c6,d2d4,e5d4,f3d4',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'open'
    }
  ],
  attack: [
    {
      eco: 'C53',
      name: 'Italian Giuoco Piano',
      uci: 'e2e4,e7e5,g1f3,b8c6,f1c4,f8c5,c2c3',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'open'
    },
    {
      eco: 'E61',
      name: "King's Indian Defense",
      uci: 'd2d4,g8f6,c2c4,g7g6,b1c3,f8g7',
      perspective: 'b',
      reason: 'improve_focus',
      family: 'semi-closed'
    }
  ],
  prophylaxis: [
    {
      eco: 'C84',
      name: 'Ruy Lopez: Closed',
      uci: 'e2e4,e7e5,g1f3,b8c6,f1b5,a7a6,b5a4,g8f6,e1g1,f8e7',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'open'
    },
    {
      eco: 'B12',
      name: 'Caro-Kann Advance',
      uci: 'e2e4,c7c6,d2d4,d7d5,e4e5',
      perspective: 'b',
      reason: 'improve_focus',
      family: 'semi-open'
    }
  ],
  endgame: [
    {
      eco: 'E00',
      name: 'Catalan Opening',
      uci: 'd2d4,g8f6,c2c4,e7e6,g2g3,d7d5',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'semi-closed'
    },
    {
      eco: 'D30',
      name: "Queen's Gambit Declined",
      uci: 'd2d4,d7d5,c2c4,e7e6,b1c3,g8f6',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'closed'
    }
  ],
  positional: [
    {
      eco: 'E20',
      name: 'Nimzo-Indian Defense',
      uci: 'd2d4,g8f6,c2c4,e7e6,b1c3,f8b4',
      perspective: 'b',
      reason: 'improve_focus',
      family: 'semi-closed'
    },
    {
      eco: 'D10',
      name: 'Slav Defense',
      uci: 'd2d4,d7d5,c2c4,c7c6,g1f3,g8f6',
      perspective: 'b',
      reason: 'improve_focus',
      family: 'closed'
    }
  ],
  opening: [
    {
      eco: 'C54',
      name: 'Giuoco Pianissimo',
      uci: 'e2e4,e7e5,g1f3,b8c6,f1c4,f8c5,d2d3',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'open'
    },
    {
      eco: 'D06',
      name: "Queen's Gambit",
      uci: 'd2d4,d7d5,c2c4,e7e6',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'closed'
    }
  ],
  conversion: [
    {
      eco: 'D35',
      name: 'QGD Exchange',
      uci: 'd2d4,d7d5,c2c4,e7e6,b1c3,g8f6,c4d5,e6d5',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'closed'
    },
    {
      eco: 'B31',
      name: 'Sicilian Rossolimo',
      uci: 'e2e4,c7c5,g1f3,b8c6,f1b5',
      perspective: 'w',
      reason: 'improve_focus',
      family: 'semi-open'
    }
  ]
}

const ARCHETYPE_LEGENDS: Record<ArchetypeId, string[]> = {
  attacker: ['kasparov', 'tal', 'firouzja', 'topalov', 'nepomniachtchi', 'shirov', 'gukesh', 'wei'],
  tactician: ['polgar', 'shirov', 'fischer', 'tal', 'anand', 'praggnanandhaa', 'abdusattorov', 'rapport'],
  endgame_technician: ['carlsen', 'karpov', 'capablanca', 'kramnik', 'rubinstein', 'caruana', 'ding'],
  prophylactic: ['karpov', 'petrosian', 'kramnik', 'leko', 'ding', 'so', 'giri'],
  universal: ['carlsen', 'anand', 'caruana', 'fischer', 'kasparov', 'aronian', 'spassky'],
  practical_fighter: ['korchnoi', 'ivanchuk', 'nakamura', 'carlsen', 'mamedyarov', 'duda', 'aronian']
}

const SEEN_STORAGE_PREFIX = 'rookmark:master-spotlight:v1:'
const MAX_SEEN_KEYS = 250

export function shortDisplayName(name: string): string {
  if (name.includes(',')) {
    const [last, first] = name.split(',').map((s) => s.trim())
    const firstWord = first?.split(/\s+/)[0] ?? ''
    const lastWord = last?.split(/\s+/)[0] ?? ''
    if (firstWord && lastWord) {
      const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
      return `${cap(firstWord)} ${cap(lastWord)}`
    }
  }
  return name.split(/\s+/).slice(0, 2).join(' ')
}

export function loadSeenMasterGameKeys(playerId: string): string[] {
  try {
    const raw = localStorage.getItem(`${SEEN_STORAGE_PREFIX}${playerId}`)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function markMasterGameSeen(playerId: string, key: string): string[] {
  const current = loadSeenMasterGameKeys(playerId)
  const next = current.includes(key) ? current : [...current, key].slice(-MAX_SEEN_KEYS)
  try {
    localStorage.setItem(`${SEEN_STORAGE_PREFIX}${playerId}`, JSON.stringify(next))
  } catch {
    // Ignore storage quota errors
  }
  return next
}

export function clearSeenMasterGameKeys(playerId: string): void {
  try {
    localStorage.removeItem(`${SEEN_STORAGE_PREFIX}${playerId}`)
  } catch {
    // Ignore
  }
}

function extractOpeningUciFromGame(
  pgn: string,
  maxPlies = 8
): { uci: string; eco: string; name: string; family: OpeningFamily } | null {
  try {
    const replay = buildReplay(pgn)
    if (replay.moves.length < 4) return null
    const sans = replay.moves.slice(0, 14).map((m) => m.san)
    const detected = detectOpening(sans)
    const plyCount = Math.max(4, Math.min(maxPlies, detected?.matchedPlies ?? 6, replay.moves.length))
    const uci = replay.moves
      .slice(0, plyCount)
      .map((m) => m.uci)
      .join(',')
    return {
      uci,
      eco: detected?.eco ?? 'A00',
      name: detected?.name ?? detected?.eco ?? 'Opening',
      family: detected?.family ?? 'open'
    }
  } catch {
    return null
  }
}

function inferStrengthAndImprovement(profile: PlayerCoachingProfile): {
  strengthFocus: ImprovementFocusId
  improvementFocus: ImprovementFocusId
} {
  if (profile.analyzedGames < 2) {
    return { strengthFocus: 'tactics', improvementFocus: 'positional' }
  }

  const style = profile.style
  const candidates: Array<{ id: ImprovementFocusId; score: number }> = []
  if (style.tactical !== null) candidates.push({ id: 'tactics', score: style.tactical })
  if (style.positional !== null) candidates.push({ id: 'positional', score: style.positional })
  if (style.prophylaxis !== null) candidates.push({ id: 'prophylaxis', score: style.prophylaxis })
  if (style.endgame !== null) candidates.push({ id: 'endgame', score: style.endgame })
  if (style.aggressiveness !== null) {
    // Normalize aggressiveness (typical 25–75) onto ~50–90 scale for fair comparison
    candidates.push({ id: 'attack', score: Math.min(92, Math.max(45, style.aggressiveness + 28)) })
  }

  if (profile.phases.opening.avgAccuracy !== null && profile.phases.opening.gamesWithPhase >= 2) {
    candidates.push({ id: 'opening', score: profile.phases.opening.avgAccuracy })
  }

  if (!candidates.length) {
    return { strengthFocus: 'tactics', improvementFocus: 'endgame' }
  }

  const sorted = [...candidates].sort((a, b) => b.score - a.score)
  const strengthFocus = sorted[0].id
  let improvementFocus = sorted[sorted.length - 1].id
  if (improvementFocus === strengthFocus) {
    improvementFocus = strengthFocus === 'endgame' ? 'tactics' : 'endgame'
  }

  // If blunder rate is high, prioritize tactics or conversion
  const blunderRate = profile.totalBlunders / Math.max(1, profile.analyzedGames)
  if (blunderRate >= 1.6 && improvementFocus !== 'tactics') {
    improvementFocus = 'tactics'
  }

  return { strengthFocus, improvementFocus }
}

/**
 * Builds a concise coaching brief for a followed player so we can fetch
 * master games aligned with their style, repertoire, and improvement goal.
 */
export function buildPlayerStudyBrief(
  player: FollowedPlayer,
  profile: PlayerCoachingProfile,
  games: Game[]
): PlayerStudyBrief {
  const archetype = profile.archetype
  const chessSchool = classifyChessSchool(profile)
  const { strengthFocus, improvementFocus } = inferStrengthAndImprovement(profile)

  // Find most played & weakest opening from repertoire
  const allRep: Array<{
    eco: string
    name: string
    color: 'w' | 'b'
    games: number
    scorePercent: number
    family: OpeningFamily
  }> = [
    ...profile.repertoireWhite.map((r) => ({ ...r, color: 'w' as const })),
    ...profile.repertoireBlack.map((r) => ({ ...r, color: 'b' as const }))
  ]

  const sortedByFreq = [...allRep].sort((a, b) => b.games - a.games)
  const topRep = sortedByFreq[0] ?? null

  const weakCandidates = allRep.filter((r) => r.games >= 2 && r.scorePercent < 52)
  const weakRep = weakCandidates.sort((a, b) => a.scorePercent - b.scorePercent || b.games - a.games)[0] ?? null

  // Extract real UCI opening seeds from the player's own games (works even with 0 Stockfish analyses!)
  const seeds: OpeningSeed[] = []
  const seenSeedUci = new Set<string>()
  const addSeed = (seed: OpeningSeed) => {
    const key = `${seed.perspective}:${seed.uci}`
    if (seenSeedUci.has(key)) return
    seenSeedUci.add(key)
    seeds.push(seed)
  }

  const recentGames = games.slice(0, 35)
  const gameOpeningBuckets = new Map<string, { seed: OpeningSeed; count: number }>()
  for (const g of recentGames) {
    const side = detectPlayerSide(player, g)
    if (!side) continue
    const extracted = extractOpeningUciFromGame(g.pgn, 8)
    if (!extracted) continue
    const bucketKey = `${side}:${extracted.eco}:${extracted.uci}`
    const existing = gameOpeningBuckets.get(bucketKey)
    if (existing) {
      existing.count += 1
    } else {
      const isWeak = Boolean(weakRep && weakRep.eco === extracted.eco && weakRep.color === side)
      gameOpeningBuckets.set(bucketKey, {
        count: 1,
        seed: {
          eco: extracted.eco,
          name: extracted.name,
          uci: extracted.uci,
          perspective: side,
          reason: isWeak ? 'weak_opening' : 'repertoire',
          family: extracted.family
        }
      })
    }
  }

  const topGameSeeds = [...gameOpeningBuckets.values()]
    .sort((a, b) => {
      if (a.seed.reason === 'weak_opening' && b.seed.reason !== 'weak_opening') return -1
      if (b.seed.reason === 'weak_opening' && a.seed.reason !== 'weak_opening') return 1
      return b.count - a.count
    })
    .slice(0, 5)
    .map((b) => b.seed)

  for (const s of topGameSeeds) addSeed(s)

  // Add archetype-aligned and improvement-focus master seeds
  const archetypeId: ArchetypeId = archetype?.id ?? 'universal'
  for (const s of ARCHETYPE_SEEDS[archetypeId]) addSeed(s)
  for (const s of FOCUS_SEEDS[improvementFocus]) addSeed(s)

  const inferredTopOpening = topRep
    ? { eco: topRep.eco, name: topRep.name, color: topRep.color }
    : topGameSeeds[0]
      ? { eco: topGameSeeds[0].eco, name: topGameSeeds[0].name, color: topGameSeeds[0].perspective }
      : null

  return {
    playerId: player.id,
    playerName: player.name,
    shortName: shortDisplayName(player.name),
    analyzedGames: profile.analyzedGames,
    totalGames: profile.totalGames,
    archetype,
    chessSchool,
    strengthFocus,
    improvementFocus,
    strengthLabelEs: FOCUS_LABELS[strengthFocus].es,
    strengthLabelEn: FOCUS_LABELS[strengthFocus].en,
    improvementLabelEs: FOCUS_LABELS[improvementFocus].es,
    improvementLabelEn: FOCUS_LABELS[improvementFocus].en,
    topOpening: inferredTopOpening,
    weakOpening: weakRep
      ? { eco: weakRep.eco, name: weakRep.name, color: weakRep.color, scorePercent: Math.round(weakRep.scorePercent) }
      : null,
    seeds
  }
}

interface LichessExplorerGame {
  id: string
  winner: 'white' | 'black' | null
  white?: { name?: string; rating?: number }
  black?: { name?: string; rating?: number }
  year?: number
  month?: string
}

interface LichessExplorerMove {
  uci: string
  san: string
  white: number
  draws: number
  black: number
}

interface LichessExplorerResponse {
  opening?: { eco?: string; name?: string } | null
  moves?: LichessExplorerMove[]
  topGames?: LichessExplorerGame[]
  recentGames?: LichessExplorerGame[]
}

function buildWatchForTips(
  focus: ImprovementFocusId,
  perspective: 'w' | 'b',
  archetypeId: ArchetypeId | null
): { es: string[]; en: string[] } {
  const sideEs = perspective === 'w' ? 'las Blancas' : 'las Negras'
  const sideEn = perspective === 'w' ? 'White' : 'Black'

  const byFocus: Record<ImprovementFocusId, { es: string[]; en: string[] }> = {
    tactics: {
      es: [
        `Pausa antes de las capturas clave de ${sideEs} y calcula las respuestas forzadas (jaques, capturas y amenazas).`,
        'Observa cómo se preparan los golpes tácticos mejorando primero la coordinación de las piezas.',
        'Detecta las piezas sueltas o sobrecargadas que hacen posible la combinación.'
      ],
      en: [
        `Pause before ${sideEn}'s key captures and calculate forcing replies (checks, captures, threats).`,
        'Notice how tactical strikes are prepared by improving piece coordination first.',
        'Spot loose or overloaded pieces that make the combination possible.'
      ]
    },
    attack: {
      es: [
        `Fíjate cómo ${sideEs} acumulan piezas hacia el rey rival sin perder tiempos innecesarios.`,
        'Identifica la ruptura de peón que abre columnas y diagonales para el ataque.',
        'Observa cuándo conviene sacrificar material a cambio de iniciativa y líneas abiertas.'
      ],
      en: [
        `Notice how ${sideEn} brings pieces toward the enemy king without wasting tempos.`,
        'Identify the pawn break that opens files and diagonals for the attack.',
        'Watch when sacrificing material for initiative and open lines pays off.'
      ]
    },
    prophylaxis: {
      es: [
        `En cada momento crítico pregúntate: ¿qué amenazaba el rival antes de la jugada de ${sideEs}?`,
        'Observa las jugadas tranquilas que frenan el contrajuego enemigo antes de mejorar la propia posición.',
        'Aprecia la paciencia: no hay prisa por atacar hasta neutralizar las ideas contrarias.'
      ],
      en: [
        `At each critical turn ask: what was the opponent threatening before ${sideEn}'s move?`,
        'Notice the quiet moves that shut down counterplay before improving your own pieces.',
        'Appreciate the patience: no rush to attack until enemy ideas are neutralized.'
      ]
    },
    endgame: {
      es: [
        `Observa cuándo ${sideEs} deciden simplificar hacia un final favorable.`,
        'Fíjate en la actividad del rey y en cómo se crea o se aprovecha un peón pasado.',
        'Presta atención al principio de las dos debilidades en la fase técnica.'
      ],
      en: [
        `Watch the exact moment ${sideEn} decides to simplify into a favorable endgame.`,
        'Pay attention to king activity and how a passed pawn is created or exploited.',
        'Look for the principle of two weaknesses during the technical phase.'
      ]
    },
    positional: {
      es: [
        `Identifica cuál era la peor pieza de ${sideEs} y cómo mejora su casilla.`,
        'Observa el control de las casillas débiles y la estructura de peones en el centro.',
        'Nota cómo se evita cambiar piezas buenas por piezas pasivas del oponente.'
      ],
      en: [
        `Identify ${sideEn}'s worst piece and trace how it gets rerouted to an active square.`,
        'Study weak-square control and central pawn structure decisions.',
        'Notice how good pieces are preserved rather than traded for passive enemy ones.'
      ]
    },
    opening: {
      es: [
        `Compara las primeras 10–12 jugadas de ${sideEs} con tus propias ideas en esta apertura.`,
        'Fíjate en el orden de desarrollo y en cuándo se enroca y se conecta el centro.',
        'Identifica el primer plan concreto de medio juego apenas termina el desarrollo.'
      ],
      en: [
        `Compare ${sideEn}'s first 10–12 moves with your own ideas in this opening.`,
        'Notice development order, castling timing, and central pawn tension.',
        'Spot the first concrete middlegame plan right after development finishes.'
      ]
    },
    conversion: {
      es: [
        `Cuando ${sideEs} consiguen ventaja, observa cómo niegan cualquier contrajuego táctico al rival.`,
        'Fíjate en qué cambios de piezas simplifican la tarea técnica.',
        'Nota cómo se mantiene la tensión sin precipitaciones hasta el remate final.'
      ],
      en: [
        `Once ${sideEn} gains an edge, watch how they deny every drop of tactical counterplay.`,
        'Notice which piece trades make the technical conversion effortless.',
        'See how calm control finishes the game cleanly without rushing.'
      ]
    }
  }

  const base = byFocus[focus]
  if (archetypeId === 'attacker' && focus === 'prophylaxis') {
    return {
      es: [
        base.es[0],
        base.es[1],
        'Combina tu instinto atacante con una jugada profiláctica previa antes de lanzar el golpe.'
      ],
      en: [
        base.en[0],
        base.en[1],
        'Blend your attacking instinct with one prophylactic move before launching the strike.'
      ]
    }
  }
  return base
}

function buildPersonalizedRationale(params: {
  brief: PlayerStudyBrief
  seed: OpeningSeed
  angle: StudyAngle
  white: string
  black: string
  openingName: string
  perspective: 'w' | 'b'
}): { whyEs: string; whyEn: string } {
  const { brief, seed, angle, white, black, openingName, perspective } = params
  const hero = perspective === 'w' ? white : black
  const sideEs = perspective === 'w' ? 'Blancas' : 'Negras'
  const sideEn = perspective === 'w' ? 'White' : 'Black'
  const archLabelEs = brief.archetype ? ARCHETYPE_LABELS[brief.archetype.id].es : 'estilo propio'
  const archLabelEn = brief.archetype ? ARCHETYPE_LABELS[brief.archetype.id].en : 'personal style'

  if (seed.reason === 'weak_opening') {
    return {
      whyEs: `Elegida porque ${brief.shortName} ha tenido resultados ajustados en ${openingName}. Ver cómo ${hero} conduce las ${sideEs} te dará ideas claras para darle la vuelta a esta línea y reforzar tu ${brief.improvementLabelEs.toLowerCase()}.`,
      whyEn: `Picked because ${brief.shortName} has scored modestly in ${openingName}. Watching ${hero} handle ${sideEn} gives concrete plans to turn this line around and sharpen ${brief.improvementLabelEn.toLowerCase()}.`
    }
  }

  if (seed.reason === 'repertoire') {
    return {
      whyEs: `Conecta directamente con el repertorio de ${brief.shortName} (${openingName}). Observa cómo ${hero} juega con ${sideEs} combinando un perfil de ${archLabelEs} con lecciones clave de ${brief.improvementLabelEs.toLowerCase()}.`,
      whyEn: `Directly matches ${brief.shortName}'s repertoire (${openingName}). Watch ${hero} play ${sideEn}, blending a ${archLabelEn} approach with key lessons in ${brief.improvementLabelEn.toLowerCase()}.`
    }
  }

  if (angle === 'improve') {
    return {
      whyEs: `Seleccionada para trabajar el punto de mayor margen de mejora de ${brief.shortName}: ${brief.improvementLabelEs}. ${hero} ofrece una clase práctica con ${sideEs} en ${openingName}.`,
      whyEn: `Selected to target ${brief.shortName}'s highest-leverage growth area: ${brief.improvementLabelEn}. ${hero} delivers a practical masterclass with ${sideEn} in ${openingName}.`
    }
  }

  return {
    whyEs: `Encaja con el ADN de ${brief.shortName} (${archLabelEs}) y al mismo tiempo entrena ${brief.improvementLabelEs.toLowerCase()}. Sigue la partida desde la perspectiva de ${hero} (${sideEs}) en ${openingName}.`,
    whyEn: `Fits ${brief.shortName}'s DNA (${archLabelEn}) while also training ${brief.improvementLabelEn.toLowerCase()}. Follow the game from ${hero}'s perspective (${sideEn}) in ${openingName}.`
  }
}

function curateToRecommendation(
  curated: CuratedMasterGame,
  brief: PlayerStudyBrief,
  angle: StudyAngle,
  historyReset = false
): MasterGameRecommendation {
  const { games } = parsePgnGames(curated.pgn, 'master-spotlight')
  const parsedGame: ParsedGame = games[0] ?? {
    white: curated.white,
    black: curated.black,
    event: curated.event,
    site: null,
    date: `${curated.year}.01.01`,
    result: curated.result,
    round: null,
    pgn: curated.pgn,
    source: 'master-spotlight',
    lichessId: null,
    lichessUrl: null
  }

  const archEs = brief.archetype ? ARCHETYPE_LABELS[brief.archetype.id].es : null
  const archEn = brief.archetype ? ARCHETYPE_LABELS[brief.archetype.id].en : null

  const prefixEs =
    angle === 'improve'
      ? `Ideal para mejorar ${brief.improvementLabelEs.toLowerCase()} de ${brief.shortName}: `
      : archEs
        ? `Gran referencia para el perfil ${archEs} de ${brief.shortName}: `
        : `Partida modelo para ${brief.shortName}: `

  const prefixEn =
    angle === 'improve'
      ? `Ideal to strengthen ${brief.shortName}'s ${brief.improvementLabelEn.toLowerCase()}: `
      : archEn
        ? `Great reference for ${brief.shortName}'s ${archEn} profile: `
        : `Model game for ${brief.shortName}: `

  return {
    key: `curated:${curated.id}`,
    source: 'curated',
    titleEs: curated.titleEs,
    titleEn: curated.titleEn,
    white: curated.white,
    black: curated.black,
    whiteElo: curated.whiteElo,
    blackElo: curated.blackElo,
    year: curated.year,
    event: curated.event,
    result: curated.result,
    eco: curated.eco,
    opening: curated.opening,
    perspective: curated.perspective,
    whyEs: `${prefixEs}${curated.whyEs}`,
    whyEn: `${prefixEn}${curated.whyEn}`,
    watchForEs: curated.watchForEs,
    watchForEn: curated.watchForEn,
    parsedGame,
    historyReset
  }
}

function scoreCuratedGame(
  game: CuratedMasterGame,
  brief: PlayerStudyBrief,
  angle: StudyAngle,
  rand: () => number
): number {
  let score = 20
  const archId = brief.archetype?.id ?? 'universal'
  const matchesArchetype = game.archetypes.includes(archId)
  const matchesImprove = game.focuses.includes(brief.improvementFocus)
  const matchesStrength = game.focuses.includes(brief.strengthFocus)

  if (angle === 'style') {
    if (matchesArchetype) score += 35
    if (matchesStrength) score += 20
    if (matchesImprove) score += 10
  } else if (angle === 'improve') {
    if (matchesImprove) score += 42
    if (matchesArchetype) score += 14
  } else {
    if (matchesArchetype) score += 26
    if (matchesImprove) score += 26
    if (matchesStrength) score += 10
  }

  if (brief.topOpening && game.eco.slice(0, 2) === brief.topOpening.eco.slice(0, 2)) {
    score += 14
  }
  if (brief.weakOpening && game.eco.slice(0, 2) === brief.weakOpening.eco.slice(0, 2)) {
    score += 18
  }

  // Controlled randomness so consecutive picks feel fresh
  score += rand() * 18
  return score
}

function pickCuratedGame(
  brief: PlayerStudyBrief,
  angle: StudyAngle,
  seen: Set<string>,
  rand: () => number
): { game: CuratedMasterGame; historyReset: boolean } {
  const unseen = CURATED_MASTER_GAMES.filter((g) => !seen.has(`curated:${g.id}`))
  const pool = unseen.length > 0 ? unseen : CURATED_MASTER_GAMES
  const historyReset = unseen.length === 0
  const ranked = pool
    .map((game) => ({ game, score: scoreCuratedGame(game, brief, angle, rand) }))
    .sort((a, b) => b.score - a.score)
  return { game: ranked[0].game, historyReset }
}

function orderSeedsForAngle(brief: PlayerStudyBrief, angle: StudyAngle, rand: () => number): OpeningSeed[] {
  const scored = brief.seeds.map((seed) => {
    let weight = 10
    if (angle === 'style') {
      if (seed.reason === 'repertoire') weight += 30
      if (seed.reason === 'style_match') weight += 26
    } else if (angle === 'improve') {
      if (seed.reason === 'weak_opening') weight += 38
      if (seed.reason === 'improve_focus') weight += 30
    } else {
      if (seed.reason === 'repertoire') weight += 24
      if (seed.reason === 'weak_opening') weight += 24
      if (seed.reason === 'style_match') weight += 20
      if (seed.reason === 'improve_focus') weight += 20
    }
    return { seed, score: weight + rand() * 26 }
  })
  return scored.sort((a, b) => b.score - a.score).map((s) => s.seed)
}

function scoreExplorerGame(
  game: LichessExplorerGame,
  perspective: 'w' | 'b',
  archetypeId: ArchetypeId,
  rand: () => number
): number {
  let score = 0
  const wElo = game.white?.rating ?? 2450
  const bElo = game.black?.rating ?? 2450
  const avgElo = (wElo + bElo) / 2
  score += Math.max(0, (avgElo - 2350) * 0.08) // up to ~40 pts for 2850 avg

  const desiredWinner = perspective === 'w' ? 'white' : 'black'
  if (game.winner === desiredWinner) score += 28
  else if (game.winner !== null) score += 16
  else score += 2 // Draws are less entertaining unless super high rated

  const legends = ARCHETYPE_LEGENDS[archetypeId] ?? ARCHETYPE_LEGENDS.universal
  const names = `${game.white?.name ?? ''} ${game.black?.name ?? ''}`.toLowerCase()
  if (legends.some((legend) => names.includes(legend))) {
    score += 18
  }

  if (game.year && game.year >= 2010) score += 5
  score += rand() * 20
  return score
}

async function fetchExplorerJson(uci: string, signal?: AbortSignal): Promise<LichessExplorerResponse | null> {
  const params = new URLSearchParams({
    play: uci,
    topGames: '15',
    recentGames: '15'
  })
  const timeout = AbortSignal.timeout(7000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const res = await fetch(`https://explorer.lichess.ovh/masters?${params.toString()}`, {
    signal: combined
  })
  if (!res.ok) return null
  return (await res.json()) as LichessExplorerResponse
}

async function fetchExplorerPgn(gameId: string, signal?: AbortSignal): Promise<string | null> {
  const timeout = AbortSignal.timeout(7000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const res = await fetch(`https://explorer.lichess.ovh/masters/pgn/${gameId}`, {
    signal: combined
  })
  if (!res.ok) return null
  return await res.text()
}

async function tryDiscoverFromLichessMasters(params: {
  brief: PlayerStudyBrief
  angle: StudyAngle
  seen: Set<string>
  signal?: AbortSignal
  rand: () => number
}): Promise<MasterGameRecommendation | null> {
  const { brief, angle, seen, signal, rand } = params
  const orderedSeeds = orderSeedsForAngle(brief, angle, rand).slice(0, 3)
  const archetypeId: ArchetypeId = brief.archetype?.id ?? 'universal'

  for (const seed of orderedSeeds) {
    if (signal?.aborted) return null
    try {
      let data = await fetchExplorerJson(seed.uci, signal)
      if (!data) continue

      const collectUnseen = (resp: LichessExplorerResponse) => {
        const combined = [...(resp.topGames ?? []), ...(resp.recentGames ?? [])]
        const dedup = new Map<string, LichessExplorerGame>()
        for (const g of combined) {
          if (!g.id || seen.has(`lichess:${g.id}`)) continue
          if (!dedup.has(g.id)) dedup.set(g.id, g)
        }
        return [...dedup.values()]
      }

      let unseen = collectUnseen(data)

      // Walk 1–2 plies deeper along top master continuations either when base games are exhausted
      // OR with 55% probability so every click explores fresh master sub-variations!
      const shouldBranch = (unseen.length < 3 || rand() < 0.55) && (data.moves?.length ?? 0) > 0
      if (shouldBranch && data.moves) {
        const topMoves = data.moves.slice(0, Math.min(5, data.moves.length))
        const pick1 = topMoves[Math.floor(rand() * topMoves.length)]
        if (pick1) {
          const deeperUci = `${seed.uci},${pick1.uci}`
          const deeper = await fetchExplorerJson(deeperUci, signal)
          if (deeper) {
            const deeperUnseen = collectUnseen(deeper)
            if (deeperUnseen.length > 0) {
              data = deeper
              unseen = deeperUnseen
            }
          }
        }
      }

      if (!unseen.length) continue

      const ranked = unseen
        .map((game) => ({
          game,
          score: scoreExplorerGame(game, seed.perspective, archetypeId, rand)
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)

      for (const { game: candidate } of ranked) {
        if (signal?.aborted) return null
        const pgn = await fetchExplorerPgn(candidate.id, signal)
        if (!pgn) continue
        const { games } = parsePgnGames(pgn, 'lichess', candidate.id)
        const parsed = games[0]
        if (!parsed) continue

        // Validate it is a substantive game (>= 24 plies = 12 full moves)
        let plies = 0
        try {
          const chess = new Chess()
          chess.loadPgn(parsed.pgn)
          plies = chess.history().length
        } catch {
          continue
        }
        if (plies < 24) continue

        const openingEco = data.opening?.eco || seed.eco
        const openingName = data.opening?.name || seed.name
        const effectivePerspective: 'w' | 'b' =
          candidate.winner === 'white' ? 'w' : candidate.winner === 'black' ? 'b' : seed.perspective

        const whiteName = parsed.white || candidate.white?.name || 'White'
        const blackName = parsed.black || candidate.black?.name || 'Black'
        const { whyEs, whyEn } = buildPersonalizedRationale({
          brief,
          seed,
          angle,
          white: whiteName,
          black: blackName,
          openingName,
          perspective: effectivePerspective
        })
        const focusForTips = angle === 'style' ? brief.strengthFocus : brief.improvementFocus
        const tips = buildWatchForTips(focusForTips, effectivePerspective, brief.archetype?.id ?? null)

        const lichessUrl = `https://lichess.org/${candidate.id}`
        return {
          key: `lichess:${candidate.id}`,
          source: 'lichess-masters',
          titleEs: `${openingName} (${candidate.year ?? 'OTB'})`,
          titleEn: `${openingName} (${candidate.year ?? 'OTB'})`,
          white: whiteName,
          black: blackName,
          whiteElo: candidate.white?.rating,
          blackElo: candidate.black?.rating,
          year: candidate.year,
          event: parsed.event ?? 'Lichess Masters OTB',
          result: parsed.result,
          eco: openingEco,
          opening: openingName,
          perspective: effectivePerspective,
          whyEs,
          whyEn,
          watchForEs: tips.es,
          watchForEn: tips.en,
          lichessId: candidate.id,
          lichessUrl,
          parsedGame: {
            ...parsed,
            source: 'lichess',
            lichessId: candidate.id,
            lichessUrl
          }
        }
      }
    } catch {
      // Try next seed or fall back to curated classics
    }
  }

  return null
}

/**
 * Discovers a fresh, high-quality master game tailored to the player's style
 * and improvement area, guaranteed not to repeat games already in `seenKeys`.
 */
export async function discoverMasterGame(options: {
  brief: PlayerStudyBrief
  angle: StudyAngle
  seenKeys: Iterable<string>
  signal?: AbortSignal
  preferOffline?: boolean
  random?: () => number
}): Promise<MasterGameRecommendation> {
  const { brief, angle, signal, preferOffline = false } = options
  const rand = options.random ?? Math.random
  const seen = new Set(options.seenKeys)

  const unseenCuratedCount = CURATED_MASTER_GAMES.filter((g) => !seen.has(`curated:${g.id}`)).length

  // Mix in timeless curated classics (~25% of rolls while unseen classics remain)
  // or use them immediately if offline mode is requested.
  if (preferOffline || (unseenCuratedCount > 0 && rand() < 0.25)) {
    const picked = pickCuratedGame(brief, angle, seen, rand)
    return curateToRecommendation(picked.game, brief, angle, picked.historyReset)
  }

  const online = await tryDiscoverFromLichessMasters({
    brief,
    angle,
    seen,
    signal,
    rand
  })
  if (online) return online

  // Graceful fallback to curated classics (always works offline)
  const fallback = pickCuratedGame(brief, angle, seen, rand)
  return curateToRecommendation(fallback.game, brief, angle, fallback.historyReset)
}
