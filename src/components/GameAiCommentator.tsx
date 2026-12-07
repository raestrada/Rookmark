import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  Download,
  GraduationCap,
  KeyRound,
  LoaderCircle,
  MessageSquareText,
  Send,
  Sparkles,
  Square,
  Trash2,
  UserCheck
} from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { EngineLine, FollowedPlayer, Game, MoveAnalysis } from '../types'
import type { GameReplay } from '../lib/pgn'
import {
  DISPLAY_MOVE_GLYPH,
  getDisplayMoveCategory,
  type DisplayMoveCategory,
  type FullGameAnalysis
} from '../engine/analysis'
import {
  DEFAULT_OPENROUTER_MODEL,
  listOpenRouterModels,
  sanitizeApiKey,
  testOpenRouterKey,
  type OpenRouterModel
} from '../lib/openrouter'
import {
  buildCurrentMoveCommentaryPrompt,
  buildGameCommentaryContext,
  buildGameCommentarySystemPrompt,
  detectPlayerSideInGame,
  exportStandaloneHtmlReport,
  parseAiCoachOutput
} from '../lib/aiCoach'
import { buildAssistantToolPolicy, runAiAgentTurn } from '../lib/aiAgent'
import { cx } from '../lib/utils'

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

interface GameAiCommentatorProps {
  game: Game
  replay: GameReplay
  analysis: FullGameAnalysis | null
  bookPlies: number
  following: FollowedPlayer[]
  linkedIds: Set<string>
  currentPly: number
  currentFen: string
  currentMoveLabel: string | null
  currentMoveAnalysis: MoveAnalysis | null
  currentCategoryLabel: string | null
  engineLines: EngineLine[]
  onJumpToPly: (ply: number) => void
}

export function GameAiCommentator({
  game,
  replay,
  analysis,
  bookPlies,
  following,
  linkedIds,
  currentPly,
  currentFen,
  currentMoveLabel,
  currentMoveAnalysis,
  currentCategoryLabel,
  engineLines,
  onJumpToPly
}: GameAiCommentatorProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db } = useDatabase()
  const { showToast } = useToast()

  // Auto-detect a followed player participating in this game (linked or name match)
  const defaultFocusId = useMemo(() => {
    const linked = following.find((p) => linkedIds.has(p.id))
    if (linked) return linked.id
    const matched = following.find((p) => detectPlayerSideInGame(game, p) !== null)
    return matched?.id ?? ''
  }, [following, linkedIds, game])

  const [focusPlayerId, setFocusPlayerId] = useState<string>(defaultFocusId)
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
    setFocusPlayerId(defaultFocusId)
  }, [game.id, defaultFocusId])

  const focusPlayer = useMemo(
    () => following.find((p) => p.id === focusPlayerId) ?? null,
    [following, focusPlayerId]
  )

  const focusSide = useMemo(
    () => (focusPlayer ? detectPlayerSideInGame(game, focusPlayer) : null),
    [game, focusPlayer]
  )

  const storageKey = `ai_game_commentary:${game.id}:${focusPlayerId || 'general'}`

  useEffect(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setStreamingText('')
    setBusy(false)
    const raw = db.getSetting(storageKey)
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
  }, [db, storageKey])

  const persistTurns = (nextTurns: ChatTurn[]) => {
    setTurns(nextTurns)
    void db.setSetting(storageKey, JSON.stringify(nextTurns))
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

  const sendPrompt = async (promptText: string, isInitial = false, displayLabel?: string) => {
    if (busy) return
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
          userText: displayLabel ?? promptText,
          rawContent: promptText
        }

    const baseTurns = isInitial ? [] : [...turns, ...(userTurn ? [userTurn] : [])]
    if (!isInitial) persistTurns(baseTurns)
    else persistTurns([])

    setBusy(true)
    setStreamingText('')
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const gameContext = buildGameCommentaryContext(db, game, replay, analysis, focusPlayer)
      const systemPrompt = `${buildGameCommentarySystemPrompt(isEs, focusPlayer?.name ?? null)}\n\n${buildAssistantToolPolicy(isEs)}`
      const question = isEs
        ? `Datos completos de la partida (PGN + Stockfish + perfil del alumno). game_id: ${game.id}${focusPlayer ? ` · focus_player_id: ${focusPlayer.id}` : ''}\n\n${gameContext}\n\nUsa las herramientas (inspect_game, get_player_profile, evaluate_position) para verificar y ampliar estos datos. Después realiza el comentario completo de esta partida como un Gran Maestro didáctico siguiendo las 5 secciones HTML y termina con 4 preguntas en <suggestions>.`
        : `Complete game data (PGN + Stockfish + student profile). game_id: ${game.id}${focusPlayer ? ` · focus_player_id: ${focusPlayer.id}` : ''}\n\n${gameContext}\n\nUse the tools (inspect_game, get_player_profile, evaluate_position) to verify and expand this data. Then deliver the complete didactic GM commentary following all 5 HTML sections and finish with 4 follow-up questions in <suggestions>.`

      setToolStatus(isEs ? 'Preparando comentario…' : 'Preparing commentary…')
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
      if (!result.rawContent.trim()) return
      const modelLabel = models.find((m) => m.id === model)?.name ?? model
      const assistantTurn: ChatTurn = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        rawContent: result.rawContent,
        html: result.html,
        suggestions: result.suggestions,
        model: modelLabel
      }
      persistTurns([...baseTurns, assistantTurn])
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

  const explainCurrentPosition = () => {
    const prompt = buildCurrentMoveCommentaryPrompt({
      isEs,
      ply: currentPly,
      moveLabel: currentMoveLabel,
      fen: currentFen,
      categoryLabelText: currentCategoryLabel,
      bestMoveSan: currentMoveAnalysis?.bestMoveSan ?? null,
      cpLoss: currentMoveAnalysis?.centipawnLoss ?? null,
      engineLines
    })
    const label = currentMoveLabel
      ? isEs
        ? `Explícame la jugada ${currentMoveLabel}`
        : `Explain move ${currentMoveLabel}`
      : isEs
        ? 'Explícame la posición inicial'
        : 'Explain starting position'
    void sendPrompt(prompt, false, label)
  }

  const stopStream = () => {
    abortRef.current?.abort()
    setBusy(false)
  }

  const criticalChips = useMemo(() => {
    if (!analysis) return []
    return analysis.moves
      .map((m) => ({
        ply: m.ply,
        label: `${m.moveNumber}${m.color === 'w' ? '.' : '…'} ${m.san}`,
        cat: getDisplayMoveCategory(m, bookPlies) as DisplayMoveCategory
      }))
      .filter((item) => item.cat === 'blunder' || item.cat === 'mistake' || item.cat === 'brilliant')
      .slice(0, 8)
  }, [analysis, bookPlies])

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
    <div className="gm-commentator">
      <div className="gm-commentator__top">
        <div className="gm-commentator__persona">
          <label className="gm-commentator__select-wrap">
            <span className="gm-commentator__label">
              <GraduationCap size={14} />
              {isEs ? 'Explicar para' : 'Tailor for'}
            </span>
            <select
              value={focusPlayerId}
              onChange={(e) => setFocusPlayerId(e.target.value)}
              disabled={busy}
            >
              <option value="">
                {isEs ? 'General (ambos bandos)' : 'General (both sides)'}
              </option>
              {following.map((p) => {
                const side = detectPlayerSideInGame(game, p)
                const tag =
                  side === 'w'
                    ? isEs
                      ? ' · Blancas'
                      : ' · White'
                    : side === 'b'
                      ? isEs
                        ? ' · Negras'
                        : ' · Black'
                      : ''
                return (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {tag}
                  </option>
                )
              })}
            </select>
          </label>

          {focusPlayer ? (
            <span className="gm-commentator__role-pill">
              <UserCheck size={12} />
              {focusSide === 'w'
                ? isEs
                  ? 'Juega con Blancas'
                  : 'Plays White'
                : focusSide === 'b'
                  ? isEs
                    ? 'Juega con Negras'
                    : 'Plays Black'
                  : isEs
                    ? 'Estudio didáctico'
                    : 'Study perspective'}
            </span>
          ) : null}
        </div>

        <div className="gm-commentator__toolbar-icons">
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={() => setShowKeyConfig((v) => !v)}
            title={isEs ? 'Configurar OpenRouter y modelo' : 'Configure OpenRouter & model'}
          >
            <KeyRound size={13} />
            {apiKey.trim() ? (isEs ? 'Modelo / API' : 'Model / API') : isEs ? 'Configurar IA' : 'Set up AI'}
          </button>
          {combinedReportHtml ? (
            <button
              type="button"
              className="icon-button"
              onClick={() =>
                exportStandaloneHtmlReport(
                  `Rookmark GM - ${game.white} vs ${game.black}`,
                  combinedReportHtml
                )
              }
              title={isEs ? 'Descargar comentario en HTML' : 'Download commentary HTML'}
              aria-label={isEs ? 'Descargar comentario en HTML' : 'Download commentary HTML'}
            >
              <Download size={15} />
            </button>
          ) : null}
          {turns.length > 0 && !busy ? (
            <button
              type="button"
              className="icon-button"
              onClick={() => persistTurns([])}
              title={isEs ? 'Limpiar comentario' : 'Clear commentary'}
              aria-label={isEs ? 'Limpiar comentario' : 'Clear commentary'}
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

      <div className="gm-commentator__actions">
        <button
          type="button"
          className="button button--primary button--sm"
          disabled={busy}
          onClick={() => sendPrompt('', true)}
        >
          {busy ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
          {turns.length > 0
            ? isEs
              ? 'Regenerar clase GM'
              : 'Regenerate GM lesson'
            : isEs
              ? 'Explicar partida como GM'
              : 'Explain game as GM'}
        </button>

        <button
          type="button"
          className="button button--outline button--sm"
          disabled={busy}
          onClick={explainCurrentPosition}
          title={
            isEs
              ? 'Pide al GM que explique la posición exacta que estás viendo en el tablero'
              : 'Ask the GM to explain the exact position currently on the board'
          }
        >
          <MessageSquareText size={14} />
          {currentMoveLabel
            ? isEs
              ? `Explicar ${currentMoveLabel}`
              : `Explain ${currentMoveLabel}`
            : isEs
              ? 'Explicar posición actual'
              : 'Explain current position'}
        </button>

        {busy ? (
          <button type="button" className="button button--outline button--sm" onClick={stopStream}>
            <Square size={13} /> {isEs ? 'Detener' : 'Stop'}
          </button>
        ) : null}
      </div>

      {!analysis ? (
        <p className="gm-commentator__tip">
          {isEs
            ? 'Tip: ejecuta el análisis Stockfish arriba para que el GM cite precisión y errores exactos en su explicación.'
            : 'Tip: run Stockfish analysis above so the GM includes exact accuracy and engine mistakes.'}
        </p>
      ) : criticalChips.length > 0 ? (
        <div className="gm-commentator__moments">
          <span className="gm-commentator__moments-label">
            {isEs ? 'Saltar a momentos clave:' : 'Jump to key moments:'}
          </span>
          <div className="gm-commentator__moments-list">
            {criticalChips.map((chip) => (
              <button
                key={chip.ply}
                type="button"
                className={cx(
                  'gm-moment-chip',
                  `is-${chip.cat}`,
                  currentPly === chip.ply && 'is-active'
                )}
                onClick={() => onJumpToPly(chip.ply)}
              >
                <span>{chip.label}</span>
                <em>{DISPLAY_MOVE_GLYPH[chip.cat]}</em>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {toolStatus ? (
        <p className="ai-tool-status" role="status">
          <LoaderCircle size={14} className="spin" /> {toolStatus}
        </p>
      ) : null}

      {turns.length === 0 && !streamingText ? (
        <div className="gm-commentator__empty">
          <GraduationCap size={24} />
          <strong>
            {isEs
              ? 'Comentarista Gran Maestro listo para tu clase'
              : 'Grandmaster commentator ready for your lesson'}
          </strong>
          <p>
            {focusPlayer
              ? isEs
                ? `Explicará la apertura, los puntos de inflexión, los planes humanos y 3 reglas de oro adaptadas a ${focusPlayer.name}.`
                : `Will break down the opening, turning points, human plans, and 3 golden rules tailored for ${focusPlayer.name}.`
              : isEs
                ? 'Traduce las líneas de Stockfish a ideas humanas: apertura, momentos críticos, aciertos, errores y tarea práctica.'
                : 'Translates Stockfish lines into human ideas: opening, critical moments, strengths, mistakes, and a practical drill.'}
          </p>
        </div>
      ) : (
        <div className="ai-thread gm-commentator__thread">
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
                {isEs ? 'Preguntas sugeridas para profundizar' : 'Suggested follow-up questions'}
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
                    ? 'Pregunta al GM (ej. "¿Por qué no servía jugar h6 aquí?")…'
                    : 'Ask the GM (e.g. "Why didn’t h6 work here?")…'
                }
              />
              <button type="submit" className="button button--primary button--sm" disabled={!question.trim()}>
                <Send size={14} /> {isEs ? 'Enviar' : 'Send'}
              </button>
            </form>
          ) : null}
        </div>
      )}
    </div>
  )
}
