import type { GameTimeControl } from '../types'

interface TimeControlBadgeProps {
  value?: GameTimeControl
  isEs: boolean
}

export function TimeControlBadge({ value, isEs }: TimeControlBadgeProps) {
  if (!value || value === 'standard') return null
  const label = value === 'rapid' ? (isEs ? 'Rápidas' : 'Rapid') : 'Blitz'
  return (
    <span
      className={`soft-badge time-control-badge time-control-badge--${value}`}
      title={isEs ? `Ajedrez ${label.toLowerCase()}` : `${label} chess`}
    >
      {label}
    </span>
  )
}
