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

interface PremoveSpec {
  from: string
  to: string
  promotion?: string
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
  /** Optional live-play props (all backwards-compatible). */
  playerColor?: 'w' | 'b' | null
  allowPremove?: boolean
  premove?: PremoveSpec | null
  onPremoveChange?: (premove: PremoveSpec | null) => void
  enableDrag?: boolean
  externalSquares?: Record<string, string>
  drawColorOverride?: string | null
  onUserDrawChange?: (draw: { arrows: BoardArrow[]; squares: Record<string, string> }) => void
  clearDrawSignal?: number
}

interface DragState {
  from: string
  pieceColor: 'w' | 'b'
  pieceType: string
  startX: number
  startY: number
  x: number
  y: number
  active: boolean
  isPremove: boolean
  hoverSquare: string | null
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
  hintSquare = null,
  playerColor = null,
  allowPremove = false,
  premove = null,
  onPremoveChange,
  enableDrag = false,
  externalSquares,
  drawColorOverride = null,
  onUserDrawChange,
  clearDrawSignal = 0
}: ChessboardProps) {
  const intl = useIntl()
  const { dir } = useLocale()
  const [internalFlipped, setInternalFlipped] = useState(orientation === 'black')
  const flipped = onOrientationChange ? orientation === 'black' : internalFlipped

  const [selectedSquare, setSelectedSquare] = useState<string | null>(null)
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string; color: 'w' | 'b' } | null>(null)
  const [userArrows, setUserArrows] = useState<BoardArrow[]>([])
  const [userSquares, setUserSquares] = useState<Record<string, string>>({})
  const [dragState, setDragState] = useState<DragState | null>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const drawStartRef = useRef<string | null>(null)
  const leftDrawStartRef = useRef<string | null>(null)
  const suppressClickRef = useRef(false)
  const userArrowsRef = useRef<BoardArrow[]>([])
  const userSquaresRef = useRef<Record<string, string>>({})
  const lastClearSignalRef = useRef(clearDrawSignal)

  userArrowsRef.current = userArrows
  userSquaresRef.current = userSquares

  useEffect(() => setInternalFlipped(orientation === 'black'), [orientation])

  useEffect(() => {
    setSelectedSquare(null)
    setPendingPromotion(null)
    setUserArrows([])
    setUserSquares({})
    setDragState(null)
    drawStartRef.current = null
    leftDrawStartRef.current = null
  }, [fen])

  useEffect(() => {
    if (clearDrawSignal !== lastClearSignalRef.current) {
      lastClearSignalRef.current = clearDrawSignal
      setUserArrows([])
      setUserSquares({})
      onUserDrawChange?.({ arrows: [], squares: {} })
    }
  }, [clearDrawSignal, onUserDrawChange])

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

  const checkSquare = useMemo(() => {
    if (!chessInstance || !chessInstance.inCheck()) return null
    const turn = chessInstance.turn()
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const ranks = ['8', '7', '6', '5', '4', '3', '2', '1']
    for (let r = 0; r < 8; r += 1) {
      for (let f = 0; f < 8; f += 1) {
        const piece = board[r]?.[f]
        if (piece && piece.type === 'k' && piece.color === turn) {
          return `${files[f]}${ranks[r]}`
        }
      }
    }
    return null
  }, [chessInstance, board])

  const isMyTurn = useMemo(() => {
    if (!chessInstance) return false
    if (!playerColor) return interactive
    return interactive && chessInstance.turn() === playerColor
  }, [chessInstance, playerColor, interactive])

  const canPremoveNow = Boolean(allowPremove && playerColor && chessInstance && chessInstance.turn() !== playerColor)

  const legalTargets = useMemo(() => {
    const map = new Map<string, { capture: boolean; promotion: boolean }>()
    if (!isMyTurn || !selectedSquare || !chessInstance) return map
    try {
      const moves = chessInstance.moves({ square: selectedSquare as Square, verbose: true })
      for (const m of moves) {
        map.set(m.to, { capture: Boolean(m.captured), promotion: Boolean(m.promotion) })
      }
    } catch {
      // Ignore invalid square lookup
    }
    return map
  }, [isMyTurn, selectedSquare, chessInstance])

  const emitDrawUpdate = (nextArrows: BoardArrow[], nextSquares: Record<string, string>) => {
    setUserArrows(nextArrows)
    setUserSquares(nextSquares)
    onUserDrawChange?.({ arrows: nextArrows, squares: nextSquares })
  }

  const toggleDrawSquare = (square: string, color: string) => {
    const next = { ...userSquaresRef.current }
    if (next[square] === color) delete next[square]
    else next[square] = color
    emitDrawUpdate(userArrowsRef.current, next)
  }

  const toggleDrawArrow = (from: string, to: string, color: string) => {
    const prev = userArrowsRef.current
    const idx = prev.findIndex((a) => a.from === from && a.to === to && a.color === color)
    const next = idx >= 0 ? prev.filter((_, i) => i !== idx) : [...prev, { from, to, color, opacity: 0.88, width: 15 }]
    emitDrawUpdate(next, userSquaresRef.current)
  }

  const squareFromClientPoint = (clientX: number, clientY: number): string | null => {
    const el = boardRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const col = Math.floor(((clientX - rect.left) / rect.width) * 8)
    const row = Math.floor(((clientY - rect.top) / rect.height) * 8)
    if (col < 0 || col > 7 || row < 0 || row > 7) return null
    const fileIdx = flipped ? 7 - col : col
    const rankNum = flipped ? row + 1 : 8 - row
    return `${String.fromCharCode(97 + fileIdx)}${rankNum}`
  }

  const tryExecuteOrPremove = (from: string, to: string): boolean => {
    if (from === to || !chessInstance) return false
    if (isMyTurn) {
      let matching: Array<{ promotion?: string }> = []
      try {
        matching = chessInstance.moves({ square: from as Square, verbose: true }).filter((m) => m.to === to)
      } catch {
        matching = []
      }
      if (!matching.length) return false
      if (matching.some((m) => Boolean(m.promotion))) {
        setPendingPromotion({
          from,
          to,
          color: chessInstance.turn() === 'b' ? 'b' : 'w'
        })
        setSelectedSquare(null)
        return true
      }
      onMove?.(from, to, undefined)
      setSelectedSquare(null)
      return true
    }
    if (canPremoveNow) {
      const piece = chessInstance.get(from as Square)
      if (!piece || piece.color !== playerColor) return false
      const targetRank = to[1]
      const autoPromo =
        piece.type === 'p' &&
        ((playerColor === 'w' && targetRank === '8') || (playerColor === 'b' && targetRank === '1'))
          ? 'q'
          : undefined
      onPremoveChange?.({ from, to, promotion: autoPromo })
      setSelectedSquare(null)
      return true
    }
    return false
  }

  useEffect(() => {
    if (!dragState) return
    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - dragState.startX
      const dy = e.clientY - dragState.startY
      const becameActive = !dragState.active && Math.hypot(dx, dy) > 8
      if (becameActive) {
        setSelectedSquare(dragState.from)
      }
      const active = dragState.active || becameActive
      const hoverSquare = active ? squareFromClientPoint(e.clientX, e.clientY) : null
      setDragState((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY, active, hoverSquare } : null))
    }
    const onPointerUp = (e: PointerEvent) => {
      const current = dragState
      setDragState(null)
      if (!current.active) return
      suppressClickRef.current = true
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 100)
      const targetSq = squareFromClientPoint(e.clientX, e.clientY)
      if (targetSq && targetSq !== current.from) {
        tryExecuteOrPremove(current.from, targetSq)
      } else {
        setSelectedSquare(null)
      }
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  })

  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const ranks = ['8', '7', '6', '5', '4', '3', '2', '1']
  const displayFiles = flipped ? [...files].reverse() : files
  const displayRanks = flipped ? [...ranks].reverse() : ranks

  const handleSquareClick = (square: string, piece: { color: string; type: string } | null | undefined) => {
    if (suppressClickRef.current) return
    if (drawColorOverride) return

    if (!isMyTurn && !canPremoveNow) {
      if (enableDrawing && (userArrows.length || Object.keys(userSquares).length)) {
        emitDrawUpdate([], {})
      }
      return
    }

    if (canPremoveNow && !isMyTurn) {
      if (selectedSquare && selectedSquare !== square) {
        const executed = tryExecuteOrPremove(selectedSquare, square)
        if (executed) return
      }
      if (premove && !selectedSquare) {
        onPremoveChange?.(null)
      }
      if (selectedSquare === square) {
        setSelectedSquare(null)
        return
      }
      if (piece && piece.color === playerColor) {
        setSelectedSquare(square)
        return
      }
      setSelectedSquare(null)
      onPremoveChange?.(null)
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
      if (!playerColor || piece.color === playerColor) {
        setSelectedSquare(square)
        return
      }
    }

    setSelectedSquare(null)
    if (enableDrawing && (userArrows.length || Object.keys(userSquares).length)) {
      emitDrawUpdate([], {})
    }
  }

  const handleSquarePointerDown = (
    e: React.PointerEvent,
    square: string,
    piece: { color: 'w' | 'b'; type: string } | null | undefined
  ) => {
    if (e.button === 0 && drawColorOverride && enableDrawing) {
      leftDrawStartRef.current = square
      return
    }
    if (e.button !== 0 || !enableDrag || !piece || !chessInstance) return
    if (drawColorOverride) return
    const canDragOwnMove =
      isMyTurn && piece.color === chessInstance.turn() && (!playerColor || piece.color === playerColor)
    const canDragPremove = canPremoveNow && piece.color === playerColor
    if (!canDragOwnMove && !canDragPremove) return
    // Do NOT select on pointerDown so a plain tap/click doesn't immediately
    // toggle selection off inside handleSquareClick. Selection happens either
    // on click or once pointer movement exceeds the drag threshold.
    setDragState({
      from: square,
      pieceColor: piece.color,
      pieceType: piece.type,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      active: false,
      isPremove: canDragPremove && !canDragOwnMove,
      hoverSquare: null
    })
  }

  const handleSquarePointerUp = (e: React.PointerEvent, square: string) => {
    if (e.button === 0 && drawColorOverride && enableDrawing && leftDrawStartRef.current) {
      const start = leftDrawStartRef.current
      leftDrawStartRef.current = null
      if (start === square) toggleDrawSquare(square, drawColorOverride)
      else toggleDrawArrow(start, square, drawColorOverride)
    }
  }

  const handleSquareMouseDown = (e: React.MouseEvent, square: string) => {
    if (e.button !== 2) return
    if (premove) onPremoveChange?.(null)
    if (!enableDrawing) return
    drawStartRef.current = square
  }

  const handleSquareMouseUp = (e: React.MouseEvent, square: string) => {
    if (!enableDrawing || e.button !== 2) return
    const start = drawStartRef.current
    drawStartRef.current = null
    if (!start) return

    const color = drawColorOverride ?? drawColorFromModifiers(e)
    if (start === square) {
      toggleDrawSquare(square, color)
      return
    }
    toggleDrawArrow(start, square, color)
  }

  const mergedArrows = useMemo(() => {
    const base = arrows ?? []
    return base.length || userArrows.length ? [...base, ...userArrows] : []
  }, [arrows, userArrows])

  const mergedSquares = useMemo(() => {
    if (!externalSquares && !Object.keys(userSquares).length) return {}
    return { ...(externalSquares ?? {}), ...userSquares }
  }, [externalSquares, userSquares])

  return (
    <div className={cx('board-wrap', dir === 'rtl' && 'board-wrap--rtl')}>
      <div
        ref={boardRef}
        className={cx(
          'chessboard',
          (interactive || canPremoveNow) && !drawColorOverride && 'is-interactive',
          drawColorOverride && 'is-draw-mode'
        )}
        role="img"
        aria-label={intl.formatMessage({ id: 'analysis.evaluation' })}
        dir="ltr"
        onContextMenu={(e) => {
          if (enableDrawing || allowPremove) e.preventDefault()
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
            const userMarkColor = mergedSquares[square]
            const isDraggingSource = Boolean(dragState?.active && dragState.from === square)
            const isDragTarget = Boolean(dragState?.active && dragState.hoverSquare === square)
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
                  hintSquare === square && 'is-hint',
                  checkSquare === square && 'is-check',
                  premove?.from === square && 'is-premove-from',
                  premove?.to === square && 'is-premove-to',
                  isDragTarget && 'is-drag-target'
                )}
                data-square={square}
                onClick={() => handleSquareClick(square, piece)}
                onPointerDown={(e) => handleSquarePointerDown(e, square, piece)}
                onPointerUp={(e) => handleSquarePointerUp(e, square)}
                onMouseDown={(e) => handleSquareMouseDown(e, square)}
                onMouseUp={(e) => handleSquareMouseUp(e, square)}
              >
                {userMarkColor ? (
                  <span className="square__user-mark" style={{ backgroundColor: userMarkColor }} aria-hidden="true" />
                ) : null}
                {displayRankIndex === 7 ? <span className="coord coord--file">{file}</span> : null}
                {displayFileIndex === 0 ? <span className="coord coord--rank">{rank}</span> : null}
                {piece ? (
                  <img
                    className={cx('piece', isDraggingSource && 'is-dragging-origin')}
                    src={asset(`pieces/${piece.color}${piece.type.toUpperCase()}.svg`)}
                    alt=""
                    draggable={false}
                  />
                ) : null}
                {legal ? (
                  <span className={legal.capture ? 'square__legal-capture' : 'square__legal-dot'} aria-hidden="true" />
                ) : null}
                {annotation?.square === square && annotation.glyph ? (
                  <span className={cx('square__notation', `square__notation--${annotation.tone}`)} aria-hidden="true">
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
          <div
            className="promo-picker"
            role="dialog"
            aria-modal="true"
            aria-label={intl.formatMessage({ id: 'analysis.title' })}
          >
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
      {dragState?.active ? (
        <img
          className="drag-ghost-piece"
          src={asset(`pieces/${dragState.pieceColor}${dragState.pieceType.toUpperCase()}.svg`)}
          alt=""
          draggable={false}
          style={{
            left: `${dragState.x}px`,
            top: `${dragState.y}px`
          }}
        />
      ) : null}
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
  const sideMark = Math.abs(scoreWhite) < 15 ? '=' : scoreWhite > 0 ? '♔' : '♚'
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
