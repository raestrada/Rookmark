import type { FollowedPlayer, Game, GamePhase } from '../types'
import type { FullGameAnalysis } from './analysis'
import { enrichGameAnalysis, isAnalysisEnriched } from './analysis'
import { buildPlayerCoachingProfile, detectPlayerSide, type PlayerCoachingProfile } from './playerProfile'
import { buildPlayerOpeningTree, buildPlayerOpeningTreeAsync, type OpeningTreeNode } from './openingTree'
import { createFrameBudget } from '../lib/asyncYield'
import { buildReplay } from '../lib/pgn'

export type PrepColor = 'w' | 'b'

export interface AsymmetricEdge {
  id: string
  tone: 'advantage' | 'warning' | 'neutral'
  titleEs: string
  titleEn: string
  detailEs: string
  detailEn: string
  ourValue: string
  oppValue: string
}

export interface OpponentRepertoireTarget {
  eco: string
  name: string
  games: number
  wins: number
  draws: number
  losses: number
  scorePercent: number
  avgAccuracy: number | null
  verdict: 'target' | 'danger' | 'neutral'
  sampleSans: string[]
  sampleGameId: string | null
}

export interface OpponentVulnerability {
  id: string
  gameId: string
  event: string | null
  date: string | null
  opponentName: string
  openingEco: string | null
  openingName: string | null
  phase: GamePhase
  ply: number
  moveNumber: number
  playedSan: string
  playedUci: string
  bestMoveSan: string | null
  bestMoveUci: string | null
  centipawnLoss: number
  winPercentDrop: number
  scoreBeforeWhite: number
  scoreAfterWhite: number | null
  fenBefore: string
  fenAfter: string
  /** Moves leading up to fenAfter (inclusive) so the coach can replay from move 1 or jump straight in */
  lineSans: string[]
}

export interface MatchPrepReport {
  ourColor: PrepColor
  oppColor: PrepColor
  ourProfile: PlayerCoachingProfile
  oppProfile: PlayerCoachingProfile
  opponentTree: OpeningTreeNode
  edges: AsymmetricEdge[]
  repertoireTargets: OpponentRepertoireTarget[]
  ourRepertoire: Array<{
    eco: string
    name: string
    games: number
    scorePercent: number
    avgAccuracy: number | null
  }>
  vulnerabilities: OpponentVulnerability[]
}

function phaseLabel(phase: GamePhase, isEs: boolean): string {
  if (phase === 'opening') return isEs ? 'Apertura' : 'Opening'
  if (phase === 'middlegame') return isEs ? 'Medio juego' : 'Middlegame'
  return isEs ? 'Final' : 'Endgame'
}

function assembleMatchPrepReport(params: {
  player: FollowedPlayer
  opponent: FollowedPlayer
  ourColor: PrepColor
  oppColor: PrepColor
  ourProfile: PlayerCoachingProfile
  oppProfile: PlayerCoachingProfile
  opponentTree: OpeningTreeNode
  opponentGames: Game[]
  opponentAnalyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
  repSampleMap: Map<string, { sans: string[]; gameId: string }>
  vulnerabilities: OpponentVulnerability[]
}): MatchPrepReport {
  const { ourColor, oppColor, ourProfile, oppProfile, opponentTree, repSampleMap, vulnerabilities } = params

  // 1. Asymmetric strategic & style edges
  const edges: AsymmetricEdge[] = []

  // Endgame comparison
  if (ourProfile.style.endgame !== null && oppProfile.style.endgame !== null) {
    const diff = ourProfile.style.endgame - oppProfile.style.endgame
    if (diff >= 5) {
      edges.push({
        id: 'endgame-edge',
        tone: 'advantage',
        titleEs: 'Simplificar hacia el final te favorece',
        titleEn: 'Simplifying to the endgame favors you',
        detailEs: `Rindes mejor en finales disputados (${ourProfile.style.endgame}% vs ${oppProfile.style.endgame}%). Cambiar damas en posiciones equilibradas o ligeramente mejores te da ventaja práctica.`,
        detailEn: `You outperform in disputed endgames (${ourProfile.style.endgame}% vs ${oppProfile.style.endgame}%). Trading queens in balanced or slightly better positions gives you a practical edge.`,
        ourValue: `${ourProfile.style.endgame}%`,
        oppValue: `${oppProfile.style.endgame}%`
      })
    } else if (diff <= -5) {
      edges.push({
        id: 'endgame-warn',
        tone: 'warning',
        titleEs: 'No regales simplificaciones tempranas',
        titleEn: 'Avoid premature simplifications',
        detailEs: `El rival es más preciso en finales disputados (${oppProfile.style.endgame}% vs tu ${ourProfile.style.endgame}%). Mantén piezas en el tablero y busca desequilibrios en el medio juego.`,
        detailEn: `Your opponent is sharper in disputed endgames (${oppProfile.style.endgame}% vs your ${ourProfile.style.endgame}%). Keep pieces on the board and play for middlegame imbalances.`,
        ourValue: `${ourProfile.style.endgame}%`,
        oppValue: `${oppProfile.style.endgame}%`
      })
    }
  }

  // Tactics vs Positional profile
  if (ourProfile.style.tactical !== null && oppProfile.style.tactical !== null) {
    const diff = ourProfile.style.tactical - oppProfile.style.tactical
    if (diff >= 4) {
      edges.push({
        id: 'tactics-edge',
        tone: 'advantage',
        titleEs: 'Busca tensión táctica y cálculo concreto',
        titleEn: 'Seek tactical tension and concrete calculation',
        detailEs: `Tienes ventaja en posiciones agudas (${ourProfile.style.tactical}% vs ${oppProfile.style.tactical}%). Evita estructuras simétricas y plantea problemas concretos pronto.`,
        detailEn: `You hold the edge in sharp positions (${ourProfile.style.tactical}% vs ${oppProfile.style.tactical}%). Avoid symmetrical structures and pose concrete problems early.`,
        ourValue: `${ourProfile.style.tactical}%`,
        oppValue: `${oppProfile.style.tactical}%`
      })
    } else if (diff <= -4) {
      edges.push({
        id: 'tactics-warn',
        tone: 'warning',
        titleEs: 'Controla el caos táctico del rival',
        titleEn: 'Contain the opponent’s tactical sharpness',
        detailEs: `El rival calcula mejor en caos agudo (${oppProfile.style.tactical}% vs tu ${ourProfile.style.tactical}%). Prefiere estructuras sólidas, desarrollo armónico y profilaxis antes de abrir el centro.`,
        detailEn: `The opponent calculates better in sharp chaos (${oppProfile.style.tactical}% vs your ${ourProfile.style.tactical}%). Favor solid structures and prophylaxis before opening the center.`,
        ourValue: `${ourProfile.style.tactical}%`,
        oppValue: `${oppProfile.style.tactical}%`
      })
    }
  }

  // Prophylaxis / Defense under pressure
  if (oppProfile.style.prophylaxis !== null && ourProfile.style.prophylaxis !== null) {
    const diff = ourProfile.style.prophylaxis - oppProfile.style.prophylaxis
    if (oppProfile.style.prophylaxis <= 70 || diff >= 4) {
      edges.push({
        id: 'pressure-edge',
        tone: 'advantage',
        titleEs: 'Iniciativa constante: el rival sufre defendiendo',
        titleEn: 'Keep the initiative: opponent leaks under pressure',
        detailEs: `Su profilaxis/defensa bajo presión es de ${oppProfile.style.prophylaxis}% (tuya: ${ourProfile.style.prophylaxis}%). Incluso sin ganar material, mantener amenazas prácticas lo empuja al error.`,
        detailEn: `Their defense/prophylaxis under pressure is ${oppProfile.style.prophylaxis}% (yours: ${ourProfile.style.prophylaxis}%). Sustaining practical threats forces inaccuracies.`,
        ourValue: `${ourProfile.style.prophylaxis}%`,
        oppValue: `${oppProfile.style.prophylaxis}%`
      })
    }
  }

  // Aggressiveness insight
  if (oppProfile.style.aggressiveness !== null) {
    if (oppProfile.style.aggressiveness >= 50) {
      edges.push({
        id: 'aggro-warn',
        tone: 'warning',
        titleEs: 'Rival agresivo: prepara contraataque central',
        titleEn: 'Aggressive opponent: prepare central counterplay',
        detailEs: `Índice de agresividad alto (${oppProfile.style.aggressiveness}/100). Suele lanzar piezas hacia campo contrario; asegura el enroque temprano y castiga avances prematuros con rupturas centrales.`,
        detailEn: `High aggressiveness index (${oppProfile.style.aggressiveness}/100). Tends to push into enemy territory; castle early and punish overextensions with central breaks.`,
        ourValue: ourProfile.style.aggressiveness !== null ? `${ourProfile.style.aggressiveness}` : '—',
        oppValue: `${oppProfile.style.aggressiveness}`
      })
    }
  }

  // Color-specific performance comparison
  const ourColorRec = ourColor === 'w' ? ourProfile.asWhite : ourProfile.asBlack
  const oppColorRec = oppColor === 'w' ? oppProfile.asWhite : oppProfile.asBlack
  if (ourColorRec.games > 0 && oppColorRec.games > 0) {
    const colorDiff = ourColorRec.scorePercent - oppColorRec.scorePercent
    edges.push({
      id: 'color-record',
      tone: colorDiff >= 5 ? 'advantage' : colorDiff <= -8 ? 'warning' : 'neutral',
      titleEs:
        ourColor === 'w'
          ? 'Rendimiento en este choque de colores (Tú Blancas vs Rival Negras)'
          : 'Rendimiento en este choque de colores (Tú Negras vs Rival Blancas)',
      titleEn:
        ourColor === 'w'
          ? 'Color matchup performance (You White vs Opponent Black)'
          : 'Color matchup performance (You Black vs Opponent White)',
      detailEs: `Tú sumas ${ourColorRec.scorePercent}% en ${ourColorRec.games} partidas (${ourColorRec.avgAccuracy ?? '—'}% prec.), mientras el rival suma ${oppColorRec.scorePercent}% en ${oppColorRec.games} partidas (${oppColorRec.avgAccuracy ?? '—'}% prec.).`,
      detailEn: `You score ${ourColorRec.scorePercent}% over ${ourColorRec.games} games (${ourColorRec.avgAccuracy ?? '—'}% acc.), while the opponent scores ${oppColorRec.scorePercent}% over ${oppColorRec.games} games (${oppColorRec.avgAccuracy ?? '—'}% acc.).`,
      ourValue: `${ourColorRec.scorePercent}%`,
      oppValue: `${oppColorRec.scorePercent}%`
    })
  }

  // Opponent weakest phase
  const oppPhasesRaw: Array<{ phase: GamePhase; acc: number | null; blunders: number }> = [
    { phase: 'opening', acc: oppProfile.phases.opening.avgAccuracy, blunders: oppProfile.phases.opening.blunders },
    {
      phase: 'middlegame',
      acc: oppProfile.phases.middlegame.avgAccuracy,
      blunders: oppProfile.phases.middlegame.blunders
    },
    { phase: 'endgame', acc: oppProfile.phases.endgame.avgAccuracy, blunders: oppProfile.phases.endgame.blunders }
  ]
  const oppPhases = oppPhasesRaw.filter((p) => p.acc !== null)
  if (oppPhases.length) {
    const weakest = [...oppPhases].sort((a, b) => (a.acc ?? 100) - (b.acc ?? 100))[0]
    edges.push({
      id: 'opp-weak-phase',
      tone: 'advantage',
      titleEs: `Fase más vulnerable del rival: ${phaseLabel(weakest.phase, true)}`,
      titleEn: `Opponent’s most vulnerable phase: ${phaseLabel(weakest.phase, false)}`,
      detailEs: `Su precisión cae a ${weakest.acc}% en ${phaseLabel(weakest.phase, true).toLowerCase()} (${weakest.blunders} blunders registrados).`,
      detailEn: `Their accuracy drops to ${weakest.acc}% in the ${phaseLabel(weakest.phase, false).toLowerCase()} (${weakest.blunders} blunders recorded).`,
      ourValue:
        ourProfile.phases[weakest.phase].avgAccuracy !== null
          ? `${ourProfile.phases[weakest.phase].avgAccuracy}%`
          : '—',
      oppValue: `${weakest.acc}%`
    })
  }

  // 2. Opponent repertoire lines for oppColor + sample SAN lines
  const rawOppRep = oppColor === 'w' ? oppProfile.repertoireWhite : oppProfile.repertoireBlack

  const repertoireTargets: OpponentRepertoireTarget[] = rawOppRep.map((row) => {
    const key = `${row.eco}|${row.name}`
    const sample = repSampleMap.get(key)
    let verdict: 'target' | 'danger' | 'neutral' = 'neutral'
    if (row.scorePercent <= 45 || (row.avgAccuracy !== null && row.avgAccuracy < 72)) {
      verdict = 'target'
    } else if (row.scorePercent >= 65 && row.games >= 2) {
      verdict = 'danger'
    }
    return {
      eco: row.eco,
      name: row.name,
      games: row.games,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
      scorePercent: row.scorePercent,
      avgAccuracy: row.avgAccuracy,
      verdict,
      sampleSans: sample?.sans ?? [],
      sampleGameId: sample?.gameId ?? null
    }
  })

  const ourRepRaw = ourColor === 'w' ? ourProfile.repertoireWhite : ourProfile.repertoireBlack
  const ourRepertoire = ourRepRaw.slice(0, 8).map((row) => ({
    eco: row.eco,
    name: row.name,
    games: row.games,
    scorePercent: row.scorePercent,
    avgAccuracy: row.avgAccuracy
  }))

  // Prioritize opening & early transition mistakes (most reproducible in prep), then severity
  vulnerabilities.sort((a, b) => {
    const aEarly = a.ply <= 22 ? 1 : 0
    const bEarly = b.ply <= 22 ? 1 : 0
    if (aEarly !== bEarly) return bEarly - aEarly
    return b.centipawnLoss - a.centipawnLoss || a.ply - b.ply
  })

  return {
    ourColor,
    oppColor,
    ourProfile,
    oppProfile,
    opponentTree,
    edges: edges.slice(0, 6),
    repertoireTargets,
    ourRepertoire,
    vulnerabilities: vulnerabilities.slice(0, 14)
  }
}

function collectRepSamples(
  oppProfile: PlayerCoachingProfile,
  oppColor: PrepColor
): Map<string, { sans: string[]; gameId: string }> {
  const repSampleMap = new Map<string, { sans: string[]; gameId: string }>()
  for (const summary of oppProfile.games) {
    if (summary.side !== oppColor || !summary.openingEco || !summary.openingName) continue
    const key = `${summary.openingEco}|${summary.openingName}`
    if (repSampleMap.has(key)) continue
    try {
      const replay = buildReplay(summary.game.pgn)
      if (replay.moves.length >= 2) {
        repSampleMap.set(key, {
          sans: replay.moves.slice(0, 12).map((m) => m.san),
          gameId: summary.game.id
        })
      }
    } catch {
      // Ignore malformed PGN
    }
  }
  return repSampleMap
}

function collectVulnerabilitiesFromGame(
  opponent: FollowedPlayer,
  oppColor: PrepColor,
  game: Game,
  opponentAnalyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
): OpponentVulnerability[] {
  const side = detectPlayerSide(opponent, game)
  if (side !== oppColor) return []
  const cached = opponentAnalyses.get(game.id)
  if (!cached) return []

  let replay: ReturnType<typeof buildReplay> | null = null
  let enriched: FullGameAnalysis
  try {
    if (isAnalysisEnriched(cached.analysis)) {
      enriched = cached.analysis
    } else {
      replay = buildReplay(game.pgn)
      enriched = enrichGameAnalysis(replay, cached.analysis)
    }
  } catch {
    return []
  }

  const oppMoveErrors = enriched.moves
    .filter(
      (m) =>
        m.color === oppColor &&
        m.ply <= 36 &&
        Math.abs(m.scoreBeforeWhite ?? 0) < 450 &&
        (m.classification === 'blunder' || m.classification === 'mistake') &&
        (m.centipawnLoss ?? 0) >= 120
    )
    .sort((a, b) => (b.centipawnLoss ?? 0) - (a.centipawnLoss ?? 0))
    .slice(0, 2)

  if (!oppMoveErrors.length) return []
  if (!replay) {
    try {
      replay = buildReplay(game.pgn)
    } catch {
      return []
    }
  }

  return oppMoveErrors.map((err) => ({
    id: `${game.id}:${err.ply}`,
    gameId: game.id,
    event: game.event,
    date: game.date,
    opponentName: oppColor === 'w' ? game.black : game.white,
    openingEco: enriched.opening?.eco ?? null,
    openingName: enriched.opening?.name ?? null,
    phase: err.phase ?? (err.ply <= 18 ? 'opening' : 'middlegame'),
    ply: err.ply,
    moveNumber: err.moveNumber,
    playedSan: err.san,
    playedUci: err.uci,
    bestMoveSan: err.bestMoveSan,
    bestMoveUci: err.bestMoveUci,
    centipawnLoss: err.centipawnLoss ?? 0,
    winPercentDrop: Math.round((err.winPercentDrop ?? 0) * 10) / 10,
    scoreBeforeWhite: err.scoreBeforeWhite,
    scoreAfterWhite: err.scoreAfterWhite,
    fenBefore: err.fenBefore,
    fenAfter: err.fenAfter,
    lineSans: replay!.moves.slice(0, err.ply).map((m) => m.san)
  }))
}

export function buildMatchPrepReport(params: {
  player: FollowedPlayer
  opponent: FollowedPlayer
  ourColor: PrepColor
  playerGames: Game[]
  opponentGames: Game[]
  playerAnalyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
  opponentAnalyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
}): MatchPrepReport {
  const { player, opponent, ourColor, playerGames, opponentGames, playerAnalyses, opponentAnalyses } = params
  const oppColor: PrepColor = ourColor === 'w' ? 'b' : 'w'
  const ourProfile = buildPlayerCoachingProfile(player, playerGames, playerAnalyses)
  const oppProfile = buildPlayerCoachingProfile(opponent, opponentGames, opponentAnalyses)
  const opponentTree = buildPlayerOpeningTree(opponent, opponentGames, oppColor, 18)
  const repSampleMap = collectRepSamples(oppProfile, oppColor)
  const vulnerabilities: OpponentVulnerability[] = []
  for (const game of opponentGames) {
    vulnerabilities.push(...collectVulnerabilitiesFromGame(opponent, oppColor, game, opponentAnalyses))
  }
  return assembleMatchPrepReport({
    player,
    opponent,
    ourColor,
    oppColor,
    ourProfile,
    oppProfile,
    opponentTree,
    opponentGames,
    opponentAnalyses,
    repSampleMap,
    vulnerabilities
  })
}

export async function buildMatchPrepReportAsync(params: {
  player: FollowedPlayer
  opponent: FollowedPlayer
  ourColor: PrepColor
  playerGames: Game[]
  opponentGames: Game[]
  playerAnalyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
  opponentAnalyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}): Promise<MatchPrepReport> {
  const {
    player,
    opponent,
    ourColor,
    playerGames,
    opponentGames,
    playerAnalyses,
    opponentAnalyses,
    signal,
    onProgress
  } = params
  const oppColor: PrepColor = ourColor === 'w' ? 'b' : 'w'
  const budget = createFrameBudget(10)
  const totalSteps = Math.max(1, opponentGames.length * 2 + 2)

  signal?.throwIfAborted()
  const ourProfile = buildPlayerCoachingProfile(player, playerGames, playerAnalyses)
  onProgress?.(1, totalSteps)
  await budget.maybeYield(signal)

  const oppProfile = buildPlayerCoachingProfile(opponent, opponentGames, opponentAnalyses)
  onProgress?.(2, totalSteps)
  await budget.maybeYield(signal)

  const opponentTree = await buildPlayerOpeningTreeAsync(opponent, opponentGames, oppColor, 18, {
    signal,
    onProgress: (done) => onProgress?.(2 + done, totalSteps)
  })

  const repSampleMap = collectRepSamples(oppProfile, oppColor)
  await budget.maybeYield(signal)

  const vulnerabilities: OpponentVulnerability[] = []
  for (let i = 0; i < opponentGames.length; i += 1) {
    signal?.throwIfAborted()
    vulnerabilities.push(...collectVulnerabilitiesFromGame(opponent, oppColor, opponentGames[i], opponentAnalyses))
    if ((i + 1) % 6 === 0 || i === opponentGames.length - 1) {
      onProgress?.(2 + opponentGames.length + i + 1, totalSteps)
    }
    if (i < opponentGames.length - 1) {
      await budget.maybeYield(signal)
    }
  }

  return assembleMatchPrepReport({
    player,
    opponent,
    ourColor,
    oppColor,
    ourProfile,
    oppProfile,
    opponentTree,
    opponentGames,
    opponentAnalyses,
    repSampleMap,
    vulnerabilities
  })
}
