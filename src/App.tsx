import { lazy, Suspense, useEffect } from 'react'
import { useIntl } from 'react-intl'
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom'
import { LocaleProvider } from './contexts/LocaleContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { DatabaseProvider } from './contexts/DatabaseContext'
import { ToastProvider } from './contexts/ToastContext'
import { Layout } from './components/Layout'
import { DashboardPage } from './pages/DashboardPage'

const TournamentsPage = lazy(() => import('./pages/TournamentsPage').then((module) => ({ default: module.TournamentsPage })))
const TournamentPage = lazy(() => import('./pages/TournamentPage').then((module) => ({ default: module.TournamentPage })))
const AnalysisPage = lazy(() => import('./pages/AnalysisPage').then((module) => ({ default: module.AnalysisPage })))
const FollowingPage = lazy(() => import('./pages/FollowingPage').then((module) => ({ default: module.FollowingPage })))
const PlayerDashboardPage = lazy(() =>
  import('./pages/PlayerDashboardPage').then((module) => ({ default: module.PlayerDashboardPage }))
)
const ComparePlayersPage = lazy(() =>
  import('./pages/ComparePlayersPage').then((module) => ({ default: module.ComparePlayersPage }))
)
const SqlAssistantPage = lazy(() =>
  import('./pages/SqlAssistantPage').then((module) => ({ default: module.SqlAssistantPage }))
)
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })))

function RouteFallback() {
  const intl = useIntl()
  return (
    <div className="route-loader" role="status" aria-live="polite">
      <div className="spinner" />
      <span>{intl.formatMessage({ id: 'common.loading' })}</span>
    </div>
  )
}

function ScrollToTop() {
  const location = useLocation()
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [location.pathname, location.search])
  return null
}

export function App() {
  return (
    <LocaleProvider>
      <ThemeProvider>
        <ToastProvider>
          <DatabaseProvider>
            <HashRouter>
              <ScrollToTop />
              <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route element={<Layout />}>
                    <Route index element={<DashboardPage />} />
                    <Route path="tournaments" element={<TournamentsPage />} />
                    <Route path="tournament/:id" element={<TournamentPage />} />
                    <Route path="analysis" element={<AnalysisPage />} />
                    <Route path="following" element={<FollowingPage />} />
                    <Route path="following/compare" element={<ComparePlayersPage />} />
                    <Route path="following/:playerId" element={<PlayerDashboardPage />} />
                    <Route path="assistant" element={<SqlAssistantPage />} />
                    <Route path="settings" element={<SettingsPage />} />
                    <Route path="*" element={<DashboardPage />} />
                  </Route>
                </Routes>
              </Suspense>
            </HashRouter>
          </DatabaseProvider>
        </ToastProvider>
      </ThemeProvider>
    </LocaleProvider>
  )
}
