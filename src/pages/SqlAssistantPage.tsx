import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronRight,
  Database,
  Download,
  History,
  LoaderCircle,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2
} from 'lucide-react'
import type { RookmarkDatabase } from '../db/database'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { AiStatusStrip, useOpenRouterConfig } from '../components/AiStatusStrip'
import { sanitizeApiKey } from '../lib/openrouter'
import {
  exportSqlAssistantHtmlReport,
  runSqlAssistantTurn,
  type SqlQueryLogEntry
} from '../lib/sqlAssistant'

const SESSIONS_KEY = 'ai_sql_assistant_sessions'
const SESSIONS_LS_KEY = 'rookmark.sql_assistant.sessions'
const LEGACY_THREAD_KEY = 'ai_sql_assistant_thread'

let turnSeq = 0
function nextTurnId(prefix: 'u' | 'a' | 'sql'): string {
  turnSeq += 1
  return `${prefix}-${Date.now()}-${turnSeq}`
}

interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  userText?: string
  rawContent: string
  html?: string
  suggestions?: string[]
  queries?: SqlQueryLogEntry[]
  model?: string
  isError?: boolean
  retryQuestion?: string
}

interface SqlAssistantSession {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  turns: ChatTurn[]
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildSessionTitle(question: string): string {
  const normalized = question.replace(/\s+/g, ' ').trim()
  if (normalized.length <= 64) return normalized
  return `${normalized.slice(0, 61)}...`
}

function sortSessionsDesc(items: SqlAssistantSession[]): SqlAssistantSession[] {
  return [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function normalizeSessionList(raw: unknown): SqlAssistantSession[] | null {
  if (!Array.isArray(raw)) return null
  const valid = raw.filter(
    (item): item is SqlAssistantSession =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as SqlAssistantSession).id === 'string' &&
      Array.isArray((item as SqlAssistantSession).turns)
  )
  return sortSessionsDesc(valid)
}

function loadSessions(db: RookmarkDatabase): SqlAssistantSession[] {
  const dbRaw = db.getSetting(SESSIONS_KEY)
  if (typeof dbRaw === 'string') {
    try {
      const normalized = normalizeSessionList(JSON.parse(dbRaw))
      if (normalized) return normalized
    } catch {
      // Fall back to localStorage / legacy migration below
    }
  }

  try {
    const lsRaw = localStorage.getItem(SESSIONS_LS_KEY)
    if (lsRaw) {
      const normalized = normalizeSessionList(JSON.parse(lsRaw))
      if (normalized && normalized.length > 0) return normalized
    }
  } catch {
    // Ignore localStorage parse failures
  }

  const legacyRaw = db.getSetting(LEGACY_THREAD_KEY)
  if (legacyRaw) {
    try {
      const legacyTurns = JSON.parse(legacyRaw) as ChatTurn[]
      if (Array.isArray(legacyTurns) && legacyTurns.length > 0) {
        const firstUser = legacyTurns.find((t) => t.role === 'user')
        const now = new Date().toISOString()
        return [
          {
            id: `migrated-${Date.now()}`,
            title: buildSessionTitle(firstUser?.userText ?? firstUser?.rawContent ?? 'Conversación guardada'),
            createdAt: now,
            updatedAt: now,
            turns: legacyTurns
          }
        ]
      }
    } catch {
      // Ignore corrupt legacy thread
    }
  }

  return []
}

function formatShortDate(iso: string, isEs: boolean): string {
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    return new Intl.DateTimeFormat(isEs ? 'es-CL' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(d)
  } catch {
    return ''
  }
}

export function SqlAssistantPage() {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision } = useDatabase()
  const { showToast } = useToast()
  const confirm = useConfirm()

  const { apiKey, setApiKey, model, setModel, modelLabel } = useOpenRouterConfig()
  const [showKeyConfig, setShowKeyConfig] = useState(false)

  const initialSessions = useMemo(() => loadSessions(db), [db])
  const [sessions, setSessions] = useState<SqlAssistantSession[]>(initialSessions)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => initialSessions[0]?.id ?? null)

  const [busy, setBusy] = useState(false)
  const [liveSteps, setLiveSteps] = useState<SqlQueryLogEntry[]>([])
  const [liveStatus, setLiveStatus] = useState<string>('')
  const [question, setQuestion] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const threadEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions
  const activeSessionIdRef = useRef(activeSessionId)
  activeSessionIdRef.current = activeSessionId
  const busyRef = useRef(busy)
  busyRef.current = busy

  useEffect(() => {
    if (busyRef.current) return
    const loaded = loadSessions(db)
    setSessions(loaded)
    setActiveSessionId((prev) => {
      if (prev && loaded.some((s) => s.id === prev)) return prev
      if (prev === null && sessionsRef.current.length > 0) return null
      return loaded[0]?.id ?? null
    })
  }, [db, revision])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 68), 220)}px`
  }, [question])

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  )
  const turns = activeSession?.turns ?? []

  const persistSessions = async (nextSessions: SqlAssistantSession[]) => {
    const sorted = sortSessionsDesc(nextSessions)
    sessionsRef.current = sorted
    setSessions(sorted)
    const serialized = JSON.stringify(sorted)
    try {
      localStorage.setItem(SESSIONS_LS_KEY, serialized)
    } catch {
      // Ignore localStorage quota failures; SQLite persists cleanly
    }
    await db.setSetting(SESSIONS_KEY, serialized)
  }

  const updateSessionTurns = async (sessionId: string, updater: (session: SqlAssistantSession) => SqlAssistantSession) => {
    const next = sessionsRef.current.map((s) => (s.id === sessionId ? updater(s) : s))
    await persistSessions(next)
  }

  const startNewChat = () => {
    if (busy) return
    setActiveSessionId(null)
    activeSessionIdRef.current = null
    setLiveSteps([])
    window.setTimeout(() => textareaRef.current?.focus(), 40)
  }

  const deleteSession = async (sessionId: string) => {
    if (busy && activeSessionIdRef.current === sessionId) return
    const next = sessionsRef.current.filter((s) => s.id !== sessionId)
    if (activeSessionIdRef.current === sessionId) {
      const nextActive = next[0]?.id ?? null
      setActiveSessionId(nextActive)
      activeSessionIdRef.current = nextActive
    }
    await persistSessions(next)
    showToast(isEs ? 'Conversación eliminada.' : 'Conversation deleted.', 'info')
  }

  const clearAllSessions = async () => {
    if (busy || sessionsRef.current.length === 0) return
    const ok = await confirm({
      title: isEs ? 'Limpiar historial' : 'Clear history',
      message: isEs
        ? '¿Eliminar todo el historial guardado de consultas SQL?'
        : 'Delete all saved SQL assistant conversations?',
      confirmLabel: isEs ? 'Eliminar historial' : 'Clear history',
      cancelLabel: isEs ? 'Cancelar' : 'Cancel',
      destructive: true
    })
    if (!ok) return
    setActiveSessionId(null)
    activeSessionIdRef.current = null
    await persistSessions([])
    showToast(isEs ? 'Historial limpiado.' : 'History cleared.', 'info')
  }

  const starterPrompts = useMemo(
    () =>
      isEs
        ? [
            'Haz un gráfico de barras con las 10 jugadoras seguidas con mejor ACPL promedio (excluyendo anómalas)',
            'Compara torneos jugados, puntos y performance promedio de mis seguidas Sub-10 de Chile',
            'Analiza con Stockfish WASM la partida más reciente de mi jugadora favorita y evalúa su error crítico',
            'Busca en mis partidas dónde se jugó la Siciliana (1. e4 c5 2. Nf3) y resume sus estadísticas W/D/L'
          ]
        : [
            'Plot a bar chart of the top 10 followed players by lowest average ACPL (excluding anomalous games)',
            'Compare tournaments played, points, and average performance for my U10 followed players',
            'Analyze my top player’s latest game with Stockfish WASM and evaluate its critical blunder',
            'Search all stored games for the Sicilian (1. e4 c5 2. Nf3) and summarize W/D/L stats'
          ],
    [isEs]
  )

  const latestSuggestions = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'assistant' && turns[i].suggestions?.length) return turns[i].suggestions!
    }
    return []
  }, [turns])

  const sendQuestion = async (promptText: string) => {
    const q = promptText.trim()
    if (!q || busyRef.current) return
    const cleanKey = sanitizeApiKey(apiKey)
    if (!cleanKey) {
      setShowKeyConfig(true)
      showToast(isEs ? 'Ingresa tu token de OpenRouter primero.' : 'Enter your OpenRouter token first.', 'error')
      return
    }

    const now = new Date().toISOString()
    const userTurn: ChatTurn = { id: nextTurnId('u'), role: 'user', userText: q, rawContent: q }
    const existingSession = sessionsRef.current.find((s) => s.id === activeSessionIdRef.current) ?? null
    const previousTurns = existingSession ? existingSession.turns : []
    const targetSessionId = existingSession ? existingSession.id : nextTurnId('sql')

    const nextSessionsWithUser: SqlAssistantSession[] = existingSession
      ? sessionsRef.current.map((s) =>
          s.id === existingSession.id ? { ...s, updatedAt: now, turns: [...s.turns, userTurn] } : s
        )
      : [
          {
            id: targetSessionId,
            title: buildSessionTitle(q),
            createdAt: now,
            updatedAt: now,
            turns: [userTurn]
          },
          ...sessionsRef.current
        ]

    setActiveSessionId(targetSessionId)
    activeSessionIdRef.current = targetSessionId
    setQuestion('')
    setLiveSteps([])
    setLiveStatus('')
    setBusy(true)
    busyRef.current = true

    const collectedSteps: SqlQueryLogEntry[] = []
    const controller = new AbortController()
    abortRef.current = controller

    await persistSessions(nextSessionsWithUser)
    window.setTimeout(() => threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60)

    try {
      const history = previousTurns
        .filter((t) => !t.isError)
        .map((t) => ({
          role: t.role,
          content: t.role === 'user' ? t.userText ?? t.rawContent : t.rawContent
        }))

      const result = await runSqlAssistantTurn({
        apiKey: cleanKey,
        model,
        db,
        history,
        question: q,
        isEs,
        signal: controller.signal,
        onStep: (entry) => {
          collectedSteps.push(entry)
          setLiveSteps((prev) => [...prev, entry])
          setLiveStatus('')
        },
        onProgress: (_toolName, detail) => {
          setLiveStatus(detail)
        }
      })

      if (controller.signal.aborted) {
        await updateSessionTurns(targetSessionId, (s) => ({
          ...s,
          updatedAt: new Date().toISOString(),
          turns: [
            ...s.turns,
            {
              id: nextTurnId('a'),
              role: 'assistant',
              rawContent: '',
              html: `<p><em>${isEs ? 'Consulta detenida antes de finalizar.' : 'Query stopped before completion.'}</em></p>`,
              queries: collectedSteps,
              isError: true,
              retryQuestion: q
            }
          ]
        }))
        setLiveSteps([])
        setLiveStatus('')
        return
      }

      await updateSessionTurns(targetSessionId, (s) => ({
        ...s,
        updatedAt: new Date().toISOString(),
        turns: [
          ...s.turns,
          {
            id: nextTurnId('a'),
            role: 'assistant',
            rawContent: result.rawContent,
            html: result.html,
            suggestions: result.suggestions,
            queries: result.queries,
            model: modelLabel
          }
        ]
      }))
      setLiveSteps([])
      setLiveStatus('')
      window.setTimeout(() => threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 80)
    } catch (err) {
      const isAbort = (err as Error)?.name === 'AbortError'
      const errMessage = isAbort
        ? isEs
          ? 'Consulta detenida por el usuario.'
          : 'Query stopped by user.'
        : (err as Error)?.message ?? 'Error OpenRouter'

      await updateSessionTurns(targetSessionId, (s) => ({
        ...s,
        updatedAt: new Date().toISOString(),
        turns: [
          ...s.turns,
          {
            id: nextTurnId('a'),
            role: 'assistant',
            rawContent: errMessage,
            html: `<p><strong>${isEs ? 'No se pudo completar la respuesta' : 'Could not complete response'}:</strong> ${escapeHtml(errMessage)}</p>`,
            queries: collectedSteps,
            isError: true,
            retryQuestion: q
          }
        ]
      }))
      setLiveSteps([])
      setLiveStatus('')
      if (!isAbort) {
        showToast(errMessage, 'error')
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setBusy(false)
      busyRef.current = false
    }
  }

  return (
    <div className="page sql-assistant">
      <header className="page-header">
        <div>
          <span className="kicker">
            <Database size={13} /> SQLite + Stockfish WASM + Tools
          </span>
          <h1>{isEs ? 'Asistente de Datos y Ajedrez IA' : 'SQL & Chess Engine AI Assistant'}</h1>
          <p>
            {isEs
              ? 'Pregunta libremente sobre tus torneos, jugadores, Stockfish WASM y partidas. La IA consulta SQLite en solo lectura, inspecciona PGNs, busca posiciones y evalúa variantes con Stockfish local.'
              : 'Ask anything about your tournaments, players, PGNs, and Stockfish WASM. The AI runs read-only SQL, searches positions, inspects games, and evaluates lines with local Stockfish.'}
          </p>
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={startNewChat}
            disabled={busy || (!activeSession && turns.length === 0)}
          >
            <MessageSquarePlus size={14} />
            {isEs ? 'Nuevo chat' : 'New chat'}
          </button>
          {turns.length > 0 ? (
            <>
              <button
                type="button"
                className="button button--outline button--sm"
                onClick={() =>
                  exportSqlAssistantHtmlReport({
                    turns: turns.map((t) => ({
                      role: t.role,
                      text: t.userText,
                      html: t.html,
                      model: t.model,
                      queries: t.queries
                    })),
                    isEs
                  })
                }
              >
                <Download size={14} /> {isEs ? 'Exportar HTML' : 'Export HTML'}
              </button>
              {activeSession ? (
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void deleteSession(activeSession.id)}
                  disabled={busy}
                  title={isEs ? 'Eliminar esta conversación' : 'Delete this conversation'}
                >
                  <Trash2 size={15} />
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </header>

      <AiStatusStrip
        apiKey={apiKey}
        onApiKeyChange={setApiKey}
        model={model}
        onModelChange={setModel}
        disabled={busy}
        forceOpen={showKeyConfig}
        onForceOpenChange={setShowKeyConfig}
      />

      <div className="sql-assistant-grid">
        <aside className="coach-card sql-history-panel" aria-label={isEs ? 'Historial de consultas' : 'Chat history'}>
          <div className="sql-history-panel__head">
            <span className="sql-history-panel__title">
              <History size={14} />
              {isEs ? 'Historial' : 'History'}
              {sessions.length > 0 ? <small className="soft-badge">{sessions.length}</small> : null}
            </span>
            <div className="sql-history-panel__actions">
              <button
                type="button"
                className="button button--outline button--xs"
                onClick={startNewChat}
                disabled={busy}
                title={isEs ? 'Iniciar nuevo chat' : 'Start new chat'}
              >
                <MessageSquarePlus size={13} />
                {isEs ? 'Nuevo' : 'New'}
              </button>
              {sessions.length > 1 ? (
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void clearAllSessions()}
                  disabled={busy}
                  title={isEs ? 'Eliminar todo el historial' : 'Delete all history'}
                >
                  <Trash2 size={13} />
                </button>
              ) : null}
            </div>
          </div>

          {sessions.length === 0 ? (
            <p className="muted sql-history-empty">
              {isEs
                ? 'Tus consultas quedarán guardadas automáticamente en la base local.'
                : 'Your conversations are saved automatically in the local database.'}
            </p>
          ) : (
            <ul className="sql-history-list">
              {sessions.map((session) => {
                const isActive = session.id === activeSessionId
                return (
                  <li key={session.id} className={`sql-history-item${isActive ? ' is-active' : ''}`}>
                    <button
                      type="button"
                      className="sql-history-item__select"
                      onClick={() => {
                        if (busy && activeSessionId !== session.id) return
                        setActiveSessionId(session.id)
                      }}
                    >
                      <span className="sql-history-item__title">{session.title}</span>
                      <span className="sql-history-item__meta">
                        {formatShortDate(session.updatedAt, isEs)} · {session.turns.length}{' '}
                        {isEs ? 'msgs' : 'msgs'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="sql-history-item__delete"
                      onClick={(e) => {
                        e.stopPropagation()
                        void deleteSession(session.id)
                      }}
                      disabled={busy && isActive}
                      aria-label={isEs ? `Eliminar ${session.title}` : `Delete ${session.title}`}
                      title={isEs ? 'Eliminar conversación' : 'Delete conversation'}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </aside>

        <section className="coach-card sql-assistant__workspace">
          {turns.length === 0 ? (
            <div className="sql-assistant__empty">
              <Sparkles size={24} />
              <h2>{isEs ? 'Explora toda tu base SQLite conversando' : 'Explore your entire SQLite database via chat'}</h2>
              <p className="muted">
                {isEs
                  ? 'Solo se ejecutan consultas SELECT locales en tu navegador. Los resultados agregados se transforman en tablas y gráficos SVG.'
                  : 'Only local read-only SELECT queries run in your browser. Aggregated results are rendered into tables and SVG charts.'}
              </p>
              <div className="ai-suggestions__list">
                {starterPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="preset-chip"
                    disabled={busy}
                    onClick={() => void sendQuestion(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="ai-thread">
              {turns.map((turn) =>
                turn.role === 'user' ? (
                  <div className="ai-user-bubble" key={turn.id}>
                    <span style={{ whiteSpace: 'pre-wrap' }}>{turn.userText}</span>
                  </div>
                ) : (
                  <div className={`ai-assistant-block${turn.isError ? ' sql-error-turn' : ''}`} key={turn.id}>
                    {turn.model ? (
                      <div className="ai-model-badge">
                        <Sparkles size={12} />
                        <span>
                          {isEs ? 'Generado con' : 'Generated with'} <strong>{turn.model}</strong>
                        </span>
                      </div>
                    ) : null}

                    {turn.queries && turn.queries.length > 0 ? (
                      <details className="sql-audit-box">
                        <summary>
                          <ChevronRight size={13} />
                          <Database size={12} />
                          <span>
                            {isEs
                              ? `Herramientas / SQL ejecutadas (${turn.queries.length})`
                              : `Executed tools / SQL (${turn.queries.length})`}
                          </span>
                        </summary>
                        <div className="sql-audit-box__list">
                          {turn.queries.map((q, idx) => (
                            <div className="sql-audit-item" key={`${turn.id}-q-${idx}`}>
                              <div className="sql-audit-item__meta">
                                <strong>
                                  #{idx + 1}
                                  {q.toolName ? ` · ${q.toolName}` : ''}
                                  {q.purpose ? ` · ${q.purpose}` : ''}
                                </strong>
                                <span className={q.error ? 'move-glyph move-glyph--blunder' : 'soft-badge'}>
                                  {q.error
                                    ? `Error: ${q.error}`
                                    : q.summary
                                      ? q.summary
                                      : `${q.rowCount} ${isEs ? 'ítems' : 'items'}${q.truncated ? ' (max)' : ''}`}
                                </span>
                              </div>
                              <code>{q.sql}</code>
                            </div>
                          ))}
                        </div>
                      </details>
                    ) : null}

                    <div
                      className="ai-html-report ai-html-report--rich"
                      dangerouslySetInnerHTML={{ __html: turn.html ?? '' }}
                    />

                    {turn.isError && turn.retryQuestion ? (
                      <div className="sql-error-turn__actions">
                        <button
                          type="button"
                          className="button button--outline button--xs"
                          disabled={busy}
                          onClick={() => void sendQuestion(turn.retryQuestion!)}
                        >
                          <RotateCcw size={13} />
                          {isEs ? 'Reintentar' : 'Retry'}
                        </button>
                      </div>
                    ) : null}
                  </div>
                )
              )}

              {busy ? (
                <div className="sql-step-banner" role="status">
                  <LoaderCircle size={15} className="spin" />
                  <div>
                    <strong>
                      {liveStatus
                        ? liveStatus
                        : liveSteps.length === 0
                          ? isEs
                            ? 'Planificando herramientas / consulta SQL...'
                            : 'Planning tools / SQL query...'
                          : isEs
                            ? `Ejecutadas ${liveSteps.length} herramienta(s) · Generando respuesta visual...`
                            : `Executed ${liveSteps.length} tool(s) · Rendering response...`}
                    </strong>
                    {liveSteps.length > 0 && !liveStatus ? (
                      <small>{liveSteps[liveSteps.length - 1].purpose || liveSteps[liveSteps.length - 1].sql}</small>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {!busy && latestSuggestions.length > 0 ? (
                <div className="ai-suggestions">
                  <span className="filter-label">
                    {isEs ? 'Preguntas sugeridas' : 'Suggested follow-ups'}
                  </span>
                  <div className="ai-suggestions__list">
                    {latestSuggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        className="preset-chip"
                        onClick={() => void sendQuestion(sug)}
                      >
                        {sug}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div ref={threadEndRef} />
            </div>
          )}

          <form
            className="sql-composer"
            onSubmit={(e) => {
              e.preventDefault()
              if (!question.trim() || busy) return
              const q = question.trim()
              void sendQuestion(q)
            }}
          >
            <textarea
              ref={textareaRef}
              rows={3}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (!question.trim() || busy) return
                  const q = question.trim()
                  void sendQuestion(q)
                }
              }}
              placeholder={
                isEs
                  ? 'Escribe tu consulta en una o varias líneas (Shift+Enter para nueva línea)…'
                  : 'Write your query across one or more lines (Shift+Enter for new line)…'
              }
            />
            <div className="sql-composer__footer">
              <span className="sql-composer__hint">
                {isEs ? 'Enter enviar · Shift+Enter nueva línea' : 'Enter to send · Shift+Enter new line'}
              </span>
              {busy ? (
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => abortRef.current?.abort()}
                >
                  <Square size={14} /> {isEs ? 'Detener' : 'Stop'}
                </button>
              ) : (
                <button type="submit" className="button button--primary button--sm" disabled={!question.trim()}>
                  <Send size={14} /> {isEs ? 'Consultar' : 'Ask'}
                </button>
              )}
            </div>
          </form>
        </section>
      </div>
    </div>
  )
}
