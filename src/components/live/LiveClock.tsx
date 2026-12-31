import { useEffect, useRef, useState } from 'react'
import { Clock3, Infinity as InfinityIcon } from 'lucide-react'
import { formatClockMs } from '../../lib/liveProtocol'
import { playChessSound } from '../../lib/chessAudio'
import { cx } from '../../lib/utils'

interface LiveClockProps {
  baseMs: number
  active: boolean
  lastServerTickMs: number | null
  serverOffsetMs: number
  unlimited: boolean
  isLocal?: boolean
  onFlag?: () => void
  label?: string
}

export function LiveClock({
  baseMs,
  active,
  lastServerTickMs,
  serverOffsetMs,
  unlimited,
  isLocal = false,
  onFlag,
  label
}: LiveClockProps) {
  const [displayMs, setDisplayMs] = useState(baseMs)
  const flaggedRef = useRef(false)
  const lastWarnSecRef = useRef<number | null>(null)

  useEffect(() => {
    flaggedRef.current = false
    if (!active || unlimited || lastServerTickMs === null) {
      setDisplayMs(Math.max(0, baseMs))
      return
    }
    const tick = () => {
      const approxServerNow = Date.now() + serverOffsetMs
      const elapsed = Math.max(0, approxServerNow - lastServerTickMs)
      const rem = Math.max(0, baseMs - elapsed)
      setDisplayMs(rem)

      if (isLocal && rem > 0) {
        if (rem <= 20_000 && rem > 19_200 && lastWarnSecRef.current !== 20) {
          lastWarnSecRef.current = 20
          playChessSound('lowTime')
        } else if (rem <= 10_000) {
          const sec = Math.ceil(rem / 1000)
          if (lastWarnSecRef.current !== sec) {
            lastWarnSecRef.current = sec
            playChessSound('lowTime')
          }
        }
      }

      if (rem <= 0 && !flaggedRef.current) {
        flaggedRef.current = true
        onFlag?.()
      }
    }

    tick()
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [baseMs, active, lastServerTickMs, serverOffsetMs, unlimited, isLocal, onFlag])

  useEffect(() => {
    if (baseMs > 20_000) {
      lastWarnSecRef.current = null
    }
  }, [baseMs])

  if (unlimited) {
    return (
      <div className={cx('live-clock', 'is-unlimited', active && 'is-active')} aria-label={label}>
        <InfinityIcon size={16} aria-hidden="true" />
        <span>∞</span>
      </div>
    )
  }

  const isLow = active && displayMs > 0 && displayMs <= 30_000
  const isCritical = active && displayMs > 0 && displayMs <= 10_000
  const isFlagged = displayMs <= 0

  return (
    <div
      className={cx(
        'live-clock',
        active && 'is-active',
        isLow && 'is-low',
        isCritical && 'is-critical',
        isFlagged && 'is-flagged'
      )}
      aria-label={label}
      role="timer"
    >
      <Clock3 size={14} className="live-clock__icon" aria-hidden="true" />
      <span className="live-clock__digits">{formatClockMs(displayMs)}</span>
    </div>
  )
}
