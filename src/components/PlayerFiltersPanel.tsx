import { SlidersHorizontal, X } from 'lucide-react'
import { useIntl } from 'react-intl'
import type { PlayerFilters, TournamentPlayer } from '../types'
import { normalizeName } from '../lib/utils'

interface PlayerFiltersPanelProps {
  players: TournamentPlayer[]
  filters: PlayerFilters
  onChange: (filters: PlayerFilters) => void
  mobileOpen: boolean
  onCloseMobile: () => void
}

export const EMPTY_FILTERS: PlayerFilters = {
  query: '',
  minAge: '',
  maxAge: '',
  minFide: '',
  maxFide: '',
  minNational: '',
  maxNational: '',
  minRating: '',
  maxRating: '',
  federation: '',
  title: '',
  followedOnly: false,
  unratedOnly: false
}

export function PlayerFiltersPanel({ players, filters, onChange, mobileOpen, onCloseMobile }: PlayerFiltersPanelProps) {
  const intl = useIntl()
  const federations = [
    ...new Set(players.map((player) => player.federation).filter((value): value is string => Boolean(value)))
  ].sort()
  const titles = [
    ...new Set(players.map((player) => player.title).filter((value): value is string => Boolean(value)))
  ].sort()

  const update = <K extends keyof PlayerFilters>(key: K, value: PlayerFilters[K]) => {
    onChange({ ...filters, [key]: value })
  }

  const toggleAgePreset = (maxAge: string) => {
    // FIDE youth rule: U-N includes players born in (year - N) or later (referenceYear - birthYear <= N).
    const value = String(Number(maxAge))
    if (filters.minAge === '' && filters.maxAge === value) {
      onChange({ ...filters, minAge: '', maxAge: '' })
    } else {
      onChange({ ...filters, minAge: '', maxAge: value })
    }
  }

  const toggleMinAgePreset = (minAge: string) => {
    if (filters.minAge === minAge && filters.maxAge === '') {
      onChange({ ...filters, minAge: '', maxAge: '' })
    } else {
      onChange({ ...filters, minAge, maxAge: '' })
    }
  }

  const toggleRatingPreset = (minRating: string) => {
    if (filters.minRating === minRating && filters.maxRating === '') {
      onChange({ ...filters, minRating: '', maxRating: '' })
    } else {
      onChange({ ...filters, minRating, maxRating: '' })
    }
  }

  const content = (
    <>
      <div className="filter-head">
        <span>
          <SlidersHorizontal size={17} />
          {intl.formatMessage({ id: 'common.filters' })}
        </span>
        <div>
          <button
            className="text-button"
            onClick={() => onChange({ ...EMPTY_FILTERS, query: filters.query })}
            type="button"
          >
            {intl.formatMessage({ id: 'common.clear' })}
          </button>
          <button
            className="icon-button filter-mobile-close"
            onClick={onCloseMobile}
            type="button"
            aria-label={intl.formatMessage({ id: 'common.close' })}
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="filter-presets" aria-label={intl.formatMessage({ id: 'common.filters' })}>
        {(['8', '10', '12', '14', '16', '18', '20'] as const).map((age) => {
          const active = filters.minAge === '' && filters.maxAge === age
          return (
            <button
              key={age}
              type="button"
              className={`preset-chip ${active ? 'is-active' : ''}`}
              onClick={() => toggleAgePreset(age)}
            >
              U{age}
            </button>
          )
        })}
        {(['50', '65'] as const).map((age) => {
          const active = filters.minAge === age && filters.maxAge === ''
          return (
            <button
              key={age}
              type="button"
              className={`preset-chip ${active ? 'is-active' : ''}`}
              onClick={() => toggleMinAgePreset(age)}
            >
              {age}+
            </button>
          )
        })}
        <button
          type="button"
          className={`preset-chip ${filters.minRating === '2000' && filters.maxRating === '' ? 'is-active' : ''}`}
          onClick={() => toggleRatingPreset('2000')}
        >
          2000+
        </button>
        <button
          type="button"
          className={`preset-chip ${filters.followedOnly ? 'is-active' : ''}`}
          onClick={() => update('followedOnly', !filters.followedOnly)}
        >
          {intl.formatMessage({ id: 'tournament.followedOnly' })}
        </button>
      </div>

      <div className="filter-group">
        <span className="filter-label">{intl.formatMessage({ id: 'tournament.age' })}</span>
        <div className="range-row">
          <input
            type="number"
            inputMode="numeric"
            min="0"
            max="100"
            placeholder={intl.formatMessage({ id: 'tournament.from' })}
            value={filters.minAge}
            onChange={(event) => update('minAge', event.target.value)}
          />
          <span>—</span>
          <input
            type="number"
            inputMode="numeric"
            min="0"
            max="100"
            placeholder={intl.formatMessage({ id: 'tournament.to' })}
            value={filters.maxAge}
            onChange={(event) => update('maxAge', event.target.value)}
          />
        </div>
      </div>

      <div className="filter-group">
        <span className="filter-label">{intl.formatMessage({ id: 'tournament.rating' })}</span>
        <div className="range-row">
          <input
            type="number"
            inputMode="numeric"
            placeholder="0"
            value={filters.minRating}
            onChange={(event) => update('minRating', event.target.value)}
          />
          <span>—</span>
          <input
            type="number"
            inputMode="numeric"
            placeholder="3000"
            value={filters.maxRating}
            onChange={(event) => update('maxRating', event.target.value)}
          />
        </div>
      </div>

      <label className="filter-group">
        <span className="filter-label">{intl.formatMessage({ id: 'common.federation' })}</span>
        <select value={filters.federation} onChange={(event) => update('federation', event.target.value)}>
          <option value="">{intl.formatMessage({ id: 'tournament.allFederations' })}</option>
          {federations.map((federation) => (
            <option key={federation} value={federation}>
              {federation}
            </option>
          ))}
        </select>
      </label>

      <label className="filter-group">
        <span className="filter-label">{intl.formatMessage({ id: 'table.title' })}</span>
        <select value={filters.title} onChange={(event) => update('title', event.target.value)}>
          <option value="">{intl.formatMessage({ id: 'tournament.allTitles' })}</option>
          {titles.map((title) => (
            <option key={title} value={title}>
              {title}
            </option>
          ))}
        </select>
      </label>

      <details
        className="filter-more-disclosure"
        open={Boolean(
          filters.minFide || filters.maxFide || filters.minNational || filters.maxNational || filters.unratedOnly
        )}
      >
        <summary className="filter-more-disclosure__summary">
          <span>
            {intl.formatMessage({ id: 'tournament.eloFide' })} / {intl.formatMessage({ id: 'tournament.eloNational' })}
          </span>
        </summary>
        <div className="filter-more-disclosure__body">
          <div className="filter-group">
            <span className="filter-label">{intl.formatMessage({ id: 'tournament.eloFide' })}</span>
            <div className="range-row">
              <input
                type="number"
                inputMode="numeric"
                placeholder="0"
                value={filters.minFide}
                onChange={(event) => update('minFide', event.target.value)}
              />
              <span>—</span>
              <input
                type="number"
                inputMode="numeric"
                placeholder="3000"
                value={filters.maxFide}
                onChange={(event) => update('maxFide', event.target.value)}
              />
            </div>
          </div>

          <div className="filter-group">
            <span className="filter-label">{intl.formatMessage({ id: 'tournament.eloNational' })}</span>
            <div className="range-row">
              <input
                type="number"
                inputMode="numeric"
                placeholder="0"
                value={filters.minNational}
                onChange={(event) => update('minNational', event.target.value)}
              />
              <span>—</span>
              <input
                type="number"
                inputMode="numeric"
                placeholder="3000"
                value={filters.maxNational}
                onChange={(event) => update('maxNational', event.target.value)}
              />
            </div>
          </div>

          <label className="toggle-row">
            <input
              type="checkbox"
              checked={filters.unratedOnly}
              onChange={(event) => update('unratedOnly', event.target.checked)}
            />
            <span>{intl.formatMessage({ id: 'tournament.unrated' })}</span>
          </label>
        </div>
      </details>
    </>
  )

  return (
    <>
      <aside className="filter-panel">{content}</aside>
      {mobileOpen ? (
        <div
          className="filter-sheet-backdrop"
          onClick={(event) => event.target === event.currentTarget && onCloseMobile()}
        >
          <div className="filter-sheet">{content}</div>
        </div>
      ) : null}
    </>
  )
}

export function filterPlayers(
  players: TournamentPlayer[],
  filters: PlayerFilters,
  followed: Set<string>
): TournamentPlayer[] {
  const queryTokens = normalizeName(filters.query).split(/\s+/).filter(Boolean)
  const number = (value: string) => (value === '' ? null : Number(value))
  const minAge = number(filters.minAge)
  const maxAge = number(filters.maxAge)
  const minFide = number(filters.minFide)
  const maxFide = number(filters.maxFide)
  const minNational = number(filters.minNational)
  const maxNational = number(filters.maxNational)
  const minRating = number(filters.minRating)
  const maxRating = number(filters.maxRating)

  return players.filter((player) => {
    if (queryTokens.length) {
      const haystack = normalizeName(
        `${player.name} ${player.club ?? ''} ${player.federation ?? ''} ${player.fideId ?? ''}`
      )
      if (!queryTokens.every((t) => haystack.includes(t))) return false
    }
    if (minAge !== null && (player.age === null || player.age < minAge)) return false
    if (maxAge !== null && (player.age === null || player.age > maxAge)) return false
    if (minFide !== null && (player.fideRating === null || player.fideRating < minFide)) return false
    if (maxFide !== null && (player.fideRating === null || player.fideRating > maxFide)) return false
    if (minNational !== null && (player.nationalRating === null || player.nationalRating < minNational)) return false
    if (maxNational !== null && (player.nationalRating === null || player.nationalRating > maxNational)) return false
    if (minRating !== null && (player.ratingUsed === null || player.ratingUsed < minRating)) return false
    if (maxRating !== null && (player.ratingUsed === null || player.ratingUsed > maxRating)) return false
    if (filters.federation && player.federation !== filters.federation) return false
    if (filters.title && player.title !== filters.title) return false
    if (filters.followedOnly && !followed.has(player.id)) return false
    if (
      filters.unratedOnly &&
      ((player.fideRating !== null && player.fideRating > 0) ||
        (player.nationalRating !== null && player.nationalRating > 0) ||
        (player.ratingUsed !== null && player.ratingUsed > 0))
    ) {
      return false
    }
    return true
  })
}
