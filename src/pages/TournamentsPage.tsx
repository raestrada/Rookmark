import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Plus, Search, Sparkles } from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { seedDemoData } from '../db/demo'
import type { Tournament } from '../types'
import { formatDate } from '../lib/utils'
import { ImportDialog } from '../components/ImportDialog'

export function TournamentsPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [params, setParams] = useSearchParams()
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [query, setQuery] = useState('')
  const [importOpen, setImportOpen] = useState(params.get('import') === '1')
  const [seeding, setSeeding] = useState(false)

  useEffect(() => {
    setTournaments(db.listTournaments())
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

  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    if (!normalized) return tournaments
    return tournaments.filter((tournament) =>
      `${tournament.name} ${tournament.federation ?? ''} ${tournament.dateText ?? ''}`.toLocaleLowerCase().includes(normalized)
    )
  }, [tournaments, query])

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

      {filtered.length ? (
        <div className="card-grid">
          {filtered.map((tournament) => (
            <Link to={`/tournament/${tournament.id}`} className="tournament-card" key={tournament.id}>
              <div className="tournament-card__top">
                <div className="fed-monogram fed-monogram--large">{tournament.federation ?? '♜'}</div>
                <div className="title-row">
                  <span className={`snapshot-status ${tournament.isFinal ? 'is-final' : 'is-partial'}`}>
                    {intl.formatMessage({ id: tournament.isFinal ? 'tournament.final' : 'tournament.notFinal' })}
                  </span>
                  {tournament.isDemo ? <span className="soft-badge">{intl.formatMessage({ id: 'tournament.demoBadge' })}</span> : null}
                </div>
              </div>
              <div>
                <h2>{tournament.name}</h2>
                <p>{formatDate(tournament.dateText, locale)}</p>
              </div>
              <div className="tournament-card__foot">
                <span>
                  {intl.formatMessage({ id: 'common.playersCount' }, { count: tournament.playersCount })}
                  {tournament.currentRound !== null && tournament.currentRound > 0
                    ? ` · ${intl.formatMessage({ id: 'analysis.round' })} ${tournament.currentRound}${tournament.totalRounds ? `/${tournament.totalRounds}` : ''}`
                    : ''}
                </span>
                <ArrowRight size={17} />
              </div>
            </Link>
          ))}
        </div>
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
