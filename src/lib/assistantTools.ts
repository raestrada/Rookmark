import { Chess } from 'chess.js'
import type { RookmarkDatabase } from '../db/database'
import {
  analyzeFullGame,
  enrichGameAnalysis,
  evaluationWhite,
  formatEvaluation,
  lineToWhite,
  uciToSan,
  uciVariationToSan,
  type FullGameAnalysis
} from '../engine/analysis'
import { buildPlayerCoachingProfile, toTemporalGames, type ProfileTimeWindow } from '../engine/playerProfile'
import { searchGamesByPositionAsync } from '../engine/positionSearch'
import { StockfishEngine } from '../engine/stockfish'
import { buildTournamentProfile } from '../engine/tournamentProfile'
import { estimateCombinedElo } from './fide'
import { buildReplay } from './pgn'
import { normalizeName } from './utils'
import type { OpenRouterToolDefinition } from './openrouter'
import type { MoveAnalysis } from '../types'

export interface AssistantToolLogEntry {
  toolName?: string
  sql: string
  purpose?: string
  rowCount: number
  truncated: boolean
  error?: string
  summary?: string
}

export interface AssistantSqlPreview {
  sql: string
  columns: string[]
  rows: Record<string, unknown>[]
}

export interface AssistantToolContext {
  db: RookmarkDatabase
  isEs: boolean
  signal?: AbortSignal
  getEngine: () => StockfishEngine
  onProgress?: (toolName: string, detail: string) => void
}

export interface AssistantToolExecutionResult {
  payload: unknown
  log: AssistantToolLogEntry
  sqlPreview?: AssistantSqlPreview
}

const ASSISTANT_ENGINE_IDLE_MS = 120_000
let sharedAssistantEngine: StockfishEngine | null = null
let sharedEngineIdleTimer: ReturnType<typeof setTimeout> | null = null

export function getSharedAssistantStockfish(): StockfishEngine {
  if (!sharedAssistantEngine) {
    sharedAssistantEngine = new StockfishEngine()
  }
  if (sharedEngineIdleTimer !== null) {
    clearTimeout(sharedEngineIdleTimer)
  }
  sharedEngineIdleTimer = setTimeout(() => {
    sharedEngineIdleTimer = null
    if (sharedAssistantEngine) {
      sharedAssistantEngine.destroy()
      sharedAssistantEngine = null
    }
  }, ASSISTANT_ENGINE_IDLE_MS)
  return sharedAssistantEngine
}

export const RUN_SQL_TOOL: OpenRouterToolDefinition = {
  type: 'function',
  function: {
    name: 'run_sql',
    description:
      'Execute a single read-only SQLite SELECT (or WITH ... SELECT) query against Rookmark local SQLite database. Returns up to 100 rows as JSON.',
    parameters: {
      type: 'object',
      properties: {
        sql: {
          type: 'string',
          description: 'Read-only SQLite SELECT query. No semicolons, no INSERT/UPDATE/DELETE/PRAGMA.'
        },
        purpose: {
          type: 'string',
          description: 'Short description of what this query checks.'
        }
      },
      required: ['sql']
    }
  }
}

export const EVALUATE_POSITION_TOOL: OpenRouterToolDefinition = {
  type: 'function',
  function: {
    name: 'evaluate_position',
    description:
      'Run local Stockfish WASM in the browser (MultiPV 3) on a FEN position or a specific ply of a stored game_id. Returns best move in SAN, evaluation (+cp or #mate), WDL probabilities if available, and top 3 principal variations in SAN.',
    parameters: {
      type: 'object',
      properties: {
        fen: {
          type: 'string',
          description: 'Exact FEN string to evaluate with Stockfish WASM (optional if game_id is provided).'
        },
        game_id: {
          type: 'string',
          description: 'Stored game ID from SQLite `games` table (optional if fen is provided).'
        },
        ply: {
          type: 'integer',
          description:
            'Half-move ply index inside game_id (0 = startpos, 1 = after 1.White, 2 = after 1...Black). Defaults to final position.'
        },
        depth: {
          type: 'integer',
          description: 'Stockfish search depth between 8 and 16 (default 13).'
        },
        purpose: {
          type: 'string',
          description: 'Short note about what tactical/positional idea you are checking.'
        }
      }
    }
  }
}

export const ANALYZE_GAME_STOCKFISH_TOOL: OpenRouterToolDefinition = {
  type: 'function',
  function: {
    name: 'analyze_game_stockfish',
    description:
      'Analyze a full game from SQLite `games` using local Stockfish WASM (or return cached SQLite analysis if already analyzed at >= depth). Persists new analysis into `game_analyses` and returns accuracy, ACPL, phase breakdown, and critical moments with FENs.',
    parameters: {
      type: 'object',
      properties: {
        game_id: {
          type: 'string',
          description: 'ID of the game in the `games` table.'
        },
        depth: {
          type: 'integer',
          description: 'Search depth per ply between 8 and 14 (default 10 for fast interactive speed).'
        },
        force_reanalyze: {
          type: 'boolean',
          description: 'Set true only to re-run Stockfish even if an analysis is already saved.'
        },
        purpose: {
          type: 'string',
          description: 'Short description of why this game is being analyzed.'
        }
      },
      required: ['game_id']
    }
  }
}

export const INSPECT_GAME_TOOL: OpenRouterToolDefinition = {
  type: 'function',
  function: {
    name: 'inspect_game',
    description:
      'Read full metadata, untruncated numbered SAN movetext, opening info, and any saved Stockfish critical moments (blunders, mistakes, brilliant moves with ply & FEN) for a given game_id.',
    parameters: {
      type: 'object',
      properties: {
        game_id: {
          type: 'string',
          description: 'Game ID from `games`.'
        },
        purpose: {
          type: 'string',
          description: 'Short note about what you are inspecting.'
        }
      },
      required: ['game_id']
    }
  }
}

export const SEARCH_POSITION_TOOL: OpenRouterToolDefinition = {
  type: 'function',
  function: {
    name: 'search_position',
    description:
      'Search all stored PGNs in SQLite for an exact board position (by FEN or SAN opening move sequence like "1. e4 c5 2. Nf3"), returning W/D/L statistics per next move played and matching games.',
    parameters: {
      type: 'object',
      properties: {
        fen: {
          type: 'string',
          description: 'Target FEN (optional if `moves` is provided).'
        },
        moves: {
          type: 'string',
          description:
            'SAN move sequence from starting position, e.g. "1. e4 e5 2. Nf3 Nc6" (optional if `fen` is provided).'
        },
        player_name: {
          type: 'string',
          description: 'Optional case-insensitive player name substring to restrict matches.'
        },
        purpose: {
          type: 'string',
          description: 'Short description of this position search.'
        }
      }
    }
  }
}

export const GET_PLAYER_PROFILE_TOOL: OpenRouterToolDefinition = {
  type: 'function',
  function: {
    name: 'get_player_profile',
    description:
      'Compute Rookmark temporal Kalman Elo strength (elo, ±sigma, trendEloPerYear, trendDirection, recentTimeline) and recency-weighted Stockfish × Maia-3 coaching profile (accuracy, ACPL, process: Trim85/BlunderTax/P85 ceiling/conversion/blunderAnatomy, humanLens: Maia-3 Elo/OTB equivalent/saturatedTop/mature/creative/venom highlights, archetype, White/Black splits, opening/middlegame/endgame breakdown, repertoire, evolution deltas, and tournament history). Defaults to "weighted" (current recency-weighted form).',
    parameters: {
      type: 'object',
      properties: {
        player: {
          type: 'string',
          description: 'Followed player ID, FIDE ID, or full/partial name.'
        },
        window: {
          type: 'string',
          enum: ['weighted', '6m', '1y', 'all'],
          description:
            'Time window for Stockfish coaching metrics: "weighted" (default, recency-weighted current form), "6m" (last 6 months), "1y" (last year), or "all" (full unweighted history).'
        },
        purpose: {
          type: 'string',
          description: 'Short description of what player insights are needed.'
        }
      },
      required: ['player']
    }
  }
}

export const ASSISTANT_TOOLS: OpenRouterToolDefinition[] = [
  RUN_SQL_TOOL,
  EVALUATE_POSITION_TOOL,
  ANALYZE_GAME_STOCKFISH_TOOL,
  INSPECT_GAME_TOOL,
  SEARCH_POSITION_TOOL,
  GET_PLAYER_PROFILE_TOOL
]

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function summarizeCriticalMoves(moves: MoveAnalysis[], limit = 12) {
  return [...moves]
    .filter((m) => m.classification === 'blunder' || m.classification === 'mistake' || m.tags?.includes('brilliant'))
    .sort((a, b) => (b.winPercentDrop ?? 0) - (a.winPercentDrop ?? 0))
    .slice(0, limit)
    .map((m) => ({
      ply: m.ply,
      moveNumber: m.moveNumber,
      color: m.color,
      playedSan: m.san,
      bestMoveSan: m.bestMoveSan,
      classification: m.classification,
      tags: m.tags ?? [],
      phase: m.phase ?? null,
      cpLoss: m.centipawnLoss,
      evalBefore: formatEvaluation(m.scoreBeforeWhite),
      evalAfter: m.scoreAfterWhite !== null ? formatEvaluation(m.scoreAfterWhite) : null,
      fenBefore: m.fenBefore
    }))
}

function formatNumberedMoves(moves: Array<{ color: 'w' | 'b'; san: string }>, startFen?: string): string {
  const fullMoveStart = Number(startFen?.trim().split(/\s+/)[5] ?? '1') || 1
  let moveNumber = fullMoveStart
  const parts: string[] = []
  for (const m of moves) {
    if (m.color === 'w') {
      parts.push(`${moveNumber}. ${m.san}`)
    } else {
      if (parts.length === 0) parts.push(`${moveNumber}... ${m.san}`)
      else parts.push(m.san)
      moveNumber += 1
    }
  }
  return parts.join(' ')
}

function resolveTargetFenFromMoves(movesText: string): string {
  const chess = new Chess()
  const tokens = movesText
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^\d+\.+/, '').trim())
    .filter((t) => Boolean(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t))

  for (const token of tokens) {
    const played = chess.move(token)
    if (!played) {
      throw new Error(`Invalid SAN move in sequence: "${token}"`)
    }
  }
  return chess.fen()
}

export async function executeAssistantToolCall(
  name: string,
  rawArgs: string,
  ctx: AssistantToolContext
): Promise<AssistantToolExecutionResult> {
  let args: Record<string, unknown> = {}
  try {
    args = (JSON.parse(rawArgs || '{}') as Record<string, unknown>) || {}
  } catch {
    args = {}
  }
  const purpose = typeof args.purpose === 'string' && args.purpose.trim() ? args.purpose.trim() : undefined

  if (name === 'run_sql') {
    const sql = String(args.sql ?? '')
    try {
      const res = ctx.db.executeReadOnlySql(sql, 100)
      return {
        payload: {
          columns: res.columns,
          rows: res.rows,
          rowCount: res.totalReturned,
          truncated: res.truncated
        },
        log: {
          toolName: 'run_sql',
          sql: res.normalizedSql,
          purpose,
          rowCount: res.totalReturned,
          truncated: res.truncated
        },
        sqlPreview: {
          sql: res.normalizedSql,
          columns: res.columns,
          rows: res.rows
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        payload: { error: msg },
        log: { toolName: 'run_sql', sql, purpose, rowCount: 0, truncated: false, error: msg }
      }
    }
  }

  if (name === 'evaluate_position') {
    const fenArg = typeof args.fen === 'string' ? args.fen.trim() : ''
    const gameIdArg = typeof args.game_id === 'string' ? args.game_id.trim() : ''
    const depth = clamp(Math.round(Number(args.depth ?? 13) || 13), 8, 16)
    let resolvedPly: number | null = null
    let targetFen = fenArg

    try {
      if (!targetFen) {
        if (!gameIdArg) throw new Error('Provide either `fen` or `game_id`.')
        const game = ctx.db.getGame(gameIdArg)
        if (!game) throw new Error(`Game not found: ${gameIdArg}`)
        const replay = buildReplay(game.pgn)
        const maxPly = Math.max(0, replay.positions.length - 1)
        const requestedPly = args.ply !== undefined && args.ply !== null ? Number(args.ply) : maxPly
        resolvedPly = clamp(Math.round(Number.isFinite(requestedPly) ? requestedPly : maxPly), 0, maxPly)
        targetFen = replay.positions[resolvedPly]
      }

      const chess = new Chess(targetFen)
      if (chess.isGameOver()) {
        const reason = chess.isCheckmate() ? 'checkmate' : chess.isStalemate() ? 'stalemate' : 'draw'
        const payload = {
          fen: targetFen,
          ply: resolvedPly,
          sideToMove: chess.turn() === 'w' ? 'white' : 'black',
          depth: 0,
          gameOver: true,
          reason,
          bestMoveSan: null,
          evaluation: chess.isCheckmate() ? (chess.turn() === 'w' ? '-#' : '+#') : '0.00',
          topLines: []
        }
        return {
          payload,
          log: {
            toolName: 'evaluate_position',
            sql: `Stockfish FEN (${reason}) · ${targetFen}`,
            purpose,
            rowCount: 1,
            truncated: false
          }
        }
      }

      ctx.onProgress?.(
        'evaluate_position',
        ctx.isEs
          ? `Stockfish WASM evaluando posición (prof. ${depth})...`
          : `Stockfish WASM evaluating position (depth ${depth})...`
      )

      const engine = ctx.getEngine()
      const onAbort = () => engine.stop()
      ctx.signal?.addEventListener('abort', onAbort, { once: true })
      let evaluation
      try {
        evaluation = await engine.evaluate(targetFen, depth)
      } finally {
        ctx.signal?.removeEventListener('abort', onAbort)
      }

      const topLines = evaluation.lines.slice(0, 3).map((line) => ({
        multipv: line.multipv,
        depth: line.depth,
        eval: formatEvaluation(lineToWhite(line, targetFen)),
        scoreType: line.scoreType,
        scoreWhiteCp: lineToWhite(line, targetFen),
        sanLine: uciVariationToSan(targetFen, line.pv, 10),
        ...(line.wdl ? { wdl: line.wdl } : {})
      }))

      const bestMoveSan = uciToSan(targetFen, evaluation.bestMove)
      const evalLabel = formatEvaluation(evaluationWhite(evaluation, targetFen))
      const summary = `${bestMoveSan ?? '—'} (${evalLabel}, d${evaluation.depth})`

      return {
        payload: {
          fen: targetFen,
          ply: resolvedPly,
          sideToMove: chess.turn() === 'w' ? 'white' : 'black',
          legalMoves: chess.moves().length,
          inCheck: chess.inCheck(),
          depth: evaluation.depth,
          bestMoveSan,
          evaluation: evalLabel,
          topLines
        },
        log: {
          toolName: 'evaluate_position',
          sql: `Stockfish d${evaluation.depth}: ${targetFen}`,
          purpose: purpose ?? summary,
          rowCount: topLines.length,
          truncated: false,
          summary
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        payload: { error: msg },
        log: {
          toolName: 'evaluate_position',
          sql: `Stockfish ${gameIdArg || fenArg}`,
          purpose,
          rowCount: 0,
          truncated: false,
          error: msg
        }
      }
    }
  }

  if (name === 'analyze_game_stockfish') {
    const gameId = String(args.game_id ?? '').trim()
    const depth = clamp(Math.round(Number(args.depth ?? 10) || 10), 8, 14)
    const forceReanalyze = Boolean(args.force_reanalyze)
    try {
      if (!gameId) throw new Error('`game_id` is required.')
      const game = ctx.db.getGame(gameId)
      if (!game) throw new Error(`Game not found: ${gameId}`)

      const replay = buildReplay(game.pgn)
      const existing = ctx.db.getGameAnalysis(gameId)
      let analysis: FullGameAnalysis
      let usedDepth = depth
      let fromCache = false

      if (existing && !forceReanalyze && existing.depth >= depth) {
        analysis = enrichGameAnalysis(replay, existing.analysis)
        usedDepth = existing.depth
        fromCache = true
      } else {
        const engine = ctx.getEngine()
        const onAbort = () => engine.stop()
        ctx.signal?.addEventListener('abort', onAbort, { once: true })
        try {
          analysis = await analyzeFullGame(
            engine,
            replay,
            depth,
            (cur, total) => {
              ctx.onProgress?.(
                'analyze_game_stockfish',
                ctx.isEs
                  ? `Stockfish WASM analizando partida (${cur}/${total} posiciones, prof. ${depth})...`
                  : `Stockfish WASM analyzing game (${cur}/${total} positions, depth ${depth})...`
              )
            },
            () => Boolean(ctx.signal?.aborted)
          )
        } finally {
          ctx.signal?.removeEventListener('abort', onAbort)
        }
        await ctx.db.saveGameAnalysis(gameId, depth, analysis)
      }

      const criticalMoments = summarizeCriticalMoves(analysis.moves, 12)
      return {
        payload: {
          gameId,
          white: game.white,
          black: game.black,
          result: game.result,
          date: game.date,
          event: game.event,
          cached: fromCache,
          depth: usedDepth,
          plies: analysis.moves.length,
          opening: analysis.opening ?? null,
          reachedPhase: analysis.reachedPhase ?? null,
          whiteAccuracy: Math.round(analysis.whiteAccuracy * 10) / 10,
          blackAccuracy: Math.round(analysis.blackAccuracy * 10) / 10,
          whiteAcpl: Math.round(analysis.whiteAcpl),
          blackAcpl: Math.round(analysis.blackAcpl),
          whiteBlunders: analysis.whiteBlunders,
          blackBlunders: analysis.blackBlunders,
          whiteMistakes: analysis.whiteMistakes,
          blackMistakes: analysis.blackMistakes,
          phaseStats: analysis.phaseStats ?? null,
          criticalMoments
        },
        log: {
          toolName: 'analyze_game_stockfish',
          sql: `Stockfish ${fromCache ? 'cache' : 'WASM'} d${usedDepth} · ${game.white} vs ${game.black} (${gameId})`,
          purpose,
          rowCount: criticalMoments.length,
          truncated: false
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        payload: { error: msg },
        log: {
          toolName: 'analyze_game_stockfish',
          sql: `Stockfish analyze ${gameId}`,
          purpose,
          rowCount: 0,
          truncated: false,
          error: msg
        }
      }
    }
  }

  if (name === 'inspect_game') {
    const gameId = String(args.game_id ?? '').trim()
    try {
      if (!gameId) throw new Error('`game_id` is required.')
      const game = ctx.db.getGame(gameId)
      if (!game) throw new Error(`Game not found: ${gameId}`)
      const replay = buildReplay(game.pgn)
      const cached = ctx.db.getGameAnalysis(gameId)
      const analysis = cached ? enrichGameAnalysis(replay, cached.analysis) : null
      const criticalMoments = analysis ? summarizeCriticalMoves(analysis.moves, 16) : []

      return {
        payload: {
          gameId,
          white: game.white,
          black: game.black,
          result: game.result,
          date: game.date,
          event: game.event,
          round: game.round,
          source: game.source,
          lichessUrl: game.lichessUrl,
          plies: replay.moves.length,
          finalFen: replay.positions[replay.positions.length - 1],
          movetext: formatNumberedMoves(replay.moves, replay.startFen),
          analysis: analysis
            ? {
                depth: cached!.depth,
                whiteAccuracy: Math.round(analysis.whiteAccuracy * 10) / 10,
                blackAccuracy: Math.round(analysis.blackAccuracy * 10) / 10,
                whiteAcpl: Math.round(analysis.whiteAcpl),
                blackAcpl: Math.round(analysis.blackAcpl),
                opening: analysis.opening ?? null,
                reachedPhase: analysis.reachedPhase ?? null,
                criticalMoments
              }
            : null
        },
        log: {
          toolName: 'inspect_game',
          sql: `inspect_game(${gameId}) · ${game.white} vs ${game.black}`,
          purpose,
          rowCount: replay.moves.length,
          truncated: false
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        payload: { error: msg },
        log: {
          toolName: 'inspect_game',
          sql: `inspect_game(${gameId})`,
          purpose,
          rowCount: 0,
          truncated: false,
          error: msg
        }
      }
    }
  }

  if (name === 'search_position') {
    const fenArg = typeof args.fen === 'string' ? args.fen.trim() : ''
    const movesArg = typeof args.moves === 'string' ? args.moves.trim() : ''
    const playerFilter = typeof args.player_name === 'string' ? args.player_name.trim() : ''
    try {
      const targetFen = fenArg || (movesArg ? resolveTargetFenFromMoves(movesArg) : '')
      if (!targetFen) throw new Error('Provide either `fen` or `moves`.')

      const allGames = ctx.db.listGames('', 5000)
      const following = ctx.db.listFollowing()
      const res = await searchGamesByPositionAsync(targetFen, allGames, following, {
        batchSize: 25,
        signal: ctx.signal,
        onProgress: (scanned, total) => {
          if (total > 0) {
            ctx.onProgress?.(
              'search_position',
              ctx.isEs
                ? `Buscando posición en partidas (${scanned}/${total})...`
                : `Searching position across games (${scanned}/${total})...`
            )
          }
        }
      })

      const filteredMatches = playerFilter
        ? res.matches.filter(
            (m) =>
              m.white.toLowerCase().includes(playerFilter.toLowerCase()) ||
              m.black.toLowerCase().includes(playerFilter.toLowerCase())
          )
        : res.matches

      let nextMoves = res.nextMoves
      if (playerFilter) {
        const bySan = new Map<
          string,
          { san: string; games: number; whiteWins: number; draws: number; blackWins: number; whiteScorePercent: number }
        >()
        for (const m of filteredMatches) {
          if (!m.nextMoveSan) continue
          const entry = bySan.get(m.nextMoveSan) ?? {
            san: m.nextMoveSan,
            games: 0,
            whiteWins: 0,
            draws: 0,
            blackWins: 0,
            whiteScorePercent: 0
          }
          entry.games += 1
          if (m.result === '1-0') entry.whiteWins += 1
          else if (m.result === '0-1') entry.blackWins += 1
          else if (m.result === '1/2-1/2' || m.result === '½-½') entry.draws += 1
          entry.whiteScorePercent = Math.round(((entry.whiteWins + entry.draws * 0.5) / entry.games) * 1000) / 10
          bySan.set(m.nextMoveSan, entry)
        }
        nextMoves = [...bySan.values()].map((e) => ({ ...e, uci: '' })).sort((a, b) => b.games - a.games)
      }

      return {
        payload: {
          normalizedFen: res.normalizedFen,
          scannedGames: res.scannedGames,
          totalMatches: filteredMatches.length,
          playerFilter: playerFilter || null,
          nextMoves: nextMoves.slice(0, 12),
          matches: filteredMatches.slice(0, 20)
        },
        log: {
          toolName: 'search_position',
          sql: `search_position(${movesArg || targetFen}${playerFilter ? `, player="${playerFilter}"` : ''})`,
          purpose,
          rowCount: filteredMatches.length,
          truncated: filteredMatches.length > 20
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        payload: { error: msg },
        log: {
          toolName: 'search_position',
          sql: `search_position(${movesArg || fenArg})`,
          purpose,
          rowCount: 0,
          truncated: false,
          error: msg
        }
      }
    }
  }

  if (name === 'get_player_profile') {
    const query = String(args.player ?? '').trim()
    const rawWindow = String(args.window ?? 'weighted').trim()
    const window: ProfileTimeWindow =
      rawWindow === '6m' || rawWindow === '1y' || rawWindow === 'all' ? rawWindow : 'weighted'
    try {
      if (!query) throw new Error('`player` is required.')
      const followed = ctx.db.listFollowing()
      const normQuery = normalizeName(query)
      const matches = followed.filter(
        (p) =>
          p.id === query ||
          p.fideId === query ||
          p.normalizedName.includes(normQuery) ||
          p.name.toLowerCase().includes(query.toLowerCase())
      )

      if (matches.length === 0) {
        throw new Error(`No followed player matched "${query}". Use run_sql on v_followed_players to list players.`)
      }

      const exact = matches.find((p) => p.id === query || p.fideId === query || p.normalizedName === normQuery)
      const player = exact ?? matches[0]
      const games = ctx.db.gamesForPlayer(player.id)
      const analyses = ctx.db.getGameAnalysesMap(games.map((g) => g.id))
      const tHistory = ctx.db.getPlayerTournamentHistory(player.id)
      const tProfile = buildTournamentProfile(tHistory)
      const fide = ctx.db.getPlayerFideProfile(player.id)
      const birthYear = fide?.birthYear ?? player.birthYear ?? null
      const tournamentDates = new Map(tHistory.map((t) => [t.id, t.dateText]))

      const coach = buildPlayerCoachingProfile(player, games, analyses, {
        tournamentDates,
        birthYear,
        window
      })
      const fullCoachForKalman =
        window === 'weighted'
          ? coach
          : buildPlayerCoachingProfile(player, games, analyses, {
              tournamentDates,
              birthYear,
              window: 'weighted'
            })
      const combinedElo = estimateCombinedElo({
        stockfishElo: fullCoachForKalman.estimatedElo,
        fideProfile: fide,
        averagePerformance: tProfile.averagePerformance,
        games: toTemporalGames(fullCoachForKalman.games),
        tournaments: tHistory,
        birthYear
      })

      return {
        payload: {
          player: {
            id: player.id,
            name: player.name,
            fideId: player.fideId,
            federation: fide?.federation ?? player.federation,
            title: player.title,
            birthYear,
            fideStandard: fide?.standard ?? null,
            fideRapid: fide?.rapid ?? null,
            fideBlitz: fide?.blitz ?? null
          },
          strength: {
            estimatedElo: combinedElo.elo,
            sigma: combinedElo.sigma ?? null,
            trendEloPerYear: combinedElo.trendEloPerYear ?? null,
            trendDirection: combinedElo.trendDirection ?? null,
            source: combinedElo.source,
            effectiveSamples: combinedElo.effectiveSamples ?? null,
            recentTimeline: (combinedElo.timeline ?? []).slice(-10).map((pt) => ({
              date: new Date(pt.dateMs).toISOString().slice(0, 10),
              elo: pt.elo,
              sigma: pt.sigma
            }))
          },
          otherMatchedCandidates:
            matches.length > 1 ? matches.slice(0, 5).map((m) => ({ id: m.id, name: m.name })) : [],
          coaching: {
            timeWindow: coach.timeWindow ?? window,
            isRecencyWeighted: (coach.timeWindow ?? window) === 'weighted',
            totalGames: coach.totalGames,
            unfilteredTotalGames: coach.unfilteredTotalGames ?? coach.totalGames,
            analyzedGames: coach.analyzedGames,
            excludedAnomalousGames: coach.excludedAnomalousGames,
            estimatedEloFromAcpl: coach.estimatedElo,
            evolution: coach.evolution ?? null,
            archetype: coach.archetype
              ? {
                  id: coach.archetype.id,
                  name: ctx.isEs ? coach.archetype.nameEs : coach.archetype.nameEn,
                  reference: coach.archetype.reference,
                  confidence: coach.archetype.confidence
                }
              : null,
            overall: coach.overall,
            asWhite: coach.asWhite,
            asBlack: coach.asBlack,
            phases: coach.phases,
            style: coach.style,
            blunders: coach.totalBlunders,
            mistakes: coach.totalMistakes,
            brilliantMoves: coach.totalBrilliant,
            prophylacticMoves: coach.totalProphylactic,
            process: {
              trimmedAcpl85: coach.process.trimmedAcpl85,
              blunderTaxCp: coach.process.blunderTaxCp,
              medianCpl: coach.process.medianCpl,
              cleanMoveRate: coach.process.cleanMoveRate,
              robustAccuracy85: coach.process.robustAccuracy85,
              ceilingSfElo: coach.process.ceilingSfElo,
              growthGapElo: coach.process.growthGapElo,
              advantagedGames: coach.process.advantagedGames,
              advantageRate: coach.process.advantageRate,
              convertedWins: coach.process.convertedWins,
              conversionRate: coach.process.conversionRate,
              letSlipGames: coach.process.letSlipGames,
              blunderAnatomy: coach.process.blunderAnatomy,
              diagnosis: ctx.isEs ? coach.process.coachDiagnosisEs : coach.process.coachDiagnosisEn
            },
            humanLens: coach.humanLens
              ? {
                  auditedGames: coach.humanLens.auditedGames,
                  eligibleGames: coach.humanLens.eligibleGames,
                  evaluatedMoves: coach.humanLens.evaluatedMoves,
                  maiaBlitzElo: coach.humanLens.maiaBlitzElo,
                  maiaCeilingBlitzElo: coach.humanLens.maiaCeilingBlitzElo,
                  otbEquivalentElo: coach.humanLens.otbEquivalentElo,
                  otbCeilingElo: coach.humanLens.otbCeilingElo,
                  saturatedTop: coach.humanLens.saturatedTop,
                  match1600Pct: coach.humanLens.match1600Pct,
                  matureMoves: coach.humanLens.matureMoves,
                  creativeMoves: coach.humanLens.creativeMoves,
                  venomMoves: coach.humanLens.venomMoves,
                  matureRate: coach.humanLens.matureRate,
                  creativeRate: coach.humanLens.creativeRate,
                  venomRate: coach.humanLens.venomRate,
                  featuredMoves: coach.humanLens.featuredMoves.slice(0, 5).map((m) => ({
                    gameId: m.gameId,
                    moveNumber: m.moveNumber,
                    san: m.san,
                    tags: m.tags,
                    maturityRatio: m.maturityRatio,
                    practicalVenom: m.practicalVenom
                  }))
                }
              : null,
            topWhiteOpenings: coach.repertoireWhite.slice(0, 6),
            topBlackOpenings: coach.repertoireBlack.slice(0, 6),
            recentGames: coach.games.slice(0, 12).map((g) => ({
              gameId: g.game.id,
              white: g.game.white,
              black: g.game.black,
              result: g.game.result,
              date: g.game.date,
              side: g.side,
              acpl: g.acpl,
              accuracy: g.accuracy,
              openingEco: g.openingEco,
              openingName: g.openingName,
              anomaly: g.anomaly
            }))
          },
          tournaments: {
            totalTournaments: tProfile.totalTournaments,
            scoredTournaments: tProfile.scoredTournaments,
            averageScorePercent: tProfile.averageScorePercent,
            averagePerformance: tProfile.averagePerformance,
            bestPerformance: tProfile.bestPerformance,
            podiumFinishes: tProfile.podiumFinishes,
            trend: tProfile.trend,
            recentTournaments: tHistory.slice(0, 8)
          }
        },
        log: {
          toolName: 'get_player_profile',
          sql: `get_player_profile("${player.name}", window="${window}")`,
          purpose,
          rowCount: coach.analyzedGames,
          truncated: false
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        payload: { error: msg },
        log: {
          toolName: 'get_player_profile',
          sql: `get_player_profile("${query}")`,
          purpose,
          rowCount: 0,
          truncated: false,
          error: msg
        }
      }
    }
  }

  const errMsg = `Unknown tool: ${name}`
  return {
    payload: { error: errMsg },
    log: {
      toolName: name,
      sql: name,
      purpose,
      rowCount: 0,
      truncated: false,
      error: errMsg
    }
  }
}
