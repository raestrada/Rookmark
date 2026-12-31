import type { RookmarkDatabase } from '../db/database'
import type { StockfishEngine } from '../engine/stockfish'
import { parseRichAiOutput } from './aiCoach'
import {
  ASSISTANT_TOOLS,
  executeAssistantToolCall,
  getSharedAssistantStockfish,
  type AssistantToolLogEntry
} from './assistantTools'
import { ASSISTANT_SCHEMA_DOC, buildDualEngineMethodologyDoc } from './assistantSchema'
import { streamOpenRouterToolTurn, type OpenRouterAgentMessage } from './openrouter'

export interface AiAgentHistoryEntry {
  role: 'user' | 'assistant'
  content: string
}

export interface AiAgentToolEvent {
  log: AssistantToolLogEntry
  step: number
}

export interface RunAiAgentTurnParams {
  apiKey: string
  model: string
  db: RookmarkDatabase
  isEs: boolean
  systemPrompt: string
  question: string
  history?: AiAgentHistoryEntry[]
  signal?: AbortSignal
  maxSteps?: number
  onDelta?: (chunk: string) => void
  /** Called when a streamed preamble belongs to a turn that ended in tool calls. */
  onReset?: () => void
  onTool?: (event: AiAgentToolEvent) => void
  onStatus?: (status: string) => void
  getEngine?: () => StockfishEngine
}

export interface AiAgentTurnResult {
  rawContent: string
  html: string
  suggestions: string[]
  logs: AssistantToolLogEntry[]
}

const TOOL_LABELS_ES: Record<string, string> = {
  run_sql: 'Consultando la base de datos…',
  get_player_profile: 'Analizando el perfil del jugador…',
  inspect_game: 'Leyendo la partida completa…',
  evaluate_position: 'Evaluando la posición con Stockfish…',
  analyze_game_stockfish: 'Analizando la partida con Stockfish…',
  search_position: 'Buscando la posición en la base…'
}

const TOOL_LABELS_EN: Record<string, string> = {
  run_sql: 'Querying the local database…',
  get_player_profile: 'Analyzing the player profile…',
  inspect_game: 'Reading the full game…',
  evaluate_position: 'Evaluating the position with Stockfish…',
  analyze_game_stockfish: 'Analyzing the game with Stockfish…',
  search_position: 'Searching the position in the database…'
}

export function toolStatusLabel(toolName: string, isEs: boolean): string {
  return (isEs ? TOOL_LABELS_ES : TOOL_LABELS_EN)[toolName] ?? (isEs ? 'Consultando datos…' : 'Querying data…')
}

/**
 * Tool-usage policy appended to every AI feature (coach, prep, commentary,
 * comparison, forecast) so they ground their reports on real SQLite and
 * Stockfish data instead of trusting the prompt alone.
 */
export function buildAssistantToolPolicy(isEs: boolean): string {
  if (isEs) {
    return `HERRAMIENTAS DE DATOS (USO OBLIGATORIO):
Tienes acceso real a SQLite y Stockfish WASM a través de herramientas. Los datos del mensaje son solo un punto de partida: amplíalos y verifícalos con herramientas antes de escribir el informe final.
1. \`get_player_profile\`: fuerza estimada temporal Kalman (\`elo ± sigma\`, tendencia Elo/año), perfil de motor ponderado por recencia (\`window="weighted"\` por defecto, o \`"6m"\`/\`"1y"\`/\`"all"\`), \`process\` (\`Trim85\`, \`BlunderTax\`, techo \`P85\`, ventaja vs conversión, anatomía de blunders), \`humanLens\` (**Maia-3**, equivalente OTB, \`saturatedTop\`, jugadas \`mature\`/\`creative\`/\`venom\`), deltas de evolución, arquetipo, repertorio, fases, splits Blancas/Negras y torneos. Úsala para cada jugador relevante.
2. \`inspect_game\`: PGN completo y momentos críticos de un \`game_id\`. Úsala antes de comentar jugadas concretas.
3. \`run_sql\`: rankings, historial, cruces, H2H, estadísticas y cualquier dato que no esté en el contexto.
4. \`evaluate_position\`, \`analyze_game_stockfish\` y \`search_position\`: evidencia de motor o búsquedas posicionales cuando aporten valor.
5. Puedes encadenar herramientas. Si una falla o devuelve 0 filas, ajusta el filtro y reintenta. NUNCA inventes cifras, partidas, jugadas ni evaluaciones.

${buildDualEngineMethodologyDoc(true)}

${ASSISTANT_SCHEMA_DOC}`
  }
  return `DATA TOOLS (MANDATORY):
You have real access to SQLite and Stockfish WASM through tools. The attached data is only a starting point: expand and verify it with tools before writing the final report.
1. \`get_player_profile\`: temporal Kalman estimated Elo (\`elo ± sigma\`, Elo/year trend), recency-weighted engine profile (\`window="weighted"\` by default, or \`"6m"\`/\`"1y"\`/\`"all"\`), \`process\` (\`Trim85\`, \`BlunderTax\`, \`P85\` ceiling, advantage vs conversion, blunder anatomy), \`humanLens\` (**Maia-3**, OTB equivalent, \`saturatedTop\`, \`mature\`/\`creative\`/\`venom\` moves), evolution deltas, archetype, repertoire, phases, White/Black splits and tournaments. Use it for every relevant player.
2. \`inspect_game\`: full PGN and critical moments for a \`game_id\`. Use it before commenting on concrete moves.
3. \`run_sql\`: rankings, history, head-to-head, stats and any data missing from the context.
4. \`evaluate_position\`, \`analyze_game_stockfish\` and \`search_position\`: engine evidence or position searches when they add value.
5. You may chain tools. If one fails or returns 0 rows, refine the filter and retry. NEVER fabricate numbers, games, moves or evaluations.

${buildDualEngineMethodologyDoc(false)}

${ASSISTANT_SCHEMA_DOC}`
}

function compactHistoryContent(content: string): string {
  const cleaned = content
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' [SVG omitted] ')
    .replace(/<suggestions>[\s\S]*?<\/suggestions>/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return cleaned.length <= 3000 ? cleaned : `${cleaned.slice(0, 2950)}... [truncated]`
}

function mandatoryToolReminder(isEs: boolean): string {
  return isEs
    ? 'Antes de responder, llama ahora al menos a una herramienta (por ejemplo `get_player_profile`, `inspect_game` o `run_sql`) para verificar los datos. Después entrega el informe final.'
    : 'Before answering, call at least one tool now (for example `get_player_profile`, `inspect_game` or `run_sql`) to verify the data. Then deliver the final report.'
}

function synthesisPrompt(isEs: boolean): string {
  return isEs
    ? 'Con toda la información recopilada por las herramientas, entrega ahora tu informe final completo en HTML siguiendo la estructura pedida y termina con <suggestions>.'
    : 'Using all information gathered by the tools, deliver your complete final HTML report following the requested structure and end with <suggestions>.'
}

/**
 * Reusable tool-calling agent loop with streamed final output. It keeps the
 * same OpenRouter tools as the SQL assistant but returns the final rich HTML
 * report so any AI surface can share the same grounded data workflow.
 */
export async function runAiAgentTurn(params: RunAiAgentTurnParams): Promise<AiAgentTurnResult> {
  const maxSteps = params.maxSteps ?? 8
  const logs: AssistantToolLogEntry[] = []
  let finalRaw = ''
  let forcedToolReminder = false

  const messages: OpenRouterAgentMessage[] = [
    { role: 'system', content: params.systemPrompt },
    ...(params.history ?? []).slice(-6).map((entry) => ({
      role: entry.role,
      content: compactHistoryContent(entry.content)
    })),
    { role: 'user', content: params.question }
  ]

  const requestTurn = (toolChoice: 'auto' | 'none') =>
    streamOpenRouterToolTurn({
      key: params.apiKey,
      model: params.model,
      messages,
      tools: ASSISTANT_TOOLS,
      toolChoice,
      signal: params.signal,
      onDelta: params.onDelta
    })

  for (let step = 0; step < maxSteps; step += 1) {
    if (params.signal?.aborted) break

    const turn = await requestTurn('auto')

    if (!turn.toolCalls.length) {
      if (logs.length === 0 && !forcedToolReminder) {
        // The model skipped the tools: ask it once to ground the answer.
        forcedToolReminder = true
        params.onReset?.()
        messages.push({ role: 'assistant', content: turn.content || '' })
        messages.push({ role: 'user', content: mandatoryToolReminder(params.isEs) })
        continue
      }
      finalRaw = turn.content
      break
    }

    params.onReset?.()
    messages.push({
      role: 'assistant',
      content: turn.content || '',
      tool_calls: turn.toolCalls
    })

    for (const call of turn.toolCalls) {
      if (params.signal?.aborted) break
      params.onStatus?.(toolStatusLabel(call.function.name, params.isEs))
      const outcome = await executeAssistantToolCall(call.function.name, call.function.arguments || '{}', {
        db: params.db,
        isEs: params.isEs,
        signal: params.signal,
        getEngine: params.getEngine ?? getSharedAssistantStockfish,
        onProgress: (toolName) => params.onStatus?.(toolStatusLabel(toolName, params.isEs))
      })
      logs.push(outcome.log)
      params.onTool?.({ log: outcome.log, step })
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: call.function.name,
        content: JSON.stringify(outcome.payload)
      })
    }
  }

  if (!finalRaw.trim() && !params.signal?.aborted) {
    params.onStatus?.(params.isEs ? 'Redactando el informe final…' : 'Writing the final report…')
    messages.push({ role: 'user', content: synthesisPrompt(params.isEs) })
    const synth = await requestTurn('none')
    finalRaw = synth.content
  }

  const parsed = parseRichAiOutput(finalRaw)
  return {
    rawContent: finalRaw,
    html: parsed.html,
    suggestions: parsed.suggestions,
    logs
  }
}
