import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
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
import type { FollowedPlayer } from '../types'
import { PlayerPicker } from './PlayerPicker'
import {
  DEFAULT_OPENROUTER_MODEL,
  listOpenRouterModels,
  sanitizeApiKey,
  testOpenRouterKey,
  type OpenRouterModel
} from '../lib/openrouter'
import {
  buildAiCoachSystemPrompt,
  exportStandaloneHtmlReport,
  parseAiCoachOutput
} from '../lib/aiCoach'
import { buildAssistantToolPolicy, runAiAgentTurn } from '../lib/aiAgent'

const KEY_STORAGE = 'rookmark.openrouter.key'
const MODEL_STORAGE = 'rookmark.openrouter.model'

const SUGGESTED_MODELS: OpenRouterModel[] = [
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek v4.1 Flash (Recomendado)', context: 128000 },
  { id: 'deepseek/deepseek-v4.1-pro', name: 'DeepSeek v4.1 Pro', context: 128000 },
  { id: 'moonshotai/kimi-k2.5', name: 'Kimi K2.5 (Moonshot)', context: 256000 },
  { id: 'moonshotai/kimi-k2', name: 'Kimi K2 (Moonshot)', context: 128000 },
  { id: 'z-ai/glm-5', name: 'GLM-5 (Z.ai)', context: 128000 },
  { id: 'z-ai/glm-4.7', name: 'GLM-4.7 (Z.ai)', context: 128000 },
  { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash', context: 1000000 },
  { id: 'google/gemini-2.5-pro', name: 'Gemini 2.5 Pro', context: 1000000 },
  { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4', context: 200000 },
  { id: 'openai/gpt-4.1-mini', name: 'GPT-4.1 Mini', context: 1000000 }
]

interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  userText?: string
  rawContent: string
  html?: string
  suggestions?: string[]
  model?: string
}

interface AiCoachPanelProps {
  fixedPlayerId?: string
}

export function AiCoachPanel({ fixedPlayerId }: AiCoachPanelProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision } = useDatabase()
  const { showToast } = useToast()

  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>(fixedPlayerId ?? '')
  const [apiKey, setApiKey] = useState<string>(() => localStorage.getItem(KEY_STORAGE) ?? '')
  const [model, setModel] = useState<string>(() => localStorage.getItem(MODEL_STORAGE) ?? DEFAULT_OPENROUTER_MODEL)
  const [models, setModels] = useState<OpenRouterModel[]>(SUGGESTED_MODELS)
  const [showKeyConfig, setShowKeyConfig] = useState<boolean>(() => !(localStorage.getItem(KEY_STORAGE) ?? '').trim())
  const [testingKey, setTestingKey] = useState(false)
  const [keyStatus, setKeyStatus] = useState<{ ok: boolean; text: string } | null>(null)

  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [streamingText, setStreamingText] = useState('')
  const [toolStatus, setToolStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [question, setQuestion] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const list = db.listFollowing()
    setFollowing(list)
    if (fixedPlayerId) {
      setSelectedPlayerId(fixedPlayerId)
    } else if (!selectedPlayerId || !db.getPlayerRecord(selectedPlayerId)) {
      setSelectedPlayerId(list[0]?.id ?? '')
    }
  }, [db, revision, fixedPlayerId, selectedPlayerId])

  // Load persisted AI Coach thread for the selected player from SQLite
  useEffect(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setStreamingText('')
    setBusy(false)
    if (!selectedPlayerId) {
      setTurns([])
      return
    }
    const raw = db.getSetting(`ai_coach_thread:${selectedPlayerId}`)
    if (!raw) {
      setTurns([])
      return
    }
    try {
      const parsed = JSON.parse(raw) as ChatTurn[]
      setTurns(Array.isArray(parsed) ? parsed : [])
    } catch {
      setTurns([])
    }
    return () => {
      abortRef.current?.abort()
    }
  }, [db, selectedPlayerId])

  const persistTurns = (playerId: string, nextTurns: ChatTurn[]) => {
    setTurns(nextTurns)
    void db.setSetting(`ai_coach_thread:${playerId}`, JSON.stringify(nextTurns))
  }

  useEffect(() => {
    let active = true
    listOpenRouterModels()
      .then((live) => {
        if (!active || !live.length) return
        const favoriteIds = new Set(SUGGESTED_MODELS.map((m) => m.id))
        const pinned = SUGGESTED_MODELS.map((fav) => {
          const found = live.find((m) => m.id === fav.id)
          return found ? { ...found, name: `★ ${found.name}` } : { ...fav, name: `★ ${fav.name}` }
        })
        const rest = live.filter((m) => !favoriteIds.has(m.id))
        setModels([...pinned, ...rest])
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const selectedPlayer = useMemo(
    () => (selectedPlayerId ? db.getPlayerRecord(selectedPlayerId) : null),
    [db, revision, selectedPlayerId]
  )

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
        // Load full model catalog in background
        listOpenRouterModels()
          .then((list) => {
            if (list.length) setModels(list)
          })
          .catch(() => undefined)
      } else {
        setKeyStatus({ ok: false, text: res.error ?? 'Error' })
      }
    } finally {
      setTestingKey(false)
    }
  }

  const sendPrompt = async (promptText: string, isInitial = false) => {
    if (!selectedPlayer || busy) return
    const cleanKey = sanitizeApiKey(apiKey)
    if (!cleanKey) {
      setShowKeyConfig(true)
      showToast(isEs ? 'Ingresa tu token de OpenRouter primero.' : 'Enter your OpenRouter token first.', 'error')
      return
    }

    const userTurn: ChatTurn | null = isInitial
      ? null
      : {
          id: `u-${Date.now()}`,
          role: 'user',
          userText: promptText,
          rawContent: promptText
        }

    const baseTurns = isInitial ? [] : [...turns, ...(userTurn ? [userTurn] : [])]
    if (!isInitial) persistTurns(selectedPlayer.id, baseTurns)
    else persistTurns(selectedPlayer.id, [])

    setBusy(true)
    setStreamingText('')
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const playerBrief = JSON.stringify({
        playerId: selectedPlayer.id,
        name: selectedPlayer.name,
        fideId: selectedPlayer.fideId,
        federation: selectedPlayer.federation,
        title: selectedPlayer.title,
        birthYear: selectedPlayer.birthYear
      })
      const systemPrompt = `${buildAiCoachSystemPrompt(isEs)}\n\n${buildAssistantToolPolicy(isEs)}`
      const question = isEs
        ? `Analiza al jugador ${selectedPlayer.name} (playerId: ${selectedPlayer.id}). Datos de identificación:\n${playerBrief}\n\nUsa las herramientas para obtener su perfil calibrado, torneos, partidas y momentos críticos. Después haz un diagnóstico profundo y humano como GM entrenador siguiendo las 5 secciones (Opinión del Maestro, Fortalezas vs Frenos, Radiografía por etapas y repertorio, Momentos instructivos clave y Plan de 4 semanas), y cierra con 4 sugerencias en <suggestions>.`
        : `Analyze player ${selectedPlayer.name} (playerId: ${selectedPlayer.id}). Identity data:\n${playerBrief}\n\nUse the tools to gather the calibrated profile, tournaments, games and critical moments. Then write a thorough, human GM-coach diagnostic following all 5 sections (Coach's Assessment, Real Strengths vs What's Costing Points, Phase & Repertoire Breakdown, Key Instructive Moments, and 4-Week Training Plan), and finish with 4 follow-ups in <suggestions>.`

      setToolStatus(isEs ? 'Iniciando análisis…' : 'Starting analysis…')
      const result = await runAiAgentTurn({
        apiKey: cleanKey,
        model,
        db,
        isEs,
        systemPrompt,
        question,
        history: baseTurns.map((t) => ({ role: t.role, content: t.rawContent })),
        signal: controller.signal,
        onDelta: (chunk) => setStreamingText((prev) => prev + chunk),
        onReset: () => setStreamingText(''),
        onStatus: setToolStatus
      })

      if (controller.signal.aborted) return
      if (!result.rawContent.trim()) {
        showToast(isEs ? 'La IA no devolvió contenido.' : 'The AI returned no content.', 'error')
        return
      }

      const modelLabel = models.find((m) => m.id === model)?.name ?? model
      const assistantTurn: ChatTurn = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        rawContent: result.rawContent,
        html: result.html,
        suggestions: result.suggestions,
        model: modelLabel
      }
      persistTurns(selectedPlayer.id, [...baseTurns, assistantTurn])
      setStreamingText('')
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        showToast((err as Error)?.message ?? 'Error OpenRouter', 'error')
      }
    } finally {
      abortRef.current = null
      setToolStatus(null)
      setBusy(false)
    }
  }

  const stopStream = () => {
    abortRef.current?.abort()
    setBusy(false)
  }

  const latestSuggestions = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'assistant' && turns[i].suggestions?.length) {
        return turns[i].suggestions!
      }
    }
    return []
  }, [turns])

  const combinedReportHtml = useMemo(
    () =>
      turns
        .filter((t) => t.role === 'assistant' && t.html)
        .map((t) => t.html!)
        .join('\n<hr class="ai-divider" />\n'),
    [turns]
  )

  return (
    <section className="ai-coach-panel">
      <div className="ai-coach-head">
        <div>
          <span className="kicker">
            <Sparkles size={13} /> OpenRouter · {isEs ? '100% navegador' : '100% browser'}
          </span>
          <h2>{isEs ? 'Entrenador IA (datos SQLite)' : 'AI Coach (SQLite data)'}</h2>
          <p className="muted">
            {isEs
              ? 'Usa los torneos, PGNs y análisis de Stockfish guardados en tu navegador para generar informes en HTML y planificar mejoras.'
              : 'Uses your local tournaments, PGNs, and Stockfish metrics to generate HTML reports and interactive coaching.'}
          </p>
        </div>
        <div className="ai-coach-head__actions">
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={() => setShowKeyConfig((v) => !v)}
          >
            <KeyRound size={14} />
            {apiKey.trim()
              ? isEs
                ? 'Token OpenRouter'
                : 'OpenRouter token'
              : isEs
                ? 'Configurar token'
                : 'Set token'}
          </button>
          {combinedReportHtml && selectedPlayer ? (
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={() => exportStandaloneHtmlReport(`Rookmark IA - ${selectedPlayer.name}`, combinedReportHtml)}
            >
              <Download size={14} /> {isEs ? 'Descargar HTML' : 'Download HTML'}
            </button>
          ) : null}
          {turns.length > 0 && !busy ? (
            <button
              type="button"
              className="icon-button"
              onClick={() => selectedPlayer && persistTurns(selectedPlayer.id, [])}
              title={isEs ? 'Limpiar conversación' : 'Clear chat'}
              aria-label={isEs ? 'Limpiar conversación' : 'Clear chat'}
            >
              <Trash2 size={15} />
            </button>
          ) : null}
        </div>
      </div>

      {showKeyConfig ? (
        <div className="ai-key-box">
          <div className="ai-key-box__row">
            <label className="field">
              <span>Token OpenRouter (solo guardado en este navegador)</span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => saveKey(e.target.value)}
                placeholder="sk-or-v1-..."
                autoComplete="off"
              />
            </label>
            <label className="field">
              <span>{isEs ? 'Modelo' : 'Model'}</span>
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
        </div>
      ) : null}

      <div className="ai-coach-launch">
        {!fixedPlayerId ? (
          <div className="field ai-player-select">
            <span>{isEs ? 'Jugador (directorio SQLite)' : 'Player (SQLite directory)'}</span>
            <PlayerPicker
              value={selectedPlayerId}
              onChange={setSelectedPlayerId}
              followed={following}
              selected={selectedPlayer}
              disabled={busy}
              placeholder={isEs ? 'Buscar jugador…' : 'Search player…'}
            />
          </div>
        ) : null}
        <button
          type="button"
          className="button button--primary"
          disabled={!selectedPlayer || busy}
          onClick={() => sendPrompt('', true)}
        >
          {busy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
          {turns.length > 0
            ? isEs
              ? 'Regenerar diagnóstico IA'
              : 'Regenerate AI report'
            : isEs
              ? 'Analizar jugador con IA (HTML)'
              : 'Analyze player with AI (HTML)'}
        </button>
        {busy ? (
          <button type="button" className="button button--outline button--sm" onClick={stopStream}>
            <Square size={14} /> {isEs ? 'Detener' : 'Stop'}
          </button>
        ) : null}
      </div>

      {toolStatus ? (
        <p className="ai-tool-status" role="status">
          <LoaderCircle size={14} className="spin" /> {toolStatus}
        </p>
      ) : null}

      {/* Rendered HTML Report & Chat Turns */}
      {turns.length > 0 || streamingText ? (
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
                <div
                  className="ai-html-report"
                  dangerouslySetInnerHTML={{ __html: turn.html ?? '' }}
                />
              </div>
            )
          )}

          {streamingText ? (
            <div
              className="ai-html-report is-streaming"
              dangerouslySetInnerHTML={{ __html: parseAiCoachOutput(streamingText).html }}
            />
          ) : null}

          {!busy && latestSuggestions.length > 0 ? (
            <div className="ai-suggestions">
              <span className="filter-label">
                {isEs ? 'Siguiente paso sugerido por la IA' : 'AI-suggested follow-ups'}
              </span>
              <div className="ai-suggestions__list">
                {latestSuggestions.map((sug) => (
                  <button
                    key={sug}
                    type="button"
                    className="preset-chip"
                    onClick={() => sendPrompt(sug, false)}
                  >
                    {sug}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {!busy && turns.length > 0 ? (
            <form
              className="ai-chat-form"
              onSubmit={(e) => {
                e.preventDefault()
                if (!question.trim()) return
                const q = question.trim()
                setQuestion('')
                void sendPrompt(q, false)
              }}
            >
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={
                  isEs
                    ? 'Pregunta algo al entrenador IA (ej. "Revisemos su peor error en finales")…'
                    : 'Ask the AI coach (e.g. "Let’s review her endgame mistakes")…'
                }
              />
              <button type="submit" className="button button--primary button--sm" disabled={!question.trim()}>
                <Send size={14} /> {isEs ? 'Enviar' : 'Send'}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
