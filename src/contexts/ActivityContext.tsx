import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

export interface ActivityEntry {
  id: string
  label: string
  detail?: string
  percent?: number | null
  onCancel?: () => void
}

interface ActivityContextValue {
  activities: ActivityEntry[]
  beginActivity: (id: string, data: Omit<ActivityEntry, 'id'>) => void
  updateActivity: (id: string, patch: Partial<Omit<ActivityEntry, 'id'>>) => void
  endActivity: (id: string) => void
}

const ActivityContext = createContext<ActivityContextValue | null>(null)

export function ActivityProvider({ children }: { children: ReactNode }) {
  const [activities, setActivities] = useState<ActivityEntry[]>([])

  const beginActivity = useCallback((id: string, data: Omit<ActivityEntry, 'id'>) => {
    setActivities((prev) => {
      const next = prev.filter((item) => item.id !== id)
      return [...next, { id, ...data }]
    })
  }, [])

  const updateActivity = useCallback((id: string, patch: Partial<Omit<ActivityEntry, 'id'>>) => {
    setActivities((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    )
  }, [])

  const endActivity = useCallback((id: string) => {
    setActivities((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const value = useMemo(
    () => ({ activities, beginActivity, updateActivity, endActivity }),
    [activities, beginActivity, updateActivity, endActivity]
  )

  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>
}

export function useActivity(): ActivityContextValue {
  const ctx = useContext(ActivityContext)
  if (!ctx) throw new Error('useActivity must be used inside ActivityProvider')
  return ctx
}
