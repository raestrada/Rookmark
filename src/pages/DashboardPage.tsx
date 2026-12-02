import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Brain,
  Cpu,
  Crosshair,
  Database,
  Heart,
  Images,
  LockKeyhole,
  Sparkles,
  Swords,
  Trophy,
  Upload,
  Users
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useNavigate } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { seedDemoData } from '../db/demo'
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
              <button
                type="button"
                className={`button ${showShowcase ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setShowShowcase((v) => !v)}
              >
                <Images size={17} />
                {isEs ? (showShowcase ? 'Ocultar galería' : 'Ver galería') : (showShowcase ? 'Hide tour' : 'Feature tour')}
              </button>
            </div>
          </div>
          <div className="workspace-banner__art" aria-hidden="true">
            <img src={asset('art/rookmark-hero.webp')} alt="" />
          </div>
        </header>
      ) : (
        <section className="hero">
          <div className="hero__content">
            <span className="eyebrow">
              <span className="privacy-dot" />
              {intl.formatMessage({ id: 'home.eyebrow' })}
            </span>
            <h1>{intl.formatMessage({ id: 'home.title' })}</h1>
            <p>{intl.formatMessage({ id: 'home.subtitle' })}</p>
            <div className="hero__actions">
              <button className="button button--primary button--lg" onClick={() => setImportOpen(true)}>
                <Upload size={18} />
                {intl.formatMessage({ id: 'home.importTournament' })}
              </button>
              <button className="button button--glass button--lg" onClick={() => navigate('/analysis')}>
                <BarChart3 size={18} />
                {intl.formatMessage({ id: 'home.analyzeGame' })}
              </button>
              <button
                type="button"
                className="button button--glass button--lg"
                onClick={() => navigate('/following/compare?mode=sim')}
              >
                <Swords size={18} />
                {isEs ? 'Simulador en vivo' : 'Live Simulator'}
              </button>
            </div>
          </div>
          <div className="hero__art" aria-hidden="true">
            <img src={asset('art/rookmark-hero.webp')} alt="" fetchPriority="high" />
            <div className="hero__stamp">
              <img src={asset('icons/rookmark-mark.png')} alt="" />
              <span>Rookmark</span>
            </div>
          </div>
        </section>
      )}

      {hasData && showShowcase ? <LandingShowcaseCarousel isEs={isEs} compact /> : null}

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
        <>
          <section className="landing-highlights" aria-label={isEs ? 'Ventajas clave' : 'Key highlights'}>
            <span className="landing-highlight-pill">
              <LockKeyhole size={13} />
              {isEs ? 'SQLite 100% local · Sin servidor' : '100% local SQLite · Zero servers'}
            </span>
            <span className="landing-highlight-pill">
              <Brain size={13} />
              {isEs ? 'Maia Neural ONNX + Jugar vs Clon' : 'Maia Neural ONNX + Play vs Clone'}
            </span>
            <span className="landing-highlight-pill">
              <Cpu size={13} />
              {isEs ? 'Stockfish WASM + Mistake Trainer' : 'Stockfish WASM + Mistake Trainer'}
            </span>
            <span className="landing-highlight-pill">
              <Trophy size={13} />
              {isEs ? 'Simulador Suizo Davidson + Monte Carlo' : 'Davidson + Monte Carlo Swiss Simulator'}
            </span>
            <span className="landing-highlight-pill">
              <Database size={13} />
              {isEs ? 'Asistente IA SQL + Stockfish' : 'SQL + Stockfish AI Assistant'}
            </span>
            <span className="landing-highlight-pill">
              <Crosshair size={13} />
              {isEs ? 'FIDE + Lichess / Chess.com Auto-Sync' : 'FIDE + Lichess / Chess.com Auto-Sync'}
            </span>
          </section>

          <LandingShowcaseCarousel
            isEs={isEs}
            onLoadDemo={seed}
            onImport={() => setImportOpen(true)}
          />

          <section className="landing-pillars" aria-label={isEs ? 'Capacidades de Rookmark' : 'Rookmark features'}>
            <article className="pillar-card pillar-card--accent">
              <div className="pillar-card__icon">
                <Brain size={20} />
              </div>
              <span className="kicker">{isEs ? 'Maia ONNX · Jugar vs Clon' : 'Maia ONNX · Play vs Clone'}</span>
              <h2>{isEs ? 'Simulador en vivo, clones y Match N partidas' : 'Live Match Simulator, clones & N-Game series'}</h2>
              <p>
                {isEs
                  ? 'Enfrenta clones cognitivos jugada a jugada con libro real, política Boltzmann MultiPV o red neuronal Maia ONNX, proyección Monte Carlo en vivo, Jugar vs Clon y Match de N partidas.'
                  : 'Simulate move-by-move duels between player clones using opening books, Boltzmann MultiPV or Maia Neural ONNX, live Monte Carlo odds, interactive Play vs Clone, and N-Game series.'}
              </p>
            </article>

            <article className="pillar-card">
              <div className="pillar-card__icon">
                <Trophy size={20} />
              </div>
              <span className="kicker">{isEs ? 'Simulador Suizo · Davidson + IA' : 'Swiss Simulator · Davidson + AI'}</span>
              <h2>{isEs ? 'Pronóstico probabilístico y escenario real' : 'Probabilistic forecast & realistic scenario'}</h2>
              <p>
                {isEs
                  ? 'Simula torneos suizos con calibración Stockfish→FIDE, modelo Davidson, Escenario Real ronda por ronda con batacazos y Pronóstico GM IA exportable a HTML.'
                  : 'Simulate Swiss events with Stockfish-to-FIDE calibration, Davidson ternary odds, round-by-round Realistic Scenario with upsets, and exportable GM AI forecasts.'}
              </p>
            </article>

            <article className="pillar-card">
              <div className="pillar-card__icon">
                <Cpu size={20} />
              </div>
              <span className="kicker">Stockfish WASM · SRS + FEN</span>
              <h2>{isEs ? 'Análisis en lote, Mistake Trainer y buscador FEN' : 'Batch PGN, Mistake Trainer & FEN search'}</h2>
              <p>
                {isEs
                  ? 'Analiza bibliotecas PGN en tu CPU con libro ECO, precisión por fase, 8 arquetipos, filtro DGT, comentarista didáctico GM, búsqueda por posición FEN y repaso SRS de errores.'
                  : 'Batch-analyze full PGN libraries on your CPU with ECO detection, phase accuracy, 8 archetypes, DGT anomaly filtering, GM commentator, FEN search, and SRS Mistake Trainer.'}
              </p>
            </article>

            <article className="pillar-card">
              <div className="pillar-card__icon">
                <Crosshair size={20} />
              </div>
              <span className="kicker">{isEs ? 'FIDE · Lichess · Chess.com' : 'FIDE · Lichess · Chess.com'}</span>
              <h2>{isEs ? 'Perfiles, auto-sync online y árbol de aperturas' : 'Player profiles, online auto-sync & opening tree'}</h2>
              <p>
                {isEs
                  ? 'Sincroniza Elo y edad FIDE, descarga partidas de Lichess y Chess.com automáticamente, explora árboles de aperturas y prepara duelos H2H.'
                  : 'Sync official FIDE ratings and age, auto-import Lichess and Chess.com games, explore White/Black opening trees, and build H2H pre-game Match Prep reports.'}
              </p>
            </article>

            <article className="pillar-card">
              <div className="pillar-card__icon">
                <Database size={20} />
              </div>
              <span className="kicker">{isEs ? 'OpenRouter · SQL + Stockfish' : 'OpenRouter · SQL + Stockfish'}</span>
              <h2>{isEs ? 'Asistente IA con consultas SQL y gráficos SVG' : 'SQL + Stockfish WASM AI Data Assistant'}</h2>
              <p>
                {isEs
                  ? 'Pregunta en lenguaje natural sobre tu base local: el agente ejecuta SQL de solo lectura, evalúa variantes con Stockfish WASM, dibuja gráficos SVG y guarda tu historial.'
                  : 'Ask anything in natural language: the browser agent executes read-only SQL, runs Stockfish WASM position checks, renders inline SVG charts, and saves chat history.'}
              </p>
            </article>

            <article className="pillar-card">
              <div className="pillar-card__icon">
                <BookOpen size={20} />
              </div>
              <span className="kicker">Chess-Results · Offline PWA</span>
              <h2>{isEs ? 'Torneos filtrables, 11 idiomas y respaldo SQLite' : 'Filterable standings, 11 locales & .sqlite backup'}</h2>
              <p>
                {isEs
                  ? 'Importa Excel/CSV de torneos con filtros Sub-8 a Sub-18, federación o Elo, funciona offline como PWA instalable en 11 idiomas y exporta toda tu base en un .sqlite.'
                  : 'Import Excel/CSV standings with U8–U18, federation, and Elo filters, work offline as an installable 11-language PWA, and carry everything in a portable .sqlite file.'}
              </p>
            </article>
          </section>
        </>
      ) : null}

      {tournaments.length === 0 ? (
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
      ) : (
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
                      {tournament.isDemo ? <span className="soft-badge">{intl.formatMessage({ id: 'tournament.demoBadge' })}</span> : null}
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
      )}

      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  )
}
