import { useEffect, useState } from 'react'
import { ArrowRight, Award, Cake, ExternalLink, Heart, MapPin, Shield, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useIntl } from 'react-intl'
import { useDatabase } from '../contexts/DatabaseContext'
import type { Tournament, TournamentPlayer } from '../types'
import { formatDate, formatNumber } from '../lib/utils'
import { useLocale } from '../contexts/LocaleContext'
import { Modal } from './Modal'
import { FederationFlag } from './FederationFlag'

interface PlayerDrawerProps {
  player: TournamentPlayer | null
  followed: boolean
  onClose: () => void
  onToggleFollow: (playerId: string) => Promise<void>
}

export function PlayerDrawer({ player, followed, onClose, onToggleFollow }: PlayerDrawerProps) {
  const intl = useIntl()
  const { locale } = useLocale()
  const { db, revision } = useDatabase()
  const [history, setHistory] = useState<Tournament[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (player) setHistory(db.tournamentsForPlayer(player.id))
  }, [db, player, revision])

  if (!player) return null

  const safeFideId = player.fideId && /^\d{4,12}$/.test(player.fideId) ? player.fideId : null

  const follow = async () => {
    setBusy(true)
    try {
      await onToggleFollow(player.id)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={Boolean(player)}
      title={player.name}
      onClose={onClose}
      closeLabel={intl.formatMessage({ id: 'player.close' })}
      wide
    >
      <div className="player-profile">
        <div className="player-profile__identity">
          <div className="player-avatar">{player.name.slice(0, 1)}</div>
          <div>
            <div className="title-row">
              {player.title ? <span className="title-badge">{player.title}</span> : null}
              <span className="fed-badge">
                <FederationFlag code={player.federation} />
              </span>
            </div>
            {player.club ? (
              <p>
                <MapPin size={15} /> {player.club}
              </p>
            ) : null}
            <div className="player-actions">
              <button className={followed ? 'button button--primary' : 'button button--outline'} onClick={follow} disabled={busy}>
                <Heart size={16} fill={followed ? 'currentColor' : 'none'} />
                {intl.formatMessage({ id: followed ? 'player.following' : 'player.follow' })}
              </button>
              <Link
                to={`/following/${player.id}`}
                className="button button--outline"
                onClick={onClose}
              >
                {locale.startsWith('es') ? 'Ver perfil completo' : 'Open full profile'} <ArrowRight size={14} />
              </Link>
              {safeFideId ? (
                <a
                  className="button button--ghost"
                  href={`https://ratings.fide.com/profile/${safeFideId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {intl.formatMessage({ id: 'player.fide' })} {safeFideId} <ExternalLink size={14} />
                </a>
              ) : null}
            </div>
          </div>
        </div>

        <div className="fact-grid">
          <div className="fact">
            <Trophy size={17} />
            <span>{intl.formatMessage({ id: 'tournament.rank' })}</span>
            <strong>#{player.rank ?? '—'}</strong>
          </div>
          <div className="fact">
            <Award size={17} />
            <span>{intl.formatMessage({ id: 'tournament.eloFide' })}</span>
            <strong>{formatNumber(player.fideRating, locale)}</strong>
          </div>
          <div className="fact">
            <Award size={17} />
            <span>{intl.formatMessage({ id: 'tournament.rating' })}</span>
            <strong>{formatNumber(player.ratingUsed, locale)}</strong>
          </div>
          <div className="fact">
            <Shield size={17} />
            <span>{intl.formatMessage({ id: 'player.national' })}</span>
            <strong>{formatNumber(player.nationalRating, locale)}</strong>
          </div>
          <div className="fact">
            <Cake size={17} />
            <span>{intl.formatMessage({ id: 'player.ageApprox' })}</span>
            <strong>{player.age ?? '—'}</strong>
          </div>
        </div>

        <div className="profile-history">
          <h3>{intl.formatMessage({ id: 'player.tournaments' })}</h3>
          {history.length ? (
            <div className="history-list">
              {history.map((tournament) => (
                <Link className="history-row" key={tournament.id} to={`/tournament/${tournament.id}`} onClick={onClose}>
                  <div>
                    <strong>{tournament.name}</strong>
                    <span>{formatDate(tournament.dateText, locale)}</span>
                  </div>
                  <span className="history-row__meta">
                    {tournament.federation ?? '—'} <ArrowRight size={12} />
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="muted">{intl.formatMessage({ id: 'analysis.noSaved' })}</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
