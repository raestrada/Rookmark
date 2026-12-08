import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Download,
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
import { AiStatusStrip, useOpenRouterConfig } from './AiStatusStrip'
import { PlayerPicker } from './PlayerPicker'
import { sanitizeApiKey } from '../lib/openrouter'
import {
  buildAiCoachSystemPrompt,
  exportStandaloneHtmlReport,
  parseAiCoachOutput
} from '../lib/aiCoach'
import { buildAssistantToolPolicy, runAiAgentTurn } from '../lib/aiAgent'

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
  const { apiKey, setApiKey, model, setModel, modelLabel } = useOpenRouterConfig()
  const [showKeyConfig, setShowKeyConfig] = useState(false)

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

  const selectedPlayer = useMemo(
    () => (selectedPlayerId ? db.getPlayerRecord(selectedPlayerId) : null),
    [db, revision, selectedPlayerId]
  )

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

      <AiStatusStrip
        apiKey={apiKey}
        onApiKeyChange={setApiKey}
        model={model}
        onModelChange={setModel}
        disabled={busy}
        forceOpen={showKeyConfig}
        onForceOpenChange={setShowKeyConfig}
      />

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
