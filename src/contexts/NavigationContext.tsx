import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { updateHistoryStack, type HistoryEntry } from '../lib/navigationHistory'

interface NavigationHistoryValue {
  previousEntry: HistoryEntry | null
  canGoBack: boolean
}

const NavigationContext = createContext<NavigationHistoryValue>({
  previousEntry: null,
  canGoBack: false
})

export function NavigationProvider({ children }: { children: ReactNode }) {
  const location = useLocation()
  const navType = useNavigationType()

  const [stack, setStack] = useState<HistoryEntry[]>(() => [
    { key: location.key, pathname: location.pathname, search: location.search }
  ])

  useEffect(() => {
    const entry: HistoryEntry = {
      key: location.key,
      pathname: location.pathname,
      search: location.search
    }
    setStack((prev) => updateHistoryStack(prev, entry, navType))
  }, [location.key, location.pathname, location.search, navType])

  const value = useMemo<NavigationHistoryValue>(() => {
    const previousEntry = stack.length >= 2 ? stack[stack.length - 2] : null
    return {
      previousEntry,
      canGoBack: Boolean(previousEntry)
    }
  }, [stack])

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>
}

export function useNavigationHistory(): NavigationHistoryValue {
  return useContext(NavigationContext)
}
