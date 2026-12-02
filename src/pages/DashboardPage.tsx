import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Cpu,
  Crosshair,
  Heart,
  LockKeyhole,
  Sparkles,
  TrendingUp,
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

      {!hasData ? (
        <>
        <section className="landing-highlights" aria-label={isEs ? 'Ventajas clave' : 'Key highlights'}>
          <span className="landing-highlight-pill">
            <LockKeyhole size={13} />
            {isEs ? 'SQLite 100% local · Sin servidor' : '100% local SQLite · Zero servers'}
          </span>
          <span className="landing-highlight-pill">
            <Cpu size={13} />
            {isEs ? 'Stockfish WASM + Comentarista GM' : 'Stockfish WASM + GM Commentator'}
          </span>
          <span className="landing-highlight-pill">
            <Trophy size={13} />
            {isEs ? 'Simulador Suizo Davidson + Monte Carlo' : 'Davidson + Monte Carlo Swiss Simulator'}
          </span>
          <span className="landing-highlight-pill">
            <Crosshair size={13} />
            {isEs ? 'Preparación de rival & Árbol de aperturas' : 'Match Prep & Opening Tree'}
          </span>
        </section>

        <section className="landing-pillars" aria-label={isEs ? 'Capacidades de Rookmark' : 'Rookmark features'}>
          <article className="pillar-card">
            <div className="pillar-card__icon">
              <BookOpen size={20} />
            </div>
            <span className="kicker">Chess-Results · XLSX / CSV</span>
            <h2>{isEs ? 'Torneos presenciales claros y filtrables' : 'Modern Chess-Results standings'}</h2>
            <p>
              {isEs
                ? 'Importa tus propios Excel/CSV en español o inglés. Filtra al instante por Sub-8 a Sub-18, Elo o federación, deduplica inscritos y destaca a tus seguidos.'
                : 'Import your own Excel/CSV exports. Filter standings by U8–U18, Elo, federation, or title, with automatic deduplication and followed players highlighted.'}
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
                ? 'Simula torneos suizos con calibración Stockfish→FIDE, modelo Davidson, micro-factores de estilo, Escenario Real ronda por ronda y Pronóstico GM IA exportable a HTML.'
                : 'Simulate Swiss events with Stockfish-to-FIDE calibration, Davidson ternary odds, style micro-factors, round-by-round Realistic Scenario, and exportable GM AI forecasts.'}
            </p>
          </article>

          <article className="pillar-card">
            <div className="pillar-card__icon">
              <Cpu size={20} />
            </div>
            <span className="kicker">Stockfish WASM · Batch + GM</span>
            <h2>{isEs ? 'Análisis en lote y comentarista didáctico' : 'Batch analysis & didactic GM commentator'}</h2>
            <p>
              {isEs
                ? 'Analiza bibliotecas PGN completas en un clic sobre tu CPU: libro ECO, precisión por fase, 8 arquetipos, brillantes (!!), filtro de bucles DGT y comentarista GM.'
                : 'Batch-analyze full PGN libraries on your CPU: local ECO book, phase accuracy, 8 archetypes, brilliant moves (!!), DGT anomaly filtering, and a didactic GM commentator.'}
            </p>
          </article>

          <article className="pillar-card">
            <div className="pillar-card__icon">
              <Crosshair size={20} />
            </div>
            <span className="kicker">{isEs ? 'Scouting · Árbol + H2H' : 'Scouting · Tree + H2H'}</span>
            <h2>{isEs ? 'Preparación de rival y árbol de aperturas' : 'Match Prep & interactive opening tree'}</h2>
            <p>
              {isEs
                ? 'Explora el repertorio con blancas y negras de cualquier jugador, detecta puntos débiles por fase, compara cara a cara (H2H) y genera un plan táctico pre-partida.'
                : 'Explore White and Black opening trees, spot phase weaknesses, run Head-to-Head (H2H) comparisons, and generate AI pre-game scouting plans.'}
            </p>
          </article>

          <article className="pillar-card">
            <div className="pillar-card__icon">
              <TrendingUp size={20} />
            </div>
            <span className="kicker">FIDE + Dashboard</span>
            <h2>{isEs ? 'Seguimiento, edad FIDE y evolución' : 'Player tracking, FIDE sync & evolution'}</h2>
            <p>
              {isEs
                ? 'Sincroniza Elo oficial (Clásico/Rápido/Blitz) y edad FIDE, ordena decenas de seguidos por nivel o torneos y revisa curvas de rendimiento y precisión.'
                : 'Sync official FIDE ratings (Standard/Rapid/Blitz) and age, sort large followed rosters by Elo or activity, and track score and accuracy curves.'}
            </p>
          </article>

          <article className="pillar-card pillar-card--accent">
            <div className="pillar-card__icon">
              <LockKeyhole size={20} />
            </div>
            <span className="kicker">{isEs ? 'Entrenador IA · SQLite local' : 'Browser AI Coach · Local SQLite'}</span>
            <h2>{isEs ? 'Informes HTML con OpenRouter y 100% privacidad' : 'OpenRouter HTML reports & total privacy'}</h2>
            <p>
              {isEs
                ? 'Conecta tu clave de OpenRouter directo en el navegador para informes de entrenador sobre tu SQLite. Sin cuentas, en 11 idiomas y con respaldo .sqlite portátil.'
                : 'Use your own OpenRouter key directly in the browser for GM coaching HTML reports over your SQLite DB. Zero accounts, 11 languages, and portable .sqlite backup.'}
            </p>
          </article>
        </section>
        </>
      ) : null}

      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  )
}
