import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  CircleSlash2,
  Clipboard,
  Compass,
  Database,
  Download,
  ExternalLink,
  Eye,
  FlipVertical2,
  Gauge,
  GitBranch,
  GraduationCap,
  Link2,
  ListOrdered,
  BarChart3,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  TriangleAlert,
  Zap
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import type { EngineEvaluation, EngineLine, FollowedPlayer, Game, MoveAnalysis } from '../types'
import { detectPlayerSide } from '../engine/playerProfile'
import { searchGamesByPositionAsync, type PositionSearchResult } from '../engine/positionSearch'
import { buildReplay } from '../lib/pgn'
import { useLocale } from '../contexts/LocaleContext'
import { useActivity } from '../contexts/ActivityContext'
import { paintFrame } from '../lib/asyncYield'
import { materialFromFen } from '../lib/material'
import { cx, formatDate, formatNumber } from '../lib/utils'
import { StockfishEngine } from '../engine/stockfish'
import {
  analyzeFullGame,
  DISPLAY_MOVE_GLYPH,
  evaluationWhite,
  formatEvaluation,
  getDisplayMoveCategory,
  lineToWhite,
  uciVariationToSan,
  type DisplayMoveCategory,
  type FullGameAnalysis
} from '../engine/analysis'
import { detectOpening, getBookPlyCount } from '../engine/openings'
import type { MaiaEngineStatus, MaiaSnapshot } from '../engine/maiaEngine'
import { MaiaEnginePool } from '../engine/maiaPool'
import {
  analyzeGameHumanLens,
  HUMAN_LENS_VERSION,
  type HumanMoveInsight,
  type HumanMoveTag,
  type PracticalMoveVerdict
} from '../engine/humanLens'
import {
  buildCompassActorFromDbPlayer,
  buildCompassGameReport,
  buildManualCompassActor,
  COMPASS_INTENT_LABELS,
  COMPASS_INTENT_ORDER,
  evaluateHumanCompassPosition,
  type CompassActorProfile,
  type CompassBadge,
  type CompassCandidate,
  type CompassEvaluationResult,
  type CompassGameReport,
  type CompassHighlightKind,
  type CompassIntent
} from '../engine/humanCompass'
import { ARCHETYPE_LABELS, type ArchetypeId } from '../engine/playerArchetype'
import { CHESS_SCHOOL_INFO, type ChessSchoolId } from '../engine/chessSchool'
import { normalizeName } from '../lib/utils'
import { findLichessMasterGame, type LichessMasterMatch } from '../lib/lichess'
import { Chessboard, EvaluationBar, type BoardArrow } from './Chessboard'
import { MaterialAdvantage } from './MaterialAdvantage'
import { GameAiCommentator } from './GameAiCommentator'
import { LoadingState } from './LoadingState'
import { Modal } from './Modal'
import { PlayerPicker } from './PlayerPicker'
import { FocusModeButton } from './FocusModeButton'
import { useFocusMode } from '../hooks/useFocusMode'
import { useDatabase } from '../contexts/DatabaseContext'
import { useToast } from '../contexts/ToastContext'

interface AnalysisWorkspaceProps {
  game: Game
  onDelete: () => void
}

const DEPTHS = { quick: 8, standard: 12, deep: 16 } as const
const ARCHETYPE_OPTIONS = Object.keys(ARCHETYPE_LABELS) as ArchetypeId[]
const SCHOOL_OPTIONS = Object.keys(CHESS_SCHOOL_INFO) as ChessSchoolId[]

function parsePgnElo(raw: string | undefined): number | null {
  if (!raw) return null
  const n = Number(raw.trim())
  return Number.isFinite(n) && n >= 400 && n <= 3200 ? Math.round(n) : null
}

function compassBadgeMeta(badge: CompassBadge, isEs: boolean): { label: string; cls: string } {
  switch (badge) {
    case 'top_practical':
      return { label: isEs ? '👑 #1 Práctica' : '👑 #1 Practical', cls: 'top-practical' }
    case 'top_engine':
      return { label: isEs ? '🤖 #1 Módulo' : '🤖 #1 Engine', cls: 'top-engine' }
    case 'fragile':
      return { label: isEs ? '⚠ Frágil' : '⚠ Fragile', cls: 'fragile' }
    case 'venom':
      return { label: isEs ? '▲ Veneno' : '▲ Venom', cls: 'venom' }
    case 'mature':
      return { label: isEs ? '✦ Madura' : '✦ Mature', cls: 'mature' }
    case 'creative':
      return { label: isEs ? '◆ Creativa' : '◆ Creative', cls: 'creative' }
    case 'exits_book':
      return { label: isEs ? '📕 Saca del libro' : '📕 Out of book', cls: 'exits-book' }
    case 'weak_line':
      return { label: isEs ? '🎯 Línea débil' : '🎯 Weak line', cls: 'weak-line' }
    case 'pet_line':
      return { label: isEs ? '⚠ Línea cómoda' : '⚠ Pet line', cls: 'pet-line' }
    case 'anti_module':
      return { label: isEs ? '◈ Anti-módulo' : '◈ Anti-engine', cls: 'anti-module' }
    case 'style_fit':
      return { label: isEs ? '● Tu estilo' : '● Style fit', cls: 'style-fit' }
    case 'handbrake':
      return { label: isEs ? '🛑 Freno de mano' : '🛑 Handbrake', cls: 'handbrake' }
  }
}

function practicalVerdictMeta(
  verdict: PracticalMoveVerdict,
  isEs: boolean
): { glyph: string; label: string; cls: string } {
  if (verdict === 'practical_rescue') {
    return {
      glyph: '✓',
      label: isEs ? 'Buena Decisión Práctica' : 'Good Practical Decision',
      cls: 'rescue'
    }
  }
  if (verdict === 'anti_prep_exit') {
    return {
      glyph: '📕',
      label: isEs ? 'Desviación Anti-Teoría Sana' : 'Healthy Anti-Prep Exit',
      cls: 'antiprep'
    }
  }
  return {
    glyph: '🛑',
    label: isEs ? 'Faltó Freno de Mano' : 'Missed Handbrake',
    cls: 'handbrake'
  }
}

function categoryIcon(cat: DisplayMoveCategory) {
  if (cat === 'brilliant') return <Sparkles size={14} />
  if (cat === 'great') return <Zap size={14} />
  if (cat === 'book') return <BookOpen size={14} />
  if (cat === 'blunder') return <ShieldAlert size={14} />
  if (cat === 'mistake') return <AlertTriangle size={14} />
  if (cat === 'inaccuracy') return <TriangleAlert size={14} />
  if (cat === 'best') return <Sparkles size={14} />
  return <Activity size={14} />
}

function categoryLabel(cat: DisplayMoveCategory, isEs: boolean): string {
  const mapEs: Record<DisplayMoveCategory, string> = {
    brilliant: 'Brillante (!!)',
    great: 'Gran jugada (!)',
    book: 'Jugada de libro',
    best: 'Mejor jugada',
    good: 'Buena jugada',
    inaccuracy: 'Imprecisión',
    mistake: 'Error',
    blunder: 'Error grave (Blunder)',
    unknown: 'Sin clasificar'
  }
  const mapEn: Record<DisplayMoveCategory, string> = {
    brilliant: 'Brilliant (!!)',
    great: 'Great move (!)',
    book: 'Book move',
    best: 'Best move',
    good: 'Good move',
    inaccuracy: 'Inaccuracy',
    mistake: 'Mistake',
    blunder: 'Blunder',
    unknown: 'Unclassified'
  }
  return isEs ? mapEs[cat] : mapEn[cat]
}

interface VariationExplorer {
  baseFen: string
  sans: string[]
  fens: string[]
  moves: Array<{ from: string; to: string }>
  step: number
  evalLabel: string
}

function buildVariationFromUci(baseFen: string, pv: string[], evalLabel: string): VariationExplorer | null {
  try {
    const chess = new Chess(baseFen)
    const sans: string[] = []
    const fens: string[] = [baseFen]
    const moves: Array<{ from: string; to: string }> = []
    for (const uci of pv.slice(0, 10)) {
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
    return { baseFen, sans, fens, moves, step: 1, evalLabel }
  } catch {
    return null
  }
}

function compassHighlightGlyph(kind: CompassHighlightKind): string {
  switch (kind) {
    case 'theory_exit':
      return '📕'
    case 'max_venom':
      return '▲'
    case 'hard_find':
      return '★'
    case 'practical_rescue':
      return '✓'
    case 'missed_handbrake':
      return '🛑'
    case 'human_trap':
      return '⚡'
    case 'unforced_blunder':
      return '💥'
  }
}

function compassDifficultyLabel(tier: 'low' | 'moderate' | 'high' | 'extreme', isEs: boolean): string {
  if (tier === 'extreme') return isEs ? 'Extrema' : 'Extreme'
  if (tier === 'high') return isEs ? 'Alta' : 'High'
  if (tier === 'moderate') return isEs ? 'Media' : 'Moderate'
  return isEs ? 'Baja' : 'Low'
}

export function AnalysisWorkspace({ game, onDelete }: AnalysisWorkspaceProps) {
  const intl = useIntl()
  const { locale } = useLocale()
  const { beginActivity, updateActivity, endActivity } = useActivity()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { db, refresh, revision } = useDatabase()
  const { showToast } = useToast()
  const engineRef = useRef<StockfishEngine | null>(null)
  const maiaRef = useRef<MaiaEnginePool | null>(null)
  const humanLensStopRef = useRef(false)
  const stopRef = useRef(false)
  const [engineState, setEngineState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [humanLensBusy, setHumanLensBusy] = useState(false)
  const [humanLensStage, setHumanLensStage] = useState<'idle' | 'downloading' | 'running'>('idle')
  const [humanLensPct, setHumanLensPct] = useState(0)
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
  const [posSearchOpen, setPosSearchOpen] = useState(false)
  const [posSearchResult, setPosSearchResult] = useState<PositionSearchResult | null>(null)
  const [posSearchLoading, setPosSearchLoading] = useState(false)
  const [posSearchProgress, setPosSearchProgress] = useState<{ scanned: number; total: number } | null>(null)
  const [posSearchError, setPosSearchError] = useState<string | null>(null)
  const posSearchAbortRef = useRef<AbortController | null>(null)
  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [linkedIds, setLinkedIds] = useState<Set<string>>(new Set())
  const [activeTab, setActiveTab] = useState<'moves' | 'report' | 'compass' | 'ai'>('moves')
  const [arrowMode, setArrowMode] = useState<'top3' | 'best' | 'off'>('top3')
  const [hoveredLine, setHoveredLine] = useState<number | null>(null)
  const [previewBetter, setPreviewBetter] = useState(false)
  const [variation, setVariation] = useState<VariationExplorer | null>(null)
  const [engineMode, setEngineMode] = useState<'classic' | 'compass'>('classic')
  const [compassIntent, setCompassIntent] = useState<CompassIntent>('balanced')
  const [compassConfigOpen, setCompassConfigOpen] = useState(false)
  const [mySide, setMySide] = useState<'w' | 'b'>('w')
  const [selfMode, setSelfMode] = useState<'db' | 'manual'>('manual')
  const [selfPlayerId, setSelfPlayerId] = useState('')
  const [selfManualElo, setSelfManualElo] = useState(1500)
  const [selfManualArchetype, setSelfManualArchetype] = useState<ArchetypeId>('universal')
  const [selfManualSchool, setSelfManualSchool] = useState<ChessSchoolId>('universal')
  const [oppMode, setOppMode] = useState<'auto' | 'db' | 'manual'>('auto')
  const [oppPlayerId, setOppPlayerId] = useState('')
  const [oppManualElo, setOppManualElo] = useState(1500)
  const [oppManualArchetype, setOppManualArchetype] = useState<ArchetypeId>('universal')
  const [oppManualSchool, setOppManualSchool] = useState<ChessSchoolId>('universal')
  const [maiaStatus, setMaiaStatus] = useState<MaiaEngineStatus>('idle')
  const [maiaProgress, setMaiaProgress] = useState(0)
  const [maiaError, setMaiaError] = useState<string | null>(null)
  const [compassResult, setCompassResult] = useState<CompassEvaluationResult | null>(null)
  const [compassBusy, setCompassBusy] = useState(false)
  const [compassError, setCompassError] = useState<string | null>(null)
  const [hoveredCompassIdx, setHoveredCompassIdx] = useState<number | null>(null)
  const compassInitGameRef = useRef<string | null>(null)
  const maiaUnsubRef = useRef<(() => void) | null>(null)
  const isEs = locale.startsWith('es')
  const { focusMode, toggleFocusMode } = useFocusMode()

  const replayResult = useMemo(() => {
    try {
      return { replay: buildReplay(game.pgn), error: null as string | null }
    } catch (error) {
      return { replay: null, error: error instanceof Error ? error.message : 'Invalid PGN' }
    }
  }, [game.pgn])
  const replay = replayResult.replay
  const depth = DEPTHS[depthKey]

  const initialPlyParam = searchParams.get('ply')

  useEffect(() => {
    stopRef.current = true
    engineRef.current?.stop()
    const cached = db.getGameAnalysis(game.id)
    setAnalysis(cached?.analysis ?? null)
    setAnalysisMeta(cached ? { depth: cached.depth, analyzedAt: cached.analyzedAt } : null)
    const parsedPly = initialPlyParam !== null ? Number(initialPlyParam) : 0
    const maxPly = replay?.moves.length ?? 0
    const startPly = Number.isFinite(parsedPly) && parsedPly > 0 ? Math.min(Math.floor(parsedPly), maxPly) : 0
    setCurrentPly(startPly)
    setBoardOrientation('white')
    setEvaluation(null)
    setMasterState('idle')
    setMasterMatch(null)
    setAnalyzing(false)
    setLiveMoves([])
    setPreviewBetter(false)
    setVariation(null)
    posSearchAbortRef.current?.abort()
    setPosSearchOpen(false)
    setPosSearchResult(null)
    setPosSearchLoading(false)
    setPosSearchProgress(null)
    setPosSearchError(null)
  }, [db, game.id, initialPlyParam, replay?.moves.length])

  useEffect(() => {
    return () => {
      humanLensStopRef.current = true
      maiaUnsubRef.current?.()
      maiaUnsubRef.current = null
      maiaRef.current?.destroy()
      maiaRef.current = null
      posSearchAbortRef.current?.abort()
    }
  }, [])

  const getOrCreateMaia = (): MaiaEnginePool => {
    if (!maiaRef.current) {
      const instance = new MaiaEnginePool()
      maiaRef.current = instance
      maiaUnsubRef.current?.()
      maiaUnsubRef.current = instance.subscribe((snap: MaiaSnapshot) => {
        setMaiaStatus(snap.status)
        setMaiaProgress(snap.progress)
        setMaiaError(snap.error)
      })
      const cur = instance.getSnapshot()
      setMaiaStatus(cur.status)
      setMaiaProgress(cur.progress)
      setMaiaError(cur.error)
    }
    return maiaRef.current
  }

  const humanMoveMap = useMemo(() => {
    const map = new Map<number, HumanMoveInsight>()
    for (const m of analysis?.humanLens?.moves ?? []) {
      map.set(m.ply, m)
    }
    return map
  }, [analysis?.humanLens])

  const humanBadgeTitle = (hm: HumanMoveInsight): string => {
    const parts: string[] = []
    if (hm.tags.includes('mature')) {
      parts.push(
        isEs
          ? `Madura: 1200=${Math.round(hm.probAt1200 * 100)}% → 2450=${Math.round(hm.probAt2450 * 100)}% (${hm.maturityRatio}x)`
          : `Mature: 1200=${Math.round(hm.probAt1200 * 100)}% → 2450=${Math.round(hm.probAt2450 * 100)}% (${hm.maturityRatio}x)`
      )
    }
    if (hm.tags.includes('creative')) {
      parts.push(
        isEs
          ? `Creativa: solo ${Math.round(hm.probAt1200 * 100)}% a 1200 la ve`
          : `Creative: only ${Math.round(hm.probAt1200 * 100)}% at 1200 find it`
      )
    }
    if (hm.tags.includes('venom') && hm.practicalVenom !== null) {
      parts.push(
        isEs
          ? `Veneno práctico: +${hm.practicalVenom}% presión humana vs Stockfish`
          : `Practical venom: +${hm.practicalVenom}% human pressure vs Stockfish`
      )
    }
    if (hm.practicalVerdict) {
      const vReason = isEs ? hm.practicalReasonEs : hm.practicalReasonEn
      if (vReason) parts.push(vReason)
    }
    return parts.join(' · ')
  }

  const humanTagGlyph = (tag: HumanMoveTag) => (tag === 'mature' ? '✦' : tag === 'creative' ? '◆' : '▲')

  const ensureMaiaReady = async (maia: MaiaEnginePool): Promise<void> => {
    let downloadStarted = false
    await new Promise<void>((resolve, reject) => {
      const unsub = maia.subscribe((snap: MaiaSnapshot) => {
        if (snap.status === 'ready') {
          unsub()
          resolve()
        } else if (snap.status === 'error') {
          unsub()
          reject(new Error(snap.error || 'Maia init error'))
        } else if (snap.status === 'no-cache' && !downloadStarted) {
          downloadStarted = true
          setHumanLensStage('downloading')
          setHumanLensPct(0)
          maia.download()
        } else if (snap.status === 'downloading') {
          setHumanLensStage('downloading')
          setHumanLensPct(snap.progress)
        }
      })
      const cur = maia.getSnapshot()
      if (cur.status === 'idle' || cur.status === 'error') {
        maia.init()
      }
    })
  }

  const runHumanLensAudit = async (overrideAnalysis?: FullGameAnalysis) => {
    const targetAnalysis = overrideAnalysis ?? analysis
    if (!targetAnalysis || humanLensBusy) return
    humanLensStopRef.current = false
    setHumanLensBusy(true)
    setHumanLensStage('running')
    setHumanLensPct(0)
    try {
      const maia = getOrCreateMaia()
      await ensureMaiaReady(maia)
      if (humanLensStopRef.current) return
      setHumanLensStage('running')
      setHumanLensPct(0)
      const whiteActor = mySide === 'w' ? selfProfile : oppProfile
      const blackActor = mySide === 'b' ? selfProfile : oppProfile
      const analysisDepth = analysisMeta?.depth ?? targetAnalysis.depth ?? depth
      await db.batch(async () => {
        const lens = await analyzeGameHumanLens(maia, targetAnalysis, {
          bookPlies,
          timeControl: game.timeControl ?? 'standard',
          whiteOpponentMaiaElo: blackActor.maiaElo,
          blackOpponentMaiaElo: whiteActor.maiaElo,
          whiteOpponentBook: blackActor.bookPositionsCount > 0 ? blackActor.bookIndex : undefined,
          blackOpponentBook: whiteActor.bookPositionsCount > 0 ? whiteActor.bookIndex : undefined,
          previousLens: targetAnalysis.humanLens,
          onProgress: (done, total) => setHumanLensPct(total > 0 ? Math.round((done / total) * 100) : 0),
          onPartial: async (partial) => {
            const partialAnalysis: FullGameAnalysis = { ...targetAnalysis, humanLens: partial }
            await db.saveGameAnalysis(game.id, analysisDepth, partialAnalysis)
            setAnalysis(partialAnalysis)
          },
          shouldStop: () => humanLensStopRef.current
        })
        const updated: FullGameAnalysis = { ...targetAnalysis, humanLens: lens }
        await db.saveGameAnalysis(game.id, analysisDepth, updated)
        setAnalysis(updated)
      })
      showToast(
        isEs ? 'Compás Humano (Maia-3) guardado en SQLite.' : 'Human Compass (Maia-3) saved to SQLite.',
        'success'
      )
    } catch (error) {
      if (String((error as Error)?.message) === 'human-lens-stopped') {
        showToast(
          isEs
            ? 'Progreso de Maia-3 guardado. Puedes continuar donde quedó.'
            : 'Maia-3 progress saved. You can resume where it left off.',
          'info'
        )
      } else {
        console.error(error)
        showToast(isEs ? 'No se pudo completar el análisis Maia-3.' : 'Could not complete Maia-3 analysis.', 'error')
      }
    } finally {
      setHumanLensBusy(false)
      setHumanLensStage('idle')
      setHumanLensPct(0)
    }
  }

  const closePositionSearch = () => {
    posSearchAbortRef.current?.abort()
    setPosSearchOpen(false)
    setPosSearchLoading(false)
  }

  const runPositionSearch = async (targetFen: string) => {
    if (!targetFen) return
    posSearchAbortRef.current?.abort()
    const controller = new AbortController()
    posSearchAbortRef.current = controller
    setPosSearchOpen(true)
    setPosSearchLoading(true)
    setPosSearchError(null)
    setPosSearchResult(null)
    await paintFrame()
    if (controller.signal.aborted) return
    const allGames = db.listGames('', 50000)
    setPosSearchProgress({ scanned: 0, total: allGames.length })
    try {
      const result = await searchGamesByPositionAsync(targetFen, allGames, following, {
        batchSize: 25,
        signal: controller.signal,
        onProgress: (scanned, total) => setPosSearchProgress({ scanned, total })
      })
      if (!controller.signal.aborted) {
        setPosSearchResult(result)
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setPosSearchError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (posSearchAbortRef.current === controller) {
        posSearchAbortRef.current = null
        setPosSearchLoading(false)
      }
    }
  }

  useEffect(() => {
    setPreviewBetter(false)
    setVariation(null)
    setHoveredLine(null)
    setHoveredCompassIdx(null)
    setCompassResult(null)
  }, [currentPly])

  useEffect(() => {
    setFollowing(db.listFollowing())
    setLinkedIds(db.linkedPlayerIds(game.id))
  }, [db, game.id, revision])

  const bookPlies = useMemo(() => (replay ? getBookPlyCount(replay.moves.map((m) => m.san)) : 0), [replay])
  const detectedOpening = useMemo(
    () =>
      analysis?.opening ??
      (replay
        ? detectOpening(
            replay.moves.map((m) => m.san),
            replay.headers
          )
        : null),
    [analysis, replay]
  )

  const currentFen = replay?.positions[currentPly] ?? ''
  const currentMove = currentPly > 0 ? replay?.moves[currentPly - 1] : null
  const currentMoveAnalysis = currentPly > 0 ? analysis?.moves[currentPly - 1] : null
  const currentHumanInsight = currentPly > 0 ? (humanMoveMap.get(currentPly) ?? null) : null
  const currentCategory: DisplayMoveCategory | null = currentMoveAnalysis
    ? getDisplayMoveCategory(currentMoveAnalysis, bookPlies)
    : currentPly > 0 && currentPly <= bookPlies
      ? 'book'
      : null

  const boardFen = variation
    ? (variation.fens[variation.step] ?? currentFen)
    : previewBetter && currentMoveAnalysis
      ? currentMoveAnalysis.fenBefore
      : currentFen
  const material = useMemo(() => materialFromFen(boardFen), [boardFen])

  const boardAnnotation =
    !variation &&
    !previewBetter &&
    currentCategory &&
    currentCategory !== 'good' &&
    currentCategory !== 'unknown' &&
    currentMove
      ? {
          square: currentMove.to,
          glyph: DISPLAY_MOVE_GLYPH[currentCategory],
          tone: currentCategory
        }
      : null

  const shownEvaluation = evaluation?.fen === currentFen ? evaluation.data : null
  const lastEvaluatedScore = evaluation ? evaluationWhite(evaluation.data, evaluation.fen) : 0
  const whiteScore = shownEvaluation && currentFen ? evaluationWhite(shownEvaluation, currentFen) : lastEvaluatedScore
  const engineLines = shownEvaluation?.lines.slice(0, 3) ?? []
  const bestMove = null

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (variation) return []
    if (previewBetter && currentMoveAnalysis) {
      const list: BoardArrow[] = []
      if (currentMoveAnalysis.uci.length >= 4) {
        list.push({
          from: currentMoveAnalysis.uci.slice(0, 2),
          to: currentMoveAnalysis.uci.slice(2, 4),
          color: '#c9433b',
          opacity: 0.72,
          width: 14
        })
      }
      if (currentMoveAnalysis.bestMoveUci && currentMoveAnalysis.bestMoveUci.length >= 4) {
        list.push({
          from: currentMoveAnalysis.bestMoveUci.slice(0, 2),
          to: currentMoveAnalysis.bestMoveUci.slice(2, 4),
          color: '#2e9d68',
          opacity: 0.94,
          width: 19,
          label: '★'
        })
      }
      return list
    }
    if (arrowMode === 'off') return []
    const compassArrowsSource =
      engineMode === 'compass' && compassResult?.fen === currentFen ? compassResult.candidates : null
    if (compassArrowsSource && compassArrowsSource.length > 0) {
      const topList = arrowMode === 'best' ? compassArrowsSource.slice(0, 1) : compassArrowsSource.slice(0, 3)
      const compassPalette = [
        { color: '#2e9d68', width: 19, opacity: 0.9, label: '1' },
        { color: '#2f80ed', width: 14, opacity: 0.68, label: '2' },
        { color: '#d49b2a', width: 12, opacity: 0.56, label: '3' }
      ]
      return topList.map((cand, idx) => {
        const style = compassPalette[idx] ?? compassPalette[2]
        const isHovered = hoveredCompassIdx === idx
        const dimmed = hoveredCompassIdx !== null && !isHovered
        return {
          from: cand.from,
          to: cand.to,
          color: style.color,
          width: isHovered ? style.width + 3 : style.width,
          opacity: isHovered ? 0.98 : dimmed ? 0.22 : style.opacity,
          label: arrowMode === 'top3' ? style.label : undefined
        }
      })
    }
    const linesToDraw = arrowMode === 'best' ? engineLines.slice(0, 1) : engineLines.slice(0, 3)
    const palette = [
      { color: '#2e9d68', width: 18, opacity: 0.88, label: '1' },
      { color: '#2f80ed', width: 14, opacity: 0.68, label: '2' },
      { color: '#d49b2a', width: 12, opacity: 0.56, label: '3' }
    ]
    const arrows: BoardArrow[] = []
    linesToDraw.forEach((line: EngineLine, idx: number) => {
      const uci = line.pv[0]
      if (!uci || uci.length < 4) return
      const style = palette[idx] ?? palette[2]
      const isHovered = hoveredLine === idx
      const dimmed = hoveredLine !== null && !isHovered
      arrows.push({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        color: style.color,
        width: isHovered ? style.width + 3 : style.width,
        opacity: isHovered ? 0.98 : dimmed ? 0.22 : style.opacity,
        label: arrowMode === 'top3' ? style.label : undefined
      })
    })
    return arrows
  }, [
    variation,
    previewBetter,
    currentMoveAnalysis,
    arrowMode,
    engineLines,
    hoveredLine,
    engineMode,
    compassResult,
    currentFen,
    hoveredCompassIdx
  ])

  const chessisCounts = useMemo(() => {
    const empty = () => ({
      brilliant: 0,
      great: 0,
      book: 0,
      best: 0,
      good: 0,
      inaccuracy: 0,
      mistake: 0,
      blunder: 0
    })
    const w = empty()
    const b = empty()
    if (!analysis) return { w, b }
    for (const m of analysis.moves) {
      const cat = getDisplayMoveCategory(m, bookPlies)
      if (cat === 'unknown') continue
      if (m.color === 'w') w[cat] += 1
      else b[cat] += 1
    }
    return { w, b }
  }, [analysis, bookPlies])

  const criticalPlies = useMemo(() => {
    if (!analysis) return []
    return analysis.moves
      .filter((m) => {
        const cat = getDisplayMoveCategory(m, bookPlies)
        return cat === 'blunder' || cat === 'mistake' || cat === 'brilliant'
      })
      .map((m) => m.ply)
  }, [analysis, bookPlies])

  const jumpToCritical = (dir: -1 | 1) => {
    if (!criticalPlies.length) return
    if (dir === 1) {
      const next = criticalPlies.find((p) => p > currentPly)
      if (next !== undefined) setCurrentPly(next)
    } else {
      const prev = [...criticalPlies].reverse().find((p) => p < currentPly)
      if (prev !== undefined) setCurrentPly(prev)
    }
  }
  const advantageSide =
    !shownEvaluation || evalBusy ? null : whiteScore > 30 ? 'white' : whiteScore < -30 ? 'black' : 'level'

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

  const targetMultiPv = engineMode === 'compass' ? 6 : 3

  useEffect(() => {
    if (engineState !== 'ready' || !currentFen) return
    let active = true
    setEvalBusy(true)
    const timer = window.setTimeout(() => {
      engineRef.current
        ?.evaluate(currentFen, depth, targetMultiPv)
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
  }, [engineState, currentFen, depth, targetMultiPv])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!replay || analyzing) return
      const target = event.target as HTMLElement | null
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable
      ) {
        return
      }
      if (event.key === 'ArrowLeft') setCurrentPly((value) => Math.max(0, value - 1))
      if (event.key === 'ArrowRight') setCurrentPly((value) => Math.min(replay.moves.length, value + 1))
      if (event.key === 'Home') setCurrentPly(0)
      if (event.key === 'End') setCurrentPly(replay.moves.length)
      if (event.key.toLowerCase() === 'f') {
        setBoardOrientation((value) => (value === 'white' ? 'black' : 'white'))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [replay, analyzing])

  const copyPgn = async () => {
    try {
      await navigator.clipboard.writeText(game.pgn)
      showToast(intl.formatMessage({ id: 'common.copied' }), 'success')
    } catch {
      showToast(intl.formatMessage({ id: 'common.error' }), 'error')
    }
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

  const executeStockfishAnalysis = async (): Promise<FullGameAnalysis | null> => {
    if (!replay || !engineRef.current) return null
    setAnalyzing(true)
    setAnalysisStartedAt(Date.now())
    setAnalysis(null)
    stopRef.current = false
    setProgress({ current: 0, total: replay.positions.length })
    setLiveMoves([])
    const actId = `analyze-game-${game.id}`
    beginActivity(actId, {
      label: `Stockfish: ${game.white} vs ${game.black}`,
      detail: `0 / ${replay.positions.length}`,
      percent: 0,
      onCancel: stopAnalysis
    })
    try {
      const result = await analyzeFullGame(
        engineRef.current,
        replay,
        depth,
        (current, total) => {
          setProgress({ current, total })
          updateActivity(actId, {
            detail: `${current} / ${total}`,
            percent: total > 0 ? Math.round((current / total) * 100) : 0
          })
        },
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
      return result
    } catch (error) {
      if (String((error as Error)?.message) !== 'analysis-stopped') {
        console.error(error)
        showToast(intl.formatMessage({ id: 'errors.engineFailed' }), 'error')
      }
      return null
    } finally {
      endActivity(actId)
      setAnalyzing(false)
    }
  }

  const runAnalysis = () => {
    void executeStockfishAnalysis()
  }

  const runFullCompassGameAnalysis = async () => {
    if (analysis) {
      await runHumanLensAudit(analysis)
      return
    }
    const sf = await executeStockfishAnalysis()
    if (sf && !stopRef.current) {
      await runHumanLensAudit(sf)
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

  const linkedPlayers = following.filter((player) => linkedIds.has(player.id))
  const whiteFollowed = useMemo(
    () =>
      linkedPlayers.find((p) => detectPlayerSide(p, game) === 'w') ??
      following.find((p) => detectPlayerSide(p, game) === 'w') ??
      null,
    [linkedPlayers, following, game]
  )
  const blackFollowed = useMemo(
    () =>
      linkedPlayers.find((p) => detectPlayerSide(p, game) === 'b') ??
      following.find((p) => detectPlayerSide(p, game) === 'b') ??
      null,
    [linkedPlayers, following, game]
  )

  // Smart default actor setup once per game (runs again if game changes)
  useEffect(() => {
    if (compassInitGameRef.current === game.id) return
    compassInitGameRef.current = game.id

    const whiteEloHdr = parsePgnElo(replay?.headers.WhiteElo)
    const blackEloHdr = parsePgnElo(replay?.headers.BlackElo)

    const findDbMatchByName = (name: string): string | null => {
      const target = normalizeName(name)
      if (!target) return null
      const rows = db.searchPlayers(name, { limit: 12 })
      const exact = rows.find((r) => r.normalizedName === target && (r.gamesCount > 0 || r.rating !== null))
      return exact?.id ?? null
    }

    const whiteDbId = whiteFollowed?.id ?? findDbMatchByName(game.white)
    const blackDbId = blackFollowed?.id ?? findDbMatchByName(game.black)

    const defaultMySide: 'w' | 'b' = blackFollowed && !whiteFollowed ? 'b' : 'w'
    setMySide(defaultMySide)

    const selfDbId = defaultMySide === 'w' ? whiteDbId : blackDbId
    const selfEloHdr = defaultMySide === 'w' ? whiteEloHdr : blackEloHdr
    const oppDbId = defaultMySide === 'w' ? blackDbId : whiteDbId
    const oppEloHdr = defaultMySide === 'w' ? blackEloHdr : whiteEloHdr

    if (selfDbId) {
      setSelfMode('db')
      setSelfPlayerId(selfDbId)
    } else {
      setSelfMode('manual')
      setSelfPlayerId('')
    }
    setSelfManualElo(selfEloHdr ?? 1500)

    if (oppDbId) {
      setOppMode('db')
      setOppPlayerId(oppDbId)
    } else if (oppEloHdr) {
      setOppMode('manual')
      setOppPlayerId('')
    } else {
      setOppMode('auto')
      setOppPlayerId('')
    }
    setOppManualElo(oppEloHdr ?? selfEloHdr ?? 1500)
    setCompassResult(null)
    setCompassError(null)
  }, [
    db,
    game.id,
    game.white,
    game.black,
    replay?.headers.WhiteElo,
    replay?.headers.BlackElo,
    whiteFollowed,
    blackFollowed
  ])

  const loadDbActorProfile = (playerId: string, colorFilter: 'all' | 'w' | 'b'): CompassActorProfile | null => {
    if (!playerId) return null
    const record = db.getPlayerRecord(playerId)
    if (!record) return null
    const followedPlayer: FollowedPlayer = following.find((f) => f.id === playerId) ?? {
      id: record.id,
      fideId: record.fideId,
      name: record.name,
      normalizedName: record.normalizedName,
      federation: record.federation,
      title: record.title,
      sex: record.sex,
      birthYear: record.birthYear,
      club: record.club,
      note: null,
      followedAt: record.followedAt ?? '',
      tournamentsCount: record.tournamentsCount,
      averageScore: null,
      averageScorePercent: record.averageScorePercent,
      latestTournament: record.latestTournament
    }
    const games = db.gamesForPlayer(playerId)
    const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
    const fide = db.getPlayerFideProfile(playerId)
    return buildCompassActorFromDbPlayer({
      player: followedPlayer,
      games,
      analyses,
      fide,
      colorFilter,
      timeControl: game.timeControl ?? 'standard'
    })
  }

  const selfProfile = useMemo<CompassActorProfile>(() => {
    if (selfMode === 'db' && selfPlayerId) {
      const built = loadDbActorProfile(selfPlayerId, 'all')
      if (built) return built
    }
    return buildManualCompassActor({
      name: mySide === 'w' ? game.white : game.black,
      targetOtbElo: selfManualElo,
      archetype: selfManualArchetype,
      school: selfManualSchool,
      timeControl: game.timeControl ?? 'standard'
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    db,
    revision,
    selfMode,
    selfPlayerId,
    selfManualElo,
    selfManualArchetype,
    selfManualSchool,
    mySide,
    game.white,
    game.black,
    game.timeControl,
    following
  ])

  const oppProfile = useMemo<CompassActorProfile>(() => {
    const oppColor: 'w' | 'b' = mySide === 'w' ? 'b' : 'w'
    if (oppMode === 'db' && oppPlayerId) {
      const built = loadDbActorProfile(oppPlayerId, oppColor)
      if (built) return built
    }
    if (oppMode === 'manual') {
      return buildManualCompassActor({
        name: oppColor === 'w' ? game.white : game.black,
        targetOtbElo: oppManualElo,
        archetype: oppManualArchetype,
        school: oppManualSchool,
        timeControl: game.timeControl ?? 'standard'
      })
    }
    return buildManualCompassActor({
      name: isEs ? `Rival ~${selfProfile.targetOtbElo}` : `Opponent ~${selfProfile.targetOtbElo}`,
      targetOtbElo: selfProfile.targetOtbElo,
      archetype: 'universal',
      school: 'universal',
      timeControl: game.timeControl ?? 'standard'
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    db,
    revision,
    oppMode,
    oppPlayerId,
    oppManualElo,
    oppManualArchetype,
    oppManualSchool,
    mySide,
    game.white,
    game.black,
    game.timeControl,
    selfProfile.targetOtbElo,
    isEs,
    following
  ])

  // Check local IndexedDB Maia-3 cache whenever user enters Compass mode (never auto-downloads)
  useEffect(() => {
    if (engineMode !== 'compass') return
    const maia = getOrCreateMaia()
    const snap = maia.getSnapshot()
    if (snap.status === 'idle') {
      maia.init()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineMode])

  // Compute live Human Compass ranking once Stockfish MultiPV 6 and Maia-3 are ready
  useEffect(() => {
    if (engineMode !== 'compass' || maiaStatus !== 'ready' || !shownEvaluation || !currentFen || evalBusy) {
      return
    }
    let active = true
    setCompassBusy(true)
    setCompassError(null)
    const turn: 'w' | 'b' = currentFen.split(' ')[1] === 'b' ? 'b' : 'w'
    const mover = turn === mySide ? selfProfile : oppProfile
    const defender = turn === mySide ? oppProfile : selfProfile
    const maia = getOrCreateMaia()
    evaluateHumanCompassPosition({
      fen: currentFen,
      ply: currentPly,
      sfEvaluation: shownEvaluation,
      maia,
      moverProfile: mover,
      defenderProfile: defender,
      intent: compassIntent
    })
      .then((res) => {
        if (active) setCompassResult(res)
      })
      .catch((err) => {
        if (active) {
          console.error(err)
          setCompassError(err instanceof Error ? err.message : String(err))
        }
      })
      .finally(() => {
        if (active) setCompassBusy(false)
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    engineMode,
    maiaStatus,
    shownEvaluation,
    currentFen,
    currentPly,
    evalBusy,
    mySide,
    selfProfile,
    oppProfile,
    compassIntent
  ])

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

  const compassGameReport = useMemo<CompassGameReport | null>(() => {
    if (!analysis || !analysis.humanLens) return null
    return buildCompassGameReport({
      analysis,
      humanLens: analysis.humanLens,
      gameResult: game.result,
      whiteName: game.white,
      blackName: game.black
    })
  }, [analysis, game.result, game.white, game.black])

  const renderCompassMatchupControls = () => (
    <>
      <div className="compass-toolbar">
        <div className="compass-matchup">
          <span className="compass-matchup__pill">
            {mySide === 'w' ? '♔' : '♚'} <strong>{selfProfile.name.split(',')[0]}</strong>{' '}
            <small>{selfProfile.targetOtbElo}</small>
          </span>
          <button
            type="button"
            className="compass-swap-btn"
            onClick={() => setMySide((s) => (s === 'w' ? 'b' : 'w'))}
            title={isEs ? 'Invertir mis colores' : 'Swap my side'}
          >
            <ArrowLeftRight size={12} />
          </button>
          <span className="compass-matchup__pill">
            {mySide === 'w' ? '♚' : '♔'} <strong>{oppProfile.name.split(',')[0]}</strong>{' '}
            <small>{oppProfile.targetOtbElo}</small>
          </span>
        </div>
        <button
          type="button"
          className={cx('button button--outline button--xs', compassConfigOpen && 'is-arrow-active')}
          onClick={() => setCompassConfigOpen((v) => !v)}
        >
          <SlidersHorizontal size={12} /> {isEs ? 'Configurar' : 'Configure'}
        </button>
      </div>

      {compassConfigOpen ? (
        <div className="compass-config-drawer">
          <div className="compass-config-col">
            <div className="compass-config-col__head">
              <strong>
                {isEs ? 'Yo' : 'Me'} ({mySide === 'w' ? '♔' : '♚'})
              </strong>
              <select value={selfMode} onChange={(e) => setSelfMode(e.target.value as 'db' | 'manual')}>
                <option value="db">{isEs ? 'Jugador BD' : 'DB Player'}</option>
                <option value="manual">{isEs ? 'Manual' : 'Manual'}</option>
              </select>
            </div>
            {selfMode === 'db' ? (
              <PlayerPicker
                value={selfPlayerId}
                onChange={setSelfPlayerId}
                followed={following}
                excludeId={oppMode === 'db' ? oppPlayerId : undefined}
                size="sm"
                placeholder={isEs ? 'Elegir jugador…' : 'Pick player…'}
              />
            ) : (
              <div className="compass-manual-grid">
                <label>
                  <span>Elo OTB</span>
                  <input
                    type="number"
                    min={650}
                    max={2600}
                    step={25}
                    value={selfManualElo}
                    onChange={(e) => setSelfManualElo(Number(e.target.value) || 1500)}
                  />
                </label>
                <label>
                  <span>{isEs ? 'Arquetipo' : 'Archetype'}</span>
                  <select
                    value={selfManualArchetype}
                    onChange={(e) => setSelfManualArchetype(e.target.value as ArchetypeId)}
                  >
                    {ARCHETYPE_OPTIONS.map((id) => (
                      <option key={id} value={id}>
                        {isEs ? ARCHETYPE_LABELS[id].es : ARCHETYPE_LABELS[id].en}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{isEs ? 'Escuela' : 'School'}</span>
                  <select
                    value={selfManualSchool}
                    onChange={(e) => setSelfManualSchool(e.target.value as ChessSchoolId)}
                  >
                    {SCHOOL_OPTIONS.map((id) => (
                      <option key={id} value={id}>
                        {isEs ? CHESS_SCHOOL_INFO[id].es : CHESS_SCHOOL_INFO[id].en}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <small className="compass-actor-meta">
              {isEs ? 'Techo' : 'Ceil'} {selfProfile.ceilingOtbElo} · Maia {selfProfile.maiaElo}
              {selfProfile.needsConversionBrake ? (isEs ? ' · 🛑 Freno auto' : ' · 🛑 Auto-brake') : ''}
            </small>
          </div>

          <div className="compass-config-col">
            <div className="compass-config-col__head">
              <strong>
                {isEs ? 'Rival' : 'Opponent'} ({mySide === 'w' ? '♚' : '♔'})
              </strong>
              <select value={oppMode} onChange={(e) => setOppMode(e.target.value as 'auto' | 'db' | 'manual')}>
                <option value="auto">{isEs ? 'Espejo Elo' : 'Mirror Elo'}</option>
                <option value="db">{isEs ? 'Jugador BD' : 'DB Player'}</option>
                <option value="manual">{isEs ? 'Manual' : 'Manual'}</option>
              </select>
            </div>
            {oppMode === 'db' ? (
              <PlayerPicker
                value={oppPlayerId}
                onChange={setOppPlayerId}
                followed={following}
                excludeId={selfMode === 'db' ? selfPlayerId : undefined}
                size="sm"
                placeholder={isEs ? 'Elegir rival…' : 'Pick opponent…'}
              />
            ) : oppMode === 'manual' ? (
              <div className="compass-manual-grid">
                <label>
                  <span>Elo OTB</span>
                  <input
                    type="number"
                    min={650}
                    max={2600}
                    step={25}
                    value={oppManualElo}
                    onChange={(e) => setOppManualElo(Number(e.target.value) || 1500)}
                  />
                </label>
                <label>
                  <span>{isEs ? 'Arquetipo' : 'Archetype'}</span>
                  <select
                    value={oppManualArchetype}
                    onChange={(e) => setOppManualArchetype(e.target.value as ArchetypeId)}
                  >
                    {ARCHETYPE_OPTIONS.map((id) => (
                      <option key={id} value={id}>
                        {isEs ? ARCHETYPE_LABELS[id].es : ARCHETYPE_LABELS[id].en}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{isEs ? 'Escuela' : 'School'}</span>
                  <select value={oppManualSchool} onChange={(e) => setOppManualSchool(e.target.value as ChessSchoolId)}>
                    {SCHOOL_OPTIONS.map((id) => (
                      <option key={id} value={id}>
                        {isEs ? CHESS_SCHOOL_INFO[id].es : CHESS_SCHOOL_INFO[id].en}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : (
              <p className="compass-mirror-note">
                {isEs
                  ? `Usa Elo ${selfProfile.targetOtbElo} equilibrado como referencia.`
                  : `Uses balanced Elo ${selfProfile.targetOtbElo} as reference.`}
              </p>
            )}
            <small className="compass-actor-meta">
              Maia {oppProfile.maiaElo}
              {oppProfile.bookPositionsCount > 0
                ? isEs
                  ? ` · ${oppProfile.bookPositionsCount} pos. libro`
                  : ` · ${oppProfile.bookPositionsCount} book pos.`
                : ''}
            </small>
          </div>
        </div>
      ) : null}
    </>
  )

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

  const currentMoveLabel = currentMove
    ? `${Math.ceil(currentPly / 2)}${currentMove.color === 'w' ? '.' : '…'} ${currentMove.san}`
    : null

  return (
    <div className="analysis-workspace">
      <header className="game-header game-header--compact">
        <div className="game-header__info">
          <span className="kicker">
            {game.event ?? intl.formatMessage({ id: 'analysis.title' })} ·{' '}
            {game.date ? formatDate(game.date, locale) : '—'}
          </span>
          <h1>
            {whiteFollowed ? (
              <Link
                to={`/following/${whiteFollowed.id}`}
                className="player-inline-link"
                title={
                  locale.startsWith('es')
                    ? `Ver perfil de ${whiteFollowed.name}`
                    : `Open profile: ${whiteFollowed.name}`
                }
              >
                {game.white}
              </Link>
            ) : (
              game.white
            )}{' '}
            <span className="vs">vs</span>{' '}
            {blackFollowed ? (
              <Link
                to={`/following/${blackFollowed.id}`}
                className="player-inline-link"
                title={
                  locale.startsWith('es')
                    ? `Ver perfil de ${blackFollowed.name}`
                    : `Open profile: ${blackFollowed.name}`
                }
              >
                {game.black}
              </Link>
            ) : (
              game.black
            )}
          </h1>
          <div className="meta-row">
            <span className="soft-badge">{game.result}</span>
            {displayRound ? (
              <span>
                {intl.formatMessage({ id: 'analysis.round' })} {displayRound}
              </span>
            ) : null}
            {detectedOpening ? (
              <span title={detectedOpening.name}>
                {detectedOpening.eco} · {detectedOpening.name}
              </span>
            ) : null}
            <span>
              {game.source === 'lichess'
                ? 'Lichess'
                : game.source === 'demo-public-domain'
                  ? intl.formatMessage({ id: 'analysis.publicDomain' })
                  : 'PGN'}
            </span>
            {linkedPlayers.length ? (
              <span>
                {intl.formatMessage({ id: 'analysis.linkedPlayers' })}:{' '}
                {linkedPlayers.map((p, idx) => (
                  <span key={p.id}>
                    {idx > 0 ? ', ' : ''}
                    <Link to={`/following/${p.id}`} className="player-inline-link">
                      {p.name}
                    </Link>
                  </span>
                ))}
              </span>
            ) : null}
          </div>
        </div>
        <div className="game-header__actions">
          <FocusModeButton active={focusMode} onToggle={toggleFocusMode} isEs={isEs} />
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={() => {
              const targetFen = boardFen || currentFen
              if (!targetFen) return
              void runPositionSearch(targetFen)
            }}
            title={
              isEs
                ? 'Buscar esta posición exacta (por transposiciones) en toda tu base SQLite'
                : 'Search this exact position (with transpositions) across your local SQLite database'
            }
          >
            <Search size={14} />
            {isEs ? 'Buscar posición' : 'Find position'}
          </button>
          <details className="action-menu">
            <summary className="button button--outline button--sm">
              {isEs ? 'Más' : 'More'} <ChevronDown size={14} />
            </summary>
            <div className="action-menu__list">
              <button
                type="button"
                className="action-menu__item"
                onClick={(e) => {
                  e.currentTarget.closest('details')?.removeAttribute('open')
                  setLinkOpen(true)
                }}
              >
                <Link2 size={14} />
                {linkedIds.size
                  ? `${intl.formatMessage({ id: 'analysis.linkedPlayers' })} (${linkedIds.size})`
                  : intl.formatMessage({ id: 'analysis.linkPlayer' })}
              </button>
              {game.lichessUrl || game.lichessId ? (
                <a
                  className="action-menu__item"
                  href={game.lichessUrl ?? `https://lichess.org/${game.lichessId}`}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.currentTarget.closest('details')?.removeAttribute('open')}
                >
                  <ExternalLink size={14} />
                  {intl.formatMessage({ id: 'analysis.openLichess' })}
                </a>
              ) : null}
              <button
                type="button"
                className="action-menu__item"
                onClick={(e) => {
                  e.currentTarget.closest('details')?.removeAttribute('open')
                  void copyPgn()
                }}
              >
                <Clipboard size={14} />
                {intl.formatMessage({ id: 'analysis.copyPgn' })}
              </button>
              <button
                type="button"
                className="action-menu__item"
                onClick={(e) => {
                  e.currentTarget.closest('details')?.removeAttribute('open')
                  downloadPgn()
                }}
              >
                <Download size={14} />
                {intl.formatMessage({ id: 'analysis.downloadPgn' })}
              </button>
              <button
                type="button"
                className="action-menu__item action-menu__item--danger"
                onClick={(e) => {
                  e.currentTarget.closest('details')?.removeAttribute('open')
                  onDelete()
                }}
              >
                <Trash2 size={14} />
                {intl.formatMessage({ id: 'analysis.deleteGame' })}
              </button>
            </div>
          </details>
        </div>
      </header>

      <div className="analysis-layout">
        <section className="board-column">
          {(() => {
            const whiteElo = replay.headers.WhiteElo && replay.headers.WhiteElo !== '?' ? replay.headers.WhiteElo : null
            const blackElo = replay.headers.BlackElo && replay.headers.BlackElo !== '?' ? replay.headers.BlackElo : null
            const whiteTitle =
              replay.headers.WhiteTitle && replay.headers.WhiteTitle !== '?' ? replay.headers.WhiteTitle : null
            const blackTitle =
              replay.headers.BlackTitle && replay.headers.BlackTitle !== '?' ? replay.headers.BlackTitle : null
            const whiteSide = {
              color: 'w' as const,
              name: game.white,
              elo: whiteElo,
              title: whiteTitle,
              followedId: whiteFollowed?.id ?? null
            }
            const blackSide = {
              color: 'b' as const,
              name: game.black,
              elo: blackElo,
              title: blackTitle,
              followedId: blackFollowed?.id ?? null
            }
            const topPlayer = boardOrientation === 'white' ? blackSide : whiteSide
            const bottomPlayer = boardOrientation === 'white' ? whiteSide : blackSide
            const renderPlayerBar = (
              p: {
                color: 'w' | 'b'
                name: string
                elo: string | null
                title: string | null
                followedId: string | null
              },
              position: 'top' | 'bottom'
            ) => (
              <div className={`board-player-bar board-player-bar--${position}`}>
                <span
                  className={`game-side-dot ${p.color === 'b' ? 'game-side-dot--black' : 'game-side-dot--white'}`}
                />
                {p.title ? <span className="title-badge">{p.title}</span> : null}
                {p.followedId ? (
                  <Link to={`/following/${p.followedId}`} className="board-player-bar__name player-inline-link">
                    <strong>{p.name}</strong>
                  </Link>
                ) : (
                  <strong className="board-player-bar__name">{p.name}</strong>
                )}
                <MaterialAdvantage material={material} side={p.color} isEs={isEs} compact />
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
                    fen={boardFen}
                    lastMove={
                      variation ? (variation.moves[variation.step - 1] ?? null) : previewBetter ? null : lastMove
                    }
                    bestMove={bestMove}
                    arrows={boardArrows}
                    annotation={boardAnnotation}
                    orientation={boardOrientation}
                    onOrientationChange={setBoardOrientation}
                  />
                  <button
                    type="button"
                    className="board-nav-arrow board-nav-arrow--prev"
                    onClick={() => setCurrentPly((value) => Math.max(0, value - 1))}
                    disabled={currentPly === 0}
                    aria-label={isEs ? 'Jugada anterior' : 'Previous move'}
                    title={isEs ? 'Jugada anterior' : 'Previous move'}
                  >
                    <ChevronLeft size={22} />
                  </button>
                  <button
                    type="button"
                    className="board-nav-arrow board-nav-arrow--next"
                    onClick={() => setCurrentPly((value) => Math.min(replay.moves.length, value + 1))}
                    disabled={currentPly >= replay.moves.length}
                    aria-label={isEs ? 'Jugada siguiente' : 'Next move'}
                    title={isEs ? 'Jugada siguiente' : 'Next move'}
                  >
                    <ChevronRight size={22} />
                  </button>
                </div>
                {renderPlayerBar(bottomPlayer, 'bottom')}
                {variation ? (
                  <div className="variation-banner">
                    <div className="variation-banner__head">
                      <span>
                        <GitBranch size={14} />{' '}
                        <strong>{isEs ? 'Explorando variante del motor' : 'Exploring engine line'}</strong>{' '}
                        <span className="ai-badge ai-badge--ok">{variation.evalLabel}</span>
                      </span>
                      <div className="variation-banner__nav">
                        <button
                          type="button"
                          className="button button--outline button--sm"
                          onClick={() => setVariation((v) => (v ? { ...v, step: Math.max(0, v.step - 1) } : null))}
                          disabled={variation.step === 0}
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <button
                          type="button"
                          className="button button--outline button--sm"
                          onClick={() =>
                            setVariation((v) => (v ? { ...v, step: Math.min(v.sans.length, v.step + 1) } : null))
                          }
                          disabled={variation.step >= variation.sans.length}
                        >
                          <ChevronRight size={14} />
                        </button>
                        <button
                          type="button"
                          className="button button--primary button--sm"
                          onClick={() => setVariation(null)}
                        >
                          <RotateCcw size={13} /> {isEs ? 'Volver' : 'Back'}
                        </button>
                      </div>
                    </div>
                    <div className="variation-banner__moves">
                      {variation.sans.map((san, idx) => (
                        <button
                          key={`${idx}-${san}`}
                          type="button"
                          className={cx('prep-move-chip', variation.step === idx + 1 && 'is-active')}
                          onClick={() => setVariation((v) => (v ? { ...v, step: idx + 1 } : null))}
                        >
                          {san}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            )
          })()}

          <div className="move-controls">
            <button className="icon-button" onClick={() => setCurrentPly(0)} aria-label="First move" title="Home">
              <ChevronFirst size={17} />
            </button>
            <button
              className="icon-button"
              onClick={() => setCurrentPly((value) => Math.max(0, value - 1))}
              aria-label="Previous move"
              title="←"
            >
              <ChevronLeft size={17} />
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
              <ChevronRight size={17} />
            </button>
            <button
              className="icon-button"
              onClick={() => setCurrentPly(replay.moves.length)}
              aria-label="Last move"
              title="End"
            >
              <ChevronLast size={17} />
            </button>
            {criticalPlies.length > 0 ? (
              <>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => jumpToCritical(-1)}
                  title={isEs ? 'Momento crítico anterior' : 'Previous critical moment'}
                >
                  ← {isEs ? 'Clave' : 'Key'}
                </button>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => jumpToCritical(1)}
                  title={isEs ? 'Siguiente momento crítico' : 'Next critical moment'}
                >
                  {isEs ? 'Clave' : 'Key'} →
                </button>
              </>
            ) : null}
            <button
              type="button"
              className={cx('button button--outline button--sm', arrowMode !== 'off' && 'is-arrow-active')}
              onClick={() => setArrowMode((m) => (m === 'top3' ? 'best' : m === 'best' ? 'off' : 'top3'))}
              title={isEs ? 'Flechas de mejores líneas en el tablero' : 'Best-line arrows on board'}
            >
              {arrowMode === 'top3'
                ? isEs
                  ? 'Flechas: Top 3'
                  : 'Arrows: Top 3'
                : arrowMode === 'best'
                  ? isEs
                    ? 'Flechas: #1'
                    : 'Arrows: #1'
                  : isEs
                    ? 'Flechas: Off'
                    : 'Arrows: Off'}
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

          {detectedOpening ? (
            <div className="opening-banner">
              <BookOpen size={14} />
              <span className="opening-banner__eco">{detectedOpening.eco}</span>
              <strong>{detectedOpening.name}</strong>
              {bookPlies > 0 ? (
                <span className="opening-banner__book">
                  {isEs
                    ? `Libro hasta jug. ${Math.ceil(bookPlies / 2)}`
                    : `Book through move ${Math.ceil(bookPlies / 2)}`}
                </span>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="analysis-panel">
          {/* Compact Stockfish Command Strip */}
          <div className="analysis-command-strip">
            <div className="analysis-command-strip__status">
              <span className={`engine-dot engine-dot--${engineState}`} />
              <div>
                <strong>Stockfish WASM</strong>
                {analysisMeta ? (
                  <small className="analysis-cache-note">
                    <Database size={12} />
                    {intl.formatMessage({ id: 'analysis.cachedAnalysis' }, { depth: analysisMeta.depth })}
                  </small>
                ) : (
                  <small>
                    {engineState === 'ready'
                      ? intl.formatMessage({ id: 'analysis.engineReady' })
                      : engineState === 'error'
                        ? intl.formatMessage({ id: 'analysis.engineError' })
                        : intl.formatMessage({ id: 'analysis.engineLoading' })}
                  </small>
                )}
              </div>
            </div>
            <div className="analysis-command-strip__actions">
              <label className="depth-select">
                <span>{intl.formatMessage({ id: 'analysis.depth' })}</span>
                <select value={depthKey} onChange={(event) => setDepthKey(event.target.value as keyof typeof DEPTHS)}>
                  <option value="quick">{intl.formatMessage({ id: 'analysis.quick' })} · 8</option>
                  <option value="standard">{intl.formatMessage({ id: 'analysis.standard' })} · 12</option>
                  <option value="deep">{intl.formatMessage({ id: 'analysis.deep' })} · 16</option>
                </select>
              </label>
              {analyzing ? (
                <>
                  <span className="progress-label">
                    {progress.current}/{progress.total}
                  </span>
                  <button className="button button--outline button--sm" onClick={stopAnalysis}>
                    <Square size={13} /> {intl.formatMessage({ id: 'analysis.stop' })}
                  </button>
                </>
              ) : (
                <button
                  className="button button--primary button--sm"
                  onClick={runAnalysis}
                  disabled={engineState !== 'ready'}
                >
                  <Zap size={14} />
                  {intl.formatMessage({ id: analysisMeta ? 'analysis.analyzeAgain' : 'analysis.analyze' })}
                </button>
              )}
            </div>
          </div>

          {/* Active Move Verdict Banner (always visible when stepping through moves) */}
          {currentMoveAnalysis && currentCategory ? (
            <div className={`move-verdict move-verdict--${currentCategory}`}>
              <div className="move-verdict__icon">{categoryIcon(currentCategory)}</div>
              <div className="move-verdict__body">
                <span>{categoryLabel(currentCategory, isEs)}</span>
                <strong>
                  {currentMoveAnalysis.moveNumber}
                  {currentMoveAnalysis.color === 'w' ? '.' : '…'} {currentMoveAnalysis.san}
                </strong>
                {currentMoveAnalysis.bestMoveSan &&
                currentCategory !== 'best' &&
                currentCategory !== 'brilliant' &&
                currentCategory !== 'great' &&
                currentCategory !== 'book' ? (
                  <small>
                    {intl.formatMessage({ id: 'analysis.bestMove' })}:{' '}
                    <strong>{currentMoveAnalysis.bestMoveSan}</strong>
                  </small>
                ) : null}
              </div>
              <div className="move-verdict__right">
                {currentMoveAnalysis.bestMoveUci &&
                (currentCategory === 'inaccuracy' || currentCategory === 'mistake' || currentCategory === 'blunder') ? (
                  <button
                    type="button"
                    className={cx('button button--outline button--sm', previewBetter && 'is-arrow-active')}
                    onClick={() => {
                      setVariation(null)
                      setPreviewBetter((v) => !v)
                    }}
                    title={isEs ? 'Comparar en el tablero con la mejor jugada' : 'Compare on board with the best move'}
                  >
                    <Eye size={13} /> {previewBetter ? (isEs ? 'Ocultar' : 'Hide') : isEs ? 'Ver mejor' : 'Show best'}
                  </button>
                ) : null}
                <div className="move-verdict__loss">
                  {currentCategory === 'book'
                    ? '📖'
                    : `−${((currentMoveAnalysis.centipawnLoss ?? 0) / 100).toFixed(2)}`}
                </div>
              </div>
              {currentHumanInsight?.practicalVerdict
                ? (() => {
                    const vm = practicalVerdictMeta(currentHumanInsight.practicalVerdict, isEs)
                    const vText = isEs ? currentHumanInsight.practicalReasonEs : currentHumanInsight.practicalReasonEn
                    return (
                      <div className={`move-verdict__practical move-verdict__practical--${vm.cls}`}>
                        <strong>
                          {vm.glyph} {vm.label}
                        </strong>
                        {vText ? <span>{vText}</span> : null}
                      </div>
                    )
                  })()
                : null}
            </div>
          ) : currentMove && currentCategory === 'book' ? (
            <div className="move-verdict move-verdict--book">
              <div className="move-verdict__icon">
                <BookOpen size={14} />
              </div>
              <div className="move-verdict__body">
                <span>{categoryLabel('book', isEs)}</span>
                <strong>{currentMoveLabel}</strong>
              </div>
              <div className="move-verdict__loss">📖</div>
            </div>
          ) : null}

          {/* Inline non-blocking Stockfish analysis progress */}
          {analyzing ? (
            <div className="analysis-inline-progress">
              <LoadingState
                compact
                title={intl.formatMessage({ id: 'analysis.progressTitle' })}
                subtitle={intl.formatMessage(
                  { id: 'analysis.analyzing' },
                  { current: progress.current, total: Math.max(1, progress.total) }
                )}
                progress={{
                  current: progress.current,
                  total: Math.max(1, progress.total),
                  detail: `Stockfish D${depth} · ${liveMoves.length} ${intl.formatMessage({ id: 'analysis.moves' }).toLocaleLowerCase()}`
                }}
                onCancel={stopAnalysis}
                cancelLabel={intl.formatMessage({ id: 'analysis.stop' })}
              />
            </div>
          ) : null}

          {/* Focused 4-Tab Navigation */}
          <div className="analysis-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'moves'}
              className={cx('analysis-tab', activeTab === 'moves' && 'is-active')}
              onClick={() => setActiveTab('moves')}
            >
              <ListOrdered size={14} />
              <span>{isEs ? 'Jugadas' : 'Moves'}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'report'}
              className={cx('analysis-tab', activeTab === 'report' && 'is-active')}
              onClick={() => setActiveTab('report')}
            >
              <BarChart3 size={14} />
              <span>Stockfish</span>
              {analysis ? (
                <em className="analysis-tab__badge">
                  {Math.round(analysis.whiteAccuracy)}% / {Math.round(analysis.blackAccuracy)}%
                </em>
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'compass'}
              className={cx('analysis-tab analysis-tab--compass', activeTab === 'compass' && 'is-active')}
              onClick={() => setActiveTab('compass')}
            >
              <Compass size={14} />
              <span>{isEs ? 'Compás' : 'Compass'}</span>
              {compassGameReport ? (
                <em className="analysis-tab__badge">
                  {Math.round(compassGameReport.white.practicalAccuracy)}% /{' '}
                  {Math.round(compassGameReport.black.practicalAccuracy)}%
                </em>
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ai'}
              className={cx('analysis-tab analysis-tab--ai', activeTab === 'ai' && 'is-active')}
              onClick={() => setActiveTab('ai')}
            >
              <GraduationCap size={14} />
              <span>{isEs ? 'GM IA' : 'GM AI'}</span>
            </button>
          </div>

          {/* TAB 1: Moves & Live Engine Lines */}
          {activeTab === 'moves' ? (
            <div className="analysis-tab-pane">
              <div className="eval-card eval-card--compact">
                <div className="eval-card__head">
                  <span>
                    <Gauge size={15} /> {intl.formatMessage({ id: 'analysis.evaluation' })}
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
                  <div className="eval-card__head-right">
                    <div
                      className="engine-mode-switch"
                      role="tablist"
                      aria-label={isEs ? 'Modo de motor' : 'Engine mode'}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={engineMode === 'classic'}
                        className={cx(engineMode === 'classic' && 'is-active')}
                        onClick={() => setEngineMode('classic')}
                      >
                        <Zap size={12} /> Stockfish
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={engineMode === 'compass'}
                        className={cx(engineMode === 'compass' && 'is-active')}
                        onClick={() => setEngineMode('compass')}
                      >
                        <Compass size={12} /> {isEs ? 'Compás Humano' : 'Human Compass'}
                      </button>
                    </div>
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
                    <button
                      className="button button--outline button--sm"
                      onClick={() => {
                        if (!engineRef.current) return
                        setEvalBusy(true)
                        engineRef.current
                          .evaluate(currentFen, depth, targetMultiPv)
                          .then((data) => setEvaluation({ fen: currentFen, data }))
                          .catch(() => undefined)
                          .finally(() => setEvalBusy(false))
                      }}
                      disabled={engineState !== 'ready' || evalBusy}
                      title={intl.formatMessage({ id: 'analysis.evaluate' })}
                    >
                      <Zap size={13} />
                    </button>
                  </div>
                </div>
                {engineMode === 'classic' ? (
                  <>
                    {engineLines.length ? (
                      <div className="engine-lines">
                        {engineLines.map((line, idx) => {
                          const sanLine = uciVariationToSan(currentFen, line.pv)
                          const evalLabel = formatEvaluation(lineToWhite(line, currentFen))
                          return (
                            <button
                              type="button"
                              className={cx(
                                'engine-line engine-line--interactive',
                                hoveredLine === idx && 'is-hovered'
                              )}
                              key={line.multipv}
                              onMouseEnter={() => setHoveredLine(idx)}
                              onMouseLeave={() => setHoveredLine(null)}
                              onClick={() => {
                                const nextVar = buildVariationFromUci(currentFen, line.pv, evalLabel)
                                if (nextVar) {
                                  setPreviewBetter(false)
                                  setVariation(nextVar)
                                }
                              }}
                              title={
                                isEs
                                  ? 'Clic para explorar esta línea en el tablero'
                                  : 'Click to explore this line on board'
                              }
                            >
                              <span className={`engine-line__rank engine-line__rank--${idx + 1}`}>{idx + 1}</span>
                              <span className="engine-line__score">{evalLabel}</span>
                              <span className="engine-line__pv">
                                {sanLine.length ? sanLine.join(' ') : '—'}
                                <small>D{line.depth}</small>
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="principal-variation">{intl.formatMessage({ id: 'analysis.analysisIntro' })}</div>
                    )}
                  </>
                ) : (
                  <div className="compass-panel">
                    {renderCompassMatchupControls()}

                    <div
                      className="compass-intents"
                      role="group"
                      aria-label={isEs ? 'Intención estratégica' : 'Intent'}
                    >
                      {COMPASS_INTENT_ORDER.map((id) => (
                        <button
                          key={id}
                          type="button"
                          className={cx('compass-intent-pill', compassIntent === id && 'is-active')}
                          onClick={() => setCompassIntent(id)}
                          title={isEs ? COMPASS_INTENT_LABELS[id].es : COMPASS_INTENT_LABELS[id].en}
                        >
                          {isEs ? COMPASS_INTENT_LABELS[id].shortEs : COMPASS_INTENT_LABELS[id].shortEn}
                        </button>
                      ))}
                    </div>

                    {maiaStatus === 'no-cache' ? (
                      <div className="compass-maia-cta">
                        <p>
                          {isEs
                            ? 'El Compás Humano cruza Stockfish (MultiPV 6) con Maia-3 ONNX en tu navegador (45 MB, se descarga una sola vez).'
                            : 'Human Compass combines Stockfish (MultiPV 6) with Maia-3 ONNX in your browser (45 MB, one-time download).'}
                        </p>
                        <button
                          type="button"
                          className="button button--primary button--sm"
                          onClick={() => getOrCreateMaia().download()}
                        >
                          <Download size={13} />{' '}
                          {isEs ? 'Activar y descargar Maia-3 (45 MB)' : 'Enable & download Maia-3 (45 MB)'}
                        </button>
                      </div>
                    ) : maiaStatus === 'downloading' || maiaStatus === 'loading' ? (
                      <div className="human-lens-progress">
                        <div className="human-lens-progress__meta">
                          <span>
                            {maiaStatus === 'downloading'
                              ? isEs
                                ? 'Descargando Maia-3 ONNX (45 MB)…'
                                : 'Downloading Maia-3 ONNX (45 MB)…'
                              : isEs
                                ? 'Cargando red Maia-3…'
                                : 'Loading Maia-3 network…'}
                          </span>
                          <strong>{maiaStatus === 'downloading' ? `${maiaProgress}%` : '…'}</strong>
                        </div>
                        <div className="progress-track">
                          <span style={{ width: `${Math.max(4, maiaProgress)}%` }} />
                        </div>
                      </div>
                    ) : maiaStatus === 'error' ? (
                      <p className="compass-error">
                        {isEs ? 'No se pudo cargar Maia-3: ' : 'Could not load Maia-3: '}
                        {maiaError ?? 'error'}
                      </p>
                    ) : compassError ? (
                      <p className="compass-error">{compassError}</p>
                    ) : (
                      <>
                        {compassResult?.handbrakeRecommended ? (
                          <div className="compass-handbrake-banner">
                            {isEs
                              ? '🛑 Ventaja clara: modo Freno de Mano sugerido para consolidar y evitar desconexiones.'
                              : '🛑 Clear advantage: Handbrake mode suggested to consolidate and cut counterplay.'}
                          </div>
                        ) : null}

                        {compassBusy || evalBusy ? (
                          <div className="compass-loading">
                            {isEs
                              ? 'Calculando corredor seguro (MultiPV 6) y re-evaluando con Maia-3…'
                              : 'Computing safe corridor (MultiPV 6) and re-ranking with Maia-3…'}
                          </div>
                        ) : compassResult && compassResult.candidates.length > 0 ? (
                          <div className="compass-candidates">
                            {compassResult.candidates.map((cand: CompassCandidate, idx: number) => {
                              const sanLine = uciVariationToSan(currentFen, cand.pv, 6)
                              return (
                                <button
                                  key={cand.uci}
                                  type="button"
                                  className={cx(
                                    'compass-card',
                                    idx === 0 && cand.inSafeCorridor && 'is-top',
                                    !cand.inSafeCorridor && 'is-outside',
                                    hoveredCompassIdx === idx && 'is-hovered'
                                  )}
                                  onMouseEnter={() => setHoveredCompassIdx(idx)}
                                  onMouseLeave={() => setHoveredCompassIdx(null)}
                                  onClick={() => {
                                    const nextVar = buildVariationFromUci(
                                      currentFen,
                                      cand.pv,
                                      `${cand.sfEvalLabel} · ${Math.round(cand.humanExpectedScore)}%`
                                    )
                                    if (nextVar) {
                                      setPreviewBetter(false)
                                      setVariation(nextVar)
                                    }
                                  }}
                                >
                                  <div className="compass-card__top">
                                    <div className="compass-card__move">
                                      <span className={`engine-line__rank engine-line__rank--${Math.min(3, idx + 1)}`}>
                                        {cand.compassRank}
                                      </span>
                                      <strong>{cand.san}</strong>
                                      <span className="compass-card__score">{Math.round(cand.practicalScore)} pts</span>
                                    </div>
                                    <div className="compass-card__metrics">
                                      <span>SF {cand.sfEvalLabel}</span>
                                      <strong>
                                        {Math.round(cand.humanExpectedScore)}%{' '}
                                        <small>
                                          ({Math.round(cand.humanWinPct)}V / {Math.round(cand.humanDrawPct)}E)
                                        </small>
                                      </strong>
                                    </div>
                                  </div>
                                  <div className="compass-card__badges">
                                    {cand.badges.map((b) => {
                                      const bm = compassBadgeMeta(b, isEs)
                                      return (
                                        <span key={b} className={`compass-badge compass-badge--${bm.cls}`}>
                                          {bm.label}
                                        </span>
                                      )
                                    })}
                                  </div>
                                  <p className="compass-card__reason">{isEs ? cand.reasonEs : cand.reasonEn}</p>
                                  {sanLine.length > 1 ? (
                                    <small className="compass-card__pv">{sanLine.join(' ')}</small>
                                  ) : null}
                                </button>
                              )
                            })}
                          </div>
                        ) : (
                          <div className="principal-variation">
                            {isEs
                              ? 'Esperando evaluación de Stockfish para activar el Compás Humano.'
                              : 'Waiting for Stockfish evaluation to run Human Compass.'}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="move-sheet">
                <div className="move-sheet__head">
                  <span>#</span>
                  <span>{intl.formatMessage({ id: 'analysis.white' })}</span>
                  <span>{intl.formatMessage({ id: 'analysis.black' })}</span>
                </div>
                <div className="move-sheet__body">
                  {movePairs.map((pair) => {
                    const wCat = pair.white?.analyzed
                      ? getDisplayMoveCategory(pair.white.analyzed, bookPlies)
                      : pair.white && pair.white.ply <= bookPlies
                        ? 'book'
                        : null
                    const bCat = pair.black?.analyzed
                      ? getDisplayMoveCategory(pair.black.analyzed, bookPlies)
                      : pair.black && pair.black.ply <= bookPlies
                        ? 'book'
                        : null
                    return (
                      <div className="move-sheet__row" key={pair.moveNumber}>
                        <span className="move-sheet__num">{pair.moveNumber}.</span>
                        {pair.white ? (
                          <button
                            type="button"
                            className={cx(
                              'move-sheet__cell',
                              currentPly === pair.white.ply && 'is-current',
                              wCat && `is-${wCat}`
                            )}
                            onClick={() => setCurrentPly(pair.white!.ply)}
                          >
                            <span>{pair.white.san}</span>
                            {wCat && wCat !== 'good' && wCat !== 'unknown' ? (
                              <em className={`move-glyph move-glyph--${wCat}`}>{DISPLAY_MOVE_GLYPH[wCat]}</em>
                            ) : null}
                            {(() => {
                              const hm = humanMoveMap.get(pair.white!.ply)
                              if (!hm) return null
                              const pMeta = hm.practicalVerdict ? practicalVerdictMeta(hm.practicalVerdict, isEs) : null
                              const lead = hm.tags[0]
                              return (
                                <>
                                  {lead ? (
                                    <em className={`human-tag human-tag--${lead}`} title={humanBadgeTitle(hm)}>
                                      {humanTagGlyph(lead)}
                                    </em>
                                  ) : null}
                                  {pMeta ? (
                                    <em
                                      className={`human-tag human-tag--practical-${pMeta.cls}`}
                                      title={humanBadgeTitle(hm)}
                                    >
                                      {pMeta.glyph}
                                    </em>
                                  ) : null}
                                </>
                              )
                            })()}
                            {pair.white.analyzed ? (
                              <small>
                                {formatEvaluation(
                                  pair.white.analyzed.scoreAfterWhite ?? pair.white.analyzed.scoreBeforeWhite
                                )}
                              </small>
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
                              bCat && `is-${bCat}`
                            )}
                            onClick={() => setCurrentPly(pair.black!.ply)}
                          >
                            <span>{pair.black.san}</span>
                            {bCat && bCat !== 'good' && bCat !== 'unknown' ? (
                              <em className={`move-glyph move-glyph--${bCat}`}>{DISPLAY_MOVE_GLYPH[bCat]}</em>
                            ) : null}
                            {(() => {
                              const hm = humanMoveMap.get(pair.black!.ply)
                              if (!hm) return null
                              const pMeta = hm.practicalVerdict ? practicalVerdictMeta(hm.practicalVerdict, isEs) : null
                              const lead = hm.tags[0]
                              return (
                                <>
                                  {lead ? (
                                    <em className={`human-tag human-tag--${lead}`} title={humanBadgeTitle(hm)}>
                                      {humanTagGlyph(lead)}
                                    </em>
                                  ) : null}
                                  {pMeta ? (
                                    <em
                                      className={`human-tag human-tag--practical-${pMeta.cls}`}
                                      title={humanBadgeTitle(hm)}
                                    >
                                      {pMeta.glyph}
                                    </em>
                                  ) : null}
                                </>
                              )
                            })()}
                            {pair.black.analyzed ? (
                              <small>
                                {formatEvaluation(
                                  pair.black.analyzed.scoreAfterWhite ?? pair.black.analyzed.scoreBeforeWhite
                                )}
                              </small>
                            ) : null}
                          </button>
                        ) : (
                          <span className="move-sheet__empty" />
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB 2: Evaluation Summary, Graph, Chessis Breakdown & Lichess Masters */}
          {activeTab === 'report' ? (
            <div className="analysis-tab-pane report-section">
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

                  <div
                    className="eval-graph eval-graph--interactive"
                    onClick={(e) => {
                      if (!graphMoves.length) return
                      const rect = e.currentTarget.getBoundingClientRect()
                      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                      const targetPly = Math.max(
                        1,
                        Math.min(graphMoves.length, Math.round(ratio * (graphMoves.length - 1)) + 1)
                      )
                      setCurrentPly(targetPly)
                    }}
                    title={isEs ? 'Clic para saltar a cualquier jugada' : 'Click to jump to any move'}
                  >
                    <div className="eval-graph__labels">
                      <span>+6</span>
                      <span>0</span>
                      <span>−6</span>
                    </div>
                    <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
                      <line x1="0" y1="50" x2="600" y2="50" className="graph-mid" />
                      <polyline points={graphPoints.join(' ')} className="graph-line" />
                      <polygon points={`0,50 ${graphPoints.join(' ')} 600,50`} className="graph-fill" />
                      {currentPly > 0 && graphMoves.length > 1 ? (
                        <line
                          x1={((currentPly - 1) / (graphMoves.length - 1)) * 600}
                          y1="0"
                          x2={((currentPly - 1) / (graphMoves.length - 1)) * 600}
                          y2="100"
                          className="graph-cursor"
                        />
                      ) : null}
                    </svg>
                  </div>

                  {analysis.keyMoment ? (
                    <button className="key-moment" onClick={() => setCurrentPly(analysis.keyMoment?.ply ?? 0)}>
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

                  <div className="chessis-summary-table">
                    {(
                      [
                        { key: 'brilliant', glyph: '!!', label: isEs ? 'Brillantes' : 'Brilliant' },
                        { key: 'great', glyph: '!', label: isEs ? 'Gran jugada' : 'Great' },
                        { key: 'book', glyph: '📖', label: isEs ? 'Libro' : 'Book' },
                        { key: 'best', glyph: '★', label: isEs ? 'Mejores' : 'Best' },
                        { key: 'inaccuracy', glyph: '?!', label: isEs ? 'Imprecisiones' : 'Inaccuracies' },
                        { key: 'mistake', glyph: '?', label: isEs ? 'Errores' : 'Mistakes' },
                        { key: 'blunder', glyph: '??', label: isEs ? 'Blunders' : 'Blunders' }
                      ] as const
                    ).map((row) => (
                      <div className="chessis-summary-row" key={row.key}>
                        <strong className="chessis-summary-val">{chessisCounts.w[row.key]}</strong>
                        <span className="chessis-summary-label">
                          <em className={`move-glyph move-glyph--${row.key}`}>{row.glyph}</em>
                          {row.label}
                        </span>
                        <strong className="chessis-summary-val">{chessisCounts.b[row.key]}</strong>
                      </div>
                    ))}
                  </div>

                  <section className="compass-teaser-card">
                    <div>
                      <span className="kicker">Stockfish × Maia-3 · {isEs ? 'Análisis Humano' : 'Human Analysis'}</span>
                      <h4>
                        {compassGameReport
                          ? isEs
                            ? `Precisión práctica: ${Math.round(compassGameReport.white.practicalAccuracy)}% / ${Math.round(compassGameReport.black.practicalAccuracy)}%`
                            : `Practical accuracy: ${Math.round(compassGameReport.white.practicalAccuracy)}% / ${Math.round(compassGameReport.black.practicalAccuracy)}%`
                          : isEs
                            ? 'Mira la partida completa desde ojos humanos'
                            : 'See the whole game through human eyes'}
                      </h4>
                      <p>
                        {isEs
                          ? 'Dificultad estimada, presión y veneno práctico, balance xPts, curva dual Maia vs Stockfish y taxonomía de errores.'
                          : 'Estimated difficulty, practical pressure & venom, xPts balance, dual Maia vs Stockfish curve, and error taxonomy.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="button button--primary button--sm"
                      onClick={() => setActiveTab('compass')}
                    >
                      <Compass size={14} /> {isEs ? 'Abrir Compás' : 'Open Compass'}
                    </button>
                  </section>
                </>
              ) : (
                <div className="empty-state empty-state--compact">
                  <BarChart3 size={24} />
                  <p>
                    {isEs
                      ? 'Ejecuta el análisis completo con Stockfish para ver precisión, gráfico de ventaja, momento clave y tabla de jugadas.'
                      : 'Run full Stockfish analysis to see accuracy, evaluation graph, key moment, and move breakdown.'}
                  </p>
                  <button
                    className="button button--primary button--sm"
                    onClick={runAnalysis}
                    disabled={engineState !== 'ready' || analyzing}
                  >
                    <Zap size={14} /> {intl.formatMessage({ id: 'analysis.analyze' })}
                  </button>
                </div>
              )}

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
                  <a
                    className="button button--primary button--sm"
                    href={masterMatch.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink size={14} /> {intl.formatMessage({ id: 'analysis.openLichess' })}
                  </a>
                ) : (
                  <button className="button button--outline button--sm" onClick={lookupMasters}>
                    <Search size={14} /> {intl.formatMessage({ id: 'analysis.checkLichess' })}
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {/* TAB 3: Whole-Game Human Compass Analysis */}
          {activeTab === 'compass' ? (
            <div className="analysis-tab-pane compass-game-report">
              <section className="compass-game-header">
                <div className="compass-game-header__top">
                  <div>
                    <span className="kicker">Stockfish × Maia-3 · {isEs ? 'Informe de Partida' : 'Game Report'}</span>
                    <h4>{isEs ? 'Análisis Humano de la Partida Completa' : 'Whole-Game Human Analysis'}</h4>
                  </div>
                  {!humanLensBusy && !analyzing ? (
                    <button
                      type="button"
                      className={cx(
                        'button button--sm',
                        !analysis ||
                          !analysis.humanLens ||
                          analysis.humanLens.version < HUMAN_LENS_VERSION ||
                          analysis.humanLens.complete === false
                          ? 'button--primary'
                          : 'button--outline'
                      )}
                      disabled={!analysis && engineState !== 'ready'}
                      onClick={() => void runFullCompassGameAnalysis()}
                    >
                      <Compass size={14} />
                      {!analysis
                        ? isEs
                          ? 'Analizar partida (SF + Maia-3)'
                          : 'Analyze game (SF + Maia-3)'
                        : !analysis.humanLens
                          ? isEs
                            ? 'Auditar con Maia-3 (~3 s)'
                            : 'Audit with Maia-3 (~3s)'
                          : analysis.humanLens.version < HUMAN_LENS_VERSION
                            ? isEs
                              ? `Actualizar a análisis humano v${HUMAN_LENS_VERSION}`
                              : `Upgrade to Human Lens v${HUMAN_LENS_VERSION}`
                            : analysis.humanLens.complete === false
                              ? isEs
                                ? `Continuar análisis (${analysis.humanLens.progress?.movesDone ?? 0}/${analysis.humanLens.progress?.movesTotal ?? '…'})`
                                : `Continue lens (${analysis.humanLens.progress?.movesDone ?? 0}/${analysis.humanLens.progress?.movesTotal ?? '…'})`
                              : isEs
                                ? 'Recalcular'
                                : 'Recompute'}
                    </button>
                  ) : humanLensBusy ? (
                    <button
                      type="button"
                      className="button button--outline button--sm"
                      onClick={() => {
                        humanLensStopRef.current = true
                      }}
                    >
                      <Square size={12} /> {isEs ? 'Detener' : 'Stop'}
                    </button>
                  ) : null}
                </div>

                {renderCompassMatchupControls()}

                {humanLensBusy ? (
                  <div className="human-lens-progress">
                    <div className="human-lens-progress__meta">
                      <span>
                        {humanLensStage === 'downloading'
                          ? isEs
                            ? 'Descargando modelo Maia-3 (45 MB, una sola vez)…'
                            : 'Downloading Maia-3 model (45 MB, once)…'
                          : isEs
                            ? 'Calculando expectativa humana, dificultad y presión…'
                            : 'Computing human expectation, difficulty & pressure…'}
                      </span>
                      <strong>{humanLensPct}%</strong>
                    </div>
                    <div className="progress-track">
                      <span style={{ width: `${Math.max(2, humanLensPct)}%` }} />
                    </div>
                  </div>
                ) : null}
              </section>

              {compassGameReport ? (
                <>
                  {compassGameReport.lensVersion < HUMAN_LENS_VERSION ? (
                    <div className="compass-upgrade-note">
                      {isEs
                        ? 'Esta partida tiene un análisis Maia-3 anterior (v' +
                          compassGameReport.lensVersion +
                          '). Pulsa «Actualizar a análisis humano v' +
                          HUMAN_LENS_VERSION +
                          '» para ver la curva humana completa y la dificultad estimada.'
                        : 'This game uses an earlier Maia-3 snapshot (v' +
                          compassGameReport.lensVersion +
                          '). Click "Upgrade to Human Lens v' +
                          HUMAN_LENS_VERSION +
                          '" for the full human curve and estimated difficulty.'}
                    </div>
                  ) : null}
                  {analysis?.humanLens?.complete === false ? (
                    <div className="compass-upgrade-note">
                      {isEs
                        ? `Progreso de Maia-3 guardado (${analysis.humanLens.progress?.movesDone ?? 0}/${analysis.humanLens.progress?.movesTotal ?? '…'} jugadas). Pulsa «Continuar análisis» para retomarlo donde quedó.`
                        : `Maia-3 progress saved (${analysis.humanLens.progress?.movesDone ?? 0}/${analysis.humanLens.progress?.movesTotal ?? '…'} moves). Click "Continue lens" to resume where it left off.`}
                    </div>
                  ) : null}

                  <div className="compass-exec-banner">
                    <Sparkles size={15} />
                    <p>{isEs ? compassGameReport.executiveSummaryEs : compassGameReport.executiveSummaryEn}</p>
                  </div>

                  {/* Side-by-Side Whole-Game Cards */}
                  <div className="compass-game-sides">
                    {(
                      [
                        {
                          key: 'w',
                          label: `${isEs ? 'Blancas' : 'White'} · ${game.white.split(',')[0]}`,
                          m: compassGameReport.white
                        },
                        {
                          key: 'b',
                          label: `${isEs ? 'Negras' : 'Black'} · ${game.black.split(',')[0]}`,
                          m: compassGameReport.black
                        }
                      ] as const
                    ).map(({ key, label, m }) => (
                      <article className="compass-game-side-card" key={key}>
                        <div className="compass-game-side-card__head">
                          <span className="compass-game-side-card__label">
                            <span
                              className={`game-side-dot ${
                                key === 'b' ? 'game-side-dot--black' : 'game-side-dot--white'
                              }`}
                            />
                            {label}
                          </span>
                          <span className="compass-style-pill">{isEs ? m.gameStyleEs : m.gameStyleEn}</span>
                        </div>

                        <div className="compass-game-side-card__hero">
                          <div>
                            <small>{isEs ? 'Precisión Práctica' : 'Practical Acc.'}</small>
                            <strong>
                              {m.practicalAccuracy}%
                              <em
                                className={cx(
                                  'compass-delta-pill',
                                  m.accuracyDelta > 0 && 'is-up',
                                  m.accuracyDelta < 0 && 'is-down'
                                )}
                              >
                                {m.accuracyDelta > 0 ? `+${m.accuracyDelta}` : `${m.accuracyDelta}`} vs SF
                              </em>
                            </strong>
                            <small className="muted">Stockfish {m.sfAccuracy}%</small>
                          </div>
                          <div className="is-right">
                            <small>{isEs ? 'Elo Humano' : 'Human Elo'}</small>
                            <strong>
                              {m.saturatedTop ? '≥1900' : m.otbEquivalentElo !== null ? `~${m.otbEquivalentElo}` : '—'}
                            </strong>
                            <small className="muted">
                              {m.saturatedTop
                                ? isEs
                                  ? 'Techo Maia'
                                  : 'Maia cap'
                                : m.otbCeilingElo !== null
                                  ? `${isEs ? 'Techo' : 'Ceil'} ${m.otbCeilingElo}`
                                  : '—'}
                            </small>
                          </div>
                        </div>

                        <div className="compass-meter-stack">
                          <div className="compass-meter-row">
                            <div className="compass-meter-row__top">
                              <span>{isEs ? 'Dificultad enfrentada' : 'Difficulty faced'}</span>
                              <strong>
                                {Math.round(m.difficultyIndex)}/100 · {compassDifficultyLabel(m.difficultyTier, isEs)}
                              </strong>
                            </div>
                            <div className="meter-track">
                              <span style={{ width: `${m.difficultyIndex}%` }} />
                            </div>
                          </div>
                          <div className="compass-meter-row">
                            <div className="compass-meter-row__top">
                              <span>{isEs ? 'Presión / Veneno creado' : 'Pressure / Venom'}</span>
                              <strong>
                                {Math.round(m.pressureIndex)}/100 · {m.tightropesCreated}{' '}
                                {isEs ? 'cuerdas flojas' : 'tightropes'}
                              </strong>
                            </div>
                            <div className="meter-track meter-track--accent">
                              <span style={{ width: `${m.pressureIndex}%` }} />
                            </div>
                          </div>
                        </div>

                        <div className="compass-xpts-row">
                          <span>
                            {isEs ? 'Mérito' : 'Own'} xPts:{' '}
                            <strong>
                              {m.ownExpectedPtsDelta >= 0 ? '+' : ''}
                              {m.ownExpectedPtsDelta.toFixed(2)}
                            </strong>
                          </span>
                          <span>
                            {isEs ? 'Regalos' : 'Gifts'}: <strong>+{m.opponentGiftsPts.toFixed(2)}</strong>
                          </span>
                        </div>
                      </article>
                    ))}
                  </div>

                  {/* Dual Interactive Curve: Maia-3 Human Expected Score vs Stockfish Win% */}
                  {compassGameReport.timeline.length > 1
                    ? (() => {
                        const pts = compassGameReport.timeline
                        const n = pts.length
                        const toCoords = (vals: number[]) =>
                          vals
                            .map(
                              (v, idx) => `${(idx / Math.max(1, n - 1)) * 600},${100 - Math.max(2, Math.min(98, v))}`
                            )
                            .join(' ')
                        const sfLine = toCoords(pts.map((p) => p.sfWhitePct))
                        const huLine = toCoords(pts.map((p) => p.humanWhitePct))
                        const huBack = [...pts]
                          .reverse()
                          .map((p, rIdx) => {
                            const idx = n - 1 - rIdx
                            return `${(idx / Math.max(1, n - 1)) * 600},${100 - Math.max(2, Math.min(98, p.sfWhitePct))}`
                          })
                          .join(' ')
                        const gapPolygon = `${huLine} ${huBack}`
                        const activeIdx = currentPly > 0 ? Math.min(n - 1, currentPly - 1) : null
                        const activePt = activeIdx !== null ? pts[activeIdx] : null

                        return (
                          <section className="compass-dual-graph-card">
                            <div className="compass-dual-graph__head">
                              <strong>
                                {isEs
                                  ? 'Curva Dual: Expectativa Humana vs Stockfish'
                                  : 'Dual Curve: Human Expected Score vs Stockfish'}
                              </strong>
                              <div className="compass-dual-legend">
                                <span className="legend-dot legend-dot--human">Maia-3 {isEs ? 'Humano' : 'Human'}</span>
                                <span className="legend-dot legend-dot--sf">Stockfish</span>
                              </div>
                            </div>
                            <div
                              className="eval-graph eval-graph--interactive compass-dual-graph"
                              onClick={(e) => {
                                const rect = e.currentTarget.getBoundingClientRect()
                                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                                const targetIdx = Math.max(0, Math.min(n - 1, Math.round(ratio * (n - 1))))
                                setCurrentPly(pts[targetIdx].ply)
                              }}
                              title={isEs ? 'Clic para saltar a cualquier jugada' : 'Click to jump to any move'}
                            >
                              <div className="eval-graph__labels">
                                <span>100%</span>
                                <span>50%</span>
                                <span>0%</span>
                              </div>
                              <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
                                <line x1="0" y1="50" x2="600" y2="50" className="graph-mid" />
                                <polygon points={gapPolygon} className="compass-gap-area" />
                                <polyline points={sfLine} className="compass-sf-line" />
                                <polyline points={huLine} className="compass-human-line" />
                                {activeIdx !== null ? (
                                  <line
                                    x1={(activeIdx / Math.max(1, n - 1)) * 600}
                                    y1="0"
                                    x2={(activeIdx / Math.max(1, n - 1)) * 600}
                                    y2="100"
                                    className="graph-cursor"
                                  />
                                ) : null}
                              </svg>
                            </div>
                            {activePt ? (
                              <small className="compass-dual-caption">
                                {activePt.moveNumber}
                                {activePt.color === 'w' ? '.' : '…'}
                                {activePt.san} · Maia {Math.round(activePt.humanWhitePct)}% vs SF{' '}
                                {Math.round(activePt.sfWhitePct)}% ({isEs ? 'brecha' : 'gap'}{' '}
                                {activePt.venomGapWhite >= 0 ? '+' : ''}
                                {activePt.venomGapWhite}%)
                              </small>
                            ) : null}
                          </section>
                        )
                      })()
                    : null}

                  {/* Decision & Error Taxonomy */}
                  <section className="compass-section-card">
                    <h4>{isEs ? 'Radiografía de decisiones y errores' : 'Decision & error taxonomy'}</h4>
                    <div className="compass-taxonomy-table">
                      {(
                        [
                          {
                            label: isEs ? '★ Hallazgos difíciles' : '★ Hard finds',
                            w: compassGameReport.white.hardFinds,
                            b: compassGameReport.black.hardFinds
                          },
                          {
                            label: isEs ? '✦ Maduras / ◆ Creativas / ▲ Veneno' : '✦ Mature / ◆ Creative / ▲ Venom',
                            w: `${compassGameReport.white.matureMoves}/${compassGameReport.white.creativeMoves}/${compassGameReport.white.venomMoves}`,
                            b: `${compassGameReport.black.matureMoves}/${compassGameReport.black.creativeMoves}/${compassGameReport.black.venomMoves}`
                          },
                          {
                            label: isEs ? '✓ Rescates prácticos / Anti-teoría' : '✓ Rescues / Anti-prep',
                            w: compassGameReport.white.rescuedDecisions,
                            b: compassGameReport.black.rescuedDecisions
                          },
                          {
                            label: isEs ? '⚡ Errores inducidos (complejidad)' : '⚡ Complexity-induced errors',
                            w: compassGameReport.white.inducedErrors,
                            b: compassGameReport.black.inducedErrors
                          },
                          {
                            label: isEs ? '💥 Errores no forzados (simples)' : '💥 Unforced errors (simple)',
                            w: compassGameReport.white.unforcedErrors,
                            b: compassGameReport.black.unforcedErrors
                          },
                          {
                            label: isEs ? '🛑 Faltó freno de mano' : '🛑 Missed handbrakes',
                            w: compassGameReport.white.missedHandbrakes,
                            b: compassGameReport.black.missedHandbrakes
                          },
                          {
                            label: isEs ? '🌊 Fluidez intuitiva (Top Maia)' : '🌊 Intuitive flow (Top Maia)',
                            w: `${Math.round(compassGameReport.white.intuitiveRatePct)}%`,
                            b: `${Math.round(compassGameReport.black.intuitiveRatePct)}%`
                          }
                        ] as const
                      ).map((row) => (
                        <div className="compass-taxonomy-row" key={row.label}>
                          <strong>{row.w}</strong>
                          <span>{row.label}</span>
                          <strong>{row.b}</strong>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Phase-by-Phase Practical Table */}
                  <section className="compass-section-card">
                    <h4>{isEs ? 'Desglose práctico por fases' : 'Phase-by-phase breakdown'}</h4>
                    <div className="table-scroll">
                      <table className="compass-phase-table">
                        <thead>
                          <tr>
                            <th className="align-left">{isEs ? 'Fase' : 'Phase'}</th>
                            <th>{isEs ? 'Blancas (Prác. / Dif.)' : 'White (Prac. / Diff.)'}</th>
                            <th>{isEs ? 'Negras (Prác. / Dif.)' : 'Black (Prac. / Diff.)'}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(
                            [
                              { id: 'opening', es: 'Apertura', en: 'Opening' },
                              { id: 'middlegame', es: 'Medio juego', en: 'Middlegame' },
                              { id: 'endgame', es: 'Final', en: 'Endgame' }
                            ] as const
                          ).map((ph) => {
                            const wm = compassGameReport.white.phases[ph.id]
                            const bm = compassGameReport.black.phases[ph.id]
                            if (wm.moves === 0 && bm.moves === 0) return null
                            const fmt = (pm: typeof wm) =>
                              pm.moves === 0
                                ? '—'
                                : `${Math.round(pm.practicalAccuracy ?? 0)}% · ${
                                    pm.avgDifficulty !== null ? Math.round(pm.avgDifficulty) : '—'
                                  } ${isEs ? 'dif' : 'diff'}${
                                    pm.unforcedErrors > 0 ? ` · ${pm.unforcedErrors} NF` : ''
                                  }`
                            return (
                              <tr key={ph.id}>
                                <td className="align-left">
                                  <strong>{isEs ? ph.es : ph.en}</strong>
                                </td>
                                <td>{fmt(wm)}</td>
                                <td>{fmt(bm)}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  {/* Narrative Highlights */}
                  {compassGameReport.highlights.length > 0 ? (
                    <section className="compass-section-card">
                      <h4>{isEs ? 'Hitos humanos de la partida' : 'Key human story moments'}</h4>
                      <div className="compass-highlights-list">
                        {compassGameReport.highlights.map((h) => (
                          <button
                            type="button"
                            key={`${h.kind}-${h.ply}`}
                            className={`compass-highlight-card compass-highlight-card--${h.tone}`}
                            onClick={() => setCurrentPly(h.ply)}
                          >
                            <span className="compass-highlight-card__glyph">{compassHighlightGlyph(h.kind)}</span>
                            <div className="compass-highlight-card__body">
                              <strong>{isEs ? h.titleEs : h.titleEn}</strong>
                              <small>{isEs ? h.detailEs : h.detailEn}</small>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </>
              ) : !humanLensBusy && !analyzing ? (
                <div className="empty-state empty-state--compact">
                  <Compass size={26} />
                  <p>
                    {isEs
                      ? 'Evalúa toda la partida con Stockfish × Maia-3 para obtener dificultad estimada, presión práctica, balance xPts, curva dual y los hitos humanos clave.'
                      : 'Analyze the whole game with Stockfish × Maia-3 to unlock estimated difficulty metrics, practical pressure, xPts balance, dual curves, and key human highlights.'}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* TAB 4: Didactic GM AI Commentator */}
          {activeTab === 'ai' ? (
            <div className="analysis-tab-pane">
              <GameAiCommentator
                game={game}
                replay={replay}
                analysis={analysis}
                bookPlies={bookPlies}
                following={following}
                linkedIds={linkedIds}
                currentPly={currentPly}
                currentFen={currentFen}
                currentMoveLabel={currentMoveLabel}
                currentMoveAnalysis={currentMoveAnalysis ?? null}
                currentCategoryLabel={currentCategory ? categoryLabel(currentCategory, isEs) : null}
                engineLines={engineLines}
                onJumpToPly={(ply) => setCurrentPly(ply)}
              />
            </div>
          ) : null}
        </section>
      </div>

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

      <Modal
        open={posSearchOpen}
        title={isEs ? 'Búsqueda por posición (SQLite)' : 'Position Search (SQLite)'}
        onClose={closePositionSearch}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
        wide
      >
        {posSearchLoading ? (
          <div className="async-progress-panel" role="status" aria-live="polite">
            <div className="async-progress-panel__head">
              <strong>
                {isEs
                  ? `Escaneando partidas: ${posSearchProgress?.scanned ?? 0} / ${posSearchProgress?.total ?? 0}`
                  : `Scanning games: ${posSearchProgress?.scanned ?? 0} / ${posSearchProgress?.total ?? 0}`}
              </strong>
              <button type="button" className="button button--outline button--xs" onClick={closePositionSearch}>
                {isEs ? 'Cancelar' : 'Cancel'}
              </button>
            </div>
            <div className="async-progress-bar">
              <div
                className="async-progress-bar__fill"
                style={{
                  width: `${
                    posSearchProgress && posSearchProgress.total > 0
                      ? Math.round((posSearchProgress.scanned / posSearchProgress.total) * 100)
                      : 0
                  }%`
                }}
              />
            </div>
          </div>
        ) : posSearchError ? (
          <div className="error-boundary-card">
            <p className="muted">
              {isEs ? 'No se pudo completar la búsqueda de posición: ' : 'Position search failed: '}
              {posSearchError}
            </p>
            <div className="error-boundary-card__actions">
              <button
                type="button"
                className="button button--primary button--sm"
                onClick={() => void runPositionSearch(boardFen || currentFen)}
              >
                {isEs ? 'Reintentar' : 'Retry'}
              </button>
            </div>
          </div>
        ) : posSearchResult ? (
          <div className="pos-search-body">
            <p className="modal-intro">
              {isEs
                ? `${posSearchResult.totalMatches} ${posSearchResult.totalMatches === 1 ? 'partida encontrada' : 'partidas encontradas'} de ${posSearchResult.scannedGames} en tu base local.`
                : `${posSearchResult.totalMatches} matching ${posSearchResult.totalMatches === 1 ? 'game' : 'games'} found across ${posSearchResult.scannedGames} in your local DB.`}
            </p>

            {posSearchResult.nextMoves.length > 0 ? (
              <div className="pos-search-moves">
                <h4>{isEs ? 'Continuaciones jugadas aquí' : 'Continuations played here'}</h4>
                <div className="table-scroll">
                  <table className="repertoire-table">
                    <thead>
                      <tr>
                        <th className="align-left">{isEs ? 'Jugada' : 'Move'}</th>
                        <th>{isEs ? 'Part.' : 'Games'}</th>
                        <th>1-0 / ½ / 0-1</th>
                        <th>{isEs ? 'Score Blancas' : 'White score'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {posSearchResult.nextMoves.slice(0, 12).map((stat) => (
                        <tr key={stat.san}>
                          <td className="align-left">
                            <strong>{stat.san}</strong>
                          </td>
                          <td>{stat.games}</td>
                          <td className="muted">
                            {stat.whiteWins} / {stat.draws} / {stat.blackWins}
                          </td>
                          <td>
                            <div className="pos-score-cell">
                              <span>{stat.whiteScorePercent}%</span>
                              <div className="pos-score-bar">
                                <span style={{ width: `${stat.whiteScorePercent}%` }} />
                              </div>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            <div className="pos-search-matches">
              <h4>{isEs ? 'Partidas coincidentes' : 'Matching games'}</h4>
              {posSearchResult.matches.length > 0 ? (
                <div className="linked-games-list">
                  {posSearchResult.matches.slice(0, 40).map((m) => (
                    <button
                      key={m.gameId}
                      type="button"
                      className="pos-search-match-row"
                      onClick={() => {
                        setPosSearchOpen(false)
                        navigate(`/analysis?game=${m.gameId}&ply=${m.ply}`)
                      }}
                    >
                      <div className="game-library__players">
                        <strong>{m.white}</strong>
                        <span className="vs">vs</span>
                        <strong>{m.black}</strong>
                      </div>
                      <div className="game-library__meta">
                        {m.followedMatches.map((fm) => (
                          <span key={fm.id} className="linked-player-tag">
                            {fm.name} ({fm.side === 'w' ? '♔' : '♚'})
                          </span>
                        ))}
                        {m.nextMoveSan ? <span className="soft-badge">→ {m.nextMoveSan}</span> : null}
                        <span className="soft-badge">{m.result}</span>
                        {m.date ? <span>{formatDate(m.date, locale)}</span> : null}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="empty-copy">
                  {isEs
                    ? 'Ninguna otra partida en tu base SQLite alcanza esta posición.'
                    : 'No other games in your local SQLite DB reach this position.'}
                </p>
              )}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
