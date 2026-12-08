/**
 * Yields to the browser so pending React renders and paint frames commit
 * before starting heavy CPU work. Falls back cleanly in Node/Vitest.
 */
export function paintFrame(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.setTimeout(resolve, 0)
    })
  })
}

export function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

export function createFrameBudget(budgetMs = 10) {
  let lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now()
  return {
    async maybeYield(signal?: AbortSignal): Promise<void> {
      signal?.throwIfAborted()
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      if (now - lastYield >= budgetMs) {
        await yieldToMain()
        signal?.throwIfAborted()
        lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now()
      }
    },
    reset(): void {
      lastYield = typeof performance !== 'undefined' ? performance.now() : Date.now()
    }
  }
}
