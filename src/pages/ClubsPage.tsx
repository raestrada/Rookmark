import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BarChart3,
  Building2,
  GitMerge,
  LoaderCircle,
  Medal,
  Search,
  Trophy,
  Users
} from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { FederationFlag } from '../components/FederationFlag'
import { LoadingState } from '../components/LoadingState'
import { Modal } from '../components/Modal'
import { Pagination, usePagination } from '../components/Pagination'
import { PlayersHubNav } from '../components/PlayersHubNav'
import type { ClubDetail, ClubDuplicatePreview, ClubSummary } from '../types'
import { formatDate, formatNumber, normalizeName } from '../lib/utils'
import { cx } from '../lib/utils'
import { ageFromBirthYear, ageGroupFromBirthYear, ageGroupLabel } from '../lib/age'

type ClubSortKey = 'players' | 'rating' | 'fide' | 'age' | 'titles' | 'performance' | 'score' | 'name'

export function ClubsPage() {
  const navigate = useNavigate()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [clubs, setClubs] = useState<ClubSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [country, setCountry] = useState('all')
  const [sortKey, setSortKey] = useState<ClubSortKey>('players')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [detailKey, setDetailKey] = useState<string | null>(null)
  const [detail, setDetail] = useState<ClubDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [dedupeOpen, setDedupeOpen] = useState(false)
  const [dedupePreview, setDedupePreview] = useState<ClubDuplicatePreview | null>(null)
  const [dedupeBusy, setDedupeBusy] = useState(false)
  const [dedupeProgress, setDedupeProgress] = useState<{ done: number; total: number } | null>(null)
  const [dedupePreviewProgress, setDedupePreviewProgress] = useState<{
    percent: number
    label: string
  } | null>(null)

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
    const ratedFide = clubs.filter((club) => club.averageFideRating !== null)
    const averageFideRating = ratedFide.length
      ? Math.round(
          ratedFide.reduce((sum, club) => sum + (club.averageFideRating ?? 0), 0) /
            ratedFide.length
        )
      : null
    return {
      clubs: clubs.length,
      players: totalPlayers,
      averageRating,
      averageFideRating,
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
          if (sortKey === 'fide') return club.averageFideRating ?? -1
          if (sortKey === 'age') return club.averageAge ?? -1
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
  const detailPlayersPager = usePagination(detail?.players ?? [], 15, detailKey ?? '')

  const handleSortSelect = (nextKey: ClubSortKey) => {
    setSortKey(nextKey)
    setSortDir(nextKey === 'name' ? 'asc' : 'desc')
  }

  const toggleSort = (key: ClubSortKey) => {
    if (sortKey === key) setSortDir((current) => (current === 'desc' ? 'asc' : 'desc'))
    else {
      setSortKey(key)
      setSortDir(key === 'name' ? 'asc' : 'desc')
    }
  }

  const sortIndicator = (key: ClubSortKey) =>
    sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''

  const openDedupe = async () => {
    setDedupeOpen(true)
    setDedupePreview(null)
    setDedupePreviewProgress({ percent: 0, label: isEs ? 'Preparando…' : 'Preparing…' })
    try {
      const preview = await db.previewClubDuplicates((progress) =>
        setDedupePreviewProgress(progress)
      )
      setDedupePreview(preview)
    } catch (error) {
      console.error(error)
      showToast(
        isEs ? 'No se pudieron buscar clubes duplicados.' : 'Could not search duplicate clubs.',
        'error'
      )
      setDedupeOpen(false)
    } finally {
      setDedupePreviewProgress(null)
    }
  }

  const runDedupe = async () => {
    if (dedupeBusy) return
    setDedupeBusy(true)
    setDedupeProgress(null)
    try {
      const result = await db.dedupeClubs({
        onProgress: (done, total) => setDedupeProgress({ done, total })
      })
      refresh()
      showToast(
        result.clubsRemoved > 0
          ? isEs
            ? `${result.clubsRemoved} variantes de club fusionadas · ${result.clubsAfter} clubes quedan.`
            : `${result.clubsRemoved} club variants merged · ${result.clubsAfter} clubs remain.`
          : isEs
            ? 'No se encontraron clubes duplicados seguros.'
            : 'No safe duplicate clubs were found.',
        result.clubsRemoved > 0 ? 'success' : 'info'
      )
      setDedupeOpen(false)
      setDedupePreview(null)
    } catch (error) {
      console.error(error)
      showToast(
        isEs ? 'No se pudo completar la deduplicación de clubes.' : 'Could not complete club deduplication.',
        'error'
      )
    } finally {
      setDedupeBusy(false)
      setDedupeProgress(null)
    }
  }

  if (loading) {
    return (
      <div className="page">
        <LoadingState
          title={isEs ? 'Cargando clubes…' : 'Loading clubs…'}
          subtitle={
            isEs
              ? 'Agregando jugadores, elo y resultados por club. La primera vez puede tardar unos segundos; después queda en caché.'
              : 'Aggregating players, ratings and results by club. The first load can take a few seconds; it is cached afterwards.'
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
        <div className="row-actions">
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={openDedupe}
            disabled={dedupeBusy}
            title={
              isEs
                ? 'Buscar y fusionar variantes del mismo club de forma segura'
                : 'Find and safely merge variants of the same club'
            }
          >
            <GitMerge size={15} />
            {isEs ? 'Deduplicar clubes' : 'Merge duplicate clubs'}
          </button>
        </div>
      </header>

      <PlayersHubNav />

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
        <div className="stat-card stat-card--dual">
          <BarChart3 size={18} />
          <span className="stat-card__dual-row">
            <small>FIDE</small>
            <strong>{stats.averageFideRating ?? '—'}</strong>
          </span>
          <span className="stat-card__dual-row">
            <small>{isEs ? 'Real' : 'Real'}</small>
            <strong>{stats.averageRating ?? '—'}</strong>
          </span>
          <span className="stat-card__dual-caption">
            {isEs ? 'Elo medio por club' : 'Average club Elo'}
          </span>
        </div>
        <div className="stat-card">
          <Trophy size={18} />
          <strong>{formatNumber(stats.titles, locale)}</strong>
          <span>{isEs ? 'Títulos de sus jugadores' : 'Players’ titles'}</span>
        </div>
      </section>

      <div className="toolbar">
        <label className="search-field">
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
            onChange={(event) => handleSortSelect(event.target.value as ClubSortKey)}
          >
            <option value="players">{isEs ? 'Más jugadores' : 'Most players'}</option>
            <option value="rating">{isEs ? 'Elo medio' : 'Average rating'}</option>
            <option value="age">{isEs ? 'Edad media' : 'Average age'}</option>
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
              <th className="clubs-col--hide-mobile">{isEs ? 'País' : 'Country'}</th>
              <th onClick={() => toggleSort('players')} role="button">
                {isEs ? 'Jugadores' : 'Players'}
                {sortIndicator('players')}
              </th>
              <th onClick={() => toggleSort('rating')} role="button">
                {isEs ? 'Elo real' : 'Real Elo'}
                {sortIndicator('rating')}
              </th>
              <th onClick={() => toggleSort('fide')} role="button">
                {isEs ? 'Elo FIDE' : 'FIDE Elo'}
                {sortIndicator('fide')}
              </th>
              <th className="clubs-col--hide-tablet" onClick={() => toggleSort('age')} role="button">
                {isEs ? 'Edad media' : 'Avg age'}
                {sortIndicator('age')}
              </th>
              <th className="clubs-col--hide-tablet" onClick={() => toggleSort('performance')} role="button">
                {isEs ? 'Rendimiento' : 'Performance'}
                {sortIndicator('performance')}
              </th>
              <th className="clubs-col--hide-mobile" onClick={() => toggleSort('score')} role="button">
                {isEs ? '% Puntos' : 'Score'}
                {sortIndicator('score')}
              </th>
              <th onClick={() => toggleSort('titles')} role="button">
                {isEs ? 'Títulos' : 'Titles'}
                {sortIndicator('titles')}
              </th>
              <th className="clubs-col--hide-tablet">{isEs ? 'Podios' : 'Podiums'}</th>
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
                    <span className="club-link__text">
                      <strong>{club.name}</strong>
                      <small className="club-link__mobile-meta">
                        {[
                          club.country ?? null,
                          club.averageAge !== null ? `${club.averageAge} ${isEs ? 'años' : 'y/o'}` : null,
                          club.averageScorePercent !== null ? `${club.averageScorePercent}%` : null
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </small>
                    </span>
                  </button>
                </td>
                <td className="clubs-col--hide-mobile">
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
                <td>{club.averageFideRating ?? '—'}</td>
                <td className="clubs-col--hide-tablet">{club.averageAge ?? '—'}</td>
                <td className="clubs-col--hide-tablet">
                  {club.averagePerformance !== null ? Math.round(club.averagePerformance) : '—'}
                </td>
                <td className="clubs-col--hide-mobile">
                  {club.averageScorePercent !== null ? `${club.averageScorePercent}%` : '—'}
                </td>
                <td>
                  <span className={cx('club-title-count', club.titles > 0 && 'is-positive')}>
                    {club.titles > 0 ? <Trophy size={13} /> : null}
                    {club.titles}
                  </span>
                </td>
                <td className="clubs-col--hide-tablet">{club.podiums}</td>
              </tr>
              ))
            ) : (
              <tr>
                <td colSpan={9} className="clubs-empty">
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
                <span className="filter-label">{isEs ? 'Jugadores' : 'Players'}</span>
                <strong>{formatNumber(detail.summary.playerCount, locale)}</strong>
                {detail.summary.country ? <small>{detail.summary.country}</small> : null}
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Elo medio' : 'Average Elo'}</span>
                <strong>
                  {detail.summary.averageFideRating ?? '—'} <small>FIDE</small>
                </strong>
                <small>
                  {isEs ? 'Real' : 'Real'}: {detail.summary.averageRating ?? '—'} ·{' '}
                  {isEs ? 'Edad media' : 'Avg age'}: {detail.summary.averageAge ?? '—'}
                </small>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Rendimiento' : 'Performance'}</span>
                <strong>
                  {detail.summary.averagePerformance !== null
                    ? Math.round(detail.summary.averagePerformance)
                    : '—'}
                </strong>
                <small>
                  {detail.summary.averageScorePercent !== null
                    ? `${detail.summary.averageScorePercent}% ${isEs ? 'puntos' : 'score'}`
                    : '—'}
                </small>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Títulos' : 'Titles'}</span>
                <strong>{detail.summary.titles}</strong>
                <small>{detail.summary.podiums} {isEs ? 'podios' : 'podiums'}</small>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'Torneos' : 'Events'}</span>
                <strong>{formatNumber(detail.summary.tournaments, locale)}</strong>
              </div>
              <div>
                <span className="filter-label">{isEs ? 'País' : 'Country'}</span>
                <strong>{detail.summary.country ?? '—'}</strong>
              </div>
            </div>

            <h3 className="club-detail__heading">
              <Users size={16} /> {isEs ? 'Jugadores actuales' : 'Current players'} ({formatNumber(detail.players.length, locale)})
            </h3>
            <div className="table-scroll">
              <table className="clubs-table clubs-table--detail">
                <thead>
                  <tr>
                    <th className="align-left">{isEs ? 'Jugador' : 'Player'}</th>
                    <th>{isEs ? 'Edad' : 'Age'}</th>
                    <th>{isEs ? 'Elo real' : 'Real Elo'}</th>
                    <th>{isEs ? 'Elo FIDE' : 'FIDE Elo'}</th>
                    <th className="clubs-col--hide-mobile">{isEs ? 'Torneos' : 'Events'}</th>
                    <th className="clubs-col--hide-mobile">{isEs ? 'Títulos' : 'Titles'}</th>
                    <th>{isEs ? '% Puntos' : 'Score'}</th>
                    <th className="clubs-col--hide-mobile">{isEs ? 'Rendimiento' : 'Performance'}</th>
                  </tr>
                </thead>
                <tbody>
                  {detailPlayersPager.pagedItems.map((player) => (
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
                      <td>
                        {(() => {
                          const age = ageFromBirthYear(player.birthYear)
                          if (age === null) return '—'
                          return `${age} · ${ageGroupLabel(ageGroupFromBirthYear(player.birthYear), isEs)}`
                        })()}
                      </td>
                      <td>{player.rating ?? '—'}</td>
                      <td>{player.fideRating ?? '—'}</td>
                      <td className="clubs-col--hide-mobile">{player.tournaments}</td>
                      <td className="clubs-col--hide-mobile">{player.titles}</td>
                      <td>
                        {player.averageScorePercent !== null
                          ? `${player.averageScorePercent}%`
                          : '—'}
                      </td>
                      <td className="clubs-col--hide-mobile">
                        {player.averagePerformance !== null
                          ? Math.round(player.averagePerformance)
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={detailPlayersPager.page}
              totalPages={detailPlayersPager.totalPages}
              totalItems={detailPlayersPager.totalItems}
              pageSize={detailPlayersPager.pageSize}
              onPageChange={detailPlayersPager.setPage}
              onPageSizeChange={detailPlayersPager.setPageSize}
            />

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

      <Modal
        open={dedupeOpen}
        title={isEs ? 'Deduplicar clubes' : 'Merge duplicate clubs'}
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
              disabled={dedupeBusy || !dedupePreview?.clubsRemoved}
            >
              {dedupeBusy ? <LoaderCircle size={16} className="spin" /> : <GitMerge size={16} />}
              {dedupeBusy
                ? isEs
                  ? `Fusionando ${dedupeProgress?.done ?? 0}/${dedupeProgress?.total ?? dedupePreview?.groups.length ?? 0}…`
                  : `Merging ${dedupeProgress?.done ?? 0}/${dedupeProgress?.total ?? dedupePreview?.groups.length ?? 0}…`
                : isEs
                  ? `Fusionar ${dedupePreview?.clubsRemoved ?? 0} clubes`
                  : `Merge ${dedupePreview?.clubsRemoved ?? 0} clubs`}
            </button>
          </>
        }
      >
        {dedupeBusy && dedupeProgress ? (
          <div className="fide-progress fide-progress--import" role="status" aria-live="polite">
            <div className="fide-progress__head">
              <span className="kicker">
                <LoaderCircle size={13} className="spin" /> {isEs ? 'Fusionando clubes' : 'Merging clubs'}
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
            title={isEs ? 'Buscando clubes duplicados…' : 'Finding duplicate clubs…'}
            subtitle={dedupePreviewProgress?.label}
            progress={{ percent: dedupePreviewProgress?.percent ?? 3 }}
          />
        ) : dedupePreview.clubsRemoved === 0 ? (
          <div className="empty-state empty-state--compact">
            <Building2 size={26} />
            <p>
              {isEs
                ? 'No se encontraron clubes duplicados seguros. No se modificará nada.'
                : 'No safe duplicate clubs were found. Nothing will be changed.'}
            </p>
          </div>
        ) : (
          <>
            <p className="modal-intro">
              {isEs
                ? `Se fusionarán ${formatNumber(dedupePreview.clubsRemoved, locale)} variantes en ${formatNumber(dedupePreview.groups.length, locale)} clubes. La lista pasará de ${formatNumber(dedupePreview.clubsBefore, locale)} a ${formatNumber(dedupePreview.clubsAfter, locale)} clubes.`
                : `${formatNumber(dedupePreview.clubsRemoved, locale)} variants will be merged into ${formatNumber(dedupePreview.groups.length, locale)} clubs. The list will go from ${formatNumber(dedupePreview.clubsBefore, locale)} to ${formatNumber(dedupePreview.clubsAfter, locale)} clubs.`}
            </p>
            <div className="inline-alert inline-alert--info">
              {isEs
                ? 'Solo se fusionan variantes del mismo país con nombres equivalentes, truncados o con palabras genéricas de más. Se conservan jugadores, torneos, partidas y análisis. Exporta un respaldo antes: no tiene deshacer.'
                : 'Only variants from the same country with equivalent or truncated names, or extra generic words, are merged. Players, tournaments, games and analyses are preserved. Export a backup first: there is no undo.'}
            </div>
            <ul className="dedupe-list">
              {dedupePreview.groups.slice(0, 30).map((group) => (
                <li className="dedupe-group dedupe-group--club" key={group.keeperKey}>
                  <div className="dedupe-group__head">
                    <strong>{group.keeperName}</strong>
                    <span className="soft-badge">{group.country ?? '—'}</span>
                  </div>
                  <small>
                    {isEs ? 'Se unirán: ' : 'Will merge: '}
                    {group.variants
                      .map((variant) => {
                        const shared =
                          variant.sharedPlayers > 0
                            ? isEs
                              ? `, ${formatNumber(variant.sharedPlayers, locale)} en común`
                              : `, ${formatNumber(variant.sharedPlayers, locale)} shared`
                            : ''
                        return `${variant.name} (${formatNumber(variant.playerCount, locale)}${shared})`
                      })
                      .join(' · ')}
                  </small>
                </li>
              ))}
            </ul>
            {dedupePreview.groups.length > 30 ? (
              <p className="muted">
                {isEs
                  ? `Y ${formatNumber(dedupePreview.groups.length - 30, locale)} grupos más…`
                  : `And ${formatNumber(dedupePreview.groups.length - 30, locale)} more groups…`}
              </p>
            ) : null}
          </>
        )}
      </Modal>
    </div>
  )
}
