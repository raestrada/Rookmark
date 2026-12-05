import { Maximize2, Minimize2 } from 'lucide-react'
import { cx } from '../lib/utils'

interface FocusModeButtonProps {
  active: boolean
  onToggle: () => void
  isEs: boolean
  className?: string
}

export function FocusModeButton({ active, onToggle, isEs, className }: FocusModeButtonProps) {
  const label = active
    ? isEs
      ? 'Salir de pantalla completa'
      : 'Exit fullscreen'
    : isEs
      ? 'Pantalla completa'
      : 'Fullscreen'

  return (
    <button
      type="button"
      className={cx('button button--outline button--sm focus-mode-button', className)}
      onClick={onToggle}
      title={label}
      aria-label={label}
      aria-pressed={active}
    >
      {active ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      <span className="focus-mode-button__label">
        {active ? (isEs ? 'Salir' : 'Exit') : isEs ? 'Pantalla completa' : 'Fullscreen'}
      </span>
    </button>
  )
}
