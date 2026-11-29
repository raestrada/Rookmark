import { Heart } from 'lucide-react'
import { useLocale } from '../contexts/LocaleContext'
import type { FollowedPlayer } from '../types'

export type FavoriteFilterValue = 'all' | 'followed' | string

interface PlayerFilterBarProps {
  following: FollowedPlayer[]
  value: FavoriteFilterValue
  onChange: (next: FavoriteFilterValue) => void
}

function shortPlayerLabel(name: string): string {
  // Turn "ESTRADA CORTES, Victoria Sofia" -> "Victoria Estrada" or keep short names clean
  if (name.includes(',')) {
    const [last, first] = name.split(',').map((s) => s.trim())
    const firstWord = first?.split(/\s+/)[0] ?? ''
    const lastWord = last?.split(/\s+/)[0] ?? ''
    if (firstWord && lastWord) {
      const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
      return `${cap(firstWord)} ${cap(lastWord)}`
    }
  }
  return name.split(/\s+/).slice(0, 2).join(' ')
}

export function PlayerFilterBar({ following, value, onChange }: PlayerFilterBarProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')

  if (!following.length) return null

  return (
    <div className="fav-filter-bar" role="group" aria-label={isEs ? 'Filtrar por favoritos' : 'Filter by favorites'}>
      <button
        type="button"
        className={`preset-chip ${value === 'all' ? 'is-active' : ''}`}
        onClick={() => onChange('all')}
      >
        {isEs ? 'Todos' : 'All'}
      </button>
      {following.length > 1 ? (
        <button
          type="button"
          className={`preset-chip ${value === 'followed' ? 'is-active' : ''}`}
          onClick={() => onChange('followed')}
        >
          <Heart size={11} /> {isEs ? 'Solo seguidos' : 'Followed'}
        </button>
      ) : null}
      {following.map((player) => (
        <button
          key={player.id}
          type="button"
          className={`preset-chip ${value === player.id ? 'is-active' : ''}`}
          onClick={() => onChange(value === player.id ? 'all' : player.id)}
          title={player.name}
        >
          <Heart size={11} fill={value === player.id ? 'currentColor' : 'none'} /> {shortPlayerLabel(player.name)}
        </button>
      ))}
    </div>
  )
}
