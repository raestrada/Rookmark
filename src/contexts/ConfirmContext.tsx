import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode
} from 'react'
import { Modal } from '../components/Modal'

export interface ConfirmOptions {
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<ConfirmFn | null>(null)

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{
    options: ConfirmOptions
    resolve: (value: boolean) => void
  } | null>(null)

  const confirm = useCallback<ConfirmFn>(
    (options) =>
      new Promise<boolean>((resolve) => {
        setState({ options, resolve })
      }),
    []
  )

  const close = (value: boolean) => {
    state?.resolve(value)
    setState(null)
  }

  const options = state?.options

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={Boolean(state)}
        title={options?.title ?? ''}
        onClose={() => close(false)}
        closeLabel={options?.cancelLabel ?? 'Close'}
        footer={
          <>
            <button type="button" className="button button--ghost" onClick={() => close(false)}>
              {options?.cancelLabel ?? 'Cancel'}
            </button>
            <button
              type="button"
              className={`button ${options?.destructive ? 'button--danger' : 'button--primary'}`}
              onClick={() => close(true)}
            >
              {options?.confirmLabel ?? 'Confirm'}
            </button>
          </>
        }
      >
        <div className="confirm-dialog__message">{options?.message}</div>
      </Modal>
    </ConfirmContext.Provider>
  )
}

export function useConfirm(): ConfirmFn {
  const context = useContext(ConfirmContext)
  if (!context) throw new Error('useConfirm must be used inside ConfirmProvider')
  return context
}
