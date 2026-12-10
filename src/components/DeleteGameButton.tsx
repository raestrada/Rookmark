import { useState, type MouseEvent } from 'react'
import { Trash2 } from 'lucide-react'
import { useIntl } from 'react-intl'
import { useDatabase } from '../contexts/DatabaseContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { cx } from '../lib/utils'

interface DeleteGameButtonProps {
  gameId: string
  gameLabel?: string
  className?: string
  size?: number
  disabled?: boolean
  onDeleted?: () => void
}

/**
 * Deletes a game together with its Stockfish analysis and player links.
 * Used anywhere a game is listed so every entry point behaves the same way.
 */
export function DeleteGameButton({
  gameId,
  gameLabel,
  className,
  size = 15,
  disabled = false,
  onDeleted
}: DeleteGameButtonProps) {
  const intl = useIntl()
  const { db, refresh } = useDatabase()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)

  const handleDelete = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (busy || disabled) return
    const ok = await confirm({
      title: intl.formatMessage({ id: 'analysis.deleteGame' }),
      message: intl.formatMessage({ id: 'analysis.deleteGameConfirm' }),
      confirmLabel: intl.formatMessage({ id: 'common.delete' }),
      cancelLabel: intl.formatMessage({ id: 'common.cancel' }),
      destructive: true
    })
    if (!ok) return

    setBusy(true)
    try {
      await db.deleteGame(gameId)
      refresh()
      showToast(intl.formatMessage({ id: 'analysis.deleteGameDone' }), 'success')
      onDeleted?.()
    } catch (error) {
      console.error(error)
      showToast(intl.formatMessage({ id: 'errors.deleteFailed' }), 'error')
    } finally {
      setBusy(false)
    }
  }

  const label = gameLabel
    ? `${intl.formatMessage({ id: 'analysis.deleteGame' })}: ${gameLabel}`
    : intl.formatMessage({ id: 'analysis.deleteGame' })

  return (
    <button
      type="button"
      className={cx('icon-button', className)}
      onClick={handleDelete}
      disabled={disabled || busy}
      aria-label={label}
      title={label}
    >
      <Trash2 size={size} />
    </button>
  )
}
