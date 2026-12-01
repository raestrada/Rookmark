import { useEffect, useState } from 'react'
import { Chess } from 'chess.js'
import { FlipVertical2 } from 'lucide-react'
import { useIntl } from 'react-intl'
import { useLocale } from '../contexts/LocaleContext'
import { asset } from '../lib/assets'
import { evaluationBarPercent } from '../engine/analysis'
import { cx } from '../lib/utils'

export interface BoardArrow {
  from: string
  to: string
  color?: string
  opacity?: number
  width?: number
  label?: string
}

interface ChessboardProps {
  fen: string
  lastMove?: { from: string; to: string } | null
  bestMove?: { from: string; to: string } | null
  arrows?: BoardArrow[]
  orientation?: 'white' | 'black'
  onOrientationChange?: (orientation: 'white' | 'black') => void
  annotation?: { square: string; glyph: string; tone: string } | null
  showFlipButton?: boolean
}

function squareToCoords(square: string, flipped: boolean): { x: number; y: number } | null {
  if (!square || square.length < 2) return null
  const fileIdx = square.charCodeAt(0) - 97
  const rankNum = Number(square[1])
  if (fileIdx < 0 || fileIdx > 7 || !Number.isFinite(rankNum) || rankNum < 1 || rankNum > 8) return null
  const col = flipped ? 7 - fileIdx : fileIdx
  const row = flipped ? rankNum - 1 : 8 - rankNum
  return { x: col * 100 + 50, y: row * 100 + 50 }
}

export function Chessboard({
  fen,
  lastMove,
  bestMove,
  arrows,
  orientation = 'white',
  onOrientationChange,
  annotation,
  showFlipButton = false
}: ChessboardProps) {
  const intl = useIntl()
  const { dir } = useLocale()
  const [internalFlipped, setInternalFlipped] = useState(orientation === 'black')
  const flipped = onOrientationChange ? orientation === 'black' : internalFlipped

  useEffect(() => setInternalFlipped(orientation === 'black'), [orientation])

  const flipBoard = () => {
    const next = flipped ? 'white' : 'black'
    if (onOrientationChange) onOrientationChange(next)
    else setInternalFlipped(next === 'black')
  }

  let board: ReturnType<Chess['board']>
  try {
    board = new Chess(fen).board()
  } catch {
    board = []
  }

  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const ranks = ['8', '7', '6', '5', '4', '3', '2', '1']
  const displayFiles = flipped ? [...files].reverse() : files
  const displayRanks = flipped ? [...ranks].reverse() : ranks

  return (
    <div className={cx('board-wrap', dir === 'rtl' && 'board-wrap--rtl')}>
      <div
        className="chessboard"
        role="img"
        aria-label={intl.formatMessage({ id: 'analysis.evaluation' })}
        dir="ltr"
      >
        {displayRanks.map((rank, displayRankIndex) => {
          const actualRankIndex = ranks.indexOf(rank)
          return displayFiles.map((file, displayFileIndex) => {
            const actualFileIndex = files.indexOf(file)
            const piece = board[actualRankIndex]?.[actualFileIndex]
            const square = `${file}${rank}`
            const isLight = (actualFileIndex + actualRankIndex) % 2 === 0
            return (
              <div
                key={square}
                className={cx(
                  'square',
                  isLight ? 'square--light' : 'square--dark',
                  lastMove?.from === square && 'is-last-from',
                  lastMove?.to === square && 'is-last-to',
                  bestMove?.from === square && 'is-best-from',
                  bestMove?.to === square && 'is-best-to'
                )}
                data-square={square}
              >
                {displayRankIndex === 7 ? <span className="coord coord--file">{file}</span> : null}
                {displayFileIndex === 0 ? <span className="coord coord--rank">{rank}</span> : null}
                {piece ? (
                  <img
                    className="piece"
                    src={asset(`pieces/${piece.color}${piece.type.toUpperCase()}.svg`)}
                    alt=""
                    draggable={false}
                  />
                ) : null}
                {annotation?.square === square && annotation.glyph ? (
                  <span
                    className={cx('square__notation', `square__notation--${annotation.tone}`)}
                    aria-hidden="true"
                  >
                    {annotation.glyph}
                  </span>
                ) : null}
              </div>
            )
          })
        })}
        {arrows && arrows.length > 0 ? (
          <svg className="board-arrows" viewBox="0 0 800 800" aria-hidden="true">
            {arrows.map((arrow, index) => {
              const start = squareToCoords(arrow.from, flipped)
              const end = squareToCoords(arrow.to, flipped)
              if (!start || !end || (start.x === end.x && start.y === end.y)) return null
              const dx = end.x - start.x
              const dy = end.y - start.y
              const len = Math.hypot(dx, dy)
              const ux = dx / len
              const uy = dy / len
              const strokeWidth = arrow.width ?? 16
              const headLen = Math.min(34, Math.max(24, strokeWidth * 2.1))
              const headHalf = strokeWidth * 1.15
              const shaftStartX = start.x + ux * 16
              const shaftStartY = start.y + uy * 16
              const shaftEndX = end.x - ux * (headLen - 4)
              const shaftEndY = end.y - uy * (headLen - 4)
              const baseX = end.x - ux * headLen
              const baseY = end.y - uy * headLen
              const px = -uy
              const py = ux
              const p1 = `${end.x},${end.y}`
              const p2 = `${baseX + px * headHalf},${baseY + py * headHalf}`
              const p3 = `${baseX - px * headHalf},${baseY - py * headHalf}`
              const color = arrow.color ?? '#2e9d68'
              const opacity = arrow.opacity ?? 0.85
              return (
                <g key={`${arrow.from}-${arrow.to}-${index}`} opacity={opacity}>
                  <line
                    x1={shaftStartX}
                    y1={shaftStartY}
                    x2={shaftEndX}
                    y2={shaftEndY}
                    stroke={color}
                    strokeWidth={strokeWidth}
                    strokeLinecap="round"
                  />
                  <polygon points={`${p1} ${p2} ${p3}`} fill={color} />
                  {arrow.label ? (
                    <g transform={`translate(${end.x - ux * 14}, ${end.y - uy * 14})`}>
                      <circle r="13" fill={color} stroke="#ffffff" strokeWidth="2.5" />
                      <text
                        x="0"
                        y="4.5"
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize="14"
                        fontWeight="800"
                        fontFamily="system-ui, sans-serif"
                      >
                        {arrow.label}
                      </text>
                    </g>
                  ) : null}
                </g>
              )
            })}
          </svg>
        ) : null}
      </div>
      {showFlipButton ? (
        <button
          type="button"
          className="board-flip"
          onClick={flipBoard}
          aria-label={intl.formatMessage({ id: 'analysis.flipBoard' })}
        >
          <FlipVertical2 size={16} />
        </button>
      ) : null}
    </div>
  )
}

export function EvaluationBar({
  scoreWhite,
  label,
  orientation = 'white'
}: {
  scoreWhite: number
  label: string
  orientation?: 'white' | 'black'
}) {
  const whitePercent = evaluationBarPercent(scoreWhite)
  return (
    <div
      className={cx('eval-bar', orientation === 'black' && 'eval-bar--flipped')}
      aria-label={label}
      title={label}
    >
      <div className="eval-bar__white" style={{ height: `${whitePercent}%` }} />
      <span>{label}</span>
    </div>
  )
}
