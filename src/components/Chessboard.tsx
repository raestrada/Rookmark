import { useEffect, useState } from 'react'
import { Chess } from 'chess.js'
import { FlipVertical2 } from 'lucide-react'
import { useIntl } from 'react-intl'
import { useLocale } from '../contexts/LocaleContext'
import { asset } from '../lib/assets'
import { cx } from '../lib/utils'

interface ChessboardProps {
  fen: string
  lastMove?: { from: string; to: string } | null
  bestMove?: { from: string; to: string } | null
  orientation?: 'white' | 'black'
  annotation?: { square: string; glyph: string; tone: string } | null
}

export function Chessboard({ fen, lastMove, bestMove, orientation = 'white', annotation }: ChessboardProps) {
  const intl = useIntl()
  const { dir } = useLocale()
  const [flipped, setFlipped] = useState(orientation === 'black')

  useEffect(() => setFlipped(orientation === 'black'), [orientation])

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
      </div>
      <button
        type="button"
        className="board-flip"
        onClick={() => setFlipped((value) => !value)}
        aria-label={intl.formatMessage({ id: 'analysis.flipBoard' })}
      >
        <FlipVertical2 size={16} />
      </button>
    </div>
  )
}

export function EvaluationBar({ scoreWhite, label }: { scoreWhite: number; label: string }) {
  const whitePercent =
    Math.abs(scoreWhite) >= 9_000
      ? scoreWhite > 0
        ? 99
        : 1
      : Math.max(2, Math.min(98, 50 + 50 * (2 / (1 + Math.exp(-scoreWhite / 420)) - 1)))
  return (
    <div className="eval-bar" aria-label={label}>
      <div className="eval-bar__white" style={{ height: `${whitePercent}%` }} />
      <span>{label}</span>
    </div>
  )
}
