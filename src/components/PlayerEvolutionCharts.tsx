import { useMemo, useState } from 'react'
import { ArrowRight, Target, TrendingUp, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useLocale } from '../contexts/LocaleContext'
import { formatDate } from '../lib/utils'
import type { PlayerGameSummary } from '../engine/playerProfile'

export interface TournamentHistoryPoint {
  id: string
  name: string
  dateText: string | null
  rank: number | null
  playersCount: number
  points: number | null
  totalRounds: number | null
  performance: number | null
  scorePercent: number | null
}

interface PlayerEvolutionChartsProps {
  tournaments: TournamentHistoryPoint[]
  games: PlayerGameSummary[]
}

function parseDateTimestamp(raw: string | null | undefined): number {
  if (!raw) return 0
  const iso = raw.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (iso) {
    return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime()
  }
  const dmy = raw.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/)
  if (dmy) {
    return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])).getTime()
  }
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

function shortDateLabel(raw: string | null | undefined, locale: string): string {
  const ts = parseDateTimestamp(raw)
  if (!ts) return '—'
  try {
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(ts))
  } catch {
    return raw?.slice(0, 10) ?? '—'
  }
}

export function PlayerEvolutionCharts({ tournaments, games }: PlayerEvolutionChartsProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')

  const [hoveredTournamentIdx, setHoveredTournamentIdx] = useState<number | null>(null)
  const [hoveredGameIdx, setHoveredGameIdx] = useState<number | null>(null)

  const tournamentSeries = useMemo(() => {
    return tournaments
      .filter((t) => t.scorePercent !== null || t.points !== null)
      .map((t) => {
        const pct =
          t.scorePercent !== null
            ? t.scorePercent
            : t.points !== null && t.totalRounds && t.totalRounds > 0
              ? Math.min(100, Math.round((t.points / t.totalRounds) * 100))
              : t.points !== null
                ? Math.min(100, Math.round((t.points / 7) * 100))
                : 0
        return { ...t, pct, ts: parseDateTimestamp(t.dateText) }
      })
      .sort((a, b) => a.ts - b.ts)
  }, [tournaments])

  const gameSeries = useMemo(() => {
    return games
      .filter((g) => g.analyzed && g.accuracy !== null)
      .map((g, idx) => ({
        ...g,
        acc: g.accuracy!,
        ts: parseDateTimestamp(g.game.date) || idx
      }))
      .sort((a, b) => a.ts - b.ts)
  }, [games])

  const tournamentStats = useMemo(() => {
    if (!tournamentSeries.length) return null
    const avgPct = Math.round(tournamentSeries.reduce((s, t) => s + t.pct, 0) / tournamentSeries.length)
    const best = [...tournamentSeries].sort((a, b) => b.pct - a.pct || (a.rank ?? 999) - (b.rank ?? 999))[0]
    const last5 = tournamentSeries.slice(-5)
    const prev5 = tournamentSeries.slice(-10, -5)
    const avgLast5 = Math.round(last5.reduce((s, t) => s + t.pct, 0) / last5.length)
    const avgPrev5 = prev5.length ? Math.round(prev5.reduce((s, t) => s + t.pct, 0) / prev5.length) : null
    const delta = avgPrev5 !== null ? avgLast5 - avgPrev5 : null
    return { avgPct, best, avgLast5, delta }
  }, [tournamentSeries])

  const accuracyStats = useMemo(() => {
    if (!gameSeries.length) return null
    const avgAcc = Math.round((gameSeries.reduce((s, g) => s + g.acc, 0) / gameSeries.length) * 10) / 10
    const best = [...gameSeries].sort((a, b) => b.acc - a.acc)[0]
    const half = Math.max(1, Math.floor(gameSeries.length / 2))
    const firstHalf = gameSeries.slice(0, half)
    const secondHalf = gameSeries.slice(-half)
    const firstAvg = firstHalf.reduce((s, g) => s + g.acc, 0) / firstHalf.length
    const secondAvg = secondHalf.reduce((s, g) => s + g.acc, 0) / secondHalf.length
    const delta = gameSeries.length >= 4 ? Math.round((secondAvg - firstAvg) * 10) / 10 : null
    return { avgAcc, best, delta }
  }, [gameSeries])

  const W = 720
  const H = 220
  const PAD_L = 40
  const PAD_R = 18
  const PAD_T = 18
  const PAD_B = 34
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B

  const xPos = (index: number, count: number) =>
    count <= 1 ? PAD_L + plotW / 2 : PAD_L + (index / (count - 1)) * plotW
  const yPos = (value: number) => PAD_T + plotH - (Math.max(0, Math.min(100, value)) / 100) * plotH

  const activeTournament =
    hoveredTournamentIdx !== null ? tournamentSeries[hoveredTournamentIdx] : tournamentSeries[tournamentSeries.length - 1]
  const activeGame =
    hoveredGameIdx !== null ? gameSeries[hoveredGameIdx] : gameSeries[gameSeries.length - 1]

  return (
    <div className="evolution-stack">
      {/* Chart 1: Tournament-by-tournament performance */}
      <article className="coach-card chart-card">
        <div className="coach-card__head">
          <div>
            <h3>
              <Trophy size={17} /> {isEs ? 'Rendimiento torneo a torneo' : 'Tournament-by-tournament performance'}
            </h3>
            <p className="muted chart-sub">
              {isEs
                ? 'Evolución del porcentaje de puntos obtenidos en cada torneo de Chess-Results.'
                : 'Score percentage progression across each Chess-Results tournament.'}
            </p>
          </div>
          {tournamentStats ? (
            <div className="chart-kpis">
              <span className="snapshot-chip">
                {isEs ? 'Promedio' : 'Avg'}: <strong>{tournamentStats.avgPct}%</strong>
              </span>
              <span className="snapshot-chip">
                {isEs ? 'Últimos 5' : 'Last 5'}: <strong>{tournamentStats.avgLast5}%</strong>
                {tournamentStats.delta !== null ? (
                  <em className={tournamentStats.delta >= 0 ? 'trend-up' : 'trend-down'}>
                    {' '}
                    ({tournamentStats.delta >= 0 ? '+' : ''}
                    {tournamentStats.delta}%)
                  </em>
                ) : null}
              </span>
            </div>
          ) : null}
        </div>

        {tournamentSeries.length >= 2 ? (
          <>
            <div className="chart-wrap">
              <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Tournament performance evolution">
                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = yPos(tick)
                  return (
                    <g key={tick}>
                      <line x1={PAD_L} y1={y} x2={W - PAD_R} y2={y} className="chart-grid" />
                      <text x={PAD_L - 8} y={y + 4} textAnchor="end" className="chart-axis-text">
                        {tick}%
                      </text>
                    </g>
                  )
                })}

                <polygon
                  className="chart-area chart-area--accent"
                  points={`${xPos(0, tournamentSeries.length)},${PAD_T + plotH} ${tournamentSeries
                    .map((t, i) => `${xPos(i, tournamentSeries.length)},${yPos(t.pct)}`)
                    .join(' ')} ${xPos(tournamentSeries.length - 1, tournamentSeries.length)},${PAD_T + plotH}`}
                />

                <polyline
                  className="chart-line chart-line--accent"
                  points={tournamentSeries
                    .map((t, i) => `${xPos(i, tournamentSeries.length)},${yPos(t.pct)}`)
                    .join(' ')}
                />

                {tournamentSeries.map((t, i) => {
                  const cx = xPos(i, tournamentSeries.length)
                  const cy = yPos(t.pct)
                  const isActive =
                    hoveredTournamentIdx === i || (hoveredTournamentIdx === null && i === tournamentSeries.length - 1)
                  const showLabel =
                    i === 0 ||
                    i === tournamentSeries.length - 1 ||
                    i % Math.max(1, Math.ceil(tournamentSeries.length / 6)) === 0
                  return (
                    <g
                      key={t.id}
                      className="chart-point-group"
                      onMouseEnter={() => setHoveredTournamentIdx(i)}
                      onFocus={() => setHoveredTournamentIdx(i)}
                      tabIndex={0}
                    >
                      <circle cx={cx} cy={cy} r={isActive ? 6 : 4} className={`chart-dot chart-dot--accent ${isActive ? 'is-active' : ''}`} />
                      <circle cx={cx} cy={cy} r={14} fill="transparent" />
                      {showLabel ? (
                        <text x={cx} y={H - 10} textAnchor="middle" className="chart-axis-text">
                          {shortDateLabel(t.dateText, locale)}
                        </text>
                      ) : null}
                    </g>
                  )
                })}
              </svg>
            </div>

            {activeTournament ? (
              <Link to={`/tournament/${activeTournament.id}`} className="chart-inspector">
                <div>
                  <strong>{activeTournament.name}</strong>
                  <small>
                    {formatDate(activeTournament.dateText, locale)} · #{activeTournament.rank ?? '—'}/{activeTournament.playersCount}
                    {activeTournament.points !== null
                      ? ` · ${activeTournament.points}${activeTournament.totalRounds ? `/${activeTournament.totalRounds}` : ''} pts`
                      : ''}
                    {activeTournament.performance ? ` · Perf. ${activeTournament.performance}` : ''}
                  </small>
                </div>
                <span className="chart-inspector__metric">
                  <strong>{activeTournament.pct}%</strong>
                  <ArrowRight size={14} />
                </span>
              </Link>
            ) : null}
          </>
        ) : (
          <p className="empty-copy">
            {isEs
              ? 'Se necesitan al menos 2 torneos con puntuación para graficar la evolución.'
              : 'At least 2 tournaments with scores are needed to plot evolution.'}
          </p>
        )}
      </article>

      {/* Chart 2: Stockfish Accuracy over time */}
      <article className="coach-card chart-card">
        <div className="coach-card__head">
          <div>
            <h3>
              <Target size={17} /> {isEs ? 'Evolución de precisión (Stockfish)' : 'Stockfish accuracy evolution'}
            </h3>
            <p className="muted chart-sub">
              {isEs
                ? 'Precisión partida a partida en orden cronológico. Pasa el cursor o toca un punto para abrir la partida.'
                : 'Game-by-game accuracy in chronological order. Hover or tap any point to inspect.'}
            </p>
          </div>
          {accuracyStats ? (
            <div className="chart-kpis">
              <span className="snapshot-chip is-final">
                {isEs ? 'Media' : 'Avg'}: <strong>{accuracyStats.avgAcc}%</strong>
              </span>
              <span className="snapshot-chip">
                <TrendingUp size={12} /> {isEs ? 'Mejor' : 'Peak'}: <strong>{accuracyStats.best.acc}%</strong>
              </span>
              {accuracyStats.delta !== null ? (
                <span className="snapshot-chip">
                  {isEs ? 'Tendencia' : 'Trend'}:{' '}
                  <strong className={accuracyStats.delta >= 0 ? 'trend-up' : 'trend-down'}>
                    {accuracyStats.delta >= 0 ? '+' : ''}
                    {accuracyStats.delta}%
                  </strong>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {gameSeries.length >= 2 ? (
          <>
            <div className="chart-wrap">
              <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Stockfish accuracy evolution">
                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = yPos(tick)
                  return (
                    <g key={tick}>
                      <line x1={PAD_L} y1={y} x2={W - PAD_R} y2={y} className="chart-grid" />
                      <text x={PAD_L - 8} y={y + 4} textAnchor="end" className="chart-axis-text">
                        {tick}%
                      </text>
                    </g>
                  )
                })}

                <polygon
                  className="chart-area chart-area--success"
                  points={`${xPos(0, gameSeries.length)},${PAD_T + plotH} ${gameSeries
                    .map((g, i) => `${xPos(i, gameSeries.length)},${yPos(g.acc)}`)
                    .join(' ')} ${xPos(gameSeries.length - 1, gameSeries.length)},${PAD_T + plotH}`}
                />

                <polyline
                  className="chart-line chart-line--success"
                  points={gameSeries.map((g, i) => `${xPos(i, gameSeries.length)},${yPos(g.acc)}`).join(' ')}
                />

                {gameSeries.map((g, i) => {
                  const cx = xPos(i, gameSeries.length)
                  const cy = yPos(g.acc)
                  const isActive =
                    hoveredGameIdx === i || (hoveredGameIdx === null && i === gameSeries.length - 1)
                  const showLabel =
                    i === 0 ||
                    i === gameSeries.length - 1 ||
                    i % Math.max(1, Math.ceil(gameSeries.length / 6)) === 0
                  return (
                    <g
                      key={g.game.id}
                      className="chart-point-group"
                      onMouseEnter={() => setHoveredGameIdx(i)}
                      onFocus={() => setHoveredGameIdx(i)}
                      tabIndex={0}
                    >
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isActive ? 6.5 : 4.5}
                        className={`chart-dot chart-dot--${g.outcome === 'win' ? 'success' : g.outcome === 'loss' ? 'danger' : 'accent'} ${isActive ? 'is-active' : ''}`}
                      />
                      <circle cx={cx} cy={cy} r={14} fill="transparent" />
                      {showLabel ? (
                        <text x={cx} y={H - 10} textAnchor="middle" className="chart-axis-text">
                          {shortDateLabel(g.game.date, locale)}
                        </text>
                      ) : null}
                    </g>
                  )
                })}
              </svg>
            </div>

            {activeGame ? (
              <Link to={`/analysis?game=${activeGame.game.id}`} className="chart-inspector">
                <div>
                  <strong>
                    {activeGame.game.white} vs {activeGame.game.black}
                  </strong>
                  <small>
                    {activeGame.game.event ?? 'PGN'} · {activeGame.game.date ? formatDate(activeGame.game.date, locale) : '—'}
                    {activeGame.openingEco ? ` · ${activeGame.openingEco} ${activeGame.openingName}` : ''} · {activeGame.game.result}
                    {activeGame.acpl !== null ? ` · ${activeGame.acpl} CP` : ''}
                  </small>
                </div>
                <span className="chart-inspector__metric">
                  <strong>{activeGame.acc}%</strong>
                  <ArrowRight size={14} />
                </span>
              </Link>
            ) : null}
          </>
        ) : (
          <p className="empty-copy">
            {isEs
              ? 'Analiza al menos 2 partidas con Stockfish en lote para ver la curva de precisión.'
              : 'Analyze at least 2 games with Stockfish to display the accuracy curve.'}
          </p>
        )}
      </article>
    </div>
  )
}
