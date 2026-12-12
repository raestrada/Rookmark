import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  ChevronDown,
  Globe,
  Heart,
  Link2,
  LoaderCircle,
  GitMerge,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Star,
  Users
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link } from 'react-router-dom'
import { useActivity } from '../contexts/ActivityContext'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type {
  FollowedPlayer,
  Game,
  GameAnalysisSummary,
  GameTimeControlFilter,
  PlayerDirectoryEntry,
  PlayerDirectorySort,
  PlayerAgeFilter,
  PlayerDuplicatePreview,
  PlayerInfoFilter
} from '../types'
import {
  buildPlayerCoachingProfile,
  computeGameQualityScore,
  detectGameAnomaly,
  detectPlayerSide,
  type GameColorFilter,
  type GameSortOrder
} from '../engine/playerProfile'
import { type PlayerArchetype } from '../engine/playerArchetype'
import { ArchetypeIcon } from '../components/ArchetypeIcon'
import { FederationFlag } from '../components/FederationFlag'
import { GameListControls } from '../components/GameListControls'
import { TimeControlBadge } from '../components/TimeControlBadge'
import { cx, formatDate, formatNumber } from '../lib/utils'
import { filterGamesByTimeControl } from '../lib/timeControl'
import { syncPlayerOnlineGames, type OnlineSyncProgress } from '../lib/onlineGames'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { DeleteGameButton } from '../components/DeleteGameButton'
import { LoadingState } from '../components/LoadingState'
import { Modal } from '../components/Modal'
import { Pagination, usePagination } from '../components/Pagination'
import { PlayersHubNav } from '../components/PlayersHubNav'
import { cleanFideId, refreshPlayerFideProfile } from '../lib/fide'
import { ageFromBirthYear, ageGroupFromBirthYear, ageGroupLabel, ageGroupOptions } from '../lib/age'

type LinkedGame = Game & { linkedPlayerName: string; linkedPlayerId: string }
type FollowFilter = 'all' | 'followed' | 'unfollowed'
type FollowSortKey = Exclude<PlayerDirectorySort, 'relevance'>
type SortDir = 'asc' | 'desc'

function pgnPhaseLabel(phase: OnlineSyncProgress['phase'], isEs: boolean): string {
  if (phase === 'chessresults') return 'Chess-Results'
  if (phase === 'broadcasts') return isEs ? 'Lichess Broadcasts' : 'Lichess Broadcasts'
  if (phase === 'lichess') return 'Lichess'
  if (phase === 'chesscom') return 'Chess.com'
  return isEs ? 'Guardando PGNs' : 'Saving PGNs'
}

function asFollowedRecord(entry: PlayerDirectoryEntry): FollowedPlayer {
  return {
    id: entry.id,
    fideId: entry.fideId,
    name: entry.name,
    normalizedName: entry.normalizedName,
    federation: entry.federation,
    title: entry.title,
    sex: entry.sex,
    birthYear: entry.birthYear,
    club: entry.club,
    note: null,
    followedAt: entry.followedAt ?? '',
    tournamentsCount: entry.tournamentsCount,
    averageScore: null,
    averageScorePercent: entry.averageScorePercent,
    latestTournament: entry.latestTournament
  }
}

function hasPlayerInfo(player: PlayerDirectoryEntry): boolean {
  return player.tournamentsCount > 0 || player.gamesCount > 0
}

export function FollowingPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const { beginActivity, updateActivity, endActivity } = useActivity()
  const isEs = locale.startsWith('es')

  // Directory listing (includes both followed and not-yet-followed players).
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [federation, setFederation] = useState('all')
  const [followFilter, setFollowFilter] = useState<FollowFilter>('all')
  const [infoFilter, setInfoFilter] = useState<PlayerInfoFilter>('all')
  const [ageFilter, setAgeFilter] = useState<PlayerAgeFilter>('all')
  const [showMoreFilters, setShowMoreFilters] = useState(false)
  const [sortKey, setSortKey] = useState<FollowSortKey>('rating')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [archetypeMap, setArchetypeMap] = useState<Map<string, PlayerArchetype | null>>(() => new Map())
  const [dedupeOpen, setDedupeOpen] = useState(false)
  const [dedupePreview, setDedupePreview] = useState<PlayerDuplicatePreview | null>(null)
  const [dedupeBusy, setDedupeBusy] = useState(false)
  const [dedupeProgress, setDedupeProgress] = useState<{ done: number; total: number } | null>(null)
  const [dedupePreviewProgress, setDedupePreviewProgress] = useState<{
    percent: number
    label: string
  } | null>(null)
  const [enrichBeforeDedupe, setEnrichBeforeDedupe] = useState(true)
  const [autoLinkBusy, setAutoLinkBusy] = useState(false)
  const [unlinkedGames, setUnlinkedGames] = useState(0)
  const [partialGames, setPartialGames] = useState(0)

  // Followed players remain the source for linked games, bulk FIDE/PGN sync and match prep.
  const [followedPlayers, setFollowedPlayers] = useState<FollowedPlayer[]>([])
  const [syncingPlayerId, setSyncingPlayerId] = useState<string | null>(null)
  const [bulkSyncProgress, setBulkSyncProgress] = useState<{
    index: number
    total: number
    playerName: string
    added: number
    phase: OnlineSyncProgress['phase']
  } | null>(null)
  const bulkAbortRef = useRef<AbortController | null>(null)
  const [fideSyncProgress, setFideSyncProgress] = useState<{
    index: number
    total: number
    playerName: string
    updated: number
    failed: number
  } | null>(null)
  const fideAbortRef = useRef<AbortController | null>(null)
  const [missingBirthYears, setMissingBirthYears] = useState(0)
  const [ageSyncProgress, setAgeSyncProgress] = useState<{
    done: number
    total: number
    updated: number
    found: number
  } | null>(null)
  const ageAbortRef = useRef<AbortController | null>(null)
  const [noFideLinked, setNoFideLinked] = useState(0)
  const [fideNameSearchProgress, setFideNameSearchProgress] = useState<{
    done: number
    total: number
    assigned: number
    ambiguous: number
    notFound: number
    failed: number
  } | null>(null)
  const fideNameSearchAbortRef = useRef<AbortController | null>(null)
  const autoFideRef = useRef<Set<string>>(new Set())
  const [linkedGamesCount, setLinkedGamesCount] = useState(0)
  const [linkedGames, setLinkedGames] = useState<LinkedGame[]>([])
  const [gamesLoadedKey, setGamesLoadedKey] = useState<string | null>(null)
  const [gamesLoading, setGamesLoading] = useState(false)
  const [favFilter, setFavFilter] = useState<FavoriteFilterValue>('all')
  const [gamesColorFilter, setGamesColorFilter] = useState<GameColorFilter>('all')
  const [gamesSortOrder, setGamesSortOrder] = useState<GameSortOrder>('recent')
  const [timeControlFilter, setTimeControlFilter] = useState<GameTimeControlFilter>('standard')
  const [activeTab, setActiveTab] = useState<'players' | 'games'>('players')
  const [analyses, setAnalyses] = useState<Map<string, GameAnalysisSummary>>(() => new Map())

  useEffect(() => {
    setFollowedPlayers(db.listFollowing())
    setLinkedGamesCount(db.countLinkedGames())
    setMissingBirthYears(db.countPlayersMissingBirthYear())
    setUnlinkedGames(db.countUnlinkedGames())
    setPartialGames(db.countPartiallyLinkedGames())
    setNoFideLinked(db.countPlayersWithoutFideWithGames())
  }, [db, revision])

  const federations = useMemo(() => db.listPlayerFederations(), [db, revision])

  const [result, setResult] = useState<{
    entries: PlayerDirectoryEntry[]
    total: number
  }>({ entries: [], total: 0 })
  const [directoryLoading, setDirectoryLoading] = useState(true)

  useEffect(() => {
    let active = true
    setDirectoryLoading(true)
    const timer = window.setTimeout(() => {
      if (!active) return
      const next = db.searchPlayersPage(deferredQuery, {
        limit: pageSize,
        offset: (page - 1) * pageSize,
        federation: federation === 'all' ? null : federation,
        followed: followFilter,
        info: infoFilter,
        ageGroup: ageFilter,
        sort: sortKey,
        direction: sortDir
      })
      setResult(next)
      setDirectoryLoading(false)
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [db, revision, deferredQuery, page, pageSize, federation, followFilter, infoFilter, ageFilter, sortKey, sortDir])

  const totalPlayers = useMemo(() => db.countPlayers(), [db, revision])

  const totalPages = Math.max(1, Math.ceil(result.total / pageSize))

  useEffect(() => {
    setPage(1)
  }, [deferredQuery, federation, followFilter, infoFilter, ageFilter, sortKey, sortDir, pageSize])

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  // FIDE breakdown (S/R/B) is only needed for the visible page.
  const fideMap = useMemo(
    () => db.getPlayerFideProfilesMap(result.entries.map((entry) => entry.id)),
    [db, revision, result.entries]
  )

  // Fill the three FIDE ratings for the visible page in one bulk request when a
  // player has a FIDE ID but no cached profile yet. This is what makes the
  // Standard/Rapid/Blitz breakdown appear without a manual sync.
  useEffect(() => {
    const missing = result.entries.filter(
      (entry) =>
        entry.fideId &&
        cleanFideId(entry.fideId) &&
        !fideMap.has(entry.id) &&
        !autoFideRef.current.has(entry.id)
    )
    if (!missing.length) return
    for (const entry of missing) autoFideRef.current.add(entry.id)
    let active = true
    db.syncFideProfilesForPlayers(missing.map((entry) => entry.id), { persist: false })
      .then((saved) => {
        if (active && saved > 0) refresh()
      })
      .catch(() => {
        for (const entry of missing) autoFideRef.current.delete(entry.id)
      })
    return () => {
      active = false
    }
  }, [db, result.entries, fideMap, refresh])

  // Archetype is derived from games, so compute it lazily for the current page only.
  useEffect(() => {
    let active = true
    const entries = result.entries
    setArchetypeMap(new Map())
    if (!entries.length) return

    const run = async () => {
      const next = new Map<string, PlayerArchetype | null>()
      const batchSize = 4
      for (let start = 0; start < entries.length; start += batchSize) {
        if (!active) return
        const end = Math.min(entries.length, start + batchSize)
        for (let index = start; index < end; index += 1) {
          const entry = entries[index]
          const games = db.gamesForPlayer(entry.id)
          if (games.length >= 2) {
            const gameAnalyses = db.getGameAnalysesMap(games.map((game) => game.id))
            next.set(entry.id, buildPlayerCoachingProfile(asFollowedRecord(entry), games, gameAnalyses).archetype)
          } else {
            next.set(entry.id, null)
          }
        }
        if (active) setArchetypeMap(new Map(next))
        if (end < entries.length) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
        }
      }
    }

    void run()
    return () => {
      active = false
    }
  }, [db, revision, result.entries])

  useEffect(() => {
    const revKey = `${revision}`
    if (activeTab !== 'games' || gamesLoadedKey === revKey) return
    let active = true
    setGamesLoading(true)
    const timer = window.setTimeout(() => {
      if (!active) return
      const linked = db.gamesForLinkedPlayers(5000)
      setLinkedGames(linked)
      setAnalyses(linked.length ? db.getGameAnalysisSummaries(linked.map((g) => g.id)) : new Map())
      setGamesLoadedKey(revKey)
      setGamesLoading(false)
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [db, revision, activeTab, gamesLoadedKey])

  const primaryId = db.getPrimaryFavoriteId()
  const fideSyncTargets = useMemo(
    () => followedPlayers.filter((player) => Boolean(player.fideId && cleanFideId(player.fideId))),
    [followedPlayers]
  )

  const changeSort = (next: FollowSortKey) => {
    setSortKey(next)
    setSortDir(next === 'name' ? 'asc' : 'desc')
  }

  const openDedupe = async () => {
    setDedupeOpen(true)
    setDedupePreview(null)
    setDedupePreviewProgress({ percent: 0, label: isEs ? 'Preparando…' : 'Preparing…' })
    try {
      const preview = await db.previewPlayerDuplicates((progress) =>
        setDedupePreviewProgress(progress)
      )
      setDedupePreview(preview)
    } catch (error) {
      console.error(error)
      showToast(
        isEs ? 'No se pudieron buscar los duplicados.' : 'Could not find duplicates.',
        'error'
      )
      setDedupeOpen(false)
    } finally {
      setDedupePreviewProgress(null)
    }
  }

  const searchFideByName = async () => {
    if (fideNameSearchProgress) return
    const controller = new AbortController()
    fideNameSearchAbortRef.current = controller
    const actId = 'players-find-fide-ids'
    beginActivity(actId, {
      label: isEs ? 'Buscando FIDE IDs por nombre' : 'Finding FIDE IDs by name',
      percent: 0,
      onCancel: () => controller.abort()
    })
    try {
      const result = await db.findFideIdsByName({
        signal: controller.signal,
        onProgress: (progress) => {
          setFideNameSearchProgress(progress)
          updateActivity(actId, {
            detail: `${progress.done}/${progress.total} · ${progress.assigned} ${isEs ? 'encontrados' : 'found'}`,
            percent: Math.round((progress.done / Math.max(1, progress.total)) * 100)
          })
        }
      })
      refresh()
      setNoFideLinked(result.remaining)
      const cancelled = controller.signal.aborted
      showToast(
        cancelled
          ? isEs
            ? `Búsqueda cancelada: ${result.assigned} FIDE IDs asignados.`
            : `Search cancelled: ${result.assigned} FIDE IDs assigned.`
          : isEs
            ? `${result.assigned} FIDE IDs encontrados · ${result.ambiguous} ambiguos · ${result.notFound} sin coincidencia.`
            : `${result.assigned} FIDE IDs found · ${result.ambiguous} ambiguous · ${result.notFound} unmatched.`,
        result.assigned > 0 ? 'success' : 'info'
      )
      if (result.assigned > 0) {
        setDedupePreview(null)
        setDedupeOpen(true)
        setDedupePreviewProgress({ percent: 0, label: isEs ? 'Preparando…' : 'Preparing…' })
        try {
          const preview = await db.previewPlayerDuplicates((progress) =>
            setDedupePreviewProgress(progress)
          )
          setDedupePreview(preview)
        } finally {
          setDedupePreviewProgress(null)
        }
      }
    } catch (error) {
      console.error(error)
      showToast(
        isEs ? 'No se pudo buscar los FIDE IDs por nombre.' : 'Could not search FIDE IDs by name.',
        'error'
      )
    } finally {
      endActivity(actId)
      fideNameSearchAbortRef.current = null
      setFideNameSearchProgress(null)
    }
  }

  const runDedupe = async () => {
    if (dedupeBusy) return
    setDedupeBusy(true)
    setDedupeProgress(null)
    try {
      let assigned = 0
      if (enrichBeforeDedupe) {
        const linked = await db.autoLinkGames()
        assigned = linked.fideIdsAssigned
      }
      const result = await db.dedupePlayers({
        onProgress: (done, total) => setDedupeProgress({ done, total }),
        onPreviewProgress: (progress) => setDedupePreviewProgress(progress)
      })
      refresh()
      const assignedText = assigned > 0 ? (isEs ? ` · ${assigned} FIDE IDs asignados` : ` · ${assigned} FIDE IDs assigned`) : ''
      showToast(
        result.playersRemoved > 0
          ? isEs
            ? `${result.playersRemoved} duplicados eliminados${assignedText} · ${result.playersAfter} jugadores quedan en la base.`
            : `${result.playersRemoved} duplicates removed${assignedText} · ${result.playersAfter} players remain.`
          : isEs
            ? `No se encontraron duplicados seguros.${assignedText}`
            : `No safe duplicates were found.${assignedText}`,
        result.playersRemoved > 0 ? 'success' : 'info'
      )
      setDedupeOpen(false)
      setDedupePreview(null)
    } catch (error) {
      console.error(error)
      showToast(
        isEs ? 'No se pudo completar la deduplicación.' : 'Could not complete player deduplication.',
        'error'
      )
    } finally {
      setDedupeBusy(false)
      setDedupeProgress(null)
      setDedupePreviewProgress(null)
    }
  }

  const runAutoLink = async () => {
    if (autoLinkBusy) return
    setAutoLinkBusy(true)
    const actId = 'players-auto-link'
    beginActivity(actId, {
      label: isEs ? 'Vinculando partidas' : 'Linking games',
      percent: 0
    })
    try {
      const result = await db.autoLinkGames({
        onProgress: (done, total) =>
          updateActivity(actId, {
            detail: `${done}/${total}`,
            percent: Math.round((done / Math.max(1, total)) * 100)
          })
      })
      refresh()
      setUnlinkedGames(result.unlinkedAfter)
      setPartialGames(db.countPartiallyLinkedGames())
      showToast(
        result.linksAdded > 0
          ? isEs
            ? `${result.linksAdded} vínculos añadidos en ${result.gamesLinked} partidas${result.fideIdsAssigned ? ` · ${result.fideIdsAssigned} FIDE IDs asignados` : ''} · ${result.unlinkedAfter} siguen sin vínculos.`
            : `${result.linksAdded} links added across ${result.gamesLinked} games${result.fideIdsAssigned ? ` · ${result.fideIdsAssigned} FIDE IDs assigned` : ''} · ${result.unlinkedAfter} still unlinked.`
          : isEs
            ? `No se encontraron vínculos nuevos. ${result.unlinkedAfter} partidas siguen sin vínculos${result.ambiguousSides ? ` · ${result.ambiguousSides} nombres ambiguos` : ''}${result.fideIdsAssigned ? ` · ${result.fideIdsAssigned} FIDE IDs asignados` : ''}.`
            : `No new links found. ${result.unlinkedAfter} games are still unlinked${result.ambiguousSides ? ` · ${result.ambiguousSides} ambiguous names` : ''}${result.fideIdsAssigned ? ` · ${result.fideIdsAssigned} FIDE IDs assigned` : ''}.`,
        result.linksAdded > 0 ? 'success' : 'info'
      )
    } catch (error) {
      console.error(error)
      showToast(
        isEs ? 'No se pudieron vincular las partidas.' : 'Could not link the games.',
        'error'
      )
    } finally {
      endActivity(actId)
      setAutoLinkBusy(false)
    }
  }

  const togglePrimary = async (id: string) => {
    await db.setPrimaryFavoriteId(primaryId === id ? null : id)
    refresh()
  }

  const toggleFollow = async (player: PlayerDirectoryEntry) => {
    setTogglingId(player.id)
    try {
      await db.toggleFollow(player.id)
      refresh()
      showToast(
        player.isFollowed
          ? isEs
            ? `${player.name} ya no está en Siguiendo.`
            : `${player.name} removed from Following.`
          : isEs
            ? `${player.name} añadido a Siguiendo.`
            : `${player.name} added to Following.`,
        'success'
      )
    } finally {
      setTogglingId(null)
    }
  }

  const syncOnePlayerPgns = async (target: Pick<FollowedPlayer, 'id' | 'name' | 'fideId'>) => {
    if (syncingPlayerId || bulkSyncProgress || fideSyncProgress) return
    setSyncingPlayerId(target.id)
    setBulkSyncProgress({
      index: 1,
      total: 1,
      playerName: target.name,
      added: 0,
      phase: 'broadcasts'
    })
    try {
      const summary = await syncPlayerOnlineGames(db, target, {
        onProgress: (progress) =>
          setBulkSyncProgress({
            index: 1,
            total: 1,
            playerName: target.name,
            added: progress.added,
            phase: progress.phase
          })
      })
      refresh()
      if (summary.added > 0) {
        showToast(
          isEs
            ? `${target.name}: +${summary.added} ${summary.added === 1 ? 'nueva partida' : 'nuevas partidas'} (${summary.duplicates} ya existían).`
            : `${target.name}: +${summary.added} new ${summary.added === 1 ? 'game' : 'games'} (${summary.duplicates} already saved).`,
          'success'
        )
      } else {
        showToast(
          isEs
            ? `${target.name}: sin partidas nuevas (${summary.duplicates} ya guardadas).`
            : `${target.name}: no new games (${summary.duplicates} already saved).`,
          'info'
        )
      }
    } catch (err) {
      console.error(err)
      showToast(isEs ? 'Error al buscar PGNs en Lichess/Chess.com.' : 'Failed to fetch PGNs.', 'error')
    } finally {
      setSyncingPlayerId(null)
      setBulkSyncProgress(null)
    }
  }

  const syncAllPlayersPgns = async () => {
    if (!followedPlayers.length || bulkSyncProgress || syncingPlayerId || fideSyncProgress) return
    const controller = new AbortController()
    bulkAbortRef.current = controller
    const queue = [...followedPlayers]
    let totalAdded = 0
    const actId = 'players-bulk-pgns'
    beginActivity(actId, {
      label: isEs ? 'Buscando PGNs de seguidos' : 'Finding followed players PGNs',
      detail: `0/${queue.length}`,
      percent: 0,
      onCancel: () => controller.abort()
    })

    try {
      for (let i = 0; i < queue.length; i += 1) {
        if (controller.signal.aborted) break
        const target = queue[i]
        setBulkSyncProgress({
          index: i + 1,
          total: queue.length,
          playerName: target.name,
          added: totalAdded,
          phase: 'broadcasts'
        })
        updateActivity(actId, {
          detail: `${i + 1}/${queue.length} · ${target.name}`,
          percent: Math.round(((i + 1) / Math.max(1, queue.length)) * 100)
        })
        try {
          const summary = await syncPlayerOnlineGames(db, target, {
            signal: controller.signal,
            onProgress: (progress) =>
              setBulkSyncProgress({
                index: i + 1,
                total: queue.length,
                playerName: target.name,
                added: totalAdded + progress.added,
                phase: progress.phase
              })
          })
          totalAdded += summary.added
        } catch {
          // Continue with next player
        }
        if (controller.signal.aborted) break
        if (i < queue.length - 1) {
          await new Promise((r) => window.setTimeout(r, 250))
        }
      }
      refresh()
      showToast(
        isEs
          ? `Búsqueda completada: +${totalAdded} ${totalAdded === 1 ? 'nueva partida agregada' : 'nuevas partidas agregadas'}.`
          : `Sync finished: +${totalAdded} new ${totalAdded === 1 ? 'game added' : 'games added'}.`,
        totalAdded > 0 ? 'success' : 'info'
      )
    } finally {
      endActivity(actId)
      bulkAbortRef.current = null
      setBulkSyncProgress(null)
    }
  }

  const syncAllFideRatings = async () => {
    if (!fideSyncTargets.length || fideSyncProgress || bulkSyncProgress || syncingPlayerId) return
    const controller = new AbortController()
    fideAbortRef.current = controller
    let updated = 0
    let failed = 0
    const total = fideSyncTargets.length
    const actId = 'players-bulk-fide'
    beginActivity(actId, {
      label: isEs ? 'Actualizando FIDE' : 'Updating FIDE ratings',
      detail: `0/${total}`,
      percent: 0,
      onCancel: () => controller.abort()
    })

    try {
      for (let i = 0; i < total; i += 1) {
        if (controller.signal.aborted) break
        const target = fideSyncTargets[i]
        setFideSyncProgress({
          index: i + 1,
          total,
          playerName: target.name,
          updated,
          failed
        })
        updateActivity(actId, {
          detail: `${i + 1}/${total} · ${target.name}`,
          percent: Math.round(((i + 1) / Math.max(1, total)) * 100)
        })
        try {
          const result = await refreshPlayerFideProfile(db, target.id, target.fideId, controller.signal)
          if (result.updated && result.profile) {
            updated += 1
          } else {
            failed += 1
          }
        } catch {
          if (!controller.signal.aborted) failed += 1
        }
        if (controller.signal.aborted) break
        if (i < total - 1) {
          // FIDE throttles bursty requests; space the queue out a little.
          await new Promise((resolve) => window.setTimeout(resolve, 300))
        }
      }
      refresh()
      const cancelled = controller.signal.aborted
      const summaryEs = cancelled
        ? `Actualización FIDE cancelada: ${updated} actualizados, ${failed} fallos.`
        : `FIDE actualizado: ${updated} ${updated === 1 ? 'jugador' : 'jugadores'}${failed ? `, ${failed} con error` : ''}.`
      const summaryEn = cancelled
        ? `FIDE update cancelled: ${updated} updated, ${failed} failed.`
        : `FIDE updated: ${updated} ${updated === 1 ? 'player' : 'players'}${failed ? `, ${failed} failed` : ''}.`
      showToast(isEs ? summaryEs : summaryEn, failed === 0 && updated > 0 ? 'success' : 'info')
    } finally {
      endActivity(actId)
      fideAbortRef.current = null
      setFideSyncProgress(null)
    }
  }

  const syncFideBirthYears = async () => {
    if (ageSyncProgress || fideSyncProgress || bulkSyncProgress || syncingPlayerId) return
    const controller = new AbortController()
    ageAbortRef.current = controller
    const actId = 'players-bulk-ages'
    beginActivity(actId, {
      label: isEs ? 'Completando edades FIDE' : 'Completing FIDE birth years',
      percent: 0,
      onCancel: () => controller.abort()
    })
    try {
      const result = await db.syncFideBirthYears({
        signal: controller.signal,
        onProgress: (progress) => {
          setAgeSyncProgress(progress)
          updateActivity(actId, {
            detail: `${progress.done}/${progress.total} · ${progress.updated} ok`,
            percent: Math.round((progress.done / Math.max(1, progress.total)) * 100)
          })
        }
      })
      refresh()
      setMissingBirthYears(db.countPlayersMissingBirthYear())
      const cancelled = controller.signal.aborted
      showToast(
        cancelled
          ? isEs
            ? `Sincronización cancelada: ${result.updated} edades actualizadas.`
            : `Sync cancelled: ${result.updated} ages updated.`
          : isEs
            ? `${result.updated} edades actualizadas desde FIDE · ${result.remaining} jugadores siguen sin año.`
            : `${result.updated} ages updated from FIDE · ${result.remaining} players still have no year.`,
        result.updated > 0 ? 'success' : 'info'
      )
    } catch (error) {
      console.error(error)
      showToast(
        isEs ? 'No se pudieron completar las edades desde FIDE.' : 'Could not complete ages from FIDE.',
        'error'
      )
    } finally {
      endActivity(actId)
      ageAbortRef.current = null
      setAgeSyncProgress(null)
    }
  }

  useEffect(() => {
    return () => {
      bulkAbortRef.current?.abort()
      fideAbortRef.current?.abort()
      ageAbortRef.current?.abort()
      fideNameSearchAbortRef.current?.abort()
    }
  }, [])

  const linkedGamesByPlayer = useMemo(() => {
    if (favFilter === 'all') return linkedGames
    if (favFilter === 'followed') {
      const followedIds = new Set(followedPlayers.map((player) => player.id))
      return linkedGames.filter((game) => followedIds.has(game.linkedPlayerId))
    }
    return linkedGames.filter((g) => g.linkedPlayerId === favFilter)
  }, [linkedGames, favFilter, followedPlayers])

  const linkedGamesByTime = useMemo(
    () => filterGamesByTimeControl(linkedGamesByPlayer, timeControlFilter),
    [linkedGamesByPlayer, timeControlFilter]
  )

  const timeControlCounts = useMemo(
    () => ({
      standard: linkedGamesByPlayer.filter((game) => game.timeControl === 'standard').length,
      rapid: linkedGamesByPlayer.filter((game) => game.timeControl === 'rapid').length,
      blitz: linkedGamesByPlayer.filter((game) => game.timeControl === 'blitz').length,
      all: linkedGamesByPlayer.length
    }),
    [linkedGamesByPlayer]
  )

  const linkedGamesWithSide = useMemo(() => {
    return linkedGamesByTime.map((g) => {
      const side = detectPlayerSide(
        { name: g.linkedPlayerName, normalizedName: g.linkedPlayerName.toLowerCase() },
        g
      )
      return { game: g, side }
    })
  }, [linkedGamesByTime])

  const linkedColorCounts = useMemo(
    () => ({
      all: linkedGamesWithSide.length,
      white: linkedGamesWithSide.filter((item) => item.side === 'w').length,
      black: linkedGamesWithSide.filter((item) => item.side === 'b').length
    }),
    [linkedGamesWithSide]
  )

  const filteredLinkedGames = useMemo(() => {
    const byColor =
      gamesColorFilter === 'all'
        ? linkedGamesWithSide
        : linkedGamesWithSide.filter((item) => item.side === gamesColorFilter)

    if (gamesSortOrder === 'recent') return byColor.map((item) => item.game)

    const metricsOf = (item: (typeof byColor)[number]) => {
      const cached = analyses.get(item.game.id)
      if (!cached || !item.side) {
        return { analyzed: false, acc: null, acpl: null, blunders: 0, mistakes: 0, brilliant: 0, plies: null, anomaly: null, outcome: 'unknown' as const }
      }
      const isWhite = item.side === 'w'
      const acc = isWhite ? cached.whiteAccuracy : cached.blackAccuracy
      const acpl = isWhite ? cached.whiteAcpl : cached.blackAcpl
      const blunders = isWhite ? cached.whiteBlunders : cached.blackBlunders
      const mistakes = isWhite ? cached.whiteMistakes : cached.blackMistakes
      const brilliant = isWhite ? cached.whiteBrilliant : cached.blackBrilliant
      const plies = cached.plies
      const anomaly = detectGameAnomaly(plies)
      const cleanRes = item.game.result.trim()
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
      return { analyzed: true, acc, acpl, blunders, mistakes, brilliant, plies, anomaly, outcome }
    }

    const scoreOf = (item: (typeof byColor)[number]) => {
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

    return [...byColor]
      .sort((a, b) => {
        if (gamesSortOrder === 'best') return scoreOf(b) - scoreOf(a)
        const ma = metricsOf(a)
        const mb = metricsOf(b)
        if (gamesSortOrder === 'accuracy') {
          const aa = ma.analyzed && !ma.anomaly ? ma.acc ?? -1 : -1
          const bb = mb.analyzed && !mb.anomaly ? mb.acc ?? -1 : -1
          return bb - aa
        }
        const diff = mb.brilliant - ma.brilliant
        if (diff !== 0) return diff
        return (mb.acc ?? -1) - (ma.acc ?? -1)
      })
      .map((item) => item.game)
  }, [linkedGamesWithSide, gamesColorFilter, gamesSortOrder, analyses])

  const gamesPager = usePagination(
    filteredLinkedGames,
    12,
    `${favFilter}:${gamesColorFilter}:${gamesSortOrder}:${filteredLinkedGames.length}`
  )

  const extraFilterCount =
    (federation !== 'all' ? 1 : 0) +
    (ageFilter !== 'all' ? 1 : 0) +
    (infoFilter !== 'all' ? 1 : 0) +
    (followFilter === 'unfollowed' ? 1 : 0)
  const maintenanceCount = missingBirthYears + noFideLinked
  const hasFilters =
    Boolean(deferredQuery.trim()) ||
    federation !== 'all' ||
    followFilter !== 'all' ||
    infoFilter !== 'all' ||
    ageFilter !== 'all'

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <span className="kicker">
            <Users size={13} /> Rookmark
          </span>
          <h1>{intl.formatMessage({ id: 'following.title' })}</h1>
          <p>{intl.formatMessage({ id: 'following.subtitle' })}</p>
        </div>
        <div className="row-actions">
          {fideSyncProgress ? (
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={() => fideAbortRef.current?.abort()}
            >
              <Square size={14} />
              {isEs ? 'Detener FIDE' : 'Stop FIDE'}
            </button>
          ) : null}
          {bulkSyncProgress ? (
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={() => bulkAbortRef.current?.abort()}
            >
              <Square size={14} />
              {isEs ? 'Detener PGNs' : 'Stop PGN sync'}
            </button>
          ) : followedPlayers.length > 0 ? (
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={syncAllPlayersPgns}
              disabled={Boolean(syncingPlayerId) || Boolean(fideSyncProgress)}
              title={
                isEs
                  ? 'Buscar automáticamente partidas PGN en Chess-Results, Lichess y Chess.com para todos los jugadores seguidos'
                  : 'Automatically search Chess-Results, Lichess, and Chess.com PGNs for every followed player'
              }
            >
              <Globe size={15} />
              {isEs
                ? `Buscar PGNs (${followedPlayers.length})`
                : `Find PGNs (${followedPlayers.length})`}
            </button>
          ) : null}
          {ageSyncProgress ? (
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={() => ageAbortRef.current?.abort()}
            >
              <Square size={14} />
              {isEs ? 'Detener edades' : 'Stop ages'}
            </button>
          ) : null}
          {fideNameSearchProgress ? (
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={() => fideNameSearchAbortRef.current?.abort()}
            >
              <Square size={14} />
              {isEs ? 'Detener búsqueda FIDE' : 'Stop FIDE search'}
            </button>
          ) : null}
          {totalPlayers >= 2 ? (
            <Link to="/following/compare?mode=sim" className="button button--outline button--sm">
              <Play size={15} />
              {isEs ? 'Simular' : 'Simulate'}
            </Link>
          ) : null}
          <details className="action-menu">
            <summary className="button button--outline button--sm">
              {isEs ? 'Herramientas FIDE' : 'FIDE & data'}
              {maintenanceCount > 0 ? <span className="soft-badge">{formatNumber(maintenanceCount, locale)}</span> : null}
              <ChevronDown size={14} />
            </summary>
            <div className="action-menu__list">
              {followedPlayers.length > 0 ? (
                <button
                  type="button"
                  className="action-menu__item"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open')
                    void syncAllFideRatings()
                  }}
                  disabled={
                    Boolean(syncingPlayerId) ||
                    Boolean(bulkSyncProgress) ||
                    Boolean(fideSyncProgress) ||
                    fideSyncTargets.length === 0
                  }
                >
                  <RefreshCw size={14} />
                  {isEs
                    ? `Actualizar Elo FIDE (${fideSyncTargets.length})`
                    : `Update FIDE Elo (${fideSyncTargets.length})`}
                </button>
              ) : null}
              {missingBirthYears > 0 ? (
                <button
                  type="button"
                  className="action-menu__item"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open')
                    void syncFideBirthYears()
                  }}
                  disabled={
                    Boolean(syncingPlayerId) ||
                    Boolean(bulkSyncProgress) ||
                    Boolean(fideSyncProgress) ||
                    Boolean(ageSyncProgress)
                  }
                >
                  <CalendarDays size={14} />
                  {isEs
                    ? `Completar edades FIDE (${missingBirthYears})`
                    : `Complete FIDE ages (${missingBirthYears})`}
                </button>
              ) : null}
              {noFideLinked > 0 ? (
                <button
                  type="button"
                  className="action-menu__item"
                  onClick={(e) => {
                    e.currentTarget.closest('details')?.removeAttribute('open')
                    void searchFideByName()
                  }}
                  disabled={Boolean(fideNameSearchProgress)}
                >
                  <Search size={14} />
                  {isEs
                    ? `Buscar FIDE IDs (${noFideLinked})`
                    : `Find FIDE IDs (${noFideLinked})`}
                </button>
              ) : null}
              <button
                type="button"
                className="action-menu__item"
                onClick={(e) => {
                  e.currentTarget.closest('details')?.removeAttribute('open')
                  openDedupe()
                }}
                disabled={dedupeBusy}
              >
                <GitMerge size={14} />
                {isEs ? 'Deduplicar jugadores' : 'Merge duplicates'}
              </button>
            </div>
          </details>
        </div>
      </header>

      <PlayersHubNav />

      {bulkSyncProgress ? (
        <section className="batch-bar">
          <div className="batch-bar__info">
            <span className="kicker">
              <Globe size={13} /> Lichess + Chess.com
            </span>
            <strong>
              {isEs
                ? `Buscando ${bulkSyncProgress.index} de ${bulkSyncProgress.total}: ${bulkSyncProgress.playerName} · ${pgnPhaseLabel(bulkSyncProgress.phase, isEs)} · +${bulkSyncProgress.added} nuevas`
                : `Searching ${bulkSyncProgress.index} of ${bulkSyncProgress.total}: ${bulkSyncProgress.playerName} · ${pgnPhaseLabel(bulkSyncProgress.phase, isEs)} · +${bulkSyncProgress.added} new`}
            </strong>
            <div className="progress-track">
              <span
                style={{
                  width: `${Math.max(3, (bulkSyncProgress.index / Math.max(1, bulkSyncProgress.total)) * 100)}%`
                }}
              />
            </div>
          </div>
          <div className="batch-bar__controls">
            <button type="button" className="button button--outline" onClick={() => bulkAbortRef.current?.abort()}>
              <Square size={15} /> {isEs ? 'Detener' : 'Stop'}
            </button>
          </div>
        </section>
      ) : null}

      {fideSyncProgress ? (
        <section className="batch-bar">
          <div className="batch-bar__info">
            <span className="kicker">
              <RefreshCw size={13} /> FIDE
            </span>
            <strong>
              {isEs
                ? `Actualizando ${fideSyncProgress.index} de ${fideSyncProgress.total}: ${fideSyncProgress.playerName} · ${fideSyncProgress.updated} ok · ${fideSyncProgress.failed} fallos`
                : `Updating ${fideSyncProgress.index} of ${fideSyncProgress.total}: ${fideSyncProgress.playerName} · ${fideSyncProgress.updated} ok · ${fideSyncProgress.failed} failed`}
            </strong>
            <div className="progress-track">
              <span
                style={{
                  width: `${Math.max(
                    3,
                    (fideSyncProgress.index / Math.max(1, fideSyncProgress.total)) * 100
                  )}%`
                }}
              />
            </div>
          </div>
          <div className="batch-bar__controls">
            <button type="button" className="button button--outline" onClick={() => fideAbortRef.current?.abort()}>
              <Square size={15} /> {isEs ? 'Detener' : 'Stop'}
            </button>
          </div>
        </section>
      ) : null}

      {ageSyncProgress ? (
        <section className="batch-bar">
          <div className="batch-bar__info">
            <span className="kicker">
              <CalendarDays size={13} /> FIDE
            </span>
            <strong>
              {isEs
                ? `Completando edades ${ageSyncProgress.done} de ${ageSyncProgress.total} · ${ageSyncProgress.updated} actualizados · ${ageSyncProgress.found} con año`
                : `Completing ages ${ageSyncProgress.done} of ${ageSyncProgress.total} · ${ageSyncProgress.updated} updated · ${ageSyncProgress.found} with a year`}
            </strong>
            <div className="progress-track">
              <span
                style={{
                  width: `${Math.max(
                    3,
                    (ageSyncProgress.done / Math.max(1, ageSyncProgress.total)) * 100
                  )}%`
                }}
              />
            </div>
          </div>
          <div className="batch-bar__controls">
            <button
              type="button"
              className="button button--outline"
              onClick={() => ageAbortRef.current?.abort()}
            >
              <Square size={15} /> {isEs ? 'Detener' : 'Stop'}
            </button>
          </div>
        </section>
      ) : null}

      {fideNameSearchProgress ? (
        <section className="batch-bar">
          <div className="batch-bar__info">
            <span className="kicker">
              <Search size={13} /> FIDE
            </span>
            <strong>
              {isEs
                ? `Buscando FIDE IDs ${fideNameSearchProgress.done} de ${fideNameSearchProgress.total} · ${fideNameSearchProgress.assigned} encontrados · ${fideNameSearchProgress.ambiguous} ambiguos · ${fideNameSearchProgress.notFound} sin coincidencia`
                : `Finding FIDE IDs ${fideNameSearchProgress.done} of ${fideNameSearchProgress.total} · ${fideNameSearchProgress.assigned} found · ${fideNameSearchProgress.ambiguous} ambiguous · ${fideNameSearchProgress.notFound} unmatched`}
            </strong>
            <div className="progress-track">
              <span
                style={{
                  width: `${Math.max(
                    3,
                    (fideNameSearchProgress.done / Math.max(1, fideNameSearchProgress.total)) * 100
                  )}%`
                }}
              />
            </div>
          </div>
          <div className="batch-bar__controls">
            <button
              type="button"
              className="button button--outline"
              onClick={() => fideNameSearchAbortRef.current?.abort()}
            >
              <Square size={15} /> {isEs ? 'Detener' : 'Stop'}
            </button>
          </div>
        </section>
      ) : null}

      {totalPlayers > 0 ? (
        <nav className="dash-tabs" role="tablist" aria-label={intl.formatMessage({ id: 'following.title' })}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'players'}
            className={cx('dash-tab', activeTab === 'players' && 'is-active')}
            onClick={() => setActiveTab('players')}
          >
            <Users size={15} /> {isEs ? 'Jugadores' : 'Players'} ({formatNumber(totalPlayers, locale)})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'games'}
            className={cx('dash-tab', activeTab === 'games' && 'is-active')}
            onClick={() => setActiveTab('games')}
          >
            <Link2 size={15} /> {intl.formatMessage({ id: 'following.linkedGames' })} ({linkedGamesCount})
          </button>
        </nav>
      ) : null}

      {totalPlayers === 0 ? (
        <div className="empty-state">
          <div className="empty-state__icon">
            <Search size={27} />
          </div>
          <h2>{isEs ? 'El directorio está vacío' : 'The directory is empty'}</h2>
          <p>
            {isEs
              ? 'Importa torneos o PGNs para poblar la base de jugadores.'
              : 'Import tournaments or PGNs to populate the player database.'}
          </p>
          <Link to="/tournaments" className="button button--primary">
            {intl.formatMessage({ id: 'following.emptyCta' })} <ArrowRight size={16} />
          </Link>
        </div>
      ) : activeTab === 'players' ? (
        <section className="follow-table-card">
          <div className="follow-filter-toolbar">
            <div className="follow-filter-row">
              <label className="follow-search-input">
                <Search size={14} />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={
                    isEs
                      ? 'Nombre, FIDE ID, país o club…'
                      : 'Name, FIDE ID, country or club…'
                  }
                />
              </label>

              <div className="follow-sort-controls">
                <div className="mode-switch" role="group" aria-label={isEs ? 'Seguimiento' : 'Follow filter'}>
                  <button
                    type="button"
                    className={cx('mode-switch__btn', followFilter === 'all' && 'is-active')}
                    onClick={() => setFollowFilter('all')}
                  >
                    {isEs ? 'Todos' : 'All'}
                  </button>
                  <button
                    type="button"
                    className={cx('mode-switch__btn', followFilter === 'followed' && 'is-active')}
                    onClick={() => setFollowFilter('followed')}
                  >
                    <Heart size={13} />
                    {isEs ? 'Seguidos' : 'Followed'} ({followedPlayers.length})
                  </button>
                </div>

                <label className="follow-select-field">
                  <ArrowUpDown size={13} />
                  <span>{isEs ? 'Ordenar' : 'Sort'}</span>
                  <select
                    value={sortKey}
                    onChange={(event) => changeSort(event.target.value as FollowSortKey)}
                  >
                    <option value="rating">{isEs ? 'Elo FIDE / real' : 'FIDE / real Elo'}</option>
                    <option value="name">{isEs ? 'Nombre (A–Z)' : 'Name (A–Z)'}</option>
                    <option value="tournaments">{isEs ? 'Torneos' : 'Tournaments'}</option>
                    <option value="games">{isEs ? 'Partidas PGN' : 'PGN games'}</option>
                    <option value="score">{isEs ? 'Puntaje %' : 'Score %'}</option>
                    <option value="recent">{isEs ? 'Recién seguidos' : 'Recently followed'}</option>
                  </select>
                </label>

                <button
                  type="button"
                  className="follow-dir-btn"
                  onClick={() => setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'))}
                  title={
                    sortDir === 'desc'
                      ? isEs
                        ? 'Orden descendente (clic para invertir)'
                        : 'Descending order (click to flip)'
                      : isEs
                        ? 'Orden ascendente (clic para invertir)'
                        : 'Ascending order (click to flip)'
                  }
                  aria-label={sortDir === 'desc' ? 'Descending' : 'Ascending'}
                >
                  {sortDir === 'desc' ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
                </button>

                <button
                  type="button"
                  className={cx('button button--outline button--sm', (showMoreFilters || extraFilterCount > 0) && 'is-arrow-active')}
                  onClick={() => setShowMoreFilters((v) => !v)}
                  aria-expanded={showMoreFilters || extraFilterCount > 0}
                >
                  <SlidersHorizontal size={14} />
                  <span>{isEs ? 'Filtros' : 'Filters'}</span>
                  {extraFilterCount > 0 ? <span className="soft-badge">{extraFilterCount}</span> : null}
                </button>

                <span className="result-count">
                  {directoryLoading || query !== deferredQuery ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : null}
                  {isEs
                    ? `${formatNumber(result.total, locale)} ${result.total === 1 ? 'jugador' : 'jugadores'}`
                    : `${formatNumber(result.total, locale)} ${result.total === 1 ? 'player' : 'players'}`}
                </span>
                {hasFilters ? (
                  <button
                    type="button"
                    className="button button--ghost button--sm"
                    onClick={() => {
                      setQuery('')
                      setFederation('all')
                      setFollowFilter('all')
                      setInfoFilter('all')
                      setAgeFilter('all')
                    }}
                  >
                    {isEs ? 'Limpiar' : 'Clear'}
                  </button>
                ) : null}
              </div>
            </div>

            {showMoreFilters || extraFilterCount > 0 ? (
              <div className="follow-extra-filters">
                {federations.length > 1 ? (
                  <label className="follow-select-field">
                    <span>{isEs ? 'País' : 'Fed'}</span>
                    <select value={federation} onChange={(event) => setFederation(event.target.value)}>
                      <option value="all">{isEs ? 'Todos' : 'All'}</option>
                      {federations.map((row) => (
                        <option key={row.federation} value={row.federation}>
                          {row.federation} ({formatNumber(row.count, locale)})
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="follow-select-field">
                  <Users size={13} />
                  <span>{isEs ? 'Edad' : 'Age'}</span>
                  <select
                    value={ageFilter}
                    onChange={(event) => setAgeFilter(event.target.value as PlayerAgeFilter)}
                  >
                    {ageGroupOptions(isEs).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="follow-select-field">
                  <Globe size={13} />
                  <span>{isEs ? 'Información' : 'Info'}</span>
                  <select
                    value={infoFilter}
                    onChange={(event) => setInfoFilter(event.target.value as PlayerInfoFilter)}
                  >
                    <option value="all">{isEs ? 'Todos' : 'All'}</option>
                    <option value="with">
                      {isEs ? 'Con información' : 'With info'}
                    </option>
                    <option value="tournaments">{isEs ? 'Solo torneos' : 'Tournaments only'}</option>
                    <option value="pgns">{isEs ? 'Solo PGNs' : 'PGNs only'}</option>
                    <option value="both">{isEs ? 'Torneos y PGNs' : 'Tournaments & PGNs'}</option>
                    <option value="without">{isEs ? 'Sin información' : 'Without info'}</option>
                  </select>
                </label>

                <label className="follow-select-field">
                  <Heart size={13} />
                  <span>{isEs ? 'Seguimiento' : 'Follow'}</span>
                  <select
                    value={followFilter}
                    onChange={(event) => setFollowFilter(event.target.value as FollowFilter)}
                  >
                    <option value="all">{isEs ? 'Todos' : 'All'}</option>
                    <option value="followed">
                      {isEs ? 'Seguidos' : 'Followed'} ({followedPlayers.length})
                    </option>
                    <option value="unfollowed">{isEs ? 'No seguidos' : 'Not followed'}</option>
                  </select>
                </label>
              </div>
            ) : null}
          </div>

          {directoryLoading && !result.total ? (
            <LoadingState
              compact
              title={isEs ? 'Cargando jugadores…' : 'Loading players…'}
              subtitle={
                isEs
                  ? 'Consultando el directorio paginado en la base de datos.'
                  : 'Querying the paginated directory in the database.'
              }
            />
          ) : result.total ? (
            <>
              <div className="table-scroll">
                <table className="follow-table">
                  <thead>
                    <tr>
                      <th className="align-left">
                        <button
                          type="button"
                          className={cx('follow-th-sort', sortKey === 'name' && 'is-active')}
                          onClick={() => changeSort('name')}
                        >
                          {isEs ? 'Jugador' : 'Player'}
                          {sortKey === 'name' ? (
                            sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                          ) : null}
                        </button>
                      </th>
                      <th className="follow-table__hide-mobile follow-table__col-elo">
                        <button
                          type="button"
                          className={cx('follow-th-sort', sortKey === 'rating' && 'is-active')}
                          onClick={() => changeSort('rating')}
                          title={
                            isEs
                              ? 'Ordena por Elo FIDE. La columna muestra también el Elo real calculado con torneos y partidas.'
                              : 'Sorts by FIDE Elo. The column also shows the real Elo calculated from tournaments and games.'
                          }
                        >
                          {isEs ? 'Elo FIDE / real' : 'FIDE / real Elo'}
                          {sortKey === 'rating' ? (
                            sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                          ) : null}
                        </button>
                      </th>
                      <th
                        className="follow-table__col-info"
                        title={isEs ? 'Torneos y partidas PGN' : 'Tournaments and PGN games'}
                      >
                        {isEs ? 'Info' : 'Info'}
                      </th>
                      <th className="follow-table__hide-mobile follow-table__col-score">
                        <button
                          type="button"
                          className={cx('follow-th-sort', sortKey === 'score' && 'is-active')}
                          onClick={() => changeSort('score')}
                        >
                          {isEs ? 'Puntaje' : 'Score'}
                          {sortKey === 'score' ? (
                            sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                          ) : null}
                        </button>
                      </th>
                      <th
                        className="follow-table__col-actions"
                        aria-label={isEs ? 'Acciones' : 'Actions'}
                      />
                    </tr>
                  </thead>
                  <tbody>
                    {result.entries.map((player) => {
                      const isPrimary = player.isPrimary
                      const fide = fideMap.get(player.id) ?? null
                      const arch = archetypeMap.get(player.id) ?? null
                      const ageGroup = ageGroupFromBirthYear(player.birthYear ?? fide?.birthYear)
                      const age = ageFromBirthYear(player.birthYear ?? fide?.birthYear)
                      const primaryElo = fide?.standard
                        ? formatNumber(fide.standard, locale)
                        : fide?.rapid
                          ? `R ${formatNumber(fide.rapid, locale)}`
                          : fide?.blitz
                            ? `B ${formatNumber(fide.blitz, locale)}`
                            : player.fideRating
                              ? formatNumber(player.fideRating, locale)
                              : '—'
                      const secondaryEloParts = fide
                        ? [
                            fide.standard && fide.rapid ? `R ${formatNumber(fide.rapid, locale)}` : null,
                            (fide.standard || fide.rapid) && fide.blitz
                              ? `B ${formatNumber(fide.blitz, locale)}`
                              : null
                          ].filter(Boolean)
                        : []
                      const secondaryEloText = secondaryEloParts.length
                        ? secondaryEloParts.join(' · ')
                        : null
                      const realElo = player.rating
                        ? formatNumber(player.rating, locale)
                        : '—'
                      return (
                        <tr
                          key={player.id}
                          className={
                            isPrimary
                              ? 'is-primary-favorite-row'
                              : player.isFollowed
                                ? 'is-followed-row'
                                : undefined
                          }
                        >
                          <td className="align-left">
                            <Link to={`/following/${player.id}`} className="follow-table__player">
                              <span className="follow-table__avatar">{player.name.slice(0, 1)}</span>
                              <span className="follow-table__name">
                                <strong className="follow-table__title-line">
                                  {isPrimary ? (
                                    <span className="primary-fav-badge">
                                      ★ {isEs ? 'Principal' : 'Primary'}
                                    </span>
                                  ) : null}
                                  <span>{player.name}</span>
                                </strong>
                                <small className="follow-table__submeta">
                                  {player.title ? (
                                    <span className="title-badge">
                                      {player.title}
                                    </span>
                                  ) : null}
                                  <span className="follow-table__fed">
                                    <FederationFlag code={player.federation} />
                                  </span>
                                  {ageGroup ? (
                                    <span className="age-pill" title={isEs ? 'Categoría por edad' : 'Age category'}>
                                      {ageGroupLabel(ageGroup, isEs)}
                                      {age !== null ? ` · ${age}` : ''}
                                    </span>
                                  ) : null}
                                  {arch ? (
                                    <span className="archetype-pill archetype-pill--sm">
                                      <ArchetypeIcon id={arch.id} size={11} />
                                      {isEs ? arch.nameEs : arch.nameEn}
                                    </span>
                                  ) : null}
                                  <span className="follow-table__club">
                                    {player.club ?? player.latestTournament ?? (hasPlayerInfo(player) ? '—' : isEs ? 'Sin información' : 'No info')}
                                  </span>
                                </small>
                              </span>
                            </Link>
                          </td>
                          <td
                            className="follow-table__hide-mobile follow-table__col-elo"
                            title={
                              isEs
                                ? 'Elo FIDE oficial arriba; Elo real calculado abajo (torneos y partidas).'
                                : 'Official FIDE Elo on top; calculated real Elo below (tournaments and games).'
                            }
                          >
                            <div className="rating-stack rating-stack--pair">
                              <span className="rating-pair">
                                <small className="rating-pair__label">FIDE</small>
                                <strong>{primaryElo}</strong>
                              </span>
                              {secondaryEloText ? <small>{secondaryEloText}</small> : null}
                              <span className="rating-pair">
                                <small className="rating-pair__label">{isEs ? 'Real' : 'Real'}</small>
                                <strong>{realElo}</strong>
                              </span>
                            </div>
                          </td>
                          <td
                            className="follow-table__col-info"
                            title={
                              isEs
                                ? `${player.tournamentsCount} torneos · ${player.gamesCount} PGNs`
                                : `${player.tournamentsCount} tournaments · ${player.gamesCount} PGNs`
                            }
                          >
                            <div className="rating-stack follow-table__info-stack">
                              <strong>
                                {formatNumber(player.tournamentsCount, locale)} <small>T</small>
                              </strong>
                              <small>{formatNumber(player.gamesCount, locale)} PGN</small>
                            </div>
                          </td>
                          <td className="follow-table__hide-mobile follow-table__col-score">
                            <strong>
                              {player.averageScorePercent != null
                                ? `${formatNumber(player.averageScorePercent, locale)}%`
                                : '—'}
                            </strong>
                          </td>
                          <td className="follow-table__col-actions">
                            <div className="follow-table__actions">
                              <button
                                type="button"
                                className={`star-button ${isPrimary ? 'is-primary' : ''}`}
                                onClick={() => togglePrimary(player.id)}
                                title={
                                  isPrimary
                                    ? isEs
                                      ? 'Quitar como favorita principal'
                                      : 'Unset primary favorite'
                                    : isEs
                                      ? 'Marcar como favorita principal (aparecerá primera)'
                                      : 'Set as primary favorite (appears first)'
                                }
                                aria-label={isEs ? 'Favorita principal' : 'Primary favorite'}
                              >
                                <Star size={16} fill={isPrimary ? 'currentColor' : 'none'} />
                              </button>
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => syncOnePlayerPgns(player)}
                                disabled={
                                  Boolean(syncingPlayerId) ||
                                  Boolean(bulkSyncProgress) ||
                                  Boolean(fideSyncProgress)
                                }
                                title={
                                  isEs
                                    ? 'Buscar más PGNs (Lichess Broadcasts, Lichess y Chess.com)'
                                    : 'Find more PGNs (Lichess Broadcasts, Lichess & Chess.com)'
                                }
                                aria-label={isEs ? 'Buscar más PGNs' : 'Find more PGNs'}
                              >
                                {syncingPlayerId === player.id ? (
                                  <LoaderCircle size={15} className="spin" />
                                ) : (
                                  <Globe size={15} />
                                )}
                              </button>
                              <button
                                type="button"
                                className={cx('follow-button', player.isFollowed && 'is-following')}
                                onClick={() => toggleFollow(player)}
                                disabled={togglingId === player.id}
                                title={
                                  player.isFollowed
                                    ? isEs
                                      ? 'Dejar de seguir'
                                      : 'Unfollow'
                                    : isEs
                                      ? 'Seguir jugador'
                                      : 'Follow player'
                                }
                                aria-label={
                                  player.isFollowed
                                    ? isEs
                                      ? 'Dejar de seguir'
                                      : 'Unfollow'
                                    : isEs
                                      ? 'Seguir jugador'
                                      : 'Follow player'
                                }
                              >
                                <Heart size={16} fill={player.isFollowed ? 'currentColor' : 'none'} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                totalPages={totalPages}
                totalItems={result.total}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </>
          ) : (
            <div className="empty-state empty-state--compact">
              <Search size={28} />
              <p>
                {hasFilters
                  ? isEs
                    ? 'No se encontraron jugadores con esos filtros.'
                    : 'No players matched those filters.'
                  : isEs
                    ? 'No hay jugadores en el directorio.'
                    : 'There are no players in the directory.'}
              </p>
              {hasFilters ? (
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => {
                    setQuery('')
                    setFederation('all')
                    setFollowFilter('all')
                    setInfoFilter('all')
                  }}
                >
                  {isEs ? 'Limpiar filtros' : 'Clear filters'}
                </button>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {activeTab === 'games' ? (
        <section className="library-section linked-games-section">
          <div className="section-heading">
            <div>
              <span className="kicker">
                <Link2 size={13} /> {intl.formatMessage({ id: 'following.linkedGames' })}
              </span>
              <h2>{intl.formatMessage({ id: 'following.linkedGames' })}</h2>
            </div>
            <div className="row-actions">
              <span className="result-count">
                {(() => {
                  const count = gamesLoading ? linkedGamesCount : filteredLinkedGames.length
                  return `${formatNumber(count, locale)} ${isEs ? (count === 1 ? 'partida' : 'partidas') : count === 1 ? 'game' : 'games'}`
                })()}
              </span>
              <details className="action-menu">
                <summary className="button button--outline button--sm">
                  {autoLinkBusy ? <LoaderCircle size={14} className="spin" /> : <Link2 size={14} />}
                  <span>{isEs ? 'Vínculos' : 'Linking'}</span>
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
                    disabled={autoLinkBusy || gamesLoading}
                  >
                    <GitMerge size={14} />
                    {autoLinkBusy
                      ? isEs
                        ? 'Vinculando…'
                        : 'Linking…'
                      : isEs
                        ? 'Vincular automáticamente'
                        : 'Auto-link games'}
                  </button>
                  {unlinkedGames > 0 ? (
                    <Link
                      to="/analysis?link=unlinked"
                      className="action-menu__item"
                      onClick={(e) => e.currentTarget.closest('details')?.removeAttribute('open')}
                    >
                      <Link2 size={14} />
                      {isEs ? `Ver sin vínculos (${unlinkedGames})` : `View unlinked (${unlinkedGames})`}
                    </Link>
                  ) : null}
                  {partialGames > 0 ? (
                    <Link
                      to="/analysis?link=partial"
                      className="action-menu__item"
                      onClick={(e) => e.currentTarget.closest('details')?.removeAttribute('open')}
                    >
                      <Link2 size={14} />
                      {isEs ? `Ver incompletas (${partialGames})` : `View incomplete (${partialGames})`}
                    </Link>
                  ) : null}
                </div>
              </details>
            </div>
          </div>
          {followedPlayers.length > 1 ? (
            <PlayerFilterBar following={followedPlayers} value={favFilter} onChange={setFavFilter} />
          ) : null}
          {linkedGames.length ? (
            <GameListControls
              colorFilter={gamesColorFilter}
              onColorChange={setGamesColorFilter}
              sortOrder={gamesSortOrder}
              onSortChange={setGamesSortOrder}
              counts={linkedColorCounts}
              timeControlFilter={timeControlFilter}
              onTimeControlChange={setTimeControlFilter}
              timeControlCounts={timeControlCounts}
            />
          ) : null}
          {gamesLoading ? (
            <LoadingState
              compact
              title={isEs ? 'Cargando partidas vinculadas...' : 'Loading linked games...'}
              subtitle={isEs ? 'Leyendo PGNs y resúmenes de análisis.' : 'Reading PGNs and analysis summaries.'}
            />
          ) : filteredLinkedGames.length ? (
            <>
              <div className="linked-games-list">
                {gamesPager.pagedItems.map((savedGame) => {
                  const cached = analyses.get(savedGame.id)
                  const side = detectPlayerSide(
                    { name: savedGame.linkedPlayerName, normalizedName: savedGame.linkedPlayerName.toLowerCase() },
                    savedGame
                  )
                  const playerAcc =
                    cached && side
                      ? Math.round(side === 'w' ? cached.whiteAccuracy : cached.blackAccuracy)
                      : null
                  const eco = cached?.openingEco ?? null
                  const openingTitle = cached?.openingName ?? undefined
                  const brilliant =
                    cached && side
                      ? side === 'w'
                        ? cached.whiteBrilliant
                        : cached.blackBrilliant
                      : 0
                  return (
                    <div className="linked-game-row" key={`${savedGame.id}-${savedGame.linkedPlayerId}`}>
                      <Link
                        to={`/analysis?game=${savedGame.id}`}
                        className="linked-game-row__main"
                      >
                        <div className="game-library__players">
                          <span className={`game-side-dot ${side === 'b' ? 'game-side-dot--black' : 'game-side-dot--white'}`} />
                          <strong>{savedGame.white}</strong>
                          <span className="vs">vs</span>
                          <strong>{savedGame.black}</strong>
                        </div>
                        <div className="game-library__meta">
                          <span className="linked-player-tag">
                            <Heart size={11} fill="currentColor" /> {savedGame.linkedPlayerName}
                          </span>
                          {eco ? (
                            <span className="soft-badge" title={openingTitle}>
                              {eco}
                            </span>
                          ) : null}
                          {playerAcc !== null ? (
                            <span className="snapshot-status is-final" title={`Stockfish D${cached?.depth}`}>
                              {playerAcc}%
                            </span>
                          ) : null}
                          {brilliant > 0 ? <span className="move-glyph move-glyph--best">!! {brilliant}</span> : null}
                          <span>{savedGame.event ?? 'PGN'}</span>
                          <span>{savedGame.date ? formatDate(savedGame.date, locale) : ''}</span>
                          <TimeControlBadge value={savedGame.timeControl} isEs={isEs} />
                          <span className="soft-badge">{savedGame.result}</span>
                          <ArrowRight size={14} />
                        </div>
                      </Link>
                      <DeleteGameButton
                        gameId={savedGame.id}
                        gameLabel={`${savedGame.white} vs ${savedGame.black}`}
                        className="game-library__delete"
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
            <p className="empty-copy">{intl.formatMessage({ id: 'following.noneLinked' })}</p>
          )}
        </section>
      ) : null}

      <Modal
        open={dedupeOpen}
        title={isEs ? 'Deduplicar jugadores' : 'Merge duplicate players'}
        onClose={() => {
          if (!dedupeBusy) setDedupeOpen(false)
        }}
        closeLabel={isEs ? 'Cerrar' : 'Close'}
        wide
        footer={
          <>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setDedupeOpen(false)}
              disabled={dedupeBusy}
            >
              {isEs ? 'Cancelar' : 'Cancel'}
            </button>
            <button
              type="button"
              className="button button--primary"
              onClick={runDedupe}
              disabled={dedupeBusy || !dedupePreview?.duplicatesRemoved}
            >
              {dedupeBusy ? <LoaderCircle size={16} className="spin" /> : <GitMerge size={16} />}
              {dedupeBusy
                ? isEs
                  ? `Fusionando ${dedupeProgress?.done ?? 0}/${dedupeProgress?.total ?? dedupePreview?.groups.length ?? 0}…`
                  : `Merging ${dedupeProgress?.done ?? 0}/${dedupeProgress?.total ?? dedupePreview?.groups.length ?? 0}…`
                : isEs
                  ? `Deduplicar ${dedupePreview?.duplicatesRemoved ?? 0}`
                  : `Merge ${dedupePreview?.duplicatesRemoved ?? 0}`}
            </button>
          </>
        }
      >
        {dedupeBusy && dedupeProgress ? (
          <div className="fide-progress fide-progress--import" role="status" aria-live="polite">
            <div className="fide-progress__head">
              <span className="kicker">
                <LoaderCircle size={13} className="spin" /> {isEs ? 'Fusionando jugadores' : 'Merging players'}
              </span>
              <strong>
                {dedupeProgress.done}/{dedupeProgress.total}
              </strong>
            </div>
            <div className="progress-track progress-track--thick">
              <span
                style={{
                  width: `${Math.max(
                    3,
                    Math.round((dedupeProgress.done / Math.max(1, dedupeProgress.total)) * 100)
                  )}%`
                }}
              />
            </div>
          </div>
        ) : null}
        {!dedupePreview ? (
          <LoadingState
            compact
            title={isEs ? 'Buscando duplicados…' : 'Finding duplicates…'}
            subtitle={dedupePreviewProgress?.label}
            progress={{ percent: dedupePreviewProgress?.percent ?? 3 }}
          />
        ) : dedupePreview.duplicatesRemoved === 0 ? (
          <div className="empty-state empty-state--compact">
            <Users size={26} />
            <p>
              {isEs
                ? 'No se encontraron duplicados seguros. No se modificará nada.'
                : 'No safe duplicates were found. Nothing will be changed.'}
            </p>
          </div>
        ) : (
          <>
            <p className="modal-intro">
              {isEs
                ? `Se fusionarán ${dedupePreview.duplicatesRemoved} jugadores en ${dedupePreview.groups.length} grupos. La base pasará de ${formatNumber(dedupePreview.playersBefore, locale)} a ${formatNumber(dedupePreview.playersAfter, locale)} jugadores.`
                : `${dedupePreview.duplicatesRemoved} players will be merged into ${dedupePreview.groups.length} groups. The database will go from ${formatNumber(dedupePreview.playersBefore, locale)} to ${formatNumber(dedupePreview.playersAfter, locale)} players.`}
            </p>
            <label className="batch-toggle">
              <input
                type="checkbox"
                checked={enrichBeforeDedupe}
                onChange={(event) => setEnrichBeforeDedupe(event.target.checked)}
                disabled={dedupeBusy}
              />
              <span>
                {isEs
                  ? 'Buscar FIDE IDs en las partidas antes de fusionar'
                  : 'Find FIDE IDs in games before merging'}
              </span>
            </label>
            <div className="inline-alert inline-alert--info">
              {isEs
                ? 'Solo se fusionan coincidencias seguras: mismo FIDE ID, o mismo nombre con federación y año compatibles. Se conservan seguidores, partidas, torneos, clubes y análisis.'
                : 'Only safe matches are merged: same FIDE ID, or same name with compatible federation and birth year. Follows, games, tournaments, clubs and analyses are preserved.'}
            </div>
            <ul className="dedupe-list">
              {dedupePreview.groups.slice(0, 30).map((group) => (
                <li className="dedupe-group" key={group.keeperId}>
                  <div className="dedupe-group__head">
                    <strong>{group.keeperName}</strong>
                    <span className={`soft-badge ${group.reason === 'fide' ? 'dedupe-badge--fide' : ''}`}>
                      {group.reason === 'fide' ? 'FIDE ID' : isEs ? 'Nombre' : 'Name'}
                    </span>
                  </div>
                  <small>
                    {isEs ? 'Se unirán: ' : 'Will merge: '}
                    {group.duplicates.map((duplicate) => duplicate.name).join(' · ')}
                  </small>
                </li>
              ))}
            </ul>
            {dedupePreview.groups.length > 30 ? (
              <p className="muted">
                {isEs
                  ? `Y ${dedupePreview.groups.length - 30} grupos más…`
                  : `And ${dedupePreview.groups.length - 30} more groups…`}
              </p>
            ) : null}
          </>
        )}
      </Modal>
    </div>
  )
}
