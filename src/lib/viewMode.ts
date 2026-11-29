export const FORCE_TABLET_KEY = 'rookmark.forceTablet'

export function readForceTablet(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(FORCE_TABLET_KEY) === 'true'
  } catch {
    return false
  }
}

export function applyForceTablet(value: boolean): void {
  if (typeof document === 'undefined') return
  if (value) document.documentElement.dataset.forceTablet = 'true'
  else delete document.documentElement.dataset.forceTablet
}

export function saveForceTablet(value: boolean): void {
  try {
    window.localStorage.setItem(FORCE_TABLET_KEY, value ? 'true' : 'false')
  } catch {
    // Storage can be unavailable in private or restricted contexts.
  }
  applyForceTablet(value)
}
