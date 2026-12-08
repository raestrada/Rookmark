import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, Heart, LoaderCircle, Search, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { PlayerDirectoryEntry } from '../types'
import { FederationFlag } from '../components/FederationFlag'
import { Pagination } from '../components/Pagination'
import { PlayersHubNav } from '../components/PlayersHubNav'
import { cx, formatNumber } from '../lib/utils'

type DirectorySort = 'relevance' | 'name' | 'rating' | 'tournaments' | 'games'
type FollowFilter = 'all' | 'followed' | 'unfollowed'

export function PlayersPage() {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [federation, setFederation] = useState('all')
  const [followFilter, setFollowFilter] = useState<FollowFilter>('all')
  const [sortKey, setSortKey] = useState<DirectorySort>('relevance')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  const federations = useMemo(() => db.listPlayerFederations(), [db, revision])
  const result = useMemo(
    () =>
      db.searchPlayersPage(deferredQuery, {
        limit: pageSize,
        offset: (page - 1) * pageSize,
        federation: federation === 'all' ? null : federation,
        followed: followFilter,
        sort: sortKey,
        direction: sortDir
      }),
    [db, revision, deferredQuery, page, pageSize, federation, followFilter, sortKey, sortDir]
  )

  const totalPages = Math.max(1, Math.ceil(result.total / pageSize))

  useEffect(() => {
    setPage(1)
  }, [deferredQuery, federation, followFilter, sortKey, sortDir, pageSize])

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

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

  const changeSort = (next: DirectorySort) => {
    setSortKey(next)
    setSortDir(next === 'name' ? 'asc' : 'desc')
  }

  const hasFilters = Boolean(deferredQuery.trim()) || federation !== 'all' || followFilter !== 'all'

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <span className="kicker">
            <Users size={13} /> Rookmark
          </span>
          <h1>{isEs ? 'Jugadores' : 'Players'}</h1>
          <p>
            {isEs
              ? 'Directorio completo de jugadores. Busca por nombre, FIDE ID, federación o club, abre su ficha y síguelo.'
              : 'Complete player directory. Search by name, FIDE ID, federation or club, open a profile and follow the player.'}
          </p>
        </div>
        <div className="row-actions">
          <PlayersHubNav />
        </div>
      </header>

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
                <Heart size={13} />
                <span>{isEs ? 'Seguimiento' : 'Follow'}</span>
                <select
                  value={followFilter}
                  onChange={(event) => setFollowFilter(event.target.value as FollowFilter)}
                >
                  <option value="all">{isEs ? 'Todos' : 'All'}</option>
                  <option value="followed">{isEs ? 'Seguidos' : 'Followed'}</option>
                  <option value="unfollowed">{isEs ? 'No seguidos' : 'Not followed'}</option>
                </select>
              </label>

              <label className="follow-select-field">
                <ArrowUpDown size={13} />
                <span>{isEs ? 'Ordenar' : 'Sort'}</span>
                <select
                  value={sortKey}
                  onChange={(event) => changeSort(event.target.value as DirectorySort)}
                >
                  <option value="relevance">{isEs ? 'Relevancia' : 'Relevance'}</option>
                  <option value="name">{isEs ? 'Nombre (A–Z)' : 'Name (A–Z)'}</option>
                  <option value="rating">{isEs ? 'Elo FIDE' : 'FIDE Elo'}</option>
                  <option value="tournaments">{isEs ? 'Torneos' : 'Tournaments'}</option>
                  <option value="games">{isEs ? 'Partidas PGN' : 'PGN games'}</option>
                </select>
              </label>

              {sortKey !== 'relevance' ? (
                <button
                  type="button"
                  className="follow-dir-btn"
                  onClick={() => setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'))}
                  title={
                    sortDir === 'desc'
                      ? isEs
                        ? 'Orden descendente'
                        : 'Descending order'
                      : isEs
                        ? 'Orden ascendente'
                        : 'Ascending order'
                  }
                  aria-label={sortDir === 'desc' ? 'Descending' : 'Ascending'}
                >
                  {sortDir === 'desc' ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
                </button>
              ) : null}
            </div>
          </div>

          <div className="toolbar" style={{ padding: 0, border: 0, background: 'transparent' }}>
            <span className="result-count">
              {query !== deferredQuery ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : null}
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
                }}
              >
                {isEs ? 'Limpiar filtros' : 'Clear filters'}
              </button>
            ) : null}
          </div>
        </div>

        {result.total ? (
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
                    <th>{isEs ? 'Fed' : 'Fed'}</th>
                    <th className="follow-table__hide-mobile">
                      <button
                        type="button"
                        className={cx('follow-th-sort', sortKey === 'rating' && 'is-active')}
                        onClick={() => changeSort('rating')}
                      >
                        {isEs ? 'Elo FIDE' : 'FIDE Elo'}
                        {sortKey === 'rating' ? (
                          sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                        ) : null}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className={cx('follow-th-sort', sortKey === 'tournaments' && 'is-active')}
                        onClick={() => changeSort('tournaments')}
                      >
                        {isEs ? 'Torneos' : 'Events'}
                        {sortKey === 'tournaments' ? (
                          sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                        ) : null}
                      </button>
                    </th>
                    <th className="follow-table__hide-mobile">
                      <button
                        type="button"
                        className={cx('follow-th-sort', sortKey === 'games' && 'is-active')}
                        onClick={() => changeSort('games')}
                      >
                        PGN
                        {sortKey === 'games' ? (
                          sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                        ) : null}
                      </button>
                    </th>
                    <th aria-label={isEs ? 'Acciones' : 'Actions'} />
                  </tr>
                </thead>
                <tbody>
                  {result.entries.map((player) => (
                    <tr key={player.id} className={player.isFollowed ? 'is-followed-row' : undefined}>
                      <td className="align-left">
                        <Link to={`/following/${player.id}`} className="follow-table__player">
                          <span className="follow-table__avatar">{player.name.slice(0, 1)}</span>
                          <span className="follow-table__name">
                            <strong>
                              {player.isPrimary ? (
                                <span className="primary-fav-badge" style={{ marginRight: 6 }}>
                                  ★ {isEs ? 'Principal' : 'Primary'}
                                </span>
                              ) : null}
                              {player.title ? (
                                <span className="title-badge" style={{ marginRight: 6 }}>
                                  {player.title}
                                </span>
                              ) : null}
                              {player.name}
                            </strong>
                            <small>
                              {player.fideId ? `FIDE ${player.fideId}` : isEs ? 'Sin FIDE ID' : 'No FIDE ID'}
                              {player.club ? ` · ${player.club}` : ''}
                            </small>
                          </span>
                        </Link>
                      </td>
                      <td>
                        <span className="fed-badge">
                          <FederationFlag code={player.federation} />
                        </span>
                      </td>
                      <td
                        className="follow-table__hide-mobile"
                        title={
                          isEs
                            ? 'Elo FIDE real. La estimación desde torneos aparece como secundaria.'
                            : 'Real FIDE rating. The tournament estimate is shown as secondary.'
                        }
                      >
                        <div className="rating-stack">
                          <strong>{player.fideRating ? formatNumber(player.fideRating, locale) : '—'}</strong>
                          {player.rating && player.rating !== player.fideRating ? (
                            <small>Est. {formatNumber(player.rating, locale)}</small>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <strong>{formatNumber(player.tournamentsCount, locale)}</strong>
                      </td>
                      <td className="follow-table__hide-mobile">
                        <strong>{formatNumber(player.gamesCount, locale)}</strong>
                      </td>
                      <td>
                        <div className="follow-table__actions">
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
                          <Link
                            to={`/following/${player.id}`}
                            className="icon-button"
                            title={isEs ? 'Ver ficha' : 'Open profile'}
                            aria-label={isEs ? 'Ver ficha' : 'Open profile'}
                          >
                            <ArrowRight size={16} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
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
            <Users size={28} />
            <p>
              {hasFilters
                ? isEs
                  ? 'No se encontraron jugadores con esos filtros.'
                  : 'No players matched those filters.'
                : isEs
                  ? 'El directorio está vacío. Importa torneos para poblar la base de jugadores.'
                  : 'The directory is empty. Import tournaments to populate the player database.'}
            </p>
            {!hasFilters ? (
              <Link to="/tournaments" className="button button--primary">
                {isEs ? 'Ir a Torneos' : 'Go to Tournaments'}
              </Link>
            ) : null}
          </div>
        )}
      </section>
    </div>
  )
}
