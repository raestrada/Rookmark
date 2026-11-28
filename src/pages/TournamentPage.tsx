import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ExternalLink,
  Heart,
  MapPin,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Trophy
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { Tournament, TournamentPlayer } from '../types'
import { formatDate, formatNumber, formatScore, safeExternalUrl } from '../lib/utils'
import {
  EMPTY_FILTERS,
  PlayerFiltersPanel,
  filterPlayers
} from '../components/PlayerFiltersPanel'
import { PlayerDrawer } from '../components/PlayerDrawer'

type SortKey = 'rank' | 'name' | 'rating' | 'fide' | 'national' | 'age' | 'points'

export function TournamentPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const { id } = useParams()
  const navigate = useNavigate()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [tournament, setTournament] = useState<Tournament | null>(null)
  const [players, setPlayers] = useState<TournamentPlayer[]>([])
  const [followed, setFollowed] = useState<Set<string>>(new Set())
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [sortKey, setSortKey] = useState<SortKey>('rank')
  const [sortAsc, setSortAsc] = useState(true)
  const [mobileFilters, setMobileFilters] = useState(false)
  const [selected, setSelected] = useState<TournamentPlayer | null>(null)

  useEffect(() => {
    if (!id) return
    setTournament(db.getTournament(id))
    setPlayers(db.getTournamentPlayers(id))
    setFollowed(db.followedIds())
  }, [db, id, revision])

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
    return [...filtered].sort((a, b) => {
      const first = value(a)
      const second = value(b)
      const result = typeof first === 'string' ? first.localeCompare(String(second)) : Number(first) - Number(second)
      return sortAsc ? result : -result
    })
  }, [filtered, sortKey, sortAsc])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((value) => !value)
    else {
      setSortKey(key)
      setSortAsc(key === 'rank' || key === 'name' || key === 'age')
    }
  }

  const toggleFollow = async (playerId: string) => {
    await db.toggleFollow(playerId)
    setFollowed(db.followedIds())
    refresh()
  }

  const removeTournament = async () => {
    if (!tournament) return
    if (!window.confirm(intl.formatMessage({ id: 'tournament.removeConfirm' }))) return
    await db.removeTournament(tournament.id)
    refresh()
    showToast(intl.formatMessage({ id: 'tournament.remove' }), 'info')
    navigate('/tournaments')
  }

  const sourceUrl = safeExternalUrl(tournament?.sourceUrl)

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

  return (
    <div className="page">
      <Link to="/tournaments" className="back-link">
        <ArrowLeft size={16} />
        {intl.formatMessage({ id: 'nav.tournaments' })}
      </Link>

      <header className="tournament-hero">
        <div className="tournament-hero__monogram">{tournament.federation ?? '♜'}</div>
        <div className="tournament-hero__body">
          <div className="title-row">
            <span className="kicker">{intl.formatMessage({ id: 'tournament.standings' })}</span>
            {tournament.isDemo ? <span className="soft-badge">{intl.formatMessage({ id: 'tournament.demoBadge' })}</span> : null}
          </div>
          <h1>{tournament.name}</h1>
          <div className="meta-row">
            <span>{formatDate(tournament.dateText, locale)}</span>
            <span>{tournament.federation ?? '—'}</span>
            <span>{intl.formatMessage({ id: 'common.playersCount' }, { count: tournament.playersCount })}</span>
            {sourceUrl ? (
              <a href={sourceUrl} target="_blank" rel="noreferrer">
                {intl.formatMessage({ id: 'common.source' })} <ExternalLink size={13} />
              </a>
            ) : null}
          </div>
        </div>
        <button className="icon-button icon-button--danger" onClick={removeTournament} title={intl.formatMessage({ id: 'tournament.remove' })}>
          <Trash2 size={18} />
        </button>
      </header>

      <p className="data-notice">
        <Sparkles size={15} /> {intl.formatMessage({ id: 'tournament.dataNotice' })}
      </p>

      <div className="tournament-layout">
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
            <span className="result-count">
              {intl.formatMessage({ id: 'common.playersCount' }, { count: filtered.length })}
            </span>
            <button className="button button--outline filter-trigger" onClick={() => setMobileFilters(true)}>
              <SlidersHorizontal size={16} />
              {intl.formatMessage({ id: 'common.filters' })}
            </button>
            <label className="sort-select">
              <span className="sr-only">{intl.formatMessage({ id: 'tournament.rank' })}</span>
              <select
                value={sortKey}
                onChange={(event) => {
                  const key = event.target.value as SortKey
                  setSortKey(key)
                  setSortAsc(key === 'rank' || key === 'name' || key === 'age')
                }}
                aria-label={intl.formatMessage({ id: 'common.filters' })}
              >
                <option value="rank">{intl.formatMessage({ id: 'tournament.rank' })}</option>
                <option value="name">{intl.formatMessage({ id: 'common.player' })}</option>
                <option value="rating">{intl.formatMessage({ id: 'tournament.rating' })}</option>
                <option value="fide">{intl.formatMessage({ id: 'tournament.eloFide' })}</option>
                <option value="national">{intl.formatMessage({ id: 'tournament.eloNational' })}</option>
                <option value="age">{intl.formatMessage({ id: 'tournament.age' })}</option>
                <option value="points">{intl.formatMessage({ id: 'tournament.points' })}</option>
              </select>
            </label>
          </div>

          {sorted.length ? (
            <>
              <div className="table-scroll standings-table-wrap">
                <table className="standings-table">
                  <thead>
                    <tr>
                      <th>
                        <button onClick={() => toggleSort('rank')}>{intl.formatMessage({ id: 'tournament.rank' })}</button>
                      </th>
                      <th className="align-left">
                        <button onClick={() => toggleSort('name')}>{intl.formatMessage({ id: 'common.player' })}</button>
                      </th>
                      <th>{intl.formatMessage({ id: 'common.federation' })}</th>
                      <th>
                        <button onClick={() => toggleSort('age')}>{intl.formatMessage({ id: 'tournament.age' })}</button>
                      </th>
                      <th>
                        <button onClick={() => toggleSort('rating')}>{intl.formatMessage({ id: 'tournament.rating' })}</button>
                      </th>
                      <th>
                        <button onClick={() => toggleSort('fide')}>{intl.formatMessage({ id: 'tournament.eloFide' })}</button>
                      </th>
                      <th>
                        <button onClick={() => toggleSort('national')}>{intl.formatMessage({ id: 'tournament.eloNational' })}</button>
                      </th>
                      <th>
                        <button onClick={() => toggleSort('points')}>{intl.formatMessage({ id: 'tournament.points' })}</button>
                      </th>
                      <th>{intl.formatMessage({ id: 'tournament.performance' })}</th>
                      <th><span className="sr-only">{intl.formatMessage({ id: 'player.follow' })}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((player) => (
                      <tr key={player.id}>
                        <td>
                          <span className={player.rank && player.rank <= 3 ? 'rank-medal' : 'rank-number'}>{player.rank ?? '—'}</span>
                        </td>
                        <td className="align-left">
                          <button className="player-cell" onClick={() => setSelected(player)}>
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
                        <td><span className="fed-badge">{player.federation ?? '—'}</span></td>
                        <td>{player.age ?? '—'}</td>
                        <td>{formatNumber(player.ratingUsed, locale)}</td>
                        <td>{formatNumber(player.fideRating, locale)}</td>
                        <td>{formatNumber(player.nationalRating, locale)}</td>
                        <td><strong>{formatScore(player.points)}</strong></td>
                        <td>{formatNumber(player.performance, locale)}</td>
                        <td>
                          <button
                            className={`follow-button ${followed.has(player.id) ? 'is-following' : ''}`}
                            onClick={() => toggleFollow(player.id)}
                            aria-label={intl.formatMessage({ id: followed.has(player.id) ? 'player.following' : 'player.follow' })}
                          >
                            <Heart size={16} fill={followed.has(player.id) ? 'currentColor' : 'none'} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mobile-player-list">
                {sorted.map((player) => (
                  <article className="mobile-player-card" key={player.id}>
                    <button className="player-cell" onClick={() => setSelected(player)}>
                      <span className={player.rank && player.rank <= 3 ? 'rank-medal' : 'rank-number'}>{player.rank ?? '—'}</span>
                      <span>
                        <span className="title-row">
                          {player.title ? <span className="title-badge">{player.title}</span> : null}
                          <strong>{player.name}</strong>
                        </span>
                        <small>
                          {player.federation ?? '—'} · {intl.formatMessage({ id: 'tournament.points' })} {formatScore(player.points)}
                        </small>
                      </span>
                    </button>
                    <div className="mobile-player-card__stats">
                      <span>
                        {intl.formatMessage({ id: 'tournament.rating' })}{' '}
                        <strong>{formatNumber(player.ratingUsed ?? player.fideRating, locale)}</strong>
                      </span>
                      <span>
                        {intl.formatMessage({ id: 'tournament.age' })} <strong>{player.age ?? '—'}</strong>
                      </span>
                    </div>
                    <button
                      className={`follow-button ${followed.has(player.id) ? 'is-following' : ''}`}
                      onClick={() => toggleFollow(player.id)}
                      aria-label={intl.formatMessage({ id: followed.has(player.id) ? 'player.following' : 'player.follow' })}
                    >
                      <Heart size={17} fill={followed.has(player.id) ? 'currentColor' : 'none'} />
                    </button>
                  </article>
                ))}
              </div>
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

      <PlayerDrawer
        player={selected}
        followed={selected ? followed.has(selected.id) : false}
        onClose={() => setSelected(null)}
        onToggleFollow={toggleFollow}
      />
    </div>
  )
}
