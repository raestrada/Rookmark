import type { PlayerCoachingProfile } from './playerProfile'

export type ArchetypeId =
  'universal' | 'attacker' | 'tactician' | 'endgame_technician' | 'prophylactic' | 'practical_fighter'

export interface PlayerArchetype {
  id: ArchetypeId
  nameEs: string
  nameEn: string
  reference: string
  summaryEs: string
  summaryEn: string
  howToPlayAgainstEs: string
  howToPlayAgainstEn: string
  /** 0 = purely static/structural, 100 = purely dynamic/active */
  dynamicAxis: number
  /** 0 = purely prophylactic/defensive, 100 = purely aggressive/initiative-seeking */
  initiativeAxis: number
  confidence: 'high' | 'medium' | 'low'
}

export const ARCHETYPE_LABELS: Record<ArchetypeId, { es: string; en: string }> = {
  universal: { es: 'Universal', en: 'Universal' },
  attacker: { es: 'Atacante dinámico', en: 'Dynamic Attacker' },
  tactician: { es: 'Calculador agudo', en: 'Sharp Tactician' },
  endgame_technician: { es: 'Técnico de finales', en: 'Endgame Technician' },
  prophylactic: { es: 'Estratega profiláctico', en: 'Prophylactic Strategist' },
  practical_fighter: { es: 'Luchador práctico', en: 'Practical Fighter' }
}

const ARCHETYPE_META: Record<
  ArchetypeId,
  {
    reference: string
    summaryEs: string
    summaryEn: string
    howToPlayAgainstEs: string
    howToPlayAgainstEn: string
  }
> = {
  universal: {
    reference: 'Carlsen / Anand',
    summaryEs:
      'Equilibrio sólido en táctica, estrategia, profilaxis y finales; se adapta al tipo de posición que exige el tablero.',
    summaryEn:
      'Well-rounded across tactics, strategy, prophylaxis, and endgames; adapts smoothly to what the position demands.',
    howToPlayAgainstEs:
      'Evita posiciones insípidas sin contrajuego; busca desequilibrios asimétricos en su apertura menos frecuente o presión de reloj.',
    howToPlayAgainstEn:
      'Avoid dry, passive positions; steer into asymmetrical imbalances in their less-played openings.'
  },
  attacker: {
    reference: 'Tal / Kasparov',
    summaryEs:
      'Prioriza la iniciativa, la actividad de piezas y la presión directa hacia campo contrario, asumiendo riesgos concretos.',
    summaryEn:
      'Prioritizes initiative, piece activity, and direct pressure into enemy territory, willingly taking concrete risks.',
    howToPlayAgainstEs:
      'Asegura el rey temprano, cambia su pieza atacante principal y responde a ataques de flanco con una ruptura central puntual.',
    howToPlayAgainstEn:
      'Secure your king early, trade off their lead attacking piece, and answer wing attacks with a timely central break.'
  },
  tactician: {
    reference: 'Polgar / Shirov',
    summaryEs: 'Su mayor fuerza aparece en posiciones agudas de cálculo concreto, combinaciones y golpes tácticos.',
    summaryEn: 'Strongest in sharp, concrete positions featuring forcing calculations and tactical strikes.',
    howToPlayAgainstEs:
      'Reduce las piezas sueltas, mantén estructura sana y lleva la partida a planes estratégicos lentos donde no haya táctica inmediata.',
    howToPlayAgainstEn:
      'Minimize loose pieces, keep a sound structure, and steer into slow strategic plans without immediate tactical sparks.'
  },
  endgame_technician: {
    reference: 'Capablanca / Karpov',
    summaryEs:
      'Destaca en finales disputados y técnica de conversión; convierte pequeñas ventajas cuando bajan las piezas del tablero.',
    summaryEn: 'Excels in disputed endgames and conversion technique; squeezes small edges once pieces come off.',
    howToPlayAgainstEs:
      'Conserva damas y tensión en el medio juego; no aceptes cambios masivos de piezas si no tienes ventaja clara o tablas muertas.',
    howToPlayAgainstEn:
      'Keep queens and middlegame tension alive; avoid mass piece trades unless clearly better or dead drawn.'
  },
  prophylactic: {
    reference: 'Petrosian / Leko',
    summaryEs:
      'Anticipa las amenazas rivales, defiende con sangre fría y capitaliza cuando el oponente se sobreextiende.',
    summaryEn: 'Anticipates opponent threats, defends calmly, and capitalizes whenever the rival overextends.',
    howToPlayAgainstEs:
      'No te precipites con sacrificios dudosos; acumula espacio y crea dos debilidades en flancos opuestos para saturar su defensa.',
    howToPlayAgainstEn:
      'Do not rush unsound attacks; gain space patiently and create two weaknesses on opposite wings to overload their defense.'
  },
  practical_fighter: {
    reference: 'Korchnoi / Ivanchuk',
    summaryEs:
      'Jugador combativo y práctico que plantea problemas constantes y lucha cada fase sin conformarse con esquemas pasivos.',
    summaryEn: 'Resourceful, combative player who poses constant practical problems and fights in every phase.',
    howToPlayAgainstEs:
      'Mantén disciplina de cálculo y profilaxis: resuelve primero sus amenazas prácticas y luego castiga las concesiones estructurales.',
    howToPlayAgainstEn:
      'Stay disciplined in calculation and prophylaxis: neutralize practical threats first, then punish structural concessions.'
  }
}

function clamp(v: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(v)))
}

export function classifyPlayerArchetype(
  profile: Pick<PlayerCoachingProfile, 'analyzedGames' | 'style' | 'repertoireWhite' | 'repertoireBlack'>
): PlayerArchetype | null {
  if (profile.analyzedGames < 2) return null
  const { tactical, positional, aggressiveness, prophylaxis, endgame } = profile.style
  if (tactical === null && positional === null && aggressiveness === null) return null

  const tac = tactical ?? positional ?? 70
  const pos = positional ?? tactical ?? 70
  const agg = aggressiveness ?? 42
  const pro = prophylaxis ?? pos
  const end = endgame ?? pos

  // Opening family inclination (open/semi-open vs closed/flank)
  const allRep = [...profile.repertoireWhite, ...profile.repertoireBlack]
  let openGames = 0
  let totalRepGames = 0
  for (const r of allRep) {
    totalRepGames += r.games
    if (r.family === 'open' || r.family === 'semi-open') openGames += r.games
  }
  const openRatio = totalRepGames > 0 ? openGames / totalRepGames : 0.5

  // Dorfman Axes (0–100)
  // Dynamic (high) vs Static (low)
  const dynamicAxis = clamp(50 + (tac - pos) * 2.2 + (agg - 42) * 0.85 + (openRatio - 0.5) * 18 - (end - tac) * 0.45)
  // Aggressive/Initiative (high) vs Prophylactic/Solid (low)
  const initiativeAxis = clamp(50 + (agg - 42) * 1.45 - (pro - 70) * 1.1)

  const confidence: 'high' | 'medium' | 'low' =
    profile.analyzedGames >= 10 ? 'high' : profile.analyzedGames >= 4 ? 'medium' : 'low'

  let id: ArchetypeId = 'practical_fighter'

  const isBalancedHigh =
    tac >= 74 && pos >= 73 && pro >= 73 && end >= 78 && Math.abs(tac - pos) <= 4 && agg >= 30 && agg <= 55

  if (isBalancedHigh) {
    id = 'universal'
  } else if (agg >= 50 && (tac >= pos || dynamicAxis >= 58)) {
    id = 'attacker'
  } else if (tac >= pos + 4 && tac >= 72) {
    id = 'tactician'
  } else if (endgame !== null && end >= 80 && end >= Math.max(tac, pos) + 7) {
    id = 'endgame_technician'
  } else if (pos >= tac && pro >= 68 && agg < 46) {
    id = 'prophylactic'
  } else if (agg >= 48) {
    id = 'attacker'
  } else {
    id = 'practical_fighter'
  }

  const meta = ARCHETYPE_META[id]
  return {
    id,
    nameEs: ARCHETYPE_LABELS[id].es,
    nameEn: ARCHETYPE_LABELS[id].en,
    reference: meta.reference,
    summaryEs: meta.summaryEs,
    summaryEn: meta.summaryEn,
    howToPlayAgainstEs: meta.howToPlayAgainstEs,
    howToPlayAgainstEn: meta.howToPlayAgainstEn,
    dynamicAxis,
    initiativeAxis,
    confidence
  }
}
