import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Chess } from 'chess.js'
import {
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Crosshair,
  Download,
  ExternalLink,
  GitBranch,
  LoaderCircle,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Swords,
  Target,
  Trash2,
  TrendingUp
} from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { ArchetypeIcon } from './ArchetypeIcon'
import type { EngineEvaluation, FollowedPlayer } from '../types'
import {
  buildMatchPrepReportAsync,
  type MatchPrepReport,
  type OpponentRepertoireTarget,
  type OpponentVulnerability,
  type PrepColor
} from '../engine/matchPrep'
import { paintFrame } from '../lib/asyncYield'
import { LoadingState } from './LoadingState'
import { AiStatusStrip, useOpenRouterConfig } from './AiStatusStrip'
import { PlayerPicker } from './PlayerPicker'
import { FocusModeButton } from './FocusModeButton'
import { useFocusMode } from '../hooks/useFocusMode'
import { getOpeningTreePath } from '../engine/openingTree'
import { findHeadToHeadMatchups } from '../engine/headToHead'
import { StockfishEngine } from '../engine/stockfish'
import { formatEvaluation, lineToCentipawns, uciVariationToSan } from '../engine/analysis'
import {
  buildMatchPrepAiContext,
  buildMatchPrepSystemPrompt,
  exportStandaloneHtmlReport,
  parseAiCoachOutput
} from '../lib/aiCoach'
import { buildAssistantToolPolicy, runAiAgentTurn } from '../lib/aiAgent'
import { START_FEN, cx } from '../lib/utils'
import { Chessboard, EvaluationBar } from './Chessboard'

interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  userText?: string
  rawContent: string
  html?: string
  suggestions?: string[]
  model?: string
}

interface MatchPrepTabProps {
  player: FollowedPlayer
}

type LabPanel = 'tree' | 'targets' | 'weaknesses'

function computePositionFromSans(sans: string[], plyCount: number): {
  fen: string
  lastMove: { from: string; to: string } | null
} {
  const chess = new Chess()
  let lastMove: { from: string; to: string } | null = null
  const limit = Math.max(0, Math.min(plyCount, sans.length))
  for (let i = 0; i < limit; i += 1) {
    try {
      const m = chess.move(sans[i])
      if (m) lastMove = { from: m.from, to: m.to }
      else break
    } catch {
      break
    }
  }
  return { fen: chess.fen(), lastMove }
}

function uciToSquares(uci: string | null | undefined): { from: string; to: string } | null {
  if (!uci || uci.length < 4) return null
  return { from: uci.slice(0, 2), to: uci.slice(2, 4) }
}

export function MatchPrepTab({ player }: MatchPrepTabProps) {
  const { db, revision, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const isEs = locale.startsWith('es')
  const { focusMode, toggleFocusMode } = useFocusMode()

  const following = useMemo(
    () => db.listFollowing().filter((p) => p.id !== player.id),
    [db, player.id, revision]
  )

  const [opponentId, setOpponentId] = useState<string>(() => following[0]?.id ?? '')
  const [ourColor, setOurColor] = useState<PrepColor>('w')
  const [prepSection, setPrepSection] = useState<'edges' | 'lab' | 'ai'>('edges')
  const [labPanel, setLabPanel] = useState<LabPanel>('tree')

  // Board explorer state
  const [lineSans, setLineSans] = useState<string[]>([])
  const [cursorPly, setCursorPly] = useState<number>(0)
  const [activeVulnerability, setActiveVulnerability] = useState<OpponentVulnerability | null>(null)
  const [customFen, setCustomFen] = useState<string | null>(null)

  // Live Stockfish state
  const engineRef = useRef<StockfishEngine | null>(null)
  const [sfBusy, setSfBusy] = useState(false)
  const [sfEval, setSfEval] = useState<EngineEvaluation | null>(null)
  const [sfError, setSfError] = useState<string | null>(null)

  // AI Prep Dossier state
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [streamingText, setStreamingText] = useState('')
  const [toolStatus, setToolStatus] = useState<string | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  const [question, setQuestion] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!opponentId && following.length) {
      setOpponentId(following[0].id)
    }
  }, [following, opponentId])

  const opponent = useMemo(
    () => (opponentId ? db.getPlayerRecord(opponentId) : null),
    [db, opponentId, revision]
  )

  // Reset board & engine eval when opponent or color changes
  useEffect(() => {
    setLineSans([])
    setCursorPly(0)
    setActiveVulnerability(null)
    setCustomFen(null)
    setSfEval(null)
    setSfError(null)
  }, [opponentId, ourColor])

  // Cleanup Stockfish worker on unmount
  useEffect(() => {
    return () => {
      engineRef.current?.destroy()
      engineRef.current = null
      abortRef.current?.abort()
    }
  }, [])

  const [report, setReport] = useState<MatchPrepReport | null>(null)
  const [reportLoading, setReportLoading] = useState(false)
  const [reportProgress, setReportProgress] = useState<{ done: number; total: number } | null>(null)

  useEffect(() => {
    if (!opponent) {
      setReport(null)
      setReportLoading(false)
      setReportProgress(null)
      return
    }
    const controller = new AbortController()
    let active = true
    setReportLoading(true)
    setReportProgress(null)
    void (async () => {
      try {
        await paintFrame()
        if (!active || controller.signal.aborted) return
        const playerGames = db.gamesForPlayer(player.id)
        const opponentGames = db.gamesForPlayer(opponent.id)
        const playerAnalyses = db.getGameAnalysesMap(playerGames.map((g) => g.id))
        const opponentAnalyses = db.getGameAnalysesMap(opponentGames.map((g) => g.id))
        const nextReport = await buildMatchPrepReportAsync({
          player,
          opponent,
          ourColor,
          playerGames,
          opponentGames,
          playerAnalyses,
          opponentAnalyses,
          signal: controller.signal,
          onProgress: (done, total) => {
            if (active) setReportProgress({ done, total })
          }
        })
        if (!active || controller.signal.aborted) return
        setReport(nextReport)
        setReportLoading(false)
        setReportProgress(null)
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return
        console.error(err)
        if (active) {
          setReportLoading(false)
          setReportProgress(null)
        }
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [db, player, opponent, ourColor, revision])

  const h2h = useMemo(
    () => (opponent ? findHeadToHeadMatchups(db, player, opponent) : null),
    [db, player, opponent, revision]
  )

  const ourFide = useMemo(() => db.getPlayerFideProfile(player.id), [db, player.id, revision])
  const oppFide = useMemo(
    () => (opponent ? db.getPlayerFideProfile(opponent.id) : null),
    [db, opponent, revision]
  )

  // Persist AI Prep thread per (player, opponent, color)
  const prepThreadKey = opponent ? `ai_prep_thread:${player.id}:${opponent.id}:${ourColor}` : null

  useEffect(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setStreamingText('')
    setAiBusy(false)
    if (!prepThreadKey) {
      setTurns([])
      return
    }
    const raw = db.getSetting(prepThreadKey)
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
  }, [db, prepThreadKey, revision])

  const saveTurns = async (next: ChatTurn[]) => {
    setTurns(next)
    if (prepThreadKey) {
      await db.setSetting(prepThreadKey, JSON.stringify(next))
      refresh()
    }
  }

  // Current board state derived from lineSans + cursorPly (or customFen fallback)
  const activeSans = useMemo(() => lineSans.slice(0, cursorPly), [lineSans, cursorPly])
  const boardState = useMemo(() => {
    if (customFen) {
      return {
        fen: customFen,
        lastMove: activeVulnerability ? uciToSquares(activeVulnerability.playedUci) : null
      }
    }
    if (activeSans.length === 0) return { fen: START_FEN, lastMove: null }
    return computePositionFromSans(lineSans, cursorPly)
  }, [customFen, activeVulnerability, activeSans.length, lineSans, cursorPly])

  // Opening tree node matching current activeSans
  const treeState = useMemo(() => {
    if (!report) return null
    return getOpeningTreePath(report.opponentTree, activeSans)
  }, [report, activeSans])

  // Compute white-perspective score for EvaluationBar
  const evalBarScoreWhite = useMemo(() => {
    if (sfEval?.lines[0]) {
      const cp = lineToCentipawns(sfEval.lines[0])
      const turn = boardState.fen.split(' ')[1]
      return turn === 'b' ? -cp : cp
    }
    if (activeVulnerability && cursorPly === activeVulnerability.ply && activeVulnerability.scoreAfterWhite !== null) {
      return activeVulnerability.scoreAfterWhite
    }
    return 0
  }, [sfEval, boardState.fen, activeVulnerability, cursorPly])

  const bestMoveHighlight = useMemo(() => {
    if (sfEval?.bestMove) return uciToSquares(sfEval.bestMove)
    if (activeVulnerability && cursorPly === activeVulnerability.ply - 1 && activeVulnerability.bestMoveUci) {
      return uciToSquares(activeVulnerability.bestMoveUci)
    }
    return null
  }, [sfEval, activeVulnerability, cursorPly])

  const boardAnnotation = useMemo(() => {
    if (!activeVulnerability || cursorPly !== activeVulnerability.ply) return null
    const sq = uciToSquares(activeVulnerability.playedUci)
    if (!sq) return null
    return {
      square: sq.to,
      glyph: activeVulnerability.centipawnLoss >= 200 ? '??' : '?',
      tone: activeVulnerability.centipawnLoss >= 200 ? 'blunder' : 'mistake'
    }
  }, [activeVulnerability, cursorPly])

  const pushSanMove = (san: string) => {
    const nextLine = [...lineSans.slice(0, cursorPly), san]
    setLineSans(nextLine)
    setCursorPly(nextLine.length)
    setActiveVulnerability(null)
    setCustomFen(null)
    setSfEval(null)
  }

  const loadRepertoireLine = (target: OpponentRepertoireTarget) => {
    if (!target.sampleSans.length) return
    setLineSans(target.sampleSans)
    setCursorPly(target.sampleSans.length)
    setActiveVulnerability(null)
    setCustomFen(null)
    setSfEval(null)
  }

  const loadVulnerability = (v: OpponentVulnerability) => {
    setActiveVulnerability(v)
    if (v.lineSans.length > 0) {
      setLineSans(v.lineSans)
      setCursorPly(v.lineSans.length)
      setCustomFen(null)
    } else {
      setLineSans([])
      setCursorPly(0)
      setCustomFen(v.fenAfter)
    }
    setSfEval(null)
  }

  const resetBoard = () => {
    setLineSans([])
    setCursorPly(0)
    setActiveVulnerability(null)
    setCustomFen(null)
    setSfEval(null)
  }

  const runStockfishHere = async () => {
    const targetFen = boardState.fen
    setSfBusy(true)
    setSfError(null)
    try {
      if (!engineRef.current) {
        engineRef.current = new StockfishEngine()
        await engineRef.current.init()
      }
      const evaluation = await engineRef.current.evaluate(targetFen, 14)
      if (boardState.fen === targetFen) setSfEval(evaluation)
    } catch (err) {
      if (String((err as Error)?.message) !== 'analysis-stopped') {
        setSfError(err instanceof Error ? err.message : 'Stockfish error')
      }
    } finally {
      setSfBusy(false)
    }
  }

  const playStockfishFirstMove = (uci: string) => {
    try {
      const chess = new Chess(boardState.fen)
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined
      })
      if (move) pushSanMove(move.san)
    } catch {
      // Ignore illegal move
    }
  }

  const { apiKey, cleanKey, setApiKey, model, setModel } = useOpenRouterConfig()
  const [showKeyConfig, setShowKeyConfig] = useState(false)

  const runAiPrep = async (followUpPrompt?: string) => {
    if (!opponent || !report) return
    if (!cleanKey) {
      setShowKeyConfig(true)
      showToast(
        isEs
          ? 'Ingresa tu token de OpenRouter arriba para generar el plan.'
          : 'Enter your OpenRouter API key above to generate the plan.'
      )
      return
    }

    const contextJson = buildMatchPrepAiContext(db, player, opponent, ourColor, report)
    const systemPrompt = `${buildMatchPrepSystemPrompt(isEs)}\n\n${buildAssistantToolPolicy(isEs)}`
    const question = isEs
      ? `Prepara un plan de partida profesional para ${player.name} (${player.id}) (${ourColor === 'w' ? 'con Blancas' : 'con Negras'}) contra ${opponent.name} (${opponent.id}). Datos locales de partida (úsalos como punto de partida, pero verifica y amplía con las herramientas):\n${contextJson}`
      : `Prepare a professional match plan for ${player.name} (${player.id}) (${ourColor === 'w' ? 'as White' : 'as Black'}) against ${opponent.name} (${opponent.id}). Local match data (use as a starting point, but verify and expand with the tools):\n${contextJson}`

    const isInitial = !followUpPrompt
    const baseTurns = isInitial ? [] : [...turns]
    if (isInitial) {
      setTurns([])
    } else {
      baseTurns.push({
        id: `u-${Date.now()}`,
        role: 'user',
        userText: followUpPrompt,
        rawContent: followUpPrompt
      })
      setTurns(baseTurns)
      setQuestion('')
    }

    const controller = new AbortController()
    abortRef.current = controller
    const targetKey = prepThreadKey
    setAiBusy(true)
    setStreamingText('')
    setToolStatus(isEs ? 'Iniciando preparación…' : 'Starting preparation…')

    try {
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
      if (controller.signal.aborted || prepThreadKey !== targetKey) return
      if (!result.rawContent.trim()) return
      const assistantTurn: ChatTurn = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        rawContent: result.rawContent,
        html: result.html,
        suggestions: result.suggestions,
        model
      }
      await saveTurns([...baseTurns, assistantTurn])
      setStreamingText('')
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        showToast(err instanceof Error ? err.message : 'OpenRouter error')
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setToolStatus(null)
      setAiBusy(false)
    }
  }

  const exportPrepHtml = () => {
    if (!opponent || !turns.length) return
    const combinedHtml = turns
      .filter((t) => t.role === 'assistant' && t.html)
      .map((t) => t.html!)
      .join('\n<hr />\n')
    exportStandaloneHtmlReport(
      `Prep: ${player.name} (${ourColor === 'w' ? 'Blancas' : 'Negras'}) vs ${opponent.name}`,
      combinedHtml
    )
  }

  const oppColorLabel = ourColor === 'w' ? (isEs ? 'Negras' : 'Black') : isEs ? 'Blancas' : 'White'
  const ourColorLabel = ourColor === 'w' ? (isEs ? 'Blancas' : 'White') : isEs ? 'Negras' : 'Black'

  return (
    <div className="prep-stack">
      {/* 1. Top Preparation Control Bar */}
      <section className="coach-card prep-header-card">
        <div className="prep-header-top">
          <div>
            <h3>
              <Crosshair size={18} />{' '}
              {isEs ? 'Sala de Preparación Pre-Partida' : 'Pre-Game Preparation Room'}
            </h3>
            <p className="muted chart-sub">
              {isEs
                ? 'Cruza tu repertorio y perfil Stockfish contra las líneas reales y puntos ciegos de tu rival.'
                : 'Cross-reference your repertoire and Stockfish profile against your opponent’s real lines and blind spots.'}
            </p>
          </div>
          <div className="prep-controls">
            <div className="prep-select-wrap">
              <span className="prep-label">{isEs ? 'Rival a preparar' : 'Target opponent'}</span>
              <PlayerPicker
                value={opponentId}
                onChange={setOpponentId}
                followed={following}
                selected={opponent}
                placeholder={isEs ? 'Buscar rival en todos los torneos…' : 'Search any tournament opponent…'}
              />
            </div>

            <div className="prep-color-wrap">
              <span className="prep-label">{isEs ? 'Tu color' : 'Your color'}</span>
              <div className="player-filter-bar" role="group">
                <button
                  type="button"
                  className={cx('filter-pill', ourColor === 'w' && 'is-active')}
                  onClick={() => setOurColor('w')}
                >
                  ♔ {isEs ? 'Blancas' : 'White'}
                </button>
                <button
                  type="button"
                  className={cx('filter-pill', ourColor === 'b' && 'is-active')}
                  onClick={() => setOurColor('b')}
                >
                  ♚ {isEs ? 'Negras' : 'Black'}
                </button>
              </div>
            </div>

            <FocusModeButton active={focusMode} onToggle={toggleFocusMode} isEs={isEs} />
          </div>
        </div>

        {opponent && report ? (
          <div className="prep-matchup-strip">
            <span className="prep-pill">
              <Swords size={13} />
              <strong>{player.name}</strong> ({ourColorLabel}
              {ourFide?.standard ? ` · FIDE ${ourFide.standard}` : ''})
              {' vs '}
              <strong>{opponent.name}</strong> ({oppColorLabel}
              {oppFide?.standard ? ` · FIDE ${oppFide.standard}` : ''})
            </span>
            {h2h && h2h.total > 0 ? (
              <span className="prep-pill prep-pill--accent">
                H2H: +{h2h.winsA} ={h2h.draws} -{h2h.winsB}
              </span>
            ) : (
              <span className="prep-pill">
                {isEs ? 'Sin duelos previos registrados' : 'No prior H2H recorded'}
              </span>
            )}
            <span className="prep-pill">
              {isEs
                ? `${report.opponentTree.games} PGN del rival con ${oppColorLabel}`
                : `${report.opponentTree.games} opponent PGNs as ${oppColorLabel}`}
            </span>
            <span className="prep-pill prep-pill--warn">
              <ShieldAlert size={13} />
              {report.vulnerabilities.length}{' '}
              {isEs ? 'errores explotables detectados' : 'exploitable mistakes found'}
            </span>
          </div>
        ) : null}
      </section>

      {!opponent && !reportLoading ? (
        <section className="coach-card">
          <p className="empty-copy">
            {isEs
              ? 'Busca a cualquier jugador del directorio (nombre, FIDE, federación o club) para preparar el duelo. No hace falta que lo sigas.'
              : 'Search any player in the directory (name, FIDE, federation or club) to prepare the matchup. They do not need to be followed.'}
          </p>
        </section>
      ) : null}

      {reportLoading ? (
        <LoadingState
          title={isEs ? `Preparando informe contra ${opponent?.name ?? ''}...` : `Building prep report vs ${opponent?.name ?? ''}...`}
          subtitle={
            isEs
              ? 'Analizando árbol de aperturas, perfiles Stockfish y errores explotables.'
              : 'Analyzing opening tree, Stockfish profiles, and exploitable mistakes.'
          }
          progress={reportProgress ? { current: reportProgress.done, total: reportProgress.total } : undefined}
        />
      ) : null}

      {!reportLoading && opponent && report ? (
        <nav className="dash-tabs" role="tablist" aria-label={isEs ? 'Subsecciones de preparación' : 'Preparation sections'}>
          <button
            type="button"
            role="tab"
            aria-selected={prepSection === 'edges'}
            className={cx('dash-tab', prepSection === 'edges' && 'is-active')}
            onClick={() => setPrepSection('edges')}
          >
            <TrendingUp size={15} /> {isEs ? 'Claves del duelo' : 'Matchup edges'} ({report.edges.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={prepSection === 'lab'}
            className={cx('dash-tab', prepSection === 'lab' && 'is-active')}
            onClick={() => setPrepSection('lab')}
          >
            <Target size={15} /> {isEs ? 'Laboratorio' : 'Prep lab'} ({report.vulnerabilities.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={prepSection === 'ai'}
            className={cx('dash-tab', prepSection === 'ai' && 'is-active')}
            onClick={() => setPrepSection('ai')}
          >
            <Sparkles size={15} /> {isEs ? 'Plan GM (IA)' : 'GM Plan (AI)'}
            {turns.length > 0 ? ' ✓' : ''}
          </button>
        </nav>
      ) : null}

      {/* 2. Asymmetric Edges Matrix */}
      {!reportLoading && opponent && report && prepSection === 'edges' ? (
        <section className="coach-card">
          <div className="coach-card__head">
            <div>
              <h3>
                <TrendingUp size={17} />{' '}
                {isEs ? 'Ventajas Asimétricas y Claves Estratégicas' : 'Asymmetric Edges & Strategic Keys'}
              </h3>
              <p className="muted chart-sub">
                {isEs
                  ? 'Dónde conviene llevar la partida según los perfiles calibrados de ambos jugadores.'
                  : 'Where to steer the game based on both players’ calibrated profiles.'}
              </p>
            </div>
          </div>
          {report.oppProfile.archetype ? (
            <div className="archetype-clash-banner">
              <div className="archetype-clash-banner__head">
                <span className="archetype-pill">
                  <ArchetypeIcon id={report.oppProfile.archetype.id} size={13} />
                  {isEs ? 'Rival:' : 'Opponent:'}{' '}
                  {isEs ? report.oppProfile.archetype.nameEs : report.oppProfile.archetype.nameEn}
                </span>
                {report.ourProfile.archetype ? (
                  <span className="soft-badge archetype-pill--inline">
                    <ArchetypeIcon id={report.ourProfile.archetype.id} size={12} />
                    {isEs ? 'Tú:' : 'You:'}{' '}
                    {isEs ? report.ourProfile.archetype.nameEs : report.ourProfile.archetype.nameEn}
                  </span>
                ) : null}
              </div>
              <p>
                <strong>{isEs ? 'Cómo incomodar este arquetipo:' : 'How to counter this archetype:'}</strong>{' '}
                {isEs
                  ? report.oppProfile.archetype.howToPlayAgainstEs
                  : report.oppProfile.archetype.howToPlayAgainstEn}
              </p>
            </div>
          ) : null}
          {report.edges.length > 0 ? (
            <div className="prep-edges-grid">
              {report.edges.map((edge) => (
                <div key={edge.id} className={cx('prep-edge-card', `prep-edge-card--${edge.tone}`)}>
                  <div className="prep-edge-card__head">
                    <strong>{isEs ? edge.titleEs : edge.titleEn}</strong>
                    <span className="prep-edge-score">
                      {edge.ourValue} <span className="muted">vs</span> {edge.oppValue}
                    </span>
                  </div>
                  <p>{isEs ? edge.detailEs : edge.detailEn}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty-copy">
              {isEs
                ? 'No hay suficientes partidas analizadas con Stockfish para detectar brechas asimétricas entre ambos jugadores. Explora el Laboratorio o genera el Plan GM (IA) con sus datos FIDE y torneos.'
                : 'Not enough Stockfish-analyzed games yet to detect asymmetric style edges. Explore the Prep Lab or generate the GM Plan (AI) using FIDE and tournament records.'}
            </p>
          )}
        </section>
      ) : null}

      {/* 3. Interactive Prep Lab: Board + Live Stockfish + Opponent Tree / Targets / Achilles Heel */}
      {!reportLoading && opponent && report && prepSection === 'lab' ? (
        <section className="coach-card prep-lab-card">
          <div className="coach-card__head">
            <div>
              <h3>
                <Target size={17} />{' '}
                {isEs
                  ? `Laboratorio contra ${opponent.name} (${oppColorLabel})`
                  : `Prep Lab vs ${opponent.name} (${oppColorLabel})`}
              </h3>
              <p className="muted chart-sub">
                {isEs
                  ? 'Explora sus líneas reales, salta a sus errores exactos de apertura y evalúa novedades con Stockfish WASM.'
                  : 'Explore their real lines, jump into exact opening mistakes, and test novelties with live Stockfish WASM.'}
              </p>
            </div>
            <div className="player-filter-bar" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={labPanel === 'tree'}
                className={cx('filter-pill', labPanel === 'tree' && 'is-active')}
                onClick={() => setLabPanel('tree')}
              >
                <GitBranch size={14} /> {isEs ? 'Árbol del rival' : 'Opponent tree'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={labPanel === 'targets'}
                className={cx('filter-pill', labPanel === 'targets' && 'is-active')}
                onClick={() => setLabPanel('targets')}
              >
                <Target size={14} /> {isEs ? 'Objetivos ECO' : 'ECO targets'} ({report.repertoireTargets.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={labPanel === 'weaknesses'}
                className={cx('filter-pill', labPanel === 'weaknesses' && 'is-active')}
                onClick={() => setLabPanel('weaknesses')}
              >
                <AlertTriangle size={14} /> {isEs ? 'Talón de Aquiles' : 'Achilles heel'} ({report.vulnerabilities.length})
              </button>
            </div>
          </div>

          <div className="prep-lab-grid">
            {/* Left: Interactive Board + Live Stockfish */}
            <div className="prep-board-col">
              <div className="prep-board-stage">
                <EvaluationBar
                  scoreWhite={evalBarScoreWhite}
                  label={formatEvaluation(evalBarScoreWhite)}
                  orientation={ourColor === 'w' ? 'white' : 'black'}
                />
                <Chessboard
                  fen={boardState.fen}
                  lastMove={boardState.lastMove}
                  bestMove={bestMoveHighlight}
                  orientation={ourColor === 'w' ? 'white' : 'black'}
                  annotation={boardAnnotation}
                  showFlipButton
                />
              </div>

              <div className="prep-board-controls">
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={resetBoard}
                  disabled={cursorPly === 0 && !customFen}
                  title={isEs ? 'Volver al inicio' : 'Reset'}
                >
                  <RotateCcw size={14} />
                </button>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => {
                    setCursorPly((p) => Math.max(0, p - 1))
                    setCustomFen(null)
                    setSfEval(null)
                  }}
                  disabled={cursorPly === 0}
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => {
                    setCursorPly((p) => Math.min(lineSans.length, p + 1))
                    setCustomFen(null)
                    setSfEval(null)
                  }}
                  disabled={cursorPly >= lineSans.length}
                >
                  <ChevronRight size={15} />
                </button>
                <button
                  type="button"
                  className="button button--primary button--sm"
                  onClick={runStockfishHere}
                  disabled={sfBusy}
                >
                  <Cpu size={14} />{' '}
                  {sfBusy
                    ? isEs
                      ? 'Calculando...'
                      : 'Evaluating...'
                    : isEs
                      ? 'Stockfish aquí'
                      : 'Stockfish here'}
                </button>
              </div>

              {/* Active move trail */}
              {lineSans.length > 0 ? (
                <div className="prep-line-trail">
                  {lineSans.map((san, idx) => (
                    <button
                      key={`${idx}-${san}`}
                      type="button"
                      className={cx('prep-move-chip', idx + 1 === cursorPly && 'is-active')}
                      onClick={() => {
                        setCursorPly(idx + 1)
                        setCustomFen(null)
                        setSfEval(null)
                      }}
                    >
                      {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}.` : ''}
                      {san}
                    </button>
                  ))}
                </div>
              ) : null}

              {/* Active Vulnerability callout */}
              {activeVulnerability ? (
                <div className="prep-vuln-banner">
                  <div>
                    <strong>
                      {activeVulnerability.moveNumber}
                      {ourColor === 'w' ? '...' : '.'} {activeVulnerability.playedSan}
                    </strong>{' '}
                    <span className="ai-badge ai-badge--warn">
                      -{(activeVulnerability.centipawnLoss / 100).toFixed(2)}
                    </span>{' '}
                    {activeVulnerability.bestMoveSan ? (
                      <span className="muted">
                        ({isEs ? 'omitió' : 'missed'} <strong>{activeVulnerability.bestMoveSan}</strong>)
                      </span>
                    ) : null}
                  </div>
                  <Link
                    to={`/analysis?game=${encodeURIComponent(activeVulnerability.gameId)}`}
                    className="button button--ghost button--sm"
                  >
                    <ExternalLink size={13} /> {isEs ? 'Partida' : 'Game'}
                  </Link>
                </div>
              ) : null}

              {/* Live Stockfish Top 3 Lines */}
              {sfError ? <p className="muted">{sfError}</p> : null}
              {sfEval && sfEval.lines.length > 0 ? (
                <div className="prep-sf-box">
                  <div className="prep-sf-box__head">
                    <strong>
                      <Cpu size={13} /> Stockfish (d{sfEval.depth})
                    </strong>
                    <span className="muted">
                      {isEs ? 'Clic en una línea para probarla' : 'Click a line to test it'}
                    </span>
                  </div>
                  {sfEval.lines.slice(0, 3).map((line) => {
                    const turn = boardState.fen.split(' ')[1]
                    const cpWhite = turn === 'b' ? -lineToCentipawns(line) : lineToCentipawns(line)
                    const sanPv = uciVariationToSan(boardState.fen, line.pv.slice(0, 8))
                    const firstUci = line.pv[0]
                    return (
                      <button
                        key={line.multipv}
                        type="button"
                        className="prep-sf-line"
                        onClick={() => firstUci && playStockfishFirstMove(firstUci)}
                      >
                        <span className="prep-sf-score">{formatEvaluation(cpWhite)}</span>
                        <span className="prep-sf-pv">{sanPv.length ? sanPv.join(' ') : line.pv.slice(0, 6).join(' ')}</span>
                      </button>
                    )
                  })}
                </div>
              ) : null}
            </div>

            {/* Right: Opponent Tree / ECO Targets / Achilles Heel */}
            <div className="prep-side-col">
              {labPanel === 'tree' ? (
                <div className="prep-panel">
                  {report.opponentTree.games === 0 ? (
                    <p className="empty-copy">
                      {isEs
                        ? `No hay partidas PGN de ${opponent.name} con ${oppColorLabel} para construir su árbol.`
                        : `No PGN games for ${opponent.name} as ${oppColorLabel} to build the tree.`}
                    </p>
                  ) : (
                    <>
                      <p className="muted prep-panel-hint">
                        {isEs
                          ? `Jugadas registradas en las ${report.opponentTree.games} partidas de ${opponent.name} con ${oppColorLabel}. Haz clic para avanzar y usa Stockfish para buscar refutaciones.`
                          : `Moves recorded across ${report.opponentTree.games} games of ${opponent.name} as ${oppColorLabel}. Click to step forward and use Stockfish to test ideas.`}
                      </p>
                      {treeState && treeState.node.children.length > 0 ? (
                        <div className="prep-tree-list">
                          {treeState.node.children.slice(0, 12).map((child) => {
                            const isOpponentMove =
                              (ourColor === 'w' && child.ply % 2 === 0) ||
                              (ourColor === 'b' && child.ply % 2 === 1)
                            return (
                              <button
                                key={child.san}
                                type="button"
                                className="prep-tree-row"
                                onClick={() => pushSanMove(child.san)}
                              >
                                <span className="prep-tree-move">
                                  <strong>
                                    {child.ply % 2 === 1 ? `${Math.ceil(child.ply / 2)}.` : `${child.ply / 2}...`}{' '}
                                    {child.san}
                                  </strong>
                                  <span className={cx('prep-role-tag', isOpponentMove && 'is-opp')}>
                                    {isOpponentMove ? (isEs ? 'Rival' : 'Opp') : isEs ? 'Tú' : 'You'}
                                  </span>
                                </span>
                                <span className="prep-tree-stats">
                                  <span>
                                    {child.games} {isEs ? 'P' : 'G'}
                                  </span>
                                  <span
                                    className={cx(
                                      'ai-badge',
                                      child.scorePercent <= 45
                                        ? 'ai-badge--ok'
                                        : child.scorePercent >= 65
                                          ? 'ai-badge--warn'
                                          : ''
                                    )}
                                  >
                                    {isEs ? 'Rival' : 'Opp'} {child.scorePercent}%
                                  </span>
                                  <ArrowRight size={13} />
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <p className="empty-copy">
                          {isEs
                            ? 'Llegaste al final de la línea registrada en sus PGNs. Usa "Stockfish aquí" para profundizar tu novedad.'
                            : 'Reached the end of their recorded PGN line. Use "Stockfish here" to deepen your novelty.'}
                        </p>
                      )}
                    </>
                  )}
                </div>
              ) : null}

              {labPanel === 'targets' ? (
                <div className="prep-panel">
                  {report.repertoireTargets.length === 0 ? (
                    <p className="empty-copy">
                      {isEs
                        ? 'Sin aperturas ECO analizadas del rival para este color.'
                        : 'No analyzed ECO openings for the opponent with this color.'}
                    </p>
                  ) : (
                    <div className="prep-cards-list">
                      {report.repertoireTargets.map((target) => (
                        <div key={`${target.eco}-${target.name}`} className="prep-target-row">
                          <div className="prep-target-row__main">
                            <div className="prep-target-row__title">
                              <span className="ai-badge">{target.eco}</span>
                              <strong>{target.name}</strong>
                              {target.verdict === 'target' ? (
                                <span className="ai-badge ai-badge--ok">
                                  {isEs ? 'Atacar' : 'Target'}
                                </span>
                              ) : target.verdict === 'danger' ? (
                                <span className="ai-badge ai-badge--warn">
                                  {isEs ? 'Arma fuerte' : 'Danger'}
                                </span>
                              ) : null}
                            </div>
                            <p className="muted prep-target-meta">
                              {target.games} {isEs ? 'partidas' : 'games'} · +{target.wins} ={target.draws} -{target.losses} ·{' '}
                              {isEs ? 'Score rival' : 'Opp score'} {target.scorePercent}%
                              {target.avgAccuracy !== null ? ` · Prec. ${target.avgAccuracy}%` : ''}
                            </p>
                          </div>
                          {target.sampleSans.length > 0 ? (
                            <button
                              type="button"
                              className="button button--outline button--sm"
                              onClick={() => loadRepertoireLine(target)}
                            >
                              {isEs ? 'Ver línea' : 'Load line'}
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {labPanel === 'weaknesses' ? (
                <div className="prep-panel">
                  {report.vulnerabilities.length === 0 ? (
                    <p className="empty-copy">
                      {isEs
                        ? `No se detectaron errores graves tempranos (ply ≤ 36) en las partidas analizadas de ${opponent.name} con ${oppColorLabel}.`
                        : `No major early mistakes (ply ≤ 36) found in analyzed games of ${opponent.name} as ${oppColorLabel}.`}
                    </p>
                  ) : (
                    <div className="prep-cards-list">
                      {report.vulnerabilities.map((v) => {
                        const isSelected = activeVulnerability?.id === v.id
                        return (
                          <div
                            key={v.id}
                            className={cx('prep-target-row', isSelected && 'is-selected')}
                          >
                            <div className="prep-target-row__main">
                              <div className="prep-target-row__title">
                                {v.openingEco ? <span className="ai-badge">{v.openingEco}</span> : null}
                                <strong>
                                  {v.moveNumber}
                                  {ourColor === 'w' ? '...' : '.'} {v.playedSan}
                                </strong>
                                <span className="ai-badge ai-badge--warn">
                                  -{(v.centipawnLoss / 100).toFixed(2)}
                                </span>
                                {v.bestMoveSan ? (
                                  <span className="muted">
                                    ({isEs ? 'mejor' : 'best'}: {v.bestMoveSan})
                                  </span>
                                ) : null}
                              </div>
                              <p className="muted prep-target-meta">
                                {v.openingName ? `${v.openingName} · ` : ''}
                                {v.event || (isEs ? 'Torneo' : 'Event')}
                                {v.date ? ` (${v.date})` : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              className="button button--outline button--sm"
                              onClick={() => loadVulnerability(v)}
                            >
                              {isEs ? 'En tablero' : 'On board'}
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {/* 4. GM Battle Plan (AI Second Dossier persisted in SQLite) */}
      {!reportLoading && opponent && report && prepSection === 'ai' ? (
        <section className="coach-card prep-ai-card">
          <div className="coach-card__head">
            <div>
              <h3>
                <Sparkles size={17} />{' '}
                {isEs ? 'Plan de Batalla GM (Segundo Virtual IA)' : 'GM Battle Plan (AI Second)'}
              </h3>
              <p className="muted chart-sub">
                {isEs
                  ? 'Genera y guarda en tu SQLite un dossier concreto de apertura, trampas y plan por fases para esta ronda.'
                  : 'Generate and persist in SQLite a concrete opening, trap, and phase-by-phase dossier for this round.'}
              </p>
            </div>
            <div className="prep-ai-actions">
              {turns.length > 0 ? (
                <>
                  <button
                    type="button"
                    className="button button--outline button--sm"
                    onClick={exportPrepHtml}
                  >
                    <Download size={14} /> HTML
                  </button>
                  <button
                    type="button"
                    className="button button--ghost button--sm"
                    onClick={() => saveTurns([])}
                    disabled={aiBusy}
                    title={isEs ? 'Limpiar dossier' : 'Clear dossier'}
                  >
                    <Trash2 size={14} />
                  </button>
                </>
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
                  onClick={() => runAiPrep()}
                >
                  <Sparkles size={14} />{' '}
                  {turns.length > 0
                    ? isEs
                      ? 'Regenerar plan'
                      : 'Regenerate plan'
                    : isEs
                      ? 'Generar Plan de Batalla'
                      : 'Generate Battle Plan'}
                </button>
              )}
            </div>
          </div>

          <AiStatusStrip
            apiKey={apiKey}
            onApiKeyChange={setApiKey}
            model={model}
            onModelChange={setModel}
            disabled={aiBusy}
            forceOpen={showKeyConfig}
            onForceOpenChange={setShowKeyConfig}
          />

          {toolStatus ? (
            <p className="ai-tool-status" role="status">
              <LoaderCircle size={14} className="spin" /> {toolStatus}
            </p>
          ) : null}

          {turns.length === 0 && !streamingText ? (
            <p className="empty-copy">
              {isEs
                ? `Pulsa "Generar Plan de Batalla" para que el Gran Maestro IA cruce todo el repertorio, estilo y errores reales de ${opponent.name} con tus armas con ${ourColorLabel}.`
                : `Click "Generate Battle Plan" so the AI GM cross-references ${opponent.name}’s repertoire, style, and mistakes with your ${ourColorLabel} weapons.`}
            </p>
          ) : null}

          <div className="ai-thread">
            {turns.map((turn) => (
              <div key={turn.id} className={cx('ai-turn', `ai-turn--${turn.role}`)}>
                {turn.role === 'user' ? (
                  <div className="ai-user-bubble">{turn.userText ?? turn.rawContent}</div>
                ) : (
                  <>
                    {turn.model ? (
                      <div className="ai-model-badge">
                        <Sparkles size={12} />
                        <span>
                          {isEs ? 'Generado con' : 'Generated with'} <strong>{turn.model}</strong>
                        </span>
                      </div>
                    ) : null}
                    <div
                      className="ai-report-body"
                      dangerouslySetInnerHTML={{ __html: turn.html ?? '' }}
                    />
                    {turn.suggestions && turn.suggestions.length > 0 && !aiBusy ? (
                      <div className="ai-suggestions">
                        {turn.suggestions.map((s) => (
                          <button
                            key={s}
                            type="button"
                            className="ai-suggestion-chip"
                            onClick={() => runAiPrep(s)}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ))}
            {streamingText ? (
              <div className="ai-turn ai-turn--assistant">
                <div
                  className="ai-report-body"
                  dangerouslySetInnerHTML={{ __html: parseAiCoachOutput(streamingText).html }}
                />
              </div>
            ) : null}
          </div>

          {turns.length > 0 ? (
            <form
              className="ai-followup-form"
              onSubmit={(e) => {
                e.preventDefault()
                if (question.trim() && !aiBusy) runAiPrep(question.trim())
              }}
            >
              <input
                type="text"
                className="input"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={
                  isEs
                    ? 'Pregunta al segundo virtual (ej. "¿Qué variante aguda le juega mejor a su Siciliana?")...'
                    : 'Ask your AI second (e.g. "Give me a sharp anti-Sicilian trap against them")...'
                }
                disabled={aiBusy}
              />
              <button
                type="submit"
                className="button button--primary"
                disabled={aiBusy || !question.trim()}
              >
                <Send size={15} />
              </button>
            </form>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}
