import { useEffect, useState } from 'react'
import { ArrowRight, Heart, Search, Trophy, UsersRound } from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import type { FollowedPlayer } from '../types'
import { formatNumber } from '../lib/utils'

export function FollowingPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const { db, revision, refresh } = useDatabase()
  const [players, setPlayers] = useState<FollowedPlayer[]>([])

  useEffect(() => {
    setPlayers(db.listFollowing())
  }, [db, revision])

  const unfollow = async (id: string) => {
    await db.toggleFollow(id)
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
      </header>

      {players.length ? (
        <div className="follow-grid">
          {players.map((player) => (
            <article className="follow-card" key={player.id}>
              <div className="follow-card__top">
                <div className="player-avatar">{player.name.slice(0, 1)}</div>
                <button
                  className="follow-button is-following"
                  onClick={() => unfollow(player.id)}
                  aria-label={intl.formatMessage({ id: 'player.following' })}
                >
                  <Heart size={17} fill="currentColor" />
                </button>
              </div>
              <div>
                <div className="title-row">
                  {player.title ? <span className="title-badge">{player.title}</span> : null}
                  <span className="fed-badge">{player.federation ?? '—'}</span>
                </div>
                <h2>{player.name}</h2>
                <p>{player.club ?? player.latestTournament ?? '—'}</p>
              </div>
              <div className="follow-card__stats">
                <div>
                  <Trophy size={15} />
                  <strong>{player.tournamentsCount}</strong>
                  <span>{intl.formatMessage({ id: 'following.tournaments' })}</span>
                </div>
                <div>
                  <UsersRound size={15} />
                  <strong>{formatNumber(player.averageScore, locale)}</strong>
                  <span>{intl.formatMessage({ id: 'following.averageScore' })}</span>
                </div>
              </div>
            </article>
          ))}
        </div>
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
    </div>
  )
}
