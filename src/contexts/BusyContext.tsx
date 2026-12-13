import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle } from 'lucide-react'
import { useLocale } from './LocaleContext'

export interface BusyTask {
  id: string
  label: string
  detail?: string
  percent?: number | null
}

interface BusyContextValue {
  tasks: BusyTask[]
  beginBusy: (id: string, task: Omit<BusyTask, 'id'>) => void
  updateBusy: (id: string, patch: Partial<Omit<BusyTask, 'id'>>) => void
  endBusy: (id: string) => void
}

const BusyContext = createContext<BusyContextValue | null>(null)

function BusyOverlay({ tasks }: { tasks: BusyTask[] }) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  if (!tasks.length) return null
  const task = tasks[tasks.length - 1]
  const percent =
    typeof task.percent === 'number' && Number.isFinite(task.percent)
      ? Math.min(100, Math.max(0, task.percent))
      : null
  return createPortal(
    <div className="busy-overlay" role="status" aria-live="polite" aria-busy="true">
      <div className="busy-overlay__card">
        <LoaderCircle size={32} className="spin busy-overlay__spinner" />
        <strong>{task.label}</strong>
        {task.detail ? <span>{task.detail}</span> : null}
        <div className="busy-overlay__bar" aria-hidden="true">
          <span
            className={percent === null ? 'is-indeterminate' : undefined}
            style={percent !== null ? { width: `${percent}%` } : undefined}
          />
        </div>
        <small>
          {percent !== null
            ? `${Math.round(percent)}%`
            : isEs
              ? 'Esto puede tardar unos segundos.'
              : 'This may take a few seconds.'}
        </small>
      </div>
    </div>,
    document.body
  )
}

export function BusyProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<BusyTask[]>([])

  const beginBusy = useCallback((id: string, task: Omit<BusyTask, 'id'>) => {
    setTasks((current) => [...current.filter((item) => item.id !== id), { id, ...task }])
  }, [])

  const updateBusy = useCallback((id: string, patch: Partial<Omit<BusyTask, 'id'>>) => {
    setTasks((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }, [])

  const endBusy = useCallback((id: string) => {
    setTasks((current) => current.filter((item) => item.id !== id))
  }, [])

  const value = useMemo(
    () => ({ tasks, beginBusy, updateBusy, endBusy }),
    [tasks, beginBusy, updateBusy, endBusy]
  )

  return (
    <BusyContext.Provider value={value}>
      {children}
      <BusyOverlay tasks={tasks} />
    </BusyContext.Provider>
  )
}

export function useBusy(): BusyContextValue {
  const context = useContext(BusyContext)
  if (!context) throw new Error('useBusy must be used inside BusyProvider')
  return context
}

/**
 * Shows a blocking progress mask when a page-level operation stays busy for
 * more than `delayMs`. Short operations finish before the mask appears.
 */
export function useBusyTask(
  active: boolean,
  label: string,
  detail?: string,
  delayMs = 140
) {
  const { beginBusy, endBusy } = useBusy()
  const id = useId()
  useEffect(() => {
    if (!active) return
    let started = false
    const timer = window.setTimeout(() => {
      started = true
      beginBusy(id, { label, detail })
    }, delayMs)
    return () => {
      window.clearTimeout(timer)
      if (started) endBusy(id)
    }
  }, [active, label, detail, delayMs, beginBusy, endBusy, id])
}

/**
 * Immediate feedback for internal link clicks. The destination page can keep
 * its own busy task alive while it loads data.
 */
export function BusyNavigationGuard() {
  const { beginBusy, endBusy } = useBusy()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      const target = event.target as HTMLElement | null
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor) return
      if (anchor.target && anchor.target !== '_self') return
      if (anchor.hasAttribute('download')) return
      const href = anchor.getAttribute('href') || ''
      const isInternal =
        href.startsWith('#') ||
        href.startsWith('/') ||
        href.startsWith(window.location.origin)
      if (!isInternal) return

      beginBusy('navigation', {
        label: isEs ? 'Cargando…' : 'Loading…',
        detail: isEs ? 'Preparando la siguiente vista.' : 'Preparing the next view.'
      })
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        endBusy('navigation')
        timerRef.current = null
      }, 650)
    }

    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      endBusy('navigation')
    }
  }, [beginBusy, endBusy, isEs])

  return null
}
