import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Plus, Search, Sparkles } from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { seedDemoData } from '../db/demo'
import type { FollowedPlayer, Tournament } from '../types'
import { formatDate } from '../lib/utils'
import { ImportDialog } from '../components/ImportDialog'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { Pagination, usePagination } from '../components/Pagination'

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
  const [importOpen, setImportOpen] = useState(params.get('import') === '1')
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
    const normalized = query.trim().toLocaleLowerCase()
    const expandAlias = (text: string) =>
      text
        .replace(/\bsub\s*-?\s*0?(\d+)\b/g, 'sub$1 u$1 u0$1')
        .replace(/\bu0?(\d+)f?\b/g, 'u$1 u0$1 sub$1')
    const queryTokens = normalized ? normalized.split(/\s+/).filter(Boolean) : []
    return tournaments.filter((tournament) => {
      if (allowedIds && !allowedIds.has(tournament.id)) return false
      if (!queryTokens.length) return true
      const haystack = expandAlias(
        `${tournament.name} ${tournament.federation ?? ''} ${tournament.dateText ?? ''}`.toLocaleLowerCase()
      )
      return queryTokens.every((token) => haystack.includes(token.replace(/^sub\s*-?\s*0?(\d+)$/, 'sub$1')))
    })
  }, [tournaments, query, allowedIds])

  const pager = usePagination(filtered, 25, `${favFilter}:${query}`)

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
        <button className="button button--primary" onClick={() => setImportOpen(true)}>
          <Plus size={18} />
          {intl.formatMessage({ id: 'common.import' })}
        </button>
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
          <div className="tournament-index__head" aria-hidden="true">
            <span>{isEs ? 'Torneo' : 'Tournament'}</span>
            <span>{isEs ? 'Fecha' : 'Date'}</span>
            <span>{isEs ? 'Jugadores' : 'Players'}</span>
            <span>{isEs ? 'Ronda' : 'Round'}</span>
            <span>{isEs ? 'Estado' : 'Status'}</span>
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
    </div>
  )
}
