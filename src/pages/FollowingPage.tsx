import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Heart, Link2, Search, Star, Swords } from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import type { FollowedPlayer, Game } from '../types'
import type { FullGameAnalysis } from '../engine/analysis'
import { detectPlayerSide } from '../engine/playerProfile'
import { cx, formatDate, formatNumber } from '../lib/utils'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { DeleteGameButton } from '../components/DeleteGameButton'
import { Pagination, usePagination } from '../components/Pagination'

type LinkedGame = Game & { linkedPlayerName: string; linkedPlayerId: string }

export function FollowingPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const { db, revision, refresh } = useDatabase()
  const [players, setPlayers] = useState<FollowedPlayer[]>([])
  const [linkedGames, setLinkedGames] = useState<LinkedGame[]>([])
  const [favFilter, setFavFilter] = useState<FavoriteFilterValue>('all')
  const [activeTab, setActiveTab] = useState<'players' | 'games'>('players')
  const [analyses, setAnalyses] = useState<Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>>(
    () => new Map()
  )

  useEffect(() => {
    setPlayers(db.listFollowing())
    const linked = db.gamesForFollowedPlayers(200)
    setLinkedGames(linked)
    setAnalyses(db.getGameAnalysesMap(linked.map((g) => g.id)))
  }, [db, revision])

  const filteredLinkedGames = useMemo(() => {
    if (favFilter === 'all' || favFilter === 'followed') return linkedGames
    return linkedGames.filter((g) => g.linkedPlayerId === favFilter)
  }, [linkedGames, favFilter])

  const isEs = locale.startsWith('es')
  const primaryId = db.getPrimaryFavoriteId()
  const playersPager = usePagination(players, 15, `${players.length}:${primaryId ?? ''}`)
  const gamesPager = usePagination(filteredLinkedGames, 20, `${favFilter}:${filteredLinkedGames.length}`)

  const unfollow = async (id: string) => {
    await db.toggleFollow(id)
    refresh()
  }

  const togglePrimary = async (id: string) => {
    await db.setPrimaryFavoriteId(primaryId === id ? null : id)
    refresh()
  }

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
        {players.length >= 2 ? (
          <Link to="/following/compare" className="button button--primary">
            <Swords size={17} />
            {locale.startsWith('es') ? 'Comparar (IA)' : 'Compare (AI)'}
          </Link>
        ) : null}
      </header>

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
            <Link2 size={15} /> {intl.formatMessage({ id: 'following.linkedGames' })} ({linkedGames.length})
          </button>
        </nav>
      ) : null}

      {players.length ? (
        activeTab === 'players' ? (
        <section className="follow-table-card">
          <div className="table-scroll">
            <table className="follow-table">
              <thead>
                <tr>
                  <th className="align-left">{isEs ? 'Jugador' : 'Player'}</th>
                  <th>{isEs ? 'Fed' : 'Fed'}</th>
                  <th className="follow-table__hide-mobile">Elo FIDE</th>
                  <th>{intl.formatMessage({ id: 'following.tournaments' })}</th>
                  <th>{intl.formatMessage({ id: 'following.averageScore' })}</th>
                  <th aria-label={isEs ? 'Acciones' : 'Actions'} />
                </tr>
              </thead>
              <tbody>
                {playersPager.pagedItems.map((player) => {
                  const isPrimary = player.id === primaryId
                  const fide = db.getPlayerFideProfile(player.id)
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
                            <small>{player.club ?? player.latestTournament ?? '—'}</small>
                          </span>
                        </Link>
                      </td>
                      <td>
                        <span className="fed-badge">{player.federation ?? '—'}</span>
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

      {players.length && activeTab === 'games' ? (
        <section className="library-section linked-games-section">
          <div className="section-heading">
            <div>
              <span className="kicker">
                <Link2 size={13} /> {intl.formatMessage({ id: 'following.linkedGames' })}
              </span>
              <h2>{intl.formatMessage({ id: 'following.linkedGames' })}</h2>
            </div>
            <span className="result-count">{filteredLinkedGames.length}</span>
          </div>
          {players.length > 1 ? (
            <PlayerFilterBar following={players} value={favFilter} onChange={setFavFilter} />
          ) : null}
          {filteredLinkedGames.length ? (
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
