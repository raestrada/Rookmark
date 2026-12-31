import { useEffect, useRef, useState } from 'react'
import { MessageSquareText, Send } from 'lucide-react'
import type { LiveChatMessage, LiveSeatRole } from '../../lib/liveProtocol'
import { cx } from '../../lib/utils'

interface LiveChatPanelProps {
  messages: LiveChatMessage[]
  myRole: LiveSeatRole | null
  typingName: string | null
  onSend: (text: string, ref?: { movePly?: number; moveSan?: string }) => void
  onTyping?: (isTyping: boolean) => void
  onJumpToPly?: (ply: number) => void
  draftRefMove?: { movePly: number; moveSan: string } | null
  onClearDraftRef?: () => void
  isEs: boolean
  disabled?: boolean
  compact?: boolean
}

const QUICK_CHIPS_ES = [
  '👋 ¡Buena suerte!',
  '👏 ¡Buena jugada!',
  '🤔 Interesante…',
  '🤝 Gracias por la partida',
  '🔄 ¿Revancha?'
]

const QUICK_CHIPS_EN = ['👋 Good luck!', '👏 Nice move!', '🤔 Interesting…', '🤝 Good game, thanks!', '🔄 Rematch?']

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function LiveChatPanel({
  messages,
  myRole,
  typingName,
  onSend,
  onTyping,
  onJumpToPly,
  draftRefMove,
  onClearDraftRef,
  isEs,
  disabled = false,
  compact = false
}: LiveChatPanelProps) {
  const [text, setText] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const typingTimerRef = useRef<number | null>(null)
  const chips = isEs ? QUICK_CHIPS_ES : QUICK_CHIPS_EN

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, typingName])

  useEffect(() => {
    return () => {
      if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current)
    }
  }, [])

  const submit = (raw?: string) => {
    const value = (raw ?? text).trim()
    if (!value || disabled) return
    onSend(value, raw === undefined && draftRefMove ? draftRefMove : undefined)
    if (raw === undefined) {
      setText('')
      onClearDraftRef?.()
      onTyping?.(false)
    }
  }

  const handleChange = (val: string) => {
    setText(val)
    if (!onTyping) return
    onTyping(val.trim().length > 0)
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current)
    typingTimerRef.current = window.setTimeout(() => onTyping(false), 1800)
  }

  return (
    <div className={cx('live-chat', compact && 'is-compact')}>
      <div className="live-chat__messages" ref={scrollRef} role="log" aria-live="polite">
        {messages.length === 0 ? (
          <div className="live-chat__empty">
            <MessageSquareText size={18} aria-hidden="true" />
            <span>
              {isEs ? 'Sin mensajes todavía. ¡Saluda a tu rival!' : 'No messages yet. Say hi to your opponent!'}
            </span>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.sender === 'system') {
              return (
                <div key={msg.id} className="live-chat__system">
                  <span>{msg.text}</span>
                </div>
              )
            }
            const isSelf = myRole !== null && msg.sender === myRole
            return (
              <div key={msg.id} className={cx('live-chat__bubble', isSelf ? 'is-self' : 'is-other')}>
                <div className="live-chat__meta">
                  <strong>{msg.name}</strong>
                  <span>{formatTime(msg.timestamp)}</span>
                </div>
                <p className="live-chat__text">
                  {msg.movePly !== undefined && msg.moveSan ? (
                    <button
                      type="button"
                      className="live-chat__move-chip"
                      onClick={() => onJumpToPly?.(msg.movePly!)}
                      title={isEs ? 'Saltar a esta jugada' : 'Jump to this move'}
                    >
                      {Math.floor((msg.movePly - 1) / 2) + 1}
                      {msg.movePly % 2 === 1 ? '.' : '...'} {msg.moveSan}
                    </button>
                  ) : null}
                  <span>{msg.text}</span>
                </p>
              </div>
            )
          })
        )}
        {typingName ? (
          <div className="live-chat__typing">
            <span>{isEs ? `${typingName} está escribiendo…` : `${typingName} is typing…`}</span>
          </div>
        ) : null}
      </div>

      {!disabled ? (
        <>
          <div className="live-chat__chips" aria-label={isEs ? 'Mensajes rápidos' : 'Quick messages'}>
            {chips.map((chip) => (
              <button key={chip} type="button" className="live-chat__chip" onClick={() => submit(chip)}>
                {chip}
              </button>
            ))}
          </div>
          {draftRefMove ? (
            <div className="live-chat__ref-bar">
              <span>
                {isEs ? 'Referenciando jugada:' : 'Referencing move:'}{' '}
                <strong>
                  {Math.floor((draftRefMove.movePly - 1) / 2) + 1}
                  {draftRefMove.movePly % 2 === 1 ? '.' : '...'} {draftRefMove.moveSan}
                </strong>
              </span>
              <button type="button" className="button button--ghost button--xs" onClick={onClearDraftRef}>
                ×
              </button>
            </div>
          ) : null}
          <form
            className="live-chat__form"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <input
              type="text"
              value={text}
              onChange={(e) => handleChange(e.target.value)}
              placeholder={isEs ? 'Escribe un mensaje…' : 'Write a message…'}
              maxLength={500}
              disabled={disabled}
            />
            <button
              type="submit"
              className="button button--primary button--sm"
              disabled={!text.trim()}
              aria-label={isEs ? 'Enviar' : 'Send'}
            >
              <Send size={15} />
            </button>
          </form>
        </>
      ) : null}
    </div>
  )
}
