import type { GameTimeControlFilter } from '../types'
import { useLocale } from '../contexts/LocaleContext'

interface TimeControlFilterProps {
  value: GameTimeControlFilter
  onChange: (next: GameTimeControlFilter) => void
  counts?: { standard: number; rapid: number; blitz: number; all: number }
  className?: string
}

export function TimeControlFilter({ value, onChange, counts, className }: TimeControlFilterProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')

  const options: Array<{ id: GameTimeControlFilter; label: string; title?: string }> = [
    { id: 'standard', label: 'Standard', title: isEs ? 'Ajedrez clásico / standard' : 'Classical / standard chess' },
    { id: 'rapid', label: isEs ? 'Rápidas' : 'Rapid', title: isEs ? 'Ajedrez rápido' : 'Rapid chess' },
    { id: 'blitz', label: 'Blitz', title: isEs ? 'Ajedrez blitz' : 'Blitz chess' },
    {
      id: 'all',
      label: isEs ? 'Total' : 'Total',
      title: isEs ? 'Ajedrez total: incluye standard, rápidas y blitz' : 'All chess: standard, rapid and blitz'
    }
  ]

  return (
    <div
      className={`player-filter-bar time-control-filter${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={isEs ? 'Filtrar por modalidad' : 'Filter by time control'}
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={`filter-pill ${value === option.id ? 'is-active' : ''}`}
          onClick={() => onChange(option.id)}
          title={option.title}
          aria-pressed={value === option.id}
        >
          {option.label}
          {counts ? ` (${counts[option.id]})` : ''}
        </button>
      ))}
    </div>
  )
}
