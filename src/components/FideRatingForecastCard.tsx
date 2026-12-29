import { useState } from 'react'
import { ChevronDown, Info, TrendingUp } from 'lucide-react'
import type { FideModalityForecast, FideNextMonthForecast, FideRatingModality } from '../engine/fideRatingForecast'

const MODALITIES: Array<{ key: FideRatingModality; es: string; en: string }> = [
  { key: 'standard', es: 'Clásico', en: 'Standard' },
  { key: 'rapid', es: 'Rápido', en: 'Rapid' },
  { key: 'blitz', es: 'Blitz', en: 'Blitz' }
]

function monthLabel(key: string, locale: string): string {
  const [year, month] = key.split('-').map(Number)
  if (!year || !month) return key
  const label = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(year, month - 1, 1))
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function signed(value: number): string {
  if (value > 0) return `+${value}`
  if (value < 0) return `−${Math.abs(value)}`
  return '0'
}

function describeForecast(
  forecast: FideModalityForecast,
  isEs: boolean,
  currentMonth: string
): {
  currentLabel: string
  value: string
  badge: string | null
  badgeTone: 'positive' | 'negative' | 'neutral' | 'new'
  detail: string
  extra: string | null
} {
  const currentLabel =
    forecast.startRating !== null
      ? forecast.startRatingSource === 'standard-fallback'
        ? isEs
          ? `Base clásico ${forecast.startRating}`
          : `Standard base ${forecast.startRating}`
        : `${isEs ? 'Actual' : 'Current'} ${forecast.startRating}`
      : isEs
        ? 'Sin rating FIDE'
        : 'No FIDE rating'
  const tournamentsLabel = `${forecast.tournaments} ${
    forecast.tournaments === 1 ? (isEs ? 'torneo' : 'event') : isEs ? 'torneos' : 'events'
  }`

  if (forecast.status === 'rated' || forecast.status === 'no-games') {
    const change = forecast.change ?? 0
    return {
      currentLabel,
      value: forecast.projectedRating !== null ? String(forecast.projectedRating) : '—',
      badge: forecast.games === 0 ? (isEs ? 'Sin cambios' : 'Unchanged') : signed(change),
      badgeTone: change > 0 ? 'positive' : change < 0 ? 'negative' : 'neutral',
      detail:
        forecast.games > 0
          ? isEs
            ? `${forecast.games} partidas · ${tournamentsLabel} en ${currentMonth} · K=${forecast.kFactor ?? '—'}`
            : `${forecast.games} games · ${tournamentsLabel} in ${currentMonth} · K=${forecast.kFactor ?? '—'}`
          : isEs
            ? `Sin partidas computables en ${currentMonth}; se mantiene.`
            : `No countable games in ${currentMonth}; rating unchanged.`,
      extra: null
    }
  }
  if (forecast.status === 'new-rating') {
    return {
      currentLabel,
      value: forecast.projectedRating !== null ? `~${forecast.projectedRating}` : '—',
      badge: isEs ? 'Primer rating' : 'First rating',
      badgeTone: 'new',
      detail: isEs
        ? `${forecast.games} partidas vs rivales con Elo · ${tournamentsLabel} (últimos 26 meses)`
        : `${forecast.games} games vs rated opponents · ${tournamentsLabel} (last 26 months)`,
      extra: null
    }
  }
  if (forecast.status === 'needs-more-games') {
    return {
      currentLabel,
      value: isEs ? 'Sin rating aún' : 'Unrated yet',
      badge:
        forecast.gamesNeeded !== null
          ? isEs
            ? `Faltan ${forecast.gamesNeeded}`
            : `${forecast.gamesNeeded} to go`
          : null,
      badgeTone: 'neutral',
      detail: isEs
        ? `${forecast.games}/5 partidas vs rivales con Elo · ${tournamentsLabel}`
        : `${forecast.games}/5 games vs rated opponents · ${tournamentsLabel}`,
      extra:
        forecast.calculatedRating !== null
          ? isEs
            ? `Estimación provisional ~${forecast.calculatedRating}`
            : `Provisional estimate ~${forecast.calculatedRating}`
          : null
    }
  }
  if (forecast.status === 'below-floor') {
    return {
      currentLabel,
      value: isEs ? 'Sin rating' : 'Unrated',
      badge: forecast.startRating !== null ? (isEs ? 'Bajo 1400' : 'Below 1400') : null,
      badgeTone: 'negative',
      detail:
        forecast.calculatedRating !== null
          ? isEs
            ? `${forecast.startRating !== null ? 'Quedaría' : 'Estimación'} en ~${forecast.calculatedRating} (<1400, mínimo FIDE).`
            : `${forecast.startRating !== null ? 'Would drop' : 'Estimate'} to ~${forecast.calculatedRating} (<1400 FIDE floor).`
          : isEs
            ? 'El cálculo queda por debajo de 1400.'
            : 'Calculation stays below the 1400 floor.',
      extra: null
    }
  }
  return {
    currentLabel,
    value: isEs ? 'Sin rating' : 'Unrated',
    badge: null,
    badgeTone: 'neutral',
    detail: isEs
      ? `Sin partidas computables en ${currentMonth} ni en los últimos 26 meses.`
      : `No countable games in ${currentMonth} or the last 26 months.`,
    extra: null
  }
}

export function FideRatingForecastCard({
  forecast,
  isEs,
  locale
}: {
  forecast: FideNextMonthForecast
  isEs: boolean
  locale: string
}) {
  const [open, setOpen] = useState(false)
  const currentMonth = monthLabel(forecast.currentMonthKey, locale)
  const nextMonth = monthLabel(forecast.nextMonthKey, locale)
  return (
    <section className="fide-forecast-card">
      <button
        type="button"
        className="fide-forecast-card__head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="fide-forecast-card__heading">
          <span className="kicker">
            <TrendingUp size={13} /> {isEs ? 'Próxima lista FIDE' : 'Next FIDE list'} · {nextMonth}
          </span>
          <strong className="fide-forecast-card__title">
            {isEs ? 'Elo estimado para el próximo mes' : 'Estimated rating for next month'}
          </strong>
        </span>
        <span className="fide-forecast-card__head-actions">
          <span className="soft-badge">{isEs ? 'Estimación con reglas FIDE' : 'FIDE-rules estimate'}</span>
          <ChevronDown
            size={16}
            className={open ? 'fide-forecast-card__chevron is-open' : 'fide-forecast-card__chevron'}
          />
        </span>
      </button>

      {open ? (
        <>
          <div className="fide-forecast-grid">
            {MODALITIES.map(({ key, es, en }) => {
              const modalityForecast = forecast[key]
              const info = describeForecast(modalityForecast, isEs, currentMonth)
              return (
                <article className="fide-forecast-tile" key={key}>
                  <div className="fide-forecast-tile__top">
                    <span className="fide-forecast-tile__label">{isEs ? es : en}</span>
                    <small>{info.currentLabel}</small>
                  </div>
                  <div className="fide-forecast-tile__value-row">
                    <strong>{info.value}</strong>
                    {info.badge ? (
                      <span className={`fide-forecast-badge is-${info.badgeTone}`}>{info.badge}</span>
                    ) : null}
                  </div>
                  <p>{info.detail}</p>
                  {info.extra ? <small className="fide-forecast-tile__extra">{info.extra}</small> : null}
                </article>
              )
            })}
          </div>

          <div className="fide-forecast-card__note">
            <Info size={13} />
            <span>
              {isEs
                ? `Basado en los torneos conocidos de ${currentMonth} y, para primeras calificaciones, la ventana FIDE de 26 meses. Fórmula Elo con K 40/20/10, tope de 400 puntos, mínimo 5 partidas contra rivales con Elo y piso 1400 (máximo inicial 2200).`
                : `Based on known ${currentMonth} events and, for first ratings, FIDE's 26-month window. Elo formula with K 40/20/10, 400-point cap, at least 5 games vs rated opponents and a 1400 floor (2200 initial cap).`}
              {forecast.usedTournamentEstimates
                ? isEs
                  ? ' Algunos torneos sin emparejamientos se aproximaron con sus puntos y performance.'
                  : ' Events without pairings were approximated from points and performance.'
                : ''}{' '}
              {isEs
                ? 'No es el valor oficial: puede variar por redondeos, reportes y elegibilidad FIDE.'
                : 'Not the official value: rounding, reporting and FIDE eligibility can change it.'}
            </span>
          </div>
        </>
      ) : null}
    </section>
  )
}
