import { ArrowLeft } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useLocale } from '../contexts/LocaleContext'
import { useNavigationHistory } from '../contexts/NavigationContext'
import { getRouteBackLabel, type HistoryEntry } from '../lib/navigationHistory'

interface SmartBackLinkProps {
  fallbackTo?: string
  fallbackLabel: string
  onFallback?: () => void
  preferHistoryWhen?: (previous: HistoryEntry) => boolean
  secondaryLabel?: string
  onSecondary?: () => void
}

export function SmartBackLink({
  fallbackTo,
  fallbackLabel,
  onFallback,
  preferHistoryWhen,
  secondaryLabel,
  onSecondary
}: SmartBackLinkProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { locale } = useLocale()
  const { previousEntry } = useNavigationHistory()
  const isEs = locale.startsWith('es')

  const currentUrl = `${location.pathname}${location.search}`
  const prevUrl = previousEntry ? `${previousEntry.pathname}${previousEntry.search}` : ''
  const useHistoryBack = Boolean(
    previousEntry && prevUrl !== currentUrl && (!preferHistoryWhen || preferHistoryWhen(previousEntry))
  )

  if (useHistoryBack && previousEntry) {
    const originLabel = getRouteBackLabel(previousEntry.pathname, previousEntry.search, isEs)
    return (
      <div className="back-bar">
        <button type="button" className="back-link" onClick={() => navigate(-1)}>
          <ArrowLeft size={16} />
          {isEs ? `Volver a ${originLabel}` : `Back to ${originLabel}`}
        </button>
        {secondaryLabel && onSecondary ? (
          <button type="button" className="back-bar__secondary" onClick={onSecondary}>
            {secondaryLabel}
          </button>
        ) : null}
      </div>
    )
  }

  if (onFallback) {
    return (
      <div className="back-bar">
        <button type="button" className="back-link" onClick={onFallback}>
          <ArrowLeft size={16} />
          {fallbackLabel}
        </button>
      </div>
    )
  }

  return (
    <div className="back-bar">
      <Link to={fallbackTo ?? '/'} className="back-link">
        <ArrowLeft size={16} />
        {fallbackLabel}
      </Link>
    </div>
  )
}
