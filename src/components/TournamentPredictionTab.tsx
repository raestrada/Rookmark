import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  Dices,
  Download,
  Heart,
  HelpCircle,
  KeyRound,
  ListOrdered,
  LoaderCircle,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Star,
  Trash2,
  TrendingUp,
  Trophy
} from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { Tournament, TournamentPlayer } from '../types'
import {
  buildTournamentPredictionAsync,
  simulateOneRealisticScenarioAsync,
  type PredictedPlayerRow,
  type SimulatedTournamentScenario,
  type SimulationProgress,
  type TournamentPredictionResult
} from '../engine/tournamentPrediction'
import { cleanFideId, fetchFideProfile, type PlayerFideProfile } from '../lib/fide'
import { detectTournamentTimeControl, pickRatingForTimeControl } from '../engine/swissPairing'
import {
  DEFAULT_OPENROUTER_MODEL,
  listOpenRouterModels,
  sanitizeApiKey,
  testOpenRouterKey,
  type OpenRouterModel
} from '../lib/openrouter'
import {
  buildTournamentPredictionAiContext,
  buildTournamentPredictionSystemPrompt,
  exportTournamentPredictionHtmlReport,
  parseAiCoachOutput
} from '../lib/aiCoach'
import { buildAssistantToolPolicy, runAiAgentTurn } from '../lib/aiAgent'
import { Pagination, usePagination } from './Pagination'
import { FederationFlag } from './FederationFlag'
import { Modal } from './Modal'
import { cx, formatDate } from '../lib/utils'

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

interface TournamentPredictionTabProps {
  tournament: Tournament
  players: TournamentPlayer[]
  onSelectPlayer: (player: TournamentPlayer) => void
  onPlayersRefreshed: (players: TournamentPlayer[]) => void
}

export function TournamentPredictionTab({
  tournament,
  players,
  onSelectPlayer,
  onPlayersRefreshed
}: TournamentPredictionTabProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, refresh } = useDatabase()
  const { showToast } = useToast()

  const predKey = `tournament_prediction:${tournament.id}`
  const scenarioKey = `tournament_scenario:${tournament.id}`
  const aiKey = `ai_tournament_prediction:${tournament.id}`

  const [prediction, setPrediction] = useState<TournamentPredictionResult | null>(null)
  const [scenario, setScenario] = useState<SimulatedTournamentScenario | null>(null)
  const [subTab, setSubTab] = useState<'summary' | 'scenario' | 'ai' | 'table'>('summary')
  const [simBusy, setSimBusy] = useState(false)
  const [scenarioBusy, setScenarioBusy] = useState(false)
  const [simProgress, setSimProgress] = useState<SimulationProgress | null>(null)
  const [mathOpen, setMathOpen] = useState(false)
  const [fideBusy, setFideBusy] = useState(false)
  const [fideProgress, setFideProgress] = useState<{ done: number; total: number } | null>(null)
  const [onlyFollowed, setOnlyFollowed] = useState(false)

  // AI state
  const [apiKey, setApiKey] = useState<string>(() => localStorage.getItem(KEY_STORAGE) ?? '')
  const [model, setModel] = useState<string>(() => localStorage.getItem(MODEL_STORAGE) ?? DEFAULT_OPENROUTER_MODEL)
  const [models, setModels] = useState<OpenRouterModel[]>(SUGGESTED_MODELS)
  const [showKeyConfig, setShowKeyConfig] = useState<boolean>(() => !(localStorage.getItem(KEY_STORAGE) ?? '').trim())
  const [testingKey, setTestingKey] = useState(false)
  const [keyStatus, setKeyStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [streamingText, setStreamingText] = useState('')
  const [toolStatus, setToolStatus] = useState<string | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  const [question, setQuestion] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])

  // Load persisted prediction or compute automatically on first open
  useEffect(() => {
    let active = true
    const raw = db.getSetting(predKey)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as TournamentPredictionResult
        if (parsed && Array.isArray(parsed.players) && parsed.players.length > 0) {
          setPrediction(parsed)
          return
        }
      } catch {
        // Recompute below
      }
    }
    if (players.length >= 2) {
      setSimBusy(true)
      setSimProgress(null)
      void buildTournamentPredictionAsync(db, tournament, players, {
        onProgress: (p) => {
          if (active) setSimProgress(p)
        }
      })
        .then((computed) => {
          if (!active) return
          setPrediction(computed)
          void db.setSetting(predKey, JSON.stringify(computed))
        })
        .finally(() => {
          if (active) {
            setSimBusy(false)
            setSimProgress(null)
          }
        })
    } else {
      setPrediction(null)
    }
    return () => {
      active = false
    }
  }, [db, predKey, tournament, players])

  // Load persisted realistic scenario
  useEffect(() => {
    const raw = db.getSetting(scenarioKey)
    if (!raw) {
      setScenario(null)
      return
    }
    try {
      const parsed = JSON.parse(raw) as SimulatedTournamentScenario
      setScenario(parsed && Array.isArray(parsed.standings) ? parsed : null)
    } catch {
      setScenario(null)
    }
  }, [db, scenarioKey])

  // Load persisted AI forecast thread (SQLite primary + localStorage safety mirror)
  useEffect(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setStreamingText('')
    setAiBusy(false)

    const normalizeTurns = (raw: string | null): ChatTurn[] | null => {
      if (!raw) return null
      try {
        const parsed = JSON.parse(raw) as ChatTurn[]
        if (!Array.isArray(parsed)) return null
        return parsed.map((t) => {
          if (t.role === 'assistant' && !t.html && t.rawContent) {
            const reparsed = parseAiCoachOutput(t.rawContent)
            return { ...t, html: reparsed.html, suggestions: t.suggestions ?? reparsed.suggestions }
          }
          return t
        })
      } catch {
        return null
      }
    }

    const fromDb = normalizeTurns(db.getSetting(aiKey))
    if (fromDb && fromDb.length > 0) {
      setTurns(fromDb)
    } else {
      let fromLs: ChatTurn[] | null = null
      try {
        fromLs = normalizeTurns(localStorage.getItem(aiKey))
      } catch {
        fromLs = null
      }
      if (fromLs && fromLs.length > 0) {
        setTurns(fromLs)
        void db.setSetting(aiKey, JSON.stringify(fromLs))
      } else {
        setTurns([])
      }
    }

    return () => {
      abortRef.current?.abort()
    }
  }, [db, aiKey])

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

  const persistTurns = async (nextTurns: ChatTurn[]) => {
    setTurns(nextTurns)
    const serialized = JSON.stringify(nextTurns)
    try {
      if (nextTurns.length > 0) localStorage.setItem(aiKey, serialized)
      else localStorage.removeItem(aiKey)
    } catch {
      // Ignore storage quota errors
    }
    await db.setSetting(aiKey, serialized)
  }

  const handleRecalculate = async () => {
    if (simBusy || fideBusy || players.length < 2) return
    setSimBusy(true)
    setSimProgress(null)
    try {
      const freshPlayers = db.getTournamentPlayers(tournament.id)
      const next = await buildTournamentPredictionAsync(db, tournament, freshPlayers, {
        onProgress: (p) => setSimProgress(p)
      })
      setPrediction(next)
      await db.setSetting(predKey, JSON.stringify(next))
      showToast(
        isEs ? 'Predicción recalculada con los datos locales más recientes.' : 'Prediction refreshed with latest local data.',
        'success'
      )
    } finally {
      setSimBusy(false)
      setSimProgress(null)
    }
  }

  const handleRefreshFideAndRecalculate = async () => {
    if (fideBusy || simBusy || players.length < 2) return
    setFideBusy(true)
    const fideTargets = players
      .map((p) => ({ player: p, fideId: cleanFideId(p.fideId ?? '') }))
      .filter((x): x is { player: TournamentPlayer; fideId: string } => Boolean(x.fideId))
    setFideProgress({ done: 0, total: fideTargets.length })
    const timeControl = detectTournamentTimeControl(tournament.name)
    try {
      const updates: Array<{ playerId: string; profile: PlayerFideProfile; ratingForEvent: number | null }> = []

      const batchSize = 4
      for (let i = 0; i < fideTargets.length; i += batchSize) {
        const batch = fideTargets.slice(i, i + batchSize)
        const results = await Promise.all(
          batch.map(async ({ player, fideId }) => {
            const existing = db.getPlayerFideProfile(player.id)
            if (existing?.manual && existing.fideId === fideId) {
              return {
                playerId: player.id,
                profile: existing,
                ratingForEvent: pickRatingForTimeControl(existing, timeControl)
              }
            }
            try {
              const profile = await fetchFideProfile(fideId)
              return {
                playerId: player.id,
                profile,
                ratingForEvent: pickRatingForTimeControl(profile, timeControl)
              }
            } catch {
              if (existing && existing.fideId === fideId) {
                return {
                  playerId: player.id,
                  profile: existing,
                  ratingForEvent: pickRatingForTimeControl(existing, timeControl)
                }
              }
              return null
            }
          })
        )
        for (const r of results) {
          if (r) updates.push(r)
        }
        setFideProgress({ done: Math.min(i + batchSize, fideTargets.length), total: fideTargets.length })
      }

      if (updates.length > 0) {
        await db.applyTournamentFideUpdates(tournament.id, updates)
      }
      const freshPlayers = db.getTournamentPlayers(tournament.id)
      onPlayersRefreshed(freshPlayers)
      setSimProgress(null)
      const next = await buildTournamentPredictionAsync(db, tournament, freshPlayers, {
        fideRefreshedCount: updates.length,
        onProgress: (p) => setSimProgress(p)
      })
      setPrediction(next)
      await db.setSetting(predKey, JSON.stringify(next))
      refresh()
      showToast(
        isEs
          ? `Predicción actualizada (${updates.length} perfiles FIDE al día).`
          : `Prediction refreshed (${updates.length} FIDE profiles updated).`,
        'success'
      )
    } catch (err) {
      showToast((err as Error)?.message ?? 'Error', 'error')
    } finally {
      setFideBusy(false)
      setFideProgress(null)
      setSimProgress(null)
    }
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

  const sendAiForecast = async (promptText: string, isInitial = false) => {
    if (!prediction || aiBusy) return
    const cleanKey = sanitizeApiKey(apiKey)
    if (!cleanKey) {
      setShowKeyConfig(true)
      showToast(isEs ? 'Ingresa tu token de OpenRouter primero.' : 'Enter your OpenRouter token first.', 'error')
      return
    }

    const previousTurns = turns
    const userTurn: ChatTurn | null = isInitial
      ? null
      : { id: `u-${Date.now()}`, role: 'user', userText: promptText, rawContent: promptText }
    const baseTurns = isInitial ? [] : [...turns, ...(userTurn ? [userTurn] : [])]
    // Update UI optimistically without wiping the persisted forecast until the new reply succeeds
    setTurns(baseTurns)

    setAiBusy(true)
    setStreamingText('')
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const contextJson = buildTournamentPredictionAiContext(db, tournament, prediction)
      const systemPrompt = `${buildTournamentPredictionSystemPrompt(isEs)}\n\n${buildAssistantToolPolicy(isEs)}`
      const question = isEs
        ? `Datos completos del torneo, simulación Monte Carlo, perfiles FIDE, Stockfish y H2H de jugadoras seguidas. tournament_id: ${tournament.id}\n\n${contextJson}\n\nVerifica y amplía los datos con las herramientas (run_sql para H2H y perfiles, get_player_profile para las seguidas). Genera un pronóstico profundo y realista en HTML siguiendo las 4 secciones y termina con 4 preguntas en <suggestions>.`
        : `Complete tournament data, Monte Carlo simulation, FIDE profiles, Stockfish metrics, and H2H records. tournament_id: ${tournament.id}\n\n${contextJson}\n\nVerify and expand the data with the tools (run_sql for H2H and profiles, get_player_profile for followed players). Generate a deep, realistic HTML tournament forecast following all 4 sections and finish with 4 questions in <suggestions>.`

      setToolStatus(isEs ? 'Analizando el torneo…' : 'Analyzing the tournament…')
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
      if (controller.signal.aborted) {
        setTurns(previousTurns)
        return
      }
      if (!result.rawContent.trim()) {
        setTurns(previousTurns)
        return
      }

      const modelLabel = models.find((m) => m.id === model)?.name ?? model
      await persistTurns([
        ...baseTurns,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          rawContent: result.rawContent,
          html: result.html,
          suggestions: result.suggestions,
          model: modelLabel
        }
      ])
      setStreamingText('')
      showToast(
        isEs ? 'Pronóstico GM IA guardado en SQLite.' : 'GM AI forecast saved to SQLite.',
        'success'
      )
    } catch (err) {
      setTurns(previousTurns)
      if ((err as Error)?.name !== 'AbortError') {
        showToast((err as Error)?.message ?? 'Error OpenRouter', 'error')
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setToolStatus(null)
      setAiBusy(false)
    }
  }

  const visibleRows = useMemo<PredictedPlayerRow[]>(() => {
    if (!prediction) return []
    return onlyFollowed ? prediction.followedSummary : prediction.players
  }, [prediction, onlyFollowed])

  const tablePager = usePagination(visibleRows, 15, `${tournament.id}:${onlyFollowed}:${prediction?.generatedAt ?? ''}`)

  const latestSuggestions = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'assistant' && turns[i].suggestions?.length) return turns[i].suggestions!
    }
    return []
  }, [turns])

  const activeScenario = useMemo(
    () => scenario ?? prediction?.sampleScenario ?? null,
    [scenario, prediction?.sampleScenario]
  )

  const handleRollScenario = async () => {
    if (scenarioBusy || simBusy || players.length < 2) return
    setScenarioBusy(true)
    try {
      const freshPlayers = db.getTournamentPlayers(tournament.id)
      const next = await simulateOneRealisticScenarioAsync(db, tournament, freshPlayers, Date.now())
      setScenario(next)
      await db.setSetting(scenarioKey, JSON.stringify(next))
    } finally {
      setScenarioBusy(false)
    }
  }

  const handleDownloadFullReport = () => {
    if (!prediction) return
    exportTournamentPredictionHtmlReport({
      tournament,
      prediction: activeScenario ? { ...prediction, sampleScenario: activeScenario } : prediction,
      aiTurns: turns,
      isEs
    })
    showToast(
      isEs ? 'Informe HTML completo descargado.' : 'Complete HTML report downloaded.',
      'success'
    )
  }

  const modeLabel = !prediction
    ? ''
    : prediction.mode === 'pre-tournament'
      ? isEs
        ? `Pre-torneo · ${prediction.totalRounds} rondas`
        : `Pre-tournament · ${prediction.totalRounds} rounds`
      : prediction.mode === 'live'
        ? isEs
          ? `En curso · R${prediction.completedRounds}/${prediction.totalRounds} (faltan ${prediction.remainingRounds})`
          : `Live · R${prediction.completedRounds}/${prediction.totalRounds} (${prediction.remainingRounds} left)`
        : isEs
          ? `Modelo vs Realidad · ${prediction.totalRounds} rondas`
          : `Model vs Actual · ${prediction.totalRounds} rounds`

  if (players.length < 2) {
    return (
      <div className="empty-state empty-state--compact">
        <TrendingUp size={26} />
        <p>{isEs ? 'Se necesitan al menos 2 jugadores para simular el torneo.' : 'At least 2 players are needed to simulate the tournament.'}</p>
      </div>
    )
  }

  return (
    <div className="prediction-tab">
      {/* Top Control Card + Sub-Tabs */}
      <section className="coach-card pred-header-card">
        <div className="coach-card__head">
          <div>
            <h3>
              <TrendingUp size={17} /> {isEs ? 'Predicción del torneo (FIDE + Stockfish + Seguidas)' : 'Tournament Prediction (FIDE + Stockfish + Followed)'}
            </h3>
            {prediction ? (
              <p className="muted chart-sub">
                <span className="soft-badge">{modeLabel}</span> ·{' '}
                {isEs ? 'Ritmo' : 'Pace'}: <strong>{prediction.timeControl.toUpperCase()}</strong> ·{' '}
                {prediction.iterations} {isEs ? 'simulaciones suizas' : 'Swiss sims'} ·{' '}
                {isEs ? 'Actualizado' : 'Updated'}: {formatDate(prediction.generatedAt, locale)}
                {prediction.fideRefreshedCount > 0
                  ? ` · ${prediction.fideRefreshedCount} FIDE`
                  : ''}
              </p>
            ) : null}
          </div>
          <div className="pred-header-card__actions">
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={handleRecalculate}
              disabled={simBusy || fideBusy}
            >
              {simBusy ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
              {isEs ? 'Recalcular' : 'Recalculate'}
            </button>
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={handleRefreshFideAndRecalculate}
              disabled={fideBusy || simBusy}
            >
              {fideBusy ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
              {fideBusy && fideProgress
                ? `FIDE ${fideProgress.done}/${fideProgress.total}...`
                : isEs
                  ? 'Refrescar FIDE'
                  : 'Refresh FIDE'}
            </button>
            {prediction ? (
              <button
                type="button"
                className="button button--outline button--sm"
                onClick={handleDownloadFullReport}
                title={isEs ? 'Descargar informe HTML bonito con todas las sub-pestañas' : 'Download full structured HTML report with all sub-tabs'}
              >
                <Download size={14} /> {isEs ? 'Informe completo HTML' : 'Full HTML report'}
              </button>
            ) : null}
            <button
              type="button"
              className="button button--ghost button--sm"
              onClick={() => setMathOpen(true)}
              title={isEs ? 'Cómo funciona el modelo matemático' : 'How the mathematical model works'}
            >
              <HelpCircle size={14} /> {isEs ? 'Modelo' : 'Model'}
            </button>
          </div>
        </div>

        {/* Sub-Tabs Navigation */}
        <div className="pred-subtabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'summary'}
            className={cx('pred-subtab', subTab === 'summary' && 'is-active')}
            onClick={() => setSubTab('summary')}
          >
            <Trophy size={14} />
            <span>{isEs ? 'Podio y Seguidas' : 'Podium & Followed'}</span>
            {prediction && prediction.followedSummary.length > 0 ? (
              <em className="pred-subtab__badge">{prediction.followedSummary.length}</em>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'scenario'}
            className={cx('pred-subtab', subTab === 'scenario' && 'is-active')}
            onClick={() => {
              setSubTab('scenario')
              if (!activeScenario && players.length >= 2) handleRollScenario()
            }}
          >
            <Dices size={14} />
            <span>{isEs ? 'Escenario Real' : 'Live Scenario'}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'ai'}
            className={cx('pred-subtab pred-subtab--ai', subTab === 'ai' && 'is-active')}
            onClick={() => setSubTab('ai')}
          >
            <Sparkles size={14} />
            <span>{isEs ? 'Pronóstico GM IA' : 'GM AI Forecast'}</span>
            {turns.length > 0 ? <em className="pred-subtab__badge">✓</em> : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'table'}
            className={cx('pred-subtab', subTab === 'table' && 'is-active')}
            onClick={() => setSubTab('table')}
          >
            <ListOrdered size={14} />
            <span>{isEs ? 'Probabilidades' : 'Probabilities'}</span>
            {prediction ? <em className="pred-subtab__badge">{prediction.players.length}</em> : null}
          </button>
        </div>

        {(simBusy || fideBusy || scenarioBusy) ? (
          <div className="pred-sim-progress" role="status" aria-live="polite">
            {fideBusy && fideProgress && !simProgress ? (
              <>
                <div className="pred-sim-progress__head">
                  <span className="pred-sim-progress__stage">
                    <LoaderCircle size={14} className="spin" />
                    {isEs ? 'Consultando ratings FIDE en vivo…' : 'Fetching live FIDE ratings…'}
                  </span>
                  <span className="pred-sim-progress__count">
                    {fideProgress.done} / {fideProgress.total}
                  </span>
                </div>
                <div className="pred-sim-progress__track">
                  <div
                    className="pred-sim-progress__fill"
                    style={{
                      width: `${fideProgress.total ? Math.round((fideProgress.done / fideProgress.total) * 100) : 10}%`
                    }}
                  />
                </div>
              </>
            ) : scenarioBusy ? (
              <>
                <div className="pred-sim-progress__head">
                  <span className="pred-sim-progress__stage">
                    <LoaderCircle size={14} className="spin" />
                    {isEs ? '🎲 Simulando un torneo suizo completo ronda por ronda…' : '🎲 Simulating a full Swiss tournament round by round…'}
                  </span>
                  <span className="pred-sim-progress__count">
                    {isEs ? 'En curso…' : 'Running…'}
                  </span>
                </div>
                <div className="pred-sim-progress__track">
                  <div className="pred-sim-progress__fill" style={{ width: '65%' }} />
                </div>
              </>
            ) : simProgress ? (
              (() => {
                const pct = Math.min(100, Math.round((simProgress.done / Math.max(1, simProgress.total)) * 100))
                const stageLabelsEs = [
                  '♟️ Calibrando Elo FIDE, Stockfish y rendimiento…',
                  '⚔️ Emparejando rondas suizas y calculando resultados…',
                  '📊 Evaluando desempates Buchholz y sorpresas…',
                  '🏆 Consolidando probabilidades de podio y título…'
                ]
                const stageLabelsEn = [
                  '♟️ Calibrating FIDE, Stockfish & performance Elo…',
                  '⚔️ Pairing Swiss rounds and simulating games…',
                  '📊 Computing Buchholz tiebreaks & upsets…',
                  '🏆 Consolidating title & podium probabilities…'
                ]
                const idx = Math.min(3, Math.floor((pct / 100) * 4))
                const stageText = isEs ? stageLabelsEs[idx] : stageLabelsEn[idx]
                return (
                  <>
                    <div className="pred-sim-progress__head">
                      <span className="pred-sim-progress__stage">
                        <LoaderCircle size={14} className="spin" />
                        {stageText}
                      </span>
                      <span className="pred-sim-progress__count">
                        {simProgress.done.toLocaleString()} / {simProgress.total.toLocaleString()} ({pct}%)
                      </span>
                    </div>
                    <div className="pred-sim-progress__track">
                      <div className="pred-sim-progress__fill" style={{ width: `${pct}%` }} />
                    </div>
                    {simProgress.leaderName ? (
                      <div className="pred-sim-progress__meta">
                        <span>
                          {isEs ? 'Líder provisional:' : 'Provisional leader:'}{' '}
                          <strong>{simProgress.leaderName}</strong> ({simProgress.leaderWinProb.toFixed(1)}% 1.º)
                        </span>
                        <span>{isEs ? 'Simulación Suiza Monte Carlo' : 'Swiss Monte Carlo'}</span>
                      </div>
                    ) : null}
                  </>
                )
              })()
            ) : (
              <>
                <div className="pred-sim-progress__head">
                  <span className="pred-sim-progress__stage">
                    <LoaderCircle size={14} className="spin" />
                    {isEs ? '♟️ Preparando perfiles FIDE, Stockfish, recencia y H2H…' : '♟️ Preparing FIDE, Stockfish, recency & H2H profiles…'}
                  </span>
                  <span className="pred-sim-progress__count">
                    {isEs ? 'Iniciando…' : 'Starting…'}
                  </span>
                </div>
                <div className="pred-sim-progress__track">
                  <div className="pred-sim-progress__fill" style={{ width: '8%' }} />
                </div>
              </>
            )}
          </div>
        ) : null}
      </section>

      {/* SUB-TAB 1: Projected Podium (Top 3) + Followed Players Outlook */}
      {subTab === 'summary' && prediction ? (
        <section className="coach-card pred-summary-card">
          <div className="pred-podium-block">
            <span className="filter-label">
              <Trophy size={12} /> {isEs ? 'Podio proyectado (Top 3)' : 'Projected Podium (Top 3)'}
            </span>
            <div className="pred-podium-grid">
              {prediction.players.slice(0, 3).map((row, idx) => {
                const rawPlayer = playerMap.get(row.playerId)
                const medal = idx === 0 ? '🥇 1.º' : idx === 1 ? '🥈 2.º' : '🥉 3.º'
                return (
                  <button
                    key={row.playerId}
                    type="button"
                    className={cx('pred-podium-card', `pred-podium-card--${idx + 1}`)}
                    onClick={() => rawPlayer && onSelectPlayer(rawPlayer)}
                  >
                    <div className="pred-podium-card__top">
                      <span className="pred-podium-medal">{medal}</span>
                      <span className="soft-badge">{row.expectedPoints.toFixed(2)} pts</span>
                    </div>
                    <strong className="pred-podium-card__name">
                      {row.isPrimaryFavorite ? <Star size={13} fill="currentColor" className="pred-star" /> : null}
                      {row.name}
                    </strong>
                    <small className="muted pred-meta-inline">
                      <FederationFlag code={row.federation} />
                      {row.title ? ` · ${row.title}` : ''} · {isEs ? 'Elo real' : 'True Elo'} {row.effectiveElo}
                    </small>
                    <div className="pred-podium-card__kpis">
                      <div>
                        <small>{isEs ? 'Campeón' : '1st'}</small>
                        <strong>{row.winProb.toFixed(1)}%</strong>
                      </div>
                      <div>
                        <small>{isEs ? 'Podio' : 'Top 3'}</small>
                        <strong>{row.podiumProb.toFixed(1)}%</strong>
                      </div>
                      <div>
                        <small>Top 5</small>
                        <strong>{row.top5Prob.toFixed(1)}%</strong>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {prediction.followedSummary.length > 0 ? (
            <div className="pred-followed-block">
              <span className="filter-label">
                <Heart size={12} /> {isEs ? `Pronóstico para tus seguidas (${prediction.followedSummary.length})` : `Outlook for your followed players (${prediction.followedSummary.length})`}
              </span>
              <div className="pred-followed-grid">
                {prediction.followedSummary.map((row) => {
                  const projRank = prediction.players.findIndex((p) => p.playerId === row.playerId) + 1
                  const rawPlayer = playerMap.get(row.playerId)
                  const eloDelta = row.fideElo ? row.effectiveElo - row.fideElo : null
                  return (
                    <button
                      key={row.playerId}
                      type="button"
                      className={cx('pred-followed-card', row.isPrimaryFavorite && 'is-primary')}
                      onClick={() => rawPlayer && onSelectPlayer(rawPlayer)}
                    >
                      <div className="pred-followed-card__head">
                        <span className="pred-followed-card__rank">#{projRank}</span>
                        <strong className="pred-followed-card__name">
                          {row.isPrimaryFavorite ? <Star size={12} fill="currentColor" /> : null}
                          {row.name}
                        </strong>
                        <span className="soft-badge">{row.expectedPoints.toFixed(1)} pts</span>
                      </div>
                      <div className="pred-followed-card__probs">
                        <div>
                          <small>{isEs ? 'Campeón' : '1st'}</small>
                          <strong>{row.winProb.toFixed(1)}%</strong>
                        </div>
                        <div>
                          <small>{isEs ? 'Podio' : 'Top 3'}</small>
                          <strong>{row.podiumProb.toFixed(1)}%</strong>
                        </div>
                        <div>
                          <small>Top 5</small>
                          <strong>{row.top5Prob.toFixed(1)}%</strong>
                        </div>
                        <div>
                          <small>{isEs ? 'Elo real' : 'True Elo'}</small>
                          <strong>
                            {row.effectiveElo}
                            {eloDelta !== null && Math.abs(eloDelta) >= 15 ? (
                              <em className={eloDelta > 0 ? 'is-pos' : 'is-neg'}>
                                {eloDelta > 0 ? `+${eloDelta}` : eloDelta}
                              </em>
                            ) : null}
                          </strong>
                        </div>
                      </div>
                      <div className="pred-followed-card__signals">
                        {row.signals.map((sig) => (
                          <span key={sig} className="pred-signal-chip">
                            {sig}
                          </span>
                        ))}
                        {row.actualRank ? (
                          <span className="pred-signal-chip">
                            {isEs ? `Real: #${row.actualRank}` : `Actual: #${row.actualRank}`}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* SUB-TAB: Concrete Realistic Single-Tournament Scenario */}
      {subTab === 'scenario' && activeScenario ? (
        <section className="coach-card">
          <div className="coach-card__head">
            <div>
              <h3>
                <Dices size={17} />{' '}
                {isEs ? 'Escenario Real Simulado (1 torneo completo)' : 'Simulated Single-Tournament Scenario'}
              </h3>
              <p className="muted chart-sub">
                {isEs
                  ? 'Una corrida concreta con puntajes reales (7.5, 6.5, 6.0…), desempate Buchholz Cut-1 y batacazos posibles.'
                  : 'One concrete tournament run with real discrete scores (7.5, 6.5, 6.0…), Buchholz Cut-1 tiebreaks, and realistic upsets.'}
                {activeScenario.usedRealRound1
                  ? isEs
                    ? ' · Usa el emparejamiento real de Ronda 1.'
                    : ' · Locked to actual Round 1 pairings.'
                  : ''}
              </p>
            </div>
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={handleRollScenario}
              disabled={scenarioBusy || simBusy}
            >
              {scenarioBusy ? <LoaderCircle size={14} className="spin" /> : <Dices size={14} />}{' '}
              {isEs ? 'Simular otro torneo real' : 'Simulate another run'}
            </button>
          </div>

          {activeScenario.upsets.length > 0 ? (
            <div className="pred-upsets-strip">
              <span className="filter-label">
                {isEs ? 'Batacazos destacados en este escenario' : 'Notable upsets in this scenario'}
              </span>
              <div className="pred-upsets-list">
                {activeScenario.upsets.slice(0, 6).map((u, i) => (
                  <span key={`${u.round}-${i}`} className="pred-upset-chip">
                    <em>R{u.round}</em> <strong>{u.winnerName}</strong> ({u.winnerElo}) → {u.loserName} ({u.loserElo})
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="table-scroll">
            <table className="compare-table pred-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th className="align-left">{isEs ? 'Jugador' : 'Player'}</th>
                  <th>{isEs ? 'Pts' : 'Pts'}</th>
                  <th>BH-1</th>
                  <th>{isEs ? 'G / E / P' : 'W / D / L'}</th>
                  <th>{isEs ? 'vs. Esp.' : 'vs. Exp.'}</th>
                  <th>{isEs ? 'Elo real' : 'True Elo'}</th>
                </tr>
              </thead>
              <tbody>
                {activeScenario.standings.map((row) => {
                  const rawPlayer = playerMap.get(row.playerId)
                  const expectedRankIdx = prediction
                    ? prediction.players.findIndex((p) => p.playerId === row.playerId) + 1
                    : null
                  const delta = expectedRankIdx ? expectedRankIdx - row.rank : 0
                  return (
                    <tr
                      key={row.playerId}
                      className={cx(
                        row.isFollowed && 'is-followed-row',
                        row.isPrimaryFavorite && 'is-primary-row'
                      )}
                      onClick={() => rawPlayer && onSelectPlayer(rawPlayer)}
                      style={{ cursor: rawPlayer ? 'pointer' : undefined }}
                    >
                      <td>
                        <strong>{row.rank <= 3 ? (row.rank === 1 ? '🥇 1' : row.rank === 2 ? '🥈 2' : '🥉 3') : row.rank}</strong>
                      </td>
                      <td className="align-left">
                        <div className="pred-player-cell">
                          {row.isPrimaryFavorite ? <Star size={12} fill="currentColor" className="pred-star" /> : null}
                          {!row.isPrimaryFavorite && row.isFollowed ? <Heart size={12} fill="currentColor" className="pred-heart" /> : null}
                          {row.title ? <span className="title-badge">{row.title}</span> : null}
                          <strong>{row.name}</strong>
                          {row.federation ? (
                            <small className="muted">
                              <FederationFlag code={row.federation} />
                            </small>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <strong>{row.points.toFixed(1)}</strong>
                      </td>
                      <td>{row.buchholzCut1.toFixed(1)}</td>
                      <td className="muted">
                        {row.wins} / {row.draws} / {row.losses}
                      </td>
                      <td>
                        {delta > 0 ? (
                          <span className="pred-delta-pos">+{delta} ↑</span>
                        ) : delta < 0 ? (
                          <span className="pred-delta-neg">{delta} ↓</span>
                        ) : (
                          <span className="muted">=</span>
                        )}
                      </td>
                      <td>{row.effectiveElo}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* SUB-TAB 2: GM AI Tournament Analyst Section */}
      {subTab === 'ai' ? (
      <section className="coach-card pred-ai-card">
        <div className="coach-card__head">
          <div>
            <h3>
              <Sparkles size={17} /> {isEs ? 'Pronóstico Analítico GM IA' : 'GM AI Analytical Forecast'}
            </h3>
            <p className="muted chart-sub">
              {isEs
                ? 'Cruza la simulación Monte Carlo con perfiles FIDE, precisión Stockfish, arquetipos, historial y duelos H2H de tus seguidas.'
                : 'Combines the Monte Carlo simulation with FIDE profiles, Stockfish accuracy, archetypes, history, and H2H records.'}
            </p>
          </div>
          <div className="pred-header-card__actions">
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={() => setShowKeyConfig((v) => !v)}
            >
              <KeyRound size={13} />
              {apiKey.trim() ? (isEs ? 'Modelo / API' : 'Model / API') : isEs ? 'Configurar IA' : 'Set up AI'}
            </button>
            {turns.length > 0 && !aiBusy ? (
              <button
                type="button"
                className="icon-button"
                onClick={() => persistTurns([])}
                title={isEs ? 'Limpiar pronóstico IA' : 'Clear AI forecast'}
              >
                <Trash2 size={15} />
              </button>
            ) : null}
            {aiBusy ? (
              <button
                type="button"
                className="button button--outline button--sm"
                onClick={() => abortRef.current?.abort()}
              >
                <Square size={13} /> {isEs ? 'Detener' : 'Stop'}
              </button>
            ) : (
              <button
                type="button"
                className="button button--primary button--sm"
                onClick={() => sendAiForecast('', true)}
                disabled={!prediction}
              >
                <Sparkles size={14} />
                {turns.length > 0
                  ? isEs
                    ? 'Refrescar pronóstico IA'
                    : 'Refresh AI forecast'
                  : isEs
                    ? 'Generar pronóstico GM IA'
                    : 'Generate GM AI forecast'}
              </button>
            )}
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

        {toolStatus ? (
          <p className="ai-tool-status" role="status">
            <LoaderCircle size={14} className="spin" /> {toolStatus}
          </p>
        ) : null}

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

            {!aiBusy && latestSuggestions.length > 0 ? (
              <div className="ai-suggestions">
                <span className="filter-label">
                  {isEs ? 'Escenarios sugeridos para explorar' : 'Suggested scenarios to explore'}
                </span>
                <div className="ai-suggestions__list">
                  {latestSuggestions.map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      className="preset-chip"
                      onClick={() => sendAiForecast(sug, false)}
                    >
                      {sug}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {!aiBusy && turns.length > 0 ? (
              <form
                className="ai-chat-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!question.trim()) return
                  const q = question.trim()
                  setQuestion('')
                  void sendAiForecast(q, false)
                }}
              >
                <input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={
                    isEs
                      ? 'Pregunta un escenario al GM (ej. "¿Cuántos puntos necesita el jugador para podio?")…'
                      : 'Ask a scenario question (e.g. "How many points are needed for top 3?")…'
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
      ) : null}

      {/* SUB-TAB 3: Full Probability Standings Table */}
      {subTab === 'table' && prediction ? (
        <section className="coach-card">
          <div className="coach-card__head">
            <div>
              <h3>
                <Trophy size={17} /> {isEs ? 'Tabla de probabilidades proyectadas' : 'Projected Probabilities Table'}
              </h3>
              <p className="muted chart-sub">
                {isEs
                  ? 'Ordenado por puntos esperados. El "Elo real" combina FIDE, performance reciente y Elo Stockfish cuando están disponibles.'
                  : 'Sorted by expected points. "True Elo" blends FIDE, recent performance, and Stockfish Elo when available.'}
              </p>
            </div>
            {prediction.followedSummary.length > 0 ? (
              <button
                type="button"
                className={cx('button button--outline button--sm', onlyFollowed && 'is-arrow-active')}
                onClick={() => setOnlyFollowed((v) => !v)}
              >
                <Heart size={13} />
                {onlyFollowed
                  ? isEs
                    ? `Solo seguidas (${prediction.followedSummary.length})`
                    : `Followed only (${prediction.followedSummary.length})`
                  : isEs
                    ? 'Filtrar seguidas'
                    : 'Filter followed'}
              </button>
            ) : null}
          </div>

          <div className="table-scroll">
            <table className="compare-table pred-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th className="align-left">{isEs ? 'Jugador' : 'Player'}</th>
                  <th>{isEs ? 'Elo real' : 'True Elo'}</th>
                  <th>{isEs ? 'Pts esp.' : 'Exp. pts'}</th>
                  <th>{isEs ? '1.º %' : '1st %'}</th>
                  <th className="align-left">{isEs ? 'Podio (Top 3)' : 'Podium (Top 3)'}</th>
                  <th>Top 5</th>
                  <th>{isEs ? 'Rango' : 'Range'}</th>
                </tr>
              </thead>
              <tbody>
                {tablePager.pagedItems.map((row) => {
                  const globalRank = prediction.players.findIndex((p) => p.playerId === row.playerId) + 1
                  const rawPlayer = playerMap.get(row.playerId)
                  const eloTip = [
                    row.fideElo ? `FIDE: ${row.fideElo}` : null,
                    row.stockfishElo ? `Stockfish: ${row.stockfishElo}` : null,
                    row.avgPerformance ? `Perf: ${row.avgPerformance}` : null
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <tr
                      key={row.playerId}
                      className={cx(
                        row.isFollowed && 'is-followed-row',
                        row.isPrimaryFavorite && 'is-primary-row'
                      )}
                      onClick={() => rawPlayer && onSelectPlayer(rawPlayer)}
                      style={{ cursor: rawPlayer ? 'pointer' : undefined }}
                    >
                      <td>
                        <strong>{globalRank}</strong>
                      </td>
                      <td className="align-left">
                        <div className="pred-player-cell">
                          {row.isPrimaryFavorite ? <Star size={12} fill="currentColor" className="pred-star" /> : null}
                          {!row.isPrimaryFavorite && row.isFollowed ? <Heart size={12} fill="currentColor" className="pred-heart" /> : null}
                          {row.title ? <span className="title-badge">{row.title}</span> : null}
                          <strong>{row.name}</strong>
                          {row.federation ? (
                            <small className="muted">
                              <FederationFlag code={row.federation} />
                            </small>
                          ) : null}
                          {row.actualRank ? (
                            <span className="pred-signal-chip">
                              {isEs ? `Act #${row.actualRank}` : `Cur #${row.actualRank}`}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td title={eloTip || undefined}>
                        <strong>{row.effectiveElo}</strong>
                        {row.fideElo && row.fideElo !== row.effectiveElo ? (
                          <small className="muted"> ({row.fideElo})</small>
                        ) : null}
                      </td>
                      <td>
                        <strong>{row.expectedPoints.toFixed(2)}</strong>
                        {row.currentPoints !== null && prediction.mode === 'live' ? (
                          <small className="muted"> ({row.currentPoints})</small>
                        ) : null}
                      </td>
                      <td>
                        <strong>{row.winProb.toFixed(1)}%</strong>
                      </td>
                      <td className="align-left">
                        <div className="pred-bar-cell">
                          <div className="pred-bar">
                            <span style={{ width: `${Math.min(100, row.podiumProb)}%` }} />
                          </div>
                          <strong>{row.podiumProb.toFixed(1)}%</strong>
                        </div>
                      </td>
                      <td>{row.top5Prob.toFixed(1)}%</td>
                      <td className="muted">
                        #{row.bestRank}–#{row.worstRank}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <Pagination
            page={tablePager.page}
            totalPages={tablePager.totalPages}
            totalItems={tablePager.totalItems}
            pageSize={tablePager.pageSize}
            onPageChange={tablePager.setPage}
            onPageSizeChange={tablePager.setPageSize}
          />
        </section>
      ) : null}

      <Modal
        open={mathOpen}
        title={isEs ? 'Cómo funciona el modelo matemático' : 'How the mathematical model works'}
        onClose={() => setMathOpen(false)}
        closeLabel={isEs ? 'Cerrar' : 'Close'}
        wide
      >
        <div className="pred-math-modal">
          <div className="pred-math-card">
            <h4>1. {isEs ? 'Elo Real Bayesiano + Calibración OLS (Stockfish → FIDE)' : 'Bayesian True Elo + OLS Calibration (Stockfish → FIDE)'}</h4>
            <p>
              {isEs
                ? 'Combina el Elo FIDE del ritmo del torneo (Clásico, Rápido o Blitz) con la performance reciente y el Elo estimado por Stockfish (ACPL). Como Stockfish suele puntuar +250 a +350 Elo por encima del FIDE infantil, una regresión lineal (OLS) sobre las jugadoras con ambos datos calibra Stockfish a la escala FIDE real. Además, los pesos escalan por tamaño de muestra (0% con ≤2 PGNs) y las jugadoras sin Elo quedan ancladas al nivel del cuadro para evitar sobreestimaciones.'
                : 'Blends official FIDE rating for the tournament time control with recent tournament performance and Stockfish ACPL Elo. An OLS linear calibration maps Stockfish onto the tournament FIDE scale, and sample-size shrinkage prevents small PGN samples or unrated players from being inflated.'}
            </p>
          </div>
          <div className="pred-math-card">
            <h4>2. {isEs ? 'Performance Ponderada por Recencia' : 'Recency-Weighted Performance'}</h4>
            <p>
              {isEs
                ? 'En categorías juveniles la fuerza cambia rápido. Cada torneo previo recibe un peso exponencial '
                : 'In youth chess, strength evolves quickly. Previous tournaments are weighted with exponential decay '}
              <code>w = exp(-días / 260)</code>
              {isEs
                ? ' (vida media ~180 días), por lo que los últimos 6 meses pesan mucho más que resultados de hace 1–2 años.'
                : ' (~180-day half-life), giving the last 6 months far more weight than 1–2 year old events.'}
            </p>
          </div>
          <div className="pred-math-card">
            <h4>3. {isEs ? 'Modelo Ternario de Davidson (1970) + Ventaja de Blancas (+35 Elo)' : 'Davidson (1970) Ternary Model + White Advantage (+35 Elo)'}</h4>
            <p>
              {isEs
                ? 'Cada partida individual calcula P(Blancas), P(Tablas) y P(Negras) según el modelo de Bradley-Terry-Davidson con +35 Elo para Blancas. La tasa de tablas escala con el Elo medio (baja en juveniles, más alta en élite) y cae naturalmente cuando hay diferencia de nivel.'
                : 'Each game computes P(White), P(Draw), and P(Black) using Davidson’s ternary extension with a +35 Elo White edge, scaling draw rates empirically by average rating and rating gap.'}
            </p>
          </div>
          <div className="pred-math-card">
            <h4>4. {isEs ? 'Micro-factores de Estilo y Duelos Directos (H2H)' : 'Zero-Sum Style Micro-Factors & Direct H2H'}</h4>
            <p>
              {isEs
                ? 'Sin regalar Elo medio, se ajustan: (a) asimetría Blancas vs. Negras (±20 Elo suma cero), (b) propensión individual a tablas según agresividad vs. profilaxis, (c) volatilidad extra por tasa de blunders y (d) ventaja psicológica H2H (±35 Elo) si ya se enfrentaron antes.'
                : 'Zero-sum per-game modifiers adjust: (a) White/Black accuracy asymmetry (±20 Elo), (b) individual draw propensity from aggressiveness vs. prophylaxis, (c) blunder-rate volatility, and (d) historical H2H edge (±35 Elo).'}
            </p>
          </div>
          <div className="pred-math-card">
            <h4>5. {isEs ? 'Suizo Holandés FIDE, Buchholz Cut-1 y Monte Carlo vs. Escenario Real' : 'Dutch Swiss, Buchholz Cut-1 & Monte Carlo vs. Single Scenario'}</h4>
            <p>
              {isEs
                ? 'Simula entre 2,000 y 3,000 torneos completos emparejando por grupos de puntos (mitad superior vs. mitad inferior, con balanceo de colores y Ronda 1 real bloqueada si ya fue calculada) y desempata por Buchholz Cut-1 → Buchholz → Sonneborn-Berger. Las probabilidades resumen las 3,000 corridas; la sub-pestaña "Escenario Real" muestra una corrida concreta con puntajes enteros y batacazos.'
                : 'Runs 2,000–3,000 full Swiss tournaments using top-half vs. bottom-half score-group pairing, color balancing, locked Round 1 (when available), and Buchholz Cut-1 tiebreaks. Probabilities aggregate all runs; "Live Scenario" shows one concrete tournament outcome.'}
            </p>
          </div>
        </div>
      </Modal>
    </div>
  )
}
