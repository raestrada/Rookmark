import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Download, RefreshCw, RotateCcw } from 'lucide-react'
import { RookmarkDatabase } from '../db/database'
import { useIntl } from 'react-intl'
import { useToast } from './ToastContext'
import { useConfirm } from './ConfirmContext'

interface DatabaseContextValue {
  db: RookmarkDatabase
  revision: number
  refresh: () => void
}

const DatabaseContext = createContext<DatabaseContextValue | null>(null)

export function DatabaseProvider({ children }: { children: ReactNode }) {
  const intl = useIntl()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const [db, setDb] = useState<RookmarkDatabase | null>(null)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState(false)
  const [recovering, setRecovering] = useState(false)
  const [loadProgress, setLoadProgress] = useState<{ percent: number; label: string }>({
    percent: 0,
    label: ''
  })

  const intlRef = useRef(intl)
  const showToastRef = useRef(showToast)
  intlRef.current = intl
  showToastRef.current = showToast

  useEffect(() => {
    let active = true
    RookmarkDatabase.open((progress) => {
      if (active) setLoadProgress(progress)
    })
      .then((instance) => {
        if (!active) return
        setDb(instance)
        if (instance.dedupeRemoved > 0) {
          showToastRef.current(
            intlRef.current.formatMessage({ id: 'analysis.duplicatesCleaned' }, { count: instance.dedupeRemoved }),
            'info'
          )
          instance.dedupeRemoved = 0
        }
        if (navigator.storage?.persist) {
          navigator.storage.persist().catch(() => undefined)
        }
      })
      .catch((reason) => {
        console.error(reason)
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [])

  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  const value = useMemo(() => (db ? { db, revision, refresh } : null), [db, revision, refresh])

  const downloadBackup = async () => {
    try {
      const bytes = await RookmarkDatabase.readRawBackup()
      if (!bytes?.length) throw new Error('empty-backup')
      const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.sqlite3' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `rookmark-recovery-${new Date().toISOString().slice(0, 10)}.sqlite`
      anchor.click()
      URL.revokeObjectURL(url)
      showToast(intl.formatMessage({ id: 'settings.export' }), 'success')
    } catch {
      showToast(intl.formatMessage({ id: 'errors.backupFailed' }), 'error')
    }
  }

  const resetDatabase = async () => {
    const ok = await confirm({
      title: intl.formatMessage({ id: 'settings.reset' }),
      message: intl.formatMessage({ id: 'settings.resetConfirmation' }),
      confirmLabel: intl.formatMessage({ id: 'common.delete' }),
      cancelLabel: intl.formatMessage({ id: 'common.cancel' }),
      destructive: true
    })
    if (!ok) return
    setRecovering(true)
    try {
      await RookmarkDatabase.resetLocalDatabase()
      window.location.reload()
    } catch {
      setRecovering(false)
      showToast(intl.formatMessage({ id: 'errors.dbResetFailed' }), 'error')
    }
  }

  if (error) {
    return (
      <div className="app-status app-status--error">
        <img src="./icons/rookmark-mark.png" alt="" />
        <h1>{intl.formatMessage({ id: 'errors.dbFailed' })}</h1>
        <p>{intl.formatMessage({ id: 'errors.dbRecovery' })}</p>
        <div className="app-status__actions">
          <button className="button button--primary" onClick={downloadBackup} disabled={recovering}>
            <Download size={17} />
            {intl.formatMessage({ id: 'settings.export' })}
          </button>
          <button className="button button--danger-ghost" onClick={resetDatabase} disabled={recovering}>
            <RotateCcw size={17} />
            {intl.formatMessage({ id: 'settings.reset' })}
          </button>
          <button className="button button--outline" onClick={() => window.location.reload()} disabled={recovering}>
            <RefreshCw size={17} />
            {intl.formatMessage({ id: 'common.retry' })}
          </button>
        </div>
      </div>
    )
  }

  if (!value) {
    const percent = Math.max(0, Math.min(100, loadProgress.percent))
    const label = loadProgress.label || intl.formatMessage({ id: 'common.loading' })
    return (
      <div className="app-status app-status--loading">
        <img src="./icons/rookmark-mark.png" alt="" />
        <div className="spinner" aria-label={label} />
        <p>{label}</p>
        <div
          className="app-load-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
        <small>
          {percent > 10 && percent < 95
            ? intl.locale.startsWith('es')
              ? 'La base es grande. La primera carga puede tardar; no cierres la pestaña.'
              : 'The database is large. The first load can take a while; do not close this tab.'
            : `${percent}%`}
        </small>
      </div>
    )
  }

  return <DatabaseContext.Provider value={value}>{children}</DatabaseContext.Provider>
}

export function useDatabase(): DatabaseContextValue {
  const context = useContext(DatabaseContext)
  if (!context) throw new Error('useDatabase must be used inside DatabaseProvider')
  return context
}
