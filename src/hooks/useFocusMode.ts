import { useCallback, useEffect, useState } from 'react'

/**
 * In-app focus mode for board-centric screens. It hides the app chrome and
 * lets the current board view fill 100dvh without page scrolling. Escape
 * exits, and the flag is removed when the view unmounts.
 */
export function useFocusMode() {
  const [focusMode, setFocusMode] = useState(false)

  useEffect(() => {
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
