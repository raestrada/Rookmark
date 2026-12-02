import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import {
  ArrowLeftRight,
  BookOpen,
  Brain,
  Cpu,
  Dices,
  Download,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  Save,
  SkipForward,
  Sparkles,
  Trash2,
  TriangleAlert
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { RookmarkDatabase } from '../db/database'
import { formatEvaluation } from '../engine/analysis'
import {
  TIME_CONTROL_PRESETS,
  buildPlayerSimModel,
  buildSimulatedPgn,
  runLiveMonteCarloProjection,
  selectHumanMove,
  type MonteCarloProjection,
  type PlayerSimModel,
  type SelectedHumanMove,
  type TimeControlPresetId
} from '../engine/liveGameSimulator'
import { MaiaEngine, type MaiaEvaluation, type MaiaSnapshot } from '../engine/maiaEngine'
import { detectOpening } from '../engine/openings'
import { StockfishEngine } from '../engine/stockfish'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { parsePgnGames } from '../lib/pgn'
import { START_FEN, cx } from '../lib/utils'
import type { FollowedPlayer } from '../types'
import { Chessboard, EvaluationBar, type BoardArrow } from './Chessboard'

interface SimPlyRecord {
  ply: number
  moveNumber: number
  color: 'w' | 'b'
  san: string
  uci: string
  from: string
  to: string
  fenBefore: string
  fenAfter: string
  evalWhiteCp: number
  winPercentWhite: number
  mc: MonteCarloProjection
  selected: SelectedHumanMove
  whiteClockSec: number
  blackClockSec: number
}

interface SimTerminalState {
  result: '1-0' | '0-1' | '1/2-1/2'
  reasonEs: string
  reasonEn: string
}

type SpeedPreset = '0.5x' | '1x' | '2x' | 'max'

const SPEED_DELAY_MS: Record<SpeedPreset, number> = {
  '0.5x': 1400,
  '1x': 750,
  '2x': 320,
  max: 35
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds))
  const hours = Math.floor(s / 3600)
  const mins = Math.floor((s % 3600) / 60)
  const secs = s % 60
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

interface LiveMatchSimulatorProps {
  db: RookmarkDatabase
  whitePlayer: FollowedPlayer
  blackPlayer: FollowedPlayer
  onSwapColors: () => void
  onSavedToDb?: () => void
}

export function LiveMatchSimulator({
  db,
  whitePlayer,
  blackPlayer,
  onSwapColors,
  onSavedToDb
}: LiveMatchSimulatorProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { showToast } = useToast()
  const navigate = useNavigate()

  const [timeControlId, setTimeControlId] = useState<TimeControlPresetId>('rapid')
  const [speed, setSpeed] = useState<SpeedPreset>('1x')
  const [engineDepth, setEngineDepth] = useState<7 | 9>(7)
  const [policyMode, setPolicyMode] = useState<'boltzmann' | 'maia'>('boltzmann')
  const [maiaSnap, setMaiaSnap] = useState<MaiaSnapshot>({ status: 'idle', progress: 0, error: null })
  const [orientation, setOrientation] = useState<'white' | 'black'>('white')

  const timeControl = TIME_CONTROL_PRESETS[timeControlId]

  const whiteModel: PlayerSimModel = useMemo(() => {
    const games = db.gamesForPlayer(whitePlayer.id)
    const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
    const fide = db.getPlayerFideProfile(whitePlayer.id)
    return buildPlayerSimModel(whitePlayer, games, analyses, fide, 'w', isEs)
  }, [db, whitePlayer, isEs])

  const blackModel: PlayerSimModel = useMemo(() => {
    const games = db.gamesForPlayer(blackPlayer.id)
    const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
    const fide = db.getPlayerFideProfile(blackPlayer.id)
    return buildPlayerSimModel(blackPlayer, games, analyses, fide, 'b', isEs)
  }, [db, blackPlayer, isEs])

  const initialMc = useMemo(
    () =>
      runLiveMonteCarloProjection({
        evalWhiteCp: 22,
        ply: 0,
        whiteModel,
        blackModel,
        whiteClockSec: timeControl.initialSec,
        blackClockSec: timeControl.initialSec,
        trials: 400
      }),
    [whiteModel, blackModel, timeControl.initialSec]
  )

  const [plies, setPlies] = useState<SimPlyRecord[]>([])
  const [terminal, setTerminal] = useState<SimTerminalState | null>(null)
  const [running, setRunning] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [engineError, setEngineError] = useState<string | null>(null)
  const [inspectPly, setInspectPly] = useState<number | null>(null)
  const [savedGameId, setSavedGameId] = useState<string | null>(null)
  const [savingPgn, setSavingPgn] = useState(false)

  const engineRef = useRef<StockfishEngine | null>(null)
  const maiaRef = useRef<MaiaEngine | null>(null)
  const runTokenRef = useRef(0)
  const runningRef = useRef(false)
  const speedRef = useRef<SpeedPreset>(speed)
  speedRef.current = speed
  const depthRef = useRef<7 | 9>(engineDepth)
  depthRef.current = engineDepth
  const policyModeRef = useRef<'boltzmann' | 'maia'>(policyMode)
  policyModeRef.current = policyMode
  const maiaStatusRef = useRef<MaiaSnapshot['status']>(maiaSnap.status)
  maiaStatusRef.current = maiaSnap.status
  const pliesRef = useRef<SimPlyRecord[]>(plies)
  pliesRef.current = plies
  const terminalRef = useRef<SimTerminalState | null>(terminal)
  terminalRef.current = terminal
  const movesEndRef = useRef<HTMLDivElement>(null)

  const getOrCreateEngine = () => {
    if (!engineRef.current) {
      engineRef.current = new StockfishEngine()
    }
    return engineRef.current
  }

  const getOrCreateMaia = () => {
    if (!maiaRef.current) {
      const m = new MaiaEngine()
      m.subscribe((snap) => setMaiaSnap(snap))
      maiaRef.current = m
    }
    return maiaRef.current
  }

  useEffect(() => {
    if (policyMode !== 'maia') return
    const m = getOrCreateMaia()
    m.init()
  }, [policyMode])

  const resetMatch = () => {
    runTokenRef.current += 1
    runningRef.current = false
    setRunning(false)
    setThinking(false)
    setEngineError(null)
    engineRef.current?.stop()
    setPlies([])
    pliesRef.current = []
    setTerminal(null)
    terminalRef.current = null
    setInspectPly(null)
    setSavedGameId(null)
  }

  useEffect(() => {
    resetMatch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whitePlayer.id, blackPlayer.id, timeControlId])

  useEffect(() => {
    return () => {
      runTokenRef.current += 1
      runningRef.current = false
      engineRef.current?.destroy()
      engineRef.current = null
      maiaRef.current?.destroy()
      maiaRef.current = null
    }
  }, [])

  const evaluateGameEnd = (chess: Chess, records: SimPlyRecord[]): SimTerminalState | null => {
    if (chess.isCheckmate()) {
      const whiteWon = chess.turn() === 'b'
      return {
        result: whiteWon ? '1-0' : '0-1',
        reasonEs: `Jaque mate (${whiteWon ? whitePlayer.name : blackPlayer.name})`,
        reasonEn: `Checkmate (${whiteWon ? whitePlayer.name : blackPlayer.name})`
      }
    }
    if (chess.isStalemate()) {
      return { result: '1/2-1/2', reasonEs: 'Tablas por ahogado', reasonEn: 'Draw by stalemate' }
    }
    if (chess.isThreefoldRepetition()) {
      return { result: '1/2-1/2', reasonEs: 'Tablas por triple repetición', reasonEn: 'Draw by threefold repetition' }
    }
    if (chess.isInsufficientMaterial()) {
      return { result: '1/2-1/2', reasonEs: 'Tablas por material insuficiente', reasonEn: 'Draw by insufficient material' }
    }
    if (chess.isDraw()) {
      return { result: '1/2-1/2', reasonEs: 'Tablas por regla de 50 jugadas', reasonEn: 'Draw by 50-move rule' }
    }
    if (records.length >= 34) {
      const tail = records.slice(-4)
      if (tail.every((r) => r.evalWhiteCp >= 900)) {
        return {
          result: '1-0',
          reasonEs: `Abandono de ${blackPlayer.name} (ventaja decisiva)`,
          reasonEn: `${blackPlayer.name} resigns (decisive advantage)`
        }
      }
      if (tail.every((r) => r.evalWhiteCp <= -900)) {
        return {
          result: '0-1',
          reasonEs: `Abandono de ${whitePlayer.name} (ventaja decisiva)`,
          reasonEn: `${whitePlayer.name} resigns (decisive advantage)`
        }
      }
    }
    if (records.length >= 200) {
      return { result: '1/2-1/2', reasonEs: 'Tablas por límite de 100 jugadas', reasonEn: 'Draw at 100-move simulation cap' }
    }
    return null
  }

  const advanceOneMove = async (token: number): Promise<boolean> => {
    const currentRecords = pliesRef.current
    const currentFen = currentRecords.length > 0 ? currentRecords[currentRecords.length - 1].fenAfter : START_FEN
    const chess = new Chess(currentFen)

    const preEnd = evaluateGameEnd(chess, currentRecords)
    if (preEnd) {
      setTerminal(preEnd)
      terminalRef.current = preEnd
      return false
    }

    const turnColor = chess.turn()
    const moverModel = turnColor === 'w' ? whiteModel : blackModel
    const opponentModel = turnColor === 'w' ? blackModel : whiteModel
    const prevRecord = currentRecords[currentRecords.length - 1]
    const prevWhiteClock = prevRecord ? prevRecord.whiteClockSec : timeControl.initialSec
    const prevBlackClock = prevRecord ? prevRecord.blackClockSec : timeControl.initialSec
    const remainingClock = turnColor === 'w' ? prevWhiteClock : prevBlackClock

    setThinking(true)
    setEngineError(null)
    try {
      const engine = getOrCreateEngine()
      const useMaiaNow = policyModeRef.current === 'maia' && maiaStatusRef.current === 'ready' && maiaRef.current !== null
      const multiPvCount = useMaiaNow ? 1 : 6

      const [evaluation, maiaEval] = await Promise.all([
        engine.evaluate(currentFen, depthRef.current, multiPvCount),
        useMaiaNow
          ? maiaRef.current!.evaluate(currentFen, moverModel.rating, opponentModel.rating).catch((): MaiaEvaluation | null => null)
          : Promise.resolve(null)
      ])
      if (runTokenRef.current !== token) return false

      const selected = selectHumanMove({
        chess,
        fen: currentFen,
        ply: currentRecords.length,
        model: moverModel,
        evaluation,
        remainingClockSec: remainingClock,
        initialClockSec: timeControl.initialSec,
        maia: maiaEval,
        opponentRating: opponentModel.rating
      })

      const played = chess.move({
        from: selected.from,
        to: selected.to,
        ...(selected.promotion ? { promotion: selected.promotion } : {})
      })
      if (!played) return false

      const nextFen = chess.fen()
      const nextWhiteClock =
        turnColor === 'w' ? Math.max(1, prevWhiteClock - selected.spentSeconds) + timeControl.incrementSec : prevWhiteClock
      const nextBlackClock =
        turnColor === 'b' ? Math.max(1, prevBlackClock - selected.spentSeconds) + timeControl.incrementSec : prevBlackClock

      const nextPly = currentRecords.length + 1
      const mc = runLiveMonteCarloProjection({
        evalWhiteCp: selected.evalWhiteCp,
        ply: nextPly,
        whiteModel,
        blackModel,
        whiteClockSec: nextWhiteClock,
        blackClockSec: nextBlackClock,
        trials: 400
      })

      const record: SimPlyRecord = {
        ply: nextPly,
        moveNumber: Math.floor((nextPly - 1) / 2) + 1,
        color: turnColor,
        san: played.san,
        uci: selected.uci,
        from: played.from,
        to: played.to,
        fenBefore: currentFen,
        fenAfter: nextFen,
        evalWhiteCp: selected.evalWhiteCp,
        winPercentWhite: selected.winPercentWhite,
        mc,
        selected,
        whiteClockSec: nextWhiteClock,
        blackClockSec: nextBlackClock
      }

      const nextRecords = [...currentRecords, record]
      pliesRef.current = nextRecords
      setPlies(nextRecords)
      setInspectPly(null)
      setSavedGameId(null)

      window.setTimeout(() => {
        movesEndRef.current?.scrollIntoView({ block: 'nearest' })
      }, 20)

      const postEnd = evaluateGameEnd(chess, nextRecords)
      if (postEnd) {
        setTerminal(postEnd)
        terminalRef.current = postEnd
        return false
      }
      return true
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg !== 'analysis-stopped' && runTokenRef.current === token) {
        setEngineError(msg)
      }
      return false
    } finally {
      if (runTokenRef.current === token) {
        setThinking(false)
      }
    }
  }

  const startLoop = async () => {
    if (runningRef.current || terminalRef.current) return
    const token = ++runTokenRef.current
    runningRef.current = true
    setRunning(true)

    while (runningRef.current && runTokenRef.current === token && !terminalRef.current) {
      const ok = await advanceOneMove(token)
      if (!ok || !runningRef.current || runTokenRef.current !== token) break
      await sleep(SPEED_DELAY_MS[speedRef.current])
    }

    if (runTokenRef.current === token) {
      runningRef.current = false
      setRunning(false)
    }
  }

  const pauseLoop = () => {
    runTokenRef.current += 1
    runningRef.current = false
    setRunning(false)
    setThinking(false)
    engineRef.current?.stop()
  }

  const stepSingleMove = async () => {
    if (runningRef.current || thinking || terminalRef.current) return
    const token = ++runTokenRef.current
    await advanceOneMove(token)
  }

  const saveSimulatedGame = async () => {
    if (plies.length === 0 || savingPgn) return
    setSavingPgn(true)
    try {
      const resStr = terminal?.result ?? '*'
      const pgn = buildSimulatedPgn({
        whiteName: whitePlayer.name,
        blackName: blackPlayer.name,
        whiteRating: whiteModel.rating,
        blackRating: blackModel.rating,
        movesSan: plies.map((p) => p.san),
        result: resStr,
        timeControl
      })
      const parsed = parsePgnGames(pgn).games[0]
      if (!parsed) throw new Error('Invalid simulated PGN')
      const saved = await db.saveGame(parsed, null)
      await db.linkGameToPlayer(saved.id, whitePlayer.id)
      await db.linkGameToPlayer(saved.id, blackPlayer.id)
      onSavedToDb?.()
      setSavedGameId(saved.id)
      showToast(
        isEs ? 'Partida simulada guardada en tu biblioteca SQLite.' : 'Simulated game saved to your SQLite library.',
        'success'
      )
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingPgn(false)
    }
  }

  const activeRecord: SimPlyRecord | null = useMemo(() => {
    if (plies.length === 0) return null
    if (inspectPly !== null) {
      return plies.find((p) => p.ply === inspectPly) ?? plies[plies.length - 1]
    }
    return plies[plies.length - 1]
  }, [plies, inspectPly])

  const displayFen = activeRecord ? activeRecord.fenAfter : START_FEN
  const displayEvalCp = activeRecord ? activeRecord.evalWhiteCp : 22
  const displayMc = activeRecord ? activeRecord.mc : initialMc
  const displayWhiteClock = activeRecord ? activeRecord.whiteClockSec : timeControl.initialSec
  const displayBlackClock = activeRecord ? activeRecord.blackClockSec : timeControl.initialSec
  const activeTurn = plies.length % 2 === 0 ? 'w' : 'b'

  const opening = useMemo(() => detectOpening(plies.map((p) => p.san), {}), [plies])

  const boardArrows: BoardArrow[] = useMemo(() => {
    if (!activeRecord) return []
    const colors = ['#2e9d68', '#2563eb', '#d97706']
    return activeRecord.selected.candidates.slice(0, 3).map((c, idx) => ({
      from: c.from,
      to: c.to,
      color: colors[idx],
      opacity: Math.max(0.32, Math.min(0.92, 0.35 + c.prob * 0.7)),
      width: idx === 0 ? 11 : 7,
      label: `${Math.round(c.prob * 100)}%`
    }))
  }, [activeRecord])

  const movePairs = useMemo(() => {
    const pairs: Array<{ moveNumber: number; white?: SimPlyRecord; black?: SimPlyRecord }> = []
    for (const r of plies) {
      if (r.color === 'w') {
        pairs.push({ moveNumber: r.moveNumber, white: r })
      } else {
        const last = pairs[pairs.length - 1]
        if (last && last.moveNumber === r.moveNumber && !last.black) last.black = r
        else pairs.push({ moveNumber: r.moveNumber, black: r })
      }
    }
    return pairs
  }, [plies])

  const sparklinePath = useMemo(() => {
    const pts = [{ ply: 0, w: 53 }, ...plies.map((p) => ({ ply: p.ply, w: p.winPercentWhite }))]
    if (pts.length < 2) return ''
    const maxPly = Math.max(10, pts[pts.length - 1].ply)
    return pts
      .map((pt, i) => {
        const x = ((pt.ply / maxPly) * 320).toFixed(1)
        const y = (64 - (pt.w / 100) * 56 - 4).toFixed(1)
        return `${i === 0 ? 'M' : 'L'}${x},${y}`
      })
      .join(' ')
  }, [plies])

  const renderPlayerStrip = (model: PlayerSimModel, clockSec: number, isTurn: boolean) => (
    <div className={cx('live-sim-player', isTurn && !terminal && 'is-turn')}>
      <div className="live-sim-player__info">
        <span className={cx('color-dot', model.side === 'w' ? 'color-dot--w' : 'color-dot--b')} />
        <div>
          <strong>{model.name}</strong>
          <small>
            Elo {model.rating} · ACPL {model.phaseAcpl.middlegame}
            {model.archetypeLabel ? ` · ${model.archetypeLabel}` : ''}
            {model.bookPositions > 0 ? ` · ${model.bookPositions} pos. libro` : ''}
          </small>
        </div>
      </div>
      <div className={cx('live-sim-clock', clockSec < 60 && 'is-low')}>
        {formatClock(clockSec)}
      </div>
    </div>
  )

  const topPlayer = orientation === 'white' ? blackModel : whiteModel
  const topClock = orientation === 'white' ? displayBlackClock : displayWhiteClock
  const topIsTurn = orientation === 'white' ? activeTurn === 'b' : activeTurn === 'w'

  const bottomPlayer = orientation === 'white' ? whiteModel : blackModel
  const bottomClock = orientation === 'white' ? displayWhiteClock : displayBlackClock
  const bottomIsTurn = orientation === 'white' ? activeTurn === 'w' : activeTurn === 'b'

  return (
    <section className="live-sim">
      <div className="live-sim-toolbar">
        <div className="live-sim-toolbar__group">
          {running ? (
            <button type="button" className="button button--outline button--sm" onClick={pauseLoop}>
              <Pause size={14} /> {isEs ? 'Pausar' : 'Pause'}
            </button>
          ) : (
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={() => void startLoop()}
              disabled={Boolean(terminal)}
            >
              <Play size={14} /> {plies.length > 0 ? (isEs ? 'Reanudar' : 'Resume') : isEs ? 'Simular partida' : 'Simulate live'}
            </button>
          )}

          <button
            type="button"
            className="button button--outline button--sm"
            onClick={() => void stepSingleMove()}
            disabled={running || thinking || Boolean(terminal)}
            title={isEs ? 'Avanzar 1 jugada' : 'Step 1 move'}
          >
            <SkipForward size={14} /> {isEs ? '1 jugada' : 'Step'}
          </button>

          <button
            type="button"
            className="button button--outline button--sm"
            onClick={resetMatch}
            disabled={plies.length === 0 && !running}
            title={isEs ? 'Reiniciar tablero' : 'Reset board'}
          >
            <RotateCcw size={14} /> {isEs ? 'Reiniciar' : 'Reset'}
          </button>

          <button
            type="button"
            className="button button--outline button--sm"
            onClick={() => {
              pauseLoop()
              onSwapColors()
            }}
            title={isEs ? 'Intercambiar Blancas y Negras' : 'Swap White & Black'}
          >
            <ArrowLeftRight size={14} /> {isEs ? 'Cambiar color' : 'Swap'}
          </button>
        </div>

        <div className="live-sim-toolbar__group">
          <label className="follow-select-field">
            <span>{isEs ? 'Ritmo' : 'Clock'}</span>
            <select
              value={timeControlId}
              disabled={running || plies.length > 0}
              onChange={(e) => setTimeControlId(e.target.value as TimeControlPresetId)}
            >
              {Object.values(TIME_CONTROL_PRESETS).map((tc) => (
                <option key={tc.id} value={tc.id}>
                  {isEs ? tc.labelEs : tc.labelEn}
                </option>
              ))}
            </select>
          </label>

          <label className="follow-select-field">
            <span>{isEs ? 'Velocidad' : 'Speed'}</span>
            <select value={speed} onChange={(e) => setSpeed(e.target.value as SpeedPreset)}>
              <option value="0.5x">0.5×</option>
              <option value="1x">1×</option>
              <option value="2x">2×</option>
              <option value="max">Max</option>
            </select>
          </label>

          <label className="follow-select-field">
            <span>Stockfish</span>
            <select value={engineDepth} onChange={(e) => setEngineDepth(Number(e.target.value) as 7 | 9)}>
              <option value={7}>{isEs ? 'Prof. 7 (Rápido)' : 'Depth 7 (Fast)'}</option>
              <option value={9}>{isEs ? 'Prof. 9 (Preciso)' : 'Depth 9 (Accurate)'}</option>
            </select>
          </label>

          <label className="follow-select-field">
            <Brain size={13} />
            <span>{isEs ? 'Motor' : 'Policy'}</span>
            <select
              value={policyMode}
              onChange={(e) => setPolicyMode(e.target.value as 'boltzmann' | 'maia')}
            >
              <option value="boltzmann">{isEs ? 'Híbrido 0 MB (MultiPV)' : 'Hybrid 0 MB (MultiPV)'}</option>
              <option value="maia">{isEs ? 'Maia Neural (ONNX · 45 MB)' : 'Maia Neural (ONNX · 45 MB)'}</option>
            </select>
          </label>

          {plies.length > 0 ? (
            savedGameId ? (
              <button
                type="button"
                className="button button--outline button--sm"
                onClick={() => navigate(`/analysis?game=${savedGameId}`)}
              >
                <ExternalLink size={14} /> {isEs ? 'Abrir en Análisis' : 'Open in Analysis'}
              </button>
            ) : (
              <button
                type="button"
                className="button button--outline button--sm"
                disabled={savingPgn}
                onClick={() => void saveSimulatedGame()}
              >
                <Save size={14} /> {isEs ? 'Guardar PGN' : 'Save PGN'}
              </button>
            )
          ) : null}
        </div>
      </div>

      {policyMode === 'maia' ? (
        <div className="async-progress-panel" role="status" aria-live="polite">
          <div className="async-progress-panel__head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Brain size={15} />
              <strong>
                {maiaSnap.status === 'ready'
                  ? isEs
                    ? 'Maia Neural ONNX lista en caché local (IndexedDB)'
                    : 'Maia Neural ONNX ready in local IndexedDB cache'
                  : maiaSnap.status === 'downloading'
                    ? isEs
                      ? `Descargando red neuronal Maia (${maiaSnap.progress}% de ~45 MB)…`
                      : `Downloading Maia neural network (${maiaSnap.progress}% of ~45 MB)…`
                    : maiaSnap.status === 'loading'
                      ? isEs
                        ? 'Cargando sesión Maia ONNX en Web Worker…'
                        : 'Initializing Maia ONNX session in Web Worker…'
                      : maiaSnap.status === 'error'
                        ? isEs
                          ? `Error en Maia: ${maiaSnap.error ?? 'fallo de carga'}`
                          : `Maia error: ${maiaSnap.error ?? 'load failed'}`
                        : isEs
                          ? 'Maia Neural no descargada (~45.6 MB, descarga única cacheada en navegador)'
                          : 'Maia Neural not downloaded (~45.6 MB one-time download, cached locally)'}
              </strong>
            </div>

            <div className="row-actions">
              {maiaSnap.status === 'no-cache' || maiaSnap.status === 'error' ? (
                <button
                  type="button"
                  className="button button--primary button--xs"
                  onClick={() => getOrCreateMaia().download()}
                >
                  <Download size={13} /> {isEs ? 'Descargar y activar Maia' : 'Download & enable Maia'}
                </button>
              ) : null}
              {maiaSnap.status === 'ready' ? (
                <button
                  type="button"
                  className="button button--outline button--xs"
                  disabled={running}
                  onClick={() => getOrCreateMaia().clearCache()}
                  title={isEs ? 'Eliminar modelo Maia de IndexedDB' : 'Clear Maia model from IndexedDB'}
                >
                  <Trash2 size={13} /> {isEs ? 'Borrar caché' : 'Clear cache'}
                </button>
              ) : null}
            </div>
          </div>
          {maiaSnap.status === 'downloading' ? (
            <div className="async-progress-bar">
              <div className="async-progress-bar__fill" style={{ width: `${maiaSnap.progress}%` }} />
            </div>
          ) : null}
        </div>
      ) : null}

      {engineError ? (
        <div className="error-boundary-card" role="alert">
          <p>
            <TriangleAlert size={15} /> {isEs ? 'Error en Stockfish WASM: ' : 'Stockfish WASM error: '}
            {engineError}
          </p>
        </div>
      ) : null}

      <div className="live-sim-grid">
        <div className="live-sim-board-col">
          {renderPlayerStrip(topPlayer, topClock, topIsTurn)}

          <div className="board-and-eval">
            <EvaluationBar
              scoreWhite={displayEvalCp}
              label={formatEvaluation(displayEvalCp)}
              orientation={orientation}
            />
            <Chessboard
              fen={displayFen}
              lastMove={activeRecord ? { from: activeRecord.from, to: activeRecord.to } : null}
              arrows={boardArrows}
              orientation={orientation}
              onOrientationChange={setOrientation}
              showFlipButton
              enableDrawing
            />
          </div>

          {renderPlayerStrip(bottomPlayer, bottomClock, bottomIsTurn)}

          <div className="live-sim-opening-strip">
            <BookOpen size={13} />
            <span>
              {opening ? (
                <>
                  <strong>{opening.eco}</strong> · {opening.name}
                </>
              ) : isEs ? (
                'Posición inicial — Repertorio real + Stockfish MultiPV-6 + Política Maia/Boltzmann'
              ) : (
                'Starting position — Empirical repertoire + Stockfish MultiPV-6 + Maia/Boltzmann policy'
              )}
            </span>
          </div>
        </div>

        <div className="live-sim-side-col">
          <div className="coach-card live-sim-card">
            <div className="live-sim-card__head">
              <strong>
                <Dices size={14} /> {isEs ? 'Proyección Monte Carlo en vivo' : 'Live Monte Carlo Projection'}
              </strong>
              <small className="muted">
                {displayMc.trials} {isEs ? 'simulaciones' : 'rollouts'}
              </small>
            </div>

            <div className="live-sim-mc-labels">
              <span>♔ {whiteModel.name.split(',')[0]}: <strong>{displayMc.whiteWinPct}%</strong></span>
              <span>½: <strong>{displayMc.drawPct}%</strong></span>
              <span>♚ {blackModel.name.split(',')[0]}: <strong>{displayMc.blackWinPct}%</strong></span>
            </div>

            <div className="live-sim-mc-bar" role="img" aria-label="Monte Carlo WDL bar">
              <div className="live-sim-mc-bar__w" style={{ width: `${displayMc.whiteWinPct}%` }} />
              <div className="live-sim-mc-bar__d" style={{ width: `${displayMc.drawPct}%` }} />
              <div className="live-sim-mc-bar__b" style={{ width: `${displayMc.blackWinPct}%` }} />
            </div>

            {sparklinePath ? (
              <svg className="live-sim-sparkline" viewBox="0 0 320 64" role="img" aria-label="Win probability curve">
                <line x1="0" y1="32" x2="320" y2="32" stroke="#64748b" strokeDasharray="3 3" opacity="0.45" />
                <path d={sparklinePath} fill="none" stroke="#2e9d68" strokeWidth="2.2" />
              </svg>
            ) : null}
          </div>

          {terminal ? (
            <div className="live-sim-terminal">
              <strong>{terminal.result}</strong>
              <span>{isEs ? terminal.reasonEs : terminal.reasonEn}</span>
            </div>
          ) : null}

          <div className="coach-card live-sim-card">
            <div className="live-sim-card__head">
              <strong>
                <Sparkles size={14} /> {isEs ? 'Modelo cognitivo de la jugada' : 'Move Decision Model'}
              </strong>
              {thinking ? (
                <span className="soft-badge">
                  <Cpu size={12} /> {policyMode === 'maia' && maiaSnap.status === 'ready' ? 'Maia + SF…' : 'Stockfish…'}
                </span>
              ) : activeRecord ? (
                <span
                  className={cx(
                    'soft-badge',
                    activeRecord.selected.source === 'blunder' && 'move-glyph--blunder'
                  )}
                >
                  {activeRecord.selected.source === 'book'
                    ? isEs
                      ? 'Repertorio real'
                      : 'Real repertoire'
                    : activeRecord.selected.source === 'maia'
                      ? 'Maia Neural'
                      : activeRecord.selected.source === 'blunder'
                        ? isEs
                          ? 'Error humano'
                          : 'Human slip'
                        : 'Boltzmann'}
                </span>
              ) : null}
            </div>

            {activeRecord ? (
              <div className="live-sim-thought">
                <p className="live-sim-thought__reason">
                  <strong>
                    {activeRecord.moveNumber}
                    {activeRecord.color === 'w' ? '. ' : '... '}
                    {activeRecord.san}
                  </strong>{' '}
                  — {isEs ? activeRecord.selected.reasonEs : activeRecord.selected.reasonEn}
                </p>
                <div className="live-sim-thought__meta">
                  <span>
                    {isEs ? 'Fase' : 'Phase'}: <strong>{activeRecord.selected.phase}</strong>
                  </span>
                  <span>
                    {isEs ? 'Complejidad' : 'Complexity'}:{' '}
                    <strong>{Math.round(activeRecord.selected.complexity.score * 100)}%</strong>
                  </span>
                  <span>
                    {isEs ? 'Tiempo' : 'Think'}: <strong>{activeRecord.selected.spentSeconds}s</strong>
                  </span>
                </div>
                <div className="live-sim-candidates">
                  {activeRecord.selected.candidates.slice(0, 5).map((cand) => {
                    const isPlayed = cand.uci === activeRecord.uci
                    const pct = Math.round(cand.prob * 100)
                    return (
                      <div className={cx('live-sim-cand-row', isPlayed && 'is-played')} key={cand.uci}>
                        <span className="live-sim-cand-row__san">{cand.san}</span>
                        <div className="live-sim-cand-row__track">
                          <div className="live-sim-cand-row__fill" style={{ width: `${Math.max(4, pct)}%` }} />
                        </div>
                        <span className="live-sim-cand-row__pct">{pct}%</span>
                        <span className="live-sim-cand-row__eval">{cand.evalLabel}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : (
              <p className="muted" style={{ fontSize: '12.5px', margin: 0 }}>
                {isEs
                  ? 'Pulsa "Simular partida" o "1 jugada" para ver cómo cada jugador combina su repertorio real, Stockfish MultiPV-6 y su política Maia/Boltzmann.'
                  : 'Click "Simulate live" or "Step" to watch both players combine their real repertoire, Stockfish MultiPV-6, and Boltzmann/Maia move policy.'}
              </p>
            )}
          </div>

          <div className="coach-card live-sim-card">
            <div className="live-sim-card__head">
              <strong>
                {isEs ? 'Jugadas' : 'Moves'} ({plies.length})
              </strong>
              {inspectPly !== null && inspectPly < plies.length ? (
                <button
                  type="button"
                  className="button button--outline button--xs"
                  onClick={() => setInspectPly(null)}
                >
                  {isEs ? 'Ir al directo' : 'Back to live'}
                </button>
              ) : null}
            </div>

            {movePairs.length === 0 ? (
              <p className="muted" style={{ fontSize: '12px', margin: 0 }}>
                {isEs ? 'Sin jugadas todavía.' : 'No moves played yet.'}
              </p>
            ) : (
              <div className="live-sim-moves">
                {movePairs.map((pair) => (
                  <div className="live-sim-move-pair" key={pair.moveNumber}>
                    <span className="live-sim-move-num">{pair.moveNumber}.</span>
                    {pair.white ? (
                      <button
                        type="button"
                        className={cx(
                          'live-sim-move-btn',
                          activeRecord?.ply === pair.white.ply && 'is-active',
                          pair.white.selected.source === 'blunder' && 'is-blunder',
                          pair.white.selected.source === 'book' && 'is-book'
                        )}
                        onClick={() => setInspectPly(pair.white!.ply)}
                      >
                        {pair.white.san}
                      </button>
                    ) : (
                      <span />
                    )}
                    {pair.black ? (
                      <button
                        type="button"
                        className={cx(
                          'live-sim-move-btn',
                          activeRecord?.ply === pair.black.ply && 'is-active',
                          pair.black.selected.source === 'blunder' && 'is-blunder',
                          pair.black.selected.source === 'book' && 'is-book'
                        )}
                        onClick={() => setInspectPly(pair.black!.ply)}
                      >
                        {pair.black.san}
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                ))}
                <div ref={movesEndRef} />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
