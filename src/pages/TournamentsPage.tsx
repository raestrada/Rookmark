import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, Globe, Plus, Search, Sparkles } from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { seedDemoData } from '../db/demo'
import type { FollowedPlayer, Tournament } from '../types'
import { formatDate, normalizeName } from '../lib/utils'
import { ImportDialog } from '../components/ImportDialog'
import { FideTournamentImportDialog } from '../components/FideTournamentImportDialog'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { Pagination, usePagination } from '../components/Pagination'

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

  useEffect(() => {
    setTournaments(db.listTournaments())
    setFollowing(db.listFollowing())
  }, [db, revision])

  useEffect(() => {
    setImportOpen(params.get('import') === '1')
  }, [params])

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
      text
        .replace(/\bsub\s*-?\s*0?(\d+)\b/g, '$& sub$1 u$1 u0$1')
        .replace(/\bu0?(\d+)f?\b/g, '$& u$1 u0$1 sub$1')
    const queryTokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : []
    return tournaments.filter((tournament) => {
      if (allowedIds && !allowedIds.has(tournament.id)) return false
      if (!queryTokens.length) return true
      const haystack = expandAlias(
        normalizeName(`${tournament.name} ${tournament.federation ?? ''} ${tournament.dateText ?? ''} ${tournament.year ?? ''}`)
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
    return sortAsc ? <ArrowUp size={11} className="sort-icon" aria-hidden="true" /> : <ArrowDown size={11} className="sort-icon" aria-hidden="true" />
  }

  const pager = usePagination(sorted, 12, `${favFilter}:${query}:${sortKey}:${sortAsc}`)

  const seed = async () => {
    setSeeding(true)
    try {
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
        <label className="sort-select">
          <span className="sr-only">{isEs ? 'Ordenar por' : 'Sort by'}</span>
          <select
            value={`${sortKey}:${sortAsc ? 'asc' : 'desc'}`}
            onChange={(e) => {
              const [k, d] = e.target.value.split(':') as [TournamentSortKey, 'asc' | 'desc']
              setSortKey(k)
              setSortAsc(d === 'asc')
            }}
            aria-label={isEs ? 'Ordenar torneos' : 'Sort tournaments'}
          >
            <option value="date:desc">{isEs ? 'Fecha (más reciente)' : 'Date (newest)'}</option>
            <option value="date:asc">{isEs ? 'Fecha (más antiguo)' : 'Date (oldest)'}</option>
            <option value="name:asc">{isEs ? 'Nombre (A–Z)' : 'Name (A–Z)'}</option>
            <option value="players:desc">{isEs ? 'Jugadores (mayor)' : 'Players (most)'}</option>
            <option value="status:desc">{isEs ? 'Estado (Final primero)' : 'Status (Final first)'}</option>
          </select>
        </label>
        <span className="result-count">
          {intl.formatMessage({ id: 'common.tournamentsCount' }, { count: filtered.length })}
        </span>
      </div>

      <PlayerFilterBar following={following} value={favFilter} onChange={setFavFilter} />

      {filtered.length ? (
        <section className="section-block tournament-index">
          <div className="tournament-index__head">
            <button type="button" className={sortKey === 'name' ? 'is-sorted' : undefined} onClick={() => toggleSort('name')}>
              {isEs ? 'Torneo' : 'Tournament'} {renderSortIcon('name')}
            </button>
            <button type="button" className={sortKey === 'date' ? 'is-sorted' : undefined} onClick={() => toggleSort('date')}>
              {isEs ? 'Fecha' : 'Date'} {renderSortIcon('date')}
            </button>
            <button type="button" className={sortKey === 'players' ? 'is-sorted' : undefined} onClick={() => toggleSort('players')}>
              {isEs ? 'Jugadores' : 'Players'} {renderSortIcon('players')}
            </button>
            <button type="button" className={sortKey === 'round' ? 'is-sorted' : undefined} onClick={() => toggleSort('round')}>
              {isEs ? 'Ronda' : 'Round'} {renderSortIcon('round')}
            </button>
            <button type="button" className={sortKey === 'status' ? 'is-sorted' : undefined} onClick={() => toggleSort('status')}>
              {isEs ? 'Estado' : 'Status'} {renderSortIcon('status')}
            </button>
            <span />
          </div>
          <div className="tournament-list">
            {pager.pagedItems.map((tournament) => {
              const round =
                tournament.currentRound !== null && tournament.currentRound > 0
                  ? `${tournament.currentRound}${tournament.totalRounds ? `/${tournament.totalRounds}` : ''}`
                  : '—'
              return (
                <Link to={`/tournament/${tournament.id}`} className="tournament-row tournament-row--index" key={tournament.id}>
                  <div className="tournament-row__main">
                    <div className="fed-monogram">{tournament.federation ?? '♜'}</div>
                    <div className="tournament-row__body">
                      <div className="title-row">
                        <strong>{tournament.name}</strong>
                        {tournament.isDemo ? (
                          <span className="soft-badge">{intl.formatMessage({ id: 'tournament.demoBadge' })}</span>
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
              {intl.formatMessage({ id: 'home.loadDemo' })}
            </button>
          </div>
        </div>
      )}

      <ImportDialog open={importOpen} onClose={closeImport} />
      <FideTournamentImportDialog open={fideOpen} onClose={() => setFideOpen(false)} />
    </div>
  )
}
