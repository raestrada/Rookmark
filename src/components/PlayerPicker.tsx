import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Heart, Search, Star, X } from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { FederationFlag } from './FederationFlag'
import { rankPlayerMatches } from '../lib/playerSearch'
import { cx } from '../lib/utils'
import type { FollowedPlayer, PlayerDirectoryEntry } from '../types'

type PickerPlayer = FollowedPlayer | PlayerDirectoryEntry

interface PlayerPickerProps {
  value: string
  onChange: (id: string) => void
  followed?: FollowedPlayer[]
  selected?: PickerPlayer | null
  label?: string
  placeholder?: string
  disabled?: boolean
  excludeId?: string
  size?: 'sm' | 'md'
  className?: string
}

const EMPTY_FOLLOWED: FollowedPlayer[] = []

function isDirectoryEntry(player: PickerPlayer): player is PlayerDirectoryEntry {
  return 'isFollowed' in player
}

function playerMeta(player: PickerPlayer, isEs: boolean): string {
  const bits: string[] = []
  if (player.title) bits.push(player.title)
  if (isDirectoryEntry(player)) {
    const rating = player.fideRating ?? player.rating
    if (player.fideRating) bits.push(`FIDE ${player.fideRating}`)
    else if (rating) bits.push(`ELO real ${rating}`)
  }
  if (player.federation) bits.push(player.federation)
  if (player.tournamentsCount) {
    bits.push(`${player.tournamentsCount} ${isEs ? 'torneos' : 'events'}`)
  }
  return bits.join(' · ')
}

function optionMeta(player: PlayerDirectoryEntry, isEs: boolean): string {
  const bits: string[] = []
  if (player.fideRating) bits.push(`ELO FIDE ${player.fideRating}`)
  else if (player.rating) bits.push(`ELO real ${player.rating}`)
  if (player.club) bits.push(player.club)
  if (player.tournamentsCount) bits.push(`${player.tournamentsCount} ${isEs ? 'torneos' : 'events'}`)
  if (player.gamesCount) bits.push(`${player.gamesCount} PGN`)
  if (player.fideId) bits.push(`FIDE ${player.fideId}`)
  return bits.join(' · ') || (isEs ? 'Sin datos adicionales' : 'No extra data')
}

export function PlayerPicker({
  value,
  onChange,
  followed = EMPTY_FOLLOWED,
  selected = null,
  label,
  placeholder,
  disabled = false,
  excludeId,
  size = 'md',
  className
}: PlayerPickerProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision, refresh } = useDatabase()

  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [coords, setCoords] = useState<{
    left: number
    top?: number
    bottom?: number
    width: number
    maxHeight: number
  } | null>(null)
  const deferredSearch = useDeferredValue(search)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const listId = useId()

  const selectedEntry = useMemo(() => {
    if (!value) return null
    if (selected && selected.id === value) return selected
    const fromFollowed = followed.find((player) => player.id === value)
    if (fromFollowed) return fromFollowed
    return db.getPlayerRecord(value)
  }, [value, selected, followed, db, revision])

  const followedEntries = useMemo<PlayerDirectoryEntry[]>(() => {
    const primaryId = db.getPrimaryFavoriteId()
    const hiddenId = excludeId && excludeId !== value ? excludeId : null
    return followed
      .filter((player) => player.id !== hiddenId)
      .map((player) => ({
        id: player.id,
        fideId: player.fideId,
        name: player.name,
        normalizedName: player.normalizedName,
        federation: player.federation,
        title: player.title,
        sex: player.sex,
        birthYear: player.birthYear,
        club: player.club,
        rating: null,
        fideRating: null,
        tournamentsCount: player.tournamentsCount,
        gamesCount: 0,
        isFollowed: true,
        isPrimary: player.id === primaryId,
        averageScorePercent: player.averageScorePercent,
        latestTournament: player.latestTournament,
        followedAt: player.followedAt
      }))
      .sort((a, b) => {
        if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1
        return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })
      })
  }, [followed, excludeId, value, db, revision])

  const results = useMemo(() => {
    if (!open) return []
    const query = deferredSearch.trim()
    if (!query) return followedEntries
    const hideId = excludeId && excludeId !== value ? excludeId : undefined
    const rows = db.searchPlayers(query, { limit: 240, excludeId: hideId })
    return rankPlayerMatches(rows, query, 40)
  }, [open, db, revision, deferredSearch, excludeId, value, followedEntries])

  const activeOption = results.length ? Math.min(activeIndex, results.length - 1) : 0

  const updatePosition = () => {
    const trigger = triggerRef.current
    if (!trigger || typeof window === 'undefined') return
    const rect = trigger.getBoundingClientRect()
    const margin = 12
    const gap = 6
    const width = Math.min(440, window.innerWidth - margin * 2)
    const left = Math.min(Math.max(rect.left, margin), window.innerWidth - width - margin)
    const spaceBelow = window.innerHeight - rect.bottom - margin
    const spaceAbove = rect.top - margin
    const openAbove = spaceBelow < 320 && spaceAbove > spaceBelow
    const maxHeight = Math.max(220, Math.min(460, (openAbove ? spaceAbove : spaceBelow) - gap))
    setCoords(
      openAbove
        ? { left, bottom: window.innerHeight - rect.top + gap, width, maxHeight }
        : { left, top: rect.bottom + gap, width, maxHeight }
    )
  }

  useEffect(() => {
    if (!open) return
    updatePosition()
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    const onViewportChange = () => updatePosition()
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [deferredSearch])

  useEffect(() => {
    if (!open) return
    const list = listRef.current
    const active = list?.querySelector<HTMLElement>(`[data-option-index="${activeOption}"]`)
    if (list && active) {
      const top = active.offsetTop
      const bottom = top + active.offsetHeight
      if (top < list.scrollTop) list.scrollTop = top
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
    }
  }, [activeOption, open])

  const openPicker = () => {
    if (disabled) return
    updatePosition()
    setSearch('')
    setActiveIndex(0)
    setOpen(true)
  }

  const closePicker = (restoreFocus = false) => {
    setOpen(false)
    setCoords(null)
    setSearch('')
    setActiveIndex(0)
    if (restoreFocus) triggerRef.current?.focus()
  }

  const choose = (id: string) => {
    onChange(id)
    closePicker(true)
  }

  const toggleFollow = async (player: PlayerDirectoryEntry) => {
    await db.toggleFollow(player.id)
    refresh()
  }

  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((current) => (results.length ? Math.min(current + 1, results.length - 1) : 0))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((current) => (results.length ? Math.max(current - 1, 0) : 0))
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(0)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(results.length ? results.length - 1 : 0)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const player = results[activeOption]
      if (player) choose(player.id)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      closePicker(true)
    }
  }

  const triggerLabel = selectedEntry
    ? selectedEntry.name
    : value
      ? value
      : (placeholder ?? (isEs ? 'Elegir jugador…' : 'Choose a player…'))

  return (
    <div className={cx('player-picker', className)} ref={rootRef}>
      {label ? <span className="player-picker__label">{label}</span> : null}
      <button
        type="button"
        ref={triggerRef}
        className={cx('player-picker__trigger', size === 'sm' && 'player-picker__trigger--sm', open && 'is-open')}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? closePicker() : openPicker())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            openPicker()
          }
        }}
        title={selectedEntry?.name ?? triggerLabel}
      >
        {selectedEntry ? (
          <span className="player-picker__value">
            {selectedEntry.federation ? <FederationFlag code={selectedEntry.federation} /> : null}
            <span className="player-picker__name">{selectedEntry.name}</span>
            <span className="player-picker__meta">{playerMeta(selectedEntry, isEs)}</span>
          </span>
        ) : (
          <span className="player-picker__placeholder">{triggerLabel}</span>
        )}
        <ChevronDown size={15} className="player-picker__chevron" />
      </button>

      {open && coords
        ? createPortal(
            <div
              ref={popoverRef}
              className="player-picker__popover"
              role="dialog"
              aria-label={isEs ? 'Buscar jugador' : 'Search player'}
              style={{
                left: coords.left,
                top: coords.top,
                bottom: coords.bottom,
                width: coords.width,
                maxHeight: coords.maxHeight
              }}
            >
              <div className="player-picker__search">
                <Search size={14} />
                <input
                  ref={inputRef}
                  type="text"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-autocomplete="list"
                  aria-activedescendant={results.length ? `${listId}-option-${activeOption}` : undefined}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={onSearchKeyDown}
                  placeholder={isEs ? 'Nombre, FIDE, federación o club…' : 'Name, FIDE, federation or club…'}
                  autoComplete="off"
                  spellCheck={false}
                />
                {search ? (
                  <button
                    type="button"
                    className="player-picker__clear"
                    onClick={() => {
                      setSearch('')
                      inputRef.current?.focus()
                    }}
                    aria-label={isEs ? 'Limpiar búsqueda' : 'Clear search'}
                  >
                    <X size={13} />
                  </button>
                ) : null}
              </div>

              <div className="player-picker__hint">
                <span>
                  {search.trim()
                    ? isEs
                      ? `${results.length} resultados`
                      : `${results.length} results`
                    : isEs
                      ? `Seguidos (${results.length})`
                      : `Followed (${results.length})`}
                </span>
                <span>
                  {search.trim()
                    ? isEs
                      ? 'Busca en todos los torneos'
                      : 'Search every tournament'
                    : isEs
                      ? 'Escribe para buscar en el directorio'
                      : 'Type to search the directory'}
                </span>
              </div>

              <div className="player-picker__list" role="listbox" id={listId} ref={listRef}>
                {results.length ? (
                  results.map((player, index) => {
                    const showFollowedDivider =
                      index > 0 && Boolean(results[index - 1].isFollowed) && !player.isFollowed
                    return (
                      <div key={player.id} role="presentation">
                        {showFollowedDivider ? (
                          <div className="player-picker__group" role="presentation">
                            {isEs ? 'Más jugadores' : 'More players'}
                          </div>
                        ) : null}
                        <div
                          id={`${listId}-option-${index}`}
                          role="option"
                          aria-selected={player.id === value}
                          data-option-index={index}
                          className={cx(
                            'player-picker__option',
                            index === activeOption && 'is-active',
                            player.id === value && 'is-selected'
                          )}
                          onMouseEnter={() => setActiveIndex(index)}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => choose(player.id)}
                        >
                          {player.federation ? (
                            <FederationFlag code={player.federation} />
                          ) : (
                            <span className="player-picker__flag-placeholder" />
                          )}
                          <span className="player-picker__option-body">
                            <span className="player-picker__option-name">
                              <span className="player-picker__option-name-text">{player.name}</span>
                              {player.title ? <em>{player.title}</em> : null}
                              {player.isPrimary ? (
                                <Star size={11} fill="currentColor" className="player-picker__primary" />
                              ) : null}
                            </span>
                            <span className="player-picker__option-meta">{optionMeta(player, isEs)}</span>
                          </span>
                          <button
                            type="button"
                            className={cx('player-picker__follow', player.isFollowed && 'is-followed')}
                            title={
                              player.isFollowed
                                ? isEs
                                  ? 'Dejar de seguir'
                                  : 'Unfollow'
                                : isEs
                                  ? 'Seguir jugador'
                                  : 'Follow player'
                            }
                            aria-label={
                              player.isFollowed
                                ? isEs
                                  ? `Dejar de seguir a ${player.name}`
                                  : `Unfollow ${player.name}`
                                : isEs
                                  ? `Seguir a ${player.name}`
                                  : `Follow ${player.name}`
                            }
                            onClick={(event) => {
                              event.stopPropagation()
                              void toggleFollow(player)
                            }}
                          >
                            {player.isFollowed ? <Star size={14} fill="currentColor" /> : <Heart size={14} />}
                          </button>
                          {player.id === value ? <Check size={15} className="player-picker__check" /> : null}
                        </div>
                      </div>
                    )
                  })
                ) : (
                  <div className="player-picker__empty">
                    {search.trim()
                      ? isEs
                        ? 'Sin coincidencias. Prueba con otro nombre, FIDE, país o club.'
                        : 'No matches. Try another name, FIDE id, country or club.'
                      : isEs
                        ? 'No sigues a nadie todavía. Escribe para buscar en todo el directorio.'
                        : 'You are not following anyone yet. Type to search the full directory.'}
                  </div>
                )}
              </div>

              <div className="player-picker__footer">
                <span>
                  <kbd>↑</kbd> <kbd>↓</kbd> {isEs ? 'navegar' : 'navigate'}
                </span>
                <span>
                  <kbd>Enter</kbd> {isEs ? 'elegir' : 'select'}
                </span>
                <span>
                  <kbd>Esc</kbd> {isEs ? 'cerrar' : 'close'}
                </span>
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  )
}
