import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  Database,
  Download,
  KeyRound,
  LoaderCircle,
  Send,
  Sparkles,
  Square,
  Trash2
} from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import {
  DEFAULT_OPENROUTER_MODEL,
  listOpenRouterModels,
  sanitizeApiKey,
  testOpenRouterKey,
  type OpenRouterModel
} from '../lib/openrouter'
import {
  exportSqlAssistantHtmlReport,
  runSqlAssistantTurn,
  type SqlQueryLogEntry
} from '../lib/sqlAssistant'

const KEY_STORAGE = 'rookmark.openrouter.key'
const MODEL_STORAGE = 'rookmark.openrouter.model'
const THREAD_KEY = 'ai_sql_assistant_thread'

const SUGGESTED_MODELS: OpenRouterModel[] = [
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek v4.1 Flash (Rápido / Barato)', context: 131072 },
  { id: 'google/gemini-2.5-flash', name: 'Google Gemini 2.5 Flash', context: 1000000 },
  { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4 (Análisis top)', context: 200000 },
  { id: 'openai/gpt-4o-mini', name: 'OpenAI GPT-4o Mini', context: 128000 }
]

interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  userText?: string
  rawContent: string
  html?: string
  suggestions?: string[]
  queries?: SqlQueryLogEntry[]
  model?: string
}

export function SqlAssistantPage() {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision } = useDatabase()
  const { showToast } = useToast()

  const [apiKey, setApiKey] = useState<string>(() => localStorage.getItem(KEY_STORAGE) ?? '')
  const [model, setModel] = useState<string>(() => localStorage.getItem(MODEL_STORAGE) ?? DEFAULT_OPENROUTER_MODEL)
  const [models, setModels] = useState<OpenRouterModel[]>(SUGGESTED_MODELS)
  const [showKeyConfig, setShowKeyConfig] = useState<boolean>(() => !(localStorage.getItem(KEY_STORAGE) ?? '').trim())
  const [testingKey, setTestingKey] = useState(false)
  const [keyStatus, setKeyStatus] = useState<{ ok: boolean; text: string } | null>(null)

  const [turns, setTurns] = useState<ChatTurn[]>(() => {
    const raw = db.getSetting(THREAD_KEY)
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw) as ChatTurn[]
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  const [busy, setBusy] = useState(false)
  const [liveSteps, setLiveSteps] = useState<SqlQueryLogEntry[]>([])
  const [question, setQuestion] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const threadEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const raw = db.getSetting(THREAD_KEY)
    if (!raw) return
    try {
      const parsed = JSON.parse(raw) as ChatTurn[]
      if (Array.isArray(parsed)) setTurns(parsed)
    } catch {
      // Ignore corrupt cache
    }
  }, [db, revision])

  useEffect(() => {
    let active = true
    listOpenRouterModels()
      .then((live) => {
        if (!active || !live.length) return
        const favIds = new Set(SUGGESTED_MODELS.map((m) => m.id))
        const pinned = SUGGESTED_MODELS.map((fav) => {
          const found = live.find((m) => m.id === fav.id)
          return found ? { ...found, name: `★ ${found.name}` } : { ...fav, name: `★ ${fav.name}` }
        })
        setModels([...pinned, ...live.filter((m) => !favIds.has(m.id))])
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const persistTurns = async (nextTurns: ChatTurn[]) => {
    setTurns(nextTurns)
    await db.setSetting(THREAD_KEY, JSON.stringify(nextTurns))
  }

  const saveKey = (value: string) => {
    setApiKey(value)
    const clean = sanitizeApiKey(value)
    if (clean) localStorage.setItem(KEY_STORAGE, clean)
    else localStorage.removeItem(KEY_STORAGE)
  }

  const saveModel = (value: string) => {
    setModel(value)
    localStorage.setItem(MODEL_STORAGE, value)
  }

  const handleTestKey = async () => {
    setTestingKey(true)
    setKeyStatus(null)
    try {
      const clean = sanitizeApiKey(apiKey)
      saveKey(clean)
      const res = await testOpenRouterKey(clean)
      if (res.ok) {
        const bal = res.balance !== undefined ? ` · $${res.balance.toFixed(2)}` : ''
        setKeyStatus({ ok: true, text: (isEs ? 'Token válido' : 'Valid token') + bal })
        setShowKeyConfig(false)
      } else {
        setKeyStatus({ ok: false, text: res.error ?? 'Error' })
      }
    } finally {
      setTestingKey(false)
    }
  }

  const starterPrompts = useMemo(
    () =>
      isEs
        ? [
            'Haz un gráfico de barras con las 10 jugadoras seguidas con mejor ACPL promedio (excluyendo anómalas)',
            'Compara torneos jugados, puntos y performance promedio de mis seguidas Sub-10 de Chile',
            '¿Cuáles son las 8 aperturas ECO donde más puntos o precisión logran mis seguidos?',
            'Muéstrame un ranking de blunders por partida y jugadas brillantes (!!) entre mis seguidos'
          ]
        : [
            'Plot a bar chart of the top 10 followed players by lowest average ACPL (excluding anomalous games)',
            'Compare tournaments played, points, and average performance for my U10 followed players',
            'Which 8 ECO openings yield the highest win rate and accuracy for my followed players?',
            'Rank my followed players by blunders per game and brilliant moves (!!)'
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
    if (!q || busy) return
    const cleanKey = sanitizeApiKey(apiKey)
    if (!cleanKey) {
      setShowKeyConfig(true)
      showToast(isEs ? 'Ingresa tu token de OpenRouter primero.' : 'Enter your OpenRouter token first.', 'error')
      return
    }

    const previousTurns = turns
    const userTurn: ChatTurn = { id: `u-${Date.now()}`, role: 'user', userText: q, rawContent: q }
    const nextWithUser = [...turns, userTurn]
    setTurns(nextWithUser)
    setLiveSteps([])
    setBusy(true)

    const controller = new AbortController()
    abortRef.current = controller

    window.setTimeout(() => threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60)

    try {
      const history = previousTurns.map((t) => ({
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
          setLiveSteps((prev) => [...prev, entry])
        }
      })

      if (controller.signal.aborted || !result.html.trim()) {
        setTurns(previousTurns)
        return
      }

      const modelLabel = models.find((m) => m.id === model)?.name ?? model
      await persistTurns([
        ...nextWithUser,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          rawContent: result.rawContent,
          html: result.html,
          suggestions: result.suggestions,
          queries: result.queries,
          model: modelLabel
        }
      ])
      setLiveSteps([])
      window.setTimeout(() => threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 80)
    } catch (err) {
      setTurns(previousTurns)
      if ((err as Error)?.name !== 'AbortError') {
        showToast((err as Error)?.message ?? 'Error OpenRouter', 'error')
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setBusy(false)
    }
  }

  return (
    <div className="page sql-assistant">
      <header className="page-header">
        <div>
          <span className="kicker">
            <Database size={13} /> SQLite + OpenRouter Tools
          </span>
          <h1>{isEs ? 'Asistente de Datos IA' : 'SQL AI Data Assistant'}</h1>
          <p>
            {isEs
              ? 'Pregunta libremente sobre tus torneos, jugadores, Stockfish y partidas. La IA consulta tu SQLite local con SQL de solo lectura y responde con tablas y gráficos.'
              : 'Ask anything about your tournaments, players, Stockfish metrics, and PGNs. The AI queries your local SQLite safely via read-only SQL and renders tables & charts.'}
          </p>
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={() => setShowKeyConfig((v) => !v)}
          >
            <KeyRound size={14} />
            {apiKey.trim() ? (isEs ? 'Modelo / API' : 'Model / API') : isEs ? 'Configurar IA' : 'Set up AI'}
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
              <button
                type="button"
                className="icon-button"
                onClick={() => void persistTurns([])}
                disabled={busy}
                title={isEs ? 'Limpiar conversación' : 'Clear conversation'}
              >
                <Trash2 size={15} />
              </button>
            </>
          ) : null}
        </div>
      </header>

      {showKeyConfig ? (
        <section className="ai-key-box">
          <div className="ai-key-box__row">
            <label className="field">
              <span>{isEs ? 'Token OpenRouter (solo local)' : 'OpenRouter token (local only)'}</span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => saveKey(e.target.value)}
                placeholder="sk-or-v1-..."
                autoComplete="off"
              />
            </label>
            <label className="field">
              <span>{isEs ? 'Modelo (con soporte tool-calling)' : 'Model (tool-calling)'}</span>
              <select value={model} onChange={(e) => saveModel(e.target.value)}>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={handleTestKey}
              disabled={testingKey || !apiKey.trim()}
            >
              {testingKey ? <LoaderCircle size={14} className="spin" /> : <CheckCircle2 size={14} />}
              {isEs ? 'Probar y guardar' : 'Test & save'}
            </button>
          </div>
          {keyStatus ? (
            <p className={keyStatus.ok ? 'ai-key-status is-ok' : 'ai-key-status is-err'}>{keyStatus.text}</p>
          ) : null}
        </section>
      ) : null}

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
                  <span>{turn.userText}</span>
                </div>
              ) : (
                <div className="ai-assistant-block" key={turn.id}>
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
                            ? `Consultas SQL ejecutadas (${turn.queries.length})`
                            : `Executed SQL queries (${turn.queries.length})`}
                        </span>
                      </summary>
                      <div className="sql-audit-box__list">
                        {turn.queries.map((q, idx) => (
                          <div className="sql-audit-item" key={`${turn.id}-q-${idx}`}>
                            <div className="sql-audit-item__meta">
                              <strong>#{idx + 1}{q.purpose ? ` · ${q.purpose}` : ''}</strong>
                              <span className={q.error ? 'move-glyph move-glyph--blunder' : 'soft-badge'}>
                                {q.error
                                  ? `Error: ${q.error}`
                                  : `${q.rowCount} ${isEs ? 'filas' : 'rows'}${q.truncated ? ' (max 100)' : ''}`}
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
                </div>
              )
            )}

            {busy ? (
              <div className="sql-step-banner" role="status">
                <LoaderCircle size={15} className="spin" />
                <div>
                  <strong>
                    {liveSteps.length === 0
                      ? isEs
                        ? 'Planificando consulta SQL...'
                        : 'Planning SQL query...'
                      : isEs
                        ? `Ejecutadas ${liveSteps.length} consulta(s) SQL · Generando respuesta visual...`
                        : `Executed ${liveSteps.length} SQL querie(s) · Rendering response...`}
                  </strong>
                  {liveSteps.length > 0 ? (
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
          className="ai-chat-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!question.trim() || busy) return
            const q = question.trim()
            setQuestion('')
            void sendQuestion(q)
          }}
        >
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              isEs
                ? 'Haz una pregunta sobre tu base SQLite (ej. "¿Qué jugadora mejoró más su ACPL?")…'
                : 'Ask anything about your SQLite database (e.g. "Who improved ACPL the most?")…'
            }
          />
          {busy ? (
            <button type="button" className="button button--outline button--sm" onClick={() => abortRef.current?.abort()}>
              <Square size={14} /> {isEs ? 'Detener' : 'Stop'}
            </button>
          ) : (
            <button type="submit" className="button button--primary button--sm" disabled={!question.trim()}>
              <Send size={14} /> {isEs ? 'Consultar' : 'Ask'}
            </button>
          )}
        </form>
      </section>
    </div>
  )
}
