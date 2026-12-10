import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BarChart3,
  Building2,
  LoaderCircle,
  Medal,
  Search,
  Trophy,
  Users
} from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { FederationFlag } from '../components/FederationFlag'
import { LoadingState } from '../components/LoadingState'
import { Modal } from '../components/Modal'
import { Pagination, usePagination } from '../components/Pagination'
import type { ClubDetail, ClubSummary } from '../types'
import { formatDate, formatNumber, normalizeName } from '../lib/utils'
import { cx } from '../lib/utils'

type ClubSortKey = 'players' | 'rating' | 'titles' | 'performance' | 'score' | 'name'

export function ClubsPage() {
  const navigate = useNavigate()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision } = useDatabase()
  const [clubs, setClubs] = useState<ClubSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [country, setCountry] = useState('all')
  const [sortKey, setSortKey] = useState<ClubSortKey>('players')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [detailKey, setDetailKey] = useState<string | null>(null)
  const [detail, setDetail] = useState<ClubDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    const timer = window.setTimeout(() => {
      if (!active) return
      try {
        setClubs(db.listClubSummaries())
      } finally {
        if (active) setLoading(false)
      }
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [db, revision])

  useEffect(() => {
    if (!detailKey) {
      setDetail(null)
      return
    }
    let active = true
    setDetailLoading(true)
    const timer = window.setTimeout(() => {
      if (!active) return
      setDetail(db.getClubDetail(detailKey))
      setDetailLoading(false)
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [db, detailKey, revision])

  const countryOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const club of clubs) {
      if (club.country) counts.set(club.country, (counts.get(club.country) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [clubs])

  const stats = useMemo(() => {
    const totalPlayers = clubs.reduce((sum, club) => sum + club.playerCount, 0)
    const rated = clubs.filter((club) => club.averageRating !== null)
    const averageRating = rated.length
      ? Math.round(
          rated.reduce((sum, club) => sum + (club.averageRating ?? 0), 0) / rated.length
        )
      : null
    return {
      clubs: clubs.length,
      players: totalPlayers,
      averageRating,
      titles: clubs.reduce((sum, club) => sum + club.titles, 0)
    }
  }, [clubs])

  const filteredClubs = useMemo(() => {
    const tokens = normalizeName(query).split(/\s+/).filter(Boolean)
    const dir = sortDir === 'asc' ? 1 : -1
    return clubs
      .filter((club) => {
        if (country !== 'all' && club.country !== country) return false
        if (!tokens.length) return true
        const haystack = normalizeName(club.name)
        return tokens.every((token) => haystack.includes(token))
      })
      .sort((a, b) => {
        if (sortKey === 'name') return a.name.localeCompare(b.name, locale, { sensitivity: 'base' }) * dir
        const value = (club: ClubSummary) => {
          if (sortKey === 'rating') return club.averageRating ?? -1
          if (sortKey === 'titles') return club.titles
          if (sortKey === 'performance') return club.averagePerformance ?? -1
          if (sortKey === 'score') return club.averageScorePercent ?? -1
          return club.playerCount
        }
        const diff = value(a) - value(b)
        if (diff !== 0) return diff * dir
        return a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
      })
  }, [clubs, country, query, sortKey, sortDir, locale])

  const pager = usePagination(filteredClubs, 25, `${query}:${country}:${sortKey}:${sortDir}`)

  const toggleSort = (key: ClubSortKey) => {
    if (sortKey === key) setSortDir((current) => (current === 'desc' ? 'asc' : 'desc'))
    else {
      setSortKey(key)
      setSortDir(key === 'name' ? 'asc' : 'desc')
    }
  }

  const sortIndicator = (key: ClubSortKey) =>
    sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''

  if (loading) {
    return (
      <div className="page">
        <LoadingState
          title={isEs ? 'Cargando clubes…' : 'Loading clubs…'}
          subtitle={
            isEs
              ? 'Agregando jugadores, elo y resultados por club.'
              : 'Aggregating players, ratings and results by club.'
          }
        />
      </div>
    )
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <span className="kicker">
            <Building2 size={13} /> Rookmark
          </span>
          <h1>{isEs ? 'Clubes' : 'Clubs'}</h1>
          <p>
            {isEs
              ? 'Resumen competitivo por club: jugadores, elo medio, desempeño y títulos de sus jugadores.'
              : 'Competitive club overview: players, average rating, performance and players’ titles.'}
          </p>
        </div>
      </header>

      <section className="stat-strip clubs-stat-strip">
        <div className="stat-card">
          <Building2 size={18} />
          <strong>{formatNumber(stats.clubs, locale)}</strong>
          <span>{isEs ? 'Clubes' : 'Clubs'}</span>
        </div>
        <div className="stat-card">
          <Users size={18} />
          <strong>{formatNumber(stats.players, locale)}</strong>
          <span>{isEs ? 'Jugadores con club' : 'Players with a club'}</span>
        </div>
        <div className="stat-card">
          <BarChart3 size={18} />
          <strong>{stats.averageRating ?? '—'}</strong>
          <span>{isEs ? 'Elo medio por club' : 'Average club rating'}</span>
        </div>
        <div className="stat-card">
          <Trophy size={18} />
          <strong>{formatNumber(stats.titles, locale)}</strong>
          <span>{isEs ? 'Títulos de sus jugadores' : 'Players’ titles'}</span>
        </div>
      </section>

      <div className="clubs-toolbar">
        <label className="clubs-search">
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={isEs ? 'Buscar club…' : 'Search club…'}
          />
        </label>
        <label className="follow-select-field">
          <span>{isEs ? 'País' : 'Country'}</span>
          <select value={country} onChange={(event) => setCountry(event.target.value)}>
            <option value="all">
              {isEs ? `Todos (${clubs.length})` : `All (${clubs.length})`}
            </option>
            {countryOptions.map(([code, count]) => (
              <option key={code} value={code}>
                {code} ({count})
              </option>
            ))}
          </select>
        </label>
        <label className="follow-select-field">
          <span>{isEs ? 'Ordenar' : 'Sort'}</span>
          <select
            value={sortKey}
            onChange={(event) => setSortKey(event.target.value as ClubSortKey)}
          >
            <option value="players">{isEs ? 'Más jugadores' : 'Most players'}</option>
            <option value="rating">{isEs ? 'Elo medio' : 'Average rating'}</option>
            <option value="titles">{isEs ? 'Títulos' : 'Titles'}</option>
            <option value="performance">
              {isEs ? 'Rendimiento medio' : 'Average performance'}
            </option>
            <option value="score">{isEs ? '% Puntos medio' : 'Average score'}</option>
            <option value="name">{isEs ? 'Nombre' : 'Name'}</option>
          </select>
        </label>
        <span className="result-count">
          {formatNumber(filteredClubs.length, locale)} {isEs ? 'clubes' : 'clubs'}
        </span>
      </div>

      <div className="table-scroll clubs-table-wrap">
        <table className="clubs-table">
          <thead>
            <tr>
              <th className="align-left" onClick={() => toggleSort('name')} role="button">
                {isEs ? 'Club' : 'Club'}
                {sortIndicator('name')}
              </th>
              <th>{isEs ? 'País' : 'Country'}</th>
              <th onClick={() => toggleSort('players')} role="button">
                {isEs ? 'Jugadores' : 'Players'}
                {sortIndicator('players')}
              </th>
              <th onClick={() => toggleSort('rating')} role="button">
                {isEs ? 'Elo medio' : 'Avg Elo'}
                {sortIndicator('rating')}
              </th>
              <th onClick={() => toggleSort('performance')} role="button">
                {isEs ? 'Rendimiento' : 'Performance'}
                {sortIndicator('performance')}
              </th>
              <th onClick={() => toggleSort('score')} role="button">
                {isEs ? '% Puntos' : 'Score'}
                {sortIndicator('score')}
              </th>
              <th onClick={() => toggleSort('titles')} role="button">
                {isEs ? 'Títulos' : 'Titles'}
                {sortIndicator('titles')}
              </th>
              <th>{isEs ? 'Podios' : 'Podiums'}</th>
            </tr>
          </thead>
          <tbody>
            {pager.pagedItems.length ? (
              pager.pagedItems.map((club) => (
              <tr key={club.key}>
                <td className="align-left">
                  <button
                    type="button"
                    className="club-link"
                    onClick={() => setDetailKey(club.key)}
                  >
                    <span className="club-avatar">
                      <Building2 size={15} />
                    </span>
                    <strong>{club.name}</strong>
                  </button>
                </td>
                <td>
                  {club.country ? (
                    <span className="fed-badge">
                      <FederationFlag code={club.country} />
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  <strong>{formatNumber(club.playerCount, locale)}</strong>
                </td>
                <td>{club.averageRating ?? '—'}</td>
                <td>{club.averagePerformance !== null ? Math.round(club.averagePerformance) : '—'}</td>
                <td>
                  {club.averageScorePercent !== null ? `${club.averageScorePercent}%` : '—'}
                </td>
                <td>
                  <span className={cx('club-title-count', club.titles > 0 && 'is-positive')}>
                    {club.titles > 0 ? <Trophy size={13} /> : null}
                    {club.titles}
                  </span>
                </td>
                <td>{club.podiums}</td>
              </tr>
              ))
            ) : (
              <tr>
                <td colSpan={8} className="clubs-empty">
                  {isEs
                    ? 'No hay clubes que coincidan con la búsqueda.'
                    : 'No clubs match this search.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        page={pager.page}
        totalPages={pager.totalPages}
        totalItems={pager.totalItems}
        pageSize={pager.pageSize}
        onPageChange={pager.setPage}
        onPageSizeChange={pager.setPageSize}
      />

      <Modal
        open={Boolean(detailKey)}
        title={detail?.summary.name ?? (isEs ? 'Club' : 'Club')}
        onClose={() => setDetailKey(null)}
        closeLabel={isEs ? 'Cerrar' : 'Close'}
        wide
        footer={
          <button type="button" className="button button--outline" onClick={() => setDetailKey(null)}>
            {isEs ? 'Cerrar' : 'Close'}
          </button>
        }
      >
        {detailLoading || !detail ? (
          <div className="clubs-detail-loading">
            <LoaderCircle size={20} className="spin" />
            {isEs ? 'Cargando club…' : 'Loading club…'}
          </div>
        ) : (
          <div className="club-detail">
            <div className="club-detail__hero">
              <div>
                <span className="filter-label">{isEs ? 'País' : 'Country'}</span>
                <strong>{detail.summary.country ?? '—'}</strong>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Jugadores' : 'Players'}</span>
                <strong>{formatNumber(detail.summary.playerCount, locale)}</strong>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Elo medio' : 'Average Elo'}</span>
                <strong>{detail.summary.averageRating ?? '—'}</strong>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Rendimiento' : 'Performance'}</span>
                <strong>
                  {detail.summary.averagePerformance !== null
                    ? Math.round(detail.summary.averagePerformance)
                    : '—'}
                </strong>
              </div>
              <div>
                <span className="filter-label">{isEs ? '% Puntos' : 'Score'}</span>
                <strong>
                  {detail.summary.averageScorePercent !== null
                    ? `${detail.summary.averageScorePercent}%`
                    : '—'}
                </strong>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Torneos' : 'Events'}</span>
                <strong>{formatNumber(detail.summary.tournaments, locale)}</strong>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Títulos' : 'Titles'}</span>
                <strong>{detail.summary.titles}</strong>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Podios' : 'Podiums'}</span>
                <strong>{detail.summary.podiums}</strong>
              </div>
            </div>

            <h3 className="club-detail__heading">
              <Users size={16} /> {isEs ? 'Jugadores actuales' : 'Current players'}
            </h3>
            <div className="table-scroll">
              <table className="clubs-table clubs-table--detail">
                <thead>
                  <tr>
                    <th className="align-left">{isEs ? 'Jugador' : 'Player'}</th>
                    <th>Elo</th>
                    <th>{isEs ? 'Torneos' : 'Events'}</th>
                    <th>{isEs ? 'Títulos' : 'Titles'}</th>
                    <th>{isEs ? '% Puntos' : 'Score'}</th>
                    <th>{isEs ? 'Rendimiento' : 'Performance'}</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.players.slice(0, 100).map((player) => (
                    <tr key={player.id}>
                      <td className="align-left">
                        <button
                          type="button"
                          className="club-player-link"
                          onClick={() => {
                            setDetailKey(null)
                            navigate(`/following/${player.id}`)
                          }}
                        >
                          <strong>{player.name}</strong>
                          {player.title ? (
                            <span className="title-badge">{player.title}</span>
                          ) : null}
                        </button>
                      </td>
                      <td>{player.rating ?? '—'}</td>
                      <td>{player.tournaments}</td>
                      <td>{player.titles}</td>
                      <td>
                        {player.averageScorePercent !== null
                          ? `${player.averageScorePercent}%`
                          : '—'}
                      </td>
                      <td>
                        {player.averagePerformance !== null
                          ? Math.round(player.averagePerformance)
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {detail.wins.length ? (
              <>
                <h3 className="club-detail__heading">
                  <Medal size={16} /> {isEs ? 'Torneos ganados' : 'Tournaments won'}
                </h3>
                <ul className="club-wins-list">
                  {detail.wins.slice(0, 20).map((win) => (
                    <li key={`${win.tournamentId}-${win.playerId}`}>
                      <span>
                        <strong>{win.playerName}</strong>
                        <small>{win.tournamentName}</small>
                      </span>
                      <span>{win.dateText ? formatDate(win.dateText, locale) : '—'}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="club-wins-empty">
                {isEs
                  ? 'Sin torneos ganados registrados para este club.'
                  : 'No tournament wins recorded for this club.'}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
