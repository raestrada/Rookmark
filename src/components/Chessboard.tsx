import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess, type Square } from 'chess.js'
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
  interactive?: boolean
  onMove?: (from: string, to: string, promotion?: string) => void
  enableDrawing?: boolean
  hintSquare?: string | null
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

function drawColorFromModifiers(e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): string {
  if (e.shiftKey) return '#dc2626'
  if (e.altKey) return '#2563eb'
  if (e.ctrlKey || e.metaKey) return '#d97706'
  return '#2e9d68'
}

export function Chessboard({
  fen,
  lastMove,
  bestMove,
  arrows,
  orientation = 'white',
  onOrientationChange,
  annotation,
  showFlipButton = false,
  interactive = false,
  onMove,
  enableDrawing = true,
  hintSquare = null
}: ChessboardProps) {
  const intl = useIntl()
  const { dir } = useLocale()
  const [internalFlipped, setInternalFlipped] = useState(orientation === 'black')
  const flipped = onOrientationChange ? orientation === 'black' : internalFlipped

  const [selectedSquare, setSelectedSquare] = useState<string | null>(null)
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string; color: 'w' | 'b' } | null>(null)
  const [userArrows, setUserArrows] = useState<BoardArrow[]>([])
  const [userSquares, setUserSquares] = useState<Record<string, string>>({})
  const drawStartRef = useRef<string | null>(null)

  useEffect(() => setInternalFlipped(orientation === 'black'), [orientation])

  useEffect(() => {
    setSelectedSquare(null)
    setPendingPromotion(null)
    setUserArrows([])
    setUserSquares({})
    drawStartRef.current = null
  }, [fen])

  useEffect(() => {
    if (!pendingPromotion) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPendingPromotion(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pendingPromotion])

  const flipBoard = () => {
    const next = flipped ? 'white' : 'black'
    if (onOrientationChange) onOrientationChange(next)
    else setInternalFlipped(next === 'black')
  }

  const chessInstance = useMemo(() => {
    try {
      return new Chess(fen)
    } catch {
      return null
    }
  }, [fen])

  const board = useMemo(() => (chessInstance ? chessInstance.board() : []), [chessInstance])

  const legalTargets = useMemo(() => {
    const map = new Map<string, { capture: boolean; promotion: boolean }>()
    if (!interactive || !selectedSquare || !chessInstance) return map
    try {
      const moves = chessInstance.moves({ square: selectedSquare as Square, verbose: true })
      for (const m of moves) {
        map.set(m.to, { capture: Boolean(m.captured), promotion: Boolean(m.promotion) })
      }
    } catch {
      // Ignore invalid square lookup
    }
    return map
  }, [interactive, selectedSquare, chessInstance])

  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const ranks = ['8', '7', '6', '5', '4', '3', '2', '1']
  const displayFiles = flipped ? [...files].reverse() : files
  const displayRanks = flipped ? [...ranks].reverse() : ranks

  const handleSquareClick = (square: string, piece: { color: string; type: string } | null | undefined) => {
    if (!interactive) {
      if (enableDrawing && (userArrows.length || Object.keys(userSquares).length)) {
        setUserArrows([])
        setUserSquares({})
      }
      return
    }

    if (selectedSquare && legalTargets.has(square)) {
      const targetInfo = legalTargets.get(square)!
      if (targetInfo.promotion) {
        setPendingPromotion({
          from: selectedSquare,
          to: square,
          color: chessInstance?.turn() === 'b' ? 'b' : 'w'
        })
        setSelectedSquare(null)
        return
      }
      onMove?.(selectedSquare, square, undefined)
      setSelectedSquare(null)
      return
    }

    if (selectedSquare === square) {
      setSelectedSquare(null)
      return
    }

    if (piece && chessInstance && piece.color === chessInstance.turn()) {
      setSelectedSquare(square)
      return
    }

    setSelectedSquare(null)
    if (enableDrawing && (userArrows.length || Object.keys(userSquares).length)) {
      setUserArrows([])
      setUserSquares({})
    }
  }

  const handleSquareMouseDown = (e: React.MouseEvent, square: string) => {
    if (!enableDrawing || e.button !== 2) return
    drawStartRef.current = square
  }

  const handleSquareMouseUp = (e: React.MouseEvent, square: string) => {
    if (!enableDrawing || e.button !== 2) return
    const start = drawStartRef.current
    drawStartRef.current = null
    if (!start) return

    const color = drawColorFromModifiers(e)
    if (start === square) {
      setUserSquares((prev) => {
        const next = { ...prev }
        if (next[square] === color) delete next[square]
        else next[square] = color
        return next
      })
      return
    }

    setUserArrows((prev) => {
      const idx = prev.findIndex((a) => a.from === start && a.to === square && a.color === color)
      if (idx >= 0) return prev.filter((_, i) => i !== idx)
      return [...prev, { from: start, to: square, color, opacity: 0.88, width: 15 }]
    })
  }

  const mergedArrows = useMemo(() => {
    const base = arrows ?? []
    return base.length || userArrows.length ? [...base, ...userArrows] : []
  }, [arrows, userArrows])

  return (
    <div className={cx('board-wrap', dir === 'rtl' && 'board-wrap--rtl')}>
      <div
        className={cx('chessboard', interactive && 'is-interactive')}
        role="img"
        aria-label={intl.formatMessage({ id: 'analysis.evaluation' })}
        dir="ltr"
        onContextMenu={(e) => {
          if (enableDrawing) e.preventDefault()
        }}
      >
        {displayRanks.map((rank, displayRankIndex) => {
          const actualRankIndex = ranks.indexOf(rank)
          return displayFiles.map((file, displayFileIndex) => {
            const actualFileIndex = files.indexOf(file)
            const piece = board[actualRankIndex]?.[actualFileIndex]
            const square = `${file}${rank}`
            const isLight = (actualFileIndex + actualRankIndex) % 2 === 0
            const legal = legalTargets.get(square)
            const userMarkColor = userSquares[square]
            return (
              <div
                key={square}
                className={cx(
                  'square',
                  isLight ? 'square--light' : 'square--dark',
                  lastMove?.from === square && 'is-last-from',
                  lastMove?.to === square && 'is-last-to',
                  bestMove?.from === square && 'is-best-from',
                  bestMove?.to === square && 'is-best-to',
                  selectedSquare === square && 'is-selected',
                  hintSquare === square && 'is-hint'
                )}
                data-square={square}
                onClick={() => handleSquareClick(square, piece)}
                onMouseDown={(e) => handleSquareMouseDown(e, square)}
                onMouseUp={(e) => handleSquareMouseUp(e, square)}
              >
                {userMarkColor ? (
                  <span
                    className="square__user-mark"
                    style={{ backgroundColor: userMarkColor }}
                    aria-hidden="true"
                  />
                ) : null}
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
                {legal ? (
                  <span
                    className={legal.capture ? 'square__legal-capture' : 'square__legal-dot'}
                    aria-hidden="true"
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
        {mergedArrows.length > 0 ? (
          <svg className="board-arrows" viewBox="0 0 800 800" aria-hidden="true">
            {mergedArrows.map((arrow, index) => {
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
        {pendingPromotion ? (
          <div className="promo-picker" role="dialog" aria-modal="true" aria-label={intl.formatMessage({ id: 'analysis.title' })}>
            <button
              type="button"
              className="promo-picker__backdrop"
              onClick={() => setPendingPromotion(null)}
              aria-label={intl.formatMessage({ id: 'common.cancel' })}
            />
            <div className="promo-picker__card">
              {(['q', 'r', 'b', 'n'] as const).map((promoPiece) => (
                <button
                  key={promoPiece}
                  type="button"
                  className="promo-picker__btn"
                  onClick={() => {
                    const pending = pendingPromotion
                    setPendingPromotion(null)
                    onMove?.(pending.from, pending.to, promoPiece)
                  }}
                >
                  <img
                    src={asset(`pieces/${pendingPromotion.color}${promoPiece.toUpperCase()}.svg`)}
                    alt={promoPiece.toUpperCase()}
                    draggable={false}
                  />
                </button>
              ))}
            </div>
          </div>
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
  const sideMark =
    Math.abs(scoreWhite) < 15 ? '=' : scoreWhite > 0 ? '♔' : '♚'
  const numericLabel = label.startsWith('+') || label.startsWith('−')
  const displayLabel = numericLabel
    ? Math.abs(scoreWhite) < 15
      ? `= ${label.replace(/^[+−]/, '')}`
      : `${sideMark} ${label}`
    : label
  return (
    <div
      className={cx('eval-bar', orientation === 'black' && 'eval-bar--flipped')}
      aria-label={displayLabel}
      title={displayLabel}
    >
      <div className="eval-bar__white" style={{ height: `${whitePercent}%` }} />
      <span>{displayLabel}</span>
    </div>
  )
}
