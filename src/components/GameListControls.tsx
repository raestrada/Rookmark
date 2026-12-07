import { ArrowUpDown, Sparkles } from 'lucide-react'
import { useLocale } from '../contexts/LocaleContext'
import type { GameColorFilter, GameSortOrder } from '../engine/playerProfile'
import type { GameTimeControlFilter } from '../types'
import { TimeControlFilter } from './TimeControlFilter'

interface GameListControlsProps {
  colorFilter: GameColorFilter
  onColorChange: (next: GameColorFilter) => void
  sortOrder: GameSortOrder
  onSortChange: (next: GameSortOrder) => void
  showColorFilter?: boolean
  counts?: { all: number; white: number; black: number }
  timeControlFilter?: GameTimeControlFilter
  onTimeControlChange?: (next: GameTimeControlFilter) => void
  timeControlCounts?: { standard: number; rapid: number; blitz: number; all: number }
}

export function GameListControls({
  colorFilter,
  onColorChange,
  sortOrder,
  onSortChange,
  showColorFilter = true,
  counts,
  timeControlFilter,
  onTimeControlChange,
  timeControlCounts
}: GameListControlsProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')

  return (
    <div className="game-list-controls">
      {timeControlFilter && onTimeControlChange ? (
        <TimeControlFilter
          value={timeControlFilter}
          onChange={onTimeControlChange}
          counts={timeControlCounts}
        />
      ) : null}

      {showColorFilter ? (
        <div className="player-filter-bar" role="group" aria-label={isEs ? 'Filtrar por color' : 'Filter by color'}>
          <button
            type="button"
            className={`filter-pill ${colorFilter === 'all' ? 'is-active' : ''}`}
            onClick={() => onColorChange('all')}
          >
            {isEs ? 'Todas' : 'All'}
            {counts ? ` (${counts.all})` : ''}
          </button>
          <button
            type="button"
            className={`filter-pill ${colorFilter === 'w' ? 'is-active' : ''}`}
            onClick={() => onColorChange('w')}
          >
            <span className="game-side-dot game-side-dot--white" />
            {isEs ? 'Blancas' : 'White'}
            {counts ? ` (${counts.white})` : ''}
          </button>
          <button
            type="button"
            className={`filter-pill ${colorFilter === 'b' ? 'is-active' : ''}`}
            onClick={() => onColorChange('b')}
          >
            <span className="game-side-dot game-side-dot--black" />
            {isEs ? 'Negras' : 'Black'}
            {counts ? ` (${counts.black})` : ''}
          </button>
        </div>
      ) : null}

      <div className="follow-sort-controls">
        <label
          className="follow-select-field"
          title={
            isEs
              ? 'Fórmula Mejores partidas: Precisión (55%) + Control ACPL (20%) + Resultado (+18 victoria / +4 tablas) + Brillantes (!!) − Errores graves − penalización a abandonos cortos'
              : 'Best games formula: Accuracy (55%) + ACPL control (20%) + Outcome (+18 win / +4 draw) + Brilliancies (!!) − Blunders − short-stub penalty'
          }
        >
          {sortOrder === 'best' ? <Sparkles size={13} /> : <ArrowUpDown size={13} />}
          <span>{isEs ? 'Ordenar' : 'Sort'}</span>
          <select value={sortOrder} onChange={(e) => onSortChange(e.target.value as GameSortOrder)}>
            <option value="recent">{isEs ? 'Más recientes' : 'Most recent'}</option>
            <option value="best">{isEs ? 'Mejores partidas (fórmula)' : 'Best games (formula)'}</option>
            <option value="accuracy">{isEs ? 'Mayor precisión %' : 'Highest accuracy %'}</option>
            <option value="brilliant">{isEs ? 'Más brillantes (!!)' : 'Most brilliancies (!!)'}</option>
          </select>
        </label>
      </div>
    </div>
  )
}
