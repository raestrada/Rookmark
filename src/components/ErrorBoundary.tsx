import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, Home, RefreshCw, RotateCcw } from 'lucide-react'

interface ErrorBoundaryProps {
  children: ReactNode
  resetKey?: string
  scope?: 'app' | 'route'
}

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
}

function isChunkLoadFailure(error: Error | null): boolean {
  const msg = (error?.message ?? '').toLowerCase()
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('loading chunk') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module')
  )
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Rookmark ErrorBoundary]', error, info.componentStack)
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null })
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null })
  }

  private handleGoHome = () => {
    window.location.hash = '#/'
    this.setState({ hasError: false, error: null })
  }

  private handleReload = () => {
    window.location.reload()
  }

  render() {
    if (!this.state.hasError) return this.props.children

    const isEs =
      typeof document !== 'undefined' ? (document.documentElement.lang || '').toLowerCase().startsWith('es') : false
    const chunkError = isChunkLoadFailure(this.state.error)
    const isAppScope = this.props.scope === 'app'

    const title = chunkError
      ? isEs
        ? 'Nueva versión disponible o recurso no encontrado'
        : 'App update required or module failed to load'
      : isAppScope
        ? isEs
          ? 'Ocurrió un error inesperado en Rookmark'
          : 'An unexpected error occurred in Rookmark'
        : isEs
          ? 'No se pudo renderizar esta sección'
          : 'This view encountered an unexpected error'

    const description = chunkError
      ? isEs
        ? 'Es probable que se haya publicado una actualización reciente. Recarga la página para obtener los archivos más nuevos sin perder tus datos locales.'
        : 'A recent update may have invalidated cached modules. Reload the page to fetch the latest bundle without losing your local data.'
      : isEs
        ? 'Tus torneos y partidas siguen seguros en tu base SQLite local. Puedes reintentar, volver al inicio o recargar la aplicación.'
        : 'Your local SQLite tournaments and games remain safe. You can retry rendering, go home, or reload the application.'

    return (
      <div className="error-boundary-wrap" role="alert">
        <div className="error-boundary-card">
          <div className="error-boundary-card__icon">
            <AlertTriangle size={24} />
          </div>
          <h2>{title}</h2>
          <p className="muted">{description}</p>

          {this.state.error?.message ? (
            <details className="error-boundary-card__details">
              <summary>{isEs ? 'Detalle técnico del error' : 'Technical error details'}</summary>
              <code>{this.state.error.message}</code>
            </details>
          ) : null}

          <div className="error-boundary-card__actions">
            <button type="button" className="button button--primary button--sm" onClick={this.handleReset}>
              <RotateCcw size={14} />
              {isEs ? 'Reintentar' : 'Retry'}
            </button>
            {!isAppScope ? (
              <button type="button" className="button button--outline button--sm" onClick={this.handleGoHome}>
                <Home size={14} />
                {isEs ? 'Ir al inicio' : 'Go home'}
              </button>
            ) : null}
            <button type="button" className="button button--outline button--sm" onClick={this.handleReload}>
              <RefreshCw size={14} />
              {isEs ? 'Recargar aplicación' : 'Reload app'}
            </button>
          </div>
        </div>
      </div>
    )
  }
}
