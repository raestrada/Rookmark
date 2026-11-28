import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { RookmarkDatabase } from '../db/database'
import { useIntl } from 'react-intl'
import { useToast } from './ToastContext'

interface DatabaseContextValue {
  db: RookmarkDatabase
  revision: number
  refresh: () => void
}

const DatabaseContext = createContext<DatabaseContextValue | null>(null)

export function DatabaseProvider({ children }: { children: ReactNode }) {
  const intl = useIntl()
  const { showToast } = useToast()
  const [db, setDb] = useState<RookmarkDatabase | null>(null)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState(false)

  useEffect(() => {
    let active = true
    RookmarkDatabase.open()
      .then((instance) => {
        if (!active) return
        setDb(instance)
        if (instance.dedupeRemoved > 0) {
          showToast(
            intl.formatMessage({ id: 'analysis.duplicatesCleaned' }, { count: instance.dedupeRemoved }),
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
  }, [intl, showToast])

  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  const value = useMemo(() => (db ? { db, revision, refresh } : null), [db, revision, refresh])

  if (error) {
    return (
      <div className="app-status app-status--error">
        <img src="./icons/rookmark-mark.png" alt="" />
        <h1>{intl.formatMessage({ id: 'common.error' })}</h1>
        <p>{intl.formatMessage({ id: 'errors.dbFailed' })}</p>
      </div>
    )
  }

  if (!value) {
    return (
      <div className="app-status">
        <img src="./icons/rookmark-mark.png" alt="" />
        <div className="spinner" aria-label={intl.formatMessage({ id: 'common.loading' })} />
        <p>{intl.formatMessage({ id: 'common.loading' })}</p>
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
