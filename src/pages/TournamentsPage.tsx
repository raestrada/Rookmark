import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Clock3,
  Globe,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useActivity } from '../contexts/ActivityContext'
import type { FollowedPlayer, Tournament } from '../types'
import { cx, formatDate, normalizeName } from '../lib/utils'
import { ImportDialog } from '../components/ImportDialog'
import { FideTournamentImportDialog } from '../components/FideTournamentImportDialog'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { Pagination, usePagination } from '../components/Pagination'
import { chessResultsTnrFromTournament, updateTournamentFromChessResults } from '../lib/tournamentUpdates'

type TournamentSortKey = 'date' | 'name' | 'players' | 'round' | 'status'

function parseTournamentDateTs(raw: string | null | undefined, yearFallback: number | null): number {
  if (raw) {
    const iso = raw.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
    if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime()
    const dmy = raw.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/)
    if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])).getTime()
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  if (yearFallback) return new Date(yearFallback, 0, 1).getTime()
  return 0
}

export function TournamentsPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const { beginActivity, updateActivity, endActivity } = useActivity()
  const [params, setParams] = useSearchParams()
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [favFilter, setFavFilter] = useState<FavoriteFilterValue>('all')
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<TournamentSortKey>('date')
  const [sortAsc, setSortAsc] = useState(false)
  const [importOpen, setImportOpen] = useState(params.get('import') === '1')
  const [fideOpen, setFideOpen] = useState(false)
  const [seeding, setSeeding] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [updating, setUpdating] = useState(false)
  const [updatingScope, setUpdatingScope] = useState<'selected' | 'all' | 'auto' | null>(null)
  const [updateProgress, setUpdateProgress] = useState<{
    index: number
    total: number
    name: string
    round: number
    totalRounds: number
    snapshots: number
    pairings: number
    failures: number
  } | null>(null)
  const updateAbortRef = useRef<AbortController | null>(null)
  const autoRunRef = useRef(false)

  useEffect(() => {
    setTournaments(db.listTournaments())
    setFollowing(db.listFollowing())
  }, [db, revision])

  useEffect(() => {
    setImportOpen(params.get('import') === '1')
  }, [params])

  useEffect(() => {
    return () => updateAbortRef.current?.abort()
  }, [])

  const closeImport = () => {
    setImportOpen(false)
    if (params.has('import')) {
      const next = new URLSearchParams(params)
      next.delete('import')
      setParams(next, { replace: true })
    }
  }

  const allowedIds = useMemo(() => {
    if (favFilter === 'all') return null
    if (favFilter === 'followed') return db.tournamentIdsForFollowed()
    return db.tournamentIdsForPlayer(favFilter)
  }, [db, favFilter, revision])

  const filtered = useMemo(() => {
    const normalizedQuery = normalizeName(query).replace(/\bsub\s+0?(\d+)\b/g, 'sub$1')
    const expandAlias = (text: string) =>
      text.replace(/\bsub\s*-?\s*0?(\d+)\b/g, '$& sub$1 u$1 u0$1').replace(/\bu0?(\d+)f?\b/g, '$& u$1 u0$1 sub$1')
    const queryTokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : []
    return tournaments.filter((tournament) => {
      if (allowedIds && !allowedIds.has(tournament.id)) return false
      if (!queryTokens.length) return true
      const haystack = expandAlias(
        normalizeName(
          `${tournament.name} ${tournament.federation ?? ''} ${tournament.dateText ?? ''} ${tournament.year ?? ''}`
        )
      )
      return queryTokens.every((token) => haystack.includes(token))
    })
  }, [tournaments, query, allowedIds])

  const sorted = useMemo(() => {
    const dir = sortAsc ? 1 : -1
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case 'name':
          return dir * a.name.localeCompare(b.name)
        case 'players':
          return dir * (a.playersCount - b.playersCount)
        case 'round':
          return dir * ((a.currentRound ?? -1) - (b.currentRound ?? -1))
        case 'status':
          return dir * (Number(a.isFinal) - Number(b.isFinal))
        case 'date':
        default: {
          const diff = parseTournamentDateTs(a.dateText, a.year) - parseTournamentDateTs(b.dateText, b.year)
          return diff !== 0 ? dir * diff : a.name.localeCompare(b.name)
        }
      }
    })
  }, [filtered, sortKey, sortAsc])

  const toggleSort = (key: TournamentSortKey) => {
    if (sortKey === key) setSortAsc((v) => !v)
    else {
      setSortKey(key)
      setSortAsc(key === 'name')
    }
  }

  const renderSortIcon = (key: TournamentSortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={11} className="sort-icon sort-icon--idle" aria-hidden="true" />
    return sortAsc ? (
      <ArrowUp size={11} className="sort-icon" aria-hidden="true" />
    ) : (
      <ArrowDown size={11} className="sort-icon" aria-hidden="true" />
    )
  }

  const pager = usePagination(sorted, 12, `${favFilter}:${query}:${sortKey}:${sortAsc}`)
  const selectedTournaments = useMemo(
    () => tournaments.filter((tournament) => selectedIds.has(tournament.id)),
    [tournaments, selectedIds]
  )
  const missingTnrCount = useMemo(
    () => filtered.filter((tournament) => !chessResultsTnrFromTournament(tournament)).length,
    [filtered]
  )
  const pageSelectable = pager.pagedItems
  const allPageSelected =
    pageSelectable.length > 0 && pageSelectable.every((tournament) => selectedIds.has(tournament.id))

  const toggleSelected = (id: string) => {
    if (updating) return
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const togglePageSelection = () => {
    if (updating) return
    setSelectedIds((current) => {
      const next = new Set(current)
      if (allPageSelected) pageSelectable.forEach((tournament) => next.delete(tournament.id))
      else pageSelectable.forEach((tournament) => next.add(tournament.id))
      return next
    })
  }

  const runUpdate = async (targets: Tournament[], scope: 'selected' | 'all' | 'auto') => {
    if (updating || !targets.length) return
    const lookupCount = targets.filter((tournament) => !chessResultsTnrFromTournament(tournament)).length
    if (scope === 'all') {
      const ok = await confirm({
        title: isEs ? 'Actualizar todos los torneos' : 'Update all tournaments',
        message: isEs
          ? `¿Actualizar ${targets.length} torneos y descargar las rondas publicadas de cada uno? Puede tardar varios minutos.${lookupCount ? ` ${lookupCount} se buscarán por nombre en Chess-Results.` : ''}`
          : `Update ${targets.length} tournaments and download every published round? This can take several minutes.${lookupCount ? ` ${lookupCount} will be looked up by name on Chess-Results.` : ''}`,
        confirmLabel: isEs ? 'Actualizar' : 'Update',
        cancelLabel: intl.formatMessage({ id: 'common.cancel' })
      })
      if (!ok) return
    }

    const controller = new AbortController()
    updateAbortRef.current = controller
    setUpdating(true)
    setUpdatingScope(scope)
    const actId = 'tournaments-sync'
    beginActivity(actId, {
      label: isEs ? 'Actualizando Chess-Results' : 'Updating Chess-Results',
      detail: `1 / ${targets.length} · ${targets[0].name}`,
      percent: 0,
      onCancel: () => controller.abort()
    })
    setUpdateProgress({
      index: 1,
      total: targets.length,
      name: targets[0].name,
      round: 0,
      totalRounds: targets[0].totalRounds ?? 0,
      snapshots: 0,
      pairings: 0,
      failures: 0
    })
    let snapshots = 0
    let pairings = 0
    let failures = 0
    let processed = 0

    try {
      for (let index = 0; index < targets.length; index += 1) {
        if (controller.signal.aborted) break
        const target = targets[index]
        setUpdateProgress({
          index: index + 1,
          total: targets.length,
          name: target.name,
          round: 0,
          totalRounds: target.totalRounds ?? 0,
          snapshots,
          pairings,
          failures
        })
        try {
          const result = await updateTournamentFromChessResults(db, target, {
            signal: controller.signal,
            onProgress: (progress) => {
              setUpdateProgress({
                index: index + 1,
                total: targets.length,
                name: target.name,
                round: progress.round,
                totalRounds: progress.totalRounds,
                snapshots: snapshots + progress.snapshots,
                pairings: pairings + progress.pairings,
                failures
              })
              updateActivity(actId, {
                detail: `${index + 1}/${targets.length} · ${target.name} (R${progress.round})`,
                percent: Math.round(
                  ((index + (progress.totalRounds ? progress.round / progress.totalRounds : 0.5)) /
                    Math.max(1, targets.length)) *
                    100
                )
              })
            }
          })
          snapshots += result.snapshots
          pairings += result.pairings
          if (result.errors.length) failures += 1
          processed += 1
        } catch (reason) {
          if (controller.signal.aborted) break
          failures += 1
          console.error(reason)
        }
        if (index < targets.length - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 650))
        }
      }
      refresh()
      const prefix = scope === 'auto' ? (isEs ? 'Actualización automática: ' : 'Automatic update: ') : ''
      if (controller.signal.aborted) {
        showToast(
          isEs
            ? `${prefix}detenida · ${processed} torneos procesados, ${snapshots} cortes y ${pairings} partidas.`
            : `${prefix}stopped · ${processed} tournaments processed, ${snapshots} snapshots and ${pairings} games.`,
          'info'
        )
      } else {
        showToast(
          isEs
            ? `${prefix}${processed} torneos actualizados · ${snapshots} cortes · ${pairings} partidas${failures ? ` · ${failures} con problemas` : ''}.`
            : `${prefix}${processed} tournaments updated · ${snapshots} snapshots · ${pairings} games${failures ? ` · ${failures} with issues` : ''}.`,
          failures ? 'info' : 'success'
        )
      }
      if (scope !== 'auto') setSelectedIds(new Set())
    } finally {
      endActivity(actId)
      updateAbortRef.current = null
      setUpdating(false)
      setUpdatingScope(null)
      setUpdateProgress(null)
    }
  }

  const stopUpdate = () => {
    updateAbortRef.current?.abort()
  }

  const toggleAutoUpdate = async (tournament: Tournament) => {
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
    if (next && !updating) {
      const last = Date.parse(tournament.importedAt)
      if (!Number.isFinite(last) || Date.now() - last >= 60 * 60 * 1000) {
        // Handle later toggles in the same session even if the mount effect
        // already ran once.
        autoRunRef.current = true
        void runUpdate([tournament], 'auto')
      }
    }
  }

  useEffect(() => {
    if (autoRunRef.current || updating) return
    const due = tournaments.filter((tournament) => {
      if (!tournament.autoUpdate) return false
      const last = Date.parse(tournament.importedAt)
      return !Number.isFinite(last) || Date.now() - last >= 60 * 60 * 1000
    })
    if (!due.length) return
    autoRunRef.current = true
    void runUpdate(due, 'auto')
  }, [tournaments, updating])

  const seed = async () => {
    setSeeding(true)
    try {
      const { seedDemoData } = await import('../db/demo')
      await seedDemoData(db)
      refresh()
      showToast(intl.formatMessage({ id: 'import.demoLoaded' }), 'success')
    } finally {
      setSeeding(false)
    }
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <span className="kicker">Rookmark</span>
          <h1>{intl.formatMessage({ id: 'tournaments.title' })}</h1>
          <p>{intl.formatMessage({ id: 'tournaments.subtitle' })}</p>
        </div>
        <div className="row-actions">
          <button className="button button--outline" onClick={() => setFideOpen(true)}>
            <Globe size={18} />
            {isEs ? 'Buscar por FIDE ID' : 'Search by FIDE ID'}
          </button>
          <button className="button button--primary" onClick={() => setImportOpen(true)}>
            <Plus size={18} />
            {intl.formatMessage({ id: 'common.import' })}
          </button>
        </div>
      </header>

      <div className="toolbar">
        <label className="search-field">
          <Search size={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={intl.formatMessage({ id: 'tournaments.searchPlaceholder' })}
          />
        </label>
        <span className="result-count">
          {intl.formatMessage({ id: 'common.tournamentsCount' }, { count: filtered.length })}
        </span>
      </div>

      <PlayerFilterBar following={following} value={favFilter} onChange={setFavFilter} />

      {filtered.length ? (
        <section className="section-block tournament-index">
          <div className={cx('tournament-update-bar', selectedIds.size > 0 || updating ? 'is-expanded' : 'is-compact')}>
            <div className="tournament-update-bar__select">
              <label className="tournament-select-all">
                <input
                  type="checkbox"
                  checked={allPageSelected}
                  onChange={togglePageSelection}
                  disabled={updating || pageSelectable.length === 0}
                />
                <span>{isEs ? 'Seleccionar página' : 'Select page'}</span>
              </label>
              {selectedIds.size > 0 ? (
                <span className="tournament-update-count">
                  {isEs ? `${selectedIds.size} seleccionados` : `${selectedIds.size} selected`}
                  {missingTnrCount > 0 ? ` · ${missingTnrCount} ${isEs ? 'por nombre' : 'by name'}` : ''}
                </span>
              ) : null}
            </div>
            <div className="row-actions">
              {selectedIds.size > 0 ? (
                <button
                  type="button"
                  className="button button--primary button--sm"
                  onClick={() => runUpdate(selectedTournaments, 'selected')}
                  disabled={updating || selectedIds.size === 0}
                >
                  {updating ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
                  {isEs ? `Actualizar seleccionados (${selectedIds.size})` : `Update selected (${selectedIds.size})`}
                </button>
              ) : null}
              <button
                type="button"
                className="button button--outline button--sm"
                onClick={() => runUpdate(filtered, 'all')}
                disabled={updating || filtered.length === 0}
                title={
                  isEs
                    ? 'Actualiza todos los torneos del filtro actual, descargando la clasificación de cada ronda publicada'
                    : 'Update every tournament in the current filter, downloading each published round'
                }
              >
                <RefreshCw size={15} />
                {isEs ? `Actualizar todos (${filtered.length})` : `Update all (${filtered.length})`}
              </button>
              {selectedIds.size > 0 && !updating ? (
                <button
                  type="button"
                  className="button button--ghost button--sm"
                  onClick={() => setSelectedIds(new Set())}
                >
                  {isEs ? 'Limpiar' : 'Clear'}
                </button>
              ) : null}
              {updating ? (
                <button type="button" className="button button--outline button--sm" onClick={stopUpdate}>
                  <Square size={14} />
                  {isEs ? 'Detener' : 'Stop'}
                </button>
              ) : null}
            </div>
          </div>

          {updateProgress ? (
            <section className="batch-bar" style={{ marginBottom: '1rem' }}>
              <div className="batch-bar__info">
                <span className="kicker">
                  <RefreshCw size={13} /> Chess-Results
                </span>
                <strong>
                  {isEs
                    ? `Actualizando ${updateProgress.index} de ${updateProgress.total}: ${updateProgress.name}`
                    : `Updating ${updateProgress.index} of ${updateProgress.total}: ${updateProgress.name}`}
                  {updateProgress.totalRounds > 0
                    ? isEs
                      ? ` · Ronda ${updateProgress.round}/${updateProgress.totalRounds}`
                      : ` · Round ${updateProgress.round}/${updateProgress.totalRounds}`
                    : ''}
                </strong>
                <small>
                  {isEs
                    ? `${updateProgress.snapshots} cortes · ${updateProgress.pairings} partidas${updateProgress.failures ? ` · ${updateProgress.failures} con problemas` : ''}`
                    : `${updateProgress.snapshots} snapshots · ${updateProgress.pairings} games${updateProgress.failures ? ` · ${updateProgress.failures} with issues` : ''}`}
                </small>
                <div className="progress-track">
                  <span
                    style={{
                      width: `${Math.max(
                        3,
                        Math.min(
                          100,
                          ((updateProgress.index -
                            1 +
                            (updateProgress.totalRounds > 0 ? updateProgress.round / updateProgress.totalRounds : 0)) /
                            Math.max(1, updateProgress.total)) *
                            100
                        )
                      )}%`
                    }}
                  />
                </div>
              </div>
              <div className="batch-bar__controls">
                <button type="button" className="button button--outline" onClick={stopUpdate}>
                  <Square size={15} /> {isEs ? 'Detener' : 'Stop'}
                </button>
              </div>
            </section>
          ) : null}

          <div className="tournament-select-row tournament-select-row--head">
            <span className="tournament-select-spacer" aria-hidden="true" />
            <div className="tournament-index__head">
              <button
                type="button"
                className={sortKey === 'name' ? 'is-sorted' : undefined}
                onClick={() => toggleSort('name')}
              >
                {isEs ? 'Torneo' : 'Tournament'} {renderSortIcon('name')}
              </button>
              <button
                type="button"
                className={sortKey === 'date' ? 'is-sorted' : undefined}
                onClick={() => toggleSort('date')}
              >
                {isEs ? 'Fecha' : 'Date'} {renderSortIcon('date')}
              </button>
              <button
                type="button"
                className={sortKey === 'players' ? 'is-sorted' : undefined}
                onClick={() => toggleSort('players')}
              >
                {isEs ? 'Jugadores' : 'Players'} {renderSortIcon('players')}
              </button>
              <button
                type="button"
                className={sortKey === 'round' ? 'is-sorted' : undefined}
                onClick={() => toggleSort('round')}
              >
                {isEs ? 'Ronda' : 'Round'} {renderSortIcon('round')}
              </button>
              <button
                type="button"
                className={sortKey === 'status' ? 'is-sorted' : undefined}
                onClick={() => toggleSort('status')}
              >
                {isEs ? 'Estado' : 'Status'} {renderSortIcon('status')}
              </button>
              <span />
            </div>
            <span className="tournament-select-spacer tournament-select-spacer--action" aria-hidden="true" />
          </div>
          <div className="tournament-list">
            {pager.pagedItems.map((tournament) => {
              const round =
                tournament.currentRound !== null && tournament.currentRound > 0
                  ? `${tournament.currentRound}${tournament.totalRounds ? `/${tournament.totalRounds}` : ''}`
                  : '—'
              const tnr = chessResultsTnrFromTournament(tournament)
              return (
                <div className="tournament-select-row" key={tournament.id}>
                  <input
                    type="checkbox"
                    className="tournament-select-checkbox"
                    checked={selectedIds.has(tournament.id)}
                    onChange={() => toggleSelected(tournament.id)}
                    disabled={updating && updatingScope !== 'auto'}
                    aria-label={isEs ? `Seleccionar ${tournament.name}` : `Select ${tournament.name}`}
                    title={
                      tnr
                        ? isEs
                          ? 'Seleccionar para actualizar'
                          : 'Select for update'
                        : isEs
                          ? 'Sin enlace directo: se buscará por nombre en Chess-Results'
                          : 'No direct link: it will be looked up by name on Chess-Results'
                    }
                  />
                  <Link to={`/tournament/${tournament.id}`} className="tournament-row tournament-row--index">
                    <div className="tournament-row__main">
                      <div className="fed-monogram">{tournament.federation ?? '♜'}</div>
                      <div className="tournament-row__body">
                        <div className="title-row">
                          <strong>{tournament.name}</strong>
                          {tournament.isDemo ? (
                            <span className="soft-badge">{intl.formatMessage({ id: 'tournament.demoBadge' })}</span>
                          ) : null}
                          {tournament.snapshotsCount > 0 ? (
                            <span
                              className="soft-badge"
                              title={
                                isEs
                                  ? `${tournament.snapshotsCount} cortes importados`
                                  : `${tournament.snapshotsCount} imported snapshots`
                              }
                            >
                              {tournament.snapshotsCount} {isEs ? 'cortes' : 'snaps'}
                            </span>
                          ) : null}
                        </div>
                        <span className="tournament-row__mobile-meta">
                          {formatDate(tournament.dateText, locale)} ·{' '}
                          {intl.formatMessage({ id: 'common.playersCount' }, { count: tournament.playersCount })}
                          {tournament.currentRound !== null && tournament.currentRound > 0
                            ? ` · ${intl.formatMessage({ id: 'analysis.round' })} ${round}`
                            : ''}
                        </span>
                      </div>
                    </div>
                    <span className="tournament-index__date">{formatDate(tournament.dateText, locale)}</span>
                    <span className="tournament-index__players">{tournament.playersCount}</span>
                    <span className="tournament-index__round">{round}</span>
                    <span className="tournament-index__status">
                      <span className={`snapshot-status ${tournament.isFinal ? 'is-final' : 'is-partial'}`}>
                        {intl.formatMessage({ id: tournament.isFinal ? 'tournament.final' : 'tournament.notFinal' })}
                      </span>
                    </span>
                    <ArrowRight size={17} />
                  </Link>
                  <button
                    type="button"
                    className={`tournament-auto-button ${tournament.autoUpdate ? 'is-active' : ''}`}
                    onClick={() => toggleAutoUpdate(tournament)}
                    disabled={updating}
                    aria-pressed={tournament.autoUpdate}
                    aria-label={
                      tournament.autoUpdate
                        ? isEs
                          ? `Desactivar actualización automática de ${tournament.name}`
                          : `Disable automatic updates for ${tournament.name}`
                        : isEs
                          ? `Activar actualización automática de ${tournament.name}`
                          : `Enable automatic updates for ${tournament.name}`
                    }
                    title={
                      tournament.autoUpdate
                        ? isEs
                          ? 'Actualización automática activada'
                          : 'Automatic updates enabled'
                        : isEs
                          ? 'Activar actualización automática'
                          : 'Enable automatic updates'
                    }
                  >
                    <Clock3 size={13} />
                  </button>
                </div>
              )
            })}
          </div>
          <Pagination
            page={pager.page}
            totalPages={pager.totalPages}
            totalItems={pager.totalItems}
            pageSize={pager.pageSize}
            onPageChange={pager.setPage}
            onPageSizeChange={pager.setPageSize}
          />
        </section>
      ) : (
        <div className="empty-state">
          <div className="empty-state__icon">
            <Sparkles size={28} />
          </div>
          <h2>{intl.formatMessage({ id: 'tournaments.emptyTitle' })}</h2>
          <p>{intl.formatMessage({ id: 'tournaments.emptyCopy' })}</p>
          <div className="row-actions">
            <button className="button button--primary" onClick={() => setImportOpen(true)}>
              <Plus size={17} />
              {intl.formatMessage({ id: 'common.import' })}
            </button>
            <button className="button button--ghost" onClick={seed} disabled={seeding}>
              {seeding ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
              {seeding ? intl.formatMessage({ id: 'common.loading' }) : intl.formatMessage({ id: 'home.loadDemo' })}
            </button>
          </div>
        </div>
      )}

      <ImportDialog open={importOpen} onClose={closeImport} />
      <FideTournamentImportDialog open={fideOpen} onClose={() => setFideOpen(false)} />
    </div>
  )
}
