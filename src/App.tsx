import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { useIntl } from 'react-intl'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { LocaleProvider } from './contexts/LocaleContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { DatabaseProvider } from './contexts/DatabaseContext'
import { ToastProvider } from './contexts/ToastContext'
import { ActivityProvider } from './contexts/ActivityContext'
import { BusyNavigationGuard, BusyProvider } from './contexts/BusyContext'
import { ConfirmProvider } from './contexts/ConfirmContext'
import { NavigationProvider } from './contexts/NavigationContext'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Layout } from './components/Layout'
import { DashboardPage } from './pages/DashboardPage'

function lazyWithRetry<T extends ComponentType<unknown>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await factory()
    } catch (firstError) {
      await new Promise((resolve) => window.setTimeout(resolve, 400))
      try {
        return await factory()
      } catch {
        throw firstError
      }
    }
  })
}

const TournamentsPage = lazyWithRetry(() =>
  import('./pages/TournamentsPage').then((module) => ({ default: module.TournamentsPage }))
)
const TournamentPage = lazyWithRetry(() =>
  import('./pages/TournamentPage').then((module) => ({ default: module.TournamentPage }))
)
const AnalysisPage = lazyWithRetry(() =>
  import('./pages/AnalysisPage').then((module) => ({ default: module.AnalysisPage }))
)
const FollowingPage = lazyWithRetry(() =>
  import('./pages/FollowingPage').then((module) => ({ default: module.FollowingPage }))
)
const PlayerDashboardPage = lazyWithRetry(() =>
  import('./pages/PlayerDashboardPage').then((module) => ({ default: module.PlayerDashboardPage }))
)
const ComparePlayersPage = lazyWithRetry(() =>
  import('./pages/ComparePlayersPage').then((module) => ({ default: module.ComparePlayersPage }))
)
const ClubsPage = lazyWithRetry(() => import('./pages/ClubsPage').then((module) => ({ default: module.ClubsPage })))
const ExercisesPage = lazyWithRetry(() =>
  import('./pages/ExercisesPage').then((module) => ({ default: module.ExercisesPage }))
)
const TrainingPage = lazyWithRetry(() =>
  import('./pages/TrainingPage').then((module) => ({ default: module.TrainingPage }))
)
const SqlAssistantPage = lazyWithRetry(() =>
  import('./pages/SqlAssistantPage').then((module) => ({ default: module.SqlAssistantPage }))
)
const PlayOnlinePage = lazyWithRetry(() =>
  import('./pages/PlayOnlinePage').then((module) => ({ default: module.PlayOnlinePage }))
)
const SettingsPage = lazyWithRetry(() =>
  import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage }))
)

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
    document.querySelector<HTMLElement>('.main')?.scrollTo({ top: 0, behavior: 'instant' })
  }, [location.pathname, location.search])
  return null
}

export function App() {
  return (
    <ErrorBoundary scope="app">
      <LocaleProvider>
        <ThemeProvider>
          <ToastProvider>
            <BusyProvider>
              <ActivityProvider>
                <ConfirmProvider>
                  <DatabaseProvider>
                    <HashRouter>
                      <NavigationProvider>
                        <BusyNavigationGuard />
                        <ScrollToTop />
                        <Suspense fallback={<RouteFallback />}>
                          <Routes>
                            <Route element={<Layout />}>
                              <Route index element={<DashboardPage />} />
                              <Route path="tournaments" element={<TournamentsPage />} />
                              <Route path="tournament/:id" element={<TournamentPage />} />
                              <Route path="analysis" element={<AnalysisPage />} />
                              <Route path="players" element={<Navigate to="/following" replace />} />
                              <Route path="following" element={<FollowingPage />} />
                              <Route path="clubs" element={<ClubsPage />} />
                              <Route path="exercises" element={<ExercisesPage />} />
                              <Route path="training" element={<TrainingPage />} />
                              <Route path="following/compare" element={<ComparePlayersPage />} />
                              <Route path="following/:playerId" element={<PlayerDashboardPage />} />
                              <Route path="assistant" element={<SqlAssistantPage />} />
                              <Route path="play" element={<PlayOnlinePage />} />
                              <Route path="play/:roomCode" element={<PlayOnlinePage />} />
                              <Route path="settings" element={<SettingsPage />} />
                              <Route path="*" element={<DashboardPage />} />
                            </Route>
                          </Routes>
                        </Suspense>
                      </NavigationProvider>
                    </HashRouter>
                  </DatabaseProvider>
                </ConfirmProvider>
              </ActivityProvider>
            </BusyProvider>
          </ToastProvider>
        </ThemeProvider>
      </LocaleProvider>
    </ErrorBoundary>
  )
}
