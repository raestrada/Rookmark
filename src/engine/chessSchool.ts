import type { PlayerCoachingProfile } from './playerProfile'

export type ChessSchoolId =
  | 'preclassical'
  | 'romantic'
  | 'classical'
  | 'hypermodern'
  | 'universal'
  | 'soviet'
  | 'contemporary'

export interface ChessSchoolScore {
  id: ChessSchoolId
  /** Relative affinity 0–100 (best school = 100). */
  score: number
}

export interface ChessSchoolSignals {
  tactical: number
  positional: number
  aggressiveness: number
  prophylaxis: number
  endgame: number
  sacrificeRate: number
  brilliantRate: number
  blunderRate: number
  accuracy: number
  openRatio: number
  closedRatio: number
  endgameRatio: number
  repertoireBreadth: number
}

export interface ChessSchoolProfile {
  schools: ChessSchoolScore[]
  primary: ChessSchoolId
  secondary: ChessSchoolId
  confidence: 'low' | 'medium' | 'high'
  analyzedGames: number
  signals: ChessSchoolSignals
}

const SCHOOL_IDS: ChessSchoolId[] = [
  'preclassical',
  'romantic',
  'classical',
  'hypermodern',
  'universal',
  'soviet',
  'contemporary'
]

export const CHESS_SCHOOL_INFO: Record<
  ChessSchoolId,
  { es: string; en: string; descriptionEs: string; descriptionEn: string; reference: string }
> = {
  preclassical: {
    es: 'Preclásica',
    en: 'Pre-classical',
    descriptionEs: 'Ataque directo, desarrollo rápido y poca teoría.',
    descriptionEn: 'Direct attack, fast development, little theory.',
    reference: 'Escuela italiana · Greco'
  },
  romantic: {
    es: 'Romántica',
    en: 'Romantic',
    descriptionEs: 'Sacrificios, iniciativa y ataque al rey por encima del material.',
    descriptionEn: 'Sacrifices, initiative and king attack over material.',
    reference: 'Morphy · Anderssen'
  },
  classical: {
    es: 'Clásica',
    en: 'Classical',
    descriptionEs: 'Ventajas pequeñas, estructura, profilaxis y técnica.',
    descriptionEn: 'Small advantages, structure, prophylaxis and technique.',
    reference: 'Steinitz · Tarrasch · Capablanca'
  },
  hypermodern: {
    es: 'Hipermoderna',
    en: 'Hypermodern',
    descriptionEs: 'Control del centro a distancia, fianchetto y flexibilidad.',
    descriptionEn: 'Control the centre from afar, fianchetto and flexibility.',
    reference: 'Nimzowitsch · Réti · Grünfeld'
  },
  universal: {
    es: 'Universal',
    en: 'Universal',
    descriptionEs: 'Equilibrio y adaptación a cualquier tipo de posición.',
    descriptionEn: 'Balance and adaptation to any type of position.',
    reference: 'Botvinnik · Carlsen'
  },
  soviet: {
    es: 'Soviética',
    en: 'Soviet',
    descriptionEs: 'Preparación, profilaxis, iniciativa y cálculo concreto.',
    descriptionEn: 'Preparation, prophylaxis, initiative and concrete calculation.',
    reference: 'Botvinnik · Petrosian · Kasparov'
  },
  contemporary: {
    es: 'Contemporánea',
    en: 'Contemporary',
    descriptionEs: 'Precisión de motor, repertorio amplio y juego concreto.',
    descriptionEn: 'Engine-like precision, broad repertoire and concrete play.',
    reference: 'Carlsen · Caruana · era de motores'
  }
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Experimental chess-school affinity model.
 *
 * Historical schools are interpretive labels, not a validated taxonomy. This
 * model only turns the engine metrics into a transparent affinity profile; it
 * must never be presented as a definitive classification.
 */
export function classifyChessSchool(profile: PlayerCoachingProfile): ChessSchoolProfile | null {
  if (profile.analyzedGames < 2) return null
  const style = profile.style
  if (style.tactical === null && style.positional === null && style.aggressiveness === null) {
    return null
  }

  const tactical = style.tactical ?? 60
  const positional = style.positional ?? tactical
  const aggressiveness = style.aggressiveness ?? 45
  const prophylaxis = style.prophylaxis ?? positional
  const endgame = style.endgame ?? positional

  const analyzed = Math.max(1, profile.analyzedGames)
  const sacrificeRate = profile.totalSacrifices / analyzed
  const brilliantRate = profile.totalBrilliant / analyzed
  const blunderRate = profile.totalBlunders / analyzed
  const accuracy = profile.overall.avgAccuracy ?? 70

  const allOpenings = [...profile.repertoireWhite, ...profile.repertoireBlack]
  const totalOpeningGames = allOpenings.reduce((sum, row) => sum + row.games, 0)
  const openGames = allOpenings
    .filter((row) => row.family === 'open' || row.family === 'semi-open')
    .reduce((sum, row) => sum + row.games, 0)
  const closedGames = allOpenings
    .filter((row) => row.family === 'closed' || row.family === 'flank')
    .reduce((sum, row) => sum + row.games, 0)
  const openRatio = totalOpeningGames ? openGames / totalOpeningGames : 0.5
  const closedRatio = totalOpeningGames ? closedGames / totalOpeningGames : 0.2
  const endgameRatio = profile.reachedDistribution.endgame / analyzed
  const distinctOpenings = new Set(allOpenings.map((row) => `${row.eco}|${row.name}`)).size
  const repertoireBreadth = clamp((distinctOpenings / analyzed) * 100)

  const sacrificeScore = clamp((sacrificeRate / 0.6) * 100)
  const brilliantScore = clamp((brilliantRate / 0.5) * 100)
  const accuracyScore = clamp(accuracy)
  const blunderScore = clamp(100 - blunderRate * 60)
  const openScore = openRatio * 100
  const closedScore = closedRatio * 100
  const endgameScore = endgameRatio * 100
  const balanceScore = clamp(100 - (Math.max(tactical, positional, aggressiveness, prophylaxis, endgame) - Math.min(tactical, positional, aggressiveness, prophylaxis, endgame)))
  const meanStyle = (tactical + positional + aggressiveness + prophylaxis + endgame) / 5

  const romanticScore =
    0.28 * tactical +
    0.18 * aggressiveness +
    0.22 * sacrificeScore +
    0.17 * brilliantScore +
    0.15 * openScore

  const raw: Record<ChessSchoolId, number> = {
    romantic: romanticScore,
    preclassical:
      0.55 * romanticScore + 0.25 * (100 - accuracyScore) + 0.2 * (100 - repertoireBreadth),
    classical:
      0.3 * positional +
      0.25 * prophylaxis +
      0.25 * endgame +
      0.1 * accuracyScore +
      0.1 * closedScore,
    hypermodern:
      0.3 * positional +
      0.25 * prophylaxis +
      0.25 * closedScore +
      0.1 * endgame +
      0.1 * accuracyScore,
    universal: 0.55 * meanStyle + 0.45 * balanceScore,
    soviet:
      0.3 * prophylaxis +
      0.25 * positional +
      0.2 * aggressiveness +
      0.15 * accuracyScore +
      0.1 * repertoireBreadth,
    contemporary:
      0.3 * accuracyScore +
      0.2 * blunderScore +
      0.2 * positional +
      0.15 * tactical +
      0.15 * repertoireBreadth
  }

  const values = SCHOOL_IDS.map((id) => raw[id])
  const max = Math.max(...values)
  const min = Math.min(...values)
  const schools: ChessSchoolScore[] = SCHOOL_IDS.map((id) => ({
    id,
    score: max === min ? 50 : Math.round(((raw[id] - min) / (max - min)) * 100)
  })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))

  const gap = schools[0].score - schools[1].score
  const baseConfidence: ChessSchoolProfile['confidence'] =
    profile.analyzedGames < 10 ? 'low' : profile.analyzedGames < 25 ? 'medium' : 'high'
  const confidence: ChessSchoolProfile['confidence'] =
    gap < 5 && baseConfidence === 'high'
      ? 'medium'
      : gap < 5 && baseConfidence === 'medium'
        ? 'low'
        : baseConfidence

  return {
    schools,
    primary: schools[0].id,
    secondary: schools[1].id,
    confidence,
    analyzedGames: profile.analyzedGames,
    signals: {
      tactical,
      positional,
      aggressiveness,
      prophylaxis,
      endgame,
      sacrificeRate,
      brilliantRate,
      blunderRate,
      accuracy,
      openRatio,
      closedRatio,
      endgameRatio,
      repertoireBreadth
    }
  }
}
