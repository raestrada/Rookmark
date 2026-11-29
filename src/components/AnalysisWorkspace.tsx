import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  CircleSlash2,
  Clipboard,
  Database,
  Download,
  ExternalLink,
  FlipVertical2,
  Gauge,
  Link2,
  Search,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  TriangleAlert,
  Zap
} from 'lucide-react'
import { useIntl } from 'react-intl'
import type { EngineEvaluation, FollowedPlayer, Game, MoveAnalysis } from '../types'
import { buildReplay } from '../lib/pgn'
import { useLocale } from '../contexts/LocaleContext'
import { cx, formatDate, formatNumber } from '../lib/utils'
import { StockfishEngine } from '../engine/stockfish'
import {
  analyzeFullGame,
  evaluationWhite,
  formatEvaluation,
  lineToWhite,
  MOVE_NOTATION,
  uciToSan,
  uciVariationToSan,
  type FullGameAnalysis
} from '../engine/analysis'
import { findLichessMasterGame, type LichessMasterMatch } from '../lib/lichess'
import { Chessboard, EvaluationBar } from './Chessboard'
import { AnalysisProgress } from './AnalysisProgress'
import { Modal } from './Modal'
import { useDatabase } from '../contexts/DatabaseContext'
import { useToast } from '../contexts/ToastContext'

interface AnalysisWorkspaceProps {
  game: Game
  onDelete: () => void
}

const DEPTHS = { quick: 8, standard: 12, deep: 16 } as const

function classificationIcon(classification: MoveAnalysis['classification']) {
  if (classification === 'blunder') return <ShieldAlert size={14} />
  if (classification === 'mistake') return <AlertTriangle size={14} />
  if (classification === 'inaccuracy') return <TriangleAlert size={14} />
  if (classification === 'best') return <Sparkles size={14} />
  return <Activity size={14} />
}

function classificationLabel(classification: MoveAnalysis['classification']): string {
  return `analysis.class.${classification}`
}

export function AnalysisWorkspace({ game, onDelete }: AnalysisWorkspaceProps) {
  const intl = useIntl()
  const { locale } = useLocale()
  const { db, refresh, revision } = useDatabase()
  const { showToast } = useToast()
  const engineRef = useRef<StockfishEngine | null>(null)
  const stopRef = useRef(false)
  const [engineState, setEngineState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [currentPly, setCurrentPly] = useState(0)
  const [boardOrientation, setBoardOrientation] = useState<'white' | 'black'>('white')
  const [evaluation, setEvaluation] = useState<{ fen: string; data: EngineEvaluation } | null>(null)
  const [evalBusy, setEvalBusy] = useState(false)
  const [depthKey, setDepthKey] = useState<keyof typeof DEPTHS>('standard')
  const [analysis, setAnalysis] = useState<FullGameAnalysis | null>(null)
  const [analysisMeta, setAnalysisMeta] = useState<{ depth: number; analyzedAt: string } | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisStartedAt, setAnalysisStartedAt] = useState(0)
  const [progress, setProgress] = useState({ current: 0, total: 1 })
  const [liveMoves, setLiveMoves] = useState<MoveAnalysis[]>([])
  const [masterState, setMasterState] = useState<'idle' | 'searching' | 'none' | 'found'>('idle')
  const [masterMatch, setMasterMatch] = useState<LichessMasterMatch | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [linkedIds, setLinkedIds] = useState<Set<string>>(new Set())
  const [mobileTab, setMobileTab] = useState<'moves' | 'engine' | 'report'>('moves')

  const replayResult = useMemo(() => {
    try {
      return { replay: buildReplay(game.pgn), error: null as string | null }
    } catch (error) {
      return { replay: null, error: error instanceof Error ? error.message : 'Invalid PGN' }
    }
  }, [game.pgn])
  const replay = replayResult.replay
  const depth = DEPTHS[depthKey]

  useEffect(() => {
    const cached = db.getGameAnalysis(game.id)
    setAnalysis(cached?.analysis ?? null)
    setAnalysisMeta(cached ? { depth: cached.depth, analyzedAt: cached.analyzedAt } : null)
    setCurrentPly(0)
    setBoardOrientation('white')
    setEvaluation(null)
    setMasterState('idle')
    setMasterMatch(null)
    setAnalyzing(false)
    setLiveMoves([])
  }, [db, game.id])

  useEffect(() => {
    setFollowing(db.listFollowing())
    setLinkedIds(db.linkedPlayerIds(game.id))
  }, [db, game.id, revision])

  const currentFen = replay?.positions[currentPly] ?? ''
  const currentMove = currentPly > 0 ? replay?.moves[currentPly - 1] : null
  const currentMoveAnalysis = currentPly > 0 ? analysis?.moves[currentPly - 1] : null
  const boardAnnotation =
    currentMoveAnalysis &&
    currentMoveAnalysis.classification !== 'good' &&
    currentMoveAnalysis.classification !== 'unknown'
      ? {
          square: currentMoveAnalysis.uci.slice(2, 4),
          glyph: MOVE_NOTATION[currentMoveAnalysis.classification],
          tone: currentMoveAnalysis.classification
        }
      : null
  const shownEvaluation = evaluation?.fen === currentFen ? evaluation.data : null
  const lastEvaluatedScore = evaluation ? evaluationWhite(evaluation.data, evaluation.fen) : 0
  const whiteScore =
    shownEvaluation && currentFen ? evaluationWhite(shownEvaluation, currentFen) : lastEvaluatedScore
  const engineLines = shownEvaluation?.lines.slice(0, 3) ?? []
  const bestMoveUci = shownEvaluation?.bestMove ?? null
  const bestMoveSan = uciToSan(currentFen, bestMoveUci)
  const bestMove = bestMoveUci
    ? { from: bestMoveUci.slice(0, 2), to: bestMoveUci.slice(2, 4) }
    : null
  const advantageSide = !shownEvaluation || evalBusy
    ? null
    : whiteScore > 30
      ? 'white'
      : whiteScore < -30
        ? 'black'
        : 'level'

  useEffect(() => {
    let active = true
    const engine = new StockfishEngine()
    engineRef.current = engine
    engine
      .init()
      .then(() => {
        if (active) setEngineState('ready')
      })
      .catch((error) => {
        if (!active) return
        console.error(error)
        setEngineState('error')
      })
    return () => {
      active = false
      engine.destroy()
      engineRef.current = null
    }
  }, [])

  useEffect(() => {
    if (engineState !== 'ready' || !currentFen) return
    let active = true
    setEvalBusy(true)
    const timer = window.setTimeout(() => {
      engineRef.current
        ?.evaluate(currentFen, depth)
        .then((data) => {
          if (active) setEvaluation({ fen: currentFen, data })
        })
        .catch((error) => {
          if (active && String(error?.message) !== 'analysis-stopped') console.warn(error)
        })
        .finally(() => {
          if (active) setEvalBusy(false)
        })
    }, 250)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [engineState, currentFen, depth])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!replay) return
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
      if (event.key === 'ArrowLeft') setCurrentPly((value) => Math.max(0, value - 1))
      if (event.key === 'ArrowRight') setCurrentPly((value) => Math.min(replay.moves.length, value + 1))
      if (event.key === 'Home') setCurrentPly(0)
      if (event.key === 'End') setCurrentPly(replay.moves.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [replay])

  const copyPgn = async () => {
    await navigator.clipboard.writeText(game.pgn)
    showToast(intl.formatMessage({ id: 'common.copied' }), 'success')
  }

  const downloadPgn = () => {
    const blob = new Blob([game.pgn], { type: 'application/x-chess-pgn' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${game.white} - ${game.black}.pgn`.replace(/[\\/:*?"<>|]+/g, '-')
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const runAnalysis = async () => {
    if (!replay || !engineRef.current) return
    setAnalyzing(true)
    setAnalysisStartedAt(Date.now())
    setAnalysis(null)
    stopRef.current = false
    setProgress({ current: 0, total: replay.positions.length })
    setLiveMoves([])
    try {
      const result = await analyzeFullGame(
        engineRef.current,
        replay,
        depth,
        (current, total) => setProgress({ current, total }),
        () => stopRef.current,
        (classified) => setLiveMoves((reviewed) => [...reviewed, classified])
      )
      const analyzedAt = new Date().toISOString()
      setAnalysis(result)
      setAnalysisMeta({ depth, analyzedAt })
      try {
        await db.saveGameAnalysis(game.id, depth, result)
      } catch (error) {
        console.error(error)
        showToast(intl.formatMessage({ id: 'analysis.cacheFailed' }), 'error')
      }
      showToast(intl.formatMessage({ id: 'analysis.complete' }), 'success')
    } catch (error) {
      if (String((error as Error)?.message) !== 'analysis-stopped') {
        console.error(error)
        showToast(intl.formatMessage({ id: 'errors.engineFailed' }), 'error')
      }
    } finally {
      setAnalyzing(false)
    }
  }

  const stopAnalysis = () => {
    stopRef.current = true
    engineRef.current?.stop()
    setAnalyzing(false)
  }

  const togglePlayerLink = async (playerId: string) => {
    await db.toggleGamePlayerLink(game.id, playerId)
    setLinkedIds(db.linkedPlayerIds(game.id))
    refresh()
  }

  const linkedNames = following.filter((player) => linkedIds.has(player.id)).map((player) => player.name)

  const lookupMasters = async () => {
    if (!replay) return
    setMasterState('searching')
    setMasterMatch(null)
    try {
      const match = await findLichessMasterGame(replay)
      setMasterMatch(match)
      setMasterState(match ? 'found' : 'none')
    } catch {
      setMasterState('none')
    }
  }

  const activeMove = currentPly > 0 ? replay?.moves[currentPly - 1] : null
  const lastMove = activeMove ? { from: activeMove.from, to: activeMove.to } : null
  const displayRound = game.round && !['?', '-', '—'].includes(game.round.trim()) ? game.round.trim() : null
  const movePairs = useMemo(() => {
    if (!replay) return []
    const pairs: Array<{
      moveNumber: number
      white?: { ply: number; san: string; analyzed?: MoveAnalysis }
      black?: { ply: number; san: string; analyzed?: MoveAnalysis }
    }> = []
    replay.moves.forEach((move, index) => {
      const ply = index + 1
      const analyzed = analysis?.moves[index]
      if (move.color === 'w' || !pairs.length) {
        pairs.push({
          moveNumber: Math.floor(index / 2) + 1,
          white: move.color === 'w' ? { ply, san: move.san, analyzed } : undefined,
          black: move.color === 'b' ? { ply, san: move.san, analyzed } : undefined
        })
      } else {
        pairs[pairs.length - 1].black = { ply, san: move.san, analyzed }
      }
    })
    return pairs
  }, [replay, analysis])
  const graphMoves = analysis?.moves ?? []
  const graphPoints = graphMoves.map((move, index) => {
    const score = Math.max(-600, Math.min(600, move.scoreAfterWhite ?? move.scoreBeforeWhite))
    return `${(index / Math.max(1, graphMoves.length - 1)) * 600},${50 - (score / 600) * 42}`
  })

  if (replayResult.error || !replay) {
    return (
      <div className="empty-state">
        <CircleSlash2 size={28} />
        <h2>{intl.formatMessage({ id: 'common.error' })}</h2>
        <p>{replayResult.error}</p>
      </div>
    )
  }

  return (
    <div className="analysis-workspace" data-mobile-tab={mobileTab}>
      <header className="game-header">
        <div>
          <span className="kicker">
            {game.event ?? intl.formatMessage({ id: 'analysis.title' })} · {game.date ? formatDate(game.date, locale) : '—'}
          </span>
          <h1>
            {game.white} <span className="vs">vs</span> {game.black}
          </h1>
          <div className="meta-row">
            <span>{game.result}</span>
            {displayRound ? <span>{intl.formatMessage({ id: 'analysis.round' })} {displayRound}</span> : null}
            {analysis?.opening ? (
              <span>
                {analysis.opening.eco} · {analysis.opening.name}
              </span>
            ) : null}
            <span>
              {game.source === 'lichess'
                ? 'Lichess'
                : game.source === 'demo-public-domain'
                  ? intl.formatMessage({ id: 'analysis.publicDomain' })
                  : 'PGN'}
            </span>
            {linkedNames.length ? (
              <span title={linkedNames.join(', ')}>
                {intl.formatMessage({ id: 'analysis.linkedPlayers' })}: {linkedNames.join(', ')}
              </span>
            ) : null}
          </div>
        </div>
        <div className="game-header__actions">
          <button className="button button--outline button--sm" onClick={() => setLinkOpen(true)}>
            <Link2 size={14} />
            {linkedIds.size
              ? `${intl.formatMessage({ id: 'analysis.linkedPlayers' })} (${linkedIds.size})`
              : intl.formatMessage({ id: 'analysis.linkPlayer' })}
          </button>
          {game.lichessUrl || game.lichessId ? (
            <a
              className="button button--ghost button--sm"
              href={game.lichessUrl ?? `https://lichess.org/${game.lichessId}`}
              target="_blank"
              rel="noreferrer"
            >
              {intl.formatMessage({ id: 'analysis.openLichess' })} <ExternalLink size={14} />
            </a>
          ) : null}
          <button className="icon-button" onClick={copyPgn} title={intl.formatMessage({ id: 'analysis.copyPgn' })} aria-label={intl.formatMessage({ id: 'analysis.copyPgn' })}>
            <Clipboard size={17} />
          </button>
          <button className="icon-button" onClick={downloadPgn} title={intl.formatMessage({ id: 'analysis.downloadPgn' })} aria-label={intl.formatMessage({ id: 'analysis.downloadPgn' })}>
            <Download size={17} />
          </button>
          <button className="icon-button icon-button--danger" onClick={onDelete} title={intl.formatMessage({ id: 'analysis.deleteGame' })} aria-label={intl.formatMessage({ id: 'analysis.deleteGame' })}>
            <Trash2 size={16} />
          </button>
        </div>
      </header>

      <div className="analysis-layout">
        <section className="board-column">
          {(() => {
            const whiteElo = replay.headers.WhiteElo && replay.headers.WhiteElo !== '?' ? replay.headers.WhiteElo : null
            const blackElo = replay.headers.BlackElo && replay.headers.BlackElo !== '?' ? replay.headers.BlackElo : null
            const whiteTitle = replay.headers.WhiteTitle && replay.headers.WhiteTitle !== '?' ? replay.headers.WhiteTitle : null
            const blackTitle = replay.headers.BlackTitle && replay.headers.BlackTitle !== '?' ? replay.headers.BlackTitle : null
            const whiteSide = { color: 'w' as const, name: game.white, elo: whiteElo, title: whiteTitle }
            const blackSide = { color: 'b' as const, name: game.black, elo: blackElo, title: blackTitle }
            const topPlayer = boardOrientation === 'white' ? blackSide : whiteSide
            const bottomPlayer = boardOrientation === 'white' ? whiteSide : blackSide
            const renderPlayerBar = (
              p: { color: 'w' | 'b'; name: string; elo: string | null; title: string | null },
              position: 'top' | 'bottom'
            ) => (
              <div className={`board-player-bar board-player-bar--${position}`}>
                <span className={`game-side-dot ${p.color === 'b' ? 'game-side-dot--black' : 'game-side-dot--white'}`} />
                {p.title ? <span className="title-badge">{p.title}</span> : null}
                <strong className="board-player-bar__name">{p.name}</strong>
                {p.elo ? <span className="board-player-bar__elo">{p.elo}</span> : null}
              </div>
            )
            return (
              <>
                {renderPlayerBar(topPlayer, 'top')}
                <div className="board-and-eval">
                  <EvaluationBar
                    scoreWhite={whiteScore}
                    label={evalBusy ? '…' : formatEvaluation(whiteScore)}
                    orientation={boardOrientation}
                  />
                  <Chessboard
                    fen={currentFen}
                    lastMove={lastMove}
                    bestMove={bestMove}
                    annotation={boardAnnotation}
                    orientation={boardOrientation}
                    onOrientationChange={setBoardOrientation}
                  />
                </div>
                {renderPlayerBar(bottomPlayer, 'bottom')}
              </>
            )
          })()}
          <div className="move-controls">
            <button className="icon-button" onClick={() => setCurrentPly(0)} aria-label="First move" title="Home">
              <ChevronFirst size={18} />
            </button>
            <button className="icon-button" onClick={() => setCurrentPly((value) => Math.max(0, value - 1))} aria-label="Previous move" title="←">
              <ChevronLeft size={18} />
            </button>
            <span className="ply-counter">
              {currentPly} / {replay.moves.length}
            </span>
            <button
              className="icon-button"
              onClick={() => setCurrentPly((value) => Math.min(replay.moves.length, value + 1))}
              aria-label="Next move"
              title="→"
            >
              <ChevronRight size={18} />
            </button>
            <button
              className="icon-button"
              onClick={() => setCurrentPly(replay.moves.length)}
              aria-label="Last move"
              title="End"
            >
              <ChevronLast size={18} />
            </button>
            <button
              className="icon-button move-controls__flip"
              onClick={() => setBoardOrientation((value) => (value === 'white' ? 'black' : 'white'))}
              aria-label={intl.formatMessage({ id: 'analysis.flipBoard' })}
              title={intl.formatMessage({ id: 'analysis.flipBoard' })}
            >
              <FlipVertical2 size={16} />
            </button>
          </div>

          <div className="analysis-mobile-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'moves'}
              className={cx('analysis-mobile-tab', mobileTab === 'moves' && 'is-active')}
              onClick={() => setMobileTab('moves')}
            >
              {intl.formatMessage({ id: 'analysis.moves' })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'engine'}
              className={cx('analysis-mobile-tab', mobileTab === 'engine' && 'is-active')}
              onClick={() => setMobileTab('engine')}
            >
              {intl.formatMessage({ id: 'analysis.evaluation' })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'report'}
              className={cx('analysis-mobile-tab', mobileTab === 'report' && 'is-active')}
              onClick={() => setMobileTab('report')}
            >
              {intl.formatMessage({ id: 'analysis.accuracy' })}
            </button>
          </div>

          <div className="engine-section">
            <div className="engine-status-row">
              <span className={`engine-dot engine-dot--${engineState}`} />
              <span>
                {engineState === 'ready'
                  ? intl.formatMessage({ id: 'analysis.engineReady' })
                  : engineState === 'error'
                    ? intl.formatMessage({ id: 'analysis.engineError' })
                    : intl.formatMessage({ id: 'analysis.engineLoading' })}
              </span>
              <span className="engine-name">Stockfish WASM</span>
            </div>

            <div className="eval-card">
              <div className="eval-card__head">
                <span>
                  <Gauge size={16} /> {intl.formatMessage({ id: 'analysis.evaluation' })}
                  {advantageSide ? (
                    <em>
                      ·{' '}
                      {intl.formatMessage({
                        id:
                          advantageSide === 'white'
                            ? 'analysis.white'
                            : advantageSide === 'black'
                              ? 'analysis.black'
                              : 'analysis.levelPosition'
                      })}
                    </em>
                  ) : null}
                </span>
                <strong
                  className={cx(
                    'eval-card__score',
                    advantageSide === 'white' && 'is-white',
                    advantageSide === 'black' && 'is-black'
                  )}
                  title={intl.formatMessage({ id: 'analysis.evalPerspective' })}
                >
                  {evalBusy ? '…' : formatEvaluation(whiteScore)}
                </strong>
              </div>
              <div className="eval-lines">
                <div className="eval-line">
                  <span>{intl.formatMessage({ id: 'analysis.bestMove' })}</span>
                  <strong>{bestMoveSan ?? '—'}</strong>
                </div>
                {engineLines.length ? (
                  <div className="engine-lines">
                    {engineLines.map((line) => {
                      const sanLine = uciVariationToSan(currentFen, line.pv)
                      return (
                        <div className="engine-line" key={line.multipv}>
                          <span className="engine-line__score">
                            {formatEvaluation(lineToWhite(line, currentFen))}
                          </span>
                          <span className="engine-line__pv">
                            {sanLine.length ? sanLine.join(' ') : '—'}
                            <small>D{line.depth}</small>
                          </span>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="principal-variation">
                    {intl.formatMessage({ id: 'analysis.analysisIntro' })}
                  </div>
                )}
              </div>
              <div className="eval-card__controls">
                <label className="depth-select">
                  <span>{intl.formatMessage({ id: 'analysis.depth' })}</span>
                  <select value={depthKey} onChange={(event) => setDepthKey(event.target.value as keyof typeof DEPTHS)}>
                    <option value="quick">{intl.formatMessage({ id: 'analysis.quick' })} · 8</option>
                    <option value="standard">{intl.formatMessage({ id: 'analysis.standard' })} · 12</option>
                    <option value="deep">{intl.formatMessage({ id: 'analysis.deep' })} · 16</option>
                  </select>
                </label>
                <button
                  className="button button--outline button--sm"
                  onClick={() => {
                    if (!engineRef.current) return
                    setEvalBusy(true)
                    engineRef.current
                      .evaluate(currentFen, depth)
                      .then((data) => setEvaluation({ fen: currentFen, data }))
                      .catch(() => undefined)
                      .finally(() => setEvalBusy(false))
                  }}
                  disabled={engineState !== 'ready' || evalBusy}
                >
                  <Zap size={14} /> {intl.formatMessage({ id: 'analysis.evaluate' })}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="analysis-panel">
          {currentMoveAnalysis ? (
            <div className={`move-verdict move-verdict--${currentMoveAnalysis.classification}`}>
              <div className="move-verdict__icon">{classificationIcon(currentMoveAnalysis.classification)}</div>
              <div>
                <span>{intl.formatMessage({ id: classificationLabel(currentMoveAnalysis.classification) })}</span>
                <strong>
                  {currentMoveAnalysis.moveNumber}
                  {currentMoveAnalysis.color === 'w' ? '.' : '…'} {currentMoveAnalysis.san}
                </strong>
                {currentMoveAnalysis.bestMoveSan && currentMoveAnalysis.classification !== 'best' ? (
                  <small>
                    {intl.formatMessage({ id: 'analysis.bestMove' })}: {currentMoveAnalysis.bestMoveSan}
                  </small>
                ) : null}
              </div>
              <div className="move-verdict__loss">
                −{(currentMoveAnalysis.centipawnLoss ?? 0) / 100}
              </div>
            </div>
          ) : null}

          <div className="move-sheet">
            <div className="move-sheet__head">
              <span>#</span>
              <span>{intl.formatMessage({ id: 'analysis.white' })}</span>
              <span>{intl.formatMessage({ id: 'analysis.black' })}</span>
            </div>
            <div className="move-sheet__body">
              {movePairs.map((pair) => (
                <div className="move-sheet__row" key={pair.moveNumber}>
                  <span className="move-sheet__num">{pair.moveNumber}.</span>
                  {pair.white ? (
                    <button
                      type="button"
                      className={cx(
                        'move-sheet__cell',
                        currentPly === pair.white.ply && 'is-current',
                        pair.white.analyzed && `is-${pair.white.analyzed.classification}`
                      )}
                      onClick={() => setCurrentPly(pair.white!.ply)}
                    >
                      <span>{pair.white.san}</span>
                      {pair.white.analyzed && pair.white.analyzed.classification !== 'good' && pair.white.analyzed.classification !== 'unknown' ? (
                        <em className={`move-glyph move-glyph--${pair.white.analyzed.classification}`}>
                          {MOVE_NOTATION[pair.white.analyzed.classification]}
                        </em>
                      ) : null}
                      {pair.white.analyzed ? (
                        <small>{formatEvaluation(pair.white.analyzed.scoreAfterWhite ?? pair.white.analyzed.scoreBeforeWhite)}</small>
                      ) : null}
                    </button>
                  ) : (
                    <span className="move-sheet__empty" />
                  )}
                  {pair.black ? (
                    <button
                      type="button"
                      className={cx(
                        'move-sheet__cell',
                        currentPly === pair.black.ply && 'is-current',
                        pair.black.analyzed && `is-${pair.black.analyzed.classification}`
                      )}
                      onClick={() => setCurrentPly(pair.black!.ply)}
                    >
                      <span>{pair.black.san}</span>
                      {pair.black.analyzed && pair.black.analyzed.classification !== 'good' && pair.black.analyzed.classification !== 'unknown' ? (
                        <em className={`move-glyph move-glyph--${pair.black.analyzed.classification}`}>
                          {MOVE_NOTATION[pair.black.analyzed.classification]}
                        </em>
                      ) : null}
                      {pair.black.analyzed ? (
                        <small>{formatEvaluation(pair.black.analyzed.scoreAfterWhite ?? pair.black.analyzed.scoreBeforeWhite)}</small>
                      ) : null}
                    </button>
                  ) : (
                    <span className="move-sheet__empty" />
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="report-section">
            <div className="analysis-action-bar">
              <div className="analysis-action-bar__info">
                <strong>
                  {intl.formatMessage({ id: analysisMeta ? 'analysis.analyzeAgain' : 'analysis.analyze' })}
                </strong>
                {analysisMeta ? (
                  <small className="analysis-cache-note">
                    <Database size={13} />
                    {intl.formatMessage({ id: 'analysis.cachedAnalysis' }, { depth: analysisMeta.depth })}
                  </small>
                ) : (
                  <small>{intl.formatMessage({ id: 'analysis.engine' })} · D{depth}</small>
                )}
              </div>
              <div className="analysis-action-bar__controls">
                {analyzing ? (
                  <>
                    <span className="progress-label">
                      {progress.current}/{progress.total}
                    </span>
                    <button className="button button--outline button--sm" onClick={stopAnalysis}>
                      <Square size={14} /> {intl.formatMessage({ id: 'analysis.stop' })}
                    </button>
                  </>
                ) : (
                  <button className="button button--primary button--sm" onClick={runAnalysis} disabled={engineState !== 'ready'}>
                    <Zap size={15} />
                    {intl.formatMessage({ id: analysisMeta ? 'analysis.analyzeAgain' : 'analysis.analyze' })}
                  </button>
                )}
              </div>
            </div>

            {analysis ? (
              <>
                <div className="accuracy-grid">
                  {[
                    {
                      label: 'analysis.accuracyWhite',
                      accuracy: analysis.whiteAccuracy,
                      acpl: analysis.whiteAcpl,
                      blunders: analysis.whiteBlunders,
                      mistakes: analysis.whiteMistakes,
                      inaccuracies: analysis.whiteInaccuracies
                    },
                    {
                      label: 'analysis.accuracyBlack',
                      accuracy: analysis.blackAccuracy,
                      acpl: analysis.blackAcpl,
                      blunders: analysis.blackBlunders,
                      mistakes: analysis.blackMistakes,
                      inaccuracies: analysis.blackInaccuracies
                    }
                  ].map((item) => (
                    <article className="accuracy-card" key={item.label}>
                      <span>{intl.formatMessage({ id: item.label })}</span>
                      <strong>{formatNumber(item.accuracy, locale)}%</strong>
                      <div className="accuracy-meta">
                        <span>{formatNumber(item.acpl, locale)} CP</span>
                        <span className="mistake-chip">{item.blunders} ✕</span>
                        <span>{item.mistakes} !?</span>
                        <span>{item.inaccuracies} ?!</span>
                      </div>
                    </article>
                  ))}
                </div>

                <div className="eval-graph">
                  <div className="eval-graph__labels">
                    <span>+6</span>
                    <span>0</span>
                    <span>−6</span>
                  </div>
                  <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
                    <line x1="0" y1="50" x2="600" y2="50" className="graph-mid" />
                    <polyline points={graphPoints.join(' ')} className="graph-line" />
                    <polygon points={`0,50 ${graphPoints.join(' ')} 600,50`} className="graph-fill" />
                  </svg>
                </div>

                {analysis.keyMoment ? (
                  <button
                    className="key-moment"
                    onClick={() => setCurrentPly(analysis.keyMoment?.ply ?? 0)}
                  >
                    <span className="key-moment__icon">
                      <ShieldAlert size={18} />
                    </span>
                    <span>
                      <small>{intl.formatMessage({ id: 'analysis.keyMoment' })}</small>
                      <strong>
                        {analysis.keyMoment.moveNumber}
                        {analysis.keyMoment.color === 'w' ? '.' : '…'} {analysis.keyMoment.san}
                      </strong>
                    </span>
                    <span className="key-moment__loss">−{(analysis.keyMoment.centipawnLoss ?? 0) / 100}</span>
                  </button>
                ) : null}
              </>
            ) : null}

            <div className="lichess-bar">
              <div className="lichess-bar__info">
                <strong>{intl.formatMessage({ id: 'analysis.masterLookup' })}</strong>
                {masterState !== 'idle' ? (
                  <small>
                    {masterState === 'found'
                      ? intl.formatMessage({ id: 'analysis.masterFound' })
                      : masterState === 'none'
                        ? intl.formatMessage({ id: 'analysis.masterNoMatch' })
                        : intl.formatMessage({ id: 'analysis.searching' })}
                  </small>
                ) : null}
              </div>
              {masterState === 'searching' ? (
                <span className="inline-loading">{intl.formatMessage({ id: 'analysis.searching' })}</span>
              ) : masterMatch ? (
                <a className="button button--primary button--sm" href={masterMatch.url} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> {intl.formatMessage({ id: 'analysis.openLichess' })}
                </a>
              ) : (
                <button className="button button--outline button--sm" onClick={lookupMasters}>
                  <Search size={14} /> {intl.formatMessage({ id: 'analysis.checkLichess' })}
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      <AnalysisProgress
        open={analyzing}
        fen={
          replay.positions[
            Math.max(0, Math.min(progress.current - 1, replay.positions.length - 1))
          ] ?? replay.startFen
        }
        move={progress.current >= 2 ? replay.moves[progress.current - 2] ?? null : null}
        current={progress.current}
        total={progress.total}
        depth={depth}
        startedAt={analysisStartedAt}
        liveMoves={liveMoves}
        onCancel={stopAnalysis}
      />

      <Modal
        open={linkOpen}
        title={intl.formatMessage({ id: 'analysis.linkPlayer' })}
        onClose={() => setLinkOpen(false)}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
      >
        <p className="modal-intro">{intl.formatMessage({ id: 'analysis.linkPlayerHelp' })}</p>
        {following.length ? (
          <div className="linked-player-list">
            {following.map((player) => {
              const linked = linkedIds.has(player.id)
              return (
                <button
                  type="button"
                  key={player.id}
                  className={`linked-player-option ${linked ? 'is-linked' : ''}`}
                  onClick={() => togglePlayerLink(player.id)}
                >
                  <span className="player-avatar player-avatar--small">{player.name.slice(0, 1)}</span>
                  <span className="linked-player-option__body">
                    <strong>{player.name}</strong>
                    <small>
                      {player.federation ?? '—'}
                      {player.title ? ` · ${player.title}` : ''}
                    </small>
                  </span>
                  <span className="linked-player-option__action">
                    {intl.formatMessage({ id: linked ? 'analysis.linked' : 'analysis.link' })}
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="empty-state empty-state--compact">
            <p>{intl.formatMessage({ id: 'following.empty' })}</p>
          </div>
        )}
      </Modal>
    </div>
  )
}
