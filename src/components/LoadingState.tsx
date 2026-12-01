import { LoaderCircle } from 'lucide-react'
import { useLocale } from '../contexts/LocaleContext'

interface LoadingStateProps {
  title?: string
  subtitle?: string
  compact?: boolean
}

export function LoadingState({ title, subtitle, compact = false }: LoadingStateProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const heading = title ?? (isEs ? 'Cargando datos...' : 'Loading data...')

  return (
    <div className={compact ? 'loading-panel loading-panel--compact' : 'loading-panel'} role="status" aria-live="polite">
      <div className="loading-panel__spinner">
        <LoaderCircle size={compact ? 22 : 28} className="spin" />
      </div>
      <div className="loading-panel__text">
        <strong>{heading}</strong>
        {subtitle ? <p className="muted">{subtitle}</p> : null}
      </div>
    </div>
  )
}
