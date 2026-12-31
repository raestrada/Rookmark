import { asset } from '../lib/assets'
import { materialLabel, type MaterialState } from '../lib/material'
import { cx } from '../lib/utils'

interface MaterialAdvantageProps {
  material: MaterialState
  side: 'w' | 'b'
  isEs: boolean
  compact?: boolean
}

export function MaterialAdvantage({ material, side, isEs, compact = false }: MaterialAdvantageProps) {
  const captured = side === 'w' ? material.capturedByWhite : material.capturedByBlack
  const capturedColor = side === 'w' ? 'b' : 'w'
  const advantage = side === 'w' ? material.advantageWhite : -material.advantageWhite
  if (captured.length === 0 && advantage <= 0) return null

  const title =
    advantage > 0
      ? isEs
        ? `Ventaja de material: ${materialLabel(advantage)}`
        : `Material advantage: ${materialLabel(advantage)}`
      : isEs
        ? 'Piezas capturadas'
        : 'Captured pieces'

  return (
    <span
      className={cx('material-adv', compact && 'material-adv--compact', advantage > 0 && 'is-ahead')}
      title={title}
      aria-label={title}
    >
      {captured.length > 0 ? (
        <span className="material-adv__pieces" aria-hidden="true">
          {captured.map((piece, index) => (
            <img
              key={`${piece}-${index}`}
              src={asset(`pieces/${capturedColor}${piece.toUpperCase()}.svg`)}
              alt=""
              draggable={false}
            />
          ))}
        </span>
      ) : null}
      {advantage > 0 ? <strong className="material-adv__score">{materialLabel(advantage)}</strong> : null}
    </span>
  )
}
