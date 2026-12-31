import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import {
  ArrowLeftRight,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Dices,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flag,
  Pause,
  Play,
  RotateCcw,
  Save,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TriangleAlert,
  Trophy,
  Undo2,
  User,
  Zap
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { RookmarkDatabase } from '../db/database'
import { formatEvaluation, evaluationWhite, lineToWhite, uciToSan } from '../engine/analysis'
import {
  TIME_CONTROL_PRESETS,
  acplFromElo,
  buildPlayerSimModelPairAsync,
  buildSimulatedPgn,
  computeEffectiveMaiaQueryElo,
  computeSeriesScore,
  cpToWinPercent,
  detectCurrentPhase,
  runLiveMonteCarloProjection,
  selectHumanMove,
  type MaiaCloneProfile,
  type MonteCarloProjection,
  type PlayerSimModel,
  type SelectedHumanMove,
  type SeriesGameSummary,
  type TimeControlPresetId
} from '../engine/liveGameSimulator'
import { otbToMaiaBlitzElo } from '../engine/humanCompass'
import { MaiaEngine, type MaiaEvaluation, type MaiaSnapshot } from '../engine/maiaEngine'
import { detectOpening } from '../engine/openings'
import { StockfishEngine } from '../engine/stockfish'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { paintFrame } from '../lib/asyncYield'
import { parsePgnGames } from '../lib/pgn'
import { materialFromFen } from '../lib/material'
import { START_FEN, cx } from '../lib/utils'
import type { FollowedPlayer, EngineEvaluation, Game } from '../types'
import { Chessboard, EvaluationBar, type BoardArrow } from './Chessboard'
import { MaterialAdvantage } from './MaterialAdvantage'
import { FocusModeButton } from './FocusModeButton'
import { LoadingState } from './LoadingState'
import { useFocusMode } from '../hooks/useFocusMode'

export type LiveSimMode = 'watch' | 'play' | 'series'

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
  '0.5x': 1600,
  '1x': 1000,
  '2x': 500,
  max: 180
}

// Series games don't expose the speed selector; keep a visible dwell time so
// the last-move highlight can be noticed between computer moves.
const SERIES_MOVE_DELAY_MS = 520
const CLONE_REPLY_PAUSE_MS = 420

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

function createHumanDummyModel(rating: number, side: 'w' | 'b', name: string): PlayerSimModel {
  const maiaElo = otbToMaiaBlitzElo(rating, 'standard')
  return {
    id: '__human__',
    name,
    side,
    rating,
    ceilingRating: rating + 80,
    maiaElo,
    maiaCeilingElo: otbToMaiaBlitzElo(rating + 80, 'standard'),
    phaseAcpl: { opening: 45, middlegame: 60, endgame: 65 },
    blunderRate: 0.03,
    blunderAnatomy: {
      total: 0,
      byPhase: { opening: 0, middlegame: 0, endgame: 0 },
      byContext: { winning: 0, equal: 0, losing: 0 }
    },
    conversionRate: null,
    needsConversionBrake: false,
    humanRates: { mature: 0, creative: 0, venom: 0 },
    style: { aggressiveness: 50, tactical: 50, positional: 50, prophylaxis: 50, endgame: 50 },
    archetypeId: 'universal',
    archetypeLabel: null,
    archetypeConfidence: 'low',
    schoolId: 'universal',
    schoolLabel: null,
    analyzedGames: 0,
    bookPositions: 0,
    bookIndex: new Map()
  }
}

function applyCloneRatingOverride(model: PlayerSimModel, overrideElo: number): PlayerSimModel {
  const rating = Math.max(700, Math.min(2650, Math.round(overrideElo)))
  const ceilingGap = Math.max(0, Math.min(180, model.ceilingRating - model.rating))
  const ceilingRating = Math.max(rating, Math.min(2750, Math.round(rating + ceilingGap)))
  const baseTarget = acplFromElo(rating)
  const rawBase = Math.max(12, model.phaseAcpl.middlegame)
  const scale = (phaseVal: number) =>
    Math.max(12, Math.min(240, Math.round(baseTarget * Math.max(0.65, Math.min(1.45, phaseVal / rawBase)))))
  return {
    ...model,
    rating,
    ceilingRating,
    maiaElo: otbToMaiaBlitzElo(rating, 'standard'),
    maiaCeilingElo: otbToMaiaBlitzElo(ceilingRating, 'standard'),
    phaseAcpl: {
      opening: scale(model.phaseAcpl.opening),
      middlegame: Math.max(14, Math.min(240, baseTarget)),
      endgame: scale(model.phaseAcpl.endgame)
    }
  }
}

function buildSeededPlies(
  sans: string[],
  initialClockSec: number,
  whiteModel: PlayerSimModel,
  blackModel: PlayerSimModel,
  isEs: boolean
): SimPlyRecord[] {
  if (!sans.length) return []
  const chess = new Chess()
  const out: SimPlyRecord[] = []
  for (let i = 0; i < sans.length; i += 1) {
    const fenBefore = chess.fen()
    let played
    try {
      played = chess.move(sans[i])
    } catch {
      break
    }
    if (!played) break
    const ply = i + 1
    const color = played.color
    const uci = `${played.from}${played.to}${played.promotion ?? ''}`
    const fenAfter = chess.fen()
    const phase = detectCurrentPhase(chess, ply)
    out.push({
      ply,
      moveNumber: Math.floor(i / 2) + 1,
      color,
      san: played.san,
      uci,
      from: played.from,
      to: played.to,
      fenBefore,
      fenAfter,
      evalWhiteCp: 20,
      winPercentWhite: cpToWinPercent(20),
      mc: runLiveMonteCarloProjection({
        evalWhiteCp: 20,
        ply,
        whiteModel,
        blackModel,
        whiteClockSec: initialClockSec,
        blackClockSec: initialClockSec,
        trials: 120
      }),
      selected: {
        uci,
        san: played.san,
        from: played.from,
        to: played.to,
        ...(played.promotion ? { promotion: played.promotion } : {}),
        source: 'book',
        evalWhiteCp: 20,
        winPercentWhite: cpToWinPercent(20),
        complexity: { score: 0.35, legalMoves: 24, captures: 0, checks: 0, sharpness: 0 },
        phase,
        spentSeconds: 0,
        candidates: [
          {
            uci,
            san: played.san,
            from: played.from,
            to: played.to,
            evalLabel: formatEvaluation(20),
            winDrop: 0,
            prob: 1
          }
        ],
        reasonEs: 'Posición inicial de entrenamiento (tabiya / momento clave).',
        reasonEn: 'Seeded training starting position (tabiya / key moment).'
      },
      whiteClockSec: initialClockSec,
      blackClockSec: initialClockSec
    })
  }
  if (out.length === 0 && isEs) return []
  return out
}

interface LiveMatchSimulatorProps {
  db: RookmarkDatabase
  whitePlayer: FollowedPlayer
  blackPlayer: FollowedPlayer
  initialSimMode?: LiveSimMode
  initialCloneId?: string
  initialHumanColor?: 'w' | 'b'
  initialTimeControl?: TimeControlPresetId
  initialMovesSan?: string[]
  cloneRatingOverride?: number | null
  extraCloneGames?: Game[]
  onGameCompleted?: (summary: { result: '1-0' | '0-1' | '1/2-1/2'; plies: number; humanSide: 'w' | 'b' }) => void
  compactTraining?: boolean
  onSwapColors: () => void
  onSavedToDb?: () => void
}

export function LiveMatchSimulator({
  db,
  whitePlayer,
  blackPlayer,
  initialSimMode = 'watch',
  initialCloneId,
  initialHumanColor,
  initialTimeControl = 'rapid',
  initialMovesSan,
  cloneRatingOverride = null,
  extraCloneGames,
  onGameCompleted,
  compactTraining = false,
  onSwapColors,
  onSavedToDb
}: LiveMatchSimulatorProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { showToast } = useToast()
  const navigate = useNavigate()
  const { focusMode, toggleFocusMode } = useFocusMode()

  const [simMode, setSimMode] = useState<LiveSimMode>(initialSimMode)
  const [timeControlId, setTimeControlId] = useState<TimeControlPresetId>(initialTimeControl)
  const [speed, setSpeed] = useState<SpeedPreset>('1x')
  const [engineDepth, setEngineDepth] = useState<7 | 9>(7)
  const [policyMode, setPolicyMode] = useState<'boltzmann' | 'maia'>('boltzmann')
  const [maiaProfile, setMaiaProfile] = useState<MaiaCloneProfile>('sparring')
  const [maiaSnap, setMaiaSnap] = useState<MaiaSnapshot>({ status: 'idle', progress: 0, error: null })
  const [orientation, setOrientation] = useState<'white' | 'black'>(initialHumanColor === 'b' ? 'black' : 'white')

  // Play-vs-Clone state
  const [humanColor, setHumanColor] = useState<'w' | 'b'>(initialHumanColor ?? 'w')
  const [cloneTargetId, setCloneTargetId] = useState<string>(() =>
    initialCloneId && (initialCloneId === whitePlayer.id || initialCloneId === blackPlayer.id)
      ? initialCloneId
      : blackPlayer.id
  )
  const [hideAssist, setHideAssist] = useState(true)
  const [liveEval, setLiveEval] = useState<{ fen: string; data: EngineEvaluation } | null>(null)
  const [liveEvalBusy, setLiveEvalBusy] = useState(false)

  // N-Game Series state
  const [seriesTargetGames, setSeriesTargetGames] = useState<4 | 6 | 10>(6)
  const [seriesGames, setSeriesGames] = useState<SeriesGameSummary[]>([])
  const [seriesActiveGameNum, setSeriesActiveGameNum] = useState(1)

  useEffect(() => {
    setSimMode(initialSimMode)
  }, [initialSimMode])

  useEffect(() => {
    if (initialTimeControl) {
      setTimeControlId(initialTimeControl)
    }
  }, [initialTimeControl])

  useEffect(() => {
    if (initialHumanColor) {
      setHumanColor(initialHumanColor)
      setOrientation(initialHumanColor === 'b' ? 'black' : 'white')
    }
  }, [initialHumanColor])

  const initialMovesKey = initialMovesSan ? initialMovesSan.join(' ') : ''
  const extraCloneGamesKey = extraCloneGames ? extraCloneGames.map((g) => g.id).join(',') : ''

  useEffect(() => {
    if (initialCloneId && (initialCloneId === whitePlayer.id || initialCloneId === blackPlayer.id)) {
      setCloneTargetId(initialCloneId)
    } else if (cloneTargetId !== whitePlayer.id && cloneTargetId !== blackPlayer.id) {
      setCloneTargetId(blackPlayer.id)
    }
  }, [initialCloneId, whitePlayer.id, blackPlayer.id, cloneTargetId])

  const timeControl = TIME_CONTROL_PRESETS[timeControlId]

  const [modelPairA, setModelPairA] = useState<{ w: PlayerSimModel; b: PlayerSimModel } | null>(null)
  const [modelPairB, setModelPairB] = useState<{ w: PlayerSimModel; b: PlayerSimModel } | null>(null)
  const [modelPrepProgress, setModelPrepProgress] = useState<{ done: number; total: number; label: string } | null>(
    null
  )

  // Asynchronously prepare White & Black cognitive models for Player A & B without freezing UI
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setModelPairA(null)
    setModelPairB(null)
    setModelPrepProgress({ done: 0, total: 1, label: whitePlayer.name })
    void (async () => {
      try {
        await paintFrame()
        if (!active || controller.signal.aborted) return
        const mergeExtra = (base: Game[], playerId: string): Game[] => {
          if (!extraCloneGames?.length) return base
          if (initialCloneId && playerId !== initialCloneId) return base
          const seen = new Set(base.map((g) => g.id))
          return [...base, ...extraCloneGames.filter((g) => !seen.has(g.id))]
        }
        const gamesA = mergeExtra(db.gamesForPlayer(whitePlayer.id), whitePlayer.id)
        const analysesA = db.getGameAnalysesMap(gamesA.map((g) => g.id))
        const fideA = db.getPlayerFideProfile(whitePlayer.id)
        const gamesB = mergeExtra(db.gamesForPlayer(blackPlayer.id), blackPlayer.id)
        const analysesB = db.getGameAnalysesMap(gamesB.map((g) => g.id))
        const fideB = db.getPlayerFideProfile(blackPlayer.id)
        const totalWork = Math.max(1, gamesA.length * 2 + gamesB.length * 2)

        const pairA = await buildPlayerSimModelPairAsync(whitePlayer, gamesA, analysesA, fideA, isEs, {
          signal: controller.signal,
          onProgress: (done) => {
            if (active) setModelPrepProgress({ done, total: totalWork, label: whitePlayer.name })
          }
        })
        if (!active || controller.signal.aborted) return

        const pairB = await buildPlayerSimModelPairAsync(blackPlayer, gamesB, analysesB, fideB, isEs, {
          signal: controller.signal,
          onProgress: (done) => {
            if (active)
              setModelPrepProgress({ done: gamesA.length * 2 + done, total: totalWork, label: blackPlayer.name })
          }
        })
        if (!active || controller.signal.aborted) return

        setModelPairA(pairA)
        setModelPairB(pairB)
        setModelPrepProgress(null)
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return
        console.error(err)
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [db, whitePlayer, blackPlayer, isEs, extraCloneGamesKey, initialCloneId])

  const fallbackPairA = useMemo(
    () => ({
      w: createHumanDummyModel(1500, 'w', whitePlayer.name),
      b: createHumanDummyModel(1500, 'b', whitePlayer.name)
    }),
    [whitePlayer.name]
  )
  const fallbackPairB = useMemo(
    () => ({
      w: createHumanDummyModel(1500, 'w', blackPlayer.name),
      b: createHumanDummyModel(1500, 'b', blackPlayer.name)
    }),
    [blackPlayer.name]
  )
  const resolvedPairA = modelPairA ?? fallbackPairA
  const resolvedPairB = modelPairB ?? fallbackPairB

  const cloneIsPlayerA = cloneTargetId === whitePlayer.id
  const clonePlayer = cloneIsPlayerA ? whitePlayer : blackPlayer
  const cloneModelPair = cloneIsPlayerA ? resolvedPairA : resolvedPairB

  // Active White & Black models depend on simMode (watch, play, or alternating series game #)
  const { activeWhitePlayer, activeBlackPlayer, whiteModel, blackModel } = useMemo(() => {
    if (simMode === 'play') {
      const cloneSide: 'w' | 'b' = humanColor === 'w' ? 'b' : 'w'
      const rawCloneModel = cloneModelPair[cloneSide]
      const cModel =
        cloneRatingOverride && Number.isFinite(cloneRatingOverride)
          ? applyCloneRatingOverride(rawCloneModel, cloneRatingOverride)
          : rawCloneModel
      const hName = isEs ? 'Tú (Humano)' : 'You (Human)'
      const hModel = createHumanDummyModel(cModel.rating, humanColor, hName)
      const humanAsFollowed: FollowedPlayer = {
        ...clonePlayer,
        id: '__human__',
        name: hName
      }
      return humanColor === 'w'
        ? { activeWhitePlayer: humanAsFollowed, activeBlackPlayer: clonePlayer, whiteModel: hModel, blackModel: cModel }
        : { activeWhitePlayer: clonePlayer, activeBlackPlayer: humanAsFollowed, whiteModel: cModel, blackModel: hModel }
    }
    if (simMode === 'series') {
      const aIsWhite = seriesActiveGameNum % 2 === 1
      return aIsWhite
        ? {
            activeWhitePlayer: whitePlayer,
            activeBlackPlayer: blackPlayer,
            whiteModel: resolvedPairA.w,
            blackModel: resolvedPairB.b
          }
        : {
            activeWhitePlayer: blackPlayer,
            activeBlackPlayer: whitePlayer,
            whiteModel: resolvedPairB.w,
            blackModel: resolvedPairA.b
          }
    }
    return {
      activeWhitePlayer: whitePlayer,
      activeBlackPlayer: blackPlayer,
      whiteModel: resolvedPairA.w,
      blackModel: resolvedPairB.b
    }
  }, [
    simMode,
    humanColor,
    cloneModelPair,
    clonePlayer,
    isEs,
    seriesActiveGameNum,
    whitePlayer,
    blackPlayer,
    resolvedPairA,
    resolvedPairB,
    cloneRatingOverride
  ])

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
  const humanTurnStartedAtRef = useRef<number>(Date.now())
  const speedRef = useRef<SpeedPreset>(speed)
  speedRef.current = speed
  const depthRef = useRef<7 | 9>(engineDepth)
  depthRef.current = engineDepth
  const policyModeRef = useRef<'boltzmann' | 'maia'>(policyMode)
  policyModeRef.current = policyMode
  const maiaProfileRef = useRef<MaiaCloneProfile>(maiaProfile)
  maiaProfileRef.current = maiaProfile
  const userChosePolicyRef = useRef(false)
  const maiaStatusRef = useRef<MaiaSnapshot['status']>(maiaSnap.status)
  maiaStatusRef.current = maiaSnap.status
  const pliesRef = useRef<SimPlyRecord[]>(plies)
  pliesRef.current = plies
  const terminalRef = useRef<SimTerminalState | null>(terminal)
  terminalRef.current = terminal
  const movesListRef = useRef<HTMLDivElement>(null)

  const getOrCreateEngine = () => {
    if (!engineRef.current) {
      engineRef.current = new StockfishEngine()
    }
    return engineRef.current
  }

  const getOrCreateMaia = () => {
    if (!maiaRef.current) {
      const m = new MaiaEngine()
      m.subscribe((snap) => {
        setMaiaSnap(snap)
        if (snap.status === 'ready' && !userChosePolicyRef.current) {
          setPolicyMode('maia')
        }
      })
      maiaRef.current = m
    }
    return maiaRef.current
  }

  // Probe local IndexedDB cache on mount (never auto-downloads).
  // If Maia-3 is already cached, auto-select the Cognitive Clone (SF x Maia-3) mode.
  useEffect(() => {
    const m = getOrCreateMaia()
    const snap = m.getSnapshot()
    if (snap.status === 'idle') {
      m.init()
    } else if (snap.status === 'ready' && !userChosePolicyRef.current) {
      setPolicyMode('maia')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const selectPolicyMode = (mode: 'maia' | 'boltzmann') => {
    userChosePolicyRef.current = true
    setPolicyMode(mode)
    if (mode === 'maia') {
      const m = getOrCreateMaia()
      const snap = m.getSnapshot()
      if (snap.status === 'idle' || snap.status === 'error') {
        m.init()
      }
    }
  }

  const downloadAndEnableMaia = () => {
    userChosePolicyRef.current = true
    setPolicyMode('maia')
    getOrCreateMaia().download()
  }

  const resetBoardOnly = () => {
    runTokenRef.current += 1
    runningRef.current = false
    setRunning(false)
    setThinking(false)
    setEngineError(null)
    engineRef.current?.stop()
    const seeded =
      initialMovesSan && initialMovesSan.length > 0
        ? buildSeededPlies(initialMovesSan, timeControl.initialSec, whiteModel, blackModel, isEs)
        : []
    setPlies(seeded)
    pliesRef.current = seeded
    setTerminal(null)
    terminalRef.current = null
    setInspectPly(null)
    setSavedGameId(null)
    reportedTerminalRef.current = false
    humanTurnStartedAtRef.current = Date.now()
  }

  const reportedTerminalRef = useRef(false)
  useEffect(() => {
    if (!terminal) {
      reportedTerminalRef.current = false
      return
    }
    if (simMode === 'play' && onGameCompleted && !reportedTerminalRef.current) {
      reportedTerminalRef.current = true
      onGameCompleted({
        result: terminal.result,
        plies: pliesRef.current.length,
        humanSide: humanColor
      })
    }
  }, [terminal, simMode, onGameCompleted, humanColor])

  const resetAll = () => {
    resetBoardOnly()
    setSeriesGames([])
    setSeriesActiveGameNum(1)
  }

  useEffect(() => {
    resetAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whitePlayer.id, blackPlayer.id, timeControlId, simMode, initialMovesKey])

  useEffect(() => {
    if (simMode === 'play') {
      resetBoardOnly()
      setOrientation(humanColor === 'w' ? 'white' : 'black')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [humanColor, cloneTargetId])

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

  const evaluateGameEnd = (
    chess: Chess,
    records: SimPlyRecord[],
    wName: string,
    bName: string,
    allowResign = true
  ): SimTerminalState | null => {
    if (chess.isCheckmate()) {
      const whiteWon = chess.turn() === 'b'
      return {
        result: whiteWon ? '1-0' : '0-1',
        reasonEs: `Jaque mate (${whiteWon ? wName : bName})`,
        reasonEn: `Checkmate (${whiteWon ? wName : bName})`
      }
    }
    if (chess.isStalemate()) {
      return { result: '1/2-1/2', reasonEs: 'Tablas por ahogado', reasonEn: 'Draw by stalemate' }
    }
    if (chess.isThreefoldRepetition()) {
      return { result: '1/2-1/2', reasonEs: 'Tablas por triple repetición', reasonEn: 'Draw by threefold repetition' }
    }
    if (chess.isInsufficientMaterial()) {
      return {
        result: '1/2-1/2',
        reasonEs: 'Tablas por material insuficiente',
        reasonEn: 'Draw by insufficient material'
      }
    }
    if (chess.isDraw()) {
      return { result: '1/2-1/2', reasonEs: 'Tablas por regla de 50 jugadas', reasonEn: 'Draw by 50-move rule' }
    }
    if (allowResign && records.length >= 34) {
      const tail = records.slice(-4)
      if (tail.every((r) => r.evalWhiteCp >= 900)) {
        return {
          result: '1-0',
          reasonEs: `Abandono de ${bName} (ventaja decisiva)`,
          reasonEn: `${bName} resigns (decisive advantage)`
        }
      }
      if (tail.every((r) => r.evalWhiteCp <= -900)) {
        return {
          result: '0-1',
          reasonEs: `Abandono de ${wName} (ventaja decisiva)`,
          reasonEn: `${wName} resigns (decisive advantage)`
        }
      }
    }
    if (records.length >= 200) {
      return {
        result: '1/2-1/2',
        reasonEs: 'Tablas por límite de 100 jugadas',
        reasonEn: 'Draw at 100-move simulation cap'
      }
    }
    return null
  }

  const advanceBotMove = async (
    token: number,
    wModel: PlayerSimModel,
    bModel: PlayerSimModel,
    allowResign = true
  ): Promise<{ moved: boolean; ended: SimTerminalState | null }> => {
    const currentRecords = pliesRef.current
    const currentFen = currentRecords.length > 0 ? currentRecords[currentRecords.length - 1].fenAfter : START_FEN
    const chess = new Chess(currentFen)

    const preEnd = evaluateGameEnd(chess, currentRecords, wModel.name, bModel.name, allowResign)
    if (preEnd) {
      setTerminal(preEnd)
      terminalRef.current = preEnd
      return { moved: false, ended: preEnd }
    }

    const turnColor = chess.turn()
    const moverModel = turnColor === 'w' ? wModel : bModel
    const opponentModel = turnColor === 'w' ? bModel : wModel
    const prevRecord = currentRecords[currentRecords.length - 1]
    const prevWhiteClock = prevRecord ? prevRecord.whiteClockSec : timeControl.initialSec
    const prevBlackClock = prevRecord ? prevRecord.blackClockSec : timeControl.initialSec
    const remainingClock = turnColor === 'w' ? prevWhiteClock : prevBlackClock

    setThinking(true)
    setEngineError(null)
    try {
      const engine = getOrCreateEngine()
      const useMaiaNow =
        policyModeRef.current === 'maia' && maiaStatusRef.current === 'ready' && maiaRef.current !== null
      const moverCpBefore = prevRecord ? (turnColor === 'w' ? prevRecord.evalWhiteCp : -prevRecord.evalWhiteCp) : 20
      const phaseNow = detectCurrentPhase(chess, currentRecords.length)
      const timePressureNow = timeControl.initialSec > 0 && remainingClock / timeControl.initialSec < 0.15
      const { queryElo: effectiveSelfMaia } = computeEffectiveMaiaQueryElo({
        model: moverModel,
        phase: phaseNow,
        moverCpBefore,
        timePressure: timePressureNow,
        maiaProfile: maiaProfileRef.current
      })

      const [evaluation, maiaEval] = await Promise.all([
        engine.evaluate(currentFen, depthRef.current, 6),
        useMaiaNow
          ? maiaRef
              .current!.evaluate(currentFen, effectiveSelfMaia, opponentModel.maiaElo)
              .catch((): MaiaEvaluation | null => null)
          : Promise.resolve(null)
      ])
      if (runTokenRef.current !== token) return { moved: false, ended: null }

      const selected = selectHumanMove({
        chess,
        fen: currentFen,
        ply: currentRecords.length,
        model: moverModel,
        evaluation,
        remainingClockSec: remainingClock,
        initialClockSec: timeControl.initialSec,
        maia: maiaEval,
        maiaMode: useMaiaNow,
        maiaProfile: maiaProfileRef.current,
        opponentRating: opponentModel.rating,
        opponentModel
      })

      const played = chess.move({
        from: selected.from,
        to: selected.to,
        ...(selected.promotion ? { promotion: selected.promotion } : {})
      })
      if (!played) return { moved: false, ended: null }

      const nextFen = chess.fen()
      const nextWhiteClock =
        turnColor === 'w'
          ? Math.max(1, prevWhiteClock - selected.spentSeconds) + timeControl.incrementSec
          : prevWhiteClock
      const nextBlackClock =
        turnColor === 'b'
          ? Math.max(1, prevBlackClock - selected.spentSeconds) + timeControl.incrementSec
          : prevBlackClock

      const nextPly = currentRecords.length + 1
      const mc = runLiveMonteCarloProjection({
        evalWhiteCp: selected.evalWhiteCp,
        ply: nextPly,
        whiteModel: wModel,
        blackModel: bModel,
        whiteClockSec: nextWhiteClock,
        blackClockSec: nextBlackClock,
        maiaWdlWhite: maiaEval?.wdlWhite ?? null,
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
      humanTurnStartedAtRef.current = Date.now()

      window.setTimeout(() => {
        const list = movesListRef.current
        if (list) list.scrollTop = list.scrollHeight
      }, 20)

      const postEnd = evaluateGameEnd(chess, nextRecords, wModel.name, bModel.name, allowResign)
      if (postEnd) {
        setTerminal(postEnd)
        terminalRef.current = postEnd
        return { moved: true, ended: postEnd }
      }
      return { moved: true, ended: null }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg !== 'analysis-stopped' && runTokenRef.current === token) {
        setEngineError(msg)
      }
      return { moved: false, ended: null }
    } finally {
      if (runTokenRef.current === token) {
        setThinking(false)
      }
    }
  }

  // Watch-mode continuous loop
  const startWatchLoop = async () => {
    if (runningRef.current || terminalRef.current) return
    const token = ++runTokenRef.current
    runningRef.current = true
    setRunning(true)

    while (runningRef.current && runTokenRef.current === token && !terminalRef.current) {
      const step = await advanceBotMove(token, whiteModel, blackModel, true)
      if (!step.moved || step.ended || !runningRef.current || runTokenRef.current !== token) break
      await sleep(SPEED_DELAY_MS[speedRef.current])
    }

    if (runTokenRef.current === token) {
      runningRef.current = false
      setRunning(false)
    }
  }

  // Series-mode N-game loop
  const startSeriesLoop = async () => {
    if (runningRef.current) return
    const token = ++runTokenRef.current
    runningRef.current = true
    setRunning(true)

    let currentGames = seriesGames.length >= seriesTargetGames ? [] : [...seriesGames]
    if (seriesGames.length >= seriesTargetGames) {
      setSeriesGames([])
    }

    let gameNum = currentGames.length + 1
    while (gameNum <= seriesTargetGames && runningRef.current && runTokenRef.current === token) {
      setSeriesActiveGameNum(gameNum)
      // Reset board for this game (unless resuming mid-game with plies already on board)
      if (terminalRef.current) {
        pliesRef.current = []
        setPlies([])
        setTerminal(null)
        terminalRef.current = null
        setInspectPly(null)
      }

      const aIsWhite = gameNum % 2 === 1
      const wP = aIsWhite ? whitePlayer : blackPlayer
      const bP = aIsWhite ? blackPlayer : whitePlayer
      const wM = aIsWhite ? resolvedPairA.w : resolvedPairB.w
      const bM = aIsWhite ? resolvedPairB.b : resolvedPairA.b

      let ended: SimTerminalState | null = null
      while (runningRef.current && runTokenRef.current === token && !ended) {
        const step = await advanceBotMove(token, wM, bM, true)
        ended = step.ended
        if (!step.moved && !ended) break
        if (!ended && runningRef.current && runTokenRef.current === token) {
          await sleep(SERIES_MOVE_DELAY_MS)
        }
      }

      if (!runningRef.current || runTokenRef.current !== token || !ended) break

      const completedPlies = pliesRef.current
      const sans = completedPlies.map((p) => p.san)
      const op = detectOpening(sans, {})
      const pgn = buildSimulatedPgn({
        whiteName: wP.name,
        blackName: bP.name,
        whiteRating: wM.rating,
        blackRating: bM.rating,
        movesSan: sans,
        result: ended.result,
        timeControl,
        round: gameNum
      })

      const summary: SeriesGameSummary = {
        gameNumber: gameNum,
        whiteId: wP.id,
        whiteName: wP.name,
        blackId: bP.id,
        blackName: bP.name,
        result: ended.result,
        plies: completedPlies.length,
        reasonEs: ended.reasonEs,
        reasonEn: ended.reasonEn,
        openingLabel: op ? `${op.eco} · ${op.name}` : null,
        pgn,
        savedGameId: null
      }
      currentGames = [...currentGames, summary]
      setSeriesGames(currentGames)

      gameNum += 1
      if (gameNum <= seriesTargetGames && runningRef.current && runTokenRef.current === token) {
        await sleep(550)
        if (!runningRef.current || runTokenRef.current !== token) break
        pliesRef.current = []
        setPlies([])
        setTerminal(null)
        terminalRef.current = null
      }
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
    await advanceBotMove(token, whiteModel, blackModel, simMode !== 'play')
  }

  // Human plays a move in Play-vs-Clone mode
  const handleHumanMove = async (from: string, to: string, promotion?: string) => {
    if (simMode !== 'play' || runningRef.current || thinking || terminalRef.current || inspectPly !== null) return
    const currentRecords = pliesRef.current
    const currentFen = currentRecords.length > 0 ? currentRecords[currentRecords.length - 1].fenAfter : START_FEN
    const chess = new Chess(currentFen)
    if (chess.turn() !== humanColor) return

    let played
    try {
      played = chess.move({ from, to, ...(promotion ? { promotion } : {}) })
    } catch {
      return
    }
    if (!played) return

    const token = ++runTokenRef.current
    const prevRecord = currentRecords[currentRecords.length - 1]
    const prevWhiteClock = prevRecord ? prevRecord.whiteClockSec : timeControl.initialSec
    const prevBlackClock = prevRecord ? prevRecord.blackClockSec : timeControl.initialSec
    const elapsedSec =
      currentRecords.length === 0
        ? 2
        : Math.max(1, Math.min(120, Math.round((Date.now() - humanTurnStartedAtRef.current) / 1000)))
    const nextWhiteClock =
      humanColor === 'w' ? Math.max(1, prevWhiteClock - elapsedSec) + timeControl.incrementSec : prevWhiteClock
    const nextBlackClock =
      humanColor === 'b' ? Math.max(1, prevBlackClock - elapsedSec) + timeControl.incrementSec : prevBlackClock

    const nextFen = chess.fen()
    const nextPly = currentRecords.length + 1
    const phase = detectCurrentPhase(chess, nextPly)
    const fallbackEvalCp = prevRecord ? prevRecord.evalWhiteCp : 20
    const humanUci = `${played.from}${played.to}${played.promotion ?? ''}`

    const provisionalRecord: SimPlyRecord = {
      ply: nextPly,
      moveNumber: Math.floor((nextPly - 1) / 2) + 1,
      color: humanColor,
      san: played.san,
      uci: humanUci,
      from: played.from,
      to: played.to,
      fenBefore: currentFen,
      fenAfter: nextFen,
      evalWhiteCp: fallbackEvalCp,
      winPercentWhite: cpToWinPercent(fallbackEvalCp),
      mc: runLiveMonteCarloProjection({
        evalWhiteCp: fallbackEvalCp,
        ply: nextPly,
        whiteModel,
        blackModel,
        whiteClockSec: nextWhiteClock,
        blackClockSec: nextBlackClock,
        trials: 400
      }),
      selected: {
        uci: humanUci,
        san: played.san,
        from: played.from,
        to: played.to,
        ...(played.promotion ? { promotion: played.promotion } : {}),
        source: 'book',
        evalWhiteCp: fallbackEvalCp,
        winPercentWhite: cpToWinPercent(fallbackEvalCp),
        complexity: { score: 0.4, legalMoves: 20, captures: 0, checks: 0, sharpness: 0 },
        phase,
        spentSeconds: elapsedSec,
        candidates: [
          {
            uci: humanUci,
            san: played.san,
            from: played.from,
            to: played.to,
            evalLabel: formatEvaluation(fallbackEvalCp),
            winDrop: 0,
            prob: 1
          }
        ],
        reasonEs: `Jugada manual (${elapsedSec}s).`,
        reasonEn: `Human move (${elapsedSec}s).`
      },
      whiteClockSec: nextWhiteClock,
      blackClockSec: nextBlackClock
    }

    const withHuman = [...currentRecords, provisionalRecord]
    pliesRef.current = withHuman
    setPlies(withHuman)
    setInspectPly(null)
    setSavedGameId(null)

    const postHumanEnd = evaluateGameEnd(chess, withHuman, whiteModel.name, blackModel.name, false)
    if (postHumanEnd) {
      setTerminal(postHumanEnd)
      terminalRef.current = postHumanEnd
      return
    }

    // Give the human a brief moment to see their move before the clone answers.
    await sleep(CLONE_REPLY_PAUSE_MS)
    if (runTokenRef.current !== token) return
    await advanceBotMove(token, whiteModel, blackModel, true)
  }

  const startPlayAsBlack = async () => {
    const turnNow = plies.length % 2 === 0 ? 'w' : 'b'
    if (simMode !== 'play' || turnNow === humanColor || thinking || terminal) return
    const token = ++runTokenRef.current
    await advanceBotMove(token, whiteModel, blackModel, plies.length > 0)
  }

  const handleTakeback = () => {
    if (simMode !== 'play' || thinking || plies.length === 0) return
    const list = [...plies]
    // Pop clone move + human move back to human's turn
    while (list.length > 0 && list[list.length - 1].color !== humanColor) {
      list.pop()
    }
    if (list.length > 0 && list[list.length - 1].color === humanColor) {
      list.pop()
    }
    runTokenRef.current += 1
    pliesRef.current = list
    setPlies(list)
    setTerminal(null)
    terminalRef.current = null
    setInspectPly(null)
    setSavedGameId(null)
    humanTurnStartedAtRef.current = Date.now()
  }

  const handleResignPlay = () => {
    if (simMode !== 'play' || terminal || plies.length === 0) return
    pauseLoop()
    const cloneWonResult = humanColor === 'w' ? '0-1' : '1-0'
    const end: SimTerminalState = {
      result: cloneWonResult,
      reasonEs: `Abandonaste frente al clon de ${clonePlayer.name}`,
      reasonEn: `You resigned against ${clonePlayer.name}'s clone`
    }
    setTerminal(end)
    terminalRef.current = end
  }

  const savePgnAndLink = async (pgn: string, linkPlayerIds: string[]): Promise<string> => {
    const parsed = parsePgnGames(pgn).games[0]
    if (!parsed) throw new Error('Invalid simulated PGN')
    const saved = await db.saveGame(parsed, null)
    for (const pid of linkPlayerIds) {
      if (pid && pid !== '__human__') {
        await db.linkGameToPlayer(saved.id, pid)
      }
    }
    onSavedToDb?.()
    return saved.id
  }

  const saveSimulatedGame = async () => {
    if (plies.length === 0 || savingPgn) return
    setSavingPgn(true)
    try {
      const resStr = terminal?.result ?? '*'
      const pgn = buildSimulatedPgn({
        whiteName: activeWhitePlayer.name,
        blackName: activeBlackPlayer.name,
        whiteRating: whiteModel.rating,
        blackRating: blackModel.rating,
        movesSan: plies.map((p) => p.san),
        result: resStr,
        timeControl,
        round: simMode === 'series' ? seriesActiveGameNum : '-'
      })
      const id = await savePgnAndLink(pgn, [activeWhitePlayer.id, activeBlackPlayer.id])
      setSavedGameId(id)
      showToast(isEs ? 'Partida guardada en tu biblioteca SQLite.' : 'Game saved to your SQLite library.', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingPgn(false)
    }
  }

  const saveSeriesGame = async (gameNum: number) => {
    const target = seriesGames.find((g) => g.gameNumber === gameNum)
    if (!target || target.savedGameId) return
    try {
      const id = await savePgnAndLink(target.pgn, [target.whiteId, target.blackId])
      setSeriesGames((prev) => prev.map((g) => (g.gameNumber === gameNum ? { ...g, savedGameId: id } : g)))
      showToast(isEs ? `Partida #${gameNum} guardada en SQLite.` : `Game #${gameNum} saved to SQLite.`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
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
  const material = useMemo(() => materialFromFen(displayFen), [displayFen])
  const displayEvalCp = activeRecord ? activeRecord.evalWhiteCp : 22
  const displayMc = activeRecord ? activeRecord.mc : initialMc
  const displayWhiteClock = activeRecord ? activeRecord.whiteClockSec : timeControl.initialSec
  const displayBlackClock = activeRecord ? activeRecord.blackClockSec : timeControl.initialSec
  const activeTurn = plies.length % 2 === 0 ? 'w' : 'b'
  const isHumanTurn = simMode === 'play' && activeTurn === humanColor && !terminal && !thinking && inspectPly === null
  const assistHidden = simMode === 'play' && hideAssist && !terminal

  // When the player asks for help on their turn, evaluate the *current*
  // position so the arrows and suggestions belong to the side to move.
  useEffect(() => {
    if (simMode !== 'play' || assistHidden || terminal || !isHumanTurn) {
      setLiveEval(null)
      setLiveEvalBusy(false)
      return
    }
    const fen = displayFen
    let active = true
    setLiveEvalBusy(true)
    const timer = window.setTimeout(() => {
      getOrCreateEngine()
        .evaluate(fen, Math.max(9, engineDepth), 3)
        .then((data) => {
          if (active) setLiveEval({ fen, data })
        })
        .catch(() => undefined)
        .finally(() => {
          if (active) setLiveEvalBusy(false)
        })
    }, 180)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [simMode, assistHidden, terminal, isHumanTurn, displayFen, engineDepth])

  const liveSuggestionFen = isHumanTurn && liveEval && liveEval.fen === displayFen ? displayFen : null
  const currentSuggestions = useMemo(() => {
    if (!liveSuggestionFen || !liveEval) return []
    const list: Array<{
      uci: string
      from: string
      to: string
      san: string
      evalWhite: number
      multipv: number
      depth: number
    }> = []
    for (const line of liveEval.data.lines.slice(0, 3)) {
      const uci = line.pv[0]
      if (!uci || uci.length < 4) continue
      list.push({
        uci,
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        san: uciToSan(liveSuggestionFen, uci) ?? uci,
        evalWhite: lineToWhite(line, liveSuggestionFen),
        multipv: line.multipv,
        depth: line.depth
      })
    }
    return list
  }, [liveEval, liveSuggestionFen])

  const liveEvalWhite = liveSuggestionFen && liveEval ? evaluationWhite(liveEval.data, liveSuggestionFen) : null
  const barScoreWhite = liveEvalWhite ?? displayEvalCp
  const barBusy = liveEvalBusy && isHumanTurn && !liveEval
  const opening = useMemo(
    () =>
      detectOpening(
        plies.map((p) => p.san),
        {}
      ),
    [plies]
  )

  const boardArrows: BoardArrow[] = useMemo(() => {
    if (assistHidden) return []
    if (simMode === 'play') {
      if (!isHumanTurn || !currentSuggestions.length) return []
      const colors = ['#2e9d68', '#2563eb', '#d97706']
      return currentSuggestions.map((suggestion, idx) => ({
        from: suggestion.from,
        to: suggestion.to,
        color: colors[idx] ?? colors[0],
        opacity: idx === 0 ? 0.92 : Math.max(0.42, 0.78 - idx * 0.12),
        width: idx === 0 ? 12 : 8,
        label: `${idx + 1}`
      }))
    }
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
  }, [activeRecord, assistHidden, simMode, isHumanTurn, currentSuggestions])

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

  const seriesScore = useMemo(
    () => computeSeriesScore(whitePlayer, blackPlayer, seriesGames, seriesTargetGames),
    [whitePlayer, blackPlayer, seriesGames, seriesTargetGames]
  )

  const renderPlayerStrip = (model: PlayerSimModel, clockSec: number, isTurn: boolean) => (
    <div className={cx('live-sim-player', isTurn && !terminal && 'is-turn')}>
      <div className="live-sim-player__info">
        <span className={cx('color-dot', model.side === 'w' ? 'color-dot--w' : 'color-dot--b')} />
        <div>
          <strong>{model.name}</strong>
          <small>
            Elo {model.rating}
            {model.id !== '__human__' && model.ceilingRating > model.rating + 30
              ? ` · ${isEs ? 'Techo' : 'Ceil'} ${model.ceilingRating}`
              : ''}
            {model.id !== '__human__' ? ` · Maia ${model.maiaElo}` : ''}
            {model.archetypeLabel ? ` · ${model.archetypeLabel}` : ''}
            {model.schoolLabel ? ` · ${model.schoolLabel}` : ''}
            {model.bookPositions > 0 ? ` · ${model.bookPositions} pos. libro` : ''}
          </small>
        </div>
        <MaterialAdvantage material={material} side={model.side} isEs={isEs} />
      </div>
      <div className={cx('live-sim-clock', clockSec < 60 && 'is-low')}>{formatClock(clockSec)}</div>
    </div>
  )

  const topPlayer = orientation === 'white' ? blackModel : whiteModel
  const topClock = orientation === 'white' ? displayBlackClock : displayWhiteClock
  const topIsTurn = orientation === 'white' ? activeTurn === 'b' : activeTurn === 'w'

  const bottomPlayer = orientation === 'white' ? whiteModel : blackModel
  const bottomClock = orientation === 'white' ? displayWhiteClock : displayBlackClock
  const bottomIsTurn = orientation === 'white' ? activeTurn === 'w' : activeTurn === 'b'

  if (!modelPairA || !modelPairB) {
    return (
      <section className="live-sim">
        <LoadingState
          title={isEs ? 'Preparando clones cognitivos…' : 'Preparing cognitive clones…'}
          subtitle={modelPrepProgress?.label}
          progress={modelPrepProgress ? { current: modelPrepProgress.done, total: modelPrepProgress.total } : undefined}
        />
      </section>
    )
  }

  return (
    <section className={cx('live-sim', compactTraining && 'live-sim--compact')}>
      {compactTraining ? (
        <div className="sim-compact-engine-bar" role="region" aria-label={isEs ? 'Motor activo' : 'Active engine'}>
          <div className="sim-compact-engine-bar__info">
            {policyMode === 'maia' && maiaSnap.status === 'ready' ? (
              <>
                <Brain size={15} />
                <strong>SF × Maia-3</strong>
                <span className="sim-engine-card__pill sim-engine-card__pill--ok">
                  <CheckCircle2 size={11} /> {isEs ? 'Offline' : 'Ready'}
                </span>
              </>
            ) : (
              <>
                <Zap size={15} />
                <strong>{isEs ? 'Stockfish · Boltzmann' : 'Stockfish · Boltzmann'}</strong>
              </>
            )}
          </div>

          <div className="sim-compact-engine-bar__actions">
            {maiaSnap.status === 'ready' ? (
              <div className="training-segmented" role="group" aria-label={isEs ? 'Perfil Maia' : 'Maia profile'}>
                <button
                  type="button"
                  className={cx(
                    'button button--xs',
                    policyMode === 'maia' && maiaProfile === 'sparring' ? 'button--primary' : 'button--ghost'
                  )}
                  onClick={() => {
                    setMaiaProfile('sparring')
                    selectPolicyMode('maia')
                  }}
                >
                  {isEs ? 'Sparring' : 'Sparring'}
                </button>
                <button
                  type="button"
                  className={cx(
                    'button button--xs',
                    policyMode === 'maia' && maiaProfile === 'calibrated' ? 'button--primary' : 'button--ghost'
                  )}
                  onClick={() => {
                    setMaiaProfile('calibrated')
                    selectPolicyMode('maia')
                  }}
                >
                  M3d
                </button>
              </div>
            ) : maiaSnap.status === 'downloading' || maiaSnap.status === 'loading' ? (
              <span className="sim-engine-card__status">
                {maiaSnap.status === 'downloading'
                  ? isEs
                    ? `Descargando Maia-3… ${maiaSnap.progress}%`
                    : `Downloading Maia-3… ${maiaSnap.progress}%`
                  : isEs
                    ? 'Cargando Maia-3…'
                    : 'Loading Maia-3…'}
              </span>
            ) : maiaSnap.status === 'no-cache' || maiaSnap.status === 'error' ? (
              <button type="button" className="button button--outline button--xs" onClick={downloadAndEnableMaia}>
                <Download size={12} /> {isEs ? 'Activar Maia-3 (45 MB)' : 'Enable Maia-3 (45 MB)'}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          <div className="live-sim-modes" role="tablist" aria-label={isEs ? 'Modos del simulador' : 'Simulator modes'}>
            <button
              type="button"
              role="tab"
              aria-selected={simMode === 'watch'}
              disabled={running || thinking}
              className={cx('filter-pill', simMode === 'watch' && 'is-active')}
              onClick={() => setSimMode('watch')}
            >
              <Play size={13} /> {isEs ? 'Ver en vivo' : 'Watch live'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={simMode === 'play'}
              disabled={running || thinking}
              className={cx('filter-pill', simMode === 'play' && 'is-active')}
              onClick={() => setSimMode('play')}
            >
              <User size={13} /> {isEs ? 'Jugar vs Clon' : 'Play vs Clone'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={simMode === 'series'}
              disabled={running || thinking}
              className={cx('filter-pill', simMode === 'series' && 'is-active')}
              onClick={() => setSimMode('series')}
            >
              <Trophy size={13} /> {isEs ? 'Match N partidas' : 'N-Game Match'}
            </button>
          </div>

          {/* Prominent Maia-first 2-card Cognitive Clone Engine Picker */}
          <div
            className="live-sim-engine-picker"
            role="radiogroup"
            aria-label={isEs ? 'Motor de clon cognitivo' : 'Clone engine'}
          >
            <div
              role="radio"
              tabIndex={0}
              aria-checked={policyMode === 'maia'}
              className={cx('sim-engine-card sim-engine-card--featured', policyMode === 'maia' && 'is-active')}
              onClick={() => selectPolicyMode('maia')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  selectPolicyMode('maia')
                }
              }}
            >
              <div className="sim-engine-card__head">
                <div className="sim-engine-card__title">
                  <Brain size={16} />
                  <strong>{isEs ? 'Clon Cognitivo · SF × Maia-3' : 'Cognitive Clone · SF × Maia-3'}</strong>
                </div>
                <div className="sim-engine-card__badges">
                  <span className="sim-engine-card__pill sim-engine-card__pill--gold">
                    <Sparkles size={11} /> {isEs ? 'Recomendado' : 'Recommended'}
                  </span>
                  {maiaSnap.status === 'ready' ? (
                    <span className="sim-engine-card__pill sim-engine-card__pill--ok">
                      <CheckCircle2 size={11} /> {isEs ? 'Activo offline' : 'Ready offline'}
                    </span>
                  ) : null}
                </div>
              </div>

              <div
                role="group"
                aria-label={isEs ? 'Perfil del clon Maia' : 'Maia clone profile'}
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className={cx(
                    'button button--xs',
                    maiaProfile === 'sparring' ? 'button--primary' : 'button--outline'
                  )}
                  aria-pressed={maiaProfile === 'sparring'}
                  onClick={() => {
                    setMaiaProfile('sparring')
                    selectPolicyMode('maia')
                  }}
                >
                  {isEs ? 'Sparring · Estilo' : 'Sparring · Style'}
                </button>
                <button
                  type="button"
                  className={cx(
                    'button button--xs',
                    maiaProfile === 'calibrated' ? 'button--primary' : 'button--outline'
                  )}
                  aria-pressed={maiaProfile === 'calibrated'}
                  onClick={() => {
                    setMaiaProfile('calibrated')
                    selectPolicyMode('maia')
                  }}
                >
                  {isEs ? 'M3d Calibrado' : 'M3d Calibrated'}
                </button>
              </div>

              <p className="sim-engine-card__desc">
                {maiaProfile === 'sparring'
                  ? isEs
                    ? 'Maia-3 + Stockfish con repertorio real filtrado (Book24, N≥2), sesgo de estilo y escuela en el corredor seguro, y fragilidad contextual natural.'
                    : 'Maia-3 + Stockfish with SF-filtered empirical opening book (Book24, N≥2), safe-corridor style & school steering, and natural contextual fragility.'
                  : isEs
                    ? 'Simula decisiones con Maia-3 calibrada al jugador y el Corredor Seguro de Stockfish (modo M3d exacto del paper: sin libro ni slip heurístico).'
                    : 'Simulates decisions with player-calibrated Maia-3 and Stockfish Safe Corridor (exact paper M3d mode: book-free and slip-free).'}
              </p>

              <div className="sim-engine-card__features">
                {maiaProfile === 'sparring' ? (
                  <>
                    <span>{isEs ? 'Repertorio Book24 (N≥2)' : 'Book24 repertoire (N≥2)'}</span>
                    <span>{isEs ? 'Estilo en corredor seguro' : 'Safe-corridor style'}</span>
                    <span>{isEs ? 'Fragilidad contextual' : 'Contextual fragility'}</span>
                  </>
                ) : (
                  <>
                    <span>{isEs ? 'Techo P85 personalizado' : 'Personalized P85 ceiling'}</span>
                    <span>{isEs ? 'Boost SF 0.42γ' : '0.42γ SF boost'}</span>
                    <span>{isEs ? 'Sin libro en M3d' : 'Book-free M3d'}</span>
                  </>
                )}
                <span>{isEs ? 'WDL humano' : 'Human WDL'}</span>
                <span>{isEs ? 'Inferencia local' : 'Local inference'}</span>
              </div>

              <div className="sim-engine-card__foot" onClick={(e) => e.stopPropagation()}>
                {maiaSnap.status === 'no-cache' || maiaSnap.status === 'error' ? (
                  <>
                    <span className="sim-engine-card__status">
                      {maiaSnap.status === 'error'
                        ? isEs
                          ? `Error al cargar: ${maiaSnap.error ?? 'reintenta'}`
                          : `Load error: ${maiaSnap.error ?? 'retry'}`
                        : isEs
                          ? 'Descarga única de 45 MB (queda guardada en tu navegador)'
                          : 'One-time 45 MB download (cached locally in browser)'}
                    </span>
                    <button type="button" className="button button--primary button--xs" onClick={downloadAndEnableMaia}>
                      <Download size={12} /> {isEs ? 'Descargar y activar Maia-3' : 'Download & enable Maia-3'}
                    </button>
                  </>
                ) : maiaSnap.status === 'downloading' || maiaSnap.status === 'loading' ? (
                  <div className="sim-engine-card__progress">
                    <div className="sim-engine-card__progress-meta">
                      <span>
                        {maiaSnap.status === 'downloading'
                          ? isEs
                            ? 'Descargando red Maia-3 ONNX…'
                            : 'Downloading Maia-3 ONNX…'
                          : isEs
                            ? 'Iniciando Maia-3 en caché local…'
                            : 'Initializing Maia-3 from local cache…'}
                      </span>
                      <strong>{maiaSnap.status === 'downloading' ? `${maiaSnap.progress}%` : '…'}</strong>
                    </div>
                    <div className="async-progress-bar">
                      <div
                        className="async-progress-bar__fill"
                        style={{ width: `${maiaSnap.status === 'downloading' ? maiaSnap.progress : 35}%` }}
                      />
                    </div>
                  </div>
                ) : maiaSnap.status === 'ready' ? (
                  <>
                    <span className="sim-engine-card__status sim-engine-card__status--ok">
                      {isEs
                        ? 'Modelo listo en IndexedDB · inferencia local'
                        : 'Model cached in IndexedDB · local inference'}
                    </span>
                    <button
                      type="button"
                      className="button button--outline button--xs"
                      disabled={running || thinking}
                      onClick={() => getOrCreateMaia().clearCache()}
                      title={isEs ? 'Eliminar modelo Maia de IndexedDB' : 'Clear Maia model from IndexedDB'}
                    >
                      <Trash2 size={12} /> {isEs ? 'Borrar caché' : 'Clear cache'}
                    </button>
                  </>
                ) : (
                  <span className="sim-engine-card__status">
                    {isEs ? 'Comprobando caché local…' : 'Checking local cache…'}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              role="radio"
              aria-checked={policyMode === 'boltzmann'}
              className={cx('sim-engine-card sim-engine-card--lite', policyMode === 'boltzmann' && 'is-active')}
              onClick={() => selectPolicyMode('boltzmann')}
            >
              <div className="sim-engine-card__head">
                <div className="sim-engine-card__title">
                  <Zap size={15} />
                  <strong>{isEs ? 'Modo Rápido · Boltzmann' : 'Lite Mode · Boltzmann'}</strong>
                </div>
                <span className="sim-engine-card__pill">0 MB</span>
              </div>
              <p className="sim-engine-card__desc">
                {isEs
                  ? 'Ligero e instantáneo sin descarga. Usa solo Stockfish MultiPV 6 + desviación estadística por ACPL y libro real, sin intuición neuronal humana.'
                  : 'Lightweight and instant with no download. Uses Stockfish MultiPV 6 + ACPL statistical noise and opening book, without human neural intuition.'}
              </p>
            </button>
          </div>
        </>
      )}

      <div className="live-sim-toolbar">
        <div className="live-sim-toolbar__group">
          <FocusModeButton active={focusMode} onToggle={toggleFocusMode} isEs={isEs} />
          {simMode === 'watch' ? (
            <>
              {running ? (
                <button type="button" className="button button--outline button--sm" onClick={pauseLoop}>
                  <Pause size={14} /> {isEs ? 'Pausar' : 'Pause'}
                </button>
              ) : (
                <button
                  type="button"
                  className="button button--primary button--sm"
                  onClick={() => void startWatchLoop()}
                  disabled={Boolean(terminal)}
                >
                  <Play size={14} />{' '}
                  {plies.length > 0 ? (isEs ? 'Reanudar' : 'Resume') : isEs ? 'Simular partida' : 'Simulate live'}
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
                onClick={resetAll}
                disabled={plies.length === 0 && !running}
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
            </>
          ) : simMode === 'play' ? (
            <>
              {!compactTraining ? (
                <>
                  <label className="follow-select-field">
                    <span>{isEs ? 'Clon' : 'Clone'}</span>
                    <select
                      value={cloneTargetId}
                      disabled={thinking || plies.length > 0}
                      onChange={(e) => setCloneTargetId(e.target.value)}
                    >
                      <option value={whitePlayer.id}>{whitePlayer.name}</option>
                      <option value={blackPlayer.id}>{blackPlayer.name}</option>
                    </select>
                  </label>

                  <label className="follow-select-field">
                    <span>{isEs ? 'Juegas' : 'Your side'}</span>
                    <select
                      value={humanColor}
                      disabled={thinking || plies.length > 0}
                      onChange={(e) => setHumanColor(e.target.value as 'w' | 'b')}
                    >
                      <option value="w">{isEs ? '♔ Blancas' : '♔ White'}</option>
                      <option value="b">{isEs ? '♚ Negras' : '♚ Black'}</option>
                    </select>
                  </label>
                </>
              ) : null}

              <button
                type="button"
                className="button button--outline button--sm"
                disabled={thinking || plies.length === 0 || Boolean(terminal)}
                onClick={handleTakeback}
              >
                <Undo2 size={14} /> {isEs ? 'Deshacer' : 'Takeback'}
              </button>

              <button
                type="button"
                className="button button--outline button--sm"
                disabled={thinking || plies.length === 0 || Boolean(terminal)}
                onClick={handleResignPlay}
              >
                <Flag size={14} /> {isEs ? 'Abandonar' : 'Resign'}
              </button>

              <button
                type="button"
                className="button button--outline button--sm"
                disabled={thinking || plies.length === 0}
                onClick={resetBoardOnly}
              >
                <RotateCcw size={14} /> {isEs ? 'Nueva' : 'New'}
              </button>

              <button
                type="button"
                className="button button--outline button--sm"
                onClick={() => setHideAssist((v) => !v)}
                title={
                  isEs
                    ? 'Ocultar o mostrar evaluación y flechas mientras juegas'
                    : 'Hide or show eval and hints while playing'
                }
              >
                {hideAssist ? <Eye size={14} /> : <EyeOff size={14} />}
                {hideAssist ? (isEs ? 'Mostrar pistas' : 'Show eval') : isEs ? 'Modo real' : 'Hide eval'}
              </button>
            </>
          ) : (
            <>
              <label className="follow-select-field">
                <span>{isEs ? 'Partidas' : 'Games'}</span>
                <select
                  value={seriesTargetGames}
                  disabled={running}
                  onChange={(e) => setSeriesTargetGames(Number(e.target.value) as 4 | 6 | 10)}
                >
                  <option value={4}>4</option>
                  <option value={6}>6</option>
                  <option value={10}>10</option>
                </select>
              </label>

              {running ? (
                <button type="button" className="button button--outline button--sm" onClick={pauseLoop}>
                  <Pause size={14} /> {isEs ? 'Detener match' : 'Stop match'}
                </button>
              ) : (
                <button
                  type="button"
                  className="button button--primary button--sm"
                  onClick={() => void startSeriesLoop()}
                >
                  <Play size={14} />{' '}
                  {seriesGames.length > 0 && seriesGames.length < seriesTargetGames
                    ? isEs
                      ? `Reanudar (${seriesGames.length}/${seriesTargetGames})`
                      : `Resume (${seriesGames.length}/${seriesTargetGames})`
                    : isEs
                      ? `Simular Match (${seriesTargetGames})`
                      : `Run ${seriesTargetGames}-Game Match`}
                </button>
              )}

              <button
                type="button"
                className="button button--outline button--sm"
                disabled={running || (seriesGames.length === 0 && plies.length === 0)}
                onClick={resetAll}
              >
                <RotateCcw size={14} /> {isEs ? 'Reiniciar match' : 'Reset match'}
              </button>
            </>
          )}
        </div>

        <div className="live-sim-toolbar__group">
          <details className="action-menu action-menu--form">
            <summary className="button button--outline button--sm">
              <SlidersHorizontal size={14} />
              <span>{isEs ? 'Motor y reloj' : 'Engine & clock'}</span>
              <span className="soft-badge">
                {isEs ? TIME_CONTROL_PRESETS[timeControlId].labelEs : TIME_CONTROL_PRESETS[timeControlId].labelEn} · D
                {engineDepth}
              </span>
              <ChevronDown size={14} />
            </summary>
            <div className="action-menu__list action-menu__list--form">
              <label className="follow-select-field">
                <span>{isEs ? 'Ritmo' : 'Clock'}</span>
                <select
                  value={timeControlId}
                  disabled={running || plies.length > 0 || seriesGames.length > 0}
                  onChange={(e) => setTimeControlId(e.target.value as TimeControlPresetId)}
                >
                  {Object.values(TIME_CONTROL_PRESETS).map((tc) => (
                    <option key={tc.id} value={tc.id}>
                      {isEs ? tc.labelEs : tc.labelEn}
                    </option>
                  ))}
                </select>
              </label>

              {simMode === 'watch' ? (
                <label className="follow-select-field">
                  <span>{isEs ? 'Velocidad' : 'Speed'}</span>
                  <select value={speed} onChange={(e) => setSpeed(e.target.value as SpeedPreset)}>
                    <option value="0.5x">0.5×</option>
                    <option value="1x">1×</option>
                    <option value="2x">2×</option>
                    <option value="max">Max</option>
                  </select>
                </label>
              ) : null}

              <label className="follow-select-field">
                <span>Stockfish</span>
                <select value={engineDepth} onChange={(e) => setEngineDepth(Number(e.target.value) as 7 | 9)}>
                  <option value={7}>{isEs ? 'Prof. 7' : 'Depth 7'}</option>
                  <option value={9}>{isEs ? 'Prof. 9' : 'Depth 9'}</option>
                </select>
              </label>
            </div>
          </details>

          {simMode !== 'series' ? (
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
                disabled={savingPgn || plies.length === 0}
                onClick={() => void saveSimulatedGame()}
              >
                <Save size={14} /> {isEs ? 'Guardar PGN' : 'Save PGN'}
              </button>
            )
          ) : null}
        </div>
      </div>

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
            {!assistHidden ? (
              <EvaluationBar
                scoreWhite={barScoreWhite}
                label={barBusy ? '…' : formatEvaluation(barScoreWhite)}
                orientation={orientation}
              />
            ) : null}
            <Chessboard
              fen={displayFen}
              lastMove={activeRecord ? { from: activeRecord.from, to: activeRecord.to } : null}
              arrows={boardArrows}
              orientation={orientation}
              onOrientationChange={setOrientation}
              interactive={isHumanTurn}
              onMove={(from, to, promotion) => {
                void handleHumanMove(from, to, promotion)
              }}
              showFlipButton
              enableDrawing
            />
          </div>

          {activeRecord ? (
            <div
              className={cx('live-sim-last-move', activeRecord.color === 'b' && 'is-black-move')}
              role="status"
              aria-live="polite"
            >
              <span className="live-sim-last-move__dot" aria-hidden="true" />
              <span className="live-sim-last-move__label">{isEs ? 'Última jugada' : 'Last move'}</span>
              <strong>
                {activeRecord.moveNumber}
                {activeRecord.color === 'w' ? '.' : '…'} {activeRecord.san}
              </strong>
              <small>
                {isEs ? 'jugó' : 'played by'} {activeRecord.color === 'w' ? whiteModel.name : blackModel.name}
              </small>
            </div>
          ) : (
            <div className="live-sim-last-move is-empty" role="status" aria-live="polite">
              <small>
                {isEs
                  ? 'Sin jugadas todavía — mueve una pieza en el tablero.'
                  : 'No moves yet — move a piece on the board.'}
              </small>
            </div>
          )}

          {renderPlayerStrip(bottomPlayer, bottomClock, bottomIsTurn)}

          {simMode === 'play' && !terminal ? (
            <div className="live-sim-play-banner">
              <div className="live-sim-play-banner__text">
                <User size={14} />
                <span>
                  {thinking
                    ? isEs
                      ? `Pensando respuesta del clon de ${clonePlayer.name}…`
                      : `${clonePlayer.name}'s clone is thinking…`
                    : isHumanTurn
                      ? isEs
                        ? `Tu turno (${humanColor === 'w' ? 'Blancas' : 'Negras'}). Haz clic en origen y destino en el tablero.`
                        : `Your turn (${humanColor === 'w' ? 'White' : 'Black'}). Click origin and destination squares.`
                      : isEs
                        ? 'Haz clic en "Que mueva el Clon" para iniciar con Blancas.'
                        : 'Click "Let Clone play 1st" to start the game.'}
                </span>
              </div>
              {!thinking && !isHumanTurn ? (
                <button
                  type="button"
                  className="button button--primary button--xs live-sim-play-banner__cta"
                  onClick={() => void startPlayAsBlack()}
                >
                  <Play size={12} />{' '}
                  {plies.length === 0
                    ? isEs
                      ? 'Que mueva el Clon'
                      : 'Let Clone play 1st'
                    : isEs
                      ? 'Turno del Clon'
                      : 'Clone to move'}
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="live-sim-opening-strip">
            <BookOpen size={13} />
            <span>
              {opening ? (
                <>
                  <strong>{opening.eco}</strong> · {opening.name}
                </>
              ) : isEs ? (
                'Posición inicial — Repertorio real + Stockfish + Maia/Boltzmann'
              ) : (
                'Starting position — Empirical repertoire + Stockfish + Maia/Boltzmann'
              )}
            </span>
          </div>
        </div>

        <div className="live-sim-side-col">
          {simMode === 'series' ? (
            <div className="coach-card live-sim-card live-sim-scoreboard">
              <div className="live-sim-card__head">
                <strong>
                  <Trophy size={14} /> {isEs ? 'Marcador del Match' : 'Match Scoreboard'}
                </strong>
                <small className="muted">
                  {seriesScore.completedGames}/{seriesScore.totalGames} {isEs ? 'completadas' : 'done'}
                </small>
              </div>

              <div className="live-sim-scoreboard__scores">
                <div className="live-sim-scoreboard__side">
                  <strong>{seriesScore.playerAName.split(',')[0]}</strong>
                  <span className="live-sim-scoreboard__pts">{seriesScore.scoreA}</span>
                </div>
                <div className="live-sim-scoreboard__mid">
                  <span>
                    +{seriesScore.winsA} ={seriesScore.draws} -{seriesScore.winsB}
                  </span>
                  <small>
                    {running
                      ? isEs
                        ? `Jugando partida #${seriesActiveGameNum}…`
                        : `Playing game #${seriesActiveGameNum}…`
                      : seriesScore.completedGames === seriesScore.totalGames && seriesScore.completedGames > 0
                        ? isEs
                          ? 'Match finalizado'
                          : 'Match finished'
                        : isEs
                          ? 'Colores alternados'
                          : 'Alternating colors'}
                  </small>
                </div>
                <div className="live-sim-scoreboard__side">
                  <strong>{seriesScore.playerBName.split(',')[0]}</strong>
                  <span className="live-sim-scoreboard__pts">{seriesScore.scoreB}</span>
                </div>
              </div>

              <div className="async-progress-bar">
                <div
                  className="async-progress-bar__fill"
                  style={{
                    width: `${Math.round((seriesScore.completedGames / Math.max(1, seriesScore.totalGames)) * 100)}%`
                  }}
                />
              </div>

              {seriesGames.length > 0 ? (
                <div className="live-sim-series-list">
                  {seriesGames.map((g) => (
                    <div className="live-sim-series-item" key={g.gameNumber}>
                      <div className="live-sim-series-item__main">
                        <strong>#{g.gameNumber}</strong>
                        <span>
                          ♔ {g.whiteName.split(',')[0]} vs ♚ {g.blackName.split(',')[0]}
                        </span>
                        <span className="soft-badge">{g.result}</span>
                        <small className="muted">{g.plies}p</small>
                      </div>
                      {g.savedGameId ? (
                        <button
                          type="button"
                          className="button button--outline button--xs"
                          onClick={() => navigate(`/analysis?game=${g.savedGameId}`)}
                        >
                          <ExternalLink size={12} /> {isEs ? 'Ver' : 'View'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="button button--outline button--xs"
                          onClick={() => void saveSeriesGame(g.gameNumber)}
                        >
                          <Save size={12} /> PGN
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {!assistHidden ? (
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
                <span>
                  ♔ {whiteModel.name.split(',')[0]}: <strong>{displayMc.whiteWinPct}%</strong>
                </span>
                <span>
                  ½: <strong>{displayMc.drawPct}%</strong>
                </span>
                <span>
                  ♚ {blackModel.name.split(',')[0]}: <strong>{displayMc.blackWinPct}%</strong>
                </span>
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
          ) : null}

          {terminal ? (
            <div className="live-sim-terminal">
              <strong>{terminal.result}</strong>
              <span>{isEs ? terminal.reasonEs : terminal.reasonEn}</span>
            </div>
          ) : null}

          {!assistHidden ? (
            <div className="coach-card live-sim-card live-sim-card--model">
              <div className="live-sim-card__head">
                <strong>
                  <Sparkles size={14} />{' '}
                  {isHumanTurn
                    ? isEs
                      ? 'Sugerencias para tu jugada'
                      : 'Suggestions for your move'
                    : isEs
                      ? 'Modelo cognitivo de la jugada'
                      : 'Move Decision Model'}
                </strong>
                {isHumanTurn ? (
                  <span className="soft-badge">
                    <Cpu size={12} /> {liveEvalBusy ? 'Stockfish…' : `Stockfish D${liveEval?.data.depth ?? '—'}`}
                  </span>
                ) : thinking ? (
                  <span className="soft-badge">
                    <Cpu size={12} />{' '}
                    {policyMode === 'maia' && maiaSnap.status === 'ready' ? 'Maia + SF…' : 'Stockfish…'}
                  </span>
                ) : activeRecord ? (
                  <span
                    className={cx('soft-badge', activeRecord.selected.source === 'blunder' && 'move-glyph--blunder')}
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

              {isHumanTurn ? (
                currentSuggestions.length ? (
                  <div className="live-sim-thought">
                    <p className="live-sim-thought__reason">
                      <strong>
                        {isEs ? 'Tu turno' : 'Your turn'} (
                        {humanColor === 'w' ? (isEs ? 'Blancas' : 'White') : isEs ? 'Negras' : 'Black'})
                      </strong>{' '}
                      —{' '}
                      {isEs
                        ? 'Jugadas sugeridas por Stockfish para esta posición.'
                        : 'Stockfish suggestions for this position.'}
                    </p>
                    <div className="live-sim-thought__meta">
                      <span>
                        {isEs ? 'Profundidad' : 'Depth'}: <strong>{currentSuggestions[0]?.depth ?? '—'}</strong>
                      </span>
                      <span>
                        {isEs ? 'Mejor' : 'Best'}: <strong>{currentSuggestions[0]?.san ?? '—'}</strong>
                      </span>
                      <span>
                        {isEs ? 'Perspectiva' : 'Perspective'}:{' '}
                        <strong>{humanColor === 'w' ? (isEs ? 'Blancas' : 'White') : isEs ? 'Negras' : 'Black'}</strong>
                      </span>
                    </div>
                    <div className="live-sim-candidates">
                      {currentSuggestions.map((suggestion, idx) => (
                        <div className="live-sim-cand-row" key={suggestion.uci}>
                          <span className="live-sim-cand-row__san">{suggestion.san}</span>
                          <div className="live-sim-cand-row__track">
                            <div
                              className="live-sim-cand-row__fill"
                              style={{ width: `${Math.max(10, 100 - idx * 26)}%` }}
                            />
                          </div>
                          <span className="live-sim-cand-row__pct">#{idx + 1}</span>
                          <span className="live-sim-cand-row__eval">
                            {formatEvaluation(humanColor === 'w' ? suggestion.evalWhite : -suggestion.evalWhite)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="muted" style={{ fontSize: '12.5px', margin: 0 }}>
                    {isEs
                      ? liveEvalBusy
                        ? 'Calculando sugerencias para tu jugada…'
                        : 'No se pudieron calcular sugerencias para esta posición.'
                      : liveEvalBusy
                        ? 'Calculating suggestions for your move…'
                        : 'Could not calculate suggestions for this position.'}
                  </p>
                )
              ) : activeRecord ? (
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
                    ? 'Pulsa "Simular" para ver cómo cada jugador combina su repertorio real, Stockfish y su política Maia/Boltzmann.'
                    : 'Click "Simulate" to watch both players combine their real repertoire, Stockfish, and Boltzmann/Maia move policy.'}
                </p>
              )}
            </div>
          ) : null}

          <div className="coach-card live-sim-card">
            <div className="live-sim-card__head">
              <strong>
                {isEs ? 'Jugadas' : 'Moves'} ({plies.length})
              </strong>
              {inspectPly !== null && inspectPly < plies.length ? (
                <button type="button" className="button button--outline button--xs" onClick={() => setInspectPly(null)}>
                  {isEs ? 'Ir al directo' : 'Back to live'}
                </button>
              ) : null}
            </div>

            {movePairs.length === 0 ? (
              <p className="muted" style={{ fontSize: '12px', margin: 0 }}>
                {isEs ? 'Sin jugadas todavía.' : 'No moves played yet.'}
              </p>
            ) : (
              <div className="live-sim-moves" ref={movesListRef}>
                {movePairs.map((pair) => (
                  <div className="live-sim-move-pair" key={pair.moveNumber}>
                    <span className="live-sim-move-num">{pair.moveNumber}.</span>
                    {pair.white ? (
                      <button
                        type="button"
                        className={cx(
                          'live-sim-move-btn',
                          activeRecord?.ply === pair.white.ply && 'is-active',
                          !assistHidden && pair.white.selected.source === 'blunder' && 'is-blunder',
                          !assistHidden && pair.white.selected.source === 'book' && 'is-book'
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
                          !assistHidden && pair.black.selected.source === 'blunder' && 'is-blunder',
                          !assistHidden && pair.black.selected.source === 'book' && 'is-book'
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
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
