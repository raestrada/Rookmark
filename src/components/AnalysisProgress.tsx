import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Cpu, Square } from 'lucide-react'
import { useIntl } from 'react-intl'
import type { MoveAnalysis } from '../types'
import type { ReplayMove } from '../lib/pgn'
import { asset } from '../lib/assets'
import { MOVE_NOTATION } from '../engine/analysis'
import { Chessboard } from './Chessboard'

interface AnalysisProgressProps {
  open: boolean
  fen: string
  move: ReplayMove | null
  current: number
  total: number
  depth: number
  startedAt: number
  liveMoves?: MoveAnalysis[]
  onCancel: () => void
}

const NOTATION_ORDER: MoveAnalysis['classification'][] = [
  'best',
  'good',
  'inaccuracy',
  'mistake',
  'blunder'
]

export function AnalysisProgress({
  open,
  fen,
  move,
  current,
  total,
  depth,
  startedAt,
  liveMoves = [],
  onCancel
}: AnalysisProgressProps) {
  const intl = useIntl()
  const titleId = useId()
  const onCancelRef = useRef(onCancel)
  const [elapsed, setElapsed] = useState(0)
  const percent = total ? Math.min(100, Math.round((current / total) * 100)) : 0
  const finishing = current >= total
  const lastReviewed = liveMoves.length ? liveMoves[liveMoves.length - 1] : null
  const annotation =
    lastReviewed && lastReviewed.fenAfter === fen && MOVE_NOTATION[lastReviewed.classification]
      ? {
          square: lastReviewed.uci.slice(2, 4),
          glyph: MOVE_NOTATION[lastReviewed.classification],
          tone: lastReviewed.classification
        }
      : null

  useEffect(() => {
    onCancelRef.current = onCancel
  }, [onCancel])

  useEffect(() => {
    if (!open) return
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    update()
    const timer = window.setInterval(update, 1000)
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onCancelRef.current()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKey)
    return () => {
      window.clearInterval(timer)
      document.body.style.overflow = overflow
      document.removeEventListener('keydown', onKey)
    }
  }, [open, startedAt])

  if (!open) return null

  return createPortal(
    <div className="analysis-progress" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="analysis-progress__halo" aria-hidden="true" />
      <div className="analysis-progress__card">
        <header className="analysis-progress__head">
          <img src={asset('icons/rookmark-mark.png')} alt="" />
          <span>
            <span className="kicker">
              <Cpu size={13} /> Stockfish WASM
            </span>
            <h2 id={titleId}>{intl.formatMessage({ id: 'analysis.progressTitle' })}</h2>
            <p>{intl.formatMessage({ id: 'analysis.progressSubtitle' })}</p>
          </span>
        </header>

        <div className="analysis-progress__body">
          <div className="analysis-progress__board">
            <Chessboard
              fen={fen}
              lastMove={move ? { from: move.from, to: move.to } : null}
              annotation={annotation}
            />
            <span className="analysis-progress__scan" aria-hidden="true" />
          </div>

          <div className="analysis-progress__metrics">
            <div
              className="progress-ring"
              style={{ '--progress': `${Math.max(2, percent) * 3.6}deg` } as CSSProperties}
              aria-hidden="true"
            >
              <div>
                <strong>{percent}%</strong>
                <span>
                  {current}/{total}
                </span>
              </div>
            </div>

            <div className="analysis-progress__copy" aria-live="polite">
              <strong>
                {finishing
                  ? intl.formatMessage({ id: 'analysis.progressFinishing' })
                  : intl.formatMessage({ id: 'analysis.analyzing' }, { current: Math.max(1, current), total })}
              </strong>
              <div className="progress-track">
                <span style={{ width: `${Math.max(2, percent)}%` }} />
              </div>
              <div className="progress-chips">
                <span>
                  {intl.formatMessage({ id: 'analysis.depth' })} <b>{depth}</b>
                </span>
                <span>{elapsed}s</span>
              </div>
            </div>

            <button className="button button--outline analysis-progress__cancel" onClick={onCancel}>
              <Square size={14} />
              {intl.formatMessage({ id: 'analysis.stop' })}
            </button>
          </div>

          <div className="analysis-progress__live">
            <div className="live-review__head">
              <span className="kicker">{intl.formatMessage({ id: 'analysis.liveReview' })}</span>
              <div className="live-review__counts">
                {NOTATION_ORDER.map((classification) => {
                  const count = liveMoves.filter((reviewed) => reviewed.classification === classification).length
                  return (
                    <span
                      className={`live-review__count live-review__count--${classification}`}
                      key={classification}
                    >
                      <b>{MOVE_NOTATION[classification]}</b> {count}
                    </span>
                  )
                })}
              </div>
            </div>
            {lastReviewed ? (
              <div className="live-review__body">
                <div
                  className={`live-review__latest live-review__latest--${lastReviewed.classification}`}
                  aria-live="polite"
                >
                  <span className="live-review__move">
                    {lastReviewed.moveNumber}
                    {lastReviewed.color === 'w' ? '.' : '…'} {lastReviewed.san}
                  </span>
                  <span className="live-review__mark">{MOVE_NOTATION[lastReviewed.classification]}</span>
                  <span className="live-review__label">
                    {intl.formatMessage({ id: `analysis.class.${lastReviewed.classification}` })}
                  </span>
                  {lastReviewed.centipawnLoss &&
                  lastReviewed.classification !== 'best' &&
                  lastReviewed.classification !== 'good' ? (
                    <span
                      className="live-review__loss"
                      title={intl.formatMessage({ id: 'analysis.liveLoss' })}
                    >
                      −{(lastReviewed.centipawnLoss / 100).toFixed(2)}
                    </span>
                  ) : null}
                </div>
                <div className="live-review__ticker">
                  {liveMoves.slice(-9).map((reviewed) => (
                    <span
                      className={`live-review__chip live-review__chip--${reviewed.classification}`}
                      key={reviewed.ply}
                    >
                      <small>
                        {reviewed.moveNumber}
                        {reviewed.color === 'w' ? '.' : '…'}
                      </small>
                      {reviewed.san}
                      <b>{MOVE_NOTATION[reviewed.classification]}</b>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <p className="live-review__waiting">
                {intl.formatMessage({ id: 'analysis.liveReviewEmpty' })}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
