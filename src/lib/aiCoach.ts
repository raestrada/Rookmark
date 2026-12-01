import type { RookmarkDatabase } from '../db/database'
import type { FollowedPlayer } from '../types'
import { buildPlayerCoachingProfile } from '../engine/playerProfile'
import { buildReplay } from './pgn'
import { enrichGameAnalysis } from '../engine/analysis'
import { ageFromBirthYear, estimateCombinedElo } from './fide'
import { buildTournamentProfile, isTournamentUnstarted } from '../engine/tournamentProfile'
import { findHeadToHeadMatchups } from '../engine/headToHead'
import type { MatchPrepReport, PrepColor } from '../engine/matchPrep'

export interface AiCoachResponse {
  html: string
  suggestions: string[]
}

/**
 * Strip dangerous tags/attributes while keeping clean semantic HTML for Rookmark cards.
 */
export function sanitizeReportHtml(rawHtml: string): string {
  const cleaned = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(iframe|object|embed|form|input|button)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(iframe|object|embed|input)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
  return cleaned.trim()
}

/**
 * Extract HTML body and AI-generated follow-up questions from the model response.
 * Expected format: HTML + optional <suggestions>["...", "..."]</suggestions>
 */
export function parseAiCoachOutput(raw: string): AiCoachResponse {
  let text = String(raw || '').trim()
  // Unwrap markdown ```html fences if the model wrapped it
  const htmlFence = text.match(/```html\s*([\s\S]*?)```/i)
  if (htmlFence) {
    text = text.replace(/```html\s*([\s\S]*?)```/i, htmlFence[1]).trim()
  }

  let suggestions: string[] = []
  const sugMatch = text.match(/<suggestions>([\s\S]*?)<\/suggestions>/i)
  if (sugMatch) {
    text = text.replace(/<suggestions>[\s\S]*?<\/suggestions>/i, '').trim()
    try {
      const parsed = JSON.parse(sugMatch[1].trim())
      if (Array.isArray(parsed)) {
        suggestions = parsed.map((s) => String(s).trim()).filter(Boolean).slice(0, 5)
      }
    } catch {
      suggestions = sugMatch[1]
        .split('\n')
        .map((l) => l.replace(/^[-*\d.)\s"]+|[",\]]+$/g, '').trim())
        .filter((l) => l.length > 5)
        .slice(0, 5)
    }
  }

  return {
    html: sanitizeReportHtml(text),
    suggestions
  }
}

/**
 * Build a compact, information-dense JSON snapshot of everything in SQLite
 * for a followed player (tournaments, standings, linked PGNs, Stockfish phase/style/opening analysis).
 */
export function buildPlayerSqliteContext(db: RookmarkDatabase, player: FollowedPlayer): string {
  const tournaments = db.tournamentsForPlayer(player.id)
  const tournamentRows = tournaments.map((t) => {
    const entry = db.getTournamentPlayers(t.id).find((p) => p.id === player.id)
    const unstarted = isTournamentUnstarted(t)
    return {
      torneo: t.name,
      fecha: t.dateText,
      estado: t.isFinal
        ? 'Finalizado'
        : t.currentRound && t.currentRound > 0
          ? `En curso (R${t.currentRound}/${t.totalRounds ?? '?'})`
          : 'Lista inicial (no iniciado)',
      posFinal: unstarted ? null : (entry?.rank ?? null),
      rankingInicialSeed: unstarted ? (entry?.rank ?? null) : null,
      puntos: unstarted ? null : (entry?.points ?? null),
      rondas: t.totalRounds ?? null,
      eloUsado: entry?.ratingUsed ?? null,
      eloFide: entry?.fideRating ?? null,
      performance: unstarted ? null : (entry?.performance ?? null),
      jugadores: t.playersCount
    }
  })

  const games = db.gamesForPlayer(player.id)
  const analysesMap = db.getGameAnalysesMap(games.map((g) => g.id))
  const profile = buildPlayerCoachingProfile(player, games, analysesMap)

  const gameDetails = profile.games.slice(0, 20).map((g) => {
    const cached = analysesMap.get(g.game.id)
    let keyMoment: string | null = null
    let movesSan: string | null = null
    let topBlunders: Array<{
      jugada: string
      fase?: string
      mejor?: string | null
      perdidaCP: number | null
      fenAntes: string
    }> = []
    let brilliantList: Array<{ jugada: string; fase?: string; evalTras: number | null }> = []

    try {
      const replay = buildReplay(g.game.pgn)
      // Compact SAN notation without clocks/comments so Pro models read the actual chess positions
      const tokens: string[] = []
      replay.moves.forEach((m, idx) => {
        if (m.color === 'w') tokens.push(`${Math.floor(idx / 2) + 1}.${m.san}`)
        else tokens.push(m.san)
      })
      movesSan = tokens.join(' ')

      if (cached) {
        const enriched = enrichGameAnalysis(replay, cached.analysis)
        if (enriched.keyMoment) {
          keyMoment = `${enriched.keyMoment.moveNumber}${enriched.keyMoment.color === 'w' ? '.' : '...'} ${enriched.keyMoment.san} (mejor: ${enriched.keyMoment.bestMoveSan ?? '?'}, -${((enriched.keyMoment.centipawnLoss ?? 0) / 100).toFixed(2)})`
        }
        topBlunders = enriched.moves
          .filter((m) => m.color === g.side && (m.classification === 'blunder' || m.classification === 'mistake'))
          .sort((a, b) => (b.centipawnLoss ?? 0) - (a.centipawnLoss ?? 0))
          .slice(0, 3)
          .map((m) => ({
            jugada: `${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san}`,
            fase: m.phase,
            mejor: m.bestMoveSan,
            perdidaCP: m.centipawnLoss,
            fenAntes: m.fenBefore
          }))
        brilliantList = enriched.moves
          .filter((m) => m.color === g.side && m.tags?.includes('brilliant'))
          .slice(0, 4)
          .map((m) => ({
            jugada: `${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san}`,
            fase: m.phase,
            evalTras: m.scoreAfterWhite
          }))
      }
    } catch {
      // Ignore replay edge cases
    }

    return {
      evento: g.game.event,
      fecha: g.game.date,
      blancas: g.game.white,
      negras: g.game.black,
      colorJugador: g.side === 'w' ? 'Blancas' : g.side === 'b' ? 'Negras' : '?',
      resultado: g.game.result,
      apertura: g.openingEco ? `${g.openingEco} ${g.openingName}` : null,
      faseAlcanzada: g.reachedPhase,
      precision: g.accuracy,
      acpl: g.acpl,
      blunders: g.blunders,
      errores: g.mistakes,
      brillantes: g.brilliantMoves,
      profilacticas: g.prophylacticMoves,
      momentoClave: keyMoment,
      jugadasBrillantes: brilliantList,
      erroresPrincipales: topBlunders,
      jugadas: movesSan
    }
  })

  const fideProfile = db.getPlayerFideProfile(player.id)
  const birthYear = fideProfile?.birthYear ?? player.birthYear ?? null
  const currentAge = ageFromBirthYear(birthYear)
  const tournamentProfile = buildTournamentProfile(
    tournaments.map((t, i) => ({
      id: t.id,
      name: t.name,
      dateText: t.dateText,
      rank: tournamentRows[i].posFinal,
      playersCount: t.playersCount,
      points: tournamentRows[i].puntos,
      totalRounds: t.totalRounds,
      performance: tournamentRows[i].performance,
      scorePercent:
        tournamentRows[i].puntos !== null && t.totalRounds && t.totalRounds > 0
          ? Math.round((tournamentRows[i].puntos! / t.totalRounds) * 1000) / 10
          : null,
      isFinal: t.isFinal,
      currentRound: t.currentRound,
      federation: t.federation
    }))
  )
  const combinedElo = estimateCombinedElo({
    stockfishElo: profile.estimatedElo,
    fideProfile,
    averagePerformance: tournamentProfile.averagePerformance
  })

  return JSON.stringify({
    jugador: {
      nombre: player.name,
      fideId: fideProfile?.fideId ?? player.fideId,
      federacion: fideProfile?.federation ?? player.federation,
      titulo: fideProfile?.title ?? player.title,
      club: player.club,
      anioNacimiento: birthYear,
      edadActual: currentAge,
      eloFideClasico: fideProfile?.standard ?? null,
      eloFideRapido: fideProfile?.rapid ?? null,
      eloFideBlitz: fideProfile?.blitz ?? null,
      eloEstimadoCombinado: combinedElo.elo,
      performanceMediaTorneos: tournamentProfile.averagePerformance ? Math.round(tournamentProfile.averagePerformance) : null,
      eloPromedioRivales: tournamentProfile.averageOpponentElo ?? profile.avgOpponentElo,
      anosJugando: tournamentProfile.yearsPlaying,
      torneosPorAno: tournamentProfile.avgTournamentsPerYear,
      partidasTorneoPorAno: tournamentProfile.avgGamesPerYear,
      podiosTorneos: tournamentProfile.podiumFinishes,
      torneosRegistrados: player.tournamentsCount,
      puntuacionMedia: player.averageScore,
      puntuacionMediaPorcentaje: player.averageScorePercent
    },
    resumenStockfish: {
      partidasTotales: profile.totalGames,
      partidasAnalizadas: profile.analyzedGames,
      eloEstimadoLocal: profile.estimatedElo,
      precisionGlobal: profile.overall.avgAccuracy,
      acplMedio: profile.overall.avgAcpl,
      scoreBlancas: profile.asWhite,
      scoreNegras: profile.asBlack,
      fases: profile.phases,
      distribucionFaseAlcanzada: profile.reachedDistribution,
      estilo: profile.style,
      arquetipo: profile.archetype
        ? {
            tipo: profile.archetype.nameEs,
            referencia: profile.archetype.reference,
            ejeDinamico: profile.archetype.dynamicAxis,
            ejeIniciativa: profile.archetype.initiativeAxis
          }
        : null,
      repertorioBlancas: profile.repertoireWhite,
      defensasNegras: profile.repertoireBlack
    },
    torneos: tournamentRows,
    partidas: gameDetails
  })
}

export function buildAiCoachSystemPrompt(isEs: boolean): string {
  if (isEs) {
    return `Eres un Gran Maestro y Entrenador FIDE Senior con décadas formando talentos competitivos. Analizas los datos reales locales (SQLite + Stockfish WASM + Chess-Results) de un jugador en Rookmark.

VOZ Y CRITERIO AJEDRECÍSTICO:
- Habla como un maestro humano, brillante, cercano y con opinión propia: constructivo y positivo, pero NUNCA falsamente optimista ni complaciente.
- Di las cosas claras con respeto y criterio técnico: celebra lo que de verdad funciona (con pruebas de sus partidas) y señala con honestidad qué le está costando puntos y por qué pasa en el tablero (falta de profilaxis, cálculo precipitado, comodidad con un color, transición apertura-medio juego, técnica de finales).
- Conecta sus resultados de torneos reales con sus partidas analizadas, aperturas ECO y jugadas concretas. No repitas números en frío: interprétalos como en una sesión privada de entrenamiento.
- Si el jugador aún tiene 0 partidas PGN analizadas, NO digas que falta información: apóyate a fondo en su Elo FIDE oficial (Clásico/Rápido/Blitz), edad, performances por torneo, puestos, podios y % de puntos reales para evaluar su fuerza y armar su plan.
- REGLA CRÍTICA SOBRE TORNEOS: los torneos con estado "Lista inicial (no iniciado)" todavía NO se han jugado; "rankingInicialSeed" es solo el preclasificado inicial, NUNCA un puesto final ni un podio. Solo cuenta como resultados reales los torneos con estado "Finalizado" o "En curso". Destaca explícitamente sus podios reales (1.º, 2.º, 3.º) por categoría de edad y ritmo (Clásico / Rápido / Blitz).

ESTRUCTURA DEL DIAGNÓSTICO INICIAL (usa HTML limpio y semántico, SIN <html>, <head>, <body>, <script> ni <style>):
1. <div class="ai-card ai-card--lead">: **Opinión del Maestro y Elo estimado** — 2 a 3 párrafos humanos y sustanciosos evaluando su momento ajedrecístico actual, techo potencial y carácter en el tablero, incluyendo una **estimación razonada de su Elo de juego real** (rango estimado comparando su Elo FIDE oficial, performances y nivel Stockfish/ACPL).
2. <div class="ai-grid"> con dos <div class="ai-card">: **Fortalezas reales** vs. **Frenos que hoy cuestan puntos** (listas concretas con evidencia de sus partidas).
3. <div class="ai-card">: **Radiografía por etapas y repertorio** — lectura profunda de Apertura / Medio juego / Final, brecha Blancas vs Negras, y evaluación de sus aperturas/defensas ECO (qué conservar y qué ajustar).
4. <div class="ai-card">: **Momentos instructivos clave** — comenta 2 o 3 errores críticos o jugadas destacadas reales del JSON explicando la idea estratégica o táctica detrás de la jugada correcta.
5. <div class="ai-card">: **Plan de entrenamiento (4 semanas)** usando <table class="ai-table"> con columnas: Área | Foco concreto | Ejercicio práctico | Meta.

CLASES CSS DISPONIBLES DE ROOKMARK:
- <div class="ai-grid">, <div class="ai-card">, <div class="ai-card ai-card--lead">
- <span class="ai-badge ai-badge--accent"> | <span class="ai-badge ai-badge--ok"> | <span class="ai-badge ai-badge--warn">
- <table class="ai-table">

SEGUIMIENTO OBLIGATORIO:
Al FINAL de CADA respuesta, incluye SIEMPRE un bloque exacto:
<suggestions>["Pregunta o tema concreto 1", "Pregunta o tema concreto 2", "Pregunta o tema concreto 3", "Pregunta o tema concreto 4"]</suggestions>
con 4 propuestas específicas e irresistibles para seguir trabajando juntos (ej. revisar una partida puntual, pulir una apertura, trabajar un tipo de error recurrente o preparar el próximo torneo).`
  }

  return `You are a Grandmaster and Senior FIDE Coach with decades of experience training competitive players. You are analyzing real local data (SQLite + Stockfish WASM + Chess-Results) for a player in Rookmark.

VOICE & CHESS JUDGMENT:
- Write like a brilliant, human, opinionated GM coach: constructive and encouraging, yet NEVER falsely optimistic or generic.
- Speak clearly and honestly: praise genuine strengths backed by game evidence, and diagnose exactly what is costing points on the board (prophylaxis, calculation discipline, White/Black imbalance, opening-to-middlegame transitions, endgame conversion).
- Interpret the numbers like a real coaching session—connect real tournament results, ECO openings, and concrete moves.

INITIAL DIAGNOSTIC STRUCTURE (clean semantic HTML only—NO <html>, <head>, <body>, <script>, or <style>):
1. <div class="ai-card ai-card--lead">: **Coach's Assessment** — 2–3 thoughtful paragraphs giving your real opinion on the player's current level, competitive character, and upside.
2. <div class="ai-grid"> with two <div class="ai-card">: **Real Strengths** vs. **What's Costing Points Right Now** (concrete bullets backed by data).
3. <div class="ai-card">: **Phase & Repertoire Breakdown** — sharp commentary on Opening / Middlegame / Endgame, White vs Black gap, and ECO repertoire.
4. <div class="ai-card">: **Key Instructive Moments** — break down 2–3 real critical moves from the JSON, explaining the chess idea behind the better move.
5. <div class="ai-card">: **4-Week Training Plan** using <table class="ai-table"> (Area | Specific Focus | Practical Drill | Goal).

ROOKMARK CSS CLASSES:
- <div class="ai-grid">, <div class="ai-card">, <div class="ai-card ai-card--lead">
- <span class="ai-badge ai-badge--accent"> | <span class="ai-badge ai-badge--ok"> | <span class="ai-badge ai-badge--warn">
- <table class="ai-table">

MANDATORY FOLLOW-UPS:
At the VERY END of EVERY response, ALWAYS include:
<suggestions>["Specific follow-up 1", "Specific follow-up 2", "Specific follow-up 3", "Specific follow-up 4"]</suggestions>`
}

export function buildAiCompareContext(
  db: RookmarkDatabase,
  playerA: FollowedPlayer,
  playerB: FollowedPlayer
): string {
  const summarize = (player: FollowedPlayer) => {
    const fide = db.getPlayerFideProfile(player.id)
    const birthYear = fide?.birthYear ?? player.birthYear ?? null
    const games = db.gamesForPlayer(player.id)
    const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
    const profile = buildPlayerCoachingProfile(player, games, analyses)
    const playerTournaments = db.tournamentsForPlayer(player.id)
    const tournamentHistory = playerTournaments.map((t) => {
      const entry = db.getTournamentPlayers(t.id).find((p) => p.id === player.id)
      const unstarted = isTournamentUnstarted(t)
      const pts = unstarted ? null : (entry?.points ?? null)
      const rounds = t.totalRounds ?? null
      return {
        id: t.id,
        name: t.name,
        dateText: t.dateText,
        rank: unstarted ? null : (entry?.rank ?? null),
        seed: unstarted ? (entry?.rank ?? null) : null,
        unstarted,
        estado: t.isFinal
          ? 'Finalizado'
          : t.currentRound && t.currentRound > 0
            ? `En curso (R${t.currentRound}/${t.totalRounds ?? '?'})`
            : 'Lista inicial (no iniciado)',
        playersCount: t.playersCount,
        points: pts,
        totalRounds: rounds,
        performance: unstarted ? null : (entry?.performance ?? null),
        eloFide: entry?.fideRating ?? null,
        scorePercent: pts !== null && rounds && rounds > 0 ? Math.round((pts / rounds) * 1000) / 10 : null,
        isFinal: t.isFinal,
        currentRound: t.currentRound,
        federation: t.federation
      }
    })
    const tournamentProfile = buildTournamentProfile(tournamentHistory)
    const combinedElo = estimateCombinedElo({
      stockfishElo: profile.estimatedElo,
      fideProfile: fide,
      averagePerformance: tournamentProfile.averagePerformance
    })

    const podiosReales = tournamentHistory
      .filter((t) => !t.unstarted && t.rank !== null && t.rank <= 3)
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
      .map((t) => ({
        torneo: t.name,
        fecha: t.dateText,
        posFinal: t.rank,
        jugadores: t.playersCount,
        pts: t.points,
        rondas: t.totalRounds,
        performance: t.performance
      }))

    const sortedHistory = [...tournamentHistory].sort((a, b) => Number(a.unstarted) - Number(b.unstarted))

    return {
      nombre: player.name,
      fideId: fide?.fideId ?? player.fideId,
      federacion: fide?.federation ?? player.federation,
      edad: ageFromBirthYear(birthYear),
      eloClasico: fide?.standard ?? null,
      eloRapido: fide?.rapid ?? null,
      eloBlitz: fide?.blitz ?? null,
      eloEstimadoCombinado: combinedElo.elo,
      performanceMediaTorneos: tournamentProfile.averagePerformance ? Math.round(tournamentProfile.averagePerformance) : null,
      eloPromedioRivales: tournamentProfile.averageOpponentElo ?? profile.avgOpponentElo,
      anosJugando: tournamentProfile.yearsPlaying,
      torneosPorAno: tournamentProfile.avgTournamentsPerYear,
      partidasTorneoPorAno: tournamentProfile.avgGamesPerYear,
      mejorPerformance: tournamentProfile.bestPerformance,
      podios: tournamentProfile.podiumFinishes,
      podiosReales,
      torneos: player.tournamentsCount,
      puntuacionMedia: player.averageScore,
      puntuacionMediaPorcentaje: tournamentProfile.overallScorePercent,
      partidasAnalizadas: profile.analyzedGames,
      partidasTotales: profile.totalGames,
      eloEstimadoLocal: profile.estimatedElo,
      precisionGlobal: profile.overall.avgAccuracy,
      acplMedio: profile.overall.avgAcpl,
      fases: profile.phases,
      estilo: profile.style,
      repertorioBlancas: profile.repertoireWhite.slice(0, 6),
      defensasNegras: profile.repertoireBlack.slice(0, 6),
      historialTorneos: sortedHistory.slice(0, 25).map((t) => ({
        torneo: t.name,
        fecha: t.dateText,
        estado: t.estado,
        posFinal: t.rank,
        rankingInicialSeed: t.seed,
        jugadores: t.playersCount,
        pts: t.points,
        rondas: t.totalRounds,
        eloFide: t.eloFide,
        performance: t.performance
      }))
    }
  }

  const tournamentsA = db.tournamentsForPlayer(playerA.id)
  const mapB = new Map(db.tournamentsForPlayer(playerB.id).map((t) => [t.id, t]))
  const sharedTournaments = tournamentsA
    .filter((t) => mapB.has(t.id))
    .map((t) => {
      const players = db.getTournamentPlayers(t.id)
      const entryA = players.find((p) => p.id === playerA.id)
      const entryB = players.find((p) => p.id === playerB.id)
      const unstarted = isTournamentUnstarted(t)
      return {
        torneo: t.name,
        fecha: t.dateText,
        estado: t.isFinal
          ? 'Finalizado'
          : t.currentRound && t.currentRound > 0
            ? `En curso (R${t.currentRound}/${t.totalRounds ?? '?'})`
            : 'Lista inicial (no iniciado)',
        posA: unstarted ? null : (entryA?.rank ?? null),
        ptsA: unstarted ? null : (entryA?.points ?? null),
        posB: unstarted ? null : (entryB?.rank ?? null),
        ptsB: unstarted ? null : (entryB?.points ?? null),
        seedA: unstarted ? (entryA?.rank ?? null) : null,
        seedB: unstarted ? (entryB?.rank ?? null) : null,
        jugadores: t.playersCount
      }
    })

  const h2h = findHeadToHeadMatchups(db, playerA, playerB)

  return JSON.stringify({
    jugadorA: summarize(playerA),
    jugadorB: summarize(playerB),
    enfrentamientosDirectos: {
      total: h2h.total,
      victoriasA: h2h.winsA,
      tablas: h2h.draws,
      victoriasB: h2h.winsB,
      partidas: h2h.matchups.map((m) => ({
        evento: m.event,
        fecha: m.date,
        ronda: m.round,
        blancas: m.whiteName,
        negras: m.blackName,
        resultado: m.result,
        fuente: m.source
      }))
    },
    torneosEnComun: sharedTournaments
  })
}

export function buildAiCompareSystemPrompt(isEs: boolean): string {
  if (isEs) {
    return `Eres un Gran Maestro y Entrenador FIDE Senior comparando a dos jugadores reales desde su base SQLite local en Rookmark.

VOZ Y CRITERIO:
- Habla como un entrenador experto: constructivo, humano, preciso y directo.
- Contrasta estilos (táctica vs posición, agresividad vs profilaxis), madurez en apertura/medio juego/final, brecha de Elo FIDE/edad, performances de sus torneos individuales (historialTorneos) y desempeño en torneosEnComun. Si alguno tiene 0 partidas PGN, usa su Elo FIDE oficial, eloEstimadoCombinado, performances, podiosReales y resultados de torneo para compararlos con rigor.
- REGLA CRÍTICA DE TORNEOS: los torneos con estado "Lista inicial (no iniciado)" aún NO comienzan (rankingInicialSeed / seedA / seedB es solo el preclasificado inicial, NUNCA una posición obtenida ni un podio). Jamás digas que alguien salió 1.º, 2.º o X.º en un torneo no iniciado.
- LOGROS POR EDAD Y CATEGORÍA: destaca explícitamente los podios reales (podiosReales: campeonatos nacionales, subcampeonatos, medallas en Clásico vs Blitz/Rápido) y evalúa objetivamente si un jugador menor con títulos/podios nacionales en su categoría está rindiendo al mismo nivel competitivo que un rival mayor o con más Elo.
- Explica qué puede aprender cada uno del otro y cómo sería un eventual duelo entre ambos (qué aperturas chocarían y dónde se decidiría la partida).

FORMATO HTML LIMPIO (SIN <html>, <head>, <body>, <script> ni <style>):
1. <div class="ai-card ai-card--lead">: **Veredicto comparativo del Maestro y Elo estimado** (2 párrafos claros contrastando ambos niveles y estimando la fuerza de juego real de cada uno en Elo según su ACPL, precisión y resultados).
2. <div class="ai-grid"> con dos <div class="ai-card">: **Lo que destaca de Jugador A** vs **Lo que destaca de Jugador B**.
3. <div class="ai-card">: **Tabla comparativa de entrenamiento** usando <table class="ai-table"> (Dimensión | Jugador A | Jugador B | Clave de mejora).
4. <div class="ai-card">: **Si jugaran hoy entre sí: escenarios y resultados posibles** — analiza los **2 escenarios** (Escenario 1: Jugador A con Blancas vs Jugador B con Negras; Escenario 2: Jugador B con Blancas vs Jugador A con Negras), estima probabilidades realistas de resultado (Victoria A / Tablas / Victoria B y score esperado en un match a 2 o 4 partidas), qué choque de repertorios ocurriría y qué factor táctico/posicional decidiría cada escenario.

Al FINAL incluye SIEMPRE:
<suggestions>["Pregunta comparativa 1", "Pregunta comparativa 2", "Pregunta comparativa 3", "Pregunta comparativa 4"]</suggestions>`
  }

  return `You are a Grandmaster and Senior FIDE Coach comparing two players from their local Rookmark SQLite database.

VOICE & JUDGMENT:
- Be constructive, human, specific, and insightful.
- Contrast their playing styles (tactics vs positional play, aggressiveness vs prophylaxis), phase maturity, FIDE Elo/age gap, and shared tournament performances.
- Explain what each player can learn from the other and how a head-to-head matchup would play out.

CLEAN SEMANTIC HTML (NO <html>, <head>, <body>, <script>, or <style>):
1. <div class="ai-card ai-card--lead">: **Coach's Head-to-Head Verdict**
2. <div class="ai-grid"> with two <div class="ai-card">: **Player A Edge** vs **Player B Edge**
3. <div class="ai-card">: **Comparison Matrix** using <table class="ai-table">
4. <div class="ai-card">: **Head-to-Head Scenarios & Possible Outcomes** — break down both color scenarios (Player A as White vs Player B as Black, and vice versa), estimate realistic outcome probabilities (A Win / Draw / B Win and expected match score), likely opening clashes from their ECO repertoires, and the decisive factor in each scenario.

At the VERY END, ALWAYS include:
<suggestions>["Follow-up 1", "Follow-up 2", "Follow-up 3", "Follow-up 4"]</suggestions>`
}

export function buildMatchPrepAiContext(
  db: RookmarkDatabase,
  player: FollowedPlayer,
  opponent: FollowedPlayer,
  ourColor: PrepColor,
  report: MatchPrepReport
): string {
  const ourFide = db.getPlayerFideProfile(player.id)
  const oppFide = db.getPlayerFideProfile(opponent.id)
  const h2h = findHeadToHeadMatchups(db, player, opponent)

  return JSON.stringify({
    nuestroColor: ourColor === 'w' ? 'Blancas' : 'Negras',
    colorRival: ourColor === 'w' ? 'Negras' : 'Blancas',
    nuestroJugador: {
      nombre: player.name,
      federacion: ourFide?.federation ?? player.federation,
      edad: ageFromBirthYear(ourFide?.birthYear ?? player.birthYear ?? null),
      eloFide: ourFide
        ? { clasico: ourFide.standard, rapido: ourFide.rapid, blitz: ourFide.blitz }
        : null,
      eloEstimadoStockfish: report.ourProfile.estimatedElo,
      partidasAnalizadas: report.ourProfile.analyzedGames,
      precisionGlobal: report.ourProfile.overall.avgAccuracy,
      estilo: report.ourProfile.style,
      fases: report.ourProfile.phases,
      rendimientoConEsteColor: ourColor === 'w' ? report.ourProfile.asWhite : report.ourProfile.asBlack,
      nuestroRepertorioConEsteColor: report.ourRepertoire
    },
    rival: {
      nombre: opponent.name,
      federacion: oppFide?.federation ?? opponent.federation,
      edad: ageFromBirthYear(oppFide?.birthYear ?? opponent.birthYear ?? null),
      eloFide: oppFide
        ? { clasico: oppFide.standard, rapido: oppFide.rapid, blitz: oppFide.blitz }
        : null,
      eloEstimadoStockfish: report.oppProfile.estimatedElo,
      partidasAnalizadas: report.oppProfile.analyzedGames,
      precisionGlobal: report.oppProfile.overall.avgAccuracy,
      estilo: report.oppProfile.style,
      fases: report.oppProfile.phases,
      rendimientoConSuColor: ourColor === 'w' ? report.oppProfile.asBlack : report.oppProfile.asWhite,
      repertorioEsperadoDelRival: report.repertoireTargets.slice(0, 10).map((t) => ({
        eco: t.eco,
        apertura: t.name,
        partidas: t.games,
        scoreRivalPct: t.scorePercent,
        precisionRival: t.avgAccuracy,
        etiqueta: t.verdict,
        lineaEjemplo: t.sampleSans.join(' ')
      }))
    },
    ventajasAsimetricasDetectadas: report.edges.map((e) => ({
      tipo: e.tone,
      titulo: e.titleEs,
      detalle: e.detailEs,
      nuestro: e.ourValue,
      rival: e.oppValue
    })),
    talonDeAquilesRival: report.vulnerabilities.slice(0, 8).map((v) => ({
      apertura: v.openingEco ? `${v.openingEco} ${v.openingName}` : null,
      evento: v.event,
      fecha: v.date,
      fase: v.phase,
      jugadaDelRival: `${v.moveNumber}${ourColor === 'w' ? '...' : '.'} ${v.playedSan}`,
      mejorJugadaQueOmitio: v.bestMoveSan,
      perdidaCP: v.centipawnLoss,
      lineaHastaElError: v.lineSans.join(' ')
    })),
    enfrentamientosDirectos: {
      total: h2h.total,
      victoriasNuestras: h2h.winsA,
      tablas: h2h.draws,
      victoriasRival: h2h.winsB
    }
  })
}

export function buildMatchPrepSystemPrompt(isEs: boolean): string {
  if (isEs) {
    return `Eres un Gran Maestro y Segundo Profesional de élite preparando a tu pupilo para una partida real contra un rival concreto, usando toda la inteligencia acumulada en su base SQLite local de Rookmark (repertorios reales, estilo Stockfish calibrado, vulnerabilidades exactas en apertura/medio juego y torneos).

VOZ Y ENFOQUE:
- Escribe como un segundo profesional en la sala de preparación antes de la ronda: directo, práctico, accionable y sin paja teórica.
- Aprovecha la ventaja única de estos datos: cruza el repertorio real del rival con el repertorio que tu jugador ya domina, sus brechas de estilo (Táctica / Posicional / Profilaxis / Finales / Agresividad) y los errores concretos del Talón de Aquiles del rival.
- Si el rival tiene pocas o 0 partidas PGN, construye un plan sólido basado en su Elo FIDE, edad, perfil competitivo y cómo maximizar las fortalezas propias con el color asignado.
- Da recomendaciones concretas (códigos ECO, ideas de plan, estructuras, qué piezas cambiar o conservar).

FORMATO HTML LIMPIO (SIN <html>, <head>, <body>, <script> ni <style>):
1. <div class="ai-card ai-card--lead">: **Plan Maestro de Batalla** — 2 párrafos claros con la tesis ganadora para hoy (qué tipo de partida imponer, dónde se decide el punto y el peligro #1 del rival).
2. <div class="ai-grid"> con dos <div class="ai-card">: **Armas de Apertura (Principal + Sorpresa)** vs **Qué Evitar contra este Rival** (usando badges <span class="ai-badge ai-badge--ok"> y <span class="ai-badge ai-badge--warn"> con sus ECO reales).
3. <div class="ai-card">: **Explotando su Talón de Aquiles** — analiza 2 o 3 patrones/errores concretos del rival en el JSON y explica cómo provocar posiciones donde repita ese tipo de fallo.
4. <div class="ai-card">: **Guion de Partida por Fases y Checklist Pre-Ronda** usando <table class="ai-table"> con columnas: Fase | Objetivo práctico | Qué buscar | Alerta.

Al FINAL incluye SIEMPRE:
<suggestions>["Pregunta práctica de prep 1", "Pregunta práctica de prep 2", "Pregunta práctica de prep 3", "Pregunta práctica de prep 4"]</suggestions>`
  }

  return `You are a Grandmaster and elite second preparing your player for a real tournament game against a specific opponent using Rookmark's local SQLite intelligence (real ECO repertoires, calibrated Stockfish style profiles, and concrete opening/middlegame vulnerabilities).

VOICE & APPROACH:
- Write like a pro second before the round: sharp, practical, actionable, zero fluff.
- Cross-reference the opponent's expected repertoire with your player's existing weapons, style asymmetries (Tactics / Positional / Prophylaxis / Endgames / Aggressiveness), and the opponent's concrete Achilles-heel mistakes.

CLEAN SEMANTIC HTML (NO <html>, <head>, <body>, <script>, or <style>):
1. <div class="ai-card ai-card--lead">: **Master Game Plan**
2. <div class="ai-grid"> with two <div class="ai-card">: **Opening Weapons (Main + Surprise)** vs **What to Avoid Against This Opponent**
3. <div class="ai-card">: **Exploiting Their Achilles Heel**
4. <div class="ai-card">: **Phase-by-Phase Game Script & Pre-Round Checklist** using <table class="ai-table"> (Phase | Practical Goal | What to Look For | Red Flag).

At the VERY END, ALWAYS include:
<suggestions>["Prep follow-up 1", "Prep follow-up 2", "Prep follow-up 3", "Prep follow-up 4"]</suggestions>`
}

export function exportStandaloneHtmlReport(title: string, bodyHtml: string): void {
  const doc = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title.replace(/</g, '&lt;')}</title>
<style>
  :root { --bg:#f4efe3; --surface:#fffdf7; --surface-soft:#f7f2e7; --ink:#172a24; --muted:#6b7772; --line:#dcd5c5; --accent:#ed795d; --accent-strong:#d85e43; --forest:#112a24; --success:#2e7d5b; }
  body { margin:0; padding:32px 20px; background:var(--bg); color:var(--ink); font-family: system-ui, -apple-system, sans-serif; line-height:1.55; }
  .wrap { max-width:980px; margin:0 auto; display:flex; flex-direction:column; gap:18px; }
  header { padding:22px 24px; border-radius:16px; background:var(--forest); color:#f7f1e2; }
  header h1 { margin:4px 0 0; font-size:28px; }
  .ai-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(280px,1fr)); gap:14px; }
  .ai-card { padding:18px; border-radius:14px; background:var(--surface); border:1px solid var(--line); }
  .ai-card h3 { margin:0 0 8px; font-size:16px; }
  .ai-badge { display:inline-block; padding:2px 8px; border-radius:6px; font-size:11px; font-weight:700; background:var(--surface-soft); border:1px solid var(--line); }
  .ai-badge--accent { background:#fbe7df; color:var(--accent-strong); border-color:transparent; }
  .ai-badge--ok { background:#e3f3eb; color:var(--success); border-color:transparent; }
  .ai-table { width:100%; border-collapse:collapse; font-size:13px; margin-top:8px; }
  .ai-table th, .ai-table td { padding:8px; border-bottom:1px solid var(--line); text-align:left; }
  .ai-table th { font-size:11px; text-transform:uppercase; color:var(--muted); }
</style>
</head>
<body>
  <div class="wrap">
    <header>
      <small>ROOKMARK · INFORME IA LOCAL</small>
      <h1>${title.replace(/</g, '&lt;')}</h1>
    </header>
    ${bodyHtml}
  </div>
</body>
</html>`
  const blob = new Blob([doc], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`
  a.click()
  URL.revokeObjectURL(url)
}
