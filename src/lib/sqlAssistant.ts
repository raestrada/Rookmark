import type { RookmarkDatabase } from '../db/database'
import { parseRichAiOutput } from './aiCoach'
import {
  runOpenRouterToolTurn,
  type OpenRouterAgentMessage,
  type OpenRouterToolDefinition
} from './openrouter'

export interface SqlQueryLogEntry {
  sql: string
  purpose?: string
  rowCount: number
  truncated: boolean
  error?: string
}

export interface SqlAssistantTurnResult {
  rawContent: string
  html: string
  suggestions: string[]
  queries: SqlQueryLogEntry[]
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

export function buildSqlAssistantSystemPrompt(isEs: boolean): string {
  const schemaDoc = `ESQUEMA SQLITE DISPONIBLE EN ROOKMARK (solo lectura):
1) VISTAS ANALÍTICAS RECOMENDADAS (úsales primero porque ya descomponen JSON):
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

NOTAS IMPORTANTES DE SQLITE:
- Al promediar métricas Stockfish (ACPL, precisión, blunders), filtra partidas anómalas con \`plies >= 8 AND plies <= 250\` para excluir abandonos < 4 jugadas y bucles DGT corruptos.
- Año actual de referencia para calcular edad desde birth_year: 2026 (edad aprox = 2026 - birth_year).
- Para cruzar partidas de un jugador seguido usa \`game_player_links l JOIN v_game_metrics gm ON gm.game_id = l.game_id\` o LIKE insensible a mayúsculas sobre white/black.`

  if (isEs) {
    return `Eres el Asistente de Datos SQL y Entrenador Jefe de Rookmark. Responde siempre en español con precisión empírica basada EXCLUSIVAMENTE en los resultados obtenidos llamando a la herramienta \`run_sql\`.

${schemaDoc}

REGLAS DE EJECUCIÓN:
1. SIEMPRE llama primero a \`run_sql\` (puedes hacer 1 a 4 consultas si necesitas desglosar o cruzar tablas). Nunca inventes números, nombres ni partidas que no hayan salido de \`run_sql\`.
2. Si una consulta falla o devuelve 0 filas, ajusta los filtros (por ejemplo usando \`LIKE '%Apellido%'\`) y vuelve a consultar antes de rendirte.
3. Entrega tu respuesta final en HTML limpio y semántico (SIN <html>, <body>, <script>, <style>, <foreignObject>, ni atributo style="..."). Usa clases o etiquetas estándar: <h3>, <p>, <table><thead><tr><th>...</th></tr></thead><tbody>...</tbody></table>, <ul>, <strong>.
4. Cuando la pregunta involucre comparaciones, rankings, distribuciones, evoluciones o tendencias, GENERA UN GRÁFICO SVG INLINE responsivo (\`<svg viewBox="0 0 640 260" role="img" aria-label="...">\`) con barras, líneas o puntos bien etiquetados:
   - Usa atributos SVG puros (\`fill\`, \`stroke\`, \`stroke-width\`, \`font-size\`, \`text-anchor\`, \`rx\`) — NUNCA \`style="..."\`.
   - Usa colores legibles tanto en tema claro como oscuro: \`#2e9d68\` (verde), \`#2563eb\` (azul), \`#d97706\` (ámbar), \`#dc2626\` (rojo), \`#64748b\` (ejes/grilla con \`opacity="0.35"\`), y \`currentColor\` para los textos de etiquetas y valores.
   - Asegura coordenadas limpias dentro del \`viewBox\` para que ningún texto se corte o se superponga.
5. Termina SIEMPRE con exactamente 3 o 4 preguntas útiles de seguimiento en JSON dentro de \`<suggestions>["...", "..."]</suggestions>\`.`
  }

  return `You are Rookmark's SQL Data Assistant and Head Chess Coach. Always reply in English with strictly empirical numbers grounded ONLY in results from the \`run_sql\` tool.

${schemaDoc}

RULES:
1. ALWAYS call \`run_sql\` first (1 to 4 queries as needed). Never fabricate ratings, counts, or game facts.
2. If a query returns 0 rows or errors, refine the SQL (e.g., broader \`LIKE '%Surname%'\`) and retry.
3. Output clean semantic HTML (NO <html>, <body>, <script>, <style>, <foreignObject>, or inline style="..." attributes). Use <h3>, <p>, <table>, <ul>, <strong>.
4. Whenever the question involves comparisons, rankings, distributions, or trends over time, INCLUDE AN INLINE RESPONSIVE SVG CHART (\`<svg viewBox="0 0 640 260" role="img" aria-label="...">\`) with crisp axes, bars/lines, and labels using pure SVG attributes (\`fill\`, \`stroke\`, \`text-anchor\`, \`font-size\`, \`currentColor\` for labels, and \`#2e9d68\`, \`#2563eb\`, \`#d97706\`, \`#dc2626\` for series) so it renders cleanly in both light and dark themes.
5. End EVERY response with 3–4 clickable follow-up questions in JSON inside \`<suggestions>["...", "..."]</suggestions>\`.`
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
}

export async function runSqlAssistantTurn(params: RunSqlAssistantParams): Promise<SqlAssistantTurnResult> {
  const maxSteps = params.maxSteps ?? 5
  const queries: SqlQueryLogEntry[] = []

  const messages: OpenRouterAgentMessage[] = [
    { role: 'system', content: buildSqlAssistantSystemPrompt(params.isEs) },
    ...params.history.slice(-6).map((h) => ({
      role: h.role,
      content: h.content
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
      tools: [RUN_SQL_TOOL],
      signal: params.signal
    })

    if (!turn.toolCalls.length) {
      finalRaw = turn.content
      break
    }

    messages.push({
      role: 'assistant',
      content: turn.content || '',
      tool_calls: turn.toolCalls
    })

    for (const call of turn.toolCalls) {
      if (params.signal?.aborted) break
      let sql = ''
      let purpose: string | undefined
      try {
        const parsedArgs = JSON.parse(call.function.arguments || '{}') as { sql?: string; purpose?: string }
        sql = String(parsedArgs.sql ?? '')
        purpose = parsedArgs.purpose ? String(parsedArgs.purpose) : undefined
      } catch {
        sql = ''
      }

      if (call.function.name !== 'run_sql') {
        const errLog: SqlQueryLogEntry = {
          sql: sql || call.function.name,
          purpose,
          rowCount: 0,
          truncated: false,
          error: `Unknown tool: ${call.function.name}`
        }
        queries.push(errLog)
        params.onStep?.(errLog, queries.length)
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: call.function.name,
          content: JSON.stringify({ error: errLog.error })
        })
        continue
      }

      try {
        const res = params.db.executeReadOnlySql(sql, 100)
        const log: SqlQueryLogEntry = {
          sql: res.normalizedSql,
          purpose,
          rowCount: res.totalReturned,
          truncated: res.truncated
        }
        queries.push(log)
        params.onStep?.(log, queries.length)
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: 'run_sql',
          content: JSON.stringify({
            columns: res.columns,
            rows: res.rows,
            rowCount: res.totalReturned,
            truncated: res.truncated
          })
        })
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err)
        const errLog: SqlQueryLogEntry = {
          sql,
          purpose,
          rowCount: 0,
          truncated: false,
          error: errMsg
        }
        queries.push(errLog)
        params.onStep?.(errLog, queries.length)
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: 'run_sql',
          content: JSON.stringify({ error: errMsg })
        })
      }
    }
  }

  // If tool budget exhausted without final prose/HTML response, request final synthesis without tools
  if (!finalRaw.trim() && !params.signal?.aborted) {
    messages.push({
      role: 'user',
      content: params.isEs
        ? 'Con los resultados SQL ya obtenidos, entrega ahora tu respuesta final en HTML (incluyendo gráfico SVG si aplica) y termina con <suggestions>.'
        : 'Using the SQL results already returned, deliver your final HTML response now (including an SVG chart if helpful) and end with <suggestions>.'
    })
    const synth = await runOpenRouterToolTurn({
      key: params.apiKey,
      model: params.model,
      messages,
      signal: params.signal
    })
    finalRaw = synth.content
  }

  const parsed = parseRichAiOutput(finalRaw)
  const html = ensureNonEmptyAssistantHtml({
    sanitizedHtml: parsed.html,
    rawContent: finalRaw,
    queries,
    isEs: params.isEs
  })
  return {
    rawContent: finalRaw || (queries.length > 0 ? html : ''),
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

/**
 * Guarantee the SQL assistant always returns renderable HTML when text or tool
 * queries exist so UI turns never appear empty or get discarded.
 */
export function ensureNonEmptyAssistantHtml(params: {
  sanitizedHtml: string
  rawContent: string
  queries: SqlQueryLogEntry[]
  isEs: boolean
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
    const summary = params.isEs
      ? `Se ejecutaron <strong>${params.queries.length}</strong> consulta(s) SQL (${totalRows} filas recuperadas${errCount > 0 ? `, ${errCount} con error` : ''}), pero el modelo no devolvió texto adicional. Puedes revisar las consultas arriba o reformular tu pregunta.`
      : `Executed <strong>${params.queries.length}</strong> SQL query(ies) (${totalRows} rows returned${errCount > 0 ? `, ${errCount} failed` : ''}), but the model returned no additional text. Inspect the SQL log above or rephrase your question.`
    return `<p>${summary}</p>${errorNotes ? `<ul>${errorNotes}</ul>` : ''}`
  }

  return ''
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
            `<div class="sql-item"><code>${esc(q.sql)}</code><span>${q.rowCount} ${params.isEs ? 'filas' : 'rows'}</span></div>`
        )
        .join('')
      return `<section class="a-box">${t.model ? `<div class="badge">${esc(t.model)}</div>` : ''}${sqlBlocks ? `<details><summary>SQL (${t.queries?.length ?? 0})</summary>${sqlBlocks}</details>` : ''}${t.html ?? ''}</section>`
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
  <h1>Rookmark — ${params.isEs ? 'Asistente de Datos SQL IA' : 'SQL Data AI Assistant'}</h1>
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
