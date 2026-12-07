import { useEffect, useId, useState } from 'react'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { shouldSuggestFocusMode } from '../hooks/useFocusMode'
import { cx } from '../lib/utils'

const HINT_STORAGE_KEY = 'rookmark.focusModeHintSeen'

interface FocusModeButtonProps {
  active: boolean
  onToggle: () => void
  isEs: boolean
  className?: string
}

function hasSeenHint(): boolean {
  try {
    return localStorage.getItem(HINT_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function rememberHint(): void {
  try {
    localStorage.setItem(HINT_STORAGE_KEY, '1')
  } catch {
    // Storage can be unavailable in private mode; the hint is only cosmetic.
  }
}

export function FocusModeButton({ active, onToggle, isEs, className }: FocusModeButtonProps) {
  const [showHint, setShowHint] = useState(false)
  const hintId = useId()

  useEffect(() => {
    if (active || hasSeenHint() || !shouldSuggestFocusMode()) return
    // Let the board settle before offering the hint, so it never feels like
    // the app is taking over on page load.
    const showTimer = window.setTimeout(() => {
      setShowHint(true)
      rememberHint()
    }, 1400)
    const hideTimer = window.setTimeout(() => setShowHint(false), 14000)
    return () => {
      window.clearTimeout(showTimer)
      window.clearTimeout(hideTimer)
    }
  }, [active])

  const label = active
    ? isEs
      ? 'Salir de pantalla completa (Esc)'
      : 'Exit fullscreen (Esc)'
    : isEs
      ? 'Pantalla completa (F)'
      : 'Fullscreen (F)'

  return (
    <span className={cx('focus-mode-control', active && 'is-active')}>
      <button
        type="button"
        className={cx('button button--outline button--sm focus-mode-button', className)}
        onClick={() => {
          setShowHint(false)
          onToggle()
        }}
        title={label}
        aria-label={label}
        aria-pressed={active}
        aria-describedby={showHint ? hintId : undefined}
      >
        {active ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        <span className="focus-mode-button__label">
          {active ? (isEs ? 'Salir' : 'Exit') : isEs ? 'Pantalla completa' : 'Fullscreen'}
        </span>
        <kbd className="focus-mode-button__kbd" aria-hidden="true">
          {active ? 'Esc' : 'F'}
        </kbd>
      </button>

      {showHint && !active ? (
        <span className="focus-mode-hint" id={hintId} role="status">
          <Maximize2 size={13} />
          <button
            type="button"
            className="focus-mode-hint__action"
            onClick={() => {
              setShowHint(false)
              onToggle()
            }}
          >
            <span>
              {isEs ? '¿Tablero pequeño? Activa Pantalla completa' : 'Small board? Try Fullscreen'}
            </span>
            <kbd aria-hidden="true">F</kbd>
          </button>
          <button
            type="button"
            className="focus-mode-hint__close"
            onClick={() => setShowHint(false)}
            aria-label={isEs ? 'Ocultar sugerencia' : 'Dismiss suggestion'}
          >
            <X size={12} />
          </button>
        </span>
      ) : null}
    </span>
  )
}
