import type { RookmarkDatabase } from '../db/database'
import type { StockfishEngine } from '../engine/stockfish'
import { parseRichAiOutput } from './aiCoach'
import {
  ASSISTANT_TOOLS,
  RUN_SQL_TOOL,
  executeAssistantToolCall,
  getSharedAssistantStockfish,
  type AssistantSqlPreview,
  type AssistantToolLogEntry
} from './assistantTools'
import { runOpenRouterToolTurn, type OpenRouterAgentMessage } from './openrouter'

export type SqlQueryLogEntry = AssistantToolLogEntry
export { ASSISTANT_TOOLS, RUN_SQL_TOOL }

export interface SqlAssistantTurnResult {
  rawContent: string
  html: string
  suggestions: string[]
  queries: SqlQueryLogEntry[]
}

export function buildSqlAssistantSystemPrompt(isEs: boolean): string {
  const schemaDoc = `ESQUEMA SQLITE DISPONIBLE EN ROOKMARK (solo lectura vía \`run_sql\`):
1) VISTAS ANALÍTICAS RECOMENDADAS:
- v_followed_players(player_id, name, federation, title, sex, birth_year, club, fide_id, fide_std, fide_rpd, fide_blz, tournaments_count, games_count)
- v_game_metrics(game_id, white, black, result, date, event, source, depth, white_acc, black_acc, white_acpl, black_acpl, white_blunders, black_blunders, white_brilliant, black_brilliant, opening_eco, opening_name, reached_phase, plies)
- v_tournament_results(tournament_id, tournament_name, date_text, year, is_final, total_rounds, player_id, player_name, federation, title, birth_year, age, is_followed, rank, rating_used, fide_rating, points, performance)

2) TABLAS BASE:
- tournaments(id, name, source_url, federation, date_text, year, imported_at, players_count, is_demo, current_round, total_rounds, is_final)
- players(id, fide_id, name, normalized_name, federation, title, sex, birth_year, club)
- tournament_players(tournament_id, player_id, rank, rating_used, fide_rating, national_rating, points, performance, board, age)
- games(id, tournament_id, white, black, event, site, date, result, round, source, lichess_url, imported_at)
- game_analyses(game_id, depth, analysis_json, analyzed_at)
- game_player_links(game_id, player_id, created_at)
- follows(player_id, note, created_at)

HERRAMIENTAS DISPONIBLES:
- \`run_sql\`: Consultas SELECT / WITH de solo lectura para rankings, filtros, promedios y cruces entre torneos y partidas. Recuerda filtrar partidas anómalas con \`plies >= 8 AND plies <= 250\` al promediar ACPL/precisión.
- \`get_player_profile\`: Perfil GM calibrado (Elo estimado por ACPL, arquetipo, aperturas, fases, splits Blancas/Negras y torneos) de un jugador seguido.
- \`inspect_game\`: Lee el PGN completo numerado (sin truncamiento) y los momentos críticos Stockfish guardados (\`ply\`, \`fenBefore\`, \`playedSan\`, \`bestMoveSan\`, \`cpLoss\`) de un \`game_id\`.
- \`evaluate_position\`: Ejecuta **Stockfish WASM local** (MultiPV 3) sobre cualquier \`fen\` o sobre \`game_id\` + \`ply\`. Devuelve mejor jugada SAN, evaluación y 3 variantes principales.
- \`analyze_game_stockfish\`: Ejecuta **Stockfish WASM local** sobre una partida completa (\`game_id\`), guarda el análisis en SQLite y devuelve precisión, ACPL y momentos críticos. Úsala cuando una partida aún no esté analizada o se pida análisis de motor.
- \`search_position\`: Busca una posición (\`fen\` o secuencia \`moves\` tipo "1. e4 c5 2. Nf3") en todas las partidas de SQLite y resume próximas jugadas y W/D/L.`

  if (isEs) {
    return `Eres el Asistente de Datos y Entrenador Jefe de Rookmark (con SQLite + Stockfish WASM integrado). Responde siempre en español con precisión empírica basada EXCLUSIVAMENTE en los resultados reales de tus herramientas.

${schemaDoc}

REGLAS DE EJECUCIÓN:
1. Usa las herramientas adecuadas antes de responder (puedes encadenarlas: por ejemplo \`run_sql\` para encontrar un \`game_id\`, \`inspect_game\` para ver momentos críticos y \`evaluate_position\` para comprobar variantes concretas con Stockfish WASM). Nunca inventes datos, jugadas ni evaluaciones.
2. Si una consulta SQL falla o devuelve 0 filas, ajusta el filtro (\`LIKE '%Apellido%'\`) y reintenta. Para análisis individuales usa \`get_player_profile\` o \`inspect_game\`.
3. Entrega tu respuesta final en HTML limpio y semántico (SIN <html>, <body>, <script>, <style>, <foreignObject>, ni atributo style="..."). Usa: <h3>, <p>, <table><thead><tr><th>...</th></tr></thead><tbody>...</tbody></table>, <ul>, <strong>, <code>.
4. Cuando la pregunta involucre comparaciones, rankings, distribuciones, evoluciones o tendencias, GENERA UN GRÁFICO SVG INLINE responsivo (\`<svg viewBox="0 0 640 260" role="img" aria-label="...">\`) con atributos SVG puros (\`fill\`, \`stroke\`, \`stroke-width\`, \`font-size\`, \`text-anchor\`, \`rx\`) — NUNCA \`style="..."\`. Usa \`#2e9d68\`, \`#2563eb\`, \`#d97706\`, \`#dc2626\`, \`#64748b\` con \`opacity="0.35"\` para ejes, y \`currentColor\` para textos.
5. Termina SIEMPRE con 3 o 4 preguntas útiles de seguimiento en JSON dentro de \`<suggestions>["...", "..."]</suggestions>\`.`
  }

  return `You are Rookmark's SQL & Chess Engine Assistant (SQLite + built-in Stockfish WASM). Always reply in English strictly grounded ONLY in real tool outputs.

${schemaDoc}

RULES:
1. Call the right tools before answering (you may chain \`run_sql\` -> \`inspect_game\` -> \`evaluate_position\` / \`analyze_game_stockfish\` / \`search_position\` / \`get_player_profile\`). Never fabricate stats, moves, or engine lines.
2. If a SQL query returns 0 rows or errors, refine the filter and retry.
3. Output clean semantic HTML (NO <html>, <body>, <script>, <style>, <foreignObject>, or inline style="..."). Use <h3>, <p>, <table>, <ul>, <strong>, <code>.
4. Whenever comparing players, rankings, distributions, or trends, INCLUDE AN INLINE RESPONSIVE SVG CHART (\`<svg viewBox="0 0 640 260" role="img" aria-label="...">\`) using pure SVG attributes (\`currentColor\` labels and \`#2e9d68\`, \`#2563eb\`, \`#d97706\`, \`#dc2626\`).
5. End EVERY response with 3-4 clickable follow-up questions in JSON inside \`<suggestions>["...", "..."]</suggestions>\`.`
}

/**
 * Strip heavy SVG markup and suggestion tags from prior assistant turns so
 * follow-up questions keep a compact, model-friendly conversation history.
 */
export function compactHistoryContent(role: 'user' | 'assistant', rawContent: string): string {
  if (role === 'user') return rawContent
  const withoutSvgAndSuggestions = rawContent
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' [Gráfico SVG omitido en historial] ')
    .replace(/<suggestions>[\s\S]*?<\/suggestions>/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (withoutSvgAndSuggestions.length <= 3500) return withoutSvgAndSuggestions
  return `${withoutSvgAndSuggestions.slice(0, 3450)}... [truncado]`
}

export interface RunSqlAssistantParams {
  apiKey: string
  model: string
  db: RookmarkDatabase
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  question: string
  isEs: boolean
  signal?: AbortSignal
  maxSteps?: number
  onStep?: (entry: SqlQueryLogEntry, stepIndex: number) => void
  onProgress?: (toolName: string, detail: string) => void
  getEngine?: () => StockfishEngine
}

export async function runSqlAssistantTurn(params: RunSqlAssistantParams): Promise<SqlAssistantTurnResult> {
  const maxSteps = params.maxSteps ?? 8
  const queries: SqlQueryLogEntry[] = []
  let lastSqlPreview: AssistantSqlPreview | undefined
  let usedAnyTools = false

  const messages: OpenRouterAgentMessage[] = [
    { role: 'system', content: buildSqlAssistantSystemPrompt(params.isEs) },
    ...params.history.slice(-6).map((h) => ({
      role: h.role,
      content: compactHistoryContent(h.role, h.content)
    })),
    { role: 'user', content: params.question }
  ]

  let finalRaw = ''

  for (let step = 0; step < maxSteps; step += 1) {
    if (params.signal?.aborted) break

    const turn = await runOpenRouterToolTurn({
      key: params.apiKey,
      model: params.model,
      messages,
      tools: ASSISTANT_TOOLS,
      toolChoice: 'auto',
      signal: params.signal
    })

    if (!turn.toolCalls.length) {
      finalRaw = turn.content
      break
    }

    usedAnyTools = true
    messages.push({
      role: 'assistant',
      content: turn.content || '',
      tool_calls: turn.toolCalls
    })

    for (const call of turn.toolCalls) {
      if (params.signal?.aborted) break
      const outcome = await executeAssistantToolCall(call.function.name, call.function.arguments || '{}', {
        db: params.db,
        isEs: params.isEs,
        signal: params.signal,
        getEngine: params.getEngine ?? getSharedAssistantStockfish,
        onProgress: params.onProgress
      })

      queries.push(outcome.log)
      params.onStep?.(outcome.log, queries.length)
      if (outcome.sqlPreview && outcome.sqlPreview.rows.length > 0) {
        lastSqlPreview = outcome.sqlPreview
      }

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: call.function.name,
        content: JSON.stringify(outcome.payload)
      })
    }
  }

  // If tool budget exhausted or model ended with empty content, request final synthesis with tool_choice: 'none'
  // (keeping tools declared in payload so OpenAI/Gemini/Claude accept prior tool messages).
  if (!finalRaw.trim() && !params.signal?.aborted) {
    messages.push({
      role: 'user',
      content: params.isEs
        ? 'Con la información disponible, entrega ahora tu respuesta final completa en HTML (incluyendo gráfico SVG si aplica) y termina con <suggestions>.'
        : 'Using the information already gathered, deliver your complete final HTML response now (including an SVG chart if helpful) and end with <suggestions>.'
    })
    const synth = await runOpenRouterToolTurn({
      key: params.apiKey,
      model: params.model,
      messages,
      tools: usedAnyTools ? ASSISTANT_TOOLS : undefined,
      toolChoice: usedAnyTools ? 'none' : undefined,
      signal: params.signal
    })
    finalRaw = synth.content
  }

  const parsed = parseRichAiOutput(finalRaw)
  const html = ensureNonEmptyAssistantHtml({
    sanitizedHtml: parsed.html,
    rawContent: finalRaw,
    queries,
    isEs: params.isEs,
    lastSqlPreview
  })
  return {
    rawContent: finalRaw.trim() || html,
    html,
    suggestions: parsed.suggestions,
    queries
  }
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function renderSqlPreviewTable(preview: AssistantSqlPreview, maxRows = 15): string {
  const cols = preview.columns.slice(0, 8)
  const slice = preview.rows.slice(0, maxRows)
  if (cols.length === 0 || slice.length === 0) return ''
  const head = cols.map((c) => `<th>${escapeHtmlText(c)}</th>`).join('')
  const body = slice
    .map(
      (row) =>
        `<tr>${cols
          .map((c) => `<td>${escapeHtmlText(row[c] === null || row[c] === undefined ? '—' : String(row[c]))}</td>`)
          .join('')}</tr>`
    )
    .join('')
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
}

/**
 * Guarantee the assistant always returns renderable HTML so turns are never blank.
 */
export function ensureNonEmptyAssistantHtml(params: {
  sanitizedHtml: string
  rawContent: string
  queries: SqlQueryLogEntry[]
  isEs: boolean
  lastSqlPreview?: AssistantSqlPreview
}): string {
  const sanitized = params.sanitizedHtml.trim()
  if (sanitized) return sanitized

  const strippedRaw = params.rawContent.replace(/<suggestions>[\s\S]*?<\/suggestions>/gi, '').trim()
  if (strippedRaw) {
    const paragraphs = strippedRaw
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean)
      .map((block) => `<p>${block.split('\n').map(escapeHtmlText).join('<br />')}</p>`)
    if (paragraphs.length > 0) return paragraphs.join('\n')
  }

  if (params.queries.length > 0) {
    const totalRows = params.queries.reduce((acc, q) => acc + (q.error ? 0 : q.rowCount), 0)
    const errCount = params.queries.filter((q) => Boolean(q.error)).length
    const errorNotes = params.queries
      .filter((q) => Boolean(q.error))
      .map((q) => `<li><code>${escapeHtmlText(q.error!)}</code></li>`)
      .join('')
    const tableHtml = params.lastSqlPreview ? renderSqlPreviewTable(params.lastSqlPreview) : ''
    const summary = params.isEs
      ? `Se ejecutaron <strong>${params.queries.length}</strong> consulta(s)/herramienta(s) (${totalRows} resultados${errCount > 0 ? `, ${errCount} con error` : ''}), pero el modelo devolvió el texto final vacío.`
      : `Executed <strong>${params.queries.length}</strong> tool/SQL call(s) (${totalRows} results${errCount > 0 ? `, ${errCount} failed` : ''}), but the model returned an empty final response.`
    return `<p>${summary}</p>${tableHtml}${errorNotes ? `<ul>${errorNotes}</ul>` : ''}`
  }

  return params.isEs
    ? '<p>El modelo finalizó sin generar contenido de respuesta. Intenta reformular la pregunta o probar otro modelo en <strong>Modelo / API</strong>.</p>'
    : '<p>The model finished without returning response content. Try rephrasing the question or switching models in <strong>Model / API</strong>.</p>'
}

export function exportSqlAssistantHtmlReport(params: {
  turns: Array<{ role: 'user' | 'assistant'; text?: string; html?: string; model?: string; queries?: SqlQueryLogEntry[] }>
  isEs: boolean
}): void {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

  const sections = params.turns
    .map((t) => {
      if (t.role === 'user') {
        return `<div class="q-box"><strong>${params.isEs ? 'Consulta' : 'Question'}:</strong> ${esc(t.text ?? '')}</div>`
      }
      const sqlBlocks = (t.queries ?? [])
        .map(
          (q) =>
            `<div class="sql-item"><code>${esc(q.toolName ? `[${q.toolName}] ${q.sql}` : q.sql)}</code><span>${q.rowCount} ${params.isEs ? 'filas' : 'rows'}</span></div>`
        )
        .join('')
      return `<section class="a-box">${t.model ? `<div class="badge">${esc(t.model)}</div>` : ''}${sqlBlocks ? `<details><summary>Tools / SQL (${t.queries?.length ?? 0})</summary>${sqlBlocks}</details>` : ''}${t.html ?? ''}</section>`
    })
    .join('\n')

  const doc = `<!doctype html>
<html lang="${params.isEs ? 'es' : 'en'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Rookmark — ${params.isEs ? 'Reporte Asistente SQL IA' : 'SQL AI Assistant Report'}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 960px; margin: 32px auto; padding: 0 20px; color: #16241f; background: #f8f6ef; line-height: 1.55; }
  h1 { font-size: 1.5rem; border-bottom: 2px solid #d9d3c3; padding-bottom: 10px; }
  .q-box { background: #14362c; color: #f7f1e2; padding: 12px 16px; border-radius: 10px; margin: 18px 0 10px; }
  .a-box { background: #ffffff; border: 1px solid #dfd9c9; border-radius: 12px; padding: 18px 20px; margin-bottom: 16px; }
  .badge { display: inline-block; font-size: 11px; font-weight: 700; color: #2e9d68; background: #eaf7f0; padding: 3px 9px; border-radius: 999px; margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13.5px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #e5e0d3; text-align: left; }
  th { background: #f4f1e6; font-weight: 700; }
  svg { max-width: 100%; height: auto; display: block; margin: 14px 0; }
  details { margin-bottom: 12px; font-size: 12px; color: #4b5563; }
  .sql-item { display: flex; justify-content: space-between; gap: 10px; padding: 6px 8px; background: #f3f4f6; border-radius: 6px; margin-top: 6px; }
  code { font-family: ui-monospace, monospace; word-break: break-word; }
</style>
</head>
<body>
  <h1>Rookmark — ${params.isEs ? 'Asistente de Datos SQL + Stockfish IA' : 'SQL + Stockfish AI Assistant'}</h1>
  ${sections}
</body>
</html>`

  const blob = new Blob([doc], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `rookmark-sql-report-${new Date().toISOString().slice(0, 10)}.html`
  a.click()
  URL.revokeObjectURL(url)
}
