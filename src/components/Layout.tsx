import { Suspense, useMemo, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  Home,
  Languages,
  LoaderCircle,
  Moon,
  RotateCcw,
  Settings,
  Sparkles,
  Sun,
  Swords,
  Target,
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
import { getNavSection, type NavSection } from '../lib/navigationHistory'
import { cx } from '../lib/utils'
import { ErrorBoundary } from './ErrorBoundary'

const PRIMARY_NAV: Array<{
  section: NavSection
  to: string
  labelId?: string
  labelEs?: string
  labelEn?: string
  icon: typeof Home
}> = [
  { section: 'home', to: '/', labelId: 'nav.home', icon: Home },
  { section: 'tournaments', to: '/tournaments', labelId: 'nav.tournaments', icon: BookOpen },
  { section: 'players', to: '/following', labelId: 'nav.following', icon: Users },
  { section: 'training', to: '/training', labelEs: 'Entrenar', labelEn: 'Train', icon: Target },
  { section: 'play', to: '/play', labelId: 'nav.play', icon: Swords },
  { section: 'analysis', to: '/analysis', labelId: 'nav.analysis', icon: BarChart3 }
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
  const activeSection = getNavSection(location.pathname)
  const isDemoMode = useMemo(() => db.isDemoWorkspace(), [db, revision])

  const getItemLabel = (item: (typeof PRIMARY_NAV)[number]) => {
    if (item.labelId) return intl.formatMessage({ id: item.labelId })
    return isEs ? (item.labelEs ?? '') : (item.labelEn ?? '')
  }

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
      <header className="app-topbar">
        <NavLink to="/" className="topbar-brand" aria-label="Rookmark">
          <img className="topbar-brand__mark" src={asset('icons/rookmark-mark.png')} alt="" />
          <span className="topbar-brand__text">
            <strong>Rookmark</strong>
            <small className="topbar-version">v{__APP_VERSION__}</small>
          </span>
        </NavLink>

        <nav className="topbar-nav" aria-label="Rookmark">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon
            const active = activeSection === item.section
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={cx('topbar-nav__link', active && 'is-active')}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={17} strokeWidth={1.9} />
                <span>{getItemLabel(item)}</span>
              </NavLink>
            )
          })}
        </nav>

        <div className="topbar-actions">
          <NavLink
            to="/assistant"
            className={cx('topbar-util-link', activeSection === 'assistant' && 'is-active')}
            aria-label={intl.formatMessage({ id: 'nav.assistant' })}
            title={intl.formatMessage({ id: 'nav.assistant' })}
          >
            <Sparkles size={16} />
            <span>{intl.formatMessage({ id: 'nav.assistant' })}</span>
          </NavLink>

          <label className="topbar-lang">
            <Languages size={15} aria-hidden="true" />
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
            <ChevronDown size={13} className="select-chevron" />
          </label>

          <button
            type="button"
            className="icon-button topbar-icon-btn"
            onClick={toggleTheme}
            title={intl.formatMessage({ id: 'settings.theme' })}
            aria-label={intl.formatMessage({ id: 'settings.theme' })}
          >
            {resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>

          <NavLink
            to="/settings"
            className={cx('icon-button topbar-icon-btn', activeSection === 'settings' && 'is-active')}
            title={intl.formatMessage({ id: 'nav.settings' })}
            aria-label={intl.formatMessage({ id: 'nav.settings' })}
          >
            <Settings size={17} />
          </NavLink>
        </div>
      </header>

      <div className="app-body">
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
        <footer className="app-privacy-footer">
          <span className="privacy-dot" aria-hidden="true" />
          <span>
            {intl.formatMessage({ id: 'common.localOnly' })} · {intl.formatMessage({ id: 'footer.local' })} · v
            {__APP_VERSION__} ({__APP_COMMIT__})
          </span>
        </footer>
      </div>

      <nav className="bottom-nav" aria-label="Rookmark">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon
          const active = activeSection === item.section
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={cx('bottom-nav__link', active && 'is-active')}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={19} strokeWidth={1.9} />
              <span>{getItemLabel(item)}</span>
            </NavLink>
          )
        })}
      </nav>
    </div>
  )
}
