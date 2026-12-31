import { useCallback, useEffect, useLayoutEffect, useState } from 'react'

/**
 * In-app focus mode for board-centric screens. It hides the app chrome and
 * lets the current board view fill 100dvh without page scrolling. Escape (or
 * the Z shortcut) exits, and the flag is removed when the view unmounts.
 *
 * Focus mode never starts automatically: a fullscreen-like layout is an
 * explicit choice, so the board views open with the normal chrome and offer
 * the "Pantalla completa" button instead.
 */
export function useFocusMode() {
  const [focusMode, setFocusMode] = useState(false)

  useLayoutEffect(() => {
    if (focusMode) {
      document.documentElement.dataset.focusMode = 'true'
      window.scrollTo({ top: 0, behavior: 'instant' })
    } else {
      delete document.documentElement.dataset.focusMode
    }
    return () => {
      delete document.documentElement.dataset.focusMode
    }
  }, [focusMode])

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      const element = target as HTMLElement | null
      if (!element) return false
      if (element.isContentEditable) return true
      return ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && focusMode) {
        setFocusMode(false)
        return
      }
      if (
        event.key.toLowerCase() === 'z' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isTypingTarget(event.target)
      ) {
        event.preventDefault()
        setFocusMode((value) => !value)
      }
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusMode])

  const toggleFocusMode = useCallback(() => setFocusMode((value) => !value), [])

  return { focusMode, toggleFocusMode }
}

/**
 * Focus mode is most useful when the board would otherwise be clipped on
 * short laptop screens or small tablets. There we surface a one-time,
 * dismissible hint next to the button instead of forcing the layout.
 */
export function shouldSuggestFocusMode(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(max-width: 1400px), (max-height: 1000px)').matches
}
