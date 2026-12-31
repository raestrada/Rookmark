import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Brain,
  Cpu,
  Database,
  Dumbbell,
  Heart,
  Images,
  Sparkles,
  Swords,
  Upload,
  Users
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useNavigate } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { FederationFlag } from '../components/FederationFlag'
import type { DatabaseStats } from '../db/database'
import type { FollowedPlayer, Tournament } from '../types'
import { asset } from '../lib/assets'
import { formatDate } from '../lib/utils'
import { ImportDialog } from '../components/ImportDialog'
import { LandingShowcaseCarousel } from '../components/LandingShowcaseCarousel'
import { LoadingState } from '../components/LoadingState'

export function DashboardPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const navigate = useNavigate()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [stats, setStats] = useState<DatabaseStats>({ tournaments: 0, players: 0, games: 0, following: 0 })
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [importOpen, setImportOpen] = useState(false)
  const [seeding, setSeeding] = useState(false)
  const [showShowcase, setShowShowcase] = useState(false)
  const showcaseInitializedRef = useRef(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError(null)
    Promise.all([db.stats(), Promise.resolve(db.listTournaments()), Promise.resolve(db.listFollowing())])
      .then(([nextStats, nextTournaments, nextFollowing]) => {
        if (!active) return
        setStats(nextStats)
        setTournaments(nextTournaments)
        setFollowing(nextFollowing)
        if (!showcaseInitializedRef.current) {
          showcaseInitializedRef.current = true
          // Open the feature tour by default in the empty landing/welcome state.
          setShowShowcase(nextTournaments.length === 0 && nextStats.games === 0)
        }
        setLoading(false)
      })
      .catch((err) => {
        if (!active) return
        setLoadError(err instanceof Error ? err.message : String(err))
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [db, revision, reloadTick])

  const seed = async () => {
    setSeeding(true)
    try {
      const { seedDemoData } = await import('../db/demo')
      await seedDemoData(db)
      refresh()
      showToast(intl.formatMessage({ id: 'import.demoLoaded' }), 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSeeding(false)
    }
  }

  const hasData = tournaments.length > 0 || stats.games > 0
  const isEs = locale.startsWith('es')

  if (loadError) {
    return (
      <div className="page page--home">
        <div className="error-boundary-card" role="alert">
          <h2>{isEs ? 'No se pudo cargar el panel inicial' : 'Failed to load dashboard'}</h2>
          <p className="muted">{loadError}</p>
          <div className="error-boundary-card__actions">
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={() => setReloadTick((v) => v + 1)}
            >
              {intl.formatMessage({ id: 'common.retry' })}
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="page page--home">
        <LoadingState
          title={intl.formatMessage({ id: 'common.loading' })}
          subtitle={isEs ? 'Leyendo estadísticas desde SQLite local.' : 'Reading statistics from local SQLite.'}
        />
      </div>
    )
  }

  return (
    <div className="page page--home">
      {hasData ? (
        <header className="workspace-banner">
          <div className="workspace-banner__content">
            <span className="kicker">
              <span className="privacy-dot" />
              {intl.formatMessage({ id: 'common.localOnly' })}
            </span>
            <h1>Rookmark</h1>
            <div className="row-actions">
              <button className="button button--primary" onClick={() => setImportOpen(true)}>
                <Upload size={17} />
                {intl.formatMessage({ id: 'home.importTournament' })}
              </button>
              <button className="button button--outline" onClick={() => navigate('/analysis')}>
                <BarChart3 size={17} />
                {intl.formatMessage({ id: 'home.analyzeGame' })}
              </button>
              <button className="button button--outline" onClick={() => navigate('/play')}>
                <Swords size={17} />
                {intl.formatMessage({ id: 'home.playOnline' })}
              </button>
              <button
                type="button"
                className={`button ${showShowcase ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setShowShowcase((v) => !v)}
              >
                <Images size={17} />
                {isEs
                  ? showShowcase
                    ? 'Ocultar galería'
                    : 'Ver galería'
                  : showShowcase
                    ? 'Hide tour'
                    : 'Feature tour'}
              </button>
            </div>
          </div>
          <div className="workspace-banner__art" aria-hidden="true">
            <img src={asset('art/rookmark-hero.webp')} alt="" />
          </div>
        </header>
      ) : (
        <header className="workspace-banner workspace-banner--welcome">
          <div className="workspace-banner__content">
            <span className="kicker">
              <span className="privacy-dot" />
              {intl.formatMessage({ id: 'home.eyebrow' })}
            </span>
            <h1>{intl.formatMessage({ id: 'home.title' })}</h1>
            <p className="muted">{intl.formatMessage({ id: 'home.subtitle' })}</p>
            <div className="row-actions">
              <button type="button" className="button button--primary" onClick={() => setImportOpen(true)}>
                <Upload size={17} />
                {intl.formatMessage({ id: 'home.importTournament' })}
              </button>
              <button type="button" className="button button--outline" onClick={() => navigate('/analysis')}>
                <BarChart3 size={17} />
                {intl.formatMessage({ id: 'home.analyzeGame' })}
              </button>
              <button type="button" className="button button--outline" onClick={() => navigate('/play')}>
                <Swords size={17} />
                {intl.formatMessage({ id: 'home.playOnline' })}
              </button>
              <button type="button" className="button button--ghost" onClick={seed} disabled={seeding}>
                <Sparkles size={17} />
                {seeding ? intl.formatMessage({ id: 'common.loading' }) : intl.formatMessage({ id: 'home.loadDemo' })}
              </button>
              <button
                type="button"
                className={`button ${showShowcase ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setShowShowcase((v) => !v)}
              >
                <Images size={17} />
                {isEs
                  ? showShowcase
                    ? 'Ocultar galería'
                    : 'Explorar galería'
                  : showShowcase
                    ? 'Hide tour'
                    : 'Feature tour'}
              </button>
            </div>
          </div>
          <div className="workspace-banner__art" aria-hidden="true">
            <img src={asset('art/rookmark-hero.webp')} alt="" />
          </div>
        </header>
      )}

      {showShowcase ? <LandingShowcaseCarousel isEs={isEs} /> : null}

      {hasData ? (
        <section className="stat-strip" aria-label="Rookmark">
          {[
            { icon: BookOpen, label: 'home.statsTournaments', value: stats.tournaments },
            { icon: Users, label: 'home.statsPlayers', value: stats.players },
            { icon: BarChart3, label: 'home.statsGames', value: stats.games },
            { icon: Heart, label: 'home.statsFollowing', value: stats.following }
          ].map(({ icon: Icon, label, value }) => (
            <div className="stat-card" key={label}>
              <Icon size={18} />
              <strong>{value}</strong>
              <span>{intl.formatMessage({ id: label })}</span>
            </div>
          ))}
        </section>
      ) : null}

      {!hasData ? (
        <section
          className="landing-pillars landing-pillars--compact"
          aria-label={isEs ? 'Capacidades de Rookmark' : 'Rookmark features'}
        >
          <article className="pillar-card pillar-card--accent">
            <div className="pillar-card__icon">
              <Swords size={20} />
            </div>
            <span className="kicker">
              {isEs ? 'Jugar en línea · Chat · Profesores' : 'Play Online · Live Chat · Coaches'}
            </span>
            <h2>{isEs ? 'Salas en vivo y revisión colaborativa' : 'Live rooms & collaborative Stockfish review'}</h2>
            <p>
              {isEs
                ? 'Juega con reloj, chat y clic o arrastre; revisa con Stockfish + Maia-3 sincronizados y archiva cada sesión por alumno.'
                : 'Play with clocks, chat, and click or drag; review with synced Stockfish + Maia-3 and archive sessions by student locally.'}
            </p>
          </article>

          <article className="pillar-card">
            <div className="pillar-card__icon">
              <Brain size={20} />
            </div>
            <span className="kicker">{isEs ? 'Clones Maia ONNX · Preparación' : 'Maia ONNX Clones · Match Prep'}</span>
            <h2>{isEs ? 'Perfiles, clones y simulador Suizo' : 'Player clones, prep & Swiss forecasting'}</h2>
            <p>
              {isEs
                ? 'Sincroniza FIDE, Lichess y Chess.com, practica sparring contra clones y proyecta torneos suizos Monte Carlo.'
                : 'Sync FIDE, Lichess & Chess.com, spar against opponent clones, and forecast Swiss tournaments with Monte Carlo.'}
            </p>
          </article>

          <article className="pillar-card">
            <div className="pillar-card__icon">
              <Cpu size={20} />
            </div>
            <span className="kicker">Stockfish WASM · Maia-3 + SRS</span>
            <h2>{isEs ? 'Análisis PGN en lote y ejercicios reales' : 'Batch PGN analysis & real-game exercises'}</h2>
            <p>
              {isEs
                ? 'Evalúa partidas localmente con libro ECO, Compás Maia-3, buscador FEN y entrenamiento de debilidades con SRS.'
                : 'Analyze PGNs locally with ECO detection, Maia-3 Human Compass, FEN search, and SRS weakness training.'}
            </p>
          </article>

          <article className="pillar-card">
            <div className="pillar-card__icon">
              <Database size={20} />
            </div>
            <span className="kicker">
              {isEs ? 'SQLite local · Clubes · Asistente IA' : 'Local SQLite · Clubs · AI SQL'}
            </span>
            <h2>{isEs ? 'Torneos, clubes y consultas SQL con IA' : 'Standings, clubs & AI SQL queries'}</h2>
            <p>
              {isEs
                ? 'Todo vive offline en tu dispositivo: importa Chess-Results, compara clubes, consulta SQL con IA y exporta en .sqlite.'
                : 'Everything stays offline on your device: import Chess-Results, compare clubs, query SQL with AI, and export .sqlite backups.'}
            </p>
          </article>
        </section>
      ) : null}

      <section className="exercise-spotlight">
        <div className="exercise-spotlight__copy">
          <span className="kicker">
            <Dumbbell size={13} /> {isEs ? 'Ejercicios con contexto real' : 'Exercises with real context'}
          </span>
          <h2>
            {isEs
              ? 'Entrena errores y decisiones de partidas reales, no puzzles genéricos'
              : 'Train mistakes and decisions from real games, not generic puzzles'}
          </h2>
          <p>
            {isEs
              ? 'El plan de ejercicios se genera desde las partidas analizadas de la base que sigues. Cada posición conserva su torneo, fase, color y motivo: debilidad para corregir o refuerzo para mantener.'
              : 'The exercise plan is generated from analyzed games in the database you follow. Every position keeps its tournament, phase, color and reason: a weakness to fix or a strength to keep.'}
          </p>
          <ul className="exercise-spotlight__points">
            <li>{isEs ? 'Aperturas, medio juego y finales' : 'Openings, middlegame and endgames'}</li>
            <li>{isEs ? 'Debilidades y refuerzos reales' : 'Real weaknesses and strengths'}</li>
            <li>{isEs ? 'Stockfish local, sin subir partidas' : 'Local Stockfish, no uploads'}</li>
          </ul>
        </div>
        <div className="exercise-spotlight__cta">
          <Link to="/exercises" className="button button--primary">
            <Dumbbell size={16} />
            {isEs ? 'Abrir ejercicios' : 'Open exercises'} <ArrowRight size={15} />
          </Link>
          <small>
            {isEs
              ? 'Basado en tus jugadores seguidos y su biblioteca.'
              : 'Based on your followed players and their library.'}
          </small>
        </div>
      </section>

      {hasData && tournaments.length === 0 ? (
        <section className="empty-shelf">
          <div className="empty-shelf__art" aria-hidden="true">
            <div className="mini-board">
              {Array.from({ length: 64 }).map((_, index) => (
                <span key={index} className={(Math.floor(index / 8) + index) % 2 === 0 ? 'light' : 'dark'} />
              ))}
            </div>
            <span className="empty-shelf__piece">♜</span>
          </div>
          <div>
            <h2>{intl.formatMessage({ id: 'home.emptyTitle' })}</h2>
            <p>{intl.formatMessage({ id: 'home.emptyCopy' })}</p>
            <div className="row-actions">
              <button className="button button--primary" onClick={seed} disabled={seeding}>
                <Sparkles size={17} />
                {seeding ? intl.formatMessage({ id: 'common.loading' }) : intl.formatMessage({ id: 'home.loadDemo' })}
              </button>
              <button className="button button--ghost" onClick={() => setImportOpen(true)}>
                <Upload size={17} />
                {intl.formatMessage({ id: 'common.import' })}
              </button>
            </div>
          </div>
        </section>
      ) : hasData ? (
        <div className="dashboard-grid">
          <section className="section-block">
            <div className="section-heading">
              <div>
                <span className="kicker">{intl.formatMessage({ id: 'home.recent' })}</span>
                <h2>{intl.formatMessage({ id: 'nav.tournaments' })}</h2>
              </div>
              <Link className="text-link" to="/tournaments">
                {intl.formatMessage({ id: 'common.viewAll' })} <ArrowRight size={15} />
              </Link>
            </div>
            <div className="tournament-list">
              {tournaments.slice(0, 4).map((tournament) => (
                <Link to={`/tournament/${tournament.id}`} className="tournament-row" key={tournament.id}>
                  <div className="fed-monogram">{tournament.federation ?? '♜'}</div>
                  <div className="tournament-row__body">
                    <div className="title-row">
                      <strong>{tournament.name}</strong>
                      {tournament.isDemo ? (
                        <span className="soft-badge">{intl.formatMessage({ id: 'tournament.demoBadge' })}</span>
                      ) : null}
                      <span className={`snapshot-status ${tournament.isFinal ? 'is-final' : 'is-partial'}`}>
                        {intl.formatMessage({ id: tournament.isFinal ? 'tournament.final' : 'tournament.notFinal' })}
                      </span>
                    </div>
                    <span>
                      {formatDate(tournament.dateText, locale)} ·{' '}
                      {intl.formatMessage({ id: 'common.playersCount' }, { count: tournament.playersCount })}
                    </span>
                  </div>
                  <ArrowRight size={17} />
                </Link>
              ))}
            </div>
          </section>

          <section className="section-block">
            <div className="section-heading">
              <div>
                <span className="kicker">{intl.formatMessage({ id: 'home.followingTitle' })}</span>
                <h2>{intl.formatMessage({ id: 'nav.following' })}</h2>
              </div>
              <Link className="text-link" to="/following">
                {intl.formatMessage({ id: 'common.viewAll' })} <ArrowRight size={15} />
              </Link>
            </div>
            {following.length ? (
              <div className="follow-mini-list">
                {following.slice(0, 4).map((player) => (
                  <Link to={`/following/${player.id}`} className="follow-mini" key={player.id}>
                    <div className="player-avatar player-avatar--small">{player.name.slice(0, 1)}</div>
                    <div>
                      <strong>{player.name}</strong>
                      <span>
                        <FederationFlag code={player.federation} /> · {player.tournamentsCount}{' '}
                        {intl.formatMessage({ id: 'following.tournaments' }).toLocaleLowerCase()}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="empty-copy">{intl.formatMessage({ id: 'home.followingEmpty' })}</p>
            )}
          </section>
        </div>
      ) : null}

      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  )
}
