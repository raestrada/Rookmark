import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ClipboardPaste,
  Clock3,
  ExternalLink,
  FileUp,
  Globe,
  Library,
  Link2,
  LoaderCircle,
  Plus,
  Search,
  Sparkles,
  Square,
  Upload,
  Zap
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useActivity } from '../contexts/ActivityContext'
import type { FollowedPlayer, Game, GameAnalysisSummary, GameTimeControlFilter, ParsedGame } from '../types'
import { runParallelAnalysis } from '../engine/parallelAnalysis'
import {
  computeGameQualityScore,
  detectGameAnomaly,
  detectPlayerSide,
  type GameColorFilter,
  type GameSortOrder
} from '../engine/playerProfile'
import { paintFrame } from '../lib/asyncYield'
import { parsePgnGamesAsync } from '../lib/pgn'
import { fetchLichessGame } from '../lib/lichess'
import { fetchFideProfile } from '../lib/fide'
import { fetchChessResultsGamesByFideId, parseFideIds, politeChessResultsPause } from '../lib/chessResultsPgns'
import { fetchLichessUserGames, isUsableGame } from '../lib/onlineGames'
import { cx, formatDate, formatDuration, formatNumber, normalizeName } from '../lib/utils'
import { filterGamesByTimeControl } from '../lib/timeControl'
import { Modal } from '../components/Modal'
import { LoadingState } from '../components/LoadingState'
import { AnalysisWorkspace } from '../components/AnalysisWorkspace'
import { GameListControls } from '../components/GameListControls'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { DeleteGameButton } from '../components/DeleteGameButton'
import { Pagination, usePagination } from '../components/Pagination'
import { TimeControlBadge } from '../components/TimeControlBadge'
import { MasterGameSpotlight } from '../components/MasterGameSpotlight'
import { SmartBackLink } from '../components/SmartBackLink'

type ModalKind = 'paste' | 'upload' | 'lichess' | 'fide' | null

const LIBRARY_GAME_LIMIT = 50000

type FideImportPhase = 'fetching' | 'saving' | 'pausing'

interface FideImportProgress {
  index: number
  total: number
  fideId: string
  phase: FideImportPhase
  gamesDone: number
  gamesTotal: number
  added: number
  duplicates: number
  failed: number
  startedAt: number
}

const BATCH_DEPTHS = { quick: 8, standard: 12, deep: 16 } as const

export function AnalysisPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const { beginActivity, updateActivity, endActivity } = useActivity()
  const [params, setParams] = useSearchParams()
  const selectedId = params.get('game')
  const linkParam = params.get('link')
  const [game, setGame] = useState<Game | null>(null)
  const [games, setGames] = useState<Game[]>([])
  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [favFilter, setFavFilter] = useState<FavoriteFilterValue>('all')
  const [colorFilter, setColorFilter] = useState<GameColorFilter>('all')
  const [sortOrder, setSortOrder] = useState<GameSortOrder>('recent')
  const [timeControlFilter, setTimeControlFilter] = useState<GameTimeControlFilter>('standard')
  const [onlyPendingFilter, setOnlyPendingFilter] = useState(false)
  const [linkFilter, setLinkFilter] = useState<'all' | 'linked' | 'unlinked' | 'partial'>('all')
  const [linkedGameIds, setLinkedGameIds] = useState<Set<string>>(() => new Set())
  const [partialGameIds, setPartialGameIds] = useState<Set<string>>(() => new Set())
  const [autoLinkBusy, setAutoLinkBusy] = useState(false)
  const [analyzedIds, setAnalyzedIds] = useState<Set<string>>(() => new Set())
  const [analyses, setAnalyses] = useState<Map<string, GameAnalysisSummary>>(() => new Map())
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [modal, setModal] = useState<ModalKind>(null)
  const [pgnText, setPgnText] = useState('')
  const [busy, setBusy] = useState(false)
  const [importProgress, setImportProgress] = useState<{ done: number; total: number; label: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lichessUrl, setLichessUrl] = useState('')
  const [lichessUser, setLichessUser] = useState('')
  const [fideInput, setFideInput] = useState('')
  const [fideProgress, setFideProgress] = useState<FideImportProgress | null>(null)
  const [fideReport, setFideReport] = useState<
    Array<{
      fideId: string
      name: string
      added: number
      duplicates: number
      repeated: number
      discarded: number
      error?: string
    }>
  >([])
  const uploadRef = useRef<HTMLInputElement>(null)

  const [batchDepthKey, setBatchDepthKey] = useState<keyof typeof BATCH_DEPTHS>('standard')
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchProgress, setBatchProgress] = useState<{
    gameIndex: number
    totalGames: number
    gameTitle: string
    ply: number
    totalPlies: number
    starting?: boolean
    activeCount?: number
    completedGames?: number
    percent?: number
  } | null>(null)
  const batchAbortRef = useRef<AbortController | null>(null)
  const stopRef = useRef(false)

  useEffect(() => {
    const list = db.listGameSummaries('', LIBRARY_GAME_LIMIT)
    setGames(list)
    setFollowing(db.listFollowing())
    setAnalyzedIds(db.getAnalyzedGameIds())
    setLinkedGameIds(db.allLinkedGameIds())
    setPartialGameIds(db.partiallyLinkedGameIds())
    setGame(selectedId ? db.getGame(selectedId) : null)
  }, [db, selectedId, revision])

  useEffect(() => {
    return () => {
      stopRef.current = true
      batchAbortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (linkParam === 'unlinked' || linkParam === 'linked' || linkParam === 'partial' || linkParam === 'all') {
      setLinkFilter(linkParam)
      if (linkParam === 'unlinked' || linkParam === 'partial') setTimeControlFilter('all')
    }
  }, [linkParam])

  const allowedGameIds = useMemo(() => {
    if (favFilter === 'all') return null
    if (favFilter === 'followed') return db.gameIdsForFollowed()
    return db.gameIdsForPlayer(favFilter)
  }, [db, favFilter, revision])

  const scopeGames = useMemo(() => {
    const tokens = normalizeName(deferredQuery).split(/\s+/).filter(Boolean)
    return games.filter((item) => {
      if (allowedGameIds && !allowedGameIds.has(item.id)) return false
      if (linkFilter === 'linked' && !linkedGameIds.has(item.id)) return false
      if (linkFilter === 'unlinked' && linkedGameIds.has(item.id)) return false
      if (linkFilter === 'partial' && !partialGameIds.has(item.id)) return false
      if (!tokens.length) return true
      const haystack = normalizeName(`${item.white} ${item.black} ${item.event ?? ''} ${item.date ?? ''}`)
      return tokens.every((t) => haystack.includes(t))
    })
  }, [games, deferredQuery, allowedGameIds, linkFilter, linkedGameIds, partialGameIds])

  const baseFilteredGames = useMemo(
    () => filterGamesByTimeControl(scopeGames, timeControlFilter),
    [scopeGames, timeControlFilter]
  )

  const timeControlCounts = useMemo(
    () => ({
      standard: scopeGames.filter((game) => game.timeControl === 'standard').length,
      rapid: scopeGames.filter((game) => game.timeControl === 'rapid').length,
      blitz: scopeGames.filter((game) => game.timeControl === 'blitz').length,
      all: scopeGames.length
    }),
    [scopeGames]
  )

  const selectedFollowedPlayer = useMemo(() => {
    if (favFilter === 'all' || favFilter === 'followed') return null
    return following.find((p) => p.id === favFilter) ?? null
  }, [following, favFilter])

  const pendingInScope = useMemo(
    () => baseFilteredGames.filter((g) => !analyzedIds.has(g.id)),
    [baseFilteredGames, analyzedIds]
  )

  const allPendingGames = useMemo(() => games.filter((g) => !analyzedIds.has(g.id)), [games, analyzedIds])

  const isFiltered =
    favFilter !== 'all' || query.trim().length > 0 || timeControlFilter !== 'all' || linkFilter !== 'all'

  const unlinkedGames = useMemo(() => db.countUnlinkedGames(), [db, revision])
  const partialGames = useMemo(() => db.countPartiallyLinkedGames(), [db, revision])

  const runAutoLink = async (createMissingPlayers = false) => {
    if (autoLinkBusy) return
    if (createMissingPlayers) {
      const ok = await confirm({
        title: isEs ? 'Crear jugadores faltantes' : 'Create missing players',
        message: isEs
          ? 'Se crearán jugadores nuevos a partir de los nombres de las partidas que hoy no coinciden con nadie, además de los que tengan FIDE ID. Puede añadir muchos jugadores al directorio.'
          : 'New players will be created from the names of games that currently match nobody, in addition to FIDE IDs. This can add many players to the directory.',
        confirmLabel: isEs ? 'Crear y vincular' : 'Create & link',
        cancelLabel: intl.formatMessage({ id: 'common.cancel' })
      })
      if (!ok) return
    }
    setAutoLinkBusy(true)
    const actId = 'analysis-auto-link'
    beginActivity(actId, {
      label: isEs ? 'Vinculando partidas' : 'Linking games',
      percent: 0
    })
    try {
      const result = await db.autoLinkGames({
        createMissingPlayers,
        onProgress: (done, total) =>
          updateActivity(actId, {
            detail: `${done}/${total}`,
            percent: Math.round((done / Math.max(1, total)) * 100)
          })
      })
      refresh()
      const created =
        result.playersCreated > 0
          ? isEs
            ? ` · ${result.playersCreated} jugadores creados`
            : ` · ${result.playersCreated} players created`
          : ''
      const assigned =
        result.fideIdsAssigned > 0
          ? isEs
            ? ` · ${result.fideIdsAssigned} FIDE IDs asignados`
            : ` · ${result.fideIdsAssigned} FIDE IDs assigned`
          : ''
      showToast(
        result.linksAdded > 0
          ? isEs
            ? `${result.linksAdded} vínculos añadidos en ${result.gamesLinked} partidas${assigned}${created} · ${result.unlinkedAfter} siguen sin vínculos.`
            : `${result.linksAdded} links added across ${result.gamesLinked} games${assigned}${created} · ${result.unlinkedAfter} still unlinked.`
          : isEs
            ? `No se encontraron vínculos nuevos. ${result.unlinkedAfter} partidas siguen sin vínculos${result.ambiguousSides ? ` · ${result.ambiguousSides} nombres ambiguos` : ''}${result.unmatchedSides ? ` · ${result.unmatchedSides} sin coincidencia` : ''}${assigned}${created}.`
            : `No new links found. ${result.unlinkedAfter} games are still unlinked${result.ambiguousSides ? ` · ${result.ambiguousSides} ambiguous names` : ''}${result.unmatchedSides ? ` · ${result.unmatchedSides} unmatched` : ''}${assigned}${created}.`,
        result.linksAdded > 0 ? 'success' : 'info'
      )
    } catch (error) {
      console.error(error)
      showToast(isEs ? 'No se pudieron vincular las partidas.' : 'Could not link the games.', 'error')
    } finally {
      endActivity(actId)
      setAutoLinkBusy(false)
    }
  }

  const preSortGames = useMemo(() => {
    const list = onlyPendingFilter ? pendingInScope : baseFilteredGames
    if (!selectedFollowedPlayer || colorFilter === 'all') return list
    return list.filter((g) => detectPlayerSide(selectedFollowedPlayer, g) === colorFilter)
  }, [onlyPendingFilter, pendingInScope, baseFilteredGames, selectedFollowedPlayer, colorFilter])

  const colorCounts = useMemo(() => {
    if (!selectedFollowedPlayer) return undefined
    const list = onlyPendingFilter ? pendingInScope : baseFilteredGames
    return {
      all: list.length,
      white: list.filter((g) => detectPlayerSide(selectedFollowedPlayer, g) === 'w').length,
      black: list.filter((g) => detectPlayerSide(selectedFollowedPlayer, g) === 'b').length
    }
  }, [selectedFollowedPlayer, onlyPendingFilter, pendingInScope, baseFilteredGames])

  const allScopeAnalyses = useMemo(() => {
    if (sortOrder === 'recent' || !preSortGames.length) return null
    return db.getGameAnalysisSummaries(preSortGames.map((g) => g.id))
  }, [db, sortOrder, preSortGames, revision])

  const filteredGames = useMemo(() => {
    if (sortOrder === 'recent' || !allScopeAnalyses) return preSortGames

    const metricsOf = (item: Game) => {
      const cached = allScopeAnalyses.get(item.id)
      if (!cached) {
        return {
          analyzed: false,
          acc: null,
          acpl: null,
          blunders: 0,
          mistakes: 0,
          brilliant: 0,
          plies: null,
          anomaly: null,
          outcome: 'unknown' as const
        }
      }
      const side = selectedFollowedPlayer ? detectPlayerSide(selectedFollowedPlayer, item) : null
      const plies = cached.plies
      const anomaly = detectGameAnomaly(plies)
      if (side) {
        const isWhite = side === 'w'
        const cleanRes = item.result.trim()
        const outcome: 'win' | 'draw' | 'loss' | 'unknown' =
          cleanRes === '1/2-1/2' || cleanRes === '½-½'
            ? 'draw'
            : cleanRes === '1-0'
              ? isWhite
                ? 'win'
                : 'loss'
              : cleanRes === '0-1'
                ? isWhite
                  ? 'loss'
                  : 'win'
                : 'unknown'
        return {
          analyzed: true,
          acc: isWhite ? cached.whiteAccuracy : cached.blackAccuracy,
          acpl: isWhite ? cached.whiteAcpl : cached.blackAcpl,
          blunders: isWhite ? cached.whiteBlunders : cached.blackBlunders,
          mistakes: isWhite ? cached.whiteMistakes : cached.blackMistakes,
          brilliant: isWhite ? cached.whiteBrilliant : cached.blackBrilliant,
          plies,
          anomaly,
          outcome
        }
      }
      const avgAcc = (cached.whiteAccuracy + cached.blackAccuracy) / 2
      const avgAcpl = (cached.whiteAcpl + cached.blackAcpl) / 2
      const brilliant = cached.whiteBrilliant + cached.blackBrilliant
      return {
        analyzed: true,
        acc: avgAcc,
        acpl: avgAcpl,
        blunders: Math.round((cached.whiteBlunders + cached.blackBlunders) / 2),
        mistakes: Math.round((cached.whiteMistakes + cached.blackMistakes) / 2),
        brilliant,
        plies,
        anomaly,
        outcome: 'unknown' as const
      }
    }

    const scoreOf = (item: Game) => {
      const m = metricsOf(item)
      return computeGameQualityScore({
        analyzed: m.analyzed,
        accuracy: m.acc,
        acpl: m.acpl,
        blunders: m.blunders,
        mistakes: m.mistakes,
        brilliantMoves: m.brilliant,
        outcome: m.outcome,
        plies: m.plies,
        anomaly: m.anomaly
      })
    }

    return [...preSortGames].sort((a, b) => {
      if (sortOrder === 'best') return scoreOf(b) - scoreOf(a)
      const ma = metricsOf(a)
      const mb = metricsOf(b)
      if (sortOrder === 'accuracy') {
        const aa = ma.analyzed && !ma.anomaly ? (ma.acc ?? -1) : -1
        const bb = mb.analyzed && !mb.anomaly ? (mb.acc ?? -1) : -1
        return bb - aa
      }
      const diff = mb.brilliant - ma.brilliant
      if (diff !== 0) return diff
      return (mb.acc ?? -1) - (ma.acc ?? -1)
    })
  }, [preSortGames, sortOrder, allScopeAnalyses, selectedFollowedPlayer])

  const gamesPager = usePagination(
    filteredGames,
    12,
    `${favFilter}:${colorFilter}:${sortOrder}:${query}:${onlyPendingFilter ? 'p' : 'a'}`
  )

  const runBatchAnalysis = async (queueGames: Game[]) => {
    if (!queueGames.length || batchRunning) return
    const queue = [...queueGames]
    const depth = BATCH_DEPTHS[batchDepthKey]
    setBatchRunning(true)
    stopRef.current = false
    setBatchProgress({
      gameIndex: 1,
      totalGames: queue.length,
      gameTitle: `${queue[0].white} vs ${queue[0].black}`,
      ply: 0,
      totalPlies: 1,
      starting: true
    })

    const controller = new AbortController()
    batchAbortRef.current = controller
    let completed = 0
    const actId = 'batch-analysis-library'
    beginActivity(actId, {
      label: isEs ? 'Análisis Stockfish en lote' : 'Stockfish batch analysis',
      detail: `0 / ${queue.length}`,
      percent: 0,
      onCancel: stopBatch
    })

    try {
      await db.batch(async () => {
        const fullGames = db.getGamesByIds(queue.map((item) => item.id))
        const result = await runParallelAnalysis({
          games: fullGames,
          depth,
          signal: controller.signal,
          onProgress: (progress) => {
            setBatchProgress({
              gameIndex: Math.max(1, progress.completed + 1),
              totalGames: progress.total,
              gameTitle: progress.gameTitle ?? `${fullGames[0]?.white ?? ''} vs ${fullGames[0]?.black ?? ''}`,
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
          onResult: async (target, analysis) => {
            await db.saveGameAnalysis(target.id, depth, analysis)
            setAnalyzedIds((prev) => {
              const next = new Set(prev)
              next.add(target.id)
              return next
            })
            setAnalyses((prev) => {
              const next = new Map(prev)
              next.set(target.id, {
                gameId: target.id,
                depth,
                analyzedAt: new Date().toISOString(),
                whiteAccuracy: analysis.whiteAccuracy,
                blackAccuracy: analysis.blackAccuracy,
                whiteAcpl: analysis.whiteAcpl,
                blackAcpl: analysis.blackAcpl,
                whiteBlunders: analysis.whiteBlunders,
                blackBlunders: analysis.blackBlunders,
                whiteMistakes: analysis.whiteMistakes,
                blackMistakes: analysis.blackMistakes,
                whiteBrilliant: analysis.style?.white.brilliantMoves ?? 0,
                blackBrilliant: analysis.style?.black.brilliantMoves ?? 0,
                openingEco: analysis.opening?.eco ?? null,
                openingName: analysis.opening?.name ?? null,
                plies: analysis.moves.length
              })
              return next
            })
          }
        })
        completed = result.completed
      })

      refresh()
      if (completed > 0) {
        showToast(
          isEs
            ? `${completed} ${completed === 1 ? 'partida analizada' : 'partidas analizadas'} y guardadas en SQLite.`
            : `${completed} ${completed === 1 ? 'game analyzed' : 'games analyzed'} and saved to SQLite.`,
          'success'
        )
      }
    } catch (reason) {
      console.error(reason)
      showToast(isEs ? 'No se pudo completar el análisis en lote.' : 'Batch analysis failed.', 'error')
    } finally {
      endActivity(actId)
      batchAbortRef.current = null
      setBatchRunning(false)
      setBatchProgress(null)
    }
  }

  const stopBatch = () => {
    stopRef.current = true
    batchAbortRef.current?.abort()
  }

  const runBatchPending = () => runBatchAnalysis(pendingInScope)
  const runBatchAll = async () => {
    if (!allPendingGames.length) return
    if (allPendingGames.length > 50) {
      const ok = await confirm({
        title: isEs ? 'Analizar todas las pendientes' : 'Analyze all pending',
        message: isEs
          ? `Se analizarán ${allPendingGames.length} partidas con Stockfish. Puede tardar mucho; puedes detenerlo y continuar después.`
          : `${allPendingGames.length} games will be analyzed with Stockfish. This can take a long time; you can stop and resume later.`,
        confirmLabel: isEs ? 'Analizar todas' : 'Analyze all',
        cancelLabel: intl.formatMessage({ id: 'common.cancel' })
      })
      if (!ok) return
    }
    await runBatchAnalysis(allPendingGames)
  }

  useEffect(() => {
    const ids = gamesPager.pagedItems.map((g) => g.id)
    setAnalyses(ids.length ? db.getGameAnalysisSummaries(ids) : new Map())
  }, [db, gamesPager.pagedItems, revision])

  const closeModal = () => {
    if (busy) return
    setModal(null)
    setError(null)
    setPgnText('')
    setFideInput('')
    setFideReport([])
    setImportProgress(null)
  }

  const openGame = (id: string) => {
    setGame(db.getGame(id))
    setParams({ game: id })
  }

  const saveImportedPgn = async (
    text: string,
    source: string,
    lichessId: string | null = null,
    single?: ParsedGame
  ) => {
    await paintFrame()
    let parsedGames: ParsedGame[]
    if (single) {
      parsedGames = [single]
    } else {
      setImportProgress({
        done: 0,
        total: 1,
        label: isEs ? 'Leyendo partidas PGN…' : 'Parsing PGN games…'
      })
      const parsed = await parsePgnGamesAsync(text, source, lichessId, {
        onProgress: (done, total) => {
          setImportProgress({
            done,
            total,
            label: isEs ? 'Leyendo partidas PGN…' : 'Parsing PGN games…'
          })
        }
      })
      parsedGames = parsed.games
    }
    if (!parsedGames.length) throw new Error('empty')
    let firstId: string | null = null
    let duplicates = 0
    let added = 0
    setImportProgress({
      done: 0,
      total: parsedGames.length,
      label: isEs ? 'Guardando en SQLite…' : 'Saving to SQLite…'
    })
    await db.batch(async () => {
      for (let i = 0; i < parsedGames.length; i += 1) {
        const result = await db.saveGame(parsedGames[i])
        if (result.duplicate) duplicates += 1
        else added += 1
        if (!firstId) firstId = result.id
        if ((i + 1) % 8 === 0 || i === parsedGames.length - 1) {
          setImportProgress({
            done: i + 1,
            total: parsedGames.length,
            label: isEs ? 'Guardando en SQLite…' : 'Saving to SQLite…'
          })
          await paintFrame()
        }
      }
    })
    await db.autoLinkGames()
    setImportProgress(null)
    refresh()
    if (added > 0) showToast(intl.formatMessage({ id: 'analysis.pgnImported' }), 'success')
    if (duplicates > 0) {
      showToast(intl.formatMessage({ id: 'analysis.duplicatesSkipped' }, { count: duplicates }), 'info')
    }
    if (firstId) openGame(firstId)
    return added
  }

  const importPasted = async () => {
    if (!pgnText.trim()) return
    setBusy(true)
    setError(null)
    try {
      await saveImportedPgn(pgnText, 'pgn')
      closeModal()
    } catch (reason) {
      console.error(reason)
      setError(intl.formatMessage({ id: 'errors.parseFailed' }))
    } finally {
      setBusy(false)
    }
  }

  const importUploaded = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      await saveImportedPgn(await file.text(), 'pgn')
      closeModal()
    } catch (reason) {
      console.error(reason)
      setError(intl.formatMessage({ id: 'errors.parseFailed' }))
    } finally {
      setBusy(false)
    }
  }

  const loadLichessUrl = async () => {
    setBusy(true)
    setError(null)
    try {
      const { game: lichessGame } = await fetchLichessGame(lichessUrl)
      await saveImportedPgn(lichessGame.pgn, 'lichess', lichessGame.lichessId, lichessGame)
      closeModal()
    } catch (reason) {
      const message = (reason as Error)?.message
      setError(
        intl.formatMessage({
          id:
            message === 'invalid-lichess'
              ? 'errors.invalidLichess'
              : message === 'lichess-not-found' || message === 'lichess-game-not-found'
                ? 'errors.noGames'
                : 'errors.fetchFailed'
        })
      )
    } finally {
      setBusy(false)
    }
  }

  const loadLichessUser = async () => {
    const clean = lichessUser.trim().replace(/^@/, '')
    if (!clean) return
    setBusy(true)
    setError(null)
    setImportProgress({
      done: 0,
      total: 1,
      label: isEs ? `Descargando partidas de @${clean}…` : `Fetching games for @${clean}…`
    })
    try {
      await paintFrame()
      const userGames = await fetchLichessUserGames(clean, 25)
      if (!userGames.length) {
        setError(intl.formatMessage({ id: 'errors.noGames' }))
        return
      }
      let added = 0
      let duplicates = 0
      let firstId: string | null = null
      await db.batch(async () => {
        for (let i = 0; i < userGames.length; i += 1) {
          const parsed = userGames[i]
          if (!isUsableGame(parsed)) continue
          const res = await db.saveGame(parsed)
          if (res.duplicate) duplicates += 1
          else added += 1
          if (!firstId) firstId = res.id
          setImportProgress({
            done: i + 1,
            total: userGames.length,
            label: isEs ? 'Guardando en SQLite…' : 'Saving to SQLite…'
          })
        }
      })
      await db.autoLinkGames()
      refresh()
      if (added > 0) showToast(intl.formatMessage({ id: 'analysis.pgnImported' }), 'success')
      if (duplicates > 0) {
        showToast(intl.formatMessage({ id: 'analysis.duplicatesSkipped' }, { count: duplicates }), 'info')
      }
      if (firstId) openGame(firstId)
      closeModal()
    } catch {
      setError(intl.formatMessage({ id: 'errors.fetchFailed' }))
    } finally {
      setImportProgress(null)
      setBusy(false)
    }
  }

  const importFideGames = async () => {
    const ids = parseFideIds(fideInput)
    if (!ids.length) {
      setError(
        isEs ? 'Pega al menos un FIDE ID válido (4 a 12 dígitos).' : 'Paste at least one valid FIDE ID (4–12 digits).'
      )
      return
    }
    setBusy(true)
    setError(null)
    setFideReport([])
    const report: typeof fideReport = []
    let totalAdded = 0
    let totalDuplicates = 0
    let totalRepeated = 0
    let totalFailed = 0
    const startedAt = Date.now()
    try {
      for (let index = 0; index < ids.length; index += 1) {
        const fideId = ids[index]
        setFideProgress({
          index: index + 1,
          total: ids.length,
          fideId,
          phase: 'fetching',
          gamesDone: 0,
          gamesTotal: 0,
          added: totalAdded,
          duplicates: totalDuplicates,
          failed: totalFailed,
          startedAt
        })
        try {
          // The FIDE profile names the player; Chess-Results provides the PGNs.
          // Both are independent, so start them together and keep going when only
          // the profile lookup fails (some unrated IDs are absent from FIDE lists).
          const [profileResult, gamesResult] = await Promise.allSettled([
            fetchFideProfile(fideId),
            fetchChessResultsGamesByFideId(fideId)
          ])
          if (gamesResult.status === 'rejected') throw gamesResult.reason
          const profile = profileResult.status === 'fulfilled' ? profileResult.value : null
          const profileError =
            profileResult.status === 'rejected'
              ? profileResult.reason instanceof Error
                ? profileResult.reason.message
                : 'error'
              : null
          const name = profile?.name?.trim() || `FIDE ${fideId}`
          const { games, errors } = gamesResult.value
          setFideProgress((current) =>
            current ? { ...current, phase: 'saving', gamesTotal: games.length, gamesDone: 0 } : current
          )
          let added = 0
          let duplicates = 0
          let repeated = 0
          // Games that chess-results published without moves are skipped by the
          // parser; count them as discarded instead of failing the whole import.
          let discarded = errors.length
          if (games.length > 0) {
            await db.batch(async () => {
              const playerRowId = await db.ensureFidePlayer({
                fideId,
                name,
                federation: profile?.federation,
                title: profile?.title,
                birthYear: profile?.birthYear
              })
              const seenInBatch = new Set<string>()
              let processed = 0
              for (const parsed of games) {
                processed += 1
                if (!isUsableGame(parsed)) {
                  discarded += 1
                } else {
                  const saved = await db.saveGame(parsed)
                  await db.linkGameToPlayer(saved.id, playerRowId)
                  if (saved.duplicate) {
                    // Chess-Results sometimes publishes the same game twice. Only count
                    // it as "already saved" when it was not part of this same download.
                    if (seenInBatch.has(saved.id)) repeated += 1
                    else duplicates += 1
                  } else {
                    added += 1
                  }
                  seenInBatch.add(saved.id)
                }
                if (processed % 4 === 0 || processed === games.length) {
                  setFideProgress((current) =>
                    current
                      ? {
                          ...current,
                          gamesDone: processed,
                          added: totalAdded + added,
                          duplicates: totalDuplicates + duplicates
                        }
                      : current
                  )
                }
              }
            })
          }
          totalAdded += added
          totalDuplicates += duplicates
          totalRepeated += repeated
          setFideProgress((current) =>
            current
              ? {
                  ...current,
                  phase: 'pausing',
                  gamesDone: games.length,
                  added: totalAdded,
                  duplicates: totalDuplicates,
                  failed: totalFailed
                }
              : current
          )
          report.push({
            fideId,
            name,
            added,
            duplicates,
            repeated,
            discarded,
            error:
              games.length === 0 && profileError
                ? profileError === 'fide-proxy-http-404'
                  ? isEs
                    ? 'ID no encontrado en FIDE.'
                    : 'ID not found on FIDE.'
                  : profileError
                : undefined
          })
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : 'error'
          totalFailed += 1
          setFideProgress((current) =>
            current
              ? {
                  ...current,
                  phase: 'pausing',
                  failed: totalFailed,
                  added: totalAdded,
                  duplicates: totalDuplicates
                }
              : current
          )
          report.push({
            fideId,
            name: `FIDE ${fideId}`,
            added: 0,
            duplicates: 0,
            repeated: 0,
            discarded: 0,
            error:
              message === 'fide-proxy-http-404'
                ? isEs
                  ? 'ID no encontrado en FIDE.'
                  : 'ID not found on FIDE.'
                : message
          })
        }
        setFideReport([...report])
        if (index < ids.length - 1) await politeChessResultsPause()
      }
      await db.autoLinkGames()
      refresh()
      if (totalAdded > 0) {
        showToast(
          isEs
            ? `+${totalAdded} ${totalAdded === 1 ? 'partida nueva importada' : 'partidas nuevas importadas'} desde Chess-Results (${totalDuplicates} ya existían, ${totalRepeated} repetidas en el origen).`
            : `+${totalAdded} new ${totalAdded === 1 ? 'game imported' : 'games imported'} from Chess-Results (${totalDuplicates} already saved, ${totalRepeated} repeated at the source).`,
          'success'
        )
      } else if (totalRepeated > 0) {
        showToast(
          isEs
            ? `Sin partidas nuevas: ${totalDuplicates} ya estaban en tu biblioteca y ${totalRepeated} venían repetidas en el origen.`
            : `No new games: ${totalDuplicates} already in your library and ${totalRepeated} repeated at the source.`,
          'info'
        )
      } else if (totalDuplicates > 0) {
        showToast(
          isEs
            ? `Sin partidas nuevas: ${totalDuplicates} ya estaban en tu biblioteca.`
            : `No new games: ${totalDuplicates} already in your library.`,
          'info'
        )
      } else {
        showToast(
          isEs
            ? 'No se encontraron PGNs publicados en Chess-Results para esos FIDE IDs.'
            : 'No PGNs published on Chess-Results for those FIDE IDs.',
          'info'
        )
      }
    } finally {
      setBusy(false)
      setFideProgress(null)
    }
  }

  const deleteGame = async () => {
    if (!game) return
    const ok = await confirm({
      title: intl.formatMessage({ id: 'analysis.deleteGame' }),
      message: intl.formatMessage({ id: 'analysis.deleteGameConfirm' }),
      confirmLabel: intl.formatMessage({ id: 'common.delete' }),
      cancelLabel: intl.formatMessage({ id: 'common.cancel' }),
      destructive: true
    })
    if (!ok) return
    await db.deleteGame(game.id)
    refresh()
    showToast(intl.formatMessage({ id: 'analysis.deleteGameDone' }), 'success')
    setGame(null)
    setParams({})
  }

  const fidePhaseFraction = fideProgress
    ? fideProgress.phase === 'fetching'
      ? 0.1
      : fideProgress.phase === 'saving'
        ? 0.15 + (fideProgress.gamesTotal > 0 ? 0.8 * (fideProgress.gamesDone / fideProgress.gamesTotal) : 0.3)
        : 1
    : 0
  const fidePercent = fideProgress
    ? Math.min(100, Math.round(((fideProgress.index - 1 + fidePhaseFraction) / Math.max(1, fideProgress.total)) * 100))
    : 0
  const fideElapsed = fideProgress ? Math.max(0, (Date.now() - fideProgress.startedAt) / 1000) : 0
  const fideCompletedIds = fideProgress ? fideProgress.index - 1 : 0
  const fideEta =
    fideProgress && fideCompletedIds > 0
      ? (fideElapsed / fideCompletedIds) * Math.max(0, fideProgress.total - fideCompletedIds)
      : null
  const fideStageLabel = fideProgress
    ? fideProgress.phase === 'fetching'
      ? isEs
        ? 'Buscando perfil FIDE y PGNs en Chess-Results…'
        : 'Fetching FIDE profile and Chess-Results PGNs…'
      : fideProgress.phase === 'saving'
        ? fideProgress.gamesTotal > 0
          ? isEs
            ? `Guardando partida ${fideProgress.gamesDone} de ${fideProgress.gamesTotal}…`
            : `Saving game ${fideProgress.gamesDone} of ${fideProgress.gamesTotal}…`
          : isEs
            ? 'Sin PGN publicados para este ID…'
            : 'No published PGNs for this ID…'
        : isEs
          ? 'Cerrando jugador…'
          : 'Finishing player…'
    : ''

  const defaultAnalysisTab: 'library' | 'import' | 'spotlight' = games.length > 0 ? 'library' : 'import'
  const rawTabParam = params.get('tab')
  const activeAnalysisTab: 'library' | 'import' | 'spotlight' =
    rawTabParam === 'library' || rawTabParam === 'import' || rawTabParam === 'spotlight'
      ? rawTabParam
      : defaultAnalysisTab
  const setAnalysisTab = (nextTab: 'library' | 'import' | 'spotlight') => {
    const next = new URLSearchParams(params)
    if (nextTab === defaultAnalysisTab) next.delete('tab')
    else next.set('tab', nextTab)
    setParams(next, { replace: true })
  }

  return (
    <div className={cx('page', !game && 'page--analysis-library')}>
      {!game ? (
        <>
          <header className="page-header">
            <div>
              <span className="kicker">
                <Sparkles size={13} /> Stockfish WASM
              </span>
              <h1>{intl.formatMessage({ id: 'analysis.title' })}</h1>
              <p>{intl.formatMessage({ id: 'analysis.subtitle' })}</p>
            </div>
            <div className="row-actions">
              {allPendingGames.length > 0 && !batchRunning ? (
                <button type="button" className="button button--outline button--sm" onClick={runBatchAll}>
                  <Zap size={14} />
                  {isEs
                    ? `Analizar pendientes (${allPendingGames.length})`
                    : `Analyze pending (${allPendingGames.length})`}
                </button>
              ) : null}
              <button
                type="button"
                className="button button--primary button--sm"
                onClick={() => setAnalysisTab('import')}
              >
                <Plus size={14} /> {isEs ? 'Importar PGN' : 'Import PGN'}
              </button>
            </div>
          </header>

          <nav className="dash-tabs" role="tablist" aria-label={intl.formatMessage({ id: 'analysis.title' })}>
            <button
              type="button"
              role="tab"
              aria-selected={activeAnalysisTab === 'library'}
              className={cx('dash-tab', activeAnalysisTab === 'library' && 'is-active')}
              onClick={() => setAnalysisTab('library')}
            >
              <Library size={15} />
              <span>{intl.formatMessage({ id: 'analysis.savedGames' })}</span>
              <span className="live-tab-count">{games.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeAnalysisTab === 'import'}
              className={cx('dash-tab', activeAnalysisTab === 'import' && 'is-active')}
              onClick={() => setAnalysisTab('import')}
            >
              <Upload size={15} />
              <span>{isEs ? 'Importar y lote' : 'Import & batch'}</span>
              {allPendingGames.length > 0 ? <span className="live-tab-count">{allPendingGames.length}</span> : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeAnalysisTab === 'spotlight'}
              className={cx('dash-tab', activeAnalysisTab === 'spotlight' && 'is-active')}
              onClick={() => setAnalysisTab('spotlight')}
            >
              <Sparkles size={15} />
              <span>{isEs ? 'Partida magistral' : 'Master game'}</span>
            </button>
          </nav>

          {activeAnalysisTab === 'import' ? (
            <div className="analysis-import-tab">
              <section className={cx('analysis-launch-grid', games.length > 0 && 'is-compact')}>
                <button className="launch-card launch-card--accent" onClick={() => setModal('upload')}>
                  <span className="launch-card__icon">
                    <FileUp size={23} />
                  </span>
                  <strong>{intl.formatMessage({ id: 'analysis.upload' })}</strong>
                  <span>.pgn · {intl.formatMessage({ id: 'common.localOnly' })}</span>
                </button>
                <button className="launch-card" onClick={() => setModal('paste')}>
                  <span className="launch-card__icon">
                    <ClipboardPaste size={23} />
                  </span>
                  <strong>{intl.formatMessage({ id: 'analysis.paste' })}</strong>
                  <span>PGN · {intl.formatMessage({ id: 'common.localOnly' })}</span>
                </button>
                <button className="launch-card" onClick={() => setModal('lichess')}>
                  <span className="launch-card__icon">
                    <Link2 size={23} />
                  </span>
                  <strong>{intl.formatMessage({ id: 'analysis.fromLichess' })}</strong>
                  <span>lichess.org</span>
                </button>
                <button className="launch-card" onClick={() => setModal('fide')}>
                  <span className="launch-card__icon">
                    <Globe size={23} />
                  </span>
                  <strong>{isEs ? 'Buscar por FIDE ID' : 'Search by FIDE ID'}</strong>
                  <span>chess-results.com</span>
                </button>
              </section>

              {games.length > 0 || batchRunning ? (
                <section className="batch-bar">
                  <div className="batch-bar__info">
                    <span className="kicker">
                      <Zap size={13} /> Stockfish WASM ·{' '}
                      {isEs ? 'Atajo de análisis en lote' : 'Batch analysis shortcut'}
                    </span>
                    <strong>
                      {batchRunning && batchProgress
                        ? batchProgress.starting
                          ? isEs
                            ? `Iniciando Stockfish WASM (${batchProgress.totalGames} pendientes)...`
                            : `Starting Stockfish WASM (${batchProgress.totalGames} pending)...`
                          : (batchProgress.activeCount ?? 1) > 1
                            ? isEs
                              ? `Analizando ${batchProgress.activeCount} partidas en paralelo · ${batchProgress.completedGames ?? 0}/${batchProgress.totalGames} terminadas`
                              : `Analyzing ${batchProgress.activeCount} games in parallel · ${batchProgress.completedGames ?? 0}/${batchProgress.totalGames} done`
                            : isEs
                              ? `Analizando partida ${batchProgress.gameIndex} de ${batchProgress.totalGames} · Jugada ${batchProgress.ply}/${batchProgress.totalPlies}`
                              : `Analyzing game ${batchProgress.gameIndex} of ${batchProgress.totalGames} · Move ${batchProgress.ply}/${batchProgress.totalPlies}`
                        : isEs
                          ? isFiltered
                            ? `${pendingInScope.length} pendientes en el filtro · ${allPendingGames.length} en toda la biblioteca`
                            : `${allPendingGames.length} ${allPendingGames.length === 1 ? 'partida pendiente' : 'partidas pendientes'} en toda la biblioteca`
                          : isFiltered
                            ? `${pendingInScope.length} pending in filter · ${allPendingGames.length} across the library`
                            : `${allPendingGames.length} pending ${allPendingGames.length === 1 ? 'game' : 'games'} across the library`}
                    </strong>
                    {batchRunning && batchProgress ? (
                      <>
                        <small>{batchProgress.gameTitle}</small>
                        <div className="progress-track">
                          <span
                            style={{
                              width: `${batchProgress.starting ? 4 : Math.max(2, batchProgress.percent ?? 0)}%`
                            }}
                          />
                        </div>
                      </>
                    ) : (
                      <small>
                        {isEs
                          ? 'Analiza automáticamente las partidas sin evaluación Stockfish y las guarda una por una en SQLite.'
                          : 'Automatically analyzes unanalyzed games with Stockfish and saves each one to SQLite.'}
                      </small>
                    )}
                  </div>

                  <div className="batch-bar__controls">
                    {!batchRunning ? (
                      <>
                        <label className="depth-select">
                          <span>{intl.formatMessage({ id: 'analysis.depth' })}</span>
                          <select
                            value={batchDepthKey}
                            onChange={(e) => setBatchDepthKey(e.target.value as keyof typeof BATCH_DEPTHS)}
                          >
                            <option value="quick">{intl.formatMessage({ id: 'analysis.quick' })} · 8</option>
                            <option value="standard">{intl.formatMessage({ id: 'analysis.standard' })} · 12</option>
                            <option value="deep">{intl.formatMessage({ id: 'analysis.deep' })} · 16</option>
                          </select>
                        </label>
                        {isFiltered ? (
                          <>
                            <button
                              type="button"
                              className="button button--outline"
                              onClick={runBatchPending}
                              disabled={pendingInScope.length === 0}
                            >
                              <Zap size={16} />
                              {isEs
                                ? `Analizar filtro (${pendingInScope.length})`
                                : `Analyze filter (${pendingInScope.length})`}
                            </button>
                            <button
                              type="button"
                              className="button button--primary"
                              onClick={runBatchAll}
                              disabled={allPendingGames.length === 0}
                            >
                              <Zap size={16} />
                              {isEs
                                ? `Analizar todas (${allPendingGames.length})`
                                : `Analyze all (${allPendingGames.length})`}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="button button--primary"
                            onClick={runBatchAll}
                            disabled={allPendingGames.length === 0}
                          >
                            <Zap size={16} />
                            {isEs
                              ? `Analizar todas (${allPendingGames.length})`
                              : `Analyze all (${allPendingGames.length})`}
                          </button>
                        )}
                      </>
                    ) : (
                      <button type="button" className="button button--outline" onClick={stopBatch}>
                        <Square size={15} /> {intl.formatMessage({ id: 'analysis.stop' })}
                      </button>
                    )}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {activeAnalysisTab === 'spotlight' ? (
            <MasterGameSpotlight following={following} onOpenGame={openGame} />
          ) : null}

          {activeAnalysisTab === 'library' ? (
            <section className="library-section">
              {batchRunning && batchProgress ? (
                <section className="batch-bar">
                  <div className="batch-bar__info">
                    <span className="kicker">
                      <Zap size={13} /> Stockfish WASM · {isEs ? 'En progreso' : 'Running'}
                    </span>
                    <strong>
                      {batchProgress.starting
                        ? isEs
                          ? `Iniciando Stockfish WASM (${batchProgress.totalGames} pendientes)...`
                          : `Starting Stockfish WASM (${batchProgress.totalGames} pending)...`
                        : (batchProgress.activeCount ?? 1) > 1
                          ? isEs
                            ? `Analizando ${batchProgress.activeCount} partidas en paralelo · ${batchProgress.completedGames ?? 0}/${batchProgress.totalGames} terminadas`
                            : `Analyzing ${batchProgress.activeCount} games in parallel · ${batchProgress.completedGames ?? 0}/${batchProgress.totalGames} done`
                          : isEs
                            ? `Analizando partida ${batchProgress.gameIndex} de ${batchProgress.totalGames} · Jugada ${batchProgress.ply}/${batchProgress.totalPlies}`
                            : `Analyzing game ${batchProgress.gameIndex} of ${batchProgress.totalGames} · Move ${batchProgress.ply}/${batchProgress.totalPlies}`}
                    </strong>
                    <div className="progress-track">
                      <span
                        style={{
                          width: `${batchProgress.starting ? 4 : Math.max(2, batchProgress.percent ?? 0)}%`
                        }}
                      />
                    </div>
                  </div>
                  <div className="batch-bar__controls">
                    <button type="button" className="button button--outline" onClick={stopBatch}>
                      <Square size={15} /> {intl.formatMessage({ id: 'analysis.stop' })}
                    </button>
                  </div>
                </section>
              ) : null}

              <div className="toolbar">
                <label className="search-field">
                  <Search size={18} />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={intl.formatMessage({ id: 'analysis.searchLocal' })}
                  />
                </label>
                <label className="batch-toggle">
                  <input
                    type="checkbox"
                    checked={onlyPendingFilter}
                    onChange={(event) => setOnlyPendingFilter(event.target.checked)}
                  />
                  <span>
                    {isEs ? 'Solo pendientes' : 'Pending only'} ({pendingInScope.length})
                  </span>
                </label>
                <label className="follow-select-field">
                  <Link2 size={13} />
                  <span>{isEs ? 'Vínculo' : 'Link'}</span>
                  <select
                    value={linkFilter}
                    onChange={(event) => setLinkFilter(event.target.value as 'all' | 'linked' | 'unlinked' | 'partial')}
                  >
                    <option value="all">{isEs ? 'Todas' : 'All'}</option>
                    <option value="linked">{isEs ? 'Vinculadas' : 'Linked'}</option>
                    <option value="unlinked">
                      {isEs ? 'Sin vincular' : 'Unlinked'} ({formatNumber(unlinkedGames, locale)})
                    </option>
                    <option value="partial">
                      {isEs ? 'Incompletas' : 'Incomplete'} ({formatNumber(partialGames, locale)})
                    </option>
                  </select>
                </label>
                {(linkFilter === 'unlinked' || linkFilter === 'partial') && (unlinkedGames > 0 || partialGames > 0) ? (
                  <button
                    type="button"
                    className="button button--outline button--sm"
                    onClick={() => void runAutoLink()}
                    disabled={autoLinkBusy}
                  >
                    {autoLinkBusy ? <LoaderCircle size={14} className="spin" /> : <Link2 size={14} />}
                    {autoLinkBusy ? (isEs ? 'Vinculando…' : 'Linking…') : isEs ? 'Vincular' : 'Auto-link'}
                  </button>
                ) : null}
                <details className="action-menu">
                  <summary className="button button--outline button--sm">
                    {autoLinkBusy ? <LoaderCircle size={14} className="spin" /> : <Link2 size={14} />}
                    <span>{isEs ? 'Gestionar vínculos' : 'Link tools'}</span>
                    {unlinkedGames + partialGames > 0 ? (
                      <span className="soft-badge">{formatNumber(unlinkedGames + partialGames, locale)}</span>
                    ) : null}
                    <ChevronDown size={14} />
                  </summary>
                  <div className="action-menu__list">
                    <button
                      type="button"
                      className="action-menu__item"
                      onClick={(e) => {
                        e.currentTarget.closest('details')?.removeAttribute('open')
                        void runAutoLink()
                      }}
                      disabled={autoLinkBusy}
                      title={
                        isEs
                          ? 'Intentar vincular todas las partidas por FIDE ID, nombre y torneo'
                          : 'Try to link all games by FIDE ID, name and tournament'
                      }
                    >
                      <Link2 size={14} />
                      {autoLinkBusy
                        ? isEs
                          ? 'Vinculando…'
                          : 'Linking…'
                        : isEs
                          ? 'Vincular automáticamente'
                          : 'Auto-link games'}
                    </button>
                    {unlinkedGames > 0 || partialGames > 0 ? (
                      <button
                        type="button"
                        className="action-menu__item"
                        onClick={(e) => {
                          e.currentTarget.closest('details')?.removeAttribute('open')
                          void runAutoLink(true)
                        }}
                        disabled={autoLinkBusy}
                        title={
                          isEs
                            ? 'Crear jugadores nuevos desde las partidas sin vínculo y vincularlas'
                            : 'Create new players from unlinked games and link them'
                        }
                      >
                        <Plus size={14} />
                        {isEs ? 'Crear jugadores faltantes y vincular' : 'Create missing players & link'}
                      </button>
                    ) : null}
                  </div>
                </details>
                <span className="result-count">
                  {formatNumber(filteredGames.length, locale)}{' '}
                  {isEs
                    ? filteredGames.length === 1
                      ? 'partida'
                      : 'partidas'
                    : filteredGames.length === 1
                      ? 'game'
                      : 'games'}
                </span>
              </div>

              <PlayerFilterBar following={following} value={favFilter} onChange={setFavFilter} />

              {games.length > 0 ? (
                <GameListControls
                  colorFilter={colorFilter}
                  onColorChange={setColorFilter}
                  sortOrder={sortOrder}
                  onSortChange={setSortOrder}
                  showColorFilter={Boolean(selectedFollowedPlayer)}
                  counts={colorCounts}
                  timeControlFilter={timeControlFilter}
                  onTimeControlChange={setTimeControlFilter}
                  timeControlCounts={timeControlCounts}
                />
              ) : null}

              {filteredGames.length ? (
                <>
                  <div className="game-library">
                    {gamesPager.pagedItems.map((savedGame) => {
                      const cached = analyses.get(savedGame.id)
                      const whiteAcc = cached ? Math.round(cached.whiteAccuracy) : null
                      const blackAcc = cached ? Math.round(cached.blackAccuracy) : null
                      const eco = cached?.openingEco ?? null
                      const openingTitle = cached?.openingName ?? undefined
                      const totalBrilliant = (cached?.whiteBrilliant ?? 0) + (cached?.blackBrilliant ?? 0)
                      return (
                        <div className="game-library__row" key={savedGame.id}>
                          <button className="game-library__main" onClick={() => openGame(savedGame.id)}>
                            <div className="game-library__players">
                              <span className="game-side-dot game-side-dot--white" />
                              <strong>{savedGame.white}</strong>
                              <span className="vs">vs</span>
                              <strong>{savedGame.black}</strong>
                            </div>
                            <div className="game-library__meta">
                              <span>{savedGame.event ?? 'PGN'}</span>
                              <span>{savedGame.date ? formatDate(savedGame.date, locale) : ''}</span>
                              {eco ? (
                                <span className="soft-badge" title={openingTitle}>
                                  {eco}
                                </span>
                              ) : null}
                              {cached && whiteAcc !== null && blackAcc !== null ? (
                                <span className="snapshot-status is-final" title={`Stockfish D${cached.depth}`}>
                                  {whiteAcc}% / {blackAcc}%
                                </span>
                              ) : (
                                <span className="snapshot-status is-partial">
                                  <Clock3 size={11} /> {isEs ? 'Pendiente' : 'Pending'}
                                </span>
                              )}
                              {totalBrilliant > 0 ? (
                                <span className="move-glyph move-glyph--best">!! {totalBrilliant}</span>
                              ) : null}
                              <TimeControlBadge value={savedGame.timeControl} isEs={isEs} />
                              <span className="soft-badge">{savedGame.result}</span>
                              {savedGame.lichessId ? <span className="soft-badge">Lichess</span> : null}
                              {partialGameIds.has(savedGame.id) ? (
                                <span className="soft-badge unlinked-badge">
                                  {isEs ? 'Falta 1 jugador' : '1 player missing'}
                                </span>
                              ) : linkedGameIds.has(savedGame.id) ? (
                                <span className="soft-badge">{isEs ? 'Vinculada' : 'Linked'}</span>
                              ) : (
                                <span className="soft-badge unlinked-badge">{isEs ? 'Sin vincular' : 'Unlinked'}</span>
                              )}
                            </div>
                          </button>
                          <DeleteGameButton
                            gameId={savedGame.id}
                            gameLabel={`${savedGame.white} vs ${savedGame.black}`}
                            className="game-library__delete"
                            disabled={batchRunning}
                          />
                        </div>
                      )
                    })}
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
                <div className="empty-state empty-state--compact">
                  <Library size={28} />
                  <p>
                    {linkFilter === 'unlinked'
                      ? isEs
                        ? 'No hay partidas sin vincular con los filtros actuales.'
                        : 'No unlinked games match the current filters.'
                      : linkFilter === 'partial'
                        ? isEs
                          ? 'No hay partidas incompletas con los filtros actuales.'
                          : 'No incomplete games match the current filters.'
                        : games.length
                          ? intl.formatMessage({ id: 'analysis.noGames' })
                          : intl.formatMessage({ id: 'analysis.noSaved' })}
                  </p>
                  {linkFilter !== 'unlinked' && linkFilter !== 'partial' ? (
                    <button className="button button--primary" onClick={() => setModal('paste')}>
                      <Plus size={16} /> {intl.formatMessage({ id: 'analysis.paste' })}
                    </button>
                  ) : null}
                </div>
              )}
            </section>
          ) : null}
        </>
      ) : (
        <>
          <SmartBackLink
            fallbackLabel={intl.formatMessage({ id: 'analysis.library' })}
            onFallback={() => setParams({})}
            preferHistoryWhen={(prev) => prev.pathname !== '/analysis' || new URLSearchParams(prev.search).has('game')}
            secondaryLabel={intl.formatMessage({ id: 'analysis.library' })}
            onSecondary={() => setParams({})}
          />
          <AnalysisWorkspace game={game} onDelete={deleteGame} />
        </>
      )}

      <Modal
        open={modal === 'paste'}
        title={intl.formatMessage({ id: 'analysis.paste' })}
        onClose={closeModal}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
        footer={
          <>
            <button className="button button--ghost" onClick={closeModal} disabled={busy}>
              {intl.formatMessage({ id: 'common.cancel' })}
            </button>
            <button className="button button--primary" onClick={importPasted} disabled={busy || !pgnText.trim()}>
              {busy ? intl.formatMessage({ id: 'common.loading' }) : intl.formatMessage({ id: 'analysis.load' })}
            </button>
          </>
        }
      >
        <textarea
          className="pgn-textarea"
          value={pgnText}
          onChange={(event) => setPgnText(event.target.value)}
          placeholder={'[Event "My tournament"]\n[White "Player A"]\n[Black "Player B"]\n\n1. e4 e5 2. Nf3 Nc6 …'}
          rows={14}
          spellCheck={false}
          disabled={busy}
        />
        {busy && importProgress ? (
          <LoadingState
            compact
            title={importProgress.label}
            progress={{ current: importProgress.done, total: importProgress.total }}
          />
        ) : null}
        {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}
        <p className="privacy-note">{intl.formatMessage({ id: 'analysis.localEngine' })}</p>
      </Modal>

      <Modal
        open={modal === 'upload'}
        title={intl.formatMessage({ id: 'analysis.upload' })}
        onClose={closeModal}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
      >
        <button className="drop-zone" onClick={() => uploadRef.current?.click()} type="button" disabled={busy}>
          {busy ? <LoaderCircle size={28} className="spin" /> : <Upload size={28} />}
          <strong>
            {busy
              ? (importProgress?.label ?? intl.formatMessage({ id: 'common.loading' }))
              : intl.formatMessage({ id: 'import.dropTitle' })}
          </strong>
          <span>PGN</span>
          <input
            ref={uploadRef}
            hidden
            type="file"
            accept=".pgn,application/x-chess-pgn,text/plain"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              void importUploaded(file)
            }}
          />
        </button>
        {busy ? (
          <LoadingState
            compact
            title={importProgress?.label ?? intl.formatMessage({ id: 'common.loading' })}
            progress={importProgress ? { current: importProgress.done, total: importProgress.total } : undefined}
          />
        ) : null}
        {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}
      </Modal>

      <Modal
        open={modal === 'lichess'}
        title={intl.formatMessage({ id: 'analysis.fromLichess' })}
        onClose={closeModal}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
        wide
      >
        <div className="lichess-import-grid">
          <div>
            <label className="field">
              <span>{intl.formatMessage({ id: 'analysis.gameUrl' })}</span>
              <div className="inline-field">
                <input
                  value={lichessUrl}
                  onChange={(event) => setLichessUrl(event.target.value)}
                  placeholder="https://lichess.org/abcdefgh"
                  inputMode="url"
                  disabled={busy}
                />
                <button
                  className="button button--primary button--sm"
                  onClick={loadLichessUrl}
                  disabled={busy || !lichessUrl.trim()}
                >
                  {busy ? <LoaderCircle size={14} className="spin" /> : null}
                  {intl.formatMessage({ id: 'analysis.fetch' })}
                </button>
              </div>
            </label>
            <div className="or-divider">
              <span>—</span>
            </div>
            <label className="field">
              <span>{intl.formatMessage({ id: 'analysis.username' })}</span>
              <div className="inline-field">
                <input
                  value={lichessUser}
                  onChange={(event) => setLichessUser(event.target.value)}
                  placeholder="username"
                  autoCapitalize="none"
                  disabled={busy}
                />
                <button
                  type="button"
                  className="button button--primary button--sm"
                  onClick={loadLichessUser}
                  disabled={busy || !lichessUser.trim()}
                >
                  {busy ? <LoaderCircle size={14} className="spin" /> : null}
                  {intl.formatMessage({ id: 'analysis.searchLichess' })}
                </button>
                <a
                  className={`button button--outline button--sm ${!lichessUser.trim() ? 'is-disabled' : ''}`}
                  href={
                    lichessUser.trim()
                      ? `https://lichess.org/@/${encodeURIComponent(lichessUser.trim().replace(/^@/, ''))}`
                      : undefined
                  }
                  target="_blank"
                  rel="noreferrer"
                  aria-disabled={!lichessUser.trim()}
                  onClick={(event) => !lichessUser.trim() && event.preventDefault()}
                >
                  {intl.formatMessage({ id: 'analysis.openProfile' })} <ExternalLink size={14} />
                </a>
              </div>
            </label>
          </div>
          <div className="lichess-results">
            <span className="filter-label">{intl.formatMessage({ id: 'analysis.username' })}</span>
            {busy ? (
              <LoadingState
                compact
                title={importProgress?.label ?? intl.formatMessage({ id: 'common.loading' })}
                progress={importProgress ? { current: importProgress.done, total: importProgress.total } : undefined}
              />
            ) : (
              <p className="muted lichess-help">
                {isEs
                  ? 'Ingresa un usuario público de Lichess para importar hasta 25 partidas recientes directamente en tu biblioteca local.'
                  : 'Enter any public Lichess username to import up to 25 recent games directly into your local library.'}
              </p>
            )}
          </div>
        </div>
        {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}
        <p className="privacy-note">{intl.formatMessage({ id: 'settings.privacyCopy' })}</p>
      </Modal>

      <Modal
        open={modal === 'fide'}
        title={isEs ? 'Importar partidas por FIDE ID' : 'Import games by FIDE ID'}
        onClose={closeModal}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
        wide
        footer={
          <>
            <button className="button button--ghost" onClick={closeModal} disabled={busy}>
              {intl.formatMessage({ id: 'common.cancel' })}
            </button>
            <button className="button button--primary" onClick={importFideGames} disabled={busy || !fideInput.trim()}>
              {busy ? (
                <>
                  <LoaderCircle size={16} className="spin" />
                  {isEs ? 'Importando' : 'Importing'}
                  {fideProgress ? ` ${fideProgress.index}/${fideProgress.total}` : ''}…
                </>
              ) : (
                <>
                  <Search size={16} />
                  {isEs ? 'Buscar e importar' : 'Search and import'}
                </>
              )}
            </button>
          </>
        }
      >
        <label className="field">
          <span>{isEs ? 'Uno o varios FIDE IDs' : 'One or more FIDE IDs'}</span>
          <textarea
            className="pgn-textarea"
            value={fideInput}
            onChange={(event) => setFideInput(event.target.value)}
            placeholder={'3464687\n3490718'}
            rows={5}
            spellCheck={false}
            disabled={busy}
          />
        </label>
        <p className="privacy-note">
          {isEs
            ? 'Pega IDs separados por líneas, comas o espacios. También acepta URLs de ratings.fide.com. Se descargan los PGN publicados en Chess-Results y solo se guardan las partidas que aún no están en la biblioteca.'
            : 'Paste IDs separated by lines, commas or spaces. ratings.fide.com profile URLs also work. Published Chess-Results PGNs are downloaded and only games missing from the library are saved.'}
        </p>

        {fideProgress ? (
          <div className="fide-progress fide-progress--import" role="status" aria-live="polite">
            <div className="fide-progress__head">
              <span className="kicker">
                <LoaderCircle size={13} className="spin" />{' '}
                {isEs ? 'Importando PGNs desde Chess-Results' : 'Importing PGNs from Chess-Results'}
              </span>
              <strong>{fidePercent}%</strong>
            </div>
            <div className="progress-track progress-track--thick">
              <span style={{ width: `${fidePercent}%` }} />
            </div>
            <div className="fide-progress__meta">
              <strong>
                FIDE {fideProgress.index} {isEs ? 'de' : 'of'} {fideProgress.total} · {fideProgress.fideId}
              </strong>
              <span>{fideStageLabel}</span>
            </div>
            <div className="fide-progress__counts">
              <span className="is-ok">
                +{fideProgress.added} {isEs ? 'nuevas' : 'new'}
              </span>
              <span>
                {fideProgress.duplicates} {isEs ? 'ya existían' : 'already saved'}
              </span>
              <span className={fideProgress.failed ? 'is-error' : undefined}>
                {fideProgress.failed} {isEs ? 'fallidos' : 'failed'}
              </span>
              <span>{formatDuration(fideElapsed)}</span>
              {fideEta !== null ? (
                <span>
                  ~{formatDuration(fideEta)} {isEs ? 'restantes' : 'left'}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {fideReport.length ? (
          <ul className="fide-report">
            {fideReport.map((row) => (
              <li key={row.fideId} className={row.error ? 'is-error' : undefined}>
                <div>
                  <strong>{row.name}</strong>
                  <small>FIDE {row.fideId} · chess-results</small>
                </div>
                <span>
                  {row.error
                    ? row.error
                    : row.added + row.duplicates + row.repeated + row.discarded === 0
                      ? isEs
                        ? 'Sin PGN publicados en Chess-Results.'
                        : 'No PGNs published on Chess-Results.'
                      : [
                          isEs ? `+${row.added} nuevas` : `+${row.added} new`,
                          isEs ? `${row.duplicates} ya existían` : `${row.duplicates} already saved`,
                          row.repeated
                            ? isEs
                              ? `${row.repeated} repetidas en el origen`
                              : `${row.repeated} repeated at the source`
                            : null,
                          row.discarded ? (isEs ? `${row.discarded} descartadas` : `${row.discarded} discarded`) : null
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}
      </Modal>
    </div>
  )
}
