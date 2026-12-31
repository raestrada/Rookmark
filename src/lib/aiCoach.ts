import type { RookmarkDatabase } from '../db/database'
import type { EngineLine, FollowedPlayer, Game, GameTimeControlFilter, Tournament } from '../types'
import { buildPlayerCoachingProfile, toTemporalGames } from '../engine/playerProfile'
import type { TournamentPredictionResult } from '../engine/tournamentPrediction'
import { buildReplay, type GameReplay } from './pgn'
import {
  enrichGameAnalysis,
  formatEvaluation,
  getDisplayMoveCategory,
  lineToWhite,
  uciVariationToSan,
  type FullGameAnalysis
} from '../engine/analysis'
import { detectOpening, getBookPlyCount } from '../engine/openings'
import { ageFromBirthYear, estimateCombinedElo, type CombinedEloEstimate } from './fide'
import { buildTournamentProfile, isTournamentUnstarted } from '../engine/tournamentProfile'
import { findHeadToHeadMatchups } from '../engine/headToHead'
import type { MatchPrepReport, PrepColor } from '../engine/matchPrep'
import { normalizeName } from './utils'
import { filterGamesByTimeControl } from './timeControl'

function formatTemporalTimeline(timeline: CombinedEloEstimate['timeline']) {
  return (timeline ?? []).slice(-8).map((pt) => ({
    fecha: new Date(pt.dateMs).toISOString().slice(0, 10),
    elo: pt.elo,
    sigma: pt.sigma
  }))
}

function buildPlayerStrengthSnapshot(db: RookmarkDatabase, player: FollowedPlayer, excludeTournamentId?: string) {
  const fide = db.getPlayerFideProfile(player.id)
  const birthYear = fide?.birthYear ?? player.birthYear ?? null
  const rawHistory = db.getPlayerTournamentHistory(player.id)
  const history = excludeTournamentId ? rawHistory.filter((h) => h.id !== excludeTournamentId) : rawHistory
  const tProfile = buildTournamentProfile(history)
  const tournamentDates = new Map(rawHistory.map((t) => [t.id, t.dateText]))
  const games = db.gamesForPlayer(player.id)
  const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
  const profile = buildPlayerCoachingProfile(player, games, analyses, { tournamentDates, birthYear })
  const combinedElo = estimateCombinedElo({
    stockfishElo: profile.estimatedElo,
    fideProfile: fide,
    averagePerformance: tProfile.averagePerformance,
    games: toTemporalGames(profile.games),
    tournaments: history,
    birthYear
  })
  return { fide, birthYear, history, tProfile, profile, combinedElo }
}

export interface AiCoachResponse {
  html: string
  suggestions: string[]
}

const SAFE_HTML_TAGS = new Set([
  'div',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'code',
  'pre',
  'blockquote',
  'hr',
  'br',
  'span',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'a',
  'small',
  'sup',
  'sub'
])

const SAFE_HTML_ATTRS = new Set(['class', 'title', 'colspan', 'rowspan', 'scope', 'href', 'target', 'rel'])

const SAFE_SVG_TAGS = new Set([
  'svg',
  'g',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'tspan',
  'defs',
  'lineargradient',
  'stop',
  'title'
])

const SAFE_SVG_ATTRS = new Set([
  'viewbox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'opacity',
  'fill-opacity',
  'text-anchor',
  'dominant-baseline',
  'font-size',
  'font-weight',
  'transform',
  'offset',
  'stop-color',
  'stop-opacity',
  'id',
  'role',
  'aria-label',
  'preserveaspectratio',
  'class'
])

function stripHtmlComments(html: string): string {
  let out = ''
  let cursor = 0
  while (cursor < html.length) {
    const start = html.indexOf('<!--', cursor)
    if (start === -1) {
      out += html.slice(cursor)
      break
    }
    out += html.slice(cursor, start)
    const endStd = html.indexOf('-->', start + 4)
    const endBang = html.indexOf('--!>', start + 4)
    let next = -1
    if (endStd !== -1 && (endBang === -1 || endStd < endBang)) {
      next = endStd + 3
    } else if (endBang !== -1) {
      next = endBang + 4
    }
    if (next === -1) break
    cursor = next
  }
  return out
}

/**
 * Strip dangerous tags/attributes while keeping clean semantic HTML for Rookmark cards.
 */
export function sanitizeReportHtml(rawHtml: string, allowSvg = false): string {
  const input = String(rawHtml || '').trim()
  if (!input) return ''

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(input, 'text/html')
    const blocked = [
      'script',
      'style',
      'iframe',
      'object',
      'embed',
      'form',
      'input',
      'button',
      'math',
      'meta',
      'base',
      'link',
      'foreignobject',
      'use',
      'image'
    ]
    if (!allowSvg) blocked.push('svg')
    const walk = (node: Node) => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const el = child as Element
          const tag = el.tagName.toLowerCase()
          if (blocked.includes(tag)) {
            el.remove()
            continue
          }
          const isSvgTag = allowSvg && SAFE_SVG_TAGS.has(tag)
          if (!SAFE_HTML_TAGS.has(tag) && !isSvgTag) {
            const frag = doc.createDocumentFragment()
            while (el.firstChild) frag.appendChild(el.firstChild)
            walk(frag)
            el.replaceWith(frag)
            continue
          }
          const allowedAttrs = isSvgTag ? SAFE_SVG_ATTRS : SAFE_HTML_ATTRS
          for (const attr of [...el.attributes]) {
            const name = attr.name.toLowerCase()
            if (!allowedAttrs.has(name) || name.startsWith('on')) {
              el.removeAttribute(attr.name)
              continue
            }
            if (name === 'href') {
              const val = attr.value.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase()
              if (!val.startsWith('https://') && !val.startsWith('http://') && !val.startsWith('#')) {
                el.removeAttribute(attr.name)
              }
            }
          }
          if (tag === 'a' && el.getAttribute('target') === '_blank') {
            el.setAttribute('rel', 'noopener noreferrer')
          }
          walk(el)
        } else if (child.nodeType === Node.COMMENT_NODE) {
          child.remove()
        }
      }
    }
    walk(doc.body)
    return doc.body.innerHTML.trim()
  }

  let cleaned = input
  let prev = ''
  const stripTag = allowSvg
    ? 'script|style|iframe|object|embed|form|input|button|math|meta|base|link|foreignobject|use|image'
    : 'script|style|iframe|object|embed|form|input|button|svg|math|meta|base|link'
  while (prev !== cleaned) {
    prev = cleaned
    cleaned = stripHtmlComments(cleaned)
      .replace(new RegExp(`<(${stripTag})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, 'gi'), '')
      .replace(new RegExp(`<(${stripTag})\\b[^>]*\\/?>`, 'gi'), '')
      .replace(
        /(?:j[\s\u0000-\u001f]*a[\s\u0000-\u001f]*v[\s\u0000-\u001f]*a[\s\u0000-\u001f]*s[\s\u0000-\u001f]*c[\s\u0000-\u001f]*r[\s\u0000-\u001f]*i[\s\u0000-\u001f]*p[\s\u0000-\u001f]*t|v[\s\u0000-\u001f]*b[\s\u0000-\u001f]*s[\s\u0000-\u001f]*c[\s\u0000-\u001f]*r[\s\u0000-\u001f]*i[\s\u0000-\u001f]*p[\s\u0000-\u001f]*t)[\s\u0000-\u001f]*:/gi,
        ''
      )
      .replace(
        /d[\s\u0000-\u001f]*a[\s\u0000-\u001f]*t[\s\u0000-\u001f]*a[\s\u0000-\u001f]*:[\s\u0000-\u001f]*t[\s\u0000-\u001f]*e[\s\u0000-\u001f]*x[\s\u0000-\u001f]*t[\s\u0000-\u001f]*\/[\s\u0000-\u001f]*h[\s\u0000-\u001f]*t[\s\u0000-\u001f]*m[\s\u0000-\u001f]*l/gi,
        ''
      )
  }

  cleaned = cleaned.replace(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g, (match, closing: string, tag: string, attrs: string) => {
    const lower = tag.toLowerCase()
    const isSvgTag = allowSvg && SAFE_SVG_TAGS.has(lower)
    if (!SAFE_HTML_TAGS.has(lower) && !isSvgTag) return ''
    if (closing) return `</${lower}>`
    const allowedAttrs = isSvgTag ? SAFE_SVG_ATTRS : SAFE_HTML_ATTRS
    const filteredAttrs = attrs.replace(
      /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g,
      (full, rawName: string, valuePart?: string) => {
        const name = rawName.toLowerCase()
        if (!allowedAttrs.has(name) || name.startsWith('on')) return ''
        if (name === 'href' && valuePart) {
          const value = valuePart.replace(/^\s*=\s*/, '').replace(/^["']|["']$/g, '')
          const normalized = value.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase()
          if (!normalized.startsWith('https://') && !normalized.startsWith('http://') && !normalized.startsWith('#')) {
            return ''
          }
        }
        return ` ${name}${valuePart ?? ''}`
      }
    )
    return `<${lower}${filteredAttrs}>`
  })

  cleaned = cleaned.replace(/<a\b([^>]*)>/gi, (match, attrs: string) => {
    if (!/\btarget\s*=\s*(?:"_blank"|'_blank'|_blank(?=\s|$|\/))/i.test(attrs)) return match
    return `<a${attrs.replace(/\brel\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '').trimEnd()} rel="noopener noreferrer">`
  })
  return cleaned.trim()
}

export function sanitizeRichHtmlWithSvg(rawHtml: string): string {
  return sanitizeReportHtml(rawHtml, true)
}

/**
 * Extract HTML body and AI-generated follow-up questions from the model response.
 * Expected format: HTML + optional <suggestions>["...", "..."]</suggestions>
 */
export function parseAiCoachOutput(raw: string, allowSvg = false): AiCoachResponse {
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
        suggestions = parsed
          .map((s) => String(s).trim())
          .filter(Boolean)
          .slice(0, 5)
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
    html: sanitizeReportHtml(text, allowSvg),
    suggestions
  }
}

export function parseRichAiOutput(raw: string): AiCoachResponse {
  return parseAiCoachOutput(raw, true)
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

  const fideProfile = db.getPlayerFideProfile(player.id)
  const birthYear = fideProfile?.birthYear ?? player.birthYear ?? null
  const tournamentDates = new Map(tournaments.map((t) => [t.id, t.dateText]))
  const games = db.gamesForPlayer(player.id)
  const analysesMap = db.getGameAnalysesMap(games.map((g) => g.id))
  const profile = buildPlayerCoachingProfile(player, games, analysesMap, { tournamentDates, birthYear })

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

  const currentAge = ageFromBirthYear(birthYear)
  const temporalTournaments = tournaments.map((t, i) => ({
    id: t.id,
    name: t.name,
    dateText: t.dateText,
    rank: tournamentRows[i].posFinal,
    playersCount: t.playersCount,
    points: tournamentRows[i].puntos,
    totalRounds: t.totalRounds,
    performance: tournamentRows[i].performance,
    fideRating: tournamentRows[i].eloFide,
    ratingUsed: tournamentRows[i].eloUsado,
    scorePercent:
      tournamentRows[i].puntos !== null && t.totalRounds && t.totalRounds > 0
        ? Math.round((tournamentRows[i].puntos! / t.totalRounds) * 1000) / 10
        : null,
    isFinal: t.isFinal,
    currentRound: t.currentRound,
    federation: t.federation
  }))
  const tournamentProfile = buildTournamentProfile(temporalTournaments)
  const combinedElo = estimateCombinedElo({
    stockfishElo: profile.estimatedElo,
    fideProfile,
    averagePerformance: tournamentProfile.averagePerformance,
    games: toTemporalGames(profile.games),
    tournaments: temporalTournaments,
    birthYear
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
      incertidumbreEloSigma: combinedElo.sigma ?? null,
      tendenciaEloPorAno: combinedElo.trendEloPerYear ?? null,
      direccionTendencia: combinedElo.trendDirection ?? null,
      trayectoriaFuerzaReciente: formatTemporalTimeline(combinedElo.timeline),
      performanceMediaTorneos: tournamentProfile.averagePerformance
        ? Math.round(tournamentProfile.averagePerformance)
        : null,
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
      ventanaCalculo: profile.timeWindow ?? 'weighted',
      ponderadoPorRecencia: (profile.timeWindow ?? 'weighted') === 'weighted',
      partidasTotales: profile.totalGames,
      partidasAnalizadas: profile.analyzedGames,
      eloEstimadoLocal: profile.estimatedElo,
      precisionGlobal: profile.overall.avgAccuracy,
      acplMedio: profile.overall.avgAcpl,
      procesoCompetitivo: {
        trim85Acpl: profile.process.trimmedAcpl85,
        blunderTaxCp: profile.process.blunderTaxCp,
        precisionRobusta85: profile.process.robustAccuracy85,
        techoP85SfElo: profile.process.ceilingSfElo,
        brechaCrecimientoElo: profile.process.growthGapElo,
        partidasConVentaja: profile.process.advantagedGames,
        tasaConversionPct: profile.process.conversionRate,
        partidasEscapadas: profile.process.letSlipGames,
        anatomiaBlunders: profile.process.blunderAnatomy
      },
      lenteHumanoMaia3: profile.humanLens
        ? {
            partidasAuditadas: profile.humanLens.auditedGames,
            jugadasEvaluadas: profile.humanLens.evaluatedMoves,
            maiaBlitzElo: profile.humanLens.maiaBlitzElo,
            maiaTechoBlitzElo: profile.humanLens.maiaCeilingBlitzElo,
            otbEquivalenteElo: profile.humanLens.otbEquivalentElo,
            otbTechoElo: profile.humanLens.otbCeilingElo,
            saturatedTop: profile.humanLens.saturatedTop,
            jugadasMaduras: profile.humanLens.matureMoves,
            jugadasCreativas: profile.humanLens.creativeMoves,
            jugadasVeneno: profile.humanLens.venomMoves,
            destacadas: profile.humanLens.featuredMoves.slice(0, 5).map((m) => ({
              gameId: m.gameId,
              jugada: m.moveNumber,
              san: m.san,
              tags: m.tags,
              venenoPractico: m.practicalVenom
            }))
          }
        : null,
      evolucionMotor: profile.evolution ?? null,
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
  playerB: FollowedPlayer,
  timeControl: GameTimeControlFilter = 'all'
): string {
  const summarize = (player: FollowedPlayer) => {
    const fide = db.getPlayerFideProfile(player.id)
    const birthYear = fide?.birthYear ?? player.birthYear ?? null
    const games = filterGamesByTimeControl(db.gamesForPlayer(player.id), timeControl)
    const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
    const playerTournaments = db.tournamentsForPlayer(player.id)
    const tournamentDates = new Map(playerTournaments.map((t) => [t.id, t.dateText]))
    const profile = buildPlayerCoachingProfile(player, games, analyses, { tournamentDates, birthYear })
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
        fideRating: entry?.fideRating ?? null,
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
      averagePerformance: tournamentProfile.averagePerformance,
      games: toTemporalGames(profile.games),
      tournaments: tournamentHistory,
      birthYear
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
      incertidumbreEloSigma: combinedElo.sigma ?? null,
      tendenciaEloPorAno: combinedElo.trendEloPerYear ?? null,
      direccionTendencia: combinedElo.trendDirection ?? null,
      trayectoriaFuerzaReciente: formatTemporalTimeline(combinedElo.timeline),
      performanceMediaTorneos: tournamentProfile.averagePerformance
        ? Math.round(tournamentProfile.averagePerformance)
        : null,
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
      ventanaCalculo: profile.timeWindow ?? 'weighted',
      ponderadoPorRecencia: (profile.timeWindow ?? 'weighted') === 'weighted',
      partidasAnalizadas: profile.analyzedGames,
      partidasTotales: profile.totalGames,
      eloEstimadoLocal: profile.estimatedElo,
      precisionGlobal: profile.overall.avgAccuracy,
      acplMedio: profile.overall.avgAcpl,
      procesoCompetitivo: {
        trim85Acpl: profile.process.trimmedAcpl85,
        blunderTaxCp: profile.process.blunderTaxCp,
        precisionRobusta85: profile.process.robustAccuracy85,
        techoP85SfElo: profile.process.ceilingSfElo,
        brechaCrecimientoElo: profile.process.growthGapElo,
        partidasConVentaja: profile.process.advantagedGames,
        tasaConversionPct: profile.process.conversionRate,
        partidasEscapadas: profile.process.letSlipGames,
        anatomiaBlunders: profile.process.blunderAnatomy
      },
      lenteHumanoMaia3: profile.humanLens
        ? {
            partidasAuditadas: profile.humanLens.auditedGames,
            jugadasEvaluadas: profile.humanLens.evaluatedMoves,
            maiaBlitzElo: profile.humanLens.maiaBlitzElo,
            maiaTechoBlitzElo: profile.humanLens.maiaCeilingBlitzElo,
            otbEquivalenteElo: profile.humanLens.otbEquivalentElo,
            otbTechoElo: profile.humanLens.otbCeilingElo,
            saturatedTop: profile.humanLens.saturatedTop,
            jugadasMaduras: profile.humanLens.matureMoves,
            jugadasCreativas: profile.humanLens.creativeMoves,
            jugadasVeneno: profile.humanLens.venomMoves,
            destacadas: profile.humanLens.featuredMoves.slice(0, 5).map((m) => ({
              gameId: m.gameId,
              jugada: m.moveNumber,
              san: m.san,
              tags: m.tags,
              venenoPractico: m.practicalVenom
            }))
          }
        : null,
      evolucionMotor: profile.evolution ?? null,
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
    modalidad: timeControl,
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
  const ourSnap = buildPlayerStrengthSnapshot(db, player)
  const oppSnap = buildPlayerStrengthSnapshot(db, opponent)
  const h2h = findHeadToHeadMatchups(db, player, opponent)

  return JSON.stringify({
    nuestroColor: ourColor === 'w' ? 'Blancas' : 'Negras',
    colorRival: ourColor === 'w' ? 'Negras' : 'Blancas',
    nuestroJugador: {
      nombre: player.name,
      federacion: ourSnap.fide?.federation ?? player.federation,
      edad: ageFromBirthYear(ourSnap.birthYear),
      eloFide: ourSnap.fide
        ? { clasico: ourSnap.fide.standard, rapido: ourSnap.fide.rapid, blitz: ourSnap.fide.blitz }
        : null,
      eloEstimadoCombinado: ourSnap.combinedElo.elo,
      incertidumbreEloSigma: ourSnap.combinedElo.sigma ?? null,
      tendenciaEloPorAno: ourSnap.combinedElo.trendEloPerYear ?? null,
      direccionTendencia: ourSnap.combinedElo.trendDirection ?? null,
      eloEstimadoStockfish: ourSnap.profile.estimatedElo,
      ventanaCalculo: ourSnap.profile.timeWindow ?? 'weighted',
      partidasAnalizadas: ourSnap.profile.analyzedGames,
      precisionGlobal: ourSnap.profile.overall.avgAccuracy,
      acplMedio: ourSnap.profile.overall.avgAcpl,
      evolucionMotor: ourSnap.profile.evolution ?? null,
      estilo: ourSnap.profile.style,
      fases: ourSnap.profile.phases,
      rendimientoConEsteColor: ourColor === 'w' ? ourSnap.profile.asWhite : ourSnap.profile.asBlack,
      nuestroRepertorioConEsteColor: report.ourRepertoire
    },
    rival: {
      nombre: opponent.name,
      federacion: oppSnap.fide?.federation ?? opponent.federation,
      edad: ageFromBirthYear(oppSnap.birthYear),
      eloFide: oppSnap.fide
        ? { clasico: oppSnap.fide.standard, rapido: oppSnap.fide.rapid, blitz: oppSnap.fide.blitz }
        : null,
      eloEstimadoCombinado: oppSnap.combinedElo.elo,
      incertidumbreEloSigma: oppSnap.combinedElo.sigma ?? null,
      tendenciaEloPorAno: oppSnap.combinedElo.trendEloPerYear ?? null,
      direccionTendencia: oppSnap.combinedElo.trendDirection ?? null,
      eloEstimadoStockfish: oppSnap.profile.estimatedElo,
      ventanaCalculo: oppSnap.profile.timeWindow ?? 'weighted',
      partidasAnalizadas: oppSnap.profile.analyzedGames,
      precisionGlobal: oppSnap.profile.overall.avgAccuracy,
      acplMedio: oppSnap.profile.overall.avgAcpl,
      evolucionMotor: oppSnap.profile.evolution ?? null,
      estilo: oppSnap.profile.style,
      fases: oppSnap.profile.phases,
      rendimientoConSuColor: ourColor === 'w' ? oppSnap.profile.asBlack : oppSnap.profile.asWhite,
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

export function detectPlayerSideInGame(game: Game, player: FollowedPlayer): 'w' | 'b' | null {
  const targetTokens = normalizeName(player.name)
    .split(/\s+/)
    .filter((t) => t.length >= 2)
  if (!targetTokens.length) return null
  const scoreMatch = (sideName: string) => {
    const norm = normalizeName(sideName)
    if (!norm) return 0
    const hits = targetTokens.filter((t) => norm.includes(t)).length
    return hits / targetTokens.length
  }
  const wScore = scoreMatch(game.white)
  const bScore = scoreMatch(game.black)
  if (wScore >= 0.5 && wScore >= bScore) return 'w'
  if (bScore >= 0.5 && bScore > wScore) return 'b'
  return null
}

export function buildGameCommentaryContext(
  db: RookmarkDatabase,
  game: Game,
  replay: GameReplay,
  analysis: FullGameAnalysis | null,
  focusPlayer: FollowedPlayer | null
): string {
  const sans = replay.moves.map((m) => m.san)
  const bookPlies = getBookPlyCount(sans)
  const opening = analysis?.opening ?? detectOpening(sans, replay.headers)

  const compactMoves: string[] = []
  replay.moves.forEach((m, idx) => {
    if (m.color === 'w') compactMoves.push(`${Math.floor(idx / 2) + 1}.${m.san}`)
    else compactMoves.push(m.san)
  })

  const enriched = analysis ? enrichGameAnalysis(replay, analysis) : null
  const criticalMoments = enriched
    ? enriched.moves
        .map((m) => ({
          move: m,
          cat: getDisplayMoveCategory(m, bookPlies)
        }))
        .filter(({ cat }) => cat === 'blunder' || cat === 'mistake' || cat === 'brilliant' || cat === 'great')
        .sort((a, b) => (b.move.centipawnLoss ?? 0) - (a.move.centipawnLoss ?? 0))
        .slice(0, 10)
        .sort((a, b) => a.move.ply - b.move.ply)
        .map(({ move, cat }) => ({
          ply: move.ply,
          jugada: `${move.moveNumber}${move.color === 'w' ? '.' : '...'} ${move.san}`,
          bando: move.color === 'w' ? 'Blancas' : 'Negras',
          categoria: cat,
          fase: move.phase ?? null,
          evalAntes: formatEvaluation(move.scoreBeforeWhite),
          evalDespues: formatEvaluation(move.scoreAfterWhite ?? move.scoreBeforeWhite),
          perdidaCP: move.centipawnLoss,
          mejorJugada: move.bestMoveSan,
          fenAntes: move.fenBefore
        }))
    : []

  let studentProfile: Record<string, unknown> | null = null
  if (focusPlayer) {
    const snap = buildPlayerStrengthSnapshot(db, focusPlayer)
    const side = detectPlayerSideInGame(game, focusPlayer)
    studentProfile = {
      nombre: focusPlayer.name,
      edad: ageFromBirthYear(snap.birthYear),
      federacion: snap.fide?.federation ?? focusPlayer.federation,
      eloFideClasico: snap.fide?.standard ?? null,
      eloFideRapido: snap.fide?.rapid ?? null,
      eloFideBlitz: snap.fide?.blitz ?? null,
      eloEstimadoCombinado: snap.combinedElo.elo,
      incertidumbreEloSigma: snap.combinedElo.sigma ?? null,
      tendenciaEloPorAno: snap.combinedElo.trendEloPerYear ?? null,
      direccionTendencia: snap.combinedElo.trendDirection ?? null,
      eloEstimadoStockfish: snap.profile.estimatedElo,
      ventanaCalculo: snap.profile.timeWindow ?? 'weighted',
      arquetipo: snap.profile.archetype?.nameEs ?? null,
      rolEnEstaPartida:
        side === 'w'
          ? 'Juega con Blancas'
          : side === 'b'
            ? 'Juega con Negras'
            : 'Estudia esta partida de terceros como material didáctico',
      precisionHabitual: snap.profile.overall.avgAccuracy,
      acplHabitual: snap.profile.overall.avgAcpl,
      evolucionMotor: snap.profile.evolution ?? null
    }
  }

  return JSON.stringify({
    partida: {
      evento: game.event ?? 'Partida PGN',
      fecha: game.date ?? null,
      ronda: game.round ?? null,
      blancas: game.white,
      eloBlancas: replay.headers.WhiteElo ?? null,
      negras: game.black,
      eloNegras: replay.headers.BlackElo ?? null,
      resultado: game.result,
      apertura: opening ? `${opening.eco} ${opening.name}` : null,
      jugadasDeLibroHasta: bookPlies > 0 ? Math.ceil(bookPlies / 2) : 0,
      totalMediasJugadas: replay.moves.length,
      notacionSAN: compactMoves.join(' ')
    },
    stockfish: enriched
      ? {
          precisionBlancas: Math.round(enriched.whiteAccuracy * 10) / 10,
          precisionNegras: Math.round(enriched.blackAccuracy * 10) / 10,
          acplBlancas: Math.round(enriched.whiteAcpl),
          acplNegras: Math.round(enriched.blackAcpl),
          blundersBlancas: enriched.whiteBlunders,
          erroresBlancas: enriched.whiteMistakes,
          imprecisionesBlancas: enriched.whiteInaccuracies,
          blundersNegras: enriched.blackBlunders,
          erroresNegras: enriched.blackMistakes,
          imprecisionesNegras: enriched.blackInaccuracies,
          momentoClave: enriched.keyMoment
            ? {
                jugada: `${enriched.keyMoment.moveNumber}${enriched.keyMoment.color === 'w' ? '.' : '...'} ${enriched.keyMoment.san}`,
                mejorJugada: enriched.keyMoment.bestMoveSan,
                perdidaCP: enriched.keyMoment.centipawnLoss
              }
            : null,
          momentosCriticos: criticalMoments
        }
      : { disponible: false, nota: 'Sin análisis completo de Stockfish aún; analiza en base al PGN.' },
    alumnoPersonalizado: studentProfile
  })
}

export function buildGameCommentarySystemPrompt(isEs: boolean, focusPlayerName: string | null): string {
  if (isEs) {
    const focusRule = focusPlayerName
      ? `ALUMNO PERSONALIZADO: Estás enseñando directamente a ${focusPlayerName}. Adapta tu lenguaje a su edad y nivel Elo del JSON (si es juvenil, sé cercano, motivador y muy visual; si es avanzado, profundiza en técnica y cálculo). Habla directamente pensando en lo que ${focusPlayerName} puede aprender y aplicar en su próximo torneo.`
      : `PÚBLICO: Estás comentando esta partida de forma didáctica para un alumno de ajedrez que quiere entender el porqué de las jugadas (no solo ver números de módulo).`

    return `Eres un Gran Maestro y comentarista didáctico de ajedrez (al estilo de las mejores clases magistrales). Explicas la partida de forma clara, amena, estructurada y profundamente instructiva para un alumno.

${focusRule}

REGLAS PEDAGÓGICAS:
- Traduce la evaluación de Stockfish a **ideas humanas**: planes, casillas débiles, coordinación de piezas, seguridad del rey, táctica concreta y técnica de finales.
- Cita siempre las jugadas exactas con su número (ej. 14. Cxd5, 22... Db6) y compara lo jugado con la mejor jugada del motor cuando sea un momento crítico.
- Sé constructivo y claro: celebra los aciertos reales y explica *por qué* ocurrió cada error y *qué pregunta mental* habría ayudado a evitarlo.
- No inventes jugadas que no estén en el PGN ni cambies el resultado real.

ESTRUCTURA HTML LIMPIA (SIN <html>, <head>, <body>, <script> ni <style>):
1. <div class="ai-card ai-card--lead">: **Historia de la partida y veredicto GM** — resumen ameno en 2 párrafos de cómo se decidió la partida, el duelo estratégico y una calificación didáctica de ambos bandos.
2. <div class="ai-card">: **Apertura y transición al medio juego** — explica qué pasó en la apertura (con su ECO y hasta dónde llegó el libro), quién salió más cómodo y qué plan correspondía.
3. <div class="ai-card">: **Momentos críticos explicados paso a paso** — comenta los 3 a 5 momentos más instructivos (errores decisivos, oportunidades perdidas o jugadas brillantes) usando <table class="ai-table"> con columnas: Jugada | Qué pasó | Mejor idea | Lección clave.
4. <div class="ai-grid"> con dos <div class="ai-card">: **Lo que se hizo muy bien** vs **Qué corregir para la próxima partida** (listas concretas).
5. <div class="ai-card">: **3 Reglas de oro y tarea práctica** — 3 principios concretos para recordar en el tablero y 1 ejercicio práctico breve inspirado en esta partida.

CLASES CSS DISPONIBLES:
- <div class="ai-grid">, <div class="ai-card">, <div class="ai-card ai-card--lead">
- <span class="ai-badge ai-badge--accent"> | <span class="ai-badge ai-badge--ok"> | <span class="ai-badge ai-badge--warn">
- <table class="ai-table">

AL FINAL incluye SIEMPRE exactamente:
<suggestions>["Pregunta didáctica 1 sobre esta partida", "Pregunta didáctica 2", "Pregunta didáctica 3", "Pregunta didáctica 4"]</suggestions>`
  }

  const focusRuleEn = focusPlayerName
    ? `PERSONALIZED STUDENT: You are coaching ${focusPlayerName} directly. Tailor your tone and depth to their age and Elo in the JSON, focusing on actionable lessons they can use in their next tournament.`
    : `AUDIENCE: You are commenting on this game didactically for a chess student who wants to understand the human ideas behind the moves, not just engine numbers.`

  return `You are a Grandmaster and master chess teacher giving a didactic, engaging, crystal-clear game commentary to a student.

${focusRuleEn}

PEDAGOGICAL RULES:
- Translate Stockfish evaluations into **human chess ideas**: plans, weak squares, piece coordination, king safety, tactics, and endgame technique.
- Always cite exact move numbers (e.g. 14. Nxd5, 22... Qb6) and explain *why* a mistake happened and what mental habit prevents it.
- Never invent moves outside the PGN or alter the real result.

CLEAN SEMANTIC HTML (NO <html>, <head>, <body>, <script>, or <style>):
1. <div class="ai-card ai-card--lead">: **Story of the Game & GM Verdict**
2. <div class="ai-card">: **Opening & Middlegame Transition**
3. <div class="ai-card">: **Critical Moments Step-by-Step** using <table class="ai-table"> (Move | What Happened | Better Idea | Key Lesson)
4. <div class="ai-grid"> with two <div class="ai-card">: **What Worked Well** vs **What to Fix Next Time**
5. <div class="ai-card">: **3 Golden Rules & Practical Drill**

At the VERY END, ALWAYS include:
<suggestions>["Didactic follow-up 1", "Didactic follow-up 2", "Didactic follow-up 3", "Didactic follow-up 4"]</suggestions>`
}

export function buildCurrentMoveCommentaryPrompt(params: {
  isEs: boolean
  ply: number
  moveLabel: string | null
  fen: string
  categoryLabelText: string | null
  bestMoveSan: string | null
  cpLoss: number | null
  engineLines: EngineLine[]
}): string {
  const linesText = params.engineLines
    .slice(0, 3)
    .map((line, idx) => {
      const san = uciVariationToSan(params.fen, line.pv).slice(0, 8).join(' ')
      const evalStr = formatEvaluation(lineToWhite(line, params.fen))
      return `#${idx + 1} (${evalStr}, D${line.depth}): ${san || '—'}`
    })
    .join('\n')

  if (params.isEs) {
    return `Explícame de forma muy didáctica la posición actual del tablero (media jugada ${params.ply}${params.moveLabel ? `, última jugada: ${params.moveLabel}` : ', posición inicial'}).
FEN actual: ${params.fen}
${params.categoryLabelText ? `Clasificación de la jugada: ${params.categoryLabelText}` : ''}
${params.bestMoveSan ? `Mejor jugada del motor en la jugada anterior: ${params.bestMoveSan}` : ''}
${params.cpLoss !== null ? `Pérdida estimada: ${(params.cpLoss / 100).toFixed(2)} peones` : ''}
${linesText ? `Mejores líneas de Stockfish ahora:\n${linesText}` : ''}

Explícame: 1) Qué está pasando en esta posición (amenazas y plan de ambos bandos), 2) Por qué la jugada realizada fue buena o imprecisa, y 3) Cómo debería pensar el alumno aquí. Responde en HTML limpio (<div class="ai-card">) y cierra con <suggestions>.`
  }

  return `Explain the current board position didactically (ply ${params.ply}${params.moveLabel ? `, last move: ${params.moveLabel}` : ', starting position'}).
Current FEN: ${params.fen}
${params.categoryLabelText ? `Move classification: ${params.categoryLabelText}` : ''}
${params.bestMoveSan ? `Engine best move on the previous turn: ${params.bestMoveSan}` : ''}
${params.cpLoss !== null ? `Centipawn loss: ${(params.cpLoss / 100).toFixed(2)} pawns` : ''}
${linesText ? `Top Stockfish lines right now:\n${linesText}` : ''}

Explain: 1) What is happening in this position (threats & plans), 2) Why the played move worked or faltered, and 3) How the student should think here. Reply in clean HTML (<div class="ai-card">) and end with <suggestions>.`
}

export function buildTournamentPredictionAiContext(
  db: RookmarkDatabase,
  tournament: Tournament,
  prediction: TournamentPredictionResult
): string {
  const followedList = db.listFollowing()
  const followedMap = new Map(followedList.map((f) => [f.id, f]))

  const topContenders = prediction.players.slice(0, 20).map((p, idx) => ({
    puestoProyectado: idx + 1,
    nombre: p.name,
    fed: p.federation,
    titulo: p.title,
    seguida: p.isFollowed,
    favoritaPrincipal: p.isPrimaryFavorite,
    puestoActualOSemilla: p.actualRank ?? p.seedRank,
    puntosActuales: p.currentPoints,
    eloFide: p.fideElo,
    eloSemilla: p.seedElo,
    eloStockfish: p.stockfishElo,
    performanceReciente: p.avgPerformance,
    eloRealModelo: p.effectiveElo,
    puntosEsperados: p.expectedPoints,
    probCampeonPct: p.winProb,
    probPodioPct: p.podiumProb,
    probTop5Pct: p.top5Prob,
    rangoSimulado: `${p.bestRank}–${p.worstRank}`,
    fuentesDatos: p.signals
  }))

  const followedDossiers = prediction.followedSummary
    .map((row) => {
      const f = followedMap.get(row.playerId)
      if (!f) return null
      const snap = buildPlayerStrengthSnapshot(db, f, tournament.id)
      return {
        nombre: f.name,
        favoritaPrincipal: row.isPrimaryFavorite,
        edad: ageFromBirthYear(snap.birthYear),
        fed: snap.fide?.federation ?? f.federation,
        eloFideClasico: snap.fide?.standard ?? null,
        eloFideRapido: snap.fide?.rapid ?? null,
        eloFideBlitz: snap.fide?.blitz ?? null,
        eloRealModelo: row.effectiveElo,
        eloEstimadoCombinado: snap.combinedElo.elo,
        incertidumbreEloSigma: snap.combinedElo.sigma ?? null,
        tendenciaEloPorAno: snap.combinedElo.trendEloPerYear ?? null,
        direccionTendencia: snap.combinedElo.trendDirection ?? null,
        puntosActuales: row.currentPoints,
        puntosEsperados: row.expectedPoints,
        puestoEsperado: row.expectedRank,
        probCampeonPct: row.winProb,
        probPodioPct: row.podiumProb,
        probTop5Pct: row.top5Prob,
        partidasAnalizadas: snap.profile.analyzedGames,
        ventanaCalculo: snap.profile.timeWindow ?? 'weighted',
        eloStockfish: snap.profile.estimatedElo,
        precisionGlobal: snap.profile.overall.avgAccuracy,
        acplMedio: snap.profile.overall.avgAcpl,
        procesoCompetitivo: {
          trim85Acpl: snap.profile.process.trimmedAcpl85,
          techoP85SfElo: snap.profile.process.ceilingSfElo,
          tasaConversionPct: snap.profile.process.conversionRate,
          blunderTaxCp: snap.profile.process.blunderTaxCp,
          anatomiaBlunders: snap.profile.process.blunderAnatomy
        },
        lenteHumanoMaia3: snap.profile.humanLens
          ? {
              otbEquivalenteElo: snap.profile.humanLens.otbEquivalentElo,
              otbTechoElo: snap.profile.humanLens.otbCeilingElo,
              saturatedTop: snap.profile.humanLens.saturatedTop,
              jugadasMaduras: snap.profile.humanLens.matureMoves,
              jugadasCreativas: snap.profile.humanLens.creativeMoves,
              jugadasVeneno: snap.profile.humanLens.venomMoves
            }
          : null,
        evolucionMotor: snap.profile.evolution ?? null,
        arquetipo: snap.profile.archetype?.nameEs ?? null,
        estilo: snap.profile.style,
        fases: snap.profile.phases,
        torneosJugados: snap.tProfile.totalTournaments,
        podiosHistoricos: snap.tProfile.podiumFinishes,
        performanceMedia: snap.tProfile.averagePerformance ? Math.round(snap.tProfile.averagePerformance) : null,
        scorePctHistorico: snap.tProfile.overallScorePercent
      }
    })
    .filter(Boolean)

  // Direct H2H among followed players inside this tournament
  const h2hPairs: Array<{
    jugadorA: string
    jugadorB: string
    total: number
    victoriasA: number
    tablas: number
    victoriasB: number
  }> = []
  const followedInT = prediction.followedSummary
    .map((r) => followedMap.get(r.playerId))
    .filter((f): f is FollowedPlayer => Boolean(f))
  for (let i = 0; i < followedInT.length; i += 1) {
    for (let j = i + 1; j < followedInT.length; j += 1) {
      const h2h = findHeadToHeadMatchups(db, followedInT[i], followedInT[j])
      if (h2h.total > 0) {
        h2hPairs.push({
          jugadorA: followedInT[i].name,
          jugadorB: followedInT[j].name,
          total: h2h.total,
          victoriasA: h2h.winsA,
          tablas: h2h.draws,
          victoriasB: h2h.winsB
        })
      }
    }
  }

  return JSON.stringify({
    torneo: {
      nombre: tournament.name,
      fecha: tournament.dateText,
      federacion: tournament.federation,
      ritmoDetectado: prediction.timeControl,
      estadoModelo:
        prediction.mode === 'pre-tournament'
          ? 'Pre-torneo (lista inicial)'
          : prediction.mode === 'live'
            ? `En curso (Ronda ${prediction.completedRounds} de ${prediction.totalRounds}, faltan ${prediction.remainingRounds})`
            : 'Finalizado (comparativa modelo vs realidad)',
      jugadoresTotales: prediction.players.length,
      rondasTotales: prediction.totalRounds,
      simulacionesMonteCarlo: prediction.iterations
    },
    top20Proyectado: topContenders,
    dossieresJugadorasSeguidas: followedDossiers,
    enfrentamientosDirectosEntreSeguidas: h2hPairs
  })
}

export function buildTournamentPredictionSystemPrompt(isEs: boolean): string {
  if (isEs) {
    return `Eres un Gran Maestro, analista estadístico de torneos FIDE y entrenador de élite. Acabas de recibir una simulación suiza Monte Carlo completa del torneo junto con los perfiles FIDE, métricas de Stockfish (precisión, ACPL, arquetipo, fases), historial de torneos y duelos directos (H2H) de las jugadoras seguidas en Rookmark.

ENFOQUE REALISTA Y COMPLEJO:
- No te limites a repetir la lista por Elo: detecta quién está **infravalorado** por su Elo FIDE (por ejemplo, si su estimado Kalman, techo \`P85\` / \`Trim85\`, Stockfish o performance reciente es superior), quién sufre en torneos largos por \`blunderTaxCp\` / conversión baja, quién tiene mejor técnica de finales y cómo influyen los enfrentamientos directos (H2H) entre seguidas.
- Si el torneo está **en curso**, el simulador reconstruye los pareos reales, colores y base de Buchholz de las rondas ya jugadas (\`tournament_pairings\`); razona a partir de los puntos actuales y rondas restantes. Si está **finalizado**, evalúa qué sorpresas ocurrieron frente a lo que predecía el modelo.
- Sé honesto, preciso y realista con las probabilidades: distingue claramente entre favoritas al título, aspirantes reales al podio y candidatas a Top 5/Top 10.

ESTRUCTURA HTML LIMPIA (SIN <html>, <head>, <body>, <script> ni <style>):
1. <div class="ai-card ai-card--lead">: **Veredicto GM y Podio Proyectado** — 2 párrafos sustanciosos con el pronóstico principal del torneo, quién parte como favorita real al título y por qué el Elo oficial no cuenta toda la historia.
2. <div class="ai-card">: **Radiografía de tus jugadoras seguidas en este torneo** — analiza a cada jugadora seguida presente (destacando a la favorita principal si participa): techo real, probabilidades de podio, fortaleza diferencial y riesgo #1 a cuidar.
3. <div class="ai-grid"> con dos <div class="ai-card">: **Tapadas y amenazas silenciosas** (rivales peligrosas o con alta varianza) vs **Choques decisivos y factor H2H** (cruces clave entre seguidas y favoritas).
4. <div class="ai-card">: **Matriz de escenarios proyectados** usando <table class="ai-table"> con columnas: Jugadora | Escenario óptimo | Esperado (Pts / Puesto) | Riesgo principal | Clave para rendir al máximo.

CLASES CSS DISPONIBLES:
- <div class="ai-grid">, <div class="ai-card">, <div class="ai-card ai-card--lead">
- <span class="ai-badge ai-badge--accent"> | <span class="ai-badge ai-badge--ok"> | <span class="ai-badge ai-badge--warn">
- <table class="ai-table">

AL FINAL incluye SIEMPRE exactamente:
<suggestions>["Pregunta táctica o de escenario 1", "Pregunta 2", "Pregunta 3", "Pregunta 4"]</suggestions>`
  }

  return `You are a Grandmaster, FIDE tournament statistical analyst, and elite coach. You are given a full Swiss Monte Carlo simulation combined with FIDE profiles, Stockfish accuracy/ACPL/archetype data, tournament history, and head-to-head records for followed players in Rookmark.

REALISTIC ANALYTICAL APPROACH:
- Go beyond raw seed Elo: identify underrated players (where Stockfish Elo or recent performance far exceeds FIDE rating), flag blunder volatility in long Swiss events, and factor in direct H2H matchups and remaining rounds.
- Be honest and realistic about probabilities, clearly separating title favorites, podium contenders, and dark horses.

CLEAN SEMANTIC HTML (NO <html>, <head>, <body>, <script>, or <style>):
1. <div class="ai-card ai-card--lead">: **GM Verdict & Projected Podium**
2. <div class="ai-card">: **Outlook for Your Followed Players**
3. <div class="ai-grid"> with two <div class="ai-card">: **Dark Horses & Underrated Threats** vs **Decisive Matchups & H2H Factor**
4. <div class="ai-card">: **Projected Scenarios Matrix** using <table class="ai-table"> (Player | Best Case | Expected Pts / Rank | Main Risk | Key to Overperform).

At the VERY END, ALWAYS include:
<suggestions>["Scenario follow-up 1", "Follow-up 2", "Follow-up 3", "Follow-up 4"]</suggestions>`
}

export function exportTournamentPredictionHtmlReport(params: {
  tournament: Tournament
  prediction: TournamentPredictionResult
  aiTurns: Array<{ role: 'user' | 'assistant'; html?: string; model?: string }>
  isEs: boolean
}): void {
  const { tournament, prediction, aiTurns, isEs } = params
  const esc = (s: string | number | null | undefined) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')

  const modeText =
    prediction.mode === 'pre-tournament'
      ? isEs
        ? `Pre-torneo · ${prediction.totalRounds} rondas`
        : `Pre-tournament · ${prediction.totalRounds} rounds`
      : prediction.mode === 'live'
        ? isEs
          ? `En curso · Ronda ${prediction.completedRounds}/${prediction.totalRounds} (${prediction.remainingRounds} restantes)`
          : `Live · Round ${prediction.completedRounds}/${prediction.totalRounds} (${prediction.remainingRounds} left)`
        : isEs
          ? `Modelo vs Realidad · ${prediction.totalRounds} rondas`
          : `Model vs Actual · ${prediction.totalRounds} rounds`

  const top3 = prediction.players.slice(0, 3)
  const medals = ['🥇 1.º Proyectado', '🥈 2.º Proyectado', '🥉 3.º Proyectado']
  const medalsEn = ['🥇 Projected 1st', '🥈 Projected 2nd', '🥉 Projected 3rd']

  const podiumHtml = top3.length
    ? `<section class="section">
        <div class="section-title">${isEs ? 'Podio Proyectado (Top 3)' : 'Projected Podium (Top 3)'}</div>
        <div class="podium-grid">
          ${top3
            .map((p, idx) => {
              const label = isEs ? medals[idx] : medalsEn[idx]
              return `<div class="podium-card podium-card--${idx + 1}">
                <span class="podium-medal">${label}</span>
                <h3>${p.isPrimaryFavorite ? '★ ' : ''}${esc(p.name)}</h3>
                <div class="podium-meta">${esc(p.federation ?? '—')}${p.title ? ` · ${esc(p.title)}` : ''} · Elo real ${p.effectiveElo}</div>
                <div class="podium-kpis">
                  <div><small>${isEs ? 'Pts esp.' : 'Exp. pts'}</small><strong>${p.expectedPoints.toFixed(2)}</strong></div>
                  <div><small>${isEs ? 'Campeón' : '1st'}</small><strong>${p.winProb.toFixed(1)}%</strong></div>
                  <div><small>${isEs ? 'Podio' : 'Top 3'}</small><strong>${p.podiumProb.toFixed(1)}%</strong></div>
                </div>
              </div>`
            })
            .join('\n')}
        </div>
      </section>`
    : ''

  const followedHtml = prediction.followedSummary.length
    ? `<section class="section">
        <div class="section-title">${isEs ? `Pronóstico para tus jugadoras seguidas (${prediction.followedSummary.length})` : `Outlook for Followed Players (${prediction.followedSummary.length})`}</div>
        <div class="followed-grid">
          ${prediction.followedSummary
            .map((row) => {
              const rank = prediction.players.findIndex((x) => x.playerId === row.playerId) + 1
              const delta = row.fideElo ? row.effectiveElo - row.fideElo : null
              const deltaHtml =
                delta !== null && Math.abs(delta) >= 15
                  ? ` <span class="${delta > 0 ? 'delta-pos' : 'delta-neg'}">(${delta > 0 ? '+' : ''}${delta})</span>`
                  : ''
              return `<div class="followed-card${row.isPrimaryFavorite ? ' is-primary' : ''}">
                <div class="followed-head">
                  <span class="rank-pill">#${rank}</span>
                  <strong>${row.isPrimaryFavorite ? '★ ' : ''}${esc(row.name)}</strong>
                  <span class="pts-pill">${row.expectedPoints.toFixed(2)} pts</span>
                </div>
                <div class="followed-kpis">
                  <div><small>${isEs ? 'Campeón' : '1st'}</small><strong>${row.winProb.toFixed(1)}%</strong></div>
                  <div><small>${isEs ? 'Podio' : 'Top 3'}</small><strong>${row.podiumProb.toFixed(1)}%</strong></div>
                  <div><small>Top 5</small><strong>${row.top5Prob.toFixed(1)}%</strong></div>
                  <div><small>${isEs ? 'Elo real' : 'True Elo'}</small><strong>${row.effectiveElo}${deltaHtml}</strong></div>
                </div>
                <div class="signal-row">
                  ${row.signals.map((s) => `<span class="sig">${esc(s)}</span>`).join('')}
                  ${row.actualRank ? `<span class="sig">${isEs ? `Actual #${row.actualRank}` : `Cur #${row.actualRank}`}</span>` : ''}
                </div>
              </div>`
            })
            .join('\n')}
        </div>
      </section>`
    : ''

  const assistantTurns = aiTurns.filter((t) => t.role === 'assistant' && t.html)
  const aiSectionHtml = assistantTurns.length
    ? `<section class="section">
        <div class="section-title">${isEs ? 'Pronóstico Analítico GM IA' : 'GM AI Analytical Forecast'}</div>
        ${assistantTurns
          .map(
            (t) =>
              `${t.model ? `<div class="model-pill">${isEs ? 'Generado con' : 'Generated with'} <strong>${esc(t.model)}</strong></div>` : ''}${sanitizeReportHtml(t.html ?? '')}`
          )
          .join('\n<hr class="divider" />\n')}
      </section>`
    : `<section class="section">
        <div class="section-title">${isEs ? 'Pronóstico Analítico GM IA' : 'GM AI Analytical Forecast'}</div>
        <div class="ai-card"><p style="margin:0;color:var(--muted);">${isEs ? 'Aún no se ha generado el análisis narrativo GM IA para este torneo. Puedes generarlo en la pestaña "Pronóstico GM IA" y volver a exportar.' : 'No GM AI narrative forecast has been generated yet for this tournament.'}</p></div>
      </section>`

  const tableRowsHtml = prediction.players
    .map((row, idx) => {
      const cls = row.isPrimaryFavorite ? ' class="row-primary"' : row.isFollowed ? ' class="row-followed"' : ''
      const badge = row.isPrimaryFavorite ? '★ ' : row.isFollowed ? '♥ ' : ''
      const fideSub = row.fideElo && row.fideElo !== row.effectiveElo ? ` <small>(${row.fideElo})</small>` : ''
      return `<tr${cls}>
        <td><strong>${idx + 1}</strong></td>
        <td>${badge}<strong>${esc(row.name)}</strong>${row.federation ? ` <small>${esc(row.federation)}</small>` : ''}${row.actualRank ? ` <span class="sig">#${row.actualRank}</span>` : ''}</td>
        <td><strong>${row.effectiveElo}</strong>${fideSub}</td>
        <td><strong>${row.expectedPoints.toFixed(2)}</strong></td>
        <td><strong>${row.winProb.toFixed(1)}%</strong></td>
        <td>
          <div class="bar-wrap">
            <div class="bar"><span style="width:${Math.min(100, row.podiumProb)}%"></span></div>
            <strong>${row.podiumProb.toFixed(1)}%</strong>
          </div>
        </td>
        <td>${row.top5Prob.toFixed(1)}%</td>
        <td class="muted">#${row.bestRank}–#${row.worstRank}</td>
      </tr>`
    })
    .join('\n')

  const tableHtml = `<section class="section">
    <div class="section-title">${isEs ? `Tabla completa de probabilidades (${prediction.players.length} jugadores)` : `Full Probability Table (${prediction.players.length} players)`}</div>
    <div class="ai-card" style="padding:12px 14px;overflow-x:auto;">
      <table class="ai-table pred-report-table">
        <thead>
          <tr>
            <th>#</th>
            <th>${isEs ? 'Jugador' : 'Player'}</th>
            <th>${isEs ? 'Elo real' : 'True Elo'}</th>
            <th>${isEs ? 'Pts esp.' : 'Exp. pts'}</th>
            <th>${isEs ? '1.º %' : '1st %'}</th>
            <th>${isEs ? 'Podio (Top 3)' : 'Podium (Top 3)'}</th>
            <th>Top 5</th>
            <th>${isEs ? 'Rango' : 'Range'}</th>
          </tr>
        </thead>
        <tbody>
          ${tableRowsHtml}
        </tbody>
      </table>
    </div>
  </section>`

  const scenarioHtml = prediction.sampleScenario
    ? `<section class="section">
        <div class="section-title">${isEs ? 'Escenario Real Simulado (1 torneo completo con puntajes reales)' : 'Simulated Single-Tournament Scenario (real discrete scores)'}</div>
        <div class="ai-card" style="padding:12px 14px;overflow-x:auto;">
          ${
            prediction.sampleScenario.upsets.length
              ? `<p style="margin:0 0 10px;font-size:12px;color:var(--muted);"><strong>${isEs ? 'Batacazos destacados:' : 'Notable upsets:'}</strong> ${prediction.sampleScenario.upsets
                  .slice(0, 4)
                  .map(
                    (u) => `R${u.round}: ${esc(u.winnerName)} (${u.winnerElo}) → ${esc(u.loserName)} (${u.loserElo})`
                  )
                  .join(' · ')}</p>`
              : ''
          }
          <table class="ai-table">
            <thead>
              <tr>
                <th>#</th>
                <th>${isEs ? 'Jugador' : 'Player'}</th>
                <th>${isEs ? 'Pts' : 'Pts'}</th>
                <th>BH-1</th>
                <th>G/E/P</th>
                <th>${isEs ? 'Elo real' : 'True Elo'}</th>
              </tr>
            </thead>
            <tbody>
              ${prediction.sampleScenario.standings
                .slice(0, 20)
                .map((row) => {
                  const cls = row.isPrimaryFavorite
                    ? ' class="row-primary"'
                    : row.isFollowed
                      ? ' class="row-followed"'
                      : ''
                  const badge = row.isPrimaryFavorite ? '★ ' : row.isFollowed ? '♥ ' : ''
                  return `<tr${cls}>
                    <td><strong>#${row.rank}</strong></td>
                    <td>${badge}<strong>${esc(row.name)}</strong>${row.federation ? ` <small>${esc(row.federation)}</small>` : ''}</td>
                    <td><strong>${row.points.toFixed(1)}</strong></td>
                    <td>${row.buchholzCut1.toFixed(1)}</td>
                    <td class="muted">${row.wins}/${row.draws}/${row.losses}</td>
                    <td>${row.effectiveElo}</td>
                  </tr>`
                })
                .join('\n')}
            </tbody>
          </table>
        </div>
      </section>`
    : ''

  const safeTitle = esc(`Rookmark Predicción — ${tournament.name}`)
  const generatedDate = esc(prediction.generatedAt.slice(0, 16).replace('T', ' '))

  const doc = `<!doctype html>
<html lang="${isEs ? 'es' : 'en'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  :root { --bg:#f4efe3; --surface:#fffdf7; --surface-soft:#f7f2e7; --ink:#172a24; --muted:#6b7772; --line:#dcd5c5; --accent:#ed795d; --accent-strong:#d85e43; --forest:#112a24; --success:#2e7d5b; --danger:#c9433b; }
  * { box-sizing:border-box; }
  body { margin:0; padding:32px 20px; background:var(--bg); color:var(--ink); font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; line-height:1.55; }
  .wrap { max-width:1040px; margin:0 auto; display:flex; flex-direction:column; gap:24px; }
  .hero { padding:26px 28px; border-radius:18px; background:linear-gradient(135deg, var(--forest) 0%, #1a3d34 100%); color:#f7f1e2; box-shadow:0 12px 32px rgba(17,42,36,0.16); }
  .hero small { display:inline-block; font-size:11px; font-weight:800; letter-spacing:0.09em; text-transform:uppercase; color:#f2c79d; }
  .hero h1 { margin:6px 0 10px; font-size:28px; line-height:1.2; }
  .hero-meta { display:flex; flex-wrap:wrap; gap:10px; font-size:12.5px; color:rgba(247,241,226,0.85); }
  .hero-pill { padding:3px 10px; border-radius:999px; background:rgba(255,255,255,0.12); border:1px solid rgba(255,255,255,0.18); font-weight:600; }
  .section { display:flex; flex-direction:column; gap:12px; }
  .section-title { font-size:13px; font-weight:800; text-transform:uppercase; letter-spacing:0.07em; color:var(--muted); border-bottom:2px solid var(--line); padding-bottom:6px; }
  .podium-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:14px; }
  .podium-card { padding:18px; border-radius:14px; background:var(--surface); border:1px solid var(--line); display:flex; flex-direction:column; gap:8px; }
  .podium-card--1 { border-color:#d49b2a; background:linear-gradient(180deg, #fffaf0 0%, var(--surface) 100%); }
  .podium-medal { font-size:11px; font-weight:800; text-transform:uppercase; color:var(--accent-strong); }
  .podium-card h3 { margin:0; font-size:17px; }
  .podium-meta { font-size:12px; color:var(--muted); }
  .podium-kpis { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; padding-top:8px; border-top:1px solid var(--line); }
  .podium-kpis small, .followed-kpis small { display:block; font-size:10px; text-transform:uppercase; color:var(--muted); }
  .podium-kpis strong, .followed-kpis strong { font-size:15px; }
  .followed-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:12px; }
  .followed-card { padding:14px; border-radius:12px; background:var(--surface); border:1px solid var(--line); display:flex; flex-direction:column; gap:10px; }
  .followed-card.is-primary { border-color:var(--accent); background:#fff9f6; }
  .followed-head { display:flex; align-items:center; gap:8px; }
  .rank-pill { font-size:11px; font-weight:800; color:var(--accent-strong); }
  .pts-pill { margin-left:auto; font-size:11px; font-weight:700; padding:2px 8px; border-radius:999px; background:var(--surface-soft); border:1px solid var(--line); }
  .followed-kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:6px; }
  .delta-pos { color:var(--success); font-size:11px; }
  .delta-neg { color:var(--danger); font-size:11px; }
  .signal-row { display:flex; flex-wrap:wrap; gap:5px; }
  .sig { display:inline-block; padding:1px 7px; border-radius:999px; background:var(--surface-soft); border:1px solid var(--line); font-size:10px; font-weight:700; color:var(--muted); }
  .model-pill { display:inline-block; align-self:flex-start; padding:3px 10px; border-radius:999px; background:var(--surface-soft); border:1px solid var(--line); font-size:11.5px; color:var(--muted); margin-bottom:6px; }
  .ai-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(280px,1fr)); gap:14px; }
  .ai-card { padding:18px; border-radius:14px; background:var(--surface); border:1px solid var(--line); }
  .ai-card--lead { border-left:4px solid var(--accent); }
  .ai-card h3 { margin:0 0 8px; font-size:16px; }
  .ai-badge { display:inline-block; padding:2px 8px; border-radius:6px; font-size:11px; font-weight:700; background:var(--surface-soft); border:1px solid var(--line); }
  .ai-badge--accent { background:#fbe7df; color:var(--accent-strong); border-color:transparent; }
  .ai-badge--ok { background:#e3f3eb; color:var(--success); border-color:transparent; }
  .ai-badge--warn { background:#fef3d6; color:#9a6700; border-color:transparent; }
  .ai-table { width:100%; border-collapse:collapse; font-size:12.5px; }
  .ai-table th, .ai-table td { padding:8px 10px; border-bottom:1px solid var(--line); text-align:left; }
  .ai-table th { font-size:10.5px; text-transform:uppercase; color:var(--muted); letter-spacing:0.04em; }
  .row-followed td { background:rgba(237,121,93,0.05); }
  .row-primary td { background:rgba(237,121,93,0.11); }
  .bar-wrap { display:flex; align-items:center; gap:8px; min-width:130px; }
  .bar { flex:1; height:7px; border-radius:999px; background:var(--surface-soft); border:1px solid var(--line); overflow:hidden; }
  .bar span { display:block; height:100%; background:linear-gradient(90deg, var(--accent), var(--success)); }
  .muted { color:var(--muted); }
  .divider { border:none; border-top:1px solid var(--line); margin:12px 0; }
  footer { text-align:center; font-size:11.5px; color:var(--muted); padding-top:8px; }
  @media print { body { background:#fff; padding:0; } .hero { box-shadow:none; } }
</style>
</head>
<body>
  <div class="wrap">
    <header class="hero">
      <small>ROOKMARK · ${isEs ? 'INFORME COMPLETO DE PREDICCIÓN DE TORNEO' : 'COMPLETE TOURNAMENT PREDICTION REPORT'}</small>
      <h1>${esc(tournament.name)}</h1>
      <div class="hero-meta">
        <span class="hero-pill">${esc(modeText)}</span>
        <span class="hero-pill">${isEs ? 'Ritmo' : 'Pace'}: ${esc(prediction.timeControl.toUpperCase())}</span>
        <span class="hero-pill">${prediction.players.length} ${isEs ? 'jugadores' : 'players'}</span>
        <span class="hero-pill">${prediction.iterations} ${isEs ? 'simulaciones suizas' : 'Swiss sims'}</span>
        ${tournament.federation ? `<span class="hero-pill">${esc(tournament.federation)}</span>` : ''}
        <span class="hero-pill">${generatedDate}</span>
      </div>
    </header>
    ${podiumHtml}
    ${followedHtml}
    ${scenarioHtml}
    ${aiSectionHtml}
    ${tableHtml}
    <footer>Rookmark · ${isEs ? 'Generado localmente con datos FIDE, Stockfish y simulación Suiza Monte Carlo' : 'Generated locally with FIDE, Stockfish & Swiss Monte Carlo simulation'}</footer>
  </div>
</body>
</html>`

  const blob = new Blob([doc], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `rookmark-prediccion-${tournament.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)}.html`
  a.click()
  URL.revokeObjectURL(url)
}

export function exportStandaloneHtmlReport(title: string, bodyHtml: string): void {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const safeBody = sanitizeReportHtml(bodyHtml)
  const doc = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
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
      <h1>${safeTitle}</h1>
    </header>
    ${safeBody}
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
