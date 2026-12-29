import { Suspense, useMemo, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  BookOpen,
  Building2,
  ChevronDown,
  Dumbbell,
  Home,
  Languages,
  LoaderCircle,
  Moon,
  RotateCcw,
  Settings,
  Sparkles,
  Sun,
  Upload,
  Users,
  X
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { useActivity } from '../contexts/ActivityContext'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale, LOCALES } from '../contexts/LocaleContext'
import { useTheme } from '../contexts/ThemeContext'
import { useToast } from '../contexts/ToastContext'
import { asset } from '../lib/assets'
import { cx } from '../lib/utils'
import { ErrorBoundary } from './ErrorBoundary'

const navItems = [
  { to: '/', label: 'nav.home', icon: Home, end: true },
  { to: '/tournaments', label: 'nav.tournaments', icon: BookOpen },
  { to: '/following', label: 'nav.following', icon: Users },
  { to: '/exercises', label: 'nav.exercises', icon: Dumbbell },
  { to: '/clubs', label: 'nav.clubs', icon: Building2 },
  { to: '/analysis', label: 'nav.analysis', icon: BarChart3 },
  { to: '/assistant', label: 'nav.assistant', icon: Sparkles },
  { to: '/settings', label: 'nav.settings', icon: Settings }
]

const mobileBottomNavItems = [
  { to: '/', label: 'nav.home', icon: Home, end: true },
  { to: '/tournaments', label: 'nav.tournaments', icon: BookOpen },
  { to: '/following', label: 'nav.following', icon: Users },
  { to: '/exercises', label: 'nav.exercises', icon: Dumbbell },
  { to: '/clubs', label: 'nav.clubs', icon: Building2 },
  { to: '/analysis', label: 'nav.analysis', icon: BarChart3 },
  { to: '/assistant', label: 'nav.assistant', icon: Sparkles }
]

export function Layout() {
  const intl = useIntl()
  const location = useLocation()
  const navigate = useNavigate()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const { locale, setLocale } = useLocale()
  const { resolvedTheme, setTheme } = useTheme()
  const { activities } = useActivity()
  const [resettingDemo, setResettingDemo] = useState(false)

  const isEs = locale.startsWith('es')
  const isDemoMode = useMemo(() => db.isDemoWorkspace(), [db, revision])

  const resetDemoWorkspace = async () => {
    setResettingDemo(true)
    try {
      await db.clearAllData()
      try {
        localStorage.removeItem('rookmark.sql_assistant.sessions')
      } catch {
        // Ignore storage errors in restricted contexts
      }
      refresh()
      showToast(
        isEs
          ? 'Base reiniciada a cero. Ya puedes cargar tus propios datos.'
          : 'Workspace reset to zero. Ready for your own data.',
        'success'
      )
      navigate('/')
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setResettingDemo(false)
    }
  }

  const toggleTheme = () => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand" aria-label="Rookmark">
          <img className="brand__mark" src={asset('icons/rookmark-mark.png')} alt="" />
          <span>
            <strong>Rookmark</strong>
            <small>{intl.formatMessage({ id: 'brand.tagline' })}</small>
          </span>
        </NavLink>

        <nav className="side-nav" aria-label={intl.formatMessage({ id: 'nav.home' })}>
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => cx('side-nav__link', isActive && 'is-active')}
            >
              <Icon size={19} strokeWidth={1.9} />
              <span>{intl.formatMessage({ id: label })}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar__footer">
          <div className="sidebar__privacy">
            <span className="privacy-dot" />
            <span>
              <strong>{intl.formatMessage({ id: 'common.localOnly' })}</strong>
              <small>
                {intl.formatMessage({ id: 'footer.local' })} · v{__APP_VERSION__} ({__APP_COMMIT__})
              </small>
            </span>
          </div>
          <div className="sidebar__controls">
            <label className="language-select">
              <Languages size={17} aria-hidden="true" />
              <select
                aria-label={intl.formatMessage({ id: 'settings.language' })}
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              >
                {LOCALES.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.native}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} className="select-chevron" />
            </label>
            <button className="icon-button" onClick={toggleTheme} title={intl.formatMessage({ id: 'settings.theme' })}>
              {resolvedTheme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </div>
      </aside>

      <div className="app-body">
        <header className="mobile-header">
          <NavLink to="/" className="mobile-brand">
            <img src={asset('icons/rookmark-mark.png')} alt="" />
            <strong>
              Rookmark <small style={{ fontWeight: 500, opacity: 0.72 }}>v{__APP_VERSION__}</small>
            </strong>
          </NavLink>
          <div className="mobile-header__actions">
            <NavLink
              to="/tournaments?import=1"
              className="icon-button"
              aria-label={intl.formatMessage({ id: 'common.import' })}
            >
              <Upload size={19} />
            </NavLink>
            <button
              className="icon-button"
              onClick={toggleTheme}
              aria-label={intl.formatMessage({ id: 'settings.theme' })}
            >
              {resolvedTheme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <NavLink to="/settings" className="icon-button" aria-label={intl.formatMessage({ id: 'nav.settings' })}>
              <Settings size={19} />
            </NavLink>
          </div>
        </header>

        <main className="main">
          {activities.length > 0 ? (
            <div className="global-activity-bar" role="status" aria-live="polite">
              {activities.map((act) => (
                <div className="global-activity-item" key={act.id}>
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                  <span className="global-activity-item__label">{act.label}</span>
                  {act.detail ? <span className="global-activity-item__detail">{act.detail}</span> : null}
                  {typeof act.percent === 'number' ? (
                    <span className="global-activity-item__pct">{Math.round(act.percent)}%</span>
                  ) : null}
                  {act.onCancel ? (
                    <button
                      type="button"
                      className="button button--outline button--xs"
                      onClick={act.onCancel}
                      aria-label={intl.formatMessage({ id: 'common.cancel' })}
                    >
                      <X size={12} />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          {isDemoMode ? (
            <div className="demo-banner" role="region" aria-label={isEs ? 'Modo demostración' : 'Demo mode'}>
              <div className="demo-banner__copy">
                <span className="demo-banner__badge">{isEs ? 'Demo' : 'Demo'}</span>
                <span>
                  {isEs
                    ? 'Estás viendo torneos, partidas, seguidos e informes IA de ejemplo.'
                    : 'You are exploring sample demo tournaments, games, followed players, and AI reports.'}
                </span>
              </div>
              <div className="demo-banner__actions">
                <button
                  type="button"
                  className="button button--primary button--sm"
                  onClick={resetDemoWorkspace}
                  disabled={resettingDemo}
                >
                  <RotateCcw size={14} />
                  {resettingDemo
                    ? intl.formatMessage({ id: 'common.loading' })
                    : isEs
                      ? 'Volver a cero y cargar mis datos'
                      : 'Reset & load my data'}
                </button>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => navigate('/tournaments?import=1')}
                >
                  <Upload size={14} />
                  {isEs ? 'Importar torneos' : 'Import tournaments'}
                </button>
              </div>
            </div>
          ) : null}
          <ErrorBoundary scope="route" resetKey={`${location.pathname}${location.search}`}>
            <Suspense
              fallback={
                <div className="route-loader" role="status" aria-live="polite">
                  <div className="spinner" />
                  <span>{intl.formatMessage({ id: 'common.loading' })}</span>
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Rookmark">
        {mobileBottomNavItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => cx('bottom-nav__link', isActive && 'is-active')}
          >
            <Icon size={18} strokeWidth={1.9} />
            <span>{intl.formatMessage({ id: label })}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
