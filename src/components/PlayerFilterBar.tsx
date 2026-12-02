import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Heart, Search, Star, X } from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { normalizeName } from '../lib/utils'
import { FederationFlag } from './FederationFlag'
import type { FollowedPlayer } from '../types'

export type FavoriteFilterValue = 'all' | 'followed' | string

interface PlayerFilterBarProps {
  following: FollowedPlayer[]
  value: FavoriteFilterValue
  onChange: (next: FavoriteFilterValue) => void
}

const COMPACT_THRESHOLD = 6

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
  const { db } = useDatabase()
  const isEs = locale.startsWith('es')

  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const pickerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const primaryId = db.getPrimaryFavoriteId()

  const sortedFollowing = useMemo(() => {
    return [...following].sort((a, b) => {
      if (a.id === primaryId && b.id !== primaryId) return -1
      if (b.id === primaryId && a.id !== primaryId) return 1
      return a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
    })
  }, [following, primaryId, locale])

  const primaryPlayer = useMemo(
    () => (primaryId ? sortedFollowing.find((p) => p.id === primaryId) ?? null : null),
    [sortedFollowing, primaryId]
  )

  const selectedPlayer = useMemo(() => {
    if (value === 'all' || value === 'followed') return null
    return sortedFollowing.find((p) => p.id === value) ?? null
  }, [sortedFollowing, value])

  const filteredPickerPlayers = useMemo(() => {
    const tokens = normalizeName(search).split(/\s+/).filter(Boolean)
    if (!tokens.length) return sortedFollowing
    return sortedFollowing.filter((p) => {
      const hay = normalizeName(`${p.name} ${p.federation ?? ''} ${p.club ?? ''}`)
      return tokens.every((t) => hay.includes(t))
    })
  }, [sortedFollowing, search])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    const onPointerDown = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (!following.length) return null

  const useCompactPicker = sortedFollowing.length > COMPACT_THRESHOLD

  return (
    <div className="fav-filter-bar" role="group" aria-label={isEs ? 'Filtrar por favoritos' : 'Filter by favorites'}>
      <button
        type="button"
        className={`preset-chip ${value === 'all' ? 'is-active' : ''}`}
        onClick={() => onChange('all')}
      >
        {isEs ? 'Todos' : 'All'}
      </button>
      {sortedFollowing.length > 1 ? (
        <button
          type="button"
          className={`preset-chip ${value === 'followed' ? 'is-active' : ''}`}
          onClick={() => onChange('followed')}
        >
          <Heart size={11} /> {isEs ? 'Solo seguidos' : 'Followed'} ({sortedFollowing.length})
        </button>
      ) : null}

      {!useCompactPicker ? (
        sortedFollowing.map((player) => {
          const isPrimary = player.id === primaryId
          const active = value === player.id
          return (
            <button
              key={player.id}
              type="button"
              className={`preset-chip ${active ? 'is-active' : ''}`}
              onClick={() => onChange(active ? 'all' : player.id)}
              title={player.name}
            >
              {isPrimary ? (
                <Star size={11} fill="currentColor" />
              ) : (
                <Heart size={11} fill={active ? 'currentColor' : 'none'} />
              )}{' '}
              {shortPlayerLabel(player.name)}
            </button>
          )
        })
      ) : (
        <>
          {primaryPlayer ? (
            <button
              type="button"
              className={`preset-chip ${value === primaryPlayer.id ? 'is-active' : ''}`}
              onClick={() => onChange(value === primaryPlayer.id ? 'all' : primaryPlayer.id)}
              title={primaryPlayer.name}
            >
              <Star size={11} fill="currentColor" /> {shortPlayerLabel(primaryPlayer.name)}
            </button>
          ) : null}

          {selectedPlayer && selectedPlayer.id !== primaryId ? (
            <button
              type="button"
              className="preset-chip is-active"
              onClick={() => onChange('all')}
              title={isEs ? `Quitar filtro: ${selectedPlayer.name}` : `Clear filter: ${selectedPlayer.name}`}
            >
              <Heart size={11} fill="currentColor" /> {shortPlayerLabel(selectedPlayer.name)} <X size={11} />
            </button>
          ) : null}

          <div className="fav-picker" ref={pickerRef}>
            <button
              type="button"
              className={`preset-chip fav-picker__trigger ${open ? 'is-open' : ''}`}
              aria-expanded={open}
              aria-haspopup="listbox"
              onClick={() => {
                setOpen((prev) => !prev)
                setSearch('')
              }}
            >
              <Search size={11} />
              <span>
                {isEs ? 'Elegir jugador' : 'Pick player'} ({sortedFollowing.length})
              </span>
              <ChevronDown size={12} />
            </button>

            {open ? (
              <div className="fav-picker__popover" role="listbox">
                <label className="fav-picker__search">
                  <Search size={13} />
                  <input
                    ref={inputRef}
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={isEs ? 'Buscar jugador o país...' : 'Search player or country...'}
                  />
                </label>
                <div className="fav-picker__list">
                  {filteredPickerPlayers.length ? (
                    filteredPickerPlayers.map((player) => {
                      const active = value === player.id
                      const isPrimary = player.id === primaryId
                      return (
                        <button
                          key={player.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`fav-picker__option ${active ? 'is-active' : ''}`}
                          onClick={() => {
                            onChange(active ? 'all' : player.id)
                            setOpen(false)
                            setSearch('')
                          }}
                        >
                          <span className="fav-picker__option-main">
                            {player.federation ? <FederationFlag code={player.federation} /> : null}
                            <span className="fav-picker__option-name">{player.name}</span>
                            {isPrimary ? <Star size={11} fill="currentColor" className="fav-picker__star" /> : null}
                          </span>
                          {active ? <Check size={13} /> : null}
                        </button>
                      )
                    })
                  ) : (
                    <div className="fav-picker__empty">
                      {isEs ? 'Sin coincidencias' : 'No matches'}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}
