import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  Clock3,
  ExternalLink,
  FileUp,
  Heart,
  Info,
  LoaderCircle,
  MapPin,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Swords,
  Trash2,
  TrendingUp,
  Trophy
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useActivity } from '../contexts/ActivityContext'
import type { ParsedPlayer, Tournament, TournamentPairing, TournamentPlayer, TournamentSnapshot } from '../types'
import {
  cx,
  formatDate,
  formatDuration,
  formatNumber,
  formatScore,
  normalizeName,
  playerId,
  safeExternalUrl
} from '../lib/utils'
import { computeCumulativeEloChanges, eloChangeForPlayer, pairingEloInfo, roundRatingDelta } from '../lib/eloChange'
import { TournamentStatsPanel } from '../components/TournamentStatsPanel'
import { EMPTY_FILTERS, PlayerFiltersPanel, filterPlayers } from '../components/PlayerFiltersPanel'
import { PlayerDrawer } from '../components/PlayerDrawer'
import { Pagination, usePagination } from '../components/Pagination'
import { isTournamentUnstarted } from '../engine/tournamentProfile'
import {
  calculateRound1Pairing,
  detectTournamentTimeControl,
  pickRatingForTimeControl,
  type PersistedRound1Pairing
} from '../engine/swissPairing'
import { cleanFideId, fetchFideProfile, type PlayerFideProfile } from '../lib/fide'
import { ageGroupFromAge, ageGroupLabel } from '../lib/age'
import { updateTournamentFromChessResults } from '../lib/tournamentUpdates'
import { computeRoundPerformance, performanceForPlayer } from '../engine/roundPerformance'
import { ImportDialog } from '../components/ImportDialog'
import { Modal } from '../components/Modal'
import { SmartBackLink } from '../components/SmartBackLink'
import { LoadingState } from '../components/LoadingState'
import { FederationFlag } from '../components/FederationFlag'
import { TournamentDataTools } from '../components/TournamentDataTools'

const TournamentPredictionTab = lazy(() =>
  import('../components/TournamentPredictionTab').then((module) => ({ default: module.TournamentPredictionTab }))
)

type SortKey = 'rank' | 'name' | 'rating' | 'fide' | 'national' | 'age' | 'points'

export function TournamentPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const { id } = useParams()
  const navigate = useNavigate()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const { beginActivity, updateActivity, endActivity } = useActivity()
  const [tournament, setTournament] = useState<Tournament | null>(null)
  const [initialLoading, setInitialLoading] = useState(true)
  const [removing, setRemoving] = useState(false)
  const [players, setPlayers] = useState<TournamentPlayer[]>([])
  const [snapshots, setSnapshots] = useState<TournamentSnapshot[]>([])
  const [pairings, setPairings] = useState<TournamentPairing[]>([])
  const [followed, setFollowed] = useState<Set<string>>(new Set())
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [sortKey, setSortKey] = useState<SortKey>('rank')
  const [sortAsc, setSortAsc] = useState(true)
  const [mobileFilters, setMobileFilters] = useState(false)
  const [showDesktopFilters, setShowDesktopFilters] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1500 : true
  )
  const [selected, setSelected] = useState<TournamentPlayer | null>(null)
  const [updateOpen, setUpdateOpen] = useState(false)
  const [snapshotOpen, setSnapshotOpen] = useState<TournamentSnapshot | null>(null)
  const [r1Pairing, setR1Pairing] = useState<PersistedRound1Pairing | null>(null)
  const [r1ColorMode, setR1ColorMode] = useState<'top' | 'bottom'>('top')
  const [activeTab, setActiveTab] = useState<'details' | 'rounds' | 'prediction'>('details')
  const [pairingsSubMode, setPairingsSubMode] = useState<'published' | 'r1'>('published')
  const [pairingRound, setPairingRound] = useState<number | null>(null)
  const [r1Busy, setR1Busy] = useState(false)
  const [r1Progress, setR1Progress] = useState<{ done: number; total: number } | null>(null)
  const [autoBusy, setAutoBusy] = useState(false)
  const [sourceUpdating, setSourceUpdating] = useState(false)
  const [sourceProgress, setSourceProgress] = useState<{
    round: number
    totalRounds: number
    snapshots: number
    pairings: number
    startedAt: number
  } | null>(null)
  const sourceAbortRef = useRef<AbortController | null>(null)
  const autoRunRef = useRef<string | null>(null)

  const prevTournamentIdRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (!id) {
      setInitialLoading(false)
      return
    }
    setTournament(db.getTournament(id))
    setPlayers(db.getTournamentPlayers(id))
    setSnapshots(db.listSnapshots(id))
    setPairings(db.listTournamentPairings(id))
    setFollowed(db.followedIds())
    const pairing = db.getRound1Pairing(id)
    setR1Pairing(pairing)
    setR1ColorMode(pairing?.firstBoardColor ?? 'top')
    if (prevTournamentIdRef.current !== id) {
      prevTournamentIdRef.current = id
      setActiveTab('details')
      setFilters(EMPTY_FILTERS)
      setSelected(null)
      setPairingRound(null)
      setPairingsSubMode('published')
    }
    setInitialLoading(false)
  }, [db, id, revision])

  const isEs = locale.startsWith('es')
  const isUnstarted = tournament ? isTournamentUnstarted(tournament) : false
  const hasImportedPointsBeforeStart =
    isUnstarted && players.some((player) => player.points !== null && player.points !== 0)
  const hasPublishedPairings = pairings.length > 0
  // Pairing calculation is useful for any tournament with players, not only
  // for tournaments that have not started yet.
  const hasRound1Simulator = players.length >= 2 || Boolean(r1Pairing)
  const effectivePairingsMode =
    hasPublishedPairings && hasRound1Simulator ? pairingsSubMode : hasPublishedPairings ? 'published' : 'r1'
  const activeFilterCount =
    (filters.minAge ? 1 : 0) +
    (filters.maxAge ? 1 : 0) +
    (filters.minFide ? 1 : 0) +
    (filters.maxFide ? 1 : 0) +
    (filters.minNational ? 1 : 0) +
    (filters.maxNational ? 1 : 0) +
    (filters.minRating ? 1 : 0) +
    (filters.maxRating ? 1 : 0) +
    (filters.federation ? 1 : 0) +
    (filters.title ? 1 : 0) +
    (filters.followedOnly ? 1 : 0) +
    (filters.unratedOnly ? 1 : 0)
  const r1BoardsPager = usePagination(
    r1Pairing?.boards ?? [],
    15,
    `${tournament?.id ?? ''}:${r1Pairing?.calculatedAt ?? ''}`
  )

  useEffect(() => {
    return () => {
      sourceAbortRef.current?.abort()
    }
  }, [])

  const refreshTournamentFromSource = async () => {
    if (!tournament || sourceUpdating) return
    const controller = new AbortController()
    sourceAbortRef.current = controller
    setSourceUpdating(true)
    const actId = `tournament-sync-${tournament.id}`
    beginActivity(actId, {
      label: tournament.name,
      detail: isEs ? 'Iniciando descarga…' : 'Starting sync…',
      percent: 0,
      onCancel: () => controller.abort()
    })
    setSourceProgress({
      round: 0,
      totalRounds: tournament.totalRounds ?? 0,
      snapshots: 0,
      pairings: 0,
      startedAt: Date.now()
    })
    try {
      const result = await updateTournamentFromChessResults(db, tournament, {
        signal: controller.signal,
        onProgress: (progress) => {
          updateActivity(actId, {
            detail:
              progress.totalRounds > 0
                ? `${isEs ? 'Ronda' : 'Round'} ${progress.round}/${progress.totalRounds}`
                : `${progress.snapshots} ${isEs ? 'cortes' : 'snaps'}`,
            percent:
              progress.totalRounds > 0
                ? Math.min(100, Math.max(5, Math.round((progress.round / progress.totalRounds) * 100)))
                : 35
          })
          setSourceProgress((current) =>
            current
              ? {
                  ...current,
                  round: progress.round,
                  totalRounds: progress.totalRounds,
                  snapshots: progress.snapshots,
                  pairings: progress.pairings
                }
              : current
          )
        }
      })
      refresh()
      showToast(
        isEs
          ? `Torneo actualizado: ${result.snapshots} cortes · ${result.pairings} partidas${result.errors.length ? ` · ${result.errors.length} avisos` : ''}.`
          : `Tournament updated: ${result.snapshots} snapshots · ${result.pairings} games${result.errors.length ? ` · ${result.errors.length} warnings` : ''}.`,
        result.errors.length ? 'info' : 'success'
      )
    } catch (reason) {
      if ((reason as Error)?.name !== 'AbortError') {
        const message = reason instanceof Error ? reason.message : 'error'
        showToast(
          message === 'missing-chess-results-tnr'
            ? isEs
              ? 'No se encontró este torneo en Chess-Results.'
              : 'This tournament was not found on Chess-Results.'
            : message.startsWith('chess-results-')
              ? isEs
                ? 'Chess-Results no respondió correctamente. Inténtalo de nuevo en unos segundos.'
                : 'Chess-Results did not respond correctly. Try again in a few seconds.'
              : message,
          'error'
        )
      }
    } finally {
      endActivity(actId)
      sourceAbortRef.current = null
      setSourceProgress(null)
      setSourceUpdating(false)
    }
  }

  const toggleAutoUpdate = async () => {
    if (!tournament || autoBusy) return
    setAutoBusy(true)
    try {
      const next = !tournament.autoUpdate
      await db.setTournamentAutoUpdate(tournament.id, next)
      refresh()
      showToast(
        next
          ? isEs
            ? 'Actualización automática activada.'
            : 'Automatic updates enabled.'
          : isEs
            ? 'Actualización automática desactivada.'
            : 'Automatic updates disabled.',
        'success'
      )
      if (next && !sourceUpdating) {
        const last = Date.parse(tournament.importedAt)
        if (!Number.isFinite(last) || Date.now() - last >= 60 * 60 * 1000) {
          autoRunRef.current = tournament.id
          void refreshTournamentFromSource()
        }
      }
    } finally {
      setAutoBusy(false)
    }
  }

  useEffect(() => {
    if (!tournament || !tournament.autoUpdate || sourceUpdating) return
    if (autoRunRef.current === tournament.id) return
    autoRunRef.current = tournament.id
    const last = Date.parse(tournament.importedAt)
    if (!Number.isFinite(last) || Date.now() - last >= 60 * 60 * 1000) {
      void refreshTournamentFromSource()
    }
  }, [tournament?.id, tournament?.autoUpdate])

  const handleCalculateRound1 = async () => {
    if (!tournament || r1Busy) return
    setR1Busy(true)
    const fideTargets = players
      .map((p) => ({ player: p, fideId: cleanFideId(p.fideId ?? '') }))
      .filter((x): x is { player: TournamentPlayer; fideId: string } => Boolean(x.fideId))

    setR1Progress({ done: 0, total: fideTargets.length })
    const timeControl = detectTournamentTimeControl(tournament.name)
    const updates: Array<{ playerId: string; profile: PlayerFideProfile; ratingForEvent: number | null }> = []

    try {
      const BATCH_SIZE = 4
      for (let i = 0; i < fideTargets.length; i += BATCH_SIZE) {
        const chunk = fideTargets.slice(i, i + BATCH_SIZE)
        const results = await Promise.all(
          chunk.map(async ({ player, fideId }) => {
            const existing = db.getPlayerFideProfile(player.id)
            if (existing?.manual && existing.fideId === fideId) {
              return {
                playerId: player.id,
                profile: existing,
                ratingForEvent: pickRatingForTimeControl(existing, timeControl)
              }
            }
            try {
              const profile = await fetchFideProfile(fideId)
              return {
                playerId: player.id,
                profile,
                ratingForEvent: pickRatingForTimeControl(profile, timeControl)
              }
            } catch {
              if (existing && existing.fideId === fideId) {
                return {
                  playerId: player.id,
                  profile: existing,
                  ratingForEvent: pickRatingForTimeControl(existing, timeControl)
                }
              }
              return null
            }
          })
        )
        for (const r of results) {
          if (r) updates.push(r)
        }
        setR1Progress({ done: Math.min(fideTargets.length, i + chunk.length), total: fideTargets.length })
      }

      await db.applyTournamentFideUpdates(tournament.id, updates)
      const freshPlayers = db.getTournamentPlayers(tournament.id)
      const pairing = calculateRound1Pairing(tournament.id, freshPlayers, timeControl, updates.length, r1ColorMode)
      await db.saveRound1Pairing(pairing)
      setR1Pairing(pairing)
      setPlayers(freshPlayers)
      refresh()
      showToast(
        isEs
          ? `Ronda 1 calculada (${updates.length} perfiles FIDE actualizados).`
          : `Round 1 calculated (${updates.length} FIDE profiles updated).`,
        'success'
      )
    } catch (err) {
      showToast((err as Error)?.message ?? 'Error', 'error')
    } finally {
      setR1Busy(false)
      setR1Progress(null)
    }
  }

  const primaryFavoriteId = db.getPrimaryFavoriteId()
  const pinFavorites = sortKey !== 'rank' || (tournament ? isTournamentUnstarted(tournament) : false)

  const filtered = useMemo(() => filterPlayers(players, filters, followed), [players, filters, followed])
  const sorted = useMemo(() => {
    const value = (player: TournamentPlayer) => {
      switch (sortKey) {
        case 'name':
          return player.name
        case 'rating':
          return player.ratingUsed ?? -1
        case 'fide':
          return player.fideRating ?? -1
        case 'national':
          return player.nationalRating ?? -1
        case 'age':
          return player.age ?? 999
        case 'points':
          return player.points ?? -1
        default:
          return player.rank ?? 9999
      }
    }
    const favTier = (player: TournamentPlayer) => {
      if (primaryFavoriteId && player.id === primaryFavoriteId) return 0
      if (followed.has(player.id)) return 1
      return 2
    }
    return [...filtered].sort((a, b) => {
      if (pinFavorites) {
        const tierDiff = favTier(a) - favTier(b)
        if (tierDiff !== 0) return tierDiff
      }
      const first = value(a)
      const second = value(b)
      const result = typeof first === 'string' ? first.localeCompare(String(second)) : Number(first) - Number(second)
      return sortAsc ? result : -result
    })
  }, [filtered, sortKey, sortAsc, pinFavorites, primaryFavoriteId, followed])

  const standingsPager = usePagination(sorted, 20, `${tournament?.id ?? ''}:${sortKey}:${sortAsc}:${sorted.length}`)

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((value) => !value)
    else {
      setSortKey(key)
      setSortAsc(key === 'rank' || key === 'name' || key === 'age')
    }
  }

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={11} className="sort-icon sort-icon--idle" aria-hidden="true" />
    return sortAsc ? (
      <ArrowUp size={11} className="sort-icon" aria-hidden="true" />
    ) : (
      <ArrowDown size={11} className="sort-icon" aria-hidden="true" />
    )
  }

  const toggleFollow = async (playerId: string) => {
    await db.toggleFollow(playerId)
    setFollowed(db.followedIds())
    refresh()
  }

  const removeTournament = async () => {
    if (!tournament || removing) return
    const ok = await confirm({
      title: intl.formatMessage({ id: 'tournament.remove' }),
      message: intl.formatMessage({ id: 'tournament.removeConfirm' }),
      confirmLabel: intl.formatMessage({ id: 'common.delete' }),
      cancelLabel: intl.formatMessage({ id: 'common.cancel' }),
      destructive: true
    })
    if (!ok) return
    setRemoving(true)
    try {
      await db.removeTournament(tournament.id)
      refresh()
      showToast(intl.formatMessage({ id: 'tournament.remove' }), 'info')
      navigate('/tournaments')
    } finally {
      setRemoving(false)
    }
  }

  const sourceUrl = safeExternalUrl(tournament?.sourceUrl)
  const uniqueSnapshots = snapshots.filter(
    (snapshot, index, all) =>
      all.findIndex(
        (candidate) =>
          candidate.round === snapshot.round &&
          candidate.isFinal === snapshot.isFinal &&
          candidate.snapshotType === snapshot.snapshotType
      ) === index
  )
  const snapshotPlayers = useMemo(
    () => (snapshotOpen ? db.getSnapshotPlayers(snapshotOpen.id) : []),
    [db, revision, snapshotOpen]
  )
  const eloRoster = useMemo(
    () =>
      players.map((player) => ({
        id: player.id,
        name: player.name,
        ratingUsed: player.ratingUsed,
        age: player.age
      })),
    [players]
  )
  const rosterByName = useMemo(() => new Map(players.map((player) => [normalizeName(player.name), player])), [players])
  const standingsEloChanges = useMemo(
    () =>
      computeCumulativeEloChanges(
        pairings,
        eloRoster,
        tournament?.currentRound && tournament.currentRound > 0 ? tournament.currentRound : null
      ),
    [pairings, eloRoster, tournament?.currentRound]
  )
  const snapshotEloChanges = useMemo(
    () =>
      computeCumulativeEloChanges(
        pairings,
        eloRoster,
        snapshotOpen ? (snapshotOpen.isFinal ? null : (snapshotOpen.round ?? null)) : 0
      ),
    [pairings, eloRoster, snapshotOpen]
  )
  const standingsPerformance = useMemo(
    () =>
      computeRoundPerformance(
        pairings,
        players,
        tournament?.currentRound && tournament.currentRound > 0 ? tournament.currentRound : null
      ),
    [pairings, players, tournament?.currentRound]
  )
  const snapshotPerformance = useMemo(
    () =>
      computeRoundPerformance(
        pairings,
        players,
        snapshotOpen ? (snapshotOpen.isFinal ? null : (snapshotOpen.round ?? null)) : 0
      ),
    [pairings, players, snapshotOpen]
  )
  const formatSignedElo = (value: number | null): string => {
    if (value === null) return '—'
    const rounded = roundRatingDelta(value)
    const magnitude = formatNumber(Math.abs(rounded), locale)
    if (rounded > 0) return `+${magnitude}`
    if (rounded < 0) return `−${magnitude}`
    return magnitude
  }
  const pairingEloFor = (pairing: TournamentPairing) => {
    const whiteRoster = rosterByName.get(normalizeName(pairing.whiteName))
    const blackRoster = rosterByName.get(normalizeName(pairing.blackName))
    return pairingEloInfo(pairing, {
      white: pairing.whiteRating ?? whiteRoster?.ratingUsed ?? null,
      black: pairing.blackRating ?? blackRoster?.ratingUsed ?? null,
      whiteAge: whiteRoster?.age ?? null,
      blackAge: blackRoster?.age ?? null
    })
  }
  const eloDeltaClass = (value: number | null) =>
    value === null || value === 0 ? 'elo-delta' : value > 0 ? 'elo-delta is-positive' : 'elo-delta is-negative'
  const pairingRounds = useMemo(
    () => [...new Set(pairings.map((pairing) => pairing.round))].sort((a, b) => b - a),
    [pairings]
  )
  const currentPairingRound =
    pairingRound !== null && pairingRounds.includes(pairingRound) ? pairingRound : (pairingRounds[0] ?? null)
  const currentPairings = useMemo(
    () =>
      currentPairingRound === null
        ? []
        : pairings
            .filter((pairing) => pairing.round === currentPairingRound)
            .sort((a, b) => (a.board ?? 9999) - (b.board ?? 9999)),
    [pairings, currentPairingRound]
  )
  const currentPendingPairingCount = useMemo(
    () => currentPairings.filter((pairing) => pairing.result === '*').length,
    [currentPairings]
  )

  const pairingsPager = usePagination(currentPairings, 25, `${tournament?.id ?? ''}:${currentPairingRound ?? ''}`)
  const sortedSnapshotPlayers = useMemo(
    () => [...snapshotPlayers].sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999)),
    [snapshotPlayers]
  )
  const snapshotPager = usePagination(sortedSnapshotPlayers, 25, snapshotOpen?.id ?? '')
  const snapshotTitle = snapshotOpen
    ? snapshotOpen.isFinal
      ? isEs
        ? 'Clasificación final'
        : 'Final standings'
      : snapshotOpen.round === 0
        ? isEs
          ? 'Lista inicial'
          : 'Starting list'
        : snapshotOpen.round !== null
          ? isEs
            ? `Ronda ${snapshotOpen.round}`
            : `Round ${snapshotOpen.round}`
          : isEs
            ? 'Corte del torneo'
            : 'Tournament snapshot'
    : ''

  if (initialLoading) {
    return (
      <div className="page">
        <LoadingState compact title={intl.formatMessage({ id: 'common.loading' })} />
      </div>
    )
  }

  if (!tournament) {
    return (
      <div className="page">
        <div className="empty-state">
          <h2>{intl.formatMessage({ id: 'tournaments.emptyTitle' })}</h2>
          <Link to="/tournaments" className="button button--primary">
            {intl.formatMessage({ id: 'common.back' })}
          </Link>
        </div>
      </div>
    )
  }

  const sourcePercent = sourceProgress
    ? sourceProgress.totalRounds > 0
      ? Math.min(100, Math.max(5, Math.round((sourceProgress.round / sourceProgress.totalRounds) * 100)))
      : sourceProgress.snapshots > 0
        ? 50
        : 10
    : 0
  const sourceElapsed = sourceProgress ? Math.max(0, (Date.now() - sourceProgress.startedAt) / 1000) : 0
  const sourceStageLabel = sourceProgress
    ? sourceProgress.round === 0
      ? isEs
        ? 'Descargando y guardando la lista inicial…'
        : 'Downloading and saving the starting list…'
      : isEs
        ? `Procesando ronda ${sourceProgress.round} de ${sourceProgress.totalRounds || '?'}…`
        : `Processing round ${sourceProgress.round} of ${sourceProgress.totalRounds || '?'}…`
    : ''

  return (
    <div className="page page--tournament">
      <SmartBackLink fallbackTo="/tournaments" fallbackLabel={intl.formatMessage({ id: 'nav.tournaments' })} />

      <header className="tournament-hero">
        <div className="tournament-hero__monogram">{tournament.federation ?? '♜'}</div>
        <div className="tournament-hero__body">
          <div className="title-row">
            <span className="kicker">{intl.formatMessage({ id: 'tournament.standings' })}</span>
            <span className={`snapshot-status ${tournament.isFinal ? 'is-final' : 'is-partial'}`}>
              {tournament.isFinal ? <CheckCircle2 size={12} /> : <Clock3 size={12} />}
              {intl.formatMessage({ id: tournament.isFinal ? 'tournament.final' : 'tournament.notFinal' })}
            </span>
            {tournament.isDemo ? (
              <span className="soft-badge">{intl.formatMessage({ id: 'tournament.demoBadge' })}</span>
            ) : null}
          </div>
          <h1>{tournament.name}</h1>
          <div className="meta-row">
            <span>{formatDate(tournament.dateText, locale)}</span>
            <span>{tournament.federation ?? '—'}</span>
            <span>{intl.formatMessage({ id: 'common.playersCount' }, { count: tournament.playersCount })}</span>
            {tournament.currentRound !== null && tournament.currentRound > 0 ? (
              <span>
                {intl.formatMessage({ id: 'analysis.round' })} {tournament.currentRound}
                {tournament.totalRounds ? ` / ${tournament.totalRounds}` : ''}
              </span>
            ) : null}
            {sourceUrl ? (
              <a href={sourceUrl} target="_blank" rel="noreferrer">
                {intl.formatMessage({ id: 'common.source' })} <ExternalLink size={13} />
              </a>
            ) : null}
          </div>
          {tournament.lastSourceUpdate && tournament.lastSourceUpdate.trim() !== tournament.dateText?.trim() ? (
            <p className="source-update">
              <Clock3 size={12} /> {tournament.lastSourceUpdate}
            </p>
          ) : null}
        </div>
        <div className="tournament-hero__actions">
          <button
            className="button button--primary button--sm"
            onClick={refreshTournamentFromSource}
            disabled={sourceUpdating || tournament.isDemo}
            title={
              tournament.isDemo
                ? isEs
                  ? 'Los torneos de demostración no tienen fuente Chess-Results'
                  : 'Demo tournaments have no Chess-Results source'
                : isEs
                  ? 'Descargar la última lista inicial y todas las rondas publicadas desde Chess-Results'
                  : 'Download the latest starting list and every published round from Chess-Results'
            }
          >
            {sourceUpdating ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
            {sourceUpdating ? (isEs ? 'Actualizando…' : 'Updating…') : isEs ? 'Actualizar torneo' : 'Update tournament'}
          </button>
          {sourceUpdating ? (
            <button className="button button--outline button--sm" onClick={() => sourceAbortRef.current?.abort()}>
              <Square size={13} />
              {isEs ? 'Detener' : 'Stop'}
            </button>
          ) : null}
          <button
            className={`button button--sm ${tournament.autoUpdate ? 'button--primary' : 'button--outline'}`}
            onClick={toggleAutoUpdate}
            disabled={autoBusy || sourceUpdating || tournament.isDemo}
            aria-pressed={tournament.autoUpdate}
            title={
              tournament.autoUpdate
                ? isEs
                  ? 'Actualización automática activada'
                  : 'Automatic updates enabled'
                : isEs
                  ? 'Activar actualización automática de este torneo'
                  : 'Enable automatic updates for this tournament'
            }
          >
            {autoBusy ? <LoaderCircle size={14} className="spin" /> : <Clock3 size={14} />}
            {tournament.autoUpdate ? (isEs ? 'Auto: activa' : 'Auto: on') : isEs ? 'Auto-actualizar' : 'Auto-update'}
          </button>
          <button
            className="icon-button"
            onClick={() => setUpdateOpen(true)}
            title={
              isEs ? 'Importar una nueva clasificación desde archivo Excel' : 'Import a new ranking from an Excel file'
            }
            aria-label={isEs ? 'Importar archivo' : 'Import file'}
          >
            <FileUp size={17} />
          </button>
          <button
            className="icon-button icon-button--danger"
            onClick={removeTournament}
            disabled={removing}
            title={intl.formatMessage({ id: 'tournament.remove' })}
          >
            {removing ? <LoaderCircle size={18} className="spin" /> : <Trash2 size={18} />}
          </button>
        </div>
      </header>

      {sourceProgress ? (
        <div className="fide-progress fide-progress--import" role="status" aria-live="polite">
          <div className="fide-progress__head">
            <span className="kicker">
              <LoaderCircle size={13} className="spin" />{' '}
              {isEs ? 'Actualizando desde Chess-Results' : 'Updating from Chess-Results'}
            </span>
            <strong>{sourcePercent}%</strong>
          </div>
          <div className="progress-track progress-track--thick">
            <span style={{ width: `${sourcePercent}%` }} />
          </div>
          <div className="fide-progress__meta">
            <strong>{sourceStageLabel}</strong>
            <span>
              {sourceProgress.snapshots} {isEs ? 'cortes' : 'snapshots'} · {sourceProgress.pairings}{' '}
              {isEs ? 'partidas' : 'games'} · {formatDuration(sourceElapsed)}
            </span>
          </div>
        </div>
      ) : null}

      {!tournament.isFinal ? (
        <div className="inline-alert inline-alert--warning tournament-partial">
          <Clock3 size={16} />
          <span>
            {tournament.currentRound !== null && tournament.currentRound > 0 && tournament.totalRounds
              ? intl.formatMessage(
                  { id: 'tournament.partialNotice' },
                  { round: tournament.currentRound, total: tournament.totalRounds }
                )
              : intl.formatMessage({ id: 'tournament.partialNoRound' })}
          </span>
        </div>
      ) : null}

      {hasImportedPointsBeforeStart ? (
        <div className="inline-alert inline-alert--warning tournament-partial">
          <Info size={16} />
          <span>
            {isEs
              ? 'El torneo aún no tiene rondas jugadas, pero el archivo importado ya incluye puntos en la columna Pts. No son puntos estimados por Rookmark.'
              : 'The tournament has no played rounds yet, but the imported file already includes points in the Pts column. They are not estimated by Rookmark.'}
          </span>
        </div>
      ) : null}

      {players.length >= 2 || hasPublishedPairings || hasRound1Simulator || uniqueSnapshots.length > 0 ? (
        <div className="tournament-nav-row">
          {players.length >= 2 || hasPublishedPairings || hasRound1Simulator ? (
            <nav className="dash-tabs" role="tablist" aria-label={tournament.name}>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'details'}
                className={cx('dash-tab', activeTab === 'details' && 'is-active')}
                onClick={() => setActiveTab('details')}
              >
                <Trophy size={15} /> {isEs ? 'Clasificación' : 'Standings'} ({players.length})
              </button>
              {hasPublishedPairings || hasRound1Simulator ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'rounds'}
                  className={cx('dash-tab', activeTab === 'rounds' && 'is-active')}
                  onClick={() => setActiveTab('rounds')}
                >
                  <Swords size={15} /> {isEs ? 'Emparejamientos' : 'Pairings'} (
                  {hasPublishedPairings ? pairings.length : r1Pairing ? r1Pairing.boards.length : 'R1'})
                </button>
              ) : null}
              {players.length >= 2 ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'prediction'}
                  className={cx('dash-tab', activeTab === 'prediction' && 'is-active')}
                  onClick={() => setActiveTab('prediction')}
                >
                  <TrendingUp size={15} /> {isEs ? 'Predicción IA' : 'AI Prediction'}
                </button>
              ) : null}
            </nav>
          ) : null}

          {uniqueSnapshots.length ? (
            <div
              className="tournament-nav-row__snapshots"
              title={isEs ? 'Haz clic en un corte para ver el listado.' : 'Click a snapshot to view its standings.'}
            >
              <span className="filter-label">{intl.formatMessage({ id: 'tournament.snapshots' })}</span>
              <div className="snapshot-chips">
                {uniqueSnapshots.map((snapshot) => (
                  <button
                    type="button"
                    className={`snapshot-chip ${snapshot.isFinal ? 'is-final' : snapshot.round === 0 ? 'is-starting' : ''}`}
                    key={snapshot.id}
                    title={snapshot.lastSourceUpdate ?? snapshot.importedAt}
                    onClick={() => setSnapshotOpen(snapshot)}
                  >
                    {snapshot.isFinal
                      ? intl.formatMessage({ id: 'tournament.final' })
                      : snapshot.round === 0
                        ? intl.formatMessage({ id: 'tournament.startingList' })
                        : snapshot.round !== null
                          ? intl.formatMessage({ id: 'import.roundSnapshot' }, { round: snapshot.round })
                          : intl.formatMessage({ id: 'common.unknown' })}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'rounds' && hasPublishedPairings && hasRound1Simulator ? (
        <div className="submode-toolbar">
          <div className="mode-switch" role="tablist" aria-label={isEs ? 'Vista de emparejamientos' : 'Pairings view'}>
            <button
              type="button"
              role="tab"
              aria-selected={effectivePairingsMode === 'published'}
              className={cx('mode-switch__btn', effectivePairingsMode === 'published' && 'is-active')}
              onClick={() => setPairingsSubMode('published')}
            >
              {isEs ? `Rondas publicadas (${pairings.length})` : `Published rounds (${pairings.length})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectivePairingsMode === 'r1'}
              className={cx('mode-switch__btn', effectivePairingsMode === 'r1' && 'is-active')}
              onClick={() => setPairingsSubMode('r1')}
            >
              {isEs ? 'Simulador Ronda 1 FIDE' : 'Round 1 FIDE simulator'}
              {r1Pairing ? ` (${r1Pairing.boards.length})` : ''}
            </button>
          </div>
        </div>
      ) : null}

      {activeTab === 'rounds' && hasRound1Simulator && effectivePairingsMode === 'r1' ? (
        <section className="coach-card" style={{ marginBottom: 18 }}>
          <div className="coach-card__head">
            <div>
              <h3>
                <Swords size={17} />{' '}
                {isEs ? 'Emparejamiento estimado Ronda 1 (Suizo FIDE)' : 'Estimated Round 1 Pairing (FIDE Swiss)'}
              </h3>
              <p className="muted chart-sub">
                {r1Pairing
                  ? isEs
                    ? `Calculado: ${formatDate(r1Pairing.calculatedAt, locale)} · Ritmo: ${r1Pairing.timeControl.toUpperCase()} · Mesa 1: ${r1Pairing.firstBoardColor === 'bottom' ? 'parte baja' : 'parte alta'} · ${r1Pairing.fideUpdatedCount} perfiles FIDE actualizados.`
                    : `Calculated: ${formatDate(r1Pairing.calculatedAt, locale)} · ${r1Pairing.timeControl.toUpperCase()} · Board 1: ${r1Pairing.firstBoardColor === 'bottom' ? 'bottom half' : 'top half'} · ${r1Pairing.fideUpdatedCount} FIDE profiles refreshed.`
                  : isEs
                    ? 'Actualiza el Elo FIDE al día de los jugadores y calcula los tableros de la Ronda 1 según reglas FIDE.'
                    : 'Fetch up-to-date FIDE ratings for all players and calculate Round 1 boards per FIDE Swiss rules.'}
              </p>
            </div>
            <div className="row-actions">
              <label className="follow-select-field">
                <span>{isEs ? 'Mesa 1' : 'Board 1'}</span>
                <select
                  value={r1ColorMode}
                  onChange={(event) => setR1ColorMode(event.target.value as 'top' | 'bottom')}
                  disabled={r1Busy}
                >
                  <option value="top">{isEs ? 'Parte alta con blancas' : 'Top half White'}</option>
                  <option value="bottom">{isEs ? 'Parte baja con blancas' : 'Bottom half White'}</option>
                </select>
              </label>
              <button
                type="button"
                className="button button--primary button--sm"
                onClick={handleCalculateRound1}
                disabled={r1Busy || players.length < 2}
              >
                {r1Busy ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
                {r1Busy && r1Progress
                  ? isEs
                    ? `Actualizando FIDE ${r1Progress.done}/${r1Progress.total}...`
                    : `Refreshing FIDE ${r1Progress.done}/${r1Progress.total}...`
                  : r1Pairing
                    ? isEs
                      ? 'Refrescar FIDE y recalcular'
                      : 'Refresh FIDE & recalculate'
                    : isEs
                      ? 'Calcular Ronda 1 (FIDE al día)'
                      : 'Calculate Round 1 (Live FIDE)'}
              </button>
            </div>
          </div>

          {r1Pairing && r1Pairing.boards.length > 0 ? (
            <>
              <div className="table-scroll">
                <table className="compare-table">
                  <thead>
                    <tr>
                      <th>{isEs ? 'Mesa' : 'Bd'}</th>
                      <th className="align-left">{isEs ? 'Blancas' : 'White'}</th>
                      <th>{isEs ? 'Elo' : 'Rtg'}</th>
                      <th className="align-left">{isEs ? 'Negras' : 'Black'}</th>
                      <th>{isEs ? 'Elo' : 'Rtg'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r1BoardsPager.pagedItems.map((b) => {
                      const hasPrimary = primaryFavoriteId === b.white.id || primaryFavoriteId === b.black.id
                      const hasFollowed = followed.has(b.white.id) || followed.has(b.black.id)
                      return (
                        <tr
                          key={b.board}
                          className={
                            hasPrimary ? 'is-primary-favorite-row' : hasFollowed ? 'is-followed-row' : undefined
                          }
                        >
                          <td>
                            <strong>{b.board}</strong>
                          </td>
                          <td className="align-left">
                            {primaryFavoriteId === b.white.id ? (
                              <span className="primary-fav-badge" style={{ marginRight: 6 }}>
                                ★
                              </span>
                            ) : followed.has(b.white.id) ? (
                              <Heart
                                size={12}
                                fill="currentColor"
                                style={{ marginRight: 5, color: 'var(--accent-strong)' }}
                              />
                            ) : null}
                            <strong>{b.white.name}</strong> <small className="muted">(#{b.white.seed})</small>
                          </td>
                          <td>{b.white.rating ?? '—'}</td>
                          <td className="align-left">
                            {primaryFavoriteId === b.black.id ? (
                              <span className="primary-fav-badge" style={{ marginRight: 6 }}>
                                ★
                              </span>
                            ) : followed.has(b.black.id) ? (
                              <Heart
                                size={12}
                                fill="currentColor"
                                style={{ marginRight: 5, color: 'var(--accent-strong)' }}
                              />
                            ) : null}
                            <strong>{b.black.name}</strong> <small className="muted">(#{b.black.seed})</small>
                          </td>
                          <td>{b.black.rating ?? '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {r1Pairing.byePlayer ? (
                <p className="muted" style={{ marginTop: 8, fontSize: 12.5 }}>
                  <strong>BYE:</strong> {r1Pairing.byePlayer.name} (#{r1Pairing.byePlayer.seed} ·{' '}
                  {r1Pairing.byePlayer.rating ?? '—'})
                </p>
              ) : null}
              <Pagination
                page={r1BoardsPager.page}
                totalPages={r1BoardsPager.totalPages}
                totalItems={r1BoardsPager.totalItems}
                pageSize={r1BoardsPager.pageSize}
                onPageChange={r1BoardsPager.setPage}
                onPageSizeChange={r1BoardsPager.setPageSize}
              />
            </>
          ) : null}
        </section>
      ) : null}

      {activeTab === 'prediction' && players.length >= 2 ? (
        <Suspense fallback={<LoadingState compact />}>
          <TournamentPredictionTab
            tournament={tournament}
            players={players}
            onSelectPlayer={(player) => setSelected(player)}
            onPlayersRefreshed={(fresh) => setPlayers(fresh)}
          />
        </Suspense>
      ) : null}

      {activeTab === 'rounds' && hasPublishedPairings && effectivePairingsMode === 'published' ? (
        <section className="standings-panel">
          <div className="standings-toolbar">
            <div className="snapshot-chips">
              {pairingRounds.map((roundValue) => (
                <button
                  key={roundValue}
                  type="button"
                  className={cx('snapshot-chip', roundValue === currentPairingRound && 'is-final')}
                  onClick={() => setPairingRound(roundValue)}
                >
                  {isEs ? `Ronda ${roundValue}` : `Round ${roundValue}`}
                </button>
              ))}
            </div>
            <span className="result-count">
              {currentPairings.length} {isEs ? 'partidas' : 'games'}
              {currentPendingPairingCount > 0
                ? ` · ${currentPendingPairingCount} ${isEs ? 'pendientes' : 'pending'}`
                : ''}
            </span>
          </div>
          <div className="table-scroll standings-table-wrap">
            <table className="standings-table">
              <thead>
                <tr>
                  <th>{isEs ? 'Tab.' : 'Board'}</th>
                  <th className="align-left">{isEs ? 'Blancas' : 'White'}</th>
                  <th>{isEs ? 'Resultado' : 'Result'}</th>
                  <th className="align-left">{isEs ? 'Negras' : 'Black'}</th>
                </tr>
              </thead>
              <tbody>
                {pairingsPager.pagedItems.map((pairing) => {
                  const eloInfo = pairingEloFor(pairing)
                  const pending = pairing.result === '*'
                  const whiteProjection = eloInfo.white.projection
                  const blackProjection = eloInfo.black.projection
                  return (
                    <tr key={pairing.id}>
                      <td>{pairing.board ?? '—'}</td>
                      <td className="align-left">
                        <span className="title-row" style={{ justifyContent: 'flex-start' }}>
                          {pairing.whiteTitle ? <span className="title-badge">{pairing.whiteTitle}</span> : null}
                          {pairing.whitePlayerId ? (
                            <Link to={`/following/${pairing.whitePlayerId}`}>
                              <strong>{pairing.whiteName}</strong>
                            </Link>
                          ) : (
                            <strong>{pairing.whiteName}</strong>
                          )}
                        </span>
                        <small className="muted">
                          {isEs ? 'Elo torneo' : 'Event Elo'} {formatNumber(pairing.whiteRating, locale)} ·{' '}
                          {formatScore(pairing.whitePoints)} pts
                          {eloInfo.white.actual !== null ? (
                            <>
                              {' '}
                              ·{' '}
                              <span
                                className={eloDeltaClass(eloInfo.white.actual)}
                                title={
                                  isEs
                                    ? `Cambio de Elo estimado (K=${eloInfo.white.projection?.k ?? 20}) para este resultado; no es el cambio oficial FIDE.`
                                    : `Estimated Elo change (K=${eloInfo.white.projection?.k ?? 20}) for this result; not the official FIDE change.`
                                }
                              >
                                {isEs ? 'ΔElo est.' : 'Est. ΔElo'} {formatSignedElo(eloInfo.white.actual)}
                              </span>
                            </>
                          ) : null}
                        </small>
                        {pending && whiteProjection ? (
                          <small className="pairing-elo-projection">
                            {isEs ? 'Elo si gana' : 'Elo if win'} {formatSignedElo(whiteProjection.win)} ·{' '}
                            {isEs ? 'tablas' : 'draw'} {formatSignedElo(whiteProjection.draw)} ·{' '}
                            {isEs ? 'pierde' : 'loss'} {formatSignedElo(whiteProjection.loss)}
                          </small>
                        ) : null}
                      </td>
                      <td>
                        <strong className={pending ? 'muted' : undefined}>
                          {pending ? (isEs ? 'Pendiente' : 'Pending') : pairing.result}
                        </strong>
                      </td>
                      <td className="align-left">
                        <span className="title-row" style={{ justifyContent: 'flex-start' }}>
                          {pairing.blackTitle ? <span className="title-badge">{pairing.blackTitle}</span> : null}
                          {pairing.blackPlayerId ? (
                            <Link to={`/following/${pairing.blackPlayerId}`}>
                              <strong>{pairing.blackName}</strong>
                            </Link>
                          ) : (
                            <strong>{pairing.blackName}</strong>
                          )}
                        </span>
                        <small className="muted">
                          {isEs ? 'Elo torneo' : 'Event Elo'} {formatNumber(pairing.blackRating, locale)} ·{' '}
                          {formatScore(pairing.blackPoints)} pts
                          {eloInfo.black.actual !== null ? (
                            <>
                              {' '}
                              ·{' '}
                              <span
                                className={eloDeltaClass(eloInfo.black.actual)}
                                title={
                                  isEs
                                    ? `Cambio de Elo estimado (K=${eloInfo.black.projection?.k ?? 20}) para este resultado; no es el cambio oficial FIDE.`
                                    : `Estimated Elo change (K=${eloInfo.black.projection?.k ?? 20}) for this result; not the official FIDE change.`
                                }
                              >
                                {isEs ? 'ΔElo est.' : 'Est. ΔElo'} {formatSignedElo(eloInfo.black.actual)}
                              </span>
                            </>
                          ) : null}
                        </small>
                        {pending && blackProjection ? (
                          <small className="pairing-elo-projection">
                            {isEs ? 'Elo si gana' : 'Elo if win'} {formatSignedElo(blackProjection.win)} ·{' '}
                            {isEs ? 'tablas' : 'draw'} {formatSignedElo(blackProjection.draw)} ·{' '}
                            {isEs ? 'pierde' : 'loss'} {formatSignedElo(blackProjection.loss)}
                          </small>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            page={pairingsPager.page}
            totalPages={pairingsPager.totalPages}
            totalItems={pairingsPager.totalItems}
            pageSize={pairingsPager.pageSize}
            onPageChange={pairingsPager.setPage}
            onPageSizeChange={pairingsPager.setPageSize}
          />
        </section>
      ) : null}

      {activeTab !== 'details' ? (
        <TournamentDataTools
          players={players}
          tournamentId={tournament.id}
          tournamentName={tournament.name}
          hiddenWhenIdle
        />
      ) : null}

      {activeTab === 'details' ? (
        <>
          <div className="tournament-utility-bar">
            <TournamentDataTools players={players} tournamentId={tournament.id} tournamentName={tournament.name} />
            <TournamentStatsPanel players={players} isEs={isEs} locale={locale} />
          </div>
          <div className={cx('tournament-layout', !showDesktopFilters && 'tournament-layout--no-filters')}>
            <PlayerFiltersPanel
              players={players}
              filters={filters}
              onChange={setFilters}
              mobileOpen={mobileFilters}
              onCloseMobile={() => setMobileFilters(false)}
            />

            <section className="standings-panel">
              <div className="standings-toolbar">
                <label className="search-field search-field--compact">
                  <Search size={17} />
                  <input
                    value={filters.query}
                    onChange={(event) => setFilters({ ...filters, query: event.target.value })}
                    placeholder={intl.formatMessage({ id: 'common.search' })}
                  />
                </label>
                <button
                  type="button"
                  className="button button--outline button--sm desktop-filter-toggle"
                  aria-expanded={showDesktopFilters}
                  onClick={() => setShowDesktopFilters((v) => !v)}
                >
                  <SlidersHorizontal size={15} />
                  {intl.formatMessage({ id: 'common.filters' })}
                  {activeFilterCount > 0 ? <span className="soft-badge">{activeFilterCount}</span> : null}
                  <ChevronDown size={14} />
                </button>
                <span className="result-count">
                  {intl.formatMessage({ id: 'common.playersCount' }, { count: filtered.length })}
                </span>
                <button className="button button--outline filter-trigger" onClick={() => setMobileFilters(true)}>
                  <SlidersHorizontal size={16} />
                  {intl.formatMessage({ id: 'common.filters' })}
                  {activeFilterCount > 0 ? <span className="soft-badge">{activeFilterCount}</span> : null}
                </button>
              </div>

              {sorted.length ? (
                <>
                  <div className="table-scroll standings-table-wrap">
                    <table className="standings-table">
                      <thead>
                        <tr>
                          <th>
                            <button
                              className={sortKey === 'rank' ? 'is-sorted' : undefined}
                              onClick={() => toggleSort('rank')}
                            >
                              {intl.formatMessage({ id: 'tournament.rank' })} {renderSortIcon('rank')}
                            </button>
                          </th>
                          <th className="align-left">
                            <button
                              className={sortKey === 'name' ? 'is-sorted' : undefined}
                              onClick={() => toggleSort('name')}
                            >
                              {intl.formatMessage({ id: 'common.player' })} {renderSortIcon('name')}
                            </button>
                          </th>
                          <th>{intl.formatMessage({ id: 'common.federation' })}</th>
                          <th>
                            <button
                              className={sortKey === 'age' ? 'is-sorted' : undefined}
                              onClick={() => toggleSort('age')}
                            >
                              {intl.formatMessage({ id: 'tournament.age' })} {renderSortIcon('age')}
                            </button>
                          </th>
                          <th>
                            <button
                              className={sortKey === 'rating' ? 'is-sorted' : undefined}
                              onClick={() => toggleSort('rating')}
                              title={
                                isEs
                                  ? 'Elo real con el que compitió en el torneo. El Elo FIDE oficial aparece en la columna siguiente.'
                                  : 'Real Elo used in the tournament. Official FIDE Elo is shown in the next column.'
                              }
                            >
                              {intl.formatMessage({ id: 'tournament.rating' })} {renderSortIcon('rating')}
                            </button>
                          </th>
                          <th className="standings-col--secondary">
                            <button
                              className={sortKey === 'fide' ? 'is-sorted' : undefined}
                              onClick={() => toggleSort('fide')}
                            >
                              {intl.formatMessage({ id: 'tournament.eloFide' })} {renderSortIcon('fide')}
                            </button>
                          </th>
                          <th className="standings-col--secondary">
                            <button
                              className={sortKey === 'national' ? 'is-sorted' : undefined}
                              onClick={() => toggleSort('national')}
                            >
                              {intl.formatMessage({ id: 'tournament.eloNational' })} {renderSortIcon('national')}
                            </button>
                          </th>
                          <th
                            title={isEs ? 'Puntos reales importados del torneo' : 'Actual imported tournament points'}
                          >
                            <button
                              className={sortKey === 'points' ? 'is-sorted' : undefined}
                              onClick={() => toggleSort('points')}
                            >
                              {intl.formatMessage({ id: 'tournament.points' })} {renderSortIcon('points')}
                            </button>
                          </th>
                          <th
                            title={
                              isEs
                                ? 'Cambio de Elo estimado a partir de los resultados de los emparejamientos importados (K según Elo/edad). No es el cambio oficial FIDE.'
                                : 'Estimated Elo change from imported pairing results (K based on rating/age). Not the official FIDE change.'
                            }
                          >
                            {isEs ? 'ΔElo est.' : 'Est. ΔElo'}
                          </th>
                          <th>{intl.formatMessage({ id: 'tournament.performance' })}</th>
                          <th>
                            <span className="sr-only">{intl.formatMessage({ id: 'player.follow' })}</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {standingsPager.pagedItems.map((player) => {
                          const isFollowing = followed.has(player.id)
                          const isPrimary = primaryFavoriteId === player.id
                          const eloDelta = eloChangeForPlayer(standingsEloChanges, player)
                          const performance = player.performance ?? performanceForPlayer(standingsPerformance, player)
                          return (
                            <tr
                              key={player.id}
                              className={
                                isPrimary ? 'is-primary-favorite-row' : isFollowing ? 'is-followed-row' : undefined
                              }
                            >
                              <td>
                                <span className={player.rank && player.rank <= 3 ? 'rank-medal' : 'rank-number'}>
                                  {player.rank ?? '—'}
                                </span>
                              </td>
                              <td className="align-left">
                                <button className="player-cell" onClick={() => setSelected(player)}>
                                  {isPrimary ? <span className="primary-fav-badge">★</span> : null}
                                  {player.title ? <span className="title-badge">{player.title}</span> : null}
                                  <span>
                                    <strong>{player.name}</strong>
                                    {player.club ? (
                                      <small>
                                        <MapPin size={11} /> {player.club}
                                      </small>
                                    ) : null}
                                  </span>
                                </button>
                              </td>
                              <td>
                                <span className="fed-badge">
                                  <FederationFlag code={player.federation} />
                                </span>
                              </td>
                              <td>
                                {player.age !== null ? (
                                  <span className="age-pill">
                                    {player.age} · {ageGroupLabel(ageGroupFromAge(player.age), isEs)}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td>{formatNumber(player.ratingUsed, locale)}</td>
                              <td className="standings-col--secondary">{formatNumber(player.fideRating, locale)}</td>
                              <td className="standings-col--secondary">
                                {formatNumber(player.nationalRating, locale)}
                              </td>
                              <td>
                                <strong>{formatScore(player.points)}</strong>
                              </td>
                              <td>
                                <span className={eloDeltaClass(eloDelta)}>{formatSignedElo(eloDelta)}</span>
                              </td>
                              <td>{formatNumber(performance, locale)}</td>
                              <td>
                                <button
                                  className={`follow-button ${isFollowing ? 'is-following' : ''}`}
                                  onClick={() => toggleFollow(player.id)}
                                  aria-label={intl.formatMessage({
                                    id: isFollowing ? 'player.following' : 'player.follow'
                                  })}
                                >
                                  <Heart size={16} fill={isFollowing ? 'currentColor' : 'none'} />
                                </button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="mobile-player-list">
                    {standingsPager.pagedItems.map((player) => {
                      const isFollowing = followed.has(player.id)
                      const isPrimary = primaryFavoriteId === player.id
                      const eloDelta = eloChangeForPlayer(standingsEloChanges, player)
                      return (
                        <article
                          className={`mobile-player-card ${isPrimary ? 'is-primary-favorite-row' : isFollowing ? 'is-followed-row' : ''}`}
                          key={player.id}
                        >
                          <button className="player-cell" onClick={() => setSelected(player)}>
                            <span className={player.rank && player.rank <= 3 ? 'rank-medal' : 'rank-number'}>
                              {player.rank ?? '—'}
                            </span>
                            <span>
                              <span className="title-row">
                                {isPrimary ? <span className="primary-fav-badge">★</span> : null}
                                {player.title ? <span className="title-badge">{player.title}</span> : null}
                                <strong>{player.name}</strong>
                              </span>
                              <small>
                                {player.federation ?? '—'} · {intl.formatMessage({ id: 'tournament.points' })}{' '}
                                {formatScore(player.points)}
                              </small>
                            </span>
                          </button>
                          <div className="mobile-player-card__stats">
                            <span>
                              {intl.formatMessage({ id: 'tournament.rating' })}{' '}
                              <strong>{formatNumber(player.ratingUsed, locale)}</strong>
                            </span>
                            <span>
                              {intl.formatMessage({ id: 'tournament.eloFide' })}{' '}
                              <strong>{formatNumber(player.fideRating, locale)}</strong>
                            </span>
                            <span>
                              {intl.formatMessage({ id: 'tournament.age' })}{' '}
                              <strong>
                                {player.age !== null
                                  ? `${player.age} · ${ageGroupLabel(ageGroupFromAge(player.age), isEs)}`
                                  : '—'}
                              </strong>
                            </span>
                            {eloDelta !== null ? (
                              <span>
                                {isEs ? 'ΔElo est.' : 'Est. ΔElo'}{' '}
                                <strong className={eloDeltaClass(eloDelta)}>{formatSignedElo(eloDelta)}</strong>
                              </span>
                            ) : null}
                          </div>
                          <button
                            className={`follow-button ${isFollowing ? 'is-following' : ''}`}
                            onClick={() => toggleFollow(player.id)}
                            aria-label={intl.formatMessage({ id: isFollowing ? 'player.following' : 'player.follow' })}
                          >
                            <Heart size={17} fill={isFollowing ? 'currentColor' : 'none'} />
                          </button>
                        </article>
                      )
                    })}
                  </div>
                  <Pagination
                    page={standingsPager.page}
                    totalPages={standingsPager.totalPages}
                    totalItems={standingsPager.totalItems}
                    pageSize={standingsPager.pageSize}
                    onPageChange={standingsPager.setPage}
                    onPageSizeChange={standingsPager.setPageSize}
                  />
                  <p className="rating-legend rating-legend--foot">
                    {isEs ? (
                      <>
                        <strong>Elo real</strong> es el que usó en el torneo (FIDE, nacional o estimado por la
                        organización) · <strong>Elo FIDE</strong> es el oficial de la FIDE.
                      </>
                    ) : (
                      <>
                        <strong>Real Elo</strong> is the one used in the tournament (FIDE, national, or organizer
                        estimate) · <strong>FIDE Elo</strong> is the official FIDE rating.
                      </>
                    )}
                  </p>
                </>
              ) : (
                <div className="empty-state empty-state--compact">
                  <Trophy size={26} />
                  <p>{intl.formatMessage({ id: 'tournament.noResults' })}</p>
                  <button className="text-button" onClick={() => setFilters(EMPTY_FILTERS)}>
                    {intl.formatMessage({ id: 'common.clear' })}
                  </button>
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}

      <Modal
        open={Boolean(snapshotOpen)}
        title={snapshotTitle}
        onClose={() => setSnapshotOpen(null)}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
        wide
      >
        {snapshotPlayers.length ? (
          <>
            <div className="table-scroll standings-table-wrap">
              <table className="standings-table">
                <thead>
                  <tr>
                    <th>{isEs ? 'Puesto' : 'Rank'}</th>
                    <th className="align-left">{isEs ? 'Jugador' : 'Player'}</th>
                    <th>{isEs ? 'ID FIDE' : 'FIDE ID'}</th>
                    <th>{isEs ? 'Fed' : 'Fed'}</th>
                    <th>{intl.formatMessage({ id: 'tournament.rating' })}</th>
                    <th>{isEs ? 'Elo FIDE' : 'FIDE Elo'}</th>
                    <th>{isEs ? 'Pts' : 'Pts'}</th>
                    <th
                      title={
                        isEs
                          ? 'Cambio de Elo estimado acumulado hasta este corte (solo partidas con resultado).'
                          : 'Estimated cumulative Elo change through this snapshot (completed games only).'
                      }
                    >
                      {isEs ? 'ΔElo est.' : 'Est. ΔElo'}
                    </th>
                    <th>{isEs ? 'Perf.' : 'Perf.'}</th>
                    <th>{isEs ? 'Tab.' : 'Board'}</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshotPager.pagedItems.map((player, index) => {
                    const eloDelta = eloChangeForPlayer(snapshotEloChanges, { name: player.name })
                    const performance =
                      player.performance ??
                      performanceForPlayer(snapshotPerformance, {
                        id: playerId(player.fideId, player.name, player.federation, player.birthYear),
                        name: player.name
                      })
                    return (
                      <tr key={`${player.name}-${player.fideId ?? index}`}>
                        <td>{player.rank ?? '—'}</td>
                        <td className="align-left">
                          <span className="title-row" style={{ justifyContent: 'flex-start' }}>
                            {player.title ? <span className="title-badge">{player.title}</span> : null}
                            <strong>{player.name}</strong>
                          </span>
                        </td>
                        <td>{player.fideId ?? '—'}</td>
                        <td>
                          <span className="fed-badge">
                            <FederationFlag code={player.federation} />
                          </span>
                        </td>
                        <td>{formatNumber(player.ratingUsed, locale)}</td>
                        <td>{formatNumber(player.fideRating, locale)}</td>
                        <td>{formatScore(player.points)}</td>
                        <td>
                          <span className={eloDeltaClass(eloDelta)}>{formatSignedElo(eloDelta)}</span>
                        </td>
                        <td>{formatNumber(performance, locale)}</td>
                        <td>{player.board ?? '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={snapshotPager.page}
              totalPages={snapshotPager.totalPages}
              totalItems={snapshotPager.totalItems}
              pageSize={snapshotPager.pageSize}
              onPageChange={snapshotPager.setPage}
              onPageSizeChange={snapshotPager.setPageSize}
            />
          </>
        ) : (
          <div className="empty-state empty-state--compact">
            <Clock3 size={26} />
            <p>
              {isEs
                ? 'Este corte no tiene listado guardado. Vuelve a actualizar el torneo para guardar la lista inicial y cada ronda.'
                : 'This snapshot has no stored standings yet. Update the tournament again to save the starting list and every round.'}
            </p>
          </div>
        )}
      </Modal>

      <PlayerDrawer
        player={selected}
        followed={selected ? followed.has(selected.id) : false}
        onClose={() => setSelected(null)}
        onToggleFollow={toggleFollow}
      />
      <ImportDialog open={updateOpen} onClose={() => setUpdateOpen(false)} />
    </div>
  )
}
