import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, Globe, Heart, Link2, LoaderCircle, Play, RefreshCw, Search, Square, Star, Swords, Users } from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { FollowedPlayer, Game, GameTimeControlFilter } from '../types'
import type { FullGameAnalysis } from '../engine/analysis'
import {
  buildPlayerCoachingProfile,
  computeGameQualityScore,
  detectGameAnomaly,
  detectPlayerSide,
  type GameColorFilter,
  type GameSortOrder
} from '../engine/playerProfile'
import { ARCHETYPE_LABELS, type ArchetypeId, type PlayerArchetype } from '../engine/playerArchetype'
import { ArchetypeIcon } from '../components/ArchetypeIcon'
import { FederationFlag } from '../components/FederationFlag'
import { GameListControls } from '../components/GameListControls'
import { TimeControlBadge } from '../components/TimeControlBadge'
import { cx, formatDate, formatNumber, normalizeName } from '../lib/utils'
import { filterGamesByTimeControl } from '../lib/timeControl'
import { syncPlayerOnlineGames, type OnlineSyncProgress } from '../lib/onlineGames'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { DeleteGameButton } from '../components/DeleteGameButton'
import { LoadingState } from '../components/LoadingState'
import { Pagination, usePagination } from '../components/Pagination'
import type { PlayerFideProfile } from '../lib/fide'
import { cleanFideId, refreshPlayerFideProfile } from '../lib/fide'

type LinkedGame = Game & { linkedPlayerName: string; linkedPlayerId: string }
type FollowSortKey = 'elo' | 'name' | 'tournaments' | 'games' | 'score' | 'recent'
type SortDir = 'asc' | 'desc'

function bestFideElo(fide: PlayerFideProfile | null | undefined): number | null {
  if (!fide) return null
  return fide.standard ?? fide.rapid ?? fide.blitz ?? null
}

function pgnPhaseLabel(phase: OnlineSyncProgress['phase'], isEs: boolean): string {
  if (phase === 'broadcasts') return isEs ? 'Lichess Broadcasts' : 'Lichess Broadcasts'
  if (phase === 'lichess') return 'Lichess'
  if (phase === 'chesscom') return 'Chess.com'
  return isEs ? 'Guardando PGNs' : 'Saving PGNs'
}

export function FollowingPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [players, setPlayers] = useState<FollowedPlayer[]>([])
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
  const [fideMap, setFideMap] = useState<Map<string, PlayerFideProfile | null>>(() => new Map())
  const [gamesCountMap, setGamesCountMap] = useState<Map<string, number>>(() => new Map())
  const [archetypeMap, setArchetypeMap] = useState<Map<string, PlayerArchetype | null>>(() => new Map())
  const [archetypeFilter, setArchetypeFilter] = useState<'all' | ArchetypeId>('all')
  const [fedFilter, setFedFilter] = useState<string>('all')
  const [sortKey, setSortKey] = useState<FollowSortKey>('elo')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [playerSearch, setPlayerSearch] = useState('')
  const deferredSearch = useDeferredValue(playerSearch)
  const [playersLoading, setPlayersLoading] = useState(true)
  const [playersLoadProgress, setPlayersLoadProgress] = useState<{ done: number; total: number } | null>(null)
  const [playersLoadError, setPlayersLoadError] = useState<string | null>(null)
  const [playersReloadTick, setPlayersReloadTick] = useState(0)
  const [linkedGamesCount, setLinkedGamesCount] = useState(0)
  const [linkedGames, setLinkedGames] = useState<LinkedGame[]>([])
  const [gamesLoadedKey, setGamesLoadedKey] = useState<string | null>(null)
  const [gamesLoading, setGamesLoading] = useState(false)
  const [favFilter, setFavFilter] = useState<FavoriteFilterValue>('all')
  const [gamesColorFilter, setGamesColorFilter] = useState<GameColorFilter>('all')
  const [gamesSortOrder, setGamesSortOrder] = useState<GameSortOrder>('recent')
  const [timeControlFilter, setTimeControlFilter] = useState<GameTimeControlFilter>('standard')
  const [activeTab, setActiveTab] = useState<'players' | 'games'>('players')
  const [analyses, setAnalyses] = useState<Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>>(
    () => new Map()
  )

  useEffect(() => {
    let active = true
    setPlayersLoading(true)
    setPlayersLoadError(null)
    setPlayersLoadProgress(null)

    const loadPlayersChunked = async () => {
      try {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
        if (!active) return
        const list = db.listFollowing()
        const map = new Map<string, PlayerFideProfile | null>()
        const gCounts = new Map<string, number>()
        const archMap = new Map<string, PlayerArchetype | null>()
        const total = list.length
        setPlayersLoadProgress({ done: 0, total })

        const batchSize = 4
        for (let start = 0; start < total; start += batchSize) {
          if (!active) return
          const end = Math.min(total, start + batchSize)
          for (let i = start; i < end; i += 1) {
            const p = list[i]
            map.set(p.id, db.getPlayerFideProfile(p.id))
            const pGames = db.gamesForPlayer(p.id)
            gCounts.set(p.id, pGames.length)
            if (pGames.length >= 2) {
              const pAnalyses = db.getGameAnalysesMap(pGames.map((g) => g.id))
              archMap.set(p.id, buildPlayerCoachingProfile(p, pGames, pAnalyses).archetype)
            } else {
              archMap.set(p.id, null)
            }
          }
          setPlayersLoadProgress({ done: end, total })
          if (end < total) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
          }
        }
        if (!active) return
        setPlayers(list)
        setFideMap(map)
        setGamesCountMap(gCounts)
        setArchetypeMap(archMap)
        setLinkedGamesCount(db.getFollowedGamesCount())
      } catch (err) {
        if (!active) return
        setPlayersLoadError(err instanceof Error ? err.message : String(err))
      } finally {
        if (active) {
          setPlayersLoading(false)
          setPlayersLoadProgress(null)
        }
      }
    }

    void loadPlayersChunked()
    return () => {
      active = false
    }
  }, [db, revision, playersReloadTick])

  useEffect(() => {
    const revKey = `${revision}`
    if (activeTab !== 'games' || gamesLoadedKey === revKey) return
    let active = true
    setGamesLoading(true)
    const timer = window.setTimeout(() => {
      if (!active) return
      const linked = db.gamesForFollowedPlayers(5000)
      setLinkedGames(linked)
      setAnalyses(linked.length ? db.getGameAnalysesMap(linked.map((g) => g.id)) : new Map())
      setGamesLoadedKey(revKey)
      setGamesLoading(false)
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [db, revision, activeTab, gamesLoadedKey])

  const archetypeCounts = useMemo(() => {
    const counts = new Map<ArchetypeId, number>()
    for (const p of players) {
      const arch = archetypeMap.get(p.id)
      if (arch) counts.set(arch.id, (counts.get(arch.id) ?? 0) + 1)
    }
    return counts
  }, [players, archetypeMap])

  const federationCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of players) {
      const fed = (fideMap.get(p.id)?.federation ?? p.federation ?? '').trim().toUpperCase()
      if (fed) counts.set(fed, (counts.get(fed) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [players, fideMap])

  const primaryId = db.getPrimaryFavoriteId()

  const fideSyncTargets = useMemo(
    () => players.filter((player) => Boolean(player.fideId && cleanFideId(player.fideId))),
    [players]
  )

  const filteredPlayers = useMemo(() => {
    const tokens = normalizeName(deferredSearch).split(/\s+/).filter(Boolean)
    const filtered = players.filter((p) => {
      if (archetypeFilter !== 'all') {
        const arch = archetypeMap.get(p.id)
        if (!arch || arch.id !== archetypeFilter) return false
      }
      if (fedFilter !== 'all') {
        const fed = (fideMap.get(p.id)?.federation ?? p.federation ?? '').trim().toUpperCase()
        if (fed !== fedFilter) return false
      }
      if (!tokens.length) return true
      const haystack = normalizeName(`${p.name} ${p.federation ?? ''} ${p.club ?? ''} ${p.fideId ?? ''}`)
      return tokens.every((t) => haystack.includes(t))
    })

    const dir = sortDir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      // Always keep the primary favorite pinned at the top for fast access
      if (a.id === primaryId && b.id !== primaryId) return -1
      if (b.id === primaryId && a.id !== primaryId) return 1

      if (sortKey === 'name') {
        return a.name.localeCompare(b.name, locale, { sensitivity: 'base' }) * dir
      }
      if (sortKey === 'elo') {
        const ea = bestFideElo(fideMap.get(a.id))
        const eb = bestFideElo(fideMap.get(b.id))
        if (ea === null && eb === null) {
          return b.tournamentsCount - a.tournamentsCount || a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
        }
        if (ea === null) return 1
        if (eb === null) return -1
        if (ea !== eb) return (ea - eb) * dir
        return b.tournamentsCount - a.tournamentsCount || a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
      }
      if (sortKey === 'tournaments') {
        if (a.tournamentsCount !== b.tournamentsCount) return (a.tournamentsCount - b.tournamentsCount) * dir
        return a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
      }
      if (sortKey === 'games') {
        const ga = gamesCountMap.get(a.id) ?? 0
        const gb = gamesCountMap.get(b.id) ?? 0
        if (ga !== gb) return (ga - gb) * dir
        return b.tournamentsCount - a.tournamentsCount || a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
      }
      if (sortKey === 'score') {
        const sa = a.averageScorePercent
        const sb = b.averageScorePercent
        if (sa === null && sb === null) return a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
        if (sa === null) return 1
        if (sb === null) return -1
        if (sa !== sb) return (sa - sb) * dir
        return b.tournamentsCount - a.tournamentsCount
      }
      // 'recent'
      const ta = Date.parse(a.followedAt) || 0
      const tb = Date.parse(b.followedAt) || 0
      if (ta !== tb) return (ta - tb) * dir
      return a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
    })
  }, [players, archetypeMap, fideMap, gamesCountMap, archetypeFilter, fedFilter, deferredSearch, sortKey, sortDir, primaryId, locale])

  const selectSortKey = (next: FollowSortKey) => {
    if (next === sortKey) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(next)
      setSortDir(next === 'name' ? 'asc' : 'desc')
    }
  }

  const linkedGamesByPlayer = useMemo(() => {
    if (favFilter === 'all' || favFilter === 'followed') return linkedGames
    return linkedGames.filter((g) => g.linkedPlayerId === favFilter)
  }, [linkedGames, favFilter])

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
      const cached = analyses.get(item.game.id)?.analysis
      if (!cached || !item.side) {
        return { analyzed: false, acc: null, acpl: null, blunders: 0, mistakes: 0, brilliant: 0, plies: null, anomaly: null, outcome: 'unknown' as const }
      }
      const isWhite = item.side === 'w'
      const acc = isWhite ? cached.whiteAccuracy : cached.blackAccuracy
      const acpl = isWhite ? cached.whiteAcpl : cached.blackAcpl
      const blunders = isWhite ? cached.whiteBlunders : cached.blackBlunders
      const mistakes = isWhite ? cached.whiteMistakes : cached.blackMistakes
      const brilliant = isWhite ? cached.style?.white.brilliantMoves ?? 0 : cached.style?.black.brilliantMoves ?? 0
      const plies = cached.moves.length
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

  const isEs = locale.startsWith('es')
  const playersPager = usePagination(
    filteredPlayers,
    12,
    `${filteredPlayers.length}:${archetypeFilter}:${fedFilter}:${playerSearch}:${sortKey}:${sortDir}:${primaryId ?? ''}`
  )
  const gamesPager = usePagination(
    filteredLinkedGames,
    12,
    `${favFilter}:${gamesColorFilter}:${gamesSortOrder}:${filteredLinkedGames.length}`
  )

  const unfollow = async (id: string) => {
    await db.toggleFollow(id)
    refresh()
  }

  const togglePrimary = async (id: string) => {
    await db.setPrimaryFavoriteId(primaryId === id ? null : id)
    refresh()
  }

  const syncOnePlayerPgns = async (target: FollowedPlayer) => {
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
    if (!filteredPlayers.length || bulkSyncProgress || syncingPlayerId || fideSyncProgress) return
    const controller = new AbortController()
    bulkAbortRef.current = controller
    const queue = [...filteredPlayers]
    let totalAdded = 0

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
        try {
          const result = await refreshPlayerFideProfile(db, target.id, target.fideId, controller.signal)
          if (result.updated && result.profile) {
            updated += 1
            setFideMap((prev) => {
              const next = new Map(prev)
              next.set(target.id, result.profile)
              return next
            })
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
      fideAbortRef.current = null
      setFideSyncProgress(null)
    }
  }

  useEffect(() => {
    return () => {
      bulkAbortRef.current?.abort()
      fideAbortRef.current?.abort()
    }
  }, [])

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <span className="kicker">
            <Heart size={13} /> Rookmark
          </span>
          <h1>{intl.formatMessage({ id: 'following.title' })}</h1>
          <p>{intl.formatMessage({ id: 'following.subtitle' })}</p>
        </div>
        <div className="row-actions">
          <Link to="/players" className="button button--outline">
            <Users size={16} />
            {isEs ? 'Directorio' : 'Directory'}
          </Link>
          {players.length > 0 ? (
            <>
              {fideSyncProgress ? (
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => fideAbortRef.current?.abort()}
                >
                  <Square size={15} />
                  {isEs ? 'Detener FIDE' : 'Stop FIDE'}
                </button>
              ) : (
                <button
                  type="button"
                  className="button button--outline"
                  onClick={syncAllFideRatings}
                  disabled={
                    Boolean(syncingPlayerId) ||
                    Boolean(bulkSyncProgress) ||
                    fideSyncTargets.length === 0
                  }
                  title={
                    isEs
                      ? 'Descargar y guardar el Elo FIDE (clásico, rápido y blitz), título, federación y año de nacimiento de todos los jugadores seguidos con FIDE ID'
                      : 'Download and save FIDE ratings (standard, rapid, blitz), title, federation and birth year for every followed player with a FIDE ID'
                  }
                >
                  <RefreshCw size={16} />
                  {isEs
                    ? `Actualizar FIDE (${fideSyncTargets.length})`
                    : `Update FIDE (${fideSyncTargets.length})`}
                </button>
              )}
              {bulkSyncProgress ? (
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => bulkAbortRef.current?.abort()}
                >
                  <Square size={15} />
                  {isEs ? 'Detener búsqueda' : 'Stop sync'}
                </button>
              ) : (
                <button
                  type="button"
                  className="button button--outline"
                  onClick={syncAllPlayersPgns}
                  disabled={
                    Boolean(syncingPlayerId) ||
                    Boolean(fideSyncProgress) ||
                    filteredPlayers.length === 0
                  }
                  title={
                    isEs
                      ? 'Buscar automáticamente partidas PGN en Lichess Broadcasts (OTB), Lichess y Chess.com para todos los jugadores visibles'
                      : 'Automatically search Lichess Broadcasts (OTB), Lichess, and Chess.com for all visible players'
                  }
                >
                  <Globe size={16} />
                  {isEs
                    ? `Buscar PGNs (${filteredPlayers.length})`
                    : `Find PGNs (${filteredPlayers.length})`}
                </button>
              )}
            </>
          ) : null}
          {players.length >= 2 ? (
            <>
              <Link to="/following/compare?mode=sim" className="button button--outline">
                <Play size={16} />
                {isEs ? 'Simular partida' : 'Simulate match'}
              </Link>
              <Link to="/following/compare" className="button button--primary">
                <Swords size={17} />
                {locale.startsWith('es') ? 'Comparar (IA)' : 'Compare (AI)'}
              </Link>
            </>
          ) : null}
        </div>
      </header>

      {bulkSyncProgress ? (
        <section className="batch-bar" style={{ marginBottom: '1rem' }}>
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
        <section className="batch-bar" style={{ marginBottom: '1rem' }}>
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

      {players.length ? (
        <nav className="dash-tabs" role="tablist" aria-label={intl.formatMessage({ id: 'following.title' })}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'players'}
            className={cx('dash-tab', activeTab === 'players' && 'is-active')}
            onClick={() => setActiveTab('players')}
          >
            <Heart size={15} /> {isEs ? 'Seguidos' : 'Following'} ({players.length})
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

      {playersLoadError ? (
        <div className="error-boundary-card" role="alert">
          <h2>{isEs ? 'No se pudieron cargar los jugadores seguidos' : 'Failed to load followed players'}</h2>
          <p className="muted">{playersLoadError}</p>
          <div className="error-boundary-card__actions">
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={() => setPlayersReloadTick((v) => v + 1)}
            >
              {intl.formatMessage({ id: 'common.retry' })}
            </button>
          </div>
        </div>
      ) : playersLoading ? (
        <div className="async-progress-panel" role="status" aria-live="polite">
          <LoadingState
            title={isEs ? 'Cargando jugadores seguidos...' : 'Loading followed players...'}
            subtitle={
              playersLoadProgress && playersLoadProgress.total > 0
                ? isEs
                  ? `Procesando perfiles y métricas: ${playersLoadProgress.done} / ${playersLoadProgress.total}`
                  : `Computing profiles & metrics: ${playersLoadProgress.done} / ${playersLoadProgress.total}`
                : isEs
                  ? 'Consultando perfiles y estadísticas en SQLite.'
                  : 'Reading profiles and statistics from SQLite.'
            }
          />
          {playersLoadProgress && playersLoadProgress.total > 0 ? (
            <div className="async-progress-bar">
              <div
                className="async-progress-bar__fill"
                style={{ width: `${Math.round((playersLoadProgress.done / playersLoadProgress.total) * 100)}%` }}
              />
            </div>
          ) : null}
        </div>
      ) : players.length ? (
        activeTab === 'players' ? (
        <section className="follow-table-card">
          <div className="follow-filter-toolbar">
            <div className="follow-filter-row">
              <label className="follow-search-input">
                <Search size={14} />
                <input
                  type="search"
                  value={playerSearch}
                  onChange={(e) => setPlayerSearch(e.target.value)}
                  placeholder={isEs ? 'Buscar jugador, país o club...' : 'Search player, country, or club...'}
                />
              </label>

              <div className="follow-sort-controls">
                {federationCounts.length >= 2 ? (
                  <label className="follow-select-field">
                    <span>{isEs ? 'País' : 'Fed'}</span>
                    <select value={fedFilter} onChange={(e) => setFedFilter(e.target.value)}>
                      <option value="all">{isEs ? 'Todos' : 'All'}</option>
                      {federationCounts.map(([fed, count]) => (
                        <option key={fed} value={fed}>
                          {fed} ({count})
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="follow-select-field">
                  <ArrowUpDown size={13} />
                  <span>{isEs ? 'Ordenar' : 'Sort'}</span>
                  <select
                    value={sortKey}
                    onChange={(e) => {
                      const next = e.target.value as FollowSortKey
                      setSortKey(next)
                      setSortDir(next === 'name' ? 'asc' : 'desc')
                    }}
                  >
                    <option value="elo">{isEs ? 'Elo FIDE' : 'FIDE Elo'}</option>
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
                  onClick={() => setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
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
              </div>
            </div>
            {archetypeCounts.size > 0 ? (
              <div className="player-filter-bar" role="group" aria-label={isEs ? 'Filtrar por arquetipo' : 'Filter by archetype'}>
                <button
                  type="button"
                  className={cx('filter-pill', archetypeFilter === 'all' && 'is-active')}
                  onClick={() => setArchetypeFilter('all')}
                >
                  {isEs ? 'Todos' : 'All'} ({players.length})
                </button>
                {(Object.keys(ARCHETYPE_LABELS) as ArchetypeId[])
                  .filter((id) => (archetypeCounts.get(id) ?? 0) > 0)
                  .map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={cx('filter-pill', archetypeFilter === id && 'is-active')}
                      onClick={() => setArchetypeFilter(id)}
                    >
                      <ArchetypeIcon id={id} size={13} />
                      <span>{isEs ? ARCHETYPE_LABELS[id].es : ARCHETYPE_LABELS[id].en} ({archetypeCounts.get(id)})</span>
                    </button>
                  ))}
              </div>
            ) : null}
          </div>
          <div className="table-scroll">
            <table className="follow-table">
              <thead>
                <tr>
                  <th className="align-left">
                    <button
                      type="button"
                      className={cx('follow-th-sort', sortKey === 'name' && 'is-active')}
                      onClick={() => selectSortKey('name')}
                    >
                      {isEs ? 'Jugador' : 'Player'}
                      {sortKey === 'name' ? (sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null}
                    </button>
                  </th>
                  <th>{isEs ? 'Fed' : 'Fed'}</th>
                  <th className="follow-table__hide-mobile">
                    <button
                      type="button"
                      className={cx('follow-th-sort', sortKey === 'elo' && 'is-active')}
                      onClick={() => selectSortKey('elo')}
                    >
                      Elo FIDE
                      {sortKey === 'elo' ? (sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className={cx('follow-th-sort', sortKey === 'tournaments' && 'is-active')}
                      onClick={() => selectSortKey('tournaments')}
                    >
                      {intl.formatMessage({ id: 'following.tournaments' })}
                      {sortKey === 'tournaments' ? (sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className={cx('follow-th-sort', sortKey === 'score' && 'is-active')}
                      onClick={() => selectSortKey('score')}
                    >
                      {intl.formatMessage({ id: 'following.averageScore' })}
                      {sortKey === 'score' ? (sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null}
                    </button>
                  </th>
                  <th aria-label={isEs ? 'Acciones' : 'Actions'} />
                </tr>
              </thead>
              <tbody>
                {playersPager.pagedItems.map((player) => {
                  const isPrimary = player.id === primaryId
                  const fide = fideMap.get(player.id) ?? null
                  const arch = archetypeMap.get(player.id) ?? null
                  const eloText = fide
                    ? [
                        fide.standard ? `S ${fide.standard}` : null,
                        fide.rapid ? `R ${fide.rapid}` : null,
                        fide.blitz ? `B ${fide.blitz}` : null
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'
                    : '—'
                  return (
                    <tr key={player.id} className={isPrimary ? 'is-primary-favorite-row' : 'is-followed-row'}>
                      <td className="align-left">
                        <Link to={`/following/${player.id}`} className="follow-table__player">
                          <span className="follow-table__avatar">{player.name.slice(0, 1)}</span>
                          <span className="follow-table__name">
                            <strong>
                              {isPrimary ? (
                                <span className="primary-fav-badge" style={{ marginRight: 6 }}>
                                  ★ {isEs ? 'Principal' : 'Primary'}
                                </span>
                              ) : null}
                              {player.title ? <span className="title-badge" style={{ marginRight: 6 }}>{player.title}</span> : null}
                              {player.name}
                            </strong>
                            <small>
                              {arch ? (
                                <span className="archetype-pill archetype-pill--sm" style={{ marginRight: 6 }}>
                                  <ArchetypeIcon id={arch.id} size={11} />
                                  {isEs ? arch.nameEs : arch.nameEn}
                                </span>
                              ) : null}
                              {player.club ?? player.latestTournament ?? '—'}
                            </small>
                          </span>
                        </Link>
                      </td>
                      <td>
                        <span className="fed-badge">
                          <FederationFlag code={player.federation} />
                        </span>
                      </td>
                      <td className="follow-table__hide-mobile">{eloText}</td>
                      <td>
                        <strong>{player.tournamentsCount}</strong>
                      </td>
                      <td>
                        <strong>
                          {player.averageScorePercent != null
                            ? `${formatNumber(player.averageScorePercent, locale)}%`
                            : '—'}
                        </strong>
                      </td>
                      <td>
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
                          <Link
                            to={`/following/${player.id}`}
                            className="icon-button"
                            title={isEs ? 'Ver perfil' : 'Open profile'}
                            aria-label={isEs ? 'Ver perfil' : 'Open profile'}
                          >
                            <ArrowRight size={16} />
                          </Link>
                          <button
                            className="follow-button is-following"
                            onClick={() => unfollow(player.id)}
                            aria-label={intl.formatMessage({ id: 'player.following' })}
                          >
                            <Heart size={16} fill="currentColor" />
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
            page={playersPager.page}
            totalPages={playersPager.totalPages}
            totalItems={playersPager.totalItems}
            pageSize={playersPager.pageSize}
            onPageChange={playersPager.setPage}
            onPageSizeChange={playersPager.setPageSize}
          />
        </section>
        ) : null
      ) : (
        <div className="empty-state">

          <div className="empty-state__icon">
            <Search size={27} />
          </div>
          <h2>{intl.formatMessage({ id: 'following.empty' })}</h2>
          <p>{intl.formatMessage({ id: 'home.followingEmpty' })}</p>
          <Link to="/tournaments" className="button button--primary">
            {intl.formatMessage({ id: 'following.emptyCta' })} <ArrowRight size={16} />
          </Link>
        </div>
      )}

      {!playersLoading && players.length && activeTab === 'games' ? (
        <section className="library-section linked-games-section">
          <div className="section-heading">
            <div>
              <span className="kicker">
                <Link2 size={13} /> {intl.formatMessage({ id: 'following.linkedGames' })}
              </span>
              <h2>{intl.formatMessage({ id: 'following.linkedGames' })}</h2>
            </div>
            <span className="result-count">{gamesLoading ? linkedGamesCount : filteredLinkedGames.length}</span>
          </div>
          {players.length > 1 ? (
            <PlayerFilterBar following={players} value={favFilter} onChange={setFavFilter} />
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
                    ? Math.round(side === 'w' ? cached.analysis.whiteAccuracy : cached.analysis.blackAccuracy)
                    : null
                const eco = cached?.analysis.opening?.eco ?? null
                const openingTitle = cached?.analysis.opening?.name ?? undefined
                const brilliant =
                  cached && side
                    ? side === 'w'
                      ? cached.analysis.style?.white.brilliantMoves ?? 0
                      : cached.analysis.style?.black.brilliantMoves ?? 0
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
    </div>
  )
}
