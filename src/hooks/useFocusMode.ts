import { useCallback, useEffect, useLayoutEffect, useState } from 'react'

/**
 * In-app focus mode for board-centric screens. It hides the app chrome and
 * lets the current board view fill 100dvh without page scrolling. Escape
 * exits, and the flag is removed when the view unmounts.
 */
export function useFocusMode(initialFocusMode = false) {
  const [focusMode, setFocusMode] = useState(initialFocusMode)

  useLayoutEffect(() => {
    if (focusMode) document.documentElement.dataset.focusMode = 'true'
    else delete document.documentElement.dataset.focusMode
    return () => {
      delete document.documentElement.dataset.focusMode
    }
  }, [focusMode])

  useEffect(() => {
    if (!focusMode) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFocusMode(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusMode])

  const toggleFocusMode = useCallback(() => setFocusMode((value) => !value), [])

  return { focusMode, toggleFocusMode }
}

/**
 * Board views clip on short laptop screens and behind the tablet bottom bar.
 * Open them focused by default on those viewports; the Salir button (or Esc)
 * returns to the normal chrome.
 */
export function shouldAutoFocusBoard(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(max-width: 1400px), (max-height: 1000px)').matches
}
