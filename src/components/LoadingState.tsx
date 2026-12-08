import { LoaderCircle, X } from 'lucide-react'
import { useIntl } from 'react-intl'

export interface LoadingProgressInfo {
  current?: number
  total?: number
  percent?: number
  detail?: string
}

interface LoadingStateProps {
  title?: string
  subtitle?: string
  compact?: boolean
  inline?: boolean
  progress?: LoadingProgressInfo
  onCancel?: () => void
  cancelLabel?: string
}

export function LoadingState({
  title,
  subtitle,
  compact = false,
  inline = false,
  progress,
  onCancel,
  cancelLabel
}: LoadingStateProps) {
  const intl = useIntl()
  const heading = title ?? `${intl.formatMessage({ id: 'common.loading' })}…`
  const hasCounts =
    progress &&
    typeof progress.current === 'number' &&
    typeof progress.total === 'number' &&
    progress.total > 0
  const computedPercent =
    typeof progress?.percent === 'number'
      ? Math.max(0, Math.min(100, Math.round(progress.percent)))
      : hasCounts
        ? Math.max(0, Math.min(100, Math.round(((progress!.current ?? 0) / Math.max(1, progress!.total ?? 1)) * 100)))
        : null

  if (inline) {
    return (
      <span className="loading-inline" role="status" aria-live="polite">
        <LoaderCircle size={15} className="spin" aria-hidden="true" />
        <span>{heading}</span>
        {computedPercent !== null ? <strong className="loading-inline__pct">{computedPercent}%</strong> : null}
      </span>
    )
  }

  return (
    <div
      className={compact ? 'loading-panel loading-panel--compact' : 'loading-panel'}
      role="status"
      aria-live="polite"
    >
      <div className="loading-panel__spinner">
        <LoaderCircle size={compact ? 22 : 28} className="spin" aria-hidden="true" />
      </div>
      <div className="loading-panel__text">
        <div className="loading-panel__head">
          <strong>{heading}</strong>
          {computedPercent !== null ? (
            <span className="loading-panel__pct">{computedPercent}%</span>
          ) : null}
        </div>
        {subtitle ? <p className="muted">{subtitle}</p> : null}
        {progress ? (
          <div className="loading-panel__progress">
            <div
              className="loading-panel__track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={computedPercent ?? undefined}
            >
              <div
                className={computedPercent === null ? 'loading-panel__fill is-indeterminate' : 'loading-panel__fill'}
                style={computedPercent !== null ? { width: `${computedPercent}%` } : undefined}
              />
            </div>
            {(hasCounts || progress.detail) && (
              <div className="loading-panel__meta">
                {hasCounts ? (
                  <span>
                    {progress.current} / {progress.total}
                  </span>
                ) : null}
                {progress.detail ? <span>{progress.detail}</span> : null}
              </div>
            )}
          </div>
        ) : null}
      </div>
      {onCancel ? (
        <button type="button" className="button button--outline button--xs" onClick={onCancel}>
          <X size={13} />
          {cancelLabel ?? intl.formatMessage({ id: 'common.cancel' })}
        </button>
      ) : null}
    </div>
  )
}
