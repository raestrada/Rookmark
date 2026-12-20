import { useMemo, useState } from 'react'
import { BarChart3, ChevronDown } from 'lucide-react'
import { formatNumber } from '../lib/utils'
import { calculateTournamentStats, type TournamentStatPlayer } from '../lib/tournamentStats'

export function TournamentStatsPanel({
  players,
  isEs,
  locale
}: {
  players: TournamentStatPlayer[]
  isEs: boolean
  locale: string
}) {
  const [open, setOpen] = useState(false)
  const stats = useMemo(() => calculateTournamentStats(players), [players])
  if (!stats.players) return null
  const totalForBars = Math.max(1, stats.players)
  const ratedRange =
    stats.minRating !== null && stats.maxRating !== null
      ? `${stats.minRating}–${stats.maxRating}`
      : '—'

  return (
    <section className="tournament-stats">
      <button
        type="button"
        className="tournament-stats__toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span>
          <strong>
            <BarChart3 size={15} /> {isEs ? 'Estadísticas del torneo' : 'Tournament statistics'}
          </strong>
          <small>
            {isEs
              ? 'Elo medio, bandas de Elo, federaciones y cobertura de rating'
              : 'Average Elo, rating bands, federations and rating coverage'}
          </small>
        </span>
        <ChevronDown size={16} className={open ? 'tournament-stats__chevron is-open' : 'tournament-stats__chevron'} />
      </button>
      {open ? (
        <div className="tournament-stats__body">
          <div className="tournament-stats__cards">
            <div>
              <span>{isEs ? 'Jugadores' : 'Players'}</span>
              <strong>{formatNumber(stats.players, locale)}</strong>
              <small>
                {isEs
                  ? `${stats.ratedPlayers} con Elo · ${stats.unratedPlayers} sin Elo`
                  : `${stats.ratedPlayers} rated · ${stats.unratedPlayers} unrated`}
              </small>
            </div>
            <div>
              <span>{isEs ? 'Elo medio' : 'Average Elo'}</span>
              <strong>{formatNumber(stats.averageRating, locale)}</strong>
              <small>
                {isEs ? 'Mediana ' : 'Median '}
                {formatNumber(stats.medianRating, locale)} · {ratedRange}
              </small>
            </div>
            <div>
              <span>{isEs ? 'Elo FIDE medio' : 'Average FIDE Elo'}</span>
              <strong>{formatNumber(stats.averageFideRating, locale)}</strong>
              <small>
                {isEs
                  ? `${stats.titledPlayers} con título`
                  : `${stats.titledPlayers} titled`}
              </small>
            </div>
            <div>
              <span>{isEs ? 'Edad media' : 'Average age'}</span>
              <strong>{formatNumber(stats.averageAge, locale)}</strong>
              <small>
                {isEs
                  ? `${stats.federations.length} federaciones`
                  : `${stats.federations.length} federations`}
              </small>
            </div>
          </div>

          <div className="tournament-stats__bands">
            <h4>
              {isEs ? 'Bandas de Elo' : 'Elo bands'}{' '}
              <small>{isEs ? '(Elo real usado en el torneo)' : '(real Elo used in the event)'}</small>
            </h4>
            <div className="rating-band-list">
              {stats.bands.map((band) => (
                <div className="rating-band" key={band.id}>
                  <span className="rating-band__label">{isEs ? band.labelEs : band.labelEn}</span>
                  <div className="rating-band__track" aria-hidden="true">
                    <span
                      className={band.id === 'unrated' ? 'rating-band__fill is-unrated' : 'rating-band__fill'}
                      style={{ width: `${Math.min(100, (band.count / totalForBars) * 100)}%` }}
                    />
                  </div>
                  <span className="rating-band__value">
                    <strong>{band.count}</strong>
                    <small>{formatNumber(band.percent, locale)}%</small>
                  </span>
                </div>
              ))}
            </div>
          </div>

          {stats.federations.length ? (
            <div className="tournament-stats__federations">
              <span>{isEs ? 'Federaciones' : 'Federations'}</span>
              {stats.federations.slice(0, 8).map((federation) => (
                <span className="soft-badge" key={federation.code}>
                  {federation.code} <strong>{federation.count}</strong>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
