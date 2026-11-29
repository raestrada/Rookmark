import { useState } from 'react'
import { Activity, ArrowRight, ChevronDown, ChevronUp, Medal, Target, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useLocale } from '../contexts/LocaleContext'
import { formatDate, formatNumber, formatScore } from '../lib/utils'
import type { TournamentProfile, TournamentResult } from '../engine/tournamentProfile'

const PREVIEW_COUNT = 6

function formatPct(value: number | null): string {
  if (value === null) return '—'
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`
}

function scoreTone(value: number): 'high' | 'mid' | 'low' {
  if (value >= 70) return 'high'
  if (value >= 50) return 'mid'
  return 'low'
}

function statusLabel(tournament: TournamentResult, isEs: boolean): string {
  if (tournament.isFinal) return 'Final'
  if (tournament.currentRound && tournament.currentRound > 0) {
    return `${isEs ? 'R' : 'R'}${tournament.currentRound}`
  }
  return isEs ? 'Lista inicial' : 'Starting list'
}

export function TournamentRecord({ profile }: { profile: TournamentProfile }) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const [expanded, setExpanded] = useState(false)

  if (profile.totalTournaments === 0) {
    return (
      <article className="coach-card engine-empty">
        <h3>
          <Trophy size={17} /> {isEs ? 'Sin torneos todavía' : 'No tournaments yet'}
        </h3>
        <p className="empty-copy">
          {isEs
            ? 'Importa una lista de Chess-Results para calcular el score total, la performance media y el historial de puestos.'
            : 'Import a Chess-Results list to calculate overall score, average performance and rank history.'}
        </p>
        <Link to="/tournaments?import=1" className="button button--primary">
          {isEs ? 'Importar torneo' : 'Import tournament'}
        </Link>
      </article>
    )
  }

  const bestRank = profile.bestRank
  const topPercent =
    bestRank?.percentile !== null && bestRank?.percentile !== undefined
      ? Math.max(1, Math.round(100 - bestRank.percentile))
      : null
  const visible = expanded ? profile.results : profile.results.slice(0, PREVIEW_COUNT)

  return (
    <>
      <article className="coach-card tournament-score-card">
        <div className="coach-card__head">
          <div>
            <span className="kicker">{isEs ? 'Historial de torneos' : 'Tournament record'}</span>
            <h3>
              <Trophy size={17} /> {isEs ? 'Score de competición' : 'Competition score'}
            </h3>
            <p className="muted chart-sub">
              {isEs
                ? `${profile.scoredTournaments} ${profile.scoredTournaments === 1 ? 'torneo con puntuación' : 'torneos con puntuación'} · puntos obtenidos ÷ rondas jugadas, ponderado por torneo.`
                : `${profile.scoredTournaments} ${profile.scoredTournaments === 1 ? 'scored tournament' : 'scored tournaments'} · points scored ÷ rounds played, weighted across tournaments.`}
            </p>
          </div>
          {profile.totalRounds > 0 ? (
            <span className="snapshot-chip">
              {formatScore(profile.totalPoints)} / {profile.totalRounds} pts
            </span>
          ) : null}
        </div>

        <div className="stat-strip tournament-score-strip">
          <div className="stat-card">
            <Target size={18} />
            <strong>{formatPct(profile.overallScorePercent)}</strong>
            <span>{isEs ? 'Score total' : 'Overall score'}</span>
          </div>
          <div className="stat-card">
            <Trophy size={18} />
            <strong>{profile.totalTournaments}</strong>
            <span>
              {isEs
                ? `Torneos · ${profile.finalTournaments} finales`
                : `Tournaments · ${profile.finalTournaments} final`}
            </span>
          </div>
          <div className="stat-card">
            <Activity size={18} />
            <strong>{profile.averagePerformance ?? '—'}</strong>
            <span>
              {isEs ? 'Performance media' : 'Avg performance'}
              {profile.bestPerformance !== null ? ` · ${profile.bestPerformance} max` : ''}
            </span>
          </div>
          <div className="stat-card">
            <Medal size={18} />
            <strong>{bestRank ? `#${bestRank.rank}` : '—'}</strong>
            <span>
              {bestRank
                ? isEs
                  ? `Mejor puesto · de ${bestRank.playersCount}${topPercent ? ` · top ${topPercent}%` : ''}`
                  : `Best rank · of ${bestRank.playersCount}${topPercent ? ` · top ${topPercent}%` : ''}`
                : isEs
                  ? 'Mejor puesto'
                  : 'Best rank'}
            </span>
          </div>
        </div>

        <div className="tournament-facts">
          <span className="snapshot-chip">
            {isEs ? 'Podios' : 'Podiums'} <strong>{profile.podiumFinishes}</strong>
          </span>
          <span className="snapshot-chip">
            {isEs ? 'Top 10%' : 'Top 10%'} <strong>{profile.top10PercentFinishes}</strong>
          </span>
          {profile.scoreSpread !== null ? (
            <span className="snapshot-chip" title={isEs ? 'Menos es más consistente.' : 'Lower is more consistent.'}>
              {isEs ? 'Dispersión' : 'Score spread'} <strong>±{formatNumber(profile.scoreSpread, locale)}%</strong>
            </span>
          ) : null}
          {profile.last5ScorePercent !== null ? (
            <span className="snapshot-chip">
              {isEs ? 'Últimos 5' : 'Last 5'} <strong>{formatPct(profile.last5ScorePercent)}</strong>
              {profile.trend !== null ? (
                <em className={profile.trend >= 0 ? 'trend-up' : 'trend-down'}>
                  {' '}
                  ({profile.trend >= 0 ? '+' : ''}
                  {formatNumber(profile.trend, locale)}%)
                </em>
              ) : null}
            </span>
          ) : null}
        </div>
      </article>

      <article className="coach-card tournament-results-card">
        <div className="coach-card__head">
          <div>
            <h3>
              <Trophy size={17} /> {isEs ? 'Resultados por torneo' : 'Tournament results'}
            </h3>
            <p className="muted chart-sub">
              {isEs
                ? 'Puntos, score, puesto y performance de cada torneo importado.'
                : 'Points, score, rank and performance from every imported tournament.'}
            </p>
          </div>
          <span className="soft-badge">{profile.totalTournaments}</span>
        </div>

        <div className="table-scroll">
          <table className="repertoire-table tournament-results-table">
            <thead>
              <tr>
                <th className="align-left">{isEs ? 'Torneo' : 'Tournament'}</th>
                <th>{isEs ? 'Puntos' : 'Points'}</th>
                <th>Score</th>
                <th>{isEs ? 'Puesto' : 'Rank'}</th>
                <th>Perf.</th>
                <th aria-label={isEs ? 'Abrir' : 'Open'} />
              </tr>
            </thead>
            <tbody>
              {visible.map((tournament) => (
                <tr key={tournament.id}>
                  <td className="align-left">
                    <Link to={`/tournament/${tournament.id}`} className="tournament-result-name">
                      <strong>{tournament.name}</strong>
                      <small>
                        {formatDate(tournament.dateText, locale)} · {statusLabel(tournament, isEs)}
                      </small>
                    </Link>
                  </td>
                  <td>
                    {formatScore(tournament.points)}
                    {tournament.totalRounds ? `/${tournament.totalRounds}` : ''}
                  </td>
                  <td>
                    {tournament.scorePercent !== null ? (
                      <span className="score-cell">
                        <span className={`score-bar score-bar--${scoreTone(tournament.scorePercent)}`}>
                          <span style={{ width: `${tournament.scorePercent}%` }} />
                        </span>
                        <strong>{formatPct(tournament.scorePercent)}</strong>
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    {tournament.rank !== null ? (
                      <span className="rank-cell">
                        #{tournament.rank}
                        {tournament.playersCount ? <small>/{tournament.playersCount}</small> : null}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{tournament.performance ?? '—'}</td>
                  <td>
                    <Link
                      to={`/tournament/${tournament.id}`}
                      className="table-row-arrow"
                      aria-label={isEs ? `Abrir ${tournament.name}` : `Open ${tournament.name}`}
                    >
                      <ArrowRight size={14} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {profile.results.length > PREVIEW_COUNT ? (
          <button
            type="button"
            className="button button--outline button--sm tournament-results-more"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            {expanded
              ? isEs
                ? 'Ver menos'
                : 'Show less'
              : isEs
                ? `Ver todos (${profile.results.length})`
                : `Show all (${profile.results.length})`}
          </button>
        ) : null}
      </article>
    </>
  )
}
