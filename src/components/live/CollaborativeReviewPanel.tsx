import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import {
  BarChart3,
  Brain,
  ChevronLeft,
  ChevronRight,
  Eraser,
  ExternalLink,
  Link2,
  LoaderCircle,
  MessageSquarePlus,
  RotateCcw,
  Sparkles,
  Square,
  Unlink2,
  Zap
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { StockfishEngine } from '../../engine/stockfish'
import {
  analyzeFullGame,
  DISPLAY_MOVE_GLYPH,
  formatEvaluation,
  getDisplayMoveCategory,
  lineToWhite,
  type FullGameAnalysis
} from '../../engine/analysis'
import { detectOpening, getBookPlyCount } from '../../engine/openings'
import { MaiaEnginePool } from '../../engine/maiaPool'
import { analyzeGameHumanLens } from '../../engine/humanLens'
import { buildReplay } from '../../lib/pgn'
import {
  fromSharedReviewAnalysis,
  toSharedReviewAnalysis,
  type LiveReviewState,
  type LiveReviewVariation,
  type SharedReviewAnalysis
} from '../../lib/liveProtocol'
import { useDatabase } from '../../contexts/DatabaseContext'
import { useToast } from '../../contexts/ToastContext'
import type { EngineEvaluation, GameTimeControl, MoveAnalysis } from '../../types'
import { cx } from '../../lib/utils'

interface CollaborativeReviewPanelProps {
  pgn: string
  savedGameId: string | null
  timeControl: GameTimeControl
  myName: string
  partnerName: string
  review: LiveReviewState
  currentPly: number
  currentFen: string
  syncEnabled: boolean
  onToggleSync: () => void
  drawColor: string | null
  onDrawColorChange: (color: string | null) => void
  onClearDraw: () => void
  onJumpToPly: (ply: number) => void
  onSelectVariation: (variation: LiveReviewVariation | null) => void
  onEvalUpdate: (ev: EngineEvaluation | null) => void
  onAnalyzingBroadcast: (stage: string, percent: number | null) => void
  onShareAnalysis: (shared: SharedReviewAnalysis) => void
  onCommentMove: (movePly: number, moveSan: string) => void
  onToggleBestArrow: (show: boolean, move: MoveAnalysis | null) => void
  showBestArrow: boolean
  isEs: boolean
  isPlayer: boolean
}

const DEPTH_OPTIONS = { quick: 8, standard: 12, deep: 16 } as const

const DRAW_PALETTE = [
  { color: '#2e9d68', labelEs: 'Verde', labelEn: 'Green' },
  { color: '#d97706', labelEs: 'Ámbar', labelEn: 'Amber' },
  { color: '#dc2626', labelEs: 'Rojo', labelEn: 'Red' },
  { color: '#2563eb', labelEs: 'Azul', labelEn: 'Blue' }
] as const

function buildVariationFromPv(
  basePly: number,
  baseFen: string,
  pv: string[],
  label: string
): LiveReviewVariation | null {
  try {
    const chess = new Chess(baseFen)
    const sans: string[] = []
    const fens: string[] = [baseFen]
    const moves: Array<{ from: string; to: string }> = []
    for (const uci of pv.slice(0, 8)) {
      if (uci.length < 4) break
      const m = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined
      })
      if (!m) break
      sans.push(m.san)
      fens.push(chess.fen())
      moves.push({ from: m.from, to: m.to })
    }
    if (!sans.length) return null
    return { basePly, baseFen, sans, fens, moves, step: 1, label }
  } catch {
    return null
  }
}

export function CollaborativeReviewPanel({
  pgn,
  savedGameId,
  timeControl,
  myName,
  partnerName,
  review,
  currentPly,
  currentFen,
  syncEnabled,
  onToggleSync,
  drawColor,
  onDrawColorChange,
  onClearDraw,
  onJumpToPly,
  onSelectVariation,
  onEvalUpdate,
  onAnalyzingBroadcast,
  onShareAnalysis,
  onCommentMove,
  onToggleBestArrow,
  showBestArrow,
  isEs,
  isPlayer
}: CollaborativeReviewPanelProps) {
  const { db } = useDatabase()
  const { showToast } = useToast()
  const engineRef = useRef<StockfishEngine | null>(null)
  const maiaRef = useRef<MaiaEnginePool | null>(null)
  const stopRef = useRef(false)
  const [engineReady, setEngineReady] = useState(false)
  const [depthKey, setDepthKey] = useState<keyof typeof DEPTH_OPTIONS>('standard')
  const [analyzing, setAnalyzing] = useState(false)
  const [analyzePct, setAnalyzePct] = useState(0)
  const [maiaBusy, setMaiaBusy] = useState(false)
  const [maiaPct, setMaiaPct] = useState(0)
  const [localAnalysis, setLocalAnalysis] = useState<FullGameAnalysis | null>(null)
  const [localDepth, setLocalDepth] = useState<number>(12)
  const [liveEval, setLiveEval] = useState<EngineEvaluation | null>(null)

  const replay = useMemo(() => {
    try {
      return buildReplay(pgn)
    } catch {
      return null
    }
  }, [pgn])

  const opening = useMemo(() => (replay ? detectOpening(replay.moves.map((m) => m.san)) : null), [replay])
  const bookPlies = useMemo(() => (replay ? getBookPlyCount(replay.moves.map((m) => m.san)) : 0), [replay])

  // Prefer shared analysis from partner if local analysis is missing or lacks humanLens while shared has it
  const sharedFull = useMemo(() => fromSharedReviewAnalysis(review.sharedAnalysis), [review.sharedAnalysis])
  const activeAnalysis = useMemo(() => {
    if (localAnalysis && sharedFull) {
      if (!localAnalysis.humanLens && sharedFull.humanLens) return sharedFull
      return localAnalysis
    }
    return localAnalysis ?? sharedFull
  }, [localAnalysis, sharedFull])

  // Hydrate partner's shared analysis into our local SQLite DB automatically!
  useEffect(() => {
    if (!savedGameId || !review.sharedAnalysis || !sharedFull) return
    const existing = db.getGameAnalysis(savedGameId)
    const shouldSave = !existing || (!existing.analysis.humanLens && Boolean(sharedFull.humanLens))
    if (shouldSave) {
      void db.saveGameAnalysis(savedGameId, review.sharedAnalysis.depth, sharedFull).catch(() => undefined)
    }
  }, [db, savedGameId, review.sharedAnalysis, sharedFull])

  // Hydrate any cached analysis for this savedGameId on mount
  useEffect(() => {
    if (!savedGameId) return
    const cached = db.getGameAnalysis(savedGameId)
    if (cached && !localAnalysis) {
      setLocalAnalysis(cached.analysis)
      setLocalDepth(cached.depth)
    }
  }, [db, savedGameId, localAnalysis])

  // Boot Stockfish WASM lazily when review opens
  useEffect(() => {
    const engine = new StockfishEngine()
    engineRef.current = engine
    let cancelled = false
    engine
      .init()
      .then(() => {
        if (!cancelled) setEngineReady(true)
      })
      .catch(() => {
        if (!cancelled) setEngineReady(false)
      })
    return () => {
      cancelled = true
      stopRef.current = true
      engine.destroy()
      engineRef.current = null
      maiaRef.current?.destroy()
      maiaRef.current = null
    }
  }, [])

  // Debounced live evaluation for the current position (including what-if variations)
  useEffect(() => {
    if (!engineReady || !engineRef.current || analyzing) return
    let active = true
    const timer = window.setTimeout(() => {
      engineRef.current
        ?.evaluate(currentFen, Math.min(DEPTH_OPTIONS[depthKey], 12), 3)
        .then((ev) => {
          if (!active) return
          setLiveEval(ev)
          onEvalUpdate(ev)
        })
        .catch(() => undefined)
    }, 240)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [engineReady, currentFen, depthKey, analyzing, onEvalUpdate])

  const runFullAnalysis = async () => {
    if (!replay || !engineRef.current || analyzing) return
    const depth = DEPTH_OPTIONS[depthKey]
    setAnalyzing(true)
    setAnalyzePct(0)
    stopRef.current = false
    if (isPlayer) onAnalyzingBroadcast('stockfish', 0)
    try {
      const result = await analyzeFullGame(
        engineRef.current,
        replay,
        depth,
        (current, total) => {
          const pct = total > 0 ? Math.round((current / total) * 100) : 0
          setAnalyzePct(pct)
          if (isPlayer && (pct % 10 === 0 || current === total)) {
            onAnalyzingBroadcast('stockfish', pct)
          }
        },
        () => stopRef.current
      )
      setLocalAnalysis(result)
      setLocalDepth(depth)
      if (savedGameId) {
        await db.saveGameAnalysis(savedGameId, depth, result).catch(() => undefined)
      }
      if (isPlayer) {
        onShareAnalysis(toSharedReviewAnalysis(result, depth, myName))
      }
      showToast(
        isEs ? 'Análisis Rookmark completado y compartido.' : 'Rookmark analysis completed and shared.',
        'success'
      )
    } catch (err) {
      if (String((err as Error)?.message) !== 'analysis-stopped') {
        showToast(isEs ? 'Error al analizar con Stockfish.' : 'Stockfish analysis failed.', 'error')
      }
    } finally {
      setAnalyzing(false)
      if (isPlayer) onAnalyzingBroadcast('stockfish', null)
    }
  }

  const runMaiaLens = async () => {
    if (!activeAnalysis || maiaBusy) return
    setMaiaBusy(true)
    setMaiaPct(0)
    if (isPlayer) onAnalyzingBroadcast('maia', 0)
    try {
      if (!maiaRef.current) maiaRef.current = new MaiaEnginePool()
      const pool = maiaRef.current
      const waitReady = () =>
        new Promise<void>((resolve, reject) => {
          const snap = pool.getSnapshot()
          if (snap.status === 'ready') {
            resolve()
            return
          }
          const unsub = pool.subscribe((next) => {
            if (next.status === 'ready') {
              unsub()
              resolve()
            } else if (next.status === 'error') {
              unsub()
              reject(new Error(next.error ?? 'maia-error'))
            } else if (next.status === 'idle') {
              pool.download()
            }
          })
          if (snap.status === 'idle' || snap.status === 'error') pool.download()
          else pool.init()
        })
      await waitReady()
      const lens = await analyzeGameHumanLens(pool, activeAnalysis, {
        bookPlies,
        timeControl,
        onProgress: (done, total) => {
          const pct = total > 0 ? Math.round((done / total) * 100) : 0
          setMaiaPct(pct)
          if (isPlayer && (pct % 10 === 0 || done === total)) {
            onAnalyzingBroadcast('maia', pct)
          }
        }
      })
      const enriched: FullGameAnalysis = { ...activeAnalysis, humanLens: lens }
      setLocalAnalysis(enriched)
      if (savedGameId) {
        await db.saveGameAnalysis(savedGameId, localDepth, enriched).catch(() => undefined)
      }
      if (isPlayer) {
        onShareAnalysis(toSharedReviewAnalysis(enriched, localDepth, myName))
      }
      showToast(isEs ? 'Lente Humano Maia-3 listo y compartido.' : 'Maia-3 Human Lens ready and shared.', 'success')
    } catch {
      showToast(isEs ? 'No se pudo cargar Maia-3 ONNX.' : 'Could not load Maia-3 ONNX.', 'error')
    } finally {
      setMaiaBusy(false)
      if (isPlayer) onAnalyzingBroadcast('maia', null)
    }
  }

  const currentMoveAnalysis = useMemo(
    () => (activeAnalysis && currentPly > 0 ? (activeAnalysis.moves[currentPly - 1] ?? null) : null),
    [activeAnalysis, currentPly]
  )

  useEffect(() => {
    onToggleBestArrow(showBestArrow, currentMoveAnalysis)
  }, [showBestArrow, currentMoveAnalysis, onToggleBestArrow])

  // Build SVG Advantage Graph points
  const graphData = useMemo(() => {
    if (!activeAnalysis || !activeAnalysis.moves.length) return null
    const width = 460
    const height = 84
    const midY = height / 2
    const vals: Array<{ ply: number; score: number }> = [{ ply: 0, score: 20 }]
    for (const m of activeAnalysis.moves) {
      const s = m.scoreAfterWhite ?? m.scoreBeforeWhite ?? 0
      vals.push({ ply: m.ply, score: Math.max(-600, Math.min(600, s)) })
    }
    const maxPly = Math.max(1, vals[vals.length - 1].ply)
    const xOf = (ply: number) => (ply / maxPly) * width
    const yOf = (score: number) => midY - (score / 600) * (midY - 6)
    const pathD = vals
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.ply).toFixed(1)},${yOf(p.score).toFixed(1)}`)
      .join(' ')
    const areaD = `${pathD} L${width},${midY} L0,${midY} Z`
    const keyPly = activeAnalysis.keyMoment?.ply ?? null
    return { width, height, midY, xOf, yOf, pathD, areaD, maxPly, keyPly }
  }, [activeAnalysis])

  const liveLines = useMemo(() => {
    if (!liveEval?.lines?.length) return []
    const sideToMove = currentFen.split(' ')[1] === 'b' ? 'b' : 'w'
    return liveEval.lines.slice(0, 3).map((line) => ({
      ...line,
      whiteScore: lineToWhite(line, sideToMove),
      label: formatEvaluation(lineToWhite(line, sideToMove))
    }))
  }, [liveEval, currentFen])

  return (
    <div className="live-review">
      <div className="live-review__sync-bar">
        <button
          type="button"
          className={cx('button button--xs', syncEnabled ? 'button--primary' : 'button--outline')}
          onClick={onToggleSync}
        >
          {syncEnabled ? <Link2 size={13} /> : <Unlink2 size={13} />}
          {syncEnabled
            ? isEs
              ? `Sincronizado con ${partnerName}`
              : `Synced with ${partnerName}`
            : isEs
              ? 'Explorando solo'
              : 'Exploring solo'}
        </button>

        {isPlayer ? (
          <div className="live-review__draw-tools" role="group" aria-label={isEs ? 'Dibujar flechas' : 'Draw arrows'}>
            {DRAW_PALETTE.map((item) => (
              <button
                key={item.color}
                type="button"
                className={cx('live-draw-swatch', drawColor === item.color && 'is-active')}
                style={{ backgroundColor: item.color }}
                title={isEs ? `Flecha ${item.labelEs}` : `${item.labelEn} arrow`}
                onClick={() => onDrawColorChange(drawColor === item.color ? null : item.color)}
                aria-pressed={drawColor === item.color}
              />
            ))}
            <button
              type="button"
              className="button button--ghost button--xs"
              onClick={onClearDraw}
              title={isEs ? 'Borrar flechas' : 'Clear arrows'}
            >
              <Eraser size={13} />
            </button>
          </div>
        ) : null}
      </div>

      {review.variation ? (
        <div className="live-review__variation-bar">
          <span>
            <strong>{isEs ? 'Variante:' : 'Line:'}</strong> {review.variation.label ?? ''}{' '}
            {review.variation.sans.slice(0, review.variation.step).join(' ')}
          </span>
          <div className="row-actions">
            <button
              type="button"
              className="button button--ghost button--xs"
              disabled={review.variation.step <= 1}
              aria-label={isEs ? 'Jugada anterior de variante' : 'Previous line move'}
              onClick={() =>
                onSelectVariation({
                  ...review.variation!,
                  step: Math.max(1, review.variation!.step - 1)
                })
              }
            >
              <ChevronLeft size={13} />
            </button>
            <button
              type="button"
              className="button button--ghost button--xs"
              disabled={review.variation.step >= review.variation.sans.length}
              aria-label={isEs ? 'Siguiente jugada de variante' : 'Next line move'}
              onClick={() =>
                onSelectVariation({
                  ...review.variation!,
                  step: Math.min(review.variation!.sans.length, review.variation!.step + 1)
                })
              }
            >
              <ChevronRight size={13} />
            </button>
            <button type="button" className="button button--outline button--xs" onClick={() => onSelectVariation(null)}>
              <RotateCcw size={12} />
              {isEs ? 'Volver' : 'Return'}
            </button>
          </div>
        </div>
      ) : null}

      <div className="live-review__engine-bar">
        <select
          value={depthKey}
          onChange={(e) => setDepthKey(e.target.value as keyof typeof DEPTH_OPTIONS)}
          disabled={analyzing}
          aria-label={isEs ? 'Profundidad Stockfish' : 'Stockfish depth'}
        >
          <option value="quick">{isEs ? 'Rápido (d8)' : 'Quick (d8)'}</option>
          <option value="standard">{isEs ? 'Estándar (d12)' : 'Standard (d12)'}</option>
          <option value="deep">{isEs ? 'Profundo (d16)' : 'Deep (d16)'}</option>
        </select>

        {analyzing ? (
          <button
            type="button"
            className="button button--outline button--xs"
            onClick={() => {
              stopRef.current = true
              engineRef.current?.stop()
            }}
          >
            <Square size={12} />
            {isEs ? `Detener (${analyzePct}%)` : `Stop (${analyzePct}%)`}
          </button>
        ) : (
          <button
            type="button"
            className="button button--primary button--xs"
            disabled={!engineReady || !replay}
            onClick={() => void runFullAnalysis()}
          >
            <Zap size={13} />
            {activeAnalysis
              ? isEs
                ? 'Re-analizar'
                : 'Re-analyze'
              : isEs
                ? 'Analizar con Stockfish'
                : 'Analyze with Stockfish'}
          </button>
        )}

        {activeAnalysis ? (
          <button
            type="button"
            className={cx('button button--xs', activeAnalysis.humanLens ? 'button--outline' : 'button--secondary')}
            disabled={maiaBusy}
            onClick={() => void runMaiaLens()}
          >
            {maiaBusy ? <LoaderCircle size={13} className="spin" /> : <Brain size={13} />}
            {maiaBusy
              ? `Maia-3 ${maiaPct}%`
              : activeAnalysis.humanLens
                ? isEs
                  ? 'Maia-3 ✓'
                  : 'Maia-3 ✓'
                : isEs
                  ? 'Maia-3'
                  : 'Maia-3'}
          </button>
        ) : null}

        {savedGameId ? (
          <Link
            to={`/analysis?game=${encodeURIComponent(savedGameId)}`}
            className="button button--ghost button--xs"
            title={isEs ? 'Abrir en el escritorio completo de Análisis' : 'Open in full Analysis desk'}
          >
            <ExternalLink size={13} />
            {isEs ? 'Completo' : 'Full'}
          </Link>
        ) : null}
      </div>

      {review.analyzingBy ? (
        <div className="live-review__partner-busy">
          <LoaderCircle size={13} className="spin" />
          <span>
            {isEs
              ? `${review.analyzingBy.name} está analizando (${review.analyzingBy.stage} ${review.analyzingBy.percent}%)…`
              : `${review.analyzingBy.name} is analyzing (${review.analyzingBy.stage} ${review.analyzingBy.percent}%)…`}
          </span>
        </div>
      ) : null}

      {opening ? (
        <div className="live-review__opening">
          <span className="live-pill">{opening.eco}</span>
          <span>{opening.name}</span>
        </div>
      ) : null}

      {liveLines.length > 0 ? (
        <div className="live-review__lines">
          {liveLines.map((line) => (
            <button
              key={line.multipv}
              type="button"
              className="live-review__line"
              onClick={() => {
                const v = buildVariationFromPv(currentPly, currentFen, line.pv, line.label)
                if (v) onSelectVariation(v)
              }}
              title={isEs ? 'Explorar esta variante en el tablero' : 'Explore this line on the board'}
            >
              <strong className={line.whiteScore >= 0 ? 'is-w' : 'is-b'}>{line.label}</strong>
              <span className="muted">{line.pv.slice(0, 5).join(' ')}</span>
            </button>
          ))}
        </div>
      ) : null}

      {activeAnalysis ? (
        <div className="live-review__report">
          <div className="live-review__scores">
            <div className="live-score-card">
              <span className="live-score-card__side">♔ {isEs ? 'Blancas' : 'White'}</span>
              <strong>{activeAnalysis.whiteAccuracy.toFixed(1)}%</strong>
              <small className="muted">
                ACPL {Math.round(activeAnalysis.whiteAcpl)} · ?? {activeAnalysis.whiteBlunders} · ?{' '}
                {activeAnalysis.whiteMistakes}
              </small>
              {activeAnalysis.humanLens &&
              (activeAnalysis.humanLens.white.otbEquivalentElo ?? activeAnalysis.humanLens.white.maiaBlitzElo) !==
                null ? (
                <small className="live-maia-elo">
                  Maia ~
                  {Math.round(
                    (activeAnalysis.humanLens.white.otbEquivalentElo ??
                      activeAnalysis.humanLens.white.maiaBlitzElo) as number
                  )}
                </small>
              ) : null}
            </div>
            <div className="live-score-card">
              <span className="live-score-card__side">♚ {isEs ? 'Negras' : 'Black'}</span>
              <strong>{activeAnalysis.blackAccuracy.toFixed(1)}%</strong>
              <small className="muted">
                ACPL {Math.round(activeAnalysis.blackAcpl)} · ?? {activeAnalysis.blackBlunders} · ?{' '}
                {activeAnalysis.blackMistakes}
              </small>
              {activeAnalysis.humanLens &&
              (activeAnalysis.humanLens.black.otbEquivalentElo ?? activeAnalysis.humanLens.black.maiaBlitzElo) !==
                null ? (
                <small className="live-maia-elo">
                  Maia ~
                  {Math.round(
                    (activeAnalysis.humanLens.black.otbEquivalentElo ??
                      activeAnalysis.humanLens.black.maiaBlitzElo) as number
                  )}
                </small>
              ) : null}
            </div>
          </div>

          {activeAnalysis.keyMoment ? (
            <button
              type="button"
              className="button button--outline button--xs live-review__key-btn"
              onClick={() => onJumpToPly(activeAnalysis.keyMoment!.ply)}
            >
              <Sparkles size={13} />
              {isEs
                ? `Punto clave: ${activeAnalysis.keyMoment.moveNumber}${activeAnalysis.keyMoment.color === 'w' ? '.' : '...'} ${activeAnalysis.keyMoment.san}`
                : `Key moment: ${activeAnalysis.keyMoment.moveNumber}${activeAnalysis.keyMoment.color === 'w' ? '.' : '...'} ${activeAnalysis.keyMoment.san}`}
            </button>
          ) : null}

          {graphData ? (
            <svg
              className="live-eval-graph"
              viewBox={`0 0 ${graphData.width} ${graphData.height}`}
              role="img"
              aria-label={isEs ? 'Gráfico de evaluación' : 'Evaluation graph'}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                onJumpToPly(Math.round(ratio * graphData.maxPly))
              }}
            >
              <line
                x1="0"
                y1={graphData.midY}
                x2={graphData.width}
                y2={graphData.midY}
                className="live-eval-graph__axis"
              />
              <path d={graphData.areaD} className="live-eval-graph__area" />
              <path d={graphData.pathD} className="live-eval-graph__line" />
              {graphData.keyPly !== null ? (
                <circle
                  cx={graphData.xOf(graphData.keyPly)}
                  cy={graphData.midY}
                  r="4"
                  className="live-eval-graph__key"
                />
              ) : null}
              <line
                x1={graphData.xOf(currentPly)}
                y1="0"
                x2={graphData.xOf(currentPly)}
                y2={graphData.height}
                className="live-eval-graph__cursor"
              />
            </svg>
          ) : null}

          <div className="live-review__moves">
            {activeAnalysis.moves.map((m) => {
              const cat = getDisplayMoveCategory(m, bookPlies)
              const glyph = DISPLAY_MOVE_GLYPH[cat]
              const isActive = m.ply === currentPly
              return (
                <div key={m.ply} className={cx('live-review-move', isActive && 'is-active')}>
                  <button type="button" className="live-review-move__main" onClick={() => onJumpToPly(m.ply)}>
                    <span className="muted">
                      {m.moveNumber}
                      {m.color === 'w' ? '.' : '...'}
                    </span>
                    <strong>{m.san}</strong>
                    <span className={cx('live-glyph', `is-${cat}`)}>{glyph}</span>
                    {m.centipawnLoss !== null && m.centipawnLoss > 20 ? (
                      <small className="muted">−{Math.round(m.centipawnLoss)}</small>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    className="live-review-move__chat"
                    onClick={() => onCommentMove(m.ply, m.san)}
                    title={isEs ? 'Comentar esta jugada en el chat' : 'Comment this move in chat'}
                  >
                    <MessageSquarePlus size={12} />
                  </button>
                </div>
              )
            })}
          </div>

          {currentMoveAnalysis ? (
            <div className="live-review__best-toggle">
              <button
                type="button"
                className={cx('button button--xs', showBestArrow ? 'button--primary' : 'button--outline')}
                onClick={() => onToggleBestArrow(!showBestArrow, currentMoveAnalysis)}
              >
                <BarChart3 size={12} />
                {isEs
                  ? showBestArrow
                    ? 'Ocultar mejor jugada'
                    : 'Mostrar mejor jugada'
                  : showBestArrow
                    ? 'Hide best move'
                    : 'Show best move'}
              </button>
              {currentMoveAnalysis.bestMoveSan ? (
                <span className="muted">
                  {isEs ? 'Mejor:' : 'Best:'} <strong>{currentMoveAnalysis.bestMoveSan}</strong>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="live-review__cta">
          <p className="muted">
            {isEs
              ? 'Pulsa «Analizar con Stockfish» para revisar juntos la precisión, los errores clave y la lente humana Maia-3.'
              : 'Click "Analyze with Stockfish" to review accuracy, key turning points, and Maia-3 Human Lens together.'}
          </p>
        </div>
      )}
    </div>
  )
}
