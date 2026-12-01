import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Heart,
  LockKeyhole,
  Sparkles,
  TrendingUp,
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

export function DashboardPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const navigate = useNavigate()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [stats, setStats] = useState<DatabaseStats>({ tournaments: 0, players: 0, games: 0, following: 0 })
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [importOpen, setImportOpen] = useState(false)
  const [seeding, setSeeding] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([db.stats(), Promise.resolve(db.listTournaments()), Promise.resolve(db.listFollowing())]).then(
      ([nextStats, nextTournaments, nextFollowing]) => {
        if (!active) return
        setStats(nextStats)
        setTournaments(nextTournaments)
        setFollowing(nextFollowing)
      }
    )
    return () => {
      active = false
    }
  }, [db, revision])

  const seed = async () => {
    setSeeding(true)
    try {
      await seedDemoData(db)
      refresh()
      showToast(intl.formatMessage({ id: 'import.demoLoaded' }), 'success')
    } finally {
      setSeeding(false)
    }
  }

  const hasData = tournaments.length > 0 || stats.games > 0
  const isEs = locale.startsWith('es')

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
        <section className="landing-pillars" aria-label={isEs ? 'Capacidades de Rookmark' : 'Rookmark features'}>
          <article className="pillar-card">
            <div className="pillar-card__icon">
              <BookOpen size={20} />
            </div>
            <span className="kicker">Chess-Results · XLSX / CSV</span>
            <h2>{isEs ? 'Torneos presenciales claros y filtrables' : 'Modern Chess-Results standings'}</h2>
            <p>
              {isEs
                ? 'Importa tus propios Excel/CSV en español o inglés. Filtra al instante por Sub-12, Sub-14, Sub-16, Sub-18, Elo o federación y destaca a tus jugadores seguidos.'
                : 'Import your own Excel/CSV exports. Filter standings by U12–U18, Elo, federation, or title, with followed players highlighted automatically.'}
            </p>
          </article>

          <article className="pillar-card">
            <div className="pillar-card__icon">
              <BarChart3 size={20} />
            </div>
            <span className="kicker">Stockfish WASM · Batch</span>
            <h2>{isEs ? 'Análisis PGN en lote sin subir partidas' : 'Offline batch Stockfish PGN analysis'}</h2>
            <p>
              {isEs
                ? 'Analiza bibliotecas completas en tu CPU: libro ECO local, precisión por etapa (apertura, medio juego, final), táctica, estrategia, agresividad, profilaxis y brillantes (!!).'
                : 'Analyze full game libraries on your device: local ECO opening book, phase accuracy, tactics, strategy, aggressiveness, prophylaxis, and brilliant moves (!!).'}
            </p>
          </article>

          <article className="pillar-card">
            <div className="pillar-card__icon">
              <TrendingUp size={20} />
            </div>
            <span className="kicker">FIDE + Dashboard</span>
            <h2>{isEs ? 'Evolución torneo a torneo y perfil FIDE' : 'Evolution charts & FIDE profile'}</h2>
            <p>
              {isEs
                ? 'Conecta el ID FIDE (edad y Elo Clásico/Rápido/Blitz), sigue curvas de rendimiento por torneo y precisión partida a partida en un expediente unificado.'
                : 'Sync official FIDE ratings and age, and track tournament-by-tournament score and game-by-game accuracy curves in one unified player dashboard.'}
            </p>
          </article>

          <article className="pillar-card pillar-card--accent">
            <div className="pillar-card__icon">
              <LockKeyhole size={20} />
            </div>
            <span className="kicker">{isEs ? 'Entrenador IA · SQLite local' : 'Browser AI Coach · Local SQLite'}</span>
            <h2>{isEs ? 'Informes IA con OpenRouter y 100% privacidad' : 'OpenRouter AI reports & total privacy'}</h2>
            <p>
              {isEs
                ? 'Usa tu propio token de OpenRouter directo desde el navegador para diagnósticos HTML de entrenador sobre toda tu base SQLite. Sin cuentas, sin servidor y con respaldo .sqlite.'
                : 'Bring your own OpenRouter token directly in the browser for GM-level HTML coaching reports over your entire SQLite database. Zero servers, portable .sqlite backup.'}
            </p>
          </article>
        </section>
      ) : null}

      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  )
}
