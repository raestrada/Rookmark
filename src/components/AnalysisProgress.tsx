import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Cpu, Square } from 'lucide-react'
import { useIntl } from 'react-intl'
import type { ReplayMove } from '../lib/pgn'
import { asset } from '../lib/assets'
import { Chessboard } from './Chessboard'

interface AnalysisProgressProps {
  open: boolean
  fen: string
  move: ReplayMove | null
  current: number
  total: number
  depth: number
  startedAt: number
  onCancel: () => void
}

export function AnalysisProgress({
  open,
  fen,
  move,
  current,
  total,
  depth,
  startedAt,
  onCancel
}: AnalysisProgressProps) {
  const intl = useIntl()
  const titleId = useId()
  const onCancelRef = useRef(onCancel)
  const [elapsed, setElapsed] = useState(0)
  const percent = total ? Math.min(100, Math.round((current / total) * 100)) : 0
  const finishing = current >= total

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
            <Chessboard fen={fen} lastMove={move ? { from: move.from, to: move.to } : null} />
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
                {move ? (
                  <span>
                    {move.color === 'w' ? `${Math.ceil(current / 2)}.` : '…'} <b>{move.san}</b>
                  </span>
                ) : null}
              </div>
            </div>

            <button className="button button--outline analysis-progress__cancel" onClick={onCancel}>
              <Square size={14} />
              {intl.formatMessage({ id: 'analysis.stop' })}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
