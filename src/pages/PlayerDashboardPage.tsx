import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Crosshair,
  Download,
  ExternalLink,
  Flame,
  GitBranch,
  Globe,
  Heart,
  LoaderCircle,
  MapPin,
  Pencil,
  RefreshCw,
  Shield,
  Sparkles,
  Square,
  Star,
  Swords,
  Target,
  TrendingUp,
  Trophy,
  Zap
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { useActivity } from '../contexts/ActivityContext'
import { useBusyTask } from '../contexts/BusyContext'
import { SmartBackLink } from '../components/SmartBackLink'
import type { FollowedPlayer, Game, GamePhase, GameTimeControlFilter, PlayerClub, PlayerPairingHistory } from '../types'
import { createFrameBudget, paintFrame } from '../lib/asyncYield'
import { buildReplay } from '../lib/pgn'
import { cx, formatDate, formatDuration, formatNumber } from '../lib/utils'
import { filterGamesByTimeControl } from '../lib/timeControl'
import { enrichGameAnalysis, isAnalysisEnriched, type FullGameAnalysis } from '../engine/analysis'
import type { MaiaSnapshot } from '../engine/maiaEngine'
import { defaultMaiaConcurrency, MaiaEnginePool } from '../engine/maiaPool'
import { analyzeGameHumanLens, isHumanLensComplete, type HumanMoveTag } from '../engine/humanLens'
import { getBookPlyCount } from '../engine/openings'
import { runParallelAnalysis } from '../engine/parallelAnalysis'
import { CHESS_SCHOOL_INFO, classifyChessSchool } from '../engine/chessSchool'
import {
  buildPlayerCoachingProfile,
  computeGameQualityScore,
  opponentEloFromGame,
  toTemporalGames,
  type GameColorFilter,
  type GameSortOrder,
  type OpeningRepertoireRow,
  type ProfileTimeWindow
} from '../engine/playerProfile'
import { otbToMaiaBlitzElo } from '../engine/humanCompass'
import { formatStrengthTrend } from '../engine/strengthModel'
import { estimateNextMonthFideRating } from '../engine/fideRatingForecast'
import { buildTournamentProfile } from '../engine/tournamentProfile'
import { FideRatingForecastCard } from '../components/FideRatingForecastCard'
import { PlayerTournamentTools } from '../components/PlayerTournamentTools'
import { GameListControls } from '../components/GameListControls'
import type { TournamentHistoryPoint } from '../components/PlayerEvolutionCharts'
import { TournamentRecord } from '../components/TournamentRecord'
import { DeleteGameButton } from '../components/DeleteGameButton'
import { PlayerExportDialog } from '../components/PlayerExportDialog'
import { TimeControlFilter } from '../components/TimeControlFilter'
import { TimeControlBadge } from '../components/TimeControlBadge'
import { ArchetypeIcon } from '../components/ArchetypeIcon'
import { FederationFlag } from '../components/FederationFlag'
import { LoadingState } from '../components/LoadingState'
import { Pagination, usePagination } from '../components/Pagination'

const AiCoachPanel = lazy(() =>
  import('../components/AiCoachPanel').then((module) => ({ default: module.AiCoachPanel }))
)
const PlayerEvolutionCharts = lazy(() =>
  import('../components/PlayerEvolutionCharts').then((module) => ({ default: module.PlayerEvolutionCharts }))
)
const OpeningTreeCard = lazy(() =>
  import('../components/OpeningTreeCard').then((module) => ({ default: module.OpeningTreeCard }))
)
const MatchPrepTab = lazy(() =>
  import('../components/MatchPrepTab').then((module) => ({ default: module.MatchPrepTab }))
)
const MistakeTrainerTab = lazy(() =>
  import('../components/MistakeTrainerTab').then((module) => ({ default: module.MistakeTrainerTab }))
)
import {
  ageFromBirthYear,
  cleanFideId,
  estimateCombinedElo,
  fetchFideProfile,
  syncPlayerFideProfileIfNeeded,
  type PlayerFideProfile
} from '../lib/fide'
import { ageGroupFromBirthYear, ageGroupLabel } from '../lib/age'
import { syncPlayerOnlineGames, type OnlineSyncProgress } from '../lib/onlineGames'

const DEPTHS = { quick: 8, standard: 12, deep: 16 } as const

function phaseLabel(phase: GamePhase, isEs: boolean): string {
  if (phase === 'opening') return isEs ? 'Apertura' : 'Opening'
  if (phase === 'middlegame') return isEs ? 'Medio juego' : 'Middlegame'
  return isEs ? 'Final' : 'Endgame'
}

function formatMetricDelta(
  delta: number | null | undefined,
  opts: { unit: string; threshold: number; lowerIsBetter?: boolean }
): { text: string; tone: 'good' | 'bad' } | null {
  if (delta === null || delta === undefined || Math.abs(delta) < opts.threshold) return null
  const isPositive = delta > 0
  const arrow = isPositive ? '↗' : '↘'
  const sign = isPositive ? '+' : '-'
  const isGood = opts.lowerIsBetter ? !isPositive : isPositive
  return {
    text: `${arrow} ${sign}${Math.abs(delta)}${opts.unit}`,
    tone: isGood ? 'good' : 'bad'
  }
}

export function PlayerDashboardPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { playerId } = useParams()
  const [searchParams] = useSearchParams()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const { beginActivity, updateActivity, endActivity } = useActivity()

  const [player, setPlayer] = useState<FollowedPlayer | null>(null)
  const [loadingPlayer, setLoadingPlayer] = useState(true)
  const [games, setGames] = useState<Game[]>([])
  const [gameLimit, setGameLimit] = useState(150)
  const [totalGameCount, setTotalGameCount] = useState(0)
  const [gamesPageLoading, setGamesPageLoading] = useState(false)
  const [tournamentHistory, setTournamentHistory] = useState<TournamentHistoryPoint[]>([])
  const [ratingPairings, setRatingPairings] = useState<PlayerPairingHistory[]>([])
  const [clubs, setClubs] = useState<PlayerClub[]>([])
  const [activeTab, setActiveTab] = useState<'overview' | 'tournaments' | 'games' | 'openings' | 'trainer' | 'prep'>(
    'overview'
  )
  const [prepSubMode, setPrepSubMode] = useState<'match' | 'ai'>('match')
  const [timeControlFilter, setTimeControlFilter] = useState<GameTimeControlFilter>('standard')
  const [analyses, setAnalyses] = useState<
    Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
  >(() => new Map())
  const [depthKey, setDepthKey] = useState<keyof typeof DEPTHS>('standard')
  const [onlyPending, setOnlyPending] = useState(true)
  const [fideProfile, setFideProfile] = useState<PlayerFideProfile | null>(null)
  const [fideEditorOpen, setFideEditorOpen] = useState(false)
  const [fideIdInput, setFideIdInput] = useState('')
  const [birthYearInput, setBirthYearInput] = useState('')
  const [stdInput, setStdInput] = useState('')
  const [rpdInput, setRpdInput] = useState('')
  const [blzInput, setBlzInput] = useState('')
  const [lichessUserInput, setLichessUserInput] = useState('')
  const [chessComUserInput, setChessComUserInput] = useState('')
  const [fideBusy, setFideBusy] = useState(false)
  const [pgnSyncBusy, setPgnSyncBusy] = useState(false)
  const [pgnSyncProgress, setPgnSyncProgress] = useState<(OnlineSyncProgress & { startedAt: number }) | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [engineWindow, setEngineWindow] = useState<ProfileTimeWindow>('weighted')
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchProgress, setBatchProgress] = useState<{
    gameIndex: number
    totalGames: number
    gameTitle: string
    ply: number
    totalPlies: number
    activeCount?: number
    completedGames?: number
    percent?: number
  } | null>(null)

  const batchAbortRef = useRef<AbortController | null>(null)
  const maiaRef = useRef<MaiaEnginePool | null>(null)
  const humanLensStopRef = useRef(false)
  const loadedPlayerIdRef = useRef<string | undefined>(undefined)
  const [humanLensBusy, setHumanLensBusy] = useState(false)
  const [humanLensStage, setHumanLensStage] = useState<'idle' | 'downloading' | 'running'>('idle')
  const [humanLensProgress, setHumanLensProgress] = useState({ done: 0, total: 0, pct: 0, active: 0 })

  useBusyTask(
    loadingPlayer,
    isEs ? 'Cargando jugador…' : 'Loading player…',
    player?.name ?? (isEs ? 'Leyendo partidas y análisis.' : 'Reading games and analyses.')
  )
  useBusyTask(gamesPageLoading, isEs ? 'Cargando partidas…' : 'Loading games…', player?.name ?? undefined)

  useEffect(() => {
    if (!playerId) return
    const controller = new AbortController()
    let active = true
    const isNewPlayer = loadedPlayerIdRef.current !== playerId
    if (isNewPlayer) {
      setLoadingPlayer(true)
      defaultTabSetRef.current = false
      setEngineWindow('weighted')
      setGameLimit(150)
      setTotalGameCount(0)
      batchAbortRef.current?.abort()
      setBatchRunning(false)
      setBatchProgress(null)
    } else {
      setGamesPageLoading(true)
    }
    void (async () => {
      try {
        await paintFrame()
        if (!active || controller.signal.aborted) return
        loadedPlayerIdRef.current = playerId
        const found = db.getPlayerRecord(playerId)
        setPlayer(found)
        if (found) {
          setTotalGameCount(db.gameIdsForPlayer(found.id).size)
          const playerGames = db.gamesForPlayer(found.id, gameLimit)
          const analysesMap = db.getGameAnalysesMap(playerGames.map((g) => g.id))

          // Upgrade legacy analyses once in chunks and persist back to SQLite so
          // buildPlayerCoachingProfile never repeats chess.js enrichment on render.
          const legacyUpgrades: Array<{ gameId: string; depth: number; analysis: FullGameAnalysis }> = []
          const budget = createFrameBudget(10)
          for (const g of playerGames) {
            const cached = analysesMap.get(g.id)
            if (!cached || isAnalysisEnriched(cached.analysis)) continue
            try {
              const upgraded = enrichGameAnalysis(buildReplay(g.pgn), cached.analysis)
              analysesMap.set(g.id, { ...cached, analysis: upgraded })
              legacyUpgrades.push({ gameId: g.id, depth: cached.depth, analysis: upgraded })
            } catch {
              // Ignore malformed legacy game
            }
            await budget.maybeYield(controller.signal)
          }
          if (legacyUpgrades.length > 0 && active) {
            await db.batch(async () => {
              for (const item of legacyUpgrades) {
                await db.saveGameAnalysis(item.gameId, item.depth, item.analysis)
              }
            })
          }
          if (!active || controller.signal.aborted) return

          setGames(playerGames)
          setAnalyses(analysesMap)
          setTournamentHistory(db.getPlayerTournamentHistory(found.id))
          setRatingPairings(db.getPlayerPairingHistory(found.id))
          setClubs(db.getPlayerClubs(found.id))
          const savedFide = db.getPlayerFideProfile(found.id)
          setFideProfile(savedFide)
          setFideIdInput(savedFide?.fideId ?? found.fideId ?? '')
          setBirthYearInput(String(savedFide?.birthYear ?? found.birthYear ?? ''))
          setStdInput(savedFide?.standard ? String(savedFide.standard) : '')
          setRpdInput(savedFide?.rapid ? String(savedFide.rapid) : '')
          setBlzInput(savedFide?.blitz ? String(savedFide.blitz) : '')
          const handles = db.getPlayerOnlineHandles(found.id)
          setLichessUserInput(handles.lichessUser ?? '')
          setChessComUserInput(handles.chessComUser ?? '')
        } else {
          setGames([])
          setTournamentHistory([])
          setRatingPairings([])
          setClubs([])
          setAnalyses(new Map())
          setFideProfile(null)
        }
        if (active) {
          setLoadingPlayer(false)
          setGamesPageLoading(false)
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return
        console.error(err)
        if (active) {
          setLoadingPlayer(false)
          setGamesPageLoading(false)
        }
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [db, playerId, revision, gameLimit])

  useEffect(() => {
    if (!player?.fideId) return
    let active = true
    void syncPlayerFideProfileIfNeeded(db, player.id, player.fideId).then(({ profile: synced, updated }) => {
      if (!active || !updated || !synced) return
      setFideProfile(synced)
      setFideIdInput(synced.fideId)
      setBirthYearInput(synced.birthYear ? String(synced.birthYear) : '')
      setStdInput(synced.standard ? String(synced.standard) : '')
      setRpdInput(synced.rapid ? String(synced.rapid) : '')
      setBlzInput(synced.blitz ? String(synced.blitz) : '')
      refresh()
    })
    return () => {
      active = false
    }
  }, [db, player?.id, player?.fideId])

  useEffect(() => {
    return () => {
      batchAbortRef.current?.abort()
      humanLensStopRef.current = true
      maiaRef.current?.destroy()
      maiaRef.current = null
    }
  }, [])

  const tournamentDates = useMemo(() => new Map(tournamentHistory.map((t) => [t.id, t.dateText])), [tournamentHistory])

  const timeFilteredGames = useMemo(
    () => filterGamesByTimeControl(games, timeControlFilter),
    [games, timeControlFilter]
  )

  const timeControlCounts = useMemo(
    () => ({
      standard: games.filter((game) => game.timeControl === 'standard').length,
      rapid: games.filter((game) => game.timeControl === 'rapid').length,
      blitz: games.filter((game) => game.timeControl === 'blitz').length,
      all: games.length
    }),
    [games]
  )

  const profile = useMemo(() => {
    if (!player) return null
    return buildPlayerCoachingProfile(player, timeFilteredGames, analyses, {
      tournamentDates,
      birthYear: fideProfile?.birthYear ?? player.birthYear,
      window: 'weighted',
      fideRating: fideProfile?.standard ?? fideProfile?.rapid ?? fideProfile?.blitz ?? null
    })
  }, [
    player,
    timeFilteredGames,
    analyses,
    tournamentDates,
    fideProfile?.birthYear,
    fideProfile?.standard,
    fideProfile?.rapid,
    fideProfile?.blitz
  ])

  const chessSchool = useMemo(() => (profile ? classifyChessSchool(profile) : null), [profile])

  const chessSchoolEvidence = useMemo(() => {
    if (!chessSchool) return []
    const s = chessSchool.signals
    const items: string[] = []
    if (s.sacrificeRate >= 0.25) {
      items.push(
        isEs
          ? `Sacrificios frecuentes: ${s.sacrificeRate.toFixed(2)} por partida.`
          : `Frequent sacrifices: ${s.sacrificeRate.toFixed(2)} per game.`
      )
    }
    if (s.brilliantRate >= 0.2) {
      items.push(
        isEs
          ? `Jugadas brillantes: ${s.brilliantRate.toFixed(2)} por partida.`
          : `Brilliant moves: ${s.brilliantRate.toFixed(2)} per game.`
      )
    }
    if (s.positional >= 78) {
      items.push(isEs ? `Juego posicional alto (${s.positional}/100).` : `High positional play (${s.positional}/100).`)
    }
    if (s.prophylaxis >= 75) {
      items.push(isEs ? `Profilaxis alta (${s.prophylaxis}/100).` : `High prophylaxis (${s.prophylaxis}/100).`)
    }
    if (s.endgameRatio >= 0.4) {
      items.push(
        isEs
          ? `Llega al final en ${Math.round(s.endgameRatio * 100)}% de sus partidas.`
          : `Reaches an endgame in ${Math.round(s.endgameRatio * 100)}% of games.`
      )
    }
    if (s.openRatio >= 0.6) {
      items.push(
        isEs
          ? `Predominan aperturas abiertas o semiabiertas (${Math.round(s.openRatio * 100)}%).`
          : `Open or semi-open openings dominate (${Math.round(s.openRatio * 100)}%).`
      )
    } else if (s.closedRatio >= 0.5) {
      items.push(
        isEs
          ? `Predominan estructuras cerradas o de flanco (${Math.round(s.closedRatio * 100)}%).`
          : `Closed or flank structures dominate (${Math.round(s.closedRatio * 100)}%).`
      )
    }
    if (s.aggressiveness >= 60) {
      items.push(
        isEs ? `Agresividad alta (${s.aggressiveness}/100).` : `High aggressiveness (${s.aggressiveness}/100).`
      )
    }
    if (s.accuracy >= 82) {
      items.push(
        isEs
          ? `Precisión media alta (${s.accuracy.toFixed(1)}%).`
          : `High average accuracy (${s.accuracy.toFixed(1)}%).`
      )
    }
    return items.slice(0, 4)
  }, [chessSchool, isEs])

  const engineProfile = useMemo(() => {
    if (!player || !profile) return null
    if (engineWindow === 'weighted') return profile
    return buildPlayerCoachingProfile(player, games, analyses, {
      tournamentDates,
      birthYear: fideProfile?.birthYear ?? player.birthYear,
      window: engineWindow,
      fideRating: fideProfile?.standard ?? fideProfile?.rapid ?? fideProfile?.blitz ?? null
    })
  }, [
    player,
    profile,
    games,
    analyses,
    tournamentDates,
    fideProfile?.birthYear,
    fideProfile?.standard,
    fideProfile?.rapid,
    fideProfile?.blitz,
    engineWindow
  ])

  const tournamentProfile = useMemo(() => buildTournamentProfile(tournamentHistory), [tournamentHistory])

  const [gamesColorFilter, setGamesColorFilter] = useState<GameColorFilter>('all')
  const [gamesSortOrder, setGamesSortOrder] = useState<GameSortOrder>('recent')

  const gamesColorCounts = useMemo(() => {
    const list = profile?.games ?? []
    return {
      all: list.length,
      white: list.filter((g) => g.side === 'w').length,
      black: list.filter((g) => g.side === 'b').length
    }
  }, [profile?.games])

  const filteredSortedGames = useMemo(() => {
    const list = profile?.games ?? []
    const byColor = gamesColorFilter === 'all' ? list : list.filter((g) => g.side === gamesColorFilter)
    if (gamesSortOrder === 'recent') return byColor

    const scoreOf = (item: (typeof byColor)[number]) =>
      computeGameQualityScore({
        analyzed: item.analyzed,
        accuracy: item.accuracy,
        acpl: item.acpl,
        blunders: item.blunders,
        mistakes: item.mistakes,
        brilliantMoves: item.brilliantMoves,
        outcome: item.outcome,
        plies: item.plies,
        anomaly: item.anomaly
      })

    return [...byColor].sort((a, b) => {
      if (gamesSortOrder === 'best') return scoreOf(b) - scoreOf(a)
      if (gamesSortOrder === 'accuracy') {
        const aa = a.analyzed && !a.anomaly ? (a.accuracy ?? -1) : -1
        const bb = b.analyzed && !b.anomaly ? (b.accuracy ?? -1) : -1
        return bb - aa
      }
      // 'brilliant'
      const ba = b.brilliantMoves - a.brilliantMoves
      if (ba !== 0) return ba
      return (b.accuracy ?? -1) - (a.accuracy ?? -1)
    })
  }, [profile?.games, gamesColorFilter, gamesSortOrder])

  const gamesPager = usePagination(
    filteredSortedGames,
    12,
    `${playerId}:${profile?.totalGames ?? 0}:${gamesColorFilter}:${gamesSortOrder}`
  )

  const combinedElo = useMemo(
    () =>
      estimateCombinedElo({
        stockfishElo: profile?.estimatedElo ?? null,
        fideProfile,
        averagePerformance: tournamentProfile.averagePerformance,
        games: profile ? toTemporalGames(profile.games) : undefined,
        tournaments: tournamentHistory,
        birthYear: fideProfile?.birthYear ?? player?.birthYear ?? null
      }),
    [profile, fideProfile, tournamentProfile.averagePerformance, tournamentHistory, player?.birthYear]
  )

  const nextMonthForecast = useMemo(
    () =>
      estimateNextMonthFideRating({
        player: {
          id: player?.id ?? '',
          name: player?.name ?? '',
          birthYear: fideProfile?.birthYear ?? player?.birthYear ?? null
        },
        profile: fideProfile
          ? {
              standard: fideProfile.standard,
              rapid: fideProfile.rapid,
              blitz: fideProfile.blitz
            }
          : null,
        tournaments: tournamentHistory,
        pairings: ratingPairings,
        now: new Date()
      }),
    [player?.id, player?.name, player?.birthYear, fideProfile, tournamentHistory, ratingPairings]
  )

  const defaultTabSetRef = useRef(false)
  useEffect(() => {
    const requestedTab = searchParams.get('tab')
    if (!requestedTab) return
    if (requestedTab === 'evolution') {
      defaultTabSetRef.current = true
      setActiveTab('tournaments')
    } else if (requestedTab === 'ai' || requestedTab === 'coach') {
      defaultTabSetRef.current = true
      setActiveTab('prep')
      setPrepSubMode('ai')
    } else if (requestedTab === 'prep') {
      defaultTabSetRef.current = true
      setActiveTab('prep')
      setPrepSubMode('match')
    } else if (
      requestedTab === 'overview' ||
      requestedTab === 'tournaments' ||
      requestedTab === 'games' ||
      requestedTab === 'openings' ||
      requestedTab === 'trainer'
    ) {
      defaultTabSetRef.current = true
      setActiveTab(requestedTab)
    }
  }, [searchParams])

  useEffect(() => {
    if (!player || !profile || defaultTabSetRef.current) return
    defaultTabSetRef.current = true
    if (profile.analyzedGames > 0) setActiveTab('overview')
    else if (tournamentProfile.totalTournaments > 0) setActiveTab('tournaments')
  }, [player, profile, tournamentProfile.totalTournaments])

  const depth = DEPTHS[depthKey]

  const targetGames = useMemo(() => {
    if (!onlyPending) return games
    return games.filter((g) => {
      const cached = analyses.get(g.id)
      // Re-analyze if missing OR if cached without the new style/phase metrics
      return !cached || !cached.analysis.style || !cached.analysis.phaseStats
    })
  }, [games, analyses, onlyPending])

  const runBatchAnalysis = async () => {
    if (!targetGames.length || batchRunning) return
    setBatchRunning(true)
    const controller = new AbortController()
    batchAbortRef.current = controller
    let completed = 0
    const actId = `batch-player-${playerId ?? 'current'}`
    beginActivity(actId, {
      label: isEs ? `Stockfish: ${player?.name ?? ''}` : `Stockfish: ${player?.name ?? ''}`,
      detail: `0 / ${targetGames.length}`,
      percent: 0,
      onCancel: stopBatch
    })

    try {
      await db.batch(async () => {
        const result = await runParallelAnalysis({
          games: targetGames,
          depth,
          signal: controller.signal,
          onProgress: (progress) => {
            setBatchProgress({
              gameIndex: Math.max(1, progress.completed + 1),
              totalGames: progress.total,
              gameTitle: progress.gameTitle ?? `${targetGames[0].white} vs ${targetGames[0].black}`,
              ply: progress.ply,
              totalPlies: progress.totalPlies,
              activeCount: progress.activeCount,
              completedGames: progress.completed,
              percent: progress.percent
            })
            updateActivity(actId, {
              detail: `${progress.completed}/${progress.total} · ${
                progress.activeCount
              } ${isEs ? 'en paralelo' : 'in parallel'}`,
              percent: progress.percent
            })
          },
          onResult: async (game, analysis) => {
            await db.saveGameAnalysis(game.id, depth, analysis)
          }
        })
        completed = result.completed
      })
      if (!controller.signal.aborted) {
        showToast(
          isEs
            ? `Análisis en lote completado (${completed} partidas guardadas en SQLite).`
            : `Batch analysis complete (${completed} games saved to SQLite).`,
          'success'
        )
      }
    } catch (error) {
      if (String((error as Error)?.message) !== 'analysis-stopped') {
        console.error(error)
        showToast(intl.formatMessage({ id: 'errors.engineFailed' }), 'error')
      }
    } finally {
      endActivity(actId)
      batchAbortRef.current = null
      setBatchRunning(false)
      setBatchProgress(null)
      if (completed > 0) refresh()
    }
  }

  const stopBatch = () => {
    batchAbortRef.current?.abort()
  }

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
          setHumanLensProgress({ done: 0, total: 100, pct: 0, active: 0 })
          maia.download()
        } else if (snap.status === 'downloading') {
          setHumanLensStage('downloading')
          setHumanLensProgress({ done: snap.progress, total: 100, pct: snap.progress, active: 0 })
        }
      })
      const cur = maia.getSnapshot()
      if (cur.status === 'idle' || cur.status === 'error') {
        maia.init()
      }
    })
  }

  const stopHumanLensBatch = () => {
    humanLensStopRef.current = true
  }

  const pendingHumanLensCount = useMemo(() => {
    if (!engineProfile) return 0
    return engineProfile.games.filter((g) => {
      if (!g.analyzed || g.anomaly) return false
      const cached = analyses.get(g.game.id)
      return Boolean(cached && !isHumanLensComplete(cached.analysis.humanLens))
    }).length
  }, [engineProfile, analyses])

  const hasPartialHumanLens = useMemo(() => {
    if (!engineProfile) return false
    return engineProfile.games.some((g) => {
      const cached = analyses.get(g.game.id)
      return cached?.analysis.humanLens?.complete === false
    })
  }, [engineProfile, analyses])

  const runHumanLensBatch = async () => {
    if (!engineProfile || humanLensBusy) return
    const pending = engineProfile.games.filter((g) => {
      if (!g.analyzed || g.anomaly) return false
      const cached = analyses.get(g.game.id)
      return cached && !isHumanLensComplete(cached.analysis.humanLens)
    })
    const queue =
      pending.length > 0
        ? pending
        : engineProfile.games.filter((g) => g.analyzed && !g.anomaly && analyses.has(g.game.id))
    if (!queue.length) return

    humanLensStopRef.current = false
    setHumanLensBusy(true)
    setHumanLensStage('running')
    setHumanLensProgress({ done: 0, total: queue.length, pct: 0, active: 0 })
    let completed = 0
    let failed = false
    const activeProgress = new Map<string, number>()
    const emitProgress = () => {
      const activeFraction = [...activeProgress.values()].reduce((sum, value) => sum + value, 0)
      const pct = Math.min(100, Math.round(((completed + activeFraction) / Math.max(1, queue.length)) * 100))
      setHumanLensProgress({ done: completed, total: queue.length, pct, active: activeProgress.size })
    }

    try {
      if (!maiaRef.current) maiaRef.current = new MaiaEnginePool()
      const pool = maiaRef.current
      await ensureMaiaReady(pool)
      if (humanLensStopRef.current) return
      setHumanLensStage('running')

      const updatedMap = new Map(analyses)
      let changed = false
      const concurrency = Math.max(1, Math.min(defaultMaiaConcurrency(), queue.length))
      await db.batch(async () => {
        let nextIndex = 0
        const worker = async () => {
          while (!humanLensStopRef.current) {
            const index = nextIndex
            nextIndex += 1
            if (index >= queue.length) break
            const g = queue[index]
            const cached = updatedMap.get(g.game.id)
            if (!cached) continue
            const bookPlies = (() => {
              try {
                const replay = buildReplay(g.game.pgn)
                return getBookPlyCount(replay.moves.map((m) => m.san))
              } catch {
                return 0
              }
            })()
            const tc = g.game.timeControl ?? 'standard'
            const myAnchorElo =
              fideProfile?.standard ?? fideProfile?.rapid ?? fideProfile?.blitz ?? engineProfile.estimatedElo ?? 1450
            const myMaiaElo = engineProfile.humanLens?.maiaBlitzElo ?? otbToMaiaBlitzElo(myAnchorElo, tc)
            const oppOtbElo = opponentEloFromGame(g.game, g.side)
            const oppMaiaElo = oppOtbElo !== null ? otbToMaiaBlitzElo(oppOtbElo, tc) : undefined
            const whiteOpponentMaiaElo = g.side === 'w' ? oppMaiaElo : g.side === 'b' ? myMaiaElo : undefined
            const blackOpponentMaiaElo = g.side === 'b' ? oppMaiaElo : g.side === 'w' ? myMaiaElo : undefined
            activeProgress.set(g.game.id, 0)
            emitProgress()
            try {
              await pool.runExclusive(async (engine) => {
                const lens = await analyzeGameHumanLens(engine, cached.analysis, {
                  bookPlies,
                  timeControl: tc,
                  whiteOpponentMaiaElo,
                  blackOpponentMaiaElo,
                  previousLens: cached.analysis.humanLens,
                  shouldStop: () => humanLensStopRef.current,
                  onPartial: async (partial) => {
                    const partialAnalysis: FullGameAnalysis = { ...cached.analysis, humanLens: partial }
                    await db.saveGameAnalysis(g.game.id, cached.depth, partialAnalysis)
                    updatedMap.set(g.game.id, { ...cached, analysis: partialAnalysis })
                    changed = true
                    const done = partial.progress?.movesDone ?? 0
                    const total = partial.progress?.movesTotal ?? 0
                    activeProgress.set(g.game.id, total > 0 ? done / total : 0)
                    emitProgress()
                  },
                  onProgress: (done, total) => {
                    activeProgress.set(g.game.id, total > 0 ? done / total : 0)
                    emitProgress()
                  }
                })
                if (humanLensStopRef.current) return
                const nextAnalysis: FullGameAnalysis = { ...cached.analysis, humanLens: lens }
                await db.saveGameAnalysis(g.game.id, cached.depth, nextAnalysis)
                updatedMap.set(g.game.id, { ...cached, analysis: nextAnalysis })
                changed = true
                completed += 1
              })
            } catch (error) {
              if ((error as Error)?.message !== 'human-lens-stopped') {
                console.error(error)
                failed = true
                humanLensStopRef.current = true
              }
            } finally {
              activeProgress.delete(g.game.id)
              emitProgress()
            }
          }
        }
        await Promise.all(Array.from({ length: concurrency }, () => worker()))
      })

      if (changed) setAnalyses(updatedMap)
      if (failed) {
        showToast(isEs ? 'No se pudo completar la auditoría Maia-3.' : 'Could not complete Maia-3 audit.', 'error')
      } else if (humanLensStopRef.current) {
        showToast(
          isEs
            ? 'Progreso de Maia-3 guardado. Puedes continuar donde quedó.'
            : 'Maia-3 progress saved. You can resume where it left off.',
          'info'
        )
      } else if (completed > 0) {
        showToast(
          isEs
            ? `Lente Humano Maia-3 completado (${completed} partidas guardadas en SQLite).`
            : `Maia-3 Human Lens complete (${completed} games saved to SQLite).`,
          'success'
        )
      }
    } catch (error) {
      if (String((error as Error)?.message) !== 'human-lens-stopped') {
        console.error(error)
        showToast(isEs ? 'No se pudo completar la auditoría Maia-3.' : 'Could not complete Maia-3 audit.', 'error')
      }
    } finally {
      setHumanLensBusy(false)
      setHumanLensStage('idle')
      setHumanLensProgress({ done: 0, total: 0, pct: 0, active: 0 })
    }
  }

  const handleFetchFide = async (overrideId?: string) => {
    if (!player || fideBusy) return
    const cleaned = cleanFideId(overrideId ?? fideIdInput)
    if (!cleaned) {
      showToast(isEs ? 'Ingresa un ID FIDE válido (ej. 12345678).' : 'Enter a valid FIDE ID (e.g. 12345678).', 'error')
      return
    }
    setFideBusy(true)
    try {
      const fetched = await fetchFideProfile(cleaned)
      await db.savePlayerFideProfile(player.id, fetched)
      setFideProfile(fetched)
      setFideIdInput(fetched.fideId)
      setBirthYearInput(fetched.birthYear ? String(fetched.birthYear) : '')
      setStdInput(fetched.standard ? String(fetched.standard) : '')
      setRpdInput(fetched.rapid ? String(fetched.rapid) : '')
      setBlzInput(fetched.blitz ? String(fetched.blitz) : '')
      setFideEditorOpen(false)
      refresh()
      showToast(
        isEs
          ? `Perfil FIDE ${fetched.fideId} descargado y guardado en SQLite.`
          : `FIDE profile ${fetched.fideId} saved to SQLite.`,
        'success'
      )
    } catch (err) {
      showToast((err as Error)?.message ?? 'Error FIDE', 'error')
    } finally {
      setFideBusy(false)
    }
  }

  const handleSaveFideManual = async () => {
    if (!player) return
    await db.savePlayerOnlineHandles(player.id, {
      lichessUser: lichessUserInput,
      chessComUser: chessComUserInput
    })
    const cleaned = cleanFideId(fideIdInput)
    if (!cleaned) {
      setFideEditorOpen(false)
      refresh()
      showToast(
        isEs ? 'Cuentas Lichess/Chess.com guardadas en SQLite.' : 'Lichess/Chess.com handles saved to SQLite.',
        'success'
      )
      return
    }
    const toNum = (s: string) => {
      const n = Number(s.trim())
      return Number.isFinite(n) && n > 0 ? Math.round(n) : null
    }
    const nextProfile: PlayerFideProfile = {
      fideId: cleaned,
      name: fideProfile?.name ?? player.name,
      federation: fideProfile?.federation ?? player.federation,
      title: fideProfile?.title ?? player.title,
      birthYear: toNum(birthYearInput),
      standard: toNum(stdInput),
      rapid: toNum(rpdInput),
      blitz: toNum(blzInput),
      updatedAt: new Date().toISOString(),
      manual: true
    }
    await db.savePlayerFideProfile(player.id, nextProfile)
    setFideProfile(nextProfile)
    setFideEditorOpen(false)
    refresh()
    showToast(isEs ? 'Datos guardados en SQLite.' : 'Profile data saved to SQLite.', 'success')
  }

  const handleSyncOnlineGames = async () => {
    if (!player || pgnSyncBusy) return
    setPgnSyncBusy(true)
    const startedAt = Date.now()
    setPgnSyncProgress({
      phase: 'broadcasts',
      added: 0,
      duplicates: 0,
      discarded: 0,
      fetched: 0,
      startedAt
    })
    try {
      await db.savePlayerOnlineHandles(player.id, {
        lichessUser: lichessUserInput,
        chessComUser: chessComUserInput
      })
      const summary = await syncPlayerOnlineGames(db, player, {
        onProgress: (progress) => setPgnSyncProgress({ ...progress, startedAt })
      })
      refresh()
      if (summary.added > 0) {
        showToast(
          isEs
            ? `+${summary.added} ${summary.added === 1 ? 'nueva partida importada' : 'nuevas partidas importadas'} (${summary.duplicates} ya existían).`
            : `+${summary.added} new ${summary.added === 1 ? 'game imported' : 'games imported'} (${summary.duplicates} already saved).`,
          'success'
        )
      } else if (summary.fetched > 0) {
        showToast(
          isEs
            ? `Sin partidas nuevas (${summary.duplicates} ya estaban en SQLite).`
            : `No new games (${summary.duplicates} already in SQLite).`,
          'info'
        )
      } else {
        showToast(
          isEs
            ? 'No se encontraron PGNs en Chess-Results ni Lichess Broadcasts. Puedes agregar su usuario de Lichess o Chess.com en "Editar perfil".'
            : 'No PGNs found on Chess-Results or Lichess Broadcasts. You can add their Lichess or Chess.com username in "Edit profile".',
          'info'
        )
      }
    } catch (err) {
      console.error(err)
      showToast(
        isEs
          ? 'Error al buscar PGNs en Chess-Results/Lichess/Chess.com.'
          : 'Failed to fetch PGNs from Chess-Results/Lichess/Chess.com.',
        'error'
      )
    } finally {
      setPgnSyncBusy(false)
      setPgnSyncProgress(null)
    }
  }

  const insights = useMemo(() => {
    if (!profile) return []
    const items: string[] = []

    if (fideProfile && (fideProfile.standard || fideProfile.rapid || fideProfile.blitz)) {
      const parts = [
        fideProfile.standard ? `${isEs ? 'Clásico' : 'STD'} ${fideProfile.standard}` : null,
        fideProfile.rapid ? `${isEs ? 'Rápido' : 'RPD'} ${fideProfile.rapid}` : null,
        fideProfile.blitz ? `Blitz ${fideProfile.blitz}` : null
      ].filter(Boolean)
      if (parts.length) {
        items.push(
          isEs
            ? `Rating oficial FIDE (${fideProfile.fideId}): ${parts.join(' · ')}.`
            : `Official FIDE rating (${fideProfile.fideId}): ${parts.join(' · ')}.`
        )
      }
    }

    if (tournamentProfile.scoredTournaments > 0) {
      const perfText =
        tournamentProfile.averagePerformance !== null
          ? isEs
            ? ` · performance media ${Math.round(tournamentProfile.averagePerformance)}`
            : ` · avg performance ${Math.round(tournamentProfile.averagePerformance)}`
          : ''
      items.push(
        isEs
          ? `Rendimiento en torneos: ${tournamentProfile.totalPoints}/${tournamentProfile.totalRounds} pts (${tournamentProfile.overallScorePercent ?? '—'}%) en ${tournamentProfile.scoredTournaments} torneos${perfText}${tournamentProfile.podiumFinishes > 0 ? ` · ${tournamentProfile.podiumFinishes} podios` : ''}.`
          : `Tournament record: ${tournamentProfile.totalPoints}/${tournamentProfile.totalRounds} pts (${tournamentProfile.overallScorePercent ?? '—'}%) across ${tournamentProfile.scoredTournaments} events${perfText}${tournamentProfile.podiumFinishes > 0 ? ` · ${tournamentProfile.podiumFinishes} podiums` : ''}.`
      )
    }

    if (tournamentProfile.yearsPlaying !== null) {
      const oppElo = tournamentProfile.averageOpponentElo ?? profile.avgOpponentElo
      items.push(
        isEs
          ? `Actividad: ${tournamentProfile.yearsPlaying} años jugando (${tournamentProfile.firstYear}–${tournamentProfile.lastYear}) · ${tournamentProfile.avgTournamentsPerYear ?? '—'} torneos/año · ${tournamentProfile.avgGamesPerYear ?? '—'} partidas/año${oppElo ? ` · Elo promedio de rivales ~${oppElo}` : ''}.`
          : `Activity: ${tournamentProfile.yearsPlaying} years active (${tournamentProfile.firstYear}–${tournamentProfile.lastYear}) · ${tournamentProfile.avgTournamentsPerYear ?? '—'} tournaments/yr · ${tournamentProfile.avgGamesPerYear ?? '—'} games/yr${oppElo ? ` · Avg opponent Elo ~${oppElo}` : ''}.`
      )
    }

    if (combinedElo.elo !== null) {
      const sigmaPart = combinedElo.sigma != null ? ` ±${combinedElo.sigma}` : ''
      const trendLabel = formatStrengthTrend(combinedElo.trendEloPerYear, combinedElo.trendDirection, isEs)
      const trendPart = trendLabel ? ` · ${trendLabel}` : ''
      items.push(
        isEs
          ? `Fuerza de juego estimada: ~${combinedElo.elo}${sigmaPart} Elo${trendPart} (filtro temporal con ${profile.analyzedGames > 0 ? 'Stockfish, ' : ''}FIDE y performances de torneo).`
          : `Estimated playing strength: ~${combinedElo.elo}${sigmaPart} Elo${trendPart} (temporal model over ${profile.analyzedGames > 0 ? 'Stockfish, ' : ''}FIDE & tournament performances).`
      )
    }

    const activeProfile = engineProfile ?? profile
    if (activeProfile.analyzedGames === 0) return items

    const ev = activeProfile.evolution
    if (ev) {
      const accD = ev.accuracyDelta
      const acplD = ev.acplDelta
      const phaseChanges = (['opening', 'middlegame', 'endgame'] as GamePhase[])
        .map((p) => ({ phase: p, delta: ev.phases[p] }))
        .filter((x): x is { phase: GamePhase; delta: number } => x.delta !== null && Math.abs(x.delta) >= 4)
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      if (
        (accD !== null && Math.abs(accD) >= 2.5) ||
        (acplD !== null && Math.abs(acplD) >= 6) ||
        phaseChanges.length > 0
      ) {
        const parts: string[] = []
        if (accD !== null && Math.abs(accD) >= 1.5) {
          parts.push(isEs ? `precisión ${accD > 0 ? `+${accD}` : accD}%` : `accuracy ${accD > 0 ? `+${accD}` : accD}%`)
        }
        if (acplD !== null && Math.abs(acplD) >= 4) {
          parts.push(`ACPL ${acplD > 0 ? `+${acplD}` : acplD} CP`)
        }
        if (phaseChanges.length > 0) {
          const top = phaseChanges[0]
          parts.push(`${phaseLabel(top.phase, isEs).toLowerCase()} ${top.delta > 0 ? `+${top.delta}` : top.delta}%`)
        }
        items.push(
          isEs
            ? `Evolución reciente (${ev.comparedGames.recent} vs ${ev.comparedGames.previous} partidas): ${parts.join(' · ')}.`
            : `Recent evolution (${ev.comparedGames.recent} vs ${ev.comparedGames.previous} games): ${parts.join(' · ')}.`
        )
      }
    }

    const phaseEntries = [
      { key: 'opening' as const, label: phaseLabel('opening', isEs), acc: activeProfile.phases.opening.avgAccuracy },
      {
        key: 'middlegame' as const,
        label: phaseLabel('middlegame', isEs),
        acc: activeProfile.phases.middlegame.avgAccuracy
      },
      { key: 'endgame' as const, label: phaseLabel('endgame', isEs), acc: activeProfile.phases.endgame.avgAccuracy }
    ].filter((e): e is { key: GamePhase; label: string; acc: number } => e.acc !== null)

    if (phaseEntries.length >= 2) {
      const sorted = [...phaseEntries].sort((a, b) => b.acc - a.acc)
      const best = sorted[0]
      const weakest = sorted[sorted.length - 1]
      items.push(
        isEs
          ? `Fase más sólida: ${best.label} (${best.acc}%). Prioridad de entrenamiento: ${weakest.label} (${weakest.acc}%).`
          : `Strongest phase: ${best.label} (${best.acc}%). Training focus: ${weakest.label} (${weakest.acc}%).`
      )
    }

    if (activeProfile.style.tactical !== null && activeProfile.style.positional !== null) {
      const diff = activeProfile.style.tactical - activeProfile.style.positional
      if (Math.abs(diff) >= 6) {
        items.push(
          diff > 0
            ? isEs
              ? `Perfil más fuerte en táctica (${activeProfile.style.tactical}%) que en juego posicional (${activeProfile.style.positional}%).`
              : `Stronger in tactics (${activeProfile.style.tactical}%) than positional play (${activeProfile.style.positional}%).`
            : isEs
              ? `Perfil más sólido en estrategia/posición (${activeProfile.style.positional}%) que en táctica aguda (${activeProfile.style.tactical}%).`
              : `Stronger in positional play (${activeProfile.style.positional}%) than sharp tactics (${activeProfile.style.tactical}%).`
        )
      }
    }

    if (activeProfile.asWhite.avgAccuracy !== null && activeProfile.asBlack.avgAccuracy !== null) {
      const colorDiff = Math.round((activeProfile.asWhite.avgAccuracy - activeProfile.asBlack.avgAccuracy) * 10) / 10
      if (Math.abs(colorDiff) >= 5) {
        items.push(
          colorDiff > 0
            ? isEs
              ? `Mejor precisión con Blancas (${activeProfile.asWhite.avgAccuracy}%) que con Negras (${activeProfile.asBlack.avgAccuracy}%).`
              : `Higher accuracy with White (${activeProfile.asWhite.avgAccuracy}%) than Black (${activeProfile.asBlack.avgAccuracy}%).`
            : isEs
              ? `Mejor precisión con Negras (${activeProfile.asBlack.avgAccuracy}%) que con Blancas (${activeProfile.asWhite.avgAccuracy}%).`
              : `Higher accuracy with Black (${activeProfile.asBlack.avgAccuracy}%) than White (${activeProfile.asWhite.avgAccuracy}%).`
        )
      }
    }

    const endgamePct = Math.round((activeProfile.reachedDistribution.endgame / activeProfile.analyzedGames) * 100)
    items.push(
      isEs
        ? `${endgamePct}% de las partidas analizadas llegaron a final (${activeProfile.reachedDistribution.endgame}/${activeProfile.analyzedGames}).`
        : `${endgamePct}% of analyzed games reached an endgame (${activeProfile.reachedDistribution.endgame}/${activeProfile.analyzedGames}).`
    )

    return items
  }, [
    profile,
    engineProfile,
    fideProfile,
    tournamentProfile,
    combinedElo.elo,
    combinedElo.sigma,
    combinedElo.trendEloPerYear,
    combinedElo.trendDirection,
    isEs
  ])

  if (loadingPlayer) {
    return (
      <div className="page">
        <LoadingState
          title={isEs ? 'Cargando perfil del jugador...' : 'Loading player profile...'}
          subtitle={
            isEs
              ? 'Procesando torneos, partidas y análisis Stockfish.'
              : 'Processing tournaments, games, and Stockfish analyses.'
          }
        />
      </div>
    )
  }

  if (!player || !profile || !engineProfile) {
    return (
      <div className="page">
        <SmartBackLink fallbackTo="/following" fallbackLabel={intl.formatMessage({ id: 'nav.following' })} />
        <div className="empty-state">
          <h2>{isEs ? 'Jugador no encontrado' : 'Player not found'}</h2>
          <Link to="/following" className="button button--primary">
            {intl.formatMessage({ id: 'common.back' })}
          </Link>
        </div>
      </div>
    )
  }

  const resolvedFideId = cleanFideId(fideProfile?.fideId ?? player.fideId ?? '')
  const safeFideId = resolvedFideId && /^\d{4,12}$/.test(resolvedFideId) ? resolvedFideId : null
  const resolvedBirthYear = fideProfile?.birthYear ?? player.birthYear
  const resolvedAge = ageFromBirthYear(resolvedBirthYear)
  const isFollowingPlayer = db.isFollowing(player.id)
  const isPrimaryFavorite = db.getPrimaryFavoriteId() === player.id
  const savedHandles = db.getPlayerOnlineHandles(player.id)

  const renderRepertoireTable = (title: string, rows: OpeningRepertoireRow[]) => (
    <div className="coach-card">
      <div className="coach-card__head">
        <h3>{title}</h3>
        <span className="soft-badge">{rows.length}</span>
      </div>
      {rows.length ? (
        <div className="table-scroll">
          <table className="repertoire-table">
            <thead>
              <tr>
                <th>ECO</th>
                <th className="align-left">{isEs ? 'Apertura / Defensa' : 'Opening / Defense'}</th>
                <th>{isEs ? 'Part.' : 'G'}</th>
                <th>{isEs ? 'Score' : 'Score'}</th>
                <th>{isEs ? 'Prec.' : 'Acc.'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.eco}-${row.name}`}>
                  <td>
                    <span className="fed-badge">{row.eco}</span>
                  </td>
                  <td className="align-left">
                    <strong>{row.name}</strong>
                  </td>
                  <td>{row.games}</td>
                  <td>{row.scorePercent}%</td>
                  <td>{row.avgAccuracy !== null ? `${row.avgAccuracy}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty-copy">
          {isEs ? 'Sin partidas analizadas con este color.' : 'No analyzed games with this color.'}
        </p>
      )}
    </div>
  )

  const pgnSyncBase =
    pgnSyncProgress?.phase === 'chessresults'
      ? 5
      : pgnSyncProgress?.phase === 'broadcasts'
        ? 15
        : pgnSyncProgress?.phase === 'lichess'
          ? 40
          : pgnSyncProgress?.phase === 'chesscom'
            ? 60
            : 60
  const pgnSyncPercent = pgnSyncProgress
    ? pgnSyncProgress.phase === 'saving'
      ? Math.min(100, 60 + Math.round(((pgnSyncProgress.index ?? 0) / Math.max(1, pgnSyncProgress.total ?? 1)) * 40))
      : pgnSyncBase
    : 0
  const pgnSyncElapsed = pgnSyncProgress ? Math.max(0, (Date.now() - pgnSyncProgress.startedAt) / 1000) : 0
  const pgnSyncEta =
    pgnSyncProgress?.phase === 'saving' && pgnSyncProgress.index && pgnSyncProgress.total && pgnSyncProgress.index > 0
      ? (pgnSyncElapsed / pgnSyncProgress.index) * Math.max(0, pgnSyncProgress.total - pgnSyncProgress.index)
      : null
  const pgnSyncStageLabel = pgnSyncProgress
    ? pgnSyncProgress.phase === 'chessresults'
      ? isEs
        ? 'Buscando PGNs en Chess-Results…'
        : 'Searching PGNs on Chess-Results…'
      : pgnSyncProgress.phase === 'broadcasts'
        ? pgnSyncProgress.detail
          ? isEs
            ? `Descargando torneo OTB: ${pgnSyncProgress.detail}`
            : `Downloading OTB tournament: ${pgnSyncProgress.detail}`
          : isEs
            ? 'Buscando en Lichess Broadcasts (OTB)…'
            : 'Searching Lichess Broadcasts (OTB)…'
        : pgnSyncProgress.phase === 'lichess'
          ? isEs
            ? 'Buscando en Lichess…'
            : 'Searching Lichess…'
          : pgnSyncProgress.phase === 'chesscom'
            ? isEs
              ? 'Buscando en Chess.com…'
              : 'Searching Chess.com…'
            : isEs
              ? `Guardando partida ${pgnSyncProgress.index ?? 0} de ${pgnSyncProgress.total ?? 0}…`
              : `Saving game ${pgnSyncProgress.index ?? 0} of ${pgnSyncProgress.total ?? 0}…`
    : ''

  return (
    <div className="page player-dashboard">
      <SmartBackLink fallbackTo="/following" fallbackLabel={intl.formatMessage({ id: 'nav.following' })} />

      <header className="player-hero">
        <div className="player-hero__top">
          <div className="player-hero__identity">
            <div className="player-avatar">{player.name.slice(0, 1)}</div>
            <div className="player-hero__title-block">
              <div className="title-row">
                {isPrimaryFavorite ? (
                  <span className="primary-fav-badge">★ {isEs ? 'Favorita principal' : 'Primary'}</span>
                ) : null}
                {player.title ? <span className="title-badge">{player.title}</span> : null}
                <span className="fed-badge">
                  <FederationFlag code={fideProfile?.federation ?? player.federation} />
                </span>
                {profile.archetype ? (
                  <span className="soft-badge archetype-pill--inline">
                    <ArchetypeIcon id={profile.archetype.id} size={12} />
                    {isEs ? profile.archetype.nameEs : profile.archetype.nameEn}
                  </span>
                ) : null}
                {player.club ? <span className="soft-badge">{player.club}</span> : null}
              </div>

              <h1>{player.name}</h1>

              <div className="player-hero__ids">
                {safeFideId ? (
                  <a
                    className="player-id-chip player-id-chip--fide"
                    href={`https://ratings.fide.com/profile/${safeFideId}`}
                    target="_blank"
                    rel="noreferrer"
                    title={
                      isEs ? 'Abrir ficha oficial en ratings.fide.com' : 'Open official profile on ratings.fide.com'
                    }
                  >
                    FIDE ID {safeFideId} <ExternalLink size={11} />
                  </a>
                ) : (
                  <button type="button" className="player-id-chip" onClick={() => setFideEditorOpen(true)}>
                    {isEs ? '+ Agregar ID FIDE' : '+ Add FIDE ID'}
                  </button>
                )}

                {resolvedAge !== null ? (
                  <span className="player-id-chip">
                    {resolvedAge} {isEs ? 'años' : 'y/o'} ({resolvedBirthYear}){' · '}
                    {ageGroupLabel(ageGroupFromBirthYear(resolvedBirthYear), isEs)}
                  </span>
                ) : null}

                {savedHandles.lichessUser ? (
                  <a
                    className="player-id-chip"
                    href={`https://lichess.org/@/${encodeURIComponent(savedHandles.lichessUser)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Lichess @{savedHandles.lichessUser} <ExternalLink size={11} />
                  </a>
                ) : null}

                {savedHandles.chessComUser ? (
                  <a
                    className="player-id-chip"
                    href={`https://www.chess.com/member/${encodeURIComponent(savedHandles.chessComUser)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Chess.com @{savedHandles.chessComUser} <ExternalLink size={11} />
                  </a>
                ) : null}
              </div>
            </div>
          </div>

          <div className="player-hero__actions">
            <Link
              to={`/following/compare?mode=sim&simMode=play&clone=${encodeURIComponent(player.id)}`}
              className="button button--primary button--sm"
              title={
                isEs
                  ? 'Jugar una partida de entrenamiento contra el clon calibrado de este jugador'
                  : 'Play a training game against this player’s calibrated clone'
              }
            >
              <Swords size={14} />
              {isEs ? 'Jugar vs Clon' : 'Play vs Clone'}
            </Link>
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={async () => {
                await db.toggleFollow(player.id)
                refresh()
              }}
            >
              <Heart size={14} fill={isFollowingPlayer ? 'currentColor' : 'none'} />{' '}
              {isFollowingPlayer ? (isEs ? 'Siguiendo' : 'Following') : isEs ? 'Seguir' : 'Follow'}
            </button>
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={handleSyncOnlineGames}
              disabled={pgnSyncBusy}
              title={
                isEs
                  ? 'Buscar partidas nuevas en Chess-Results, Lichess Broadcasts (OTB), Lichess y Chess.com'
                  : 'Search for new games on Chess-Results, Lichess Broadcasts (OTB), Lichess, and Chess.com'
              }
            >
              {pgnSyncBusy ? <LoaderCircle size={14} className="spin" /> : <Globe size={14} />}
              {pgnSyncBusy ? (isEs ? 'Buscando...' : 'Searching...') : isEs ? 'Buscar PGNs' : 'Find PGNs'}
            </button>
            <details className="action-menu">
              <summary className="button button--outline button--sm">
                {isEs ? 'Más' : 'More'} <ChevronDown size={14} />
              </summary>
              <div className="action-menu__list">
                {safeFideId ? (
                  <button
                    type="button"
                    className="action-menu__item"
                    onClick={(e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open')
                      void handleFetchFide(safeFideId)
                    }}
                    disabled={fideBusy}
                  >
                    {fideBusy ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
                    {isEs ? 'Actualizar FIDE' : 'Refresh FIDE'}
                  </button>
                ) : null}
                {isFollowingPlayer ? (
                  <button
                    type="button"
                    className="action-menu__item"
                    onClick={async (e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open')
                      await db.setPrimaryFavoriteId(isPrimaryFavorite ? null : player.id)
                      refresh()
                    }}
                  >
                    <Star size={14} fill={isPrimaryFavorite ? 'currentColor' : 'none'} />
                    {isPrimaryFavorite
                      ? isEs
                        ? 'Quitar principal'
                        : 'Unset primary'
                      : isEs
                        ? 'Hacer principal'
                        : 'Set primary'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="action-menu__item"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open')
                    setFideEditorOpen((v) => !v)
                  }}
                >
                  <Pencil size={14} />
                  {isEs ? 'Editar perfil' : 'Edit profile'}
                </button>
                <button
                  type="button"
                  className="action-menu__item"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open')
                    setExportOpen(true)
                  }}
                  title={
                    isEs
                      ? 'Descargar el perfil en HTML o las partidas en PGN (todas o por torneo)'
                      : 'Download the profile as HTML or the games as PGN (all or by tournament)'
                  }
                >
                  <Download size={14} />
                  {isEs ? 'Descargar' : 'Download'}
                </button>
              </div>
            </details>
          </div>
        </div>

        <div className="player-hero__summary">
          <div className="player-hero__stat">
            <span className="player-hero__stat-label">{isEs ? 'FIDE Clásico' : 'FIDE Standard'}</span>
            <strong className="player-hero__stat-value">{fideProfile?.standard ?? '—'}</strong>
            <span className="player-hero__stat-sub">
              RPD {fideProfile?.rapid ?? '—'} · BLZ {fideProfile?.blitz ?? '—'}
            </span>
          </div>
          <div
            className="player-hero__stat"
            title={
              isEs
                ? 'Estimación temporal con filtro de Kalman que pondera partidas recientes, torneos e historial FIDE.'
                : 'Temporal Kalman filter estimate weighting recent games, tournaments, and FIDE history.'
            }
          >
            <span className="player-hero__stat-label">{isEs ? 'Fuerza estimada' : 'Estimated Elo'}</span>
            <strong className="player-hero__stat-value">
              {combinedElo.elo ?? '—'}
              {combinedElo.sigma != null ? <span className="elo-sigma">±{combinedElo.sigma}</span> : null}
            </strong>
            <span className="player-hero__stat-sub">
              {combinedElo.trendDirection ? (
                <>
                  <span className={`elo-trend elo-trend--${combinedElo.trendDirection}`}>
                    {formatStrengthTrend(combinedElo.trendEloPerYear, combinedElo.trendDirection, isEs)}
                  </span>
                  {' · '}
                </>
              ) : null}
              {profile.overall.avgAcpl !== null
                ? `ACPL ${profile.overall.avgAcpl}`
                : isEs
                  ? 'FIDE + Torneos'
                  : 'FIDE + Events'}
            </span>
          </div>
          <div className="player-hero__stat">
            <span className="player-hero__stat-label">
              {intl.formatMessage({ id: 'following.tournaments' })} · {isEs ? 'Score' : 'Score'}
            </span>
            <strong className="player-hero__stat-value">
              {player.tournamentsCount}
              {tournamentProfile.overallScorePercent !== null ? (
                <span className="elo-sigma">· {formatNumber(tournamentProfile.overallScorePercent, locale)}%</span>
              ) : null}
            </strong>
            <span className="player-hero__stat-sub">
              {tournamentProfile.averagePerformance
                ? `Perf ${Math.round(tournamentProfile.averagePerformance)}`
                : tournamentProfile.yearsPlaying !== null
                  ? `${tournamentProfile.yearsPlaying} ${isEs ? 'años' : 'yrs'} (${tournamentProfile.firstYear}–${tournamentProfile.lastYear})`
                  : isEs
                    ? 'En torneos'
                    : 'Across events'}
            </span>
          </div>
          <div className="player-hero__stat">
            <span className="player-hero__stat-label">{isEs ? 'Partidas PGN' : 'PGN analysis'}</span>
            <strong className="player-hero__stat-value">
              {profile.analyzedGames}/{profile.totalGames}
            </strong>
            <span className="player-hero__stat-sub">
              {profile.overall.avgAccuracy !== null
                ? `${profile.overall.avgAccuracy}% ${isEs ? 'precisión' : 'acc.'}`
                : isEs
                  ? 'Analizadas'
                  : 'Analyzed'}
            </span>
          </div>
        </div>
      </header>

      {pgnSyncProgress ? (
        <div className="fide-progress fide-progress--inline" role="status" aria-live="polite">
          <div className="fide-progress__head">
            <span className="kicker">
              <LoaderCircle size={13} className="spin" /> {isEs ? 'Buscando PGNs nuevos' : 'Searching for new PGNs'}
            </span>
            <strong>{pgnSyncPercent}%</strong>
          </div>
          <div className="progress-track progress-track--thick">
            <span style={{ width: `${pgnSyncPercent}%` }} />
          </div>
          <div className="fide-progress__meta">
            <strong>{pgnSyncStageLabel}</strong>
            <span>
              {pgnSyncProgress.fetched} {isEs ? 'encontradas' : 'found'} · {pgnSyncProgress.added}{' '}
              {isEs ? 'nuevas' : 'new'} · {pgnSyncProgress.duplicates} {isEs ? 'ya existían' : 'already saved'} ·{' '}
              {formatDuration(pgnSyncElapsed)}
              {pgnSyncEta !== null ? ` · ~${formatDuration(pgnSyncEta)} ${isEs ? 'restantes' : 'left'}` : ''}
            </span>
          </div>
        </div>
      ) : null}

      {fideEditorOpen ? (
        <section className="fide-editor-card">
          <div className="fide-editor-card__top">
            <label className="field">
              <span>ID FIDE</span>
              <input
                value={fideIdInput}
                onChange={(e) => setFideIdInput(e.target.value)}
                placeholder="12345678"
                inputMode="numeric"
              />
            </label>
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={() => handleFetchFide()}
              disabled={fideBusy || !fideIdInput.trim()}
            >
              {fideBusy ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}
              {isEs ? 'Descargar datos FIDE' : 'Fetch FIDE profile'}
            </button>
          </div>
          <div className="fide-editor-card__grid">
            <label className="field">
              <span>{isEs ? 'Año nacimiento' : 'Birth year'}</span>
              <input
                value={birthYearInput}
                onChange={(e) => setBirthYearInput(e.target.value)}
                placeholder="YYYY"
                inputMode="numeric"
              />
            </label>
            <label className="field">
              <span>{isEs ? 'Elo Clásico (STD)' : 'Standard Elo'}</span>
              <input
                value={stdInput}
                onChange={(e) => setStdInput(e.target.value)}
                placeholder="1450"
                inputMode="numeric"
              />
            </label>
            <label className="field">
              <span>{isEs ? 'Elo Rápido (RPD)' : 'Rapid Elo'}</span>
              <input
                value={rpdInput}
                onChange={(e) => setRpdInput(e.target.value)}
                placeholder="1420"
                inputMode="numeric"
              />
            </label>
            <label className="field">
              <span>Elo Blitz</span>
              <input
                value={blzInput}
                onChange={(e) => setBlzInput(e.target.value)}
                placeholder="1400"
                inputMode="numeric"
              />
            </label>
            <label className="field">
              <span>{isEs ? 'Usuario Lichess (opcional)' : 'Lichess username (optional)'}</span>
              <input
                value={lichessUserInput}
                onChange={(e) => setLichessUserInput(e.target.value)}
                placeholder="username o URL"
                autoCapitalize="none"
              />
            </label>
            <label className="field">
              <span>{isEs ? 'Usuario Chess.com (opcional)' : 'Chess.com username (optional)'}</span>
              <input
                value={chessComUserInput}
                onChange={(e) => setChessComUserInput(e.target.value)}
                placeholder="username o URL"
                autoCapitalize="none"
              />
            </label>
          </div>
          <div className="fide-editor-card__foot">
            <small className="muted">
              {isEs
                ? 'Nota: La descarga automática usa el espejo público de Lichess (puede tardar 24–72 h tras el cambio de mes de FIDE). Si guardas datos manualmente desde ratings.fide.com, se respetarán en los cálculos de emparejamiento.'
                : 'Note: Auto-fetch uses Lichess’s public FIDE mirror (which can lag 24–72h on monthly FIDE updates). Manual edits from ratings.fide.com are preserved in pairings.'}
            </small>
            <button type="button" className="button button--outline button--sm" onClick={handleSaveFideManual}>
              {intl.formatMessage({ id: 'common.save' })}
            </button>
          </div>
        </section>
      ) : null}

      <div className="player-nav-row">
        <nav className="dash-tabs" role="tablist" aria-label={player.name}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            className={cx('dash-tab', activeTab === 'overview' && 'is-active')}
            onClick={() => setActiveTab('overview')}
          >
            <BarChart3 size={15} /> {isEs ? 'Resumen' : 'Overview'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tournaments'}
            className={cx('dash-tab', activeTab === 'tournaments' && 'is-active')}
            onClick={() => setActiveTab('tournaments')}
          >
            <Trophy size={15} /> {isEs ? 'Torneos y Evolución' : 'Tournaments'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'games'}
            className={cx('dash-tab', activeTab === 'games' && 'is-active')}
            onClick={() => setActiveTab('games')}
          >
            <BookOpen size={15} /> {isEs ? 'Partidas' : 'Games'} ({profile.totalGames})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'openings'}
            className={cx('dash-tab', activeTab === 'openings' && 'is-active')}
            onClick={() => setActiveTab('openings')}
          >
            <GitBranch size={15} /> {isEs ? 'Aperturas' : 'Openings'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'trainer'}
            className={cx('dash-tab', activeTab === 'trainer' && 'is-active')}
            onClick={() => setActiveTab('trainer')}
          >
            <Target size={15} /> {isEs ? 'Entrenar errores' : 'Mistake trainer'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'prep'}
            className={cx('dash-tab', activeTab === 'prep' && 'is-active')}
            onClick={() => setActiveTab('prep')}
          >
            <Crosshair size={15} /> {isEs ? 'Preparación e IA' : 'Prep & AI'}
          </button>
        </nav>

        {activeTab !== 'tournaments' ? (
          <div className="player-nav-row__tc">
            <TimeControlFilter value={timeControlFilter} onChange={setTimeControlFilter} counts={timeControlCounts} />
          </div>
        ) : null}
      </div>

      {/* Batch Stockfish Analysis Bar (shown strictly inside Games or while actively running) */}
      {batchRunning || (activeTab === 'games' && targetGames.length > 0) ? (
        <section className="batch-bar">
          <div className="batch-bar__info">
            <span className="kicker">
              <Zap size={13} /> Stockfish WASM · {isEs ? 'Análisis en lote' : 'Batch analysis'}
            </span>
            <strong>
              {batchRunning && batchProgress
                ? (batchProgress.activeCount ?? 1) > 1
                  ? isEs
                    ? `Analizando ${batchProgress.activeCount} partidas en paralelo · ${batchProgress.completedGames ?? 0}/${batchProgress.totalGames} terminadas`
                    : `Analyzing ${batchProgress.activeCount} games in parallel · ${batchProgress.completedGames ?? 0}/${batchProgress.totalGames} done`
                  : isEs
                    ? `Analizando partida ${batchProgress.gameIndex} de ${batchProgress.totalGames} · Jugada ${batchProgress.ply}/${batchProgress.totalPlies}`
                    : `Analyzing game ${batchProgress.gameIndex} of ${batchProgress.totalGames} · Move ${batchProgress.ply}/${batchProgress.totalPlies}`
                : isEs
                  ? `${profile.analyzedGames} de ${profile.totalGames} partidas analizadas en SQLite`
                  : `${profile.analyzedGames} of ${profile.totalGames} games analyzed in SQLite`}
            </strong>
            {batchRunning && batchProgress ? (
              <>
                <small>{batchProgress.gameTitle}</small>
                <div className="progress-track">
                  <span
                    style={{
                      width: `${Math.max(2, batchProgress.percent ?? 0)}%`
                    }}
                  />
                </div>
              </>
            ) : (
              <small>
                {isEs
                  ? 'Extrae apertura (ECO), precisión por etapa, táctica, estrategia, agresividad, profilaxis y jugadas brillantes.'
                  : 'Extracts opening (ECO), phase accuracy, tactics, strategy, aggressiveness, prophylaxis, and brilliant moves.'}
              </small>
            )}
          </div>

          <div className="batch-bar__controls">
            {!batchRunning ? (
              <>
                <label className="depth-select">
                  <span>{intl.formatMessage({ id: 'analysis.depth' })}</span>
                  <select value={depthKey} onChange={(e) => setDepthKey(e.target.value as keyof typeof DEPTHS)}>
                    <option value="quick">{intl.formatMessage({ id: 'analysis.quick' })} · 8</option>
                    <option value="standard">{intl.formatMessage({ id: 'analysis.standard' })} · 12</option>
                    <option value="deep">{intl.formatMessage({ id: 'analysis.deep' })} · 16</option>
                  </select>
                </label>
                <label className="batch-toggle">
                  <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} />
                  <span>{isEs ? 'Solo pendientes' : 'Pending only'}</span>
                </label>
                <button
                  className="button button--primary"
                  onClick={runBatchAnalysis}
                  disabled={targetGames.length === 0}
                >
                  <Zap size={16} />
                  {isEs
                    ? onlyPending
                      ? `Analizar pendientes (${targetGames.length})`
                      : `Analizar todas (${targetGames.length})`
                    : onlyPending
                      ? `Analyze pending (${targetGames.length})`
                      : `Analyze all (${targetGames.length})`}
                </button>
              </>
            ) : (
              <button className="button button--outline" onClick={stopBatch}>
                <Square size={15} /> {intl.formatMessage({ id: 'analysis.stop' })}
              </button>
            )}
          </div>
        </section>
      ) : null}

      {profile.excludedAnomalousGames > 0 && activeTab === 'games' ? (
        <div className="inline-alert inline-alert--warning anomaly-notice" role="status">
          <AlertTriangle size={16} />
          <span>
            {isEs
              ? `${profile.excludedAnomalousGames} ${profile.excludedAnomalousGames === 1 ? 'partida anómala excluida' : 'partidas anómalas excluidas'} de los promedios de Stockfish (< 8 o > 250 plies, ej. abandono temprano o bucle de tablero DGT).`
              : `${profile.excludedAnomalousGames} anomalous ${profile.excludedAnomalousGames === 1 ? 'game excluded' : 'games excluded'} from Stockfish averages (< 8 or > 250 plies, e.g., early forfeit or corrupted DGT loop).`}
          </span>
        </div>
      ) : null}

      {/* Overview: Stockfish review for linked PGNs. */}
      {activeTab === 'overview' ? (
        <>
          <div className="section-heading section-heading--wrap">
            <div>
              <span className="kicker">PGN · Stockfish</span>
              <h2>{isEs ? 'Revisión del motor' : 'Engine review'}</h2>
            </div>
            <div className="engine-window-bar">
              {!batchRunning && targetGames.length > 0 ? (
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => setActiveTab('games')}
                >
                  <Zap size={13} />
                  {isEs ? `${targetGames.length} pendientes` : `${targetGames.length} pending`}
                </button>
              ) : null}
              {profile.analyzedGames > 0 ? (
                <div
                  className="engine-window-switch"
                  role="tablist"
                  aria-label={isEs ? 'Ventana temporal de métricas' : 'Metrics time window'}
                  title={
                    isEs
                      ? 'Actual (ponderado) aplica decaimiento exponencial por recencia, igual que la Fuerza estimada.'
                      : 'Current (weighted) applies exponential recency decay, matching Estimated Elo.'
                  }
                >
                  {(
                    [
                      { id: 'weighted', es: 'Actual (ponderado)', en: 'Current (weighted)' },
                      { id: '6m', es: '6 meses', en: '6 months' },
                      { id: '1y', es: '1 año', en: '1 year' },
                      { id: 'all', es: 'Todo', en: 'All time' }
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={engineWindow === opt.id}
                      className={`engine-window-btn ${engineWindow === opt.id ? 'is-active' : ''}`}
                      onClick={() => setEngineWindow(opt.id)}
                    >
                      {isEs ? opt.es : opt.en}
                    </button>
                  ))}
                </div>
              ) : null}
              <span className="result-count">
                {engineProfile.analyzedGames}/{engineProfile.totalGames}
              </span>
            </div>
          </div>

          {engineProfile.analyzedGames > 0 ? (
            <>
              {/* Tier 2A: Calm Pulse Strip (3 scannable KPIs, zero duplication) */}
              <section className="player-pulse-strip">
                {(() => {
                  const accDelta = formatMetricDelta(engineProfile.evolution?.accuracyDelta, {
                    unit: '%',
                    threshold: 1.5
                  })
                  const acplDelta = formatMetricDelta(engineProfile.evolution?.acplDelta, {
                    unit: ' CP',
                    threshold: 4,
                    lowerIsBetter: true
                  })
                  const weakestPhase = (['opening', 'middlegame', 'endgame'] as GamePhase[])
                    .map((phase) => ({ phase, acc: engineProfile.phases[phase].avgAccuracy }))
                    .filter((x): x is { phase: GamePhase; acc: number } => x.acc !== null)
                    .sort((a, b) => a.acc - b.acc)[0]
                  return (
                    <>
                      <div className="stat-card">
                        <Target size={18} />
                        <strong>
                          {engineProfile.overall.avgAccuracy !== null ? `${engineProfile.overall.avgAccuracy}%` : '—'}
                          {accDelta ? (
                            <span className={`metric-delta metric-delta--${accDelta.tone}`}>{accDelta.text}</span>
                          ) : null}
                        </strong>
                        <span>
                          {isEs ? 'Precisión · ACPL' : 'Accuracy · ACPL'}{' '}
                          {engineProfile.overall.avgAcpl !== null ? `${engineProfile.overall.avgAcpl} CP` : '—'}
                          {acplDelta ? (
                            <span className={`metric-delta metric-delta--${acplDelta.tone}`}>{acplDelta.text}</span>
                          ) : null}
                        </span>
                      </div>
                      <div className="stat-card">
                        <Sparkles size={18} />
                        <strong>
                          {engineProfile.overall.wins}-{engineProfile.overall.draws}-{engineProfile.overall.losses}
                          <span className="elo-sigma">· {engineProfile.overall.scorePercent}%</span>
                        </strong>
                        <span>
                          {engineProfile.totalBrilliant} {isEs ? 'brillantes (!!)' : 'brilliant (!!)'}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="stat-card stat-card--action"
                        onClick={() => setActiveTab('trainer')}
                      >
                        <Activity size={18} />
                        <strong>
                          {weakestPhase ? phaseLabel(weakestPhase.phase, isEs) : isEs ? 'Entrenar' : 'Train'}
                        </strong>
                        <span>
                          {weakestPhase
                            ? `${weakestPhase.acc}% · ${isEs ? 'Ir a errores →' : 'Drill mistakes →'}`
                            : isEs
                              ? 'Abrir entrenador →'
                              : 'Open trainer →'}
                        </span>
                      </button>
                    </>
                  )
                })()}
              </section>

              {/* Tier 2B: Core Bento (Phase accuracy + Playstyle summary) */}
              <div className="coach-grid">
                {/* Phase Performance */}
                <article className="coach-card">
                  <div className="coach-card__head">
                    <h3>
                      <BarChart3 size={17} /> {isEs ? 'Precisión por etapa' : 'Accuracy by phase'}
                    </h3>
                    <span className="soft-badge">
                      {isEs ? 'Blancas' : 'White'} {engineProfile.asWhite.avgAccuracy ?? '—'}% ·{' '}
                      {isEs ? 'Negras' : 'Black'} {engineProfile.asBlack.avgAccuracy ?? '—'}%
                    </span>
                  </div>

                  <div className="meter-list">
                    {(['opening', 'middlegame', 'endgame'] as GamePhase[]).map((phase) => {
                      const data = engineProfile.phases[phase]
                      const pct = data.avgAccuracy ?? 0
                      const phaseDelta = formatMetricDelta(engineProfile.evolution?.phases[phase], {
                        unit: '%',
                        threshold: 2
                      })
                      return (
                        <div className="meter-row" key={phase}>
                          <div className="meter-row__top">
                            <strong>
                              {phaseLabel(phase, isEs)}
                              {phaseDelta ? (
                                <span className={`metric-delta metric-delta--${phaseDelta.tone}`}>
                                  {phaseDelta.text}
                                </span>
                              ) : null}
                            </strong>
                            <span>
                              {data.avgAccuracy !== null ? `${data.avgAccuracy}%` : '—'}
                              {data.avgAcpl !== null ? ` · ${data.avgAcpl} CP` : ''}
                              {data.moves > 0 ? ` · ${data.blunders} ??` : ''}
                            </span>
                          </div>
                          <div className="meter-track">
                            <span style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  <div className="phase-reach">
                    <span className="filter-label">
                      {isEs ? 'Hasta qué fase llegan sus partidas' : 'Furthest phase reached'}
                    </span>
                    <div className="phase-reach__chips">
                      <span className="snapshot-chip">
                        {phaseLabel('opening', isEs)}: <strong>{engineProfile.reachedDistribution.opening}</strong>
                      </span>
                      <span className="snapshot-chip">
                        {phaseLabel('middlegame', isEs)}:{' '}
                        <strong>{engineProfile.reachedDistribution.middlegame}</strong>
                      </span>
                      <span className="snapshot-chip is-final">
                        {phaseLabel('endgame', isEs)}: <strong>{engineProfile.reachedDistribution.endgame}</strong>
                      </span>
                    </div>
                  </div>
                </article>

                {/* Playstyle Profile */}
                <article className="coach-card">
                  <div className="coach-card__head">
                    <h3>
                      <Swords size={17} /> {isEs ? 'Perfil para el entrenador' : 'Coach playstyle profile'}
                    </h3>
                    <span className="soft-badge">
                      {engineProfile.totalProphylactic} {isEs ? 'profilácticas' : 'prophylactic'}
                    </span>
                  </div>

                  {engineProfile.archetype ? (
                    <div className="archetype-box">
                      <div className="archetype-box__head">
                        <div>
                          <span className="archetype-pill">
                            <ArchetypeIcon id={engineProfile.archetype.id} size={13} />
                            {isEs ? engineProfile.archetype.nameEs : engineProfile.archetype.nameEn}
                          </span>
                          <small className="muted" style={{ marginLeft: 8 }}>
                            {isEs ? 'Ref.' : 'Ref.'} {engineProfile.archetype.reference}
                          </small>
                        </div>
                        <span className="soft-badge">
                          {engineProfile.archetype.confidence === 'high'
                            ? isEs
                              ? 'Confianza alta'
                              : 'High confidence'
                            : engineProfile.archetype.confidence === 'medium'
                              ? isEs
                                ? 'Confianza media'
                                : 'Medium confidence'
                              : isEs
                                ? 'Muestra inicial'
                                : 'Early sample'}
                        </span>
                      </div>
                      <p className="archetype-box__desc">
                        {isEs ? engineProfile.archetype.summaryEs : engineProfile.archetype.summaryEn}
                      </p>
                    </div>
                  ) : null}

                  <details className="coach-disclosure">
                    <summary className="coach-disclosure__summary">
                      <span>
                        {isEs
                          ? 'Desglose de estilo, ejes Dorfman e insights'
                          : 'Style breakdown, Dorfman axes & insights'}
                      </span>
                      <ChevronDown size={15} />
                    </summary>
                    <div className="coach-disclosure__body">
                      {engineProfile.archetype ? (
                        <div className="dorfman-axes">
                          <div className="dorfman-axis">
                            <div className="dorfman-axis__labels">
                              <span>{isEs ? 'Estático' : 'Static'}</span>
                              <strong>{isEs ? 'Eje Dorfman' : 'Dorfman Axis'}</strong>
                              <span>{isEs ? 'Dinámico' : 'Dynamic'}</span>
                            </div>
                            <div className="dorfman-track">
                              <span className="dorfman-mid" />
                              <span
                                className="dorfman-dot"
                                style={{ left: `${engineProfile.archetype.dynamicAxis}%` }}
                              />
                            </div>
                          </div>
                          <div className="dorfman-axis">
                            <div className="dorfman-axis__labels">
                              <span>{isEs ? 'Profiláctico' : 'Prophylactic'}</span>
                              <strong>{isEs ? 'Iniciativa' : 'Initiative'}</strong>
                              <span>{isEs ? 'Agresivo' : 'Aggressive'}</span>
                            </div>
                            <div className="dorfman-track">
                              <span className="dorfman-mid" />
                              <span
                                className="dorfman-dot"
                                style={{ left: `${engineProfile.archetype.initiativeAxis}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      ) : null}

                      <div className="meter-list">
                        {[
                          {
                            icon: Swords,
                            label: isEs ? 'Táctica' : 'Tactics',
                            val: engineProfile.style.tactical,
                            delta: engineProfile.evolution?.style.tactical
                          },
                          {
                            icon: BookOpen,
                            label: isEs ? 'Estrategia / Posicional' : 'Strategy / Positional',
                            val: engineProfile.style.positional,
                            delta: engineProfile.evolution?.style.positional
                          },
                          {
                            icon: Flame,
                            label: isEs ? 'Agresividad' : 'Aggressiveness',
                            val: engineProfile.style.aggressiveness,
                            delta: engineProfile.evolution?.style.aggressiveness
                          },
                          {
                            icon: Shield,
                            label: isEs ? 'Profilaxis / Defensa' : 'Prophylaxis / Defense',
                            val: engineProfile.style.prophylaxis,
                            delta: engineProfile.evolution?.style.prophylaxis
                          },
                          {
                            icon: Trophy,
                            label: isEs ? 'Finales' : 'Endgames',
                            val: engineProfile.style.endgame,
                            delta: engineProfile.evolution?.style.endgame
                          }
                        ].map(({ icon: Icon, label, val, delta }) => {
                          const styleDelta = formatMetricDelta(delta, { unit: '', threshold: 3 })
                          return (
                            <div className="meter-row" key={label}>
                              <div className="meter-row__top">
                                <strong>
                                  <Icon size={14} /> {label}
                                  {styleDelta ? (
                                    <span className={`metric-delta metric-delta--${styleDelta.tone}`}>
                                      {styleDelta.text}
                                    </span>
                                  ) : null}
                                </strong>
                                <span>{val !== null ? `${val}/100` : '—'}</span>
                              </div>
                              <div className="meter-track meter-track--accent">
                                <span style={{ width: `${val ?? 0}%` }} />
                              </div>
                            </div>
                          )
                        })}
                      </div>

                      {insights.length ? (
                        <ul className="coach-insights">
                          {insights.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  </details>
                </article>
              </div>

              {/* Tier 3: Progressive-disclosure deep diagnostics (100% preserved) */}
              <div className="player-disclosures">
                {/* Layer 1: Potential (P85 Ceiling) & Competitive Process */}
                <details className="coach-card chess-school-card player-disclosure">
                  <summary className="chess-school-summary">
                    <div className="chess-school-summary__title">
                      <TrendingUp size={17} />
                      <strong>{isEs ? 'Techo P85 y Proceso competitivo' : 'P85 Ceiling & Competitive Process'}</strong>
                      {engineProfile.process.growthGapElo !== null && engineProfile.process.growthGapElo > 0 ? (
                        <span className="growth-gap-pill">
                          +{engineProfile.process.growthGapElo} Elo {isEs ? 'sobre ancla' : 'above anchor'}
                        </span>
                      ) : null}
                    </div>
                    <div className="chess-school-summary__right">
                      <span className="soft-badge">
                        P85 {engineProfile.process.ceilingSfElo ?? '—'} · Trim85{' '}
                        {engineProfile.process.trimmedAcpl85 ?? '—'} CP
                      </span>
                      <ChevronDown size={15} className="chess-school-summary__chevron" />
                    </div>
                  </summary>

                  <div className="chess-school-body">
                    {(() => {
                      const baseElo =
                        engineProfile.process.anchorElo ??
                        (engineWindow === 'weighted'
                          ? (combinedElo.elo ?? engineProfile.estimatedElo)
                          : engineProfile.estimatedElo)
                      const ceilElo = engineProfile.process.ceilingSfElo
                      const minScale = 700
                      const maxScale = 2600
                      const basePct =
                        baseElo !== null
                          ? Math.max(2, Math.min(98, ((baseElo - minScale) / (maxScale - minScale)) * 100))
                          : 0
                      const ceilPct =
                        ceilElo !== null
                          ? Math.max(basePct, Math.min(98, ((ceilElo - minScale) / (maxScale - minScale)) * 100))
                          : basePct
                      return (
                        <div className="range-meter">
                          <div className="range-meter__labels">
                            <span>
                              <small>{isEs ? 'Base actual' : 'Baseline'}</small>
                              <strong>{baseElo ?? '—'}</strong>
                            </span>
                            <span className="is-right">
                              <small>{isEs ? 'Indicador P85' : 'P85 indicator'}</small>
                              <strong>{ceilElo ?? '—'}</strong>
                            </span>
                          </div>
                          <div className="range-meter__track">
                            <span className="range-meter__base" style={{ width: `${basePct}%` }} />
                            <span
                              className="range-meter__gap"
                              style={{ left: `${basePct}%`, width: `${Math.max(0, ceilPct - basePct)}%` }}
                            />
                            {baseElo !== null ? (
                              <i className="range-meter__dot" style={{ left: `${basePct}%` }} />
                            ) : null}
                            {ceilElo !== null ? (
                              <i className="range-meter__dot is-ceil" style={{ left: `${ceilPct}%` }} />
                            ) : null}
                          </div>
                        </div>
                      )
                    })()}

                    <div className="process-kpis">
                      <div>
                        <small>{isEs ? 'Trim85 ACPL' : 'Trim85 ACPL'}</small>
                        <strong>{engineProfile.process.trimmedAcpl85 ?? '—'} CP</strong>
                      </div>
                      <div>
                        <small>{isEs ? 'Impuesto cola' : 'Blunder tax'}</small>
                        <strong>
                          {engineProfile.process.blunderTaxCp !== null
                            ? `+${engineProfile.process.blunderTaxCp} CP`
                            : '—'}
                        </strong>
                      </div>
                      <div>
                        <small>{isEs ? 'Mediana CPL' : 'Median CPL'}</small>
                        <strong>{engineProfile.process.medianCpl ?? '—'}</strong>
                      </div>
                      <div>
                        <small>{isEs ? 'Precisión P85' : 'P85 Accuracy'}</small>
                        <strong>
                          {engineProfile.process.robustAccuracy85 !== null
                            ? `${engineProfile.process.robustAccuracy85}%`
                            : '—'}
                        </strong>
                      </div>
                    </div>

                    <div className="meter-list">
                      <div className="meter-row">
                        <div className="meter-row__top">
                          <strong>{isEs ? 'Genera ventaja (≥ +1.5)' : 'Creates advantage (≥ +1.5)'}</strong>
                          <span>
                            {engineProfile.process.advantageRate ?? 0}% ({engineProfile.process.advantagedGames}/
                            {engineProfile.analyzedGames})
                          </span>
                        </div>
                        <div className="meter-track">
                          <span style={{ width: `${engineProfile.process.advantageRate ?? 0}%` }} />
                        </div>
                      </div>
                      <div className="meter-row">
                        <div className="meter-row__top">
                          <strong>{isEs ? 'Conversión en victoria' : 'Win conversion'}</strong>
                          <span>
                            {engineProfile.process.conversionRate !== null
                              ? `${engineProfile.process.conversionRate}% (${engineProfile.process.convertedWins}/${engineProfile.process.advantagedGames})`
                              : '—'}
                          </span>
                        </div>
                        <div className="meter-track meter-track--accent">
                          <span style={{ width: `${engineProfile.process.conversionRate ?? 0}%` }} />
                        </div>
                      </div>
                    </div>

                    {engineProfile.process.blunderAnatomy.total > 0 ? (
                      <div className="blunder-anatomy">
                        <span className="filter-label">
                          {isEs
                            ? `Anatomía de blunders (${engineProfile.process.blunderAnatomy.total})`
                            : `Blunder anatomy (${engineProfile.process.blunderAnatomy.total})`}
                        </span>
                        <div className="phase-reach__chips">
                          <span className="snapshot-chip">
                            {phaseLabel('opening', isEs)}:{' '}
                            <strong>{engineProfile.process.blunderAnatomy.byPhase.opening}</strong>
                          </span>
                          <span className="snapshot-chip is-final">
                            {phaseLabel('middlegame', isEs)}:{' '}
                            <strong>{engineProfile.process.blunderAnatomy.byPhase.middlegame}</strong>
                          </span>
                          <span className="snapshot-chip">
                            {phaseLabel('endgame', isEs)}:{' '}
                            <strong>{engineProfile.process.blunderAnatomy.byPhase.endgame}</strong>
                          </span>
                          <span className="snapshot-chip">
                            {isEs ? 'Ganando' : 'Winning'}:{' '}
                            <strong>{engineProfile.process.blunderAnatomy.byContext.winning}</strong>
                          </span>
                          <span className="snapshot-chip">
                            {isEs ? 'Igualado' : 'Equal'}:{' '}
                            <strong>{engineProfile.process.blunderAnatomy.byContext.equal}</strong>
                          </span>
                          <span className="snapshot-chip">
                            {isEs ? 'Perdiendo' : 'Losing'}:{' '}
                            <strong>{engineProfile.process.blunderAnatomy.byContext.losing}</strong>
                          </span>
                        </div>
                      </div>
                    ) : null}

                    {(isEs ? engineProfile.process.coachDiagnosisEs : engineProfile.process.coachDiagnosisEn) ? (
                      <p className="process-diagnosis">
                        {isEs ? engineProfile.process.coachDiagnosisEs : engineProfile.process.coachDiagnosisEn}
                      </p>
                    ) : null}
                  </div>
                </details>

                {/* Layer 2: Maia-3 Human Lens (auto-open when audited or running) */}
                <details
                  className="coach-card chess-school-card player-disclosure"
                  open={humanLensBusy || Boolean(engineProfile.humanLens)}
                >
                  <summary className="chess-school-summary">
                    <div className="chess-school-summary__title">
                      <Sparkles size={17} />
                      <strong>{isEs ? 'Lente Humano Maia-3' : 'Maia-3 Human Lens'}</strong>
                      <span className="soft-badge">
                        {engineProfile.humanLens?.auditedGames ?? 0}/{engineProfile.analyzedGames}
                      </span>
                    </div>
                    <div className="chess-school-summary__right">
                      {!humanLensBusy ? (
                        <button
                          type="button"
                          className="button button--outline button--sm"
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            void runHumanLensBatch()
                          }}
                        >
                          <Sparkles size={13} />
                          {(() => {
                            const audited = engineProfile.humanLens?.auditedGames ?? 0
                            if (pendingHumanLensCount > 0 && hasPartialHumanLens)
                              return isEs
                                ? `Continuar lente (${pendingHumanLensCount})`
                                : `Continue lens (${pendingHumanLensCount})`
                            if (pendingHumanLensCount > 0 && audited > 0)
                              return isEs
                                ? `Auditar pendientes (${pendingHumanLensCount})`
                                : `Audit pending (${pendingHumanLensCount})`
                            if (audited === 0) return isEs ? `Auditar con Maia-3` : `Audit with Maia-3`
                            return isEs ? 'Recalcular' : 'Recompute'
                          })()}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="button button--outline button--sm"
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            stopHumanLensBatch()
                          }}
                        >
                          <Square size={12} /> {isEs ? 'Detener' : 'Stop'}
                        </button>
                      )}
                      <ChevronDown size={15} className="chess-school-summary__chevron" />
                    </div>
                  </summary>

                  <div className="chess-school-body">
                    {humanLensBusy ? (
                      <div className="human-lens-progress">
                        <div className="human-lens-progress__meta">
                          <span>
                            {humanLensStage === 'downloading'
                              ? isEs
                                ? 'Descargando Maia-3 ONNX (45 MB, una sola vez)…'
                                : 'Downloading Maia-3 ONNX (45 MB, once)…'
                              : humanLensProgress.active > 1
                                ? isEs
                                  ? `Auditando ${humanLensProgress.active} partidas en paralelo (${humanLensProgress.done}/${humanLensProgress.total})…`
                                  : `Auditing ${humanLensProgress.active} games in parallel (${humanLensProgress.done}/${humanLensProgress.total})…`
                                : isEs
                                  ? `Auditando partidas (${humanLensProgress.done}/${humanLensProgress.total})…`
                                  : `Auditing games (${humanLensProgress.done}/${humanLensProgress.total})…`}
                          </span>
                          <strong>{humanLensProgress.pct}%</strong>
                        </div>
                        <div className="progress-track">
                          <span style={{ width: `${Math.max(2, humanLensProgress.pct)}%` }} />
                        </div>
                      </div>
                    ) : null}

                    {engineProfile.humanLens ? (
                      <>
                        <div className="human-lens-hero">
                          <div>
                            <small>{isEs ? 'Elo humano estimado (OTB eq.)' : 'Estimated human Elo (OTB eq.)'}</small>
                            <strong>
                              {engineProfile.humanLens.saturatedTop
                                ? '≥ 1900'
                                : (engineProfile.humanLens.otbEquivalentElo ?? '—')}
                            </strong>
                            <span>Maia {engineProfile.humanLens.maiaBlitzElo ?? '—'}</span>
                          </div>
                          <div className="human-lens-hero__arrow">→</div>
                          <div>
                            <small>{isEs ? 'Techo humano estimado (P85)' : 'Estimated human ceiling (P85)'}</small>
                            <strong>
                              {engineProfile.humanLens.saturatedTop
                                ? '≥ 1950'
                                : (engineProfile.humanLens.otbCeilingElo ?? '—')}
                            </strong>
                            <span>
                              {engineProfile.humanLens.saturatedTop
                                ? isEs
                                  ? 'Saturado (>1800 OTB)'
                                  : 'Saturated (>1800 OTB)'
                                : `Maia ${engineProfile.humanLens.maiaCeilingBlitzElo ?? '—'}`}
                            </span>
                          </div>
                        </div>

                        <div className="human-pill-grid">
                          <div className="human-pill human-pill--mature">
                            <strong>✦ {engineProfile.humanLens.matureMoves}</strong>
                            <span>
                              {isEs ? 'Maduras' : 'Mature'} ({engineProfile.humanLens.matureRate}%)
                            </span>
                          </div>
                          <div className="human-pill human-pill--creative">
                            <strong>◆ {engineProfile.humanLens.creativeMoves}</strong>
                            <span>
                              {isEs ? 'Creativas' : 'Creative'} ({engineProfile.humanLens.creativeRate}%)
                            </span>
                          </div>
                          <div className="human-pill human-pill--venom">
                            <strong>▲ {engineProfile.humanLens.venomMoves}</strong>
                            <span>
                              {isEs ? 'Veneno' : 'Venom'} ({engineProfile.humanLens.venomRate}%)
                            </span>
                          </div>
                        </div>

                        {engineProfile.humanLens.featuredMoves.length > 0 ? (
                          <div className="human-featured-list">
                            <span className="filter-label">
                              {isEs ? 'Joyas humanas destacadas' : 'Featured human gems'}
                            </span>
                            <div className="human-featured-items">
                              {engineProfile.humanLens.featuredMoves.slice(0, 6).map((m) => {
                                const lead: HumanMoveTag = m.tags[0] ?? 'mature'
                                const glyph = lead === 'mature' ? '✦' : lead === 'creative' ? '◆' : '▲'
                                const badgeText =
                                  lead === 'venom' && m.practicalVenom !== null
                                    ? `+${m.practicalVenom}%`
                                    : `${Math.round(m.probAt1200 * 100)}→${Math.round(m.probAt2450 * 100)}%`
                                return (
                                  <Link
                                    key={`${m.gameId}-${m.ply}`}
                                    to={`/analysis?game=${encodeURIComponent(m.gameId)}&ply=${m.ply}`}
                                    className={`human-featured-item human-featured-item--${lead}`}
                                  >
                                    <em className={`human-tag human-tag--${lead}`}>{glyph}</em>
                                    <span className="human-featured-item__main">
                                      <strong>
                                        {m.moveNumber}
                                        {m.color === 'w' ? '.' : '…'}
                                        {m.san}
                                      </strong>
                                      <small>
                                        vs {m.opponent.split(',')[0]}
                                        {m.outcome === 'win'
                                          ? ' · V'
                                          : m.outcome === 'draw'
                                            ? ' · E'
                                            : m.outcome === 'loss'
                                              ? ' · D'
                                              : ''}
                                      </small>
                                    </span>
                                    <span className="human-featured-item__stat">{badgeText}</span>
                                  </Link>
                                )
                              })}
                            </div>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <p className="human-lens-empty">
                        {isEs
                          ? 'Evalúa tus partidas analizadas con Maia-3 ONNX (local en el navegador, 600–2600 Elo) para estimar su nivel humano, un indicador de techo de comprensión y rescatar jugadas maduras, creativas o de alta presión práctica.'
                          : 'Run Maia-3 ONNX (local in your browser, 600–2600 Elo) over analyzed games to estimate human Elo, estimated comprehension ceiling, and highlight mature, creative, and high-pressure moves.'}
                      </p>
                    )}
                  </div>
                </details>

                {/* Repertoire snapshot (White & Black) */}
                <details className="coach-card chess-school-card player-disclosure">
                  <summary className="chess-school-summary">
                    <div className="chess-school-summary__title">
                      <GitBranch size={17} />
                      <strong>{isEs ? 'Resumen de repertorio' : 'Repertoire snapshot'}</strong>
                      <span className="soft-badge">
                        {isEs ? 'Blancas' : 'White'} {engineProfile.repertoireWhite.length} ·{' '}
                        {isEs ? 'Negras' : 'Black'} {engineProfile.repertoireBlack.length}
                      </span>
                    </div>
                    <div className="chess-school-summary__right">
                      <button
                        type="button"
                        className="button button--outline button--sm"
                        onClick={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setActiveTab('openings')
                        }}
                      >
                        {isEs ? 'Árbol interactivo →' : 'Interactive tree →'}
                      </button>
                      <ChevronDown size={15} className="chess-school-summary__chevron" />
                    </div>
                  </summary>
                  <div className="chess-school-body">
                    <div className="coach-grid">
                      {renderRepertoireTable(
                        isEs ? 'Repertorio con Blancas' : 'Repertoire as White',
                        engineProfile.repertoireWhite
                      )}
                      {renderRepertoireTable(
                        isEs ? 'Defensas con Negras' : 'Defenses as Black',
                        engineProfile.repertoireBlack
                      )}
                    </div>
                  </div>
                </details>
              </div>

              {chessSchool ? (
                <details className="coach-card chess-school-card">
                  <summary className="chess-school-summary">
                    <div className="chess-school-summary__title">
                      <BookOpen size={17} />
                      <strong>{isEs ? 'Escuela de ajedrez' : 'Chess school'}</strong>
                      <span className="soft-badge">{isEs ? 'Experimental' : 'Experimental'}</span>
                      <span className="archetype-pill archetype-pill--sm">
                        {isEs ? CHESS_SCHOOL_INFO[chessSchool.primary].es : CHESS_SCHOOL_INFO[chessSchool.primary].en}
                      </span>
                    </div>
                    <div className="chess-school-summary__right">
                      <span className="soft-badge">
                        {chessSchool.confidence === 'high'
                          ? isEs
                            ? 'Confianza alta'
                            : 'High confidence'
                          : chessSchool.confidence === 'medium'
                            ? isEs
                              ? 'Confianza media'
                              : 'Medium confidence'
                            : isEs
                              ? 'Muestra inicial'
                              : 'Early sample'}
                      </span>
                      <ChevronDown size={15} className="chess-school-summary__chevron" />
                    </div>
                  </summary>

                  <div className="chess-school-body">
                    <div className="chess-school-hero">
                      <div className="chess-school-hero__main">
                        <span className="filter-label">{isEs ? 'Mayor afinidad' : 'Top affinity'}</span>
                        <strong>
                          {isEs ? CHESS_SCHOOL_INFO[chessSchool.primary].es : CHESS_SCHOOL_INFO[chessSchool.primary].en}
                        </strong>
                        <p>
                          {isEs
                            ? CHESS_SCHOOL_INFO[chessSchool.primary].descriptionEs
                            : CHESS_SCHOOL_INFO[chessSchool.primary].descriptionEn}
                        </p>
                        <small>{CHESS_SCHOOL_INFO[chessSchool.primary].reference}</small>
                      </div>
                      <div className="chess-school-hero__secondary">
                        <span className="filter-label">{isEs ? 'Segunda escuela' : 'Second school'}</span>
                        <strong>
                          {isEs
                            ? CHESS_SCHOOL_INFO[chessSchool.secondary].es
                            : CHESS_SCHOOL_INFO[chessSchool.secondary].en}
                        </strong>
                        <p>
                          {isEs
                            ? CHESS_SCHOOL_INFO[chessSchool.secondary].descriptionEs
                            : CHESS_SCHOOL_INFO[chessSchool.secondary].descriptionEn}
                        </p>
                      </div>
                    </div>

                    <div className="chess-school-bars">
                      {chessSchool.schools.slice(0, 4).map((school) => (
                        <div className="chess-school-row" key={school.id}>
                          <span>{isEs ? CHESS_SCHOOL_INFO[school.id].es : CHESS_SCHOOL_INFO[school.id].en}</span>
                          <div className="meter-track meter-track--accent">
                            <span style={{ width: `${school.score}%` }} />
                          </div>
                          <strong>{school.score}</strong>
                        </div>
                      ))}
                    </div>

                    {chessSchoolEvidence.length ? (
                      <ul className="coach-insights">
                        {chessSchoolEvidence.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    ) : null}

                    <p className="muted">
                      {isEs
                        ? `Basado en ${chessSchool.analyzedGames} partidas analizadas. Las escuelas históricas se solapan; esto es una afinidad interpretativa, no una etiqueta definitiva.`
                        : `Based on ${chessSchool.analyzedGames} analyzed games. Historical schools overlap; this is an interpretive affinity, not a definitive label.`}
                    </p>
                  </div>
                </details>
              ) : null}
            </>
          ) : profile.analyzedGames > 0 ? (
            <article className="coach-card engine-empty">
              <h3>
                <Target size={17} />{' '}
                {isEs ? 'Sin partidas analizadas en esta ventana' : 'No analyzed games in this window'}
              </h3>
              <p className="empty-copy">
                {isEs
                  ? `No hay partidas con fecha en ${engineWindow === '6m' ? 'los últimos 6 meses' : 'el último año'}. Cambia a Actual (ponderado) o Todo para ver el perfil completo.`
                  : `No dated analyzed games found in ${engineWindow === '6m' ? 'the last 6 months' : 'the last year'}. Switch to Current (weighted) or All time to view the full profile.`}
              </p>
              <div className="row-actions">
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => setEngineWindow('weighted')}
                >
                  {isEs ? 'Ver Actual (ponderado)' : 'View Current (weighted)'}
                </button>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => setEngineWindow('all')}
                >
                  {isEs ? 'Ver Todo' : 'View All time'}
                </button>
              </div>
            </article>
          ) : (
            <article className="coach-card engine-empty">
              <h3>
                <Target size={17} />{' '}
                {isEs ? 'Lectura competitiva (FIDE + Torneos)' : 'Competitive profile (FIDE + Tournaments)'}
              </h3>
              {insights.length ? (
                <ul className="coach-insights">
                  {insights.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
              <p className="empty-copy">
                {isEs
                  ? 'El detalle completo de torneos está en la pestaña Torneos. Si además vinculas un PGN y ejecutas Stockfish, desbloquearás precisión, ACPL, fases y estilo.'
                  : 'Full tournament details live in the Tournaments tab. Linking a PGN and running Stockfish will also unlock accuracy, ACPL, phases and style.'}
              </p>
              <div className="engine-empty__actions">
                {tournamentProfile.totalTournaments > 0 ? (
                  <button type="button" className="button button--primary" onClick={() => setActiveTab('tournaments')}>
                    <Trophy size={16} /> {isEs ? 'Ver torneos' : 'View tournaments'}
                  </button>
                ) : null}
                <Link to="/analysis" className="button button--outline">
                  {isEs ? 'Abrir análisis' : 'Open analysis'}
                </Link>
              </div>
            </article>
          )}

          {clubs.length ? (
            <details className="club-history-card">
              <summary className="club-history-card__summary">
                <h3>
                  <MapPin size={15} /> {isEs ? 'Clubes' : 'Clubs'}
                </h3>
                <span className="club-history-card__current">{clubs[0].club}</span>
                <span className="soft-badge">{clubs.length}</span>
              </summary>
              <div className="club-history">
                {clubs.map((club, index) => (
                  <div
                    className={`club-history__row ${index === 0 ? 'is-current' : ''}`}
                    key={`${club.playerId}-${club.normalizedClub}`}
                  >
                    <span className="club-history__dot" />
                    <div>
                      <strong>{club.club}</strong>
                      <small>
                        {club.lastTournamentDate ? formatDate(club.lastTournamentDate, locale) : ''}
                        {club.observations ? ` · ${club.observations} ${isEs ? 'torneos' : 'events'}` : ''}
                      </small>
                    </div>
                    {index === 0 ? <span className="soft-badge">{isEs ? 'Actual' : 'Current'}</span> : null}
                  </div>
                ))}
              </div>
            </details>
          ) : null}
        </>
      ) : null}

      {/* Tournament score, results & evolution charts */}
      {activeTab === 'tournaments' ? (
        <div className="player-tournaments-stack">
          {player && (safeFideId || fideProfile || nextMonthForecast.hasAnyGames || tournamentHistory.length > 0) ? (
            <FideRatingForecastCard forecast={nextMonthForecast} isEs={isEs} locale={locale} />
          ) : null}
          <PlayerTournamentTools
            player={{ id: player.id, name: player.name }}
            fideId={safeFideId}
            tournamentCount={tournamentProfile.totalTournaments}
            isEs={isEs}
            onRequestFideId={() => setFideEditorOpen(true)}
          />
          <TournamentRecord profile={tournamentProfile} pgnAvgOpponentElo={profile.avgOpponentElo} />
          <section className="evolution-subpanel">
            <div className="section-heading">
              <div>
                <span className="kicker">
                  <TrendingUp size={13} /> {isEs ? 'Tendencia histórica' : 'Historical trend'}
                </span>
                <h2>{isEs ? 'Evolución temporal' : 'Rating & performance evolution'}</h2>
              </div>
            </div>
            <Suspense fallback={<LoadingState compact />}>
              <PlayerEvolutionCharts tournaments={tournamentHistory} games={profile.games} />
            </Suspense>
          </section>
        </div>
      ) : null}

      {/* Interactive Opening Tree */}
      {activeTab === 'openings' ? (
        <Suspense fallback={<LoadingState compact />}>
          <OpeningTreeCard player={player} games={timeFilteredGames} />
        </Suspense>
      ) : null}

      {/* Interactive Mistake Trainer (SRS) tab */}
      {activeTab === 'trainer' ? (
        <Suspense fallback={<LoadingState compact />}>
          <MistakeTrainerTab player={player} games={timeFilteredGames} analyses={analyses} />
        </Suspense>
      ) : null}

      {/* Pre-game Opponent Preparation & AI Coach */}
      {activeTab === 'prep' ? (
        <section className="prep-hub-stack">
          <div className="submode-toolbar">
            <div className="mode-switch" role="tablist" aria-label={isEs ? 'Modo de preparación' : 'Preparation mode'}>
              <button
                type="button"
                role="tab"
                aria-selected={prepSubMode === 'match'}
                className={cx('mode-switch__btn', prepSubMode === 'match' && 'is-active')}
                onClick={() => setPrepSubMode('match')}
              >
                <Crosshair size={14} /> {isEs ? 'Preparar Rival' : 'Match Prep'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={prepSubMode === 'ai'}
                className={cx('mode-switch__btn', prepSubMode === 'ai' && 'is-active')}
                onClick={() => setPrepSubMode('ai')}
              >
                <Sparkles size={14} /> {isEs ? 'Entrenador IA' : 'AI Coach'}
              </button>
            </div>
          </div>
          <Suspense fallback={<LoadingState compact />}>
            {prepSubMode === 'match' ? <MatchPrepTab player={player} /> : <AiCoachPanel fixedPlayerId={player.id} />}
          </Suspense>
        </section>
      ) : null}

      {/* Complete list of all linked PGNs (Games tab) */}
      {activeTab === 'games' ? (
        <section className="library-section">
          <div className="section-heading">
            <div>
              <span className="kicker">PGN · {isEs ? 'Historial completo' : 'Complete archive'}</span>
              <h2>{intl.formatMessage({ id: 'following.linkedGames' })}</h2>
            </div>
            <div className="row-actions">
              <span className="result-count">{filteredSortedGames.length}</span>
              {games.length < totalGameCount ? (
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => setGameLimit((value) => value + 150)}
                  disabled={loadingPlayer || gamesPageLoading}
                >
                  {loadingPlayer || gamesPageLoading
                    ? intl.formatMessage({ id: 'common.loading' })
                    : isEs
                      ? `Cargar más (${Math.max(0, totalGameCount - games.length)})`
                      : `Load more (${Math.max(0, totalGameCount - games.length)})`}
                </button>
              ) : null}
            </div>
          </div>

          {profile.games.length ? (
            <GameListControls
              colorFilter={gamesColorFilter}
              onColorChange={setGamesColorFilter}
              sortOrder={gamesSortOrder}
              onSortChange={setGamesSortOrder}
              counts={gamesColorCounts}
            />
          ) : null}

          {filteredSortedGames.length ? (
            <>
              <div className="linked-games-list">
                {gamesPager.pagedItems.map((item) => (
                  <div className="linked-game-row" key={item.game.id}>
                    <Link to={`/analysis?game=${item.game.id}`} className="linked-game-row__main">
                      <div className="game-library__players">
                        <span
                          className={cx(
                            'game-side-dot',
                            item.side === 'b' ? 'game-side-dot--black' : 'game-side-dot--white'
                          )}
                          title={
                            item.side === 'b'
                              ? intl.formatMessage({ id: 'analysis.black' })
                              : intl.formatMessage({ id: 'analysis.white' })
                          }
                        />
                        <strong>{item.game.white}</strong>
                        <span className="vs">vs</span>
                        <strong>{item.game.black}</strong>
                      </div>
                      <div className="game-library__meta">
                        {item.openingEco ? (
                          <span className="soft-badge" title={item.openingName ?? undefined}>
                            {item.openingEco} · {item.openingName}
                          </span>
                        ) : null}
                        {item.reachedPhase ? (
                          <span className="soft-badge">{phaseLabel(item.reachedPhase, isEs)}</span>
                        ) : null}
                        {item.anomaly ? (
                          <span
                            className="snapshot-status is-partial"
                            title={
                              isEs
                                ? `Excluida de los promedios de Stockfish (${item.anomaly === 'too_long' ? 'posible bucle DGT > 250 plies' : 'partida muy corta < 8 plies'})`
                                : `Excluded from Stockfish averages (${item.anomaly === 'too_long' ? 'likely DGT loop > 250 plies' : 'very short game < 8 plies'})`
                            }
                          >
                            <AlertTriangle size={11} /> {isEs ? 'Anómala' : 'Anomalous'}
                            {item.plies ? ` · ${item.plies}p` : ''}
                          </span>
                        ) : null}
                        {item.analyzed ? (
                          <span className="snapshot-status is-final">
                            <CheckCircle2 size={11} /> {item.accuracy !== null ? `${item.accuracy}%` : ''} · D
                            {item.depth}
                          </span>
                        ) : (
                          <span className="snapshot-status is-partial">
                            <Clock3 size={11} /> {isEs ? 'Pendiente' : 'Pending'}
                          </span>
                        )}
                        {item.brilliantMoves > 0 ? (
                          <span className="move-glyph move-glyph--best">!! {item.brilliantMoves}</span>
                        ) : null}
                        {item.blunders > 0 ? (
                          <span className="move-glyph move-glyph--blunder">?? {item.blunders}</span>
                        ) : null}
                        <span>{item.game.date ? formatDate(item.game.date, locale) : ''}</span>
                        <TimeControlBadge value={item.game.timeControl} isEs={isEs} />
                        {item.opponentElo ? (
                          <span className="soft-badge" title={isEs ? 'Elo del rival' : 'Opponent Elo'}>
                            Elo {item.opponentElo}
                          </span>
                        ) : null}
                        <span className="soft-badge">{item.game.result}</span>
                        <ArrowRight size={14} />
                      </div>
                    </Link>
                    <DeleteGameButton
                      gameId={item.game.id}
                      gameLabel={`${item.game.white} vs ${item.game.black}`}
                      className="game-library__delete"
                      disabled={batchRunning}
                    />
                  </div>
                ))}
              </div>
              <Pagination
                page={gamesPager.page}
                totalPages={gamesPager.totalPages}
                totalItems={gamesPager.totalItems}
                pageSize={gamesPager.pageSize}
                onPageChange={gamesPager.setPage}
                onPageSizeChange={gamesPager.setPageSize}
              />
            </>
          ) : (
            <p className="empty-copy">{intl.formatMessage({ id: 'following.noneLinked' })}</p>
          )}
        </section>
      ) : null}

      <PlayerExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        player={player}
        fide={fideProfile}
        clubs={clubs}
        tournaments={tournamentHistory}
        profile={profile}
        combinedElo={combinedElo}
        locale={locale}
        isEs={isEs}
      />
    </div>
  )
}
