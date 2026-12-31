export interface HistoryEntry {
  key: string
  pathname: string
  search: string
}

export type NavSection =
  'home' | 'tournaments' | 'players' | 'training' | 'analysis' | 'play' | 'assistant' | 'settings'

const MAX_HISTORY_ENTRIES = 40

export function getNavSection(pathname: string): NavSection {
  if (pathname === '/') return 'home'
  if (pathname === '/tournaments' || pathname.startsWith('/tournament/')) return 'tournaments'
  if (pathname === '/following' || pathname.startsWith('/following/') || pathname === '/clubs') return 'players'
  if (pathname === '/training' || pathname === '/exercises') return 'training'
  if (pathname === '/analysis') return 'analysis'
  if (pathname === '/play' || pathname.startsWith('/play/')) return 'play'
  if (pathname === '/assistant') return 'assistant'
  if (pathname === '/settings') return 'settings'
  return 'home'
}

export function updateHistoryStack(
  stack: HistoryEntry[],
  entry: HistoryEntry,
  navType: 'POP' | 'PUSH' | 'REPLACE'
): HistoryEntry[] {
  const currentId = `${entry.pathname}${entry.search}`
  if (navType === 'PUSH') {
    const top = stack[stack.length - 1]
    if (top && `${top.pathname}${top.search}` === currentId) {
      return stack
    }
    return [...stack, entry].slice(-MAX_HISTORY_ENTRIES)
  }

  if (navType === 'REPLACE') {
    if (stack.length === 0) return [entry]
    return [...stack.slice(0, -1), entry]
  }

  // POP (browser back/forward or navigate(-1))
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i].key === entry.key) {
      return stack.slice(0, i + 1)
    }
  }
  const top = stack[stack.length - 1]
  if (top && `${top.pathname}${top.search}` === currentId) {
    return stack
  }
  return [entry]
}

export function getRouteBackLabel(pathname: string, search: string, isEs: boolean): string {
  if (pathname === '/') return isEs ? 'Inicio' : 'Home'
  if (pathname === '/tournaments') return isEs ? 'Torneos' : 'Tournaments'
  if (pathname.startsWith('/tournament/')) return isEs ? 'Torneo' : 'Tournament'
  if (pathname === '/following') return isEs ? 'Jugadores' : 'Players'
  if (pathname === '/following/compare') return isEs ? 'Comparar' : 'Compare'
  if (pathname.startsWith('/following/')) return isEs ? 'Jugador' : 'Player'
  if (pathname === '/clubs') return isEs ? 'Clubes' : 'Clubs'
  if (pathname === '/training') return isEs ? 'Entrenar' : 'Training'
  if (pathname === '/exercises') return isEs ? 'Ejercicios' : 'Exercises'
  if (pathname === '/analysis') {
    const params = new URLSearchParams(search)
    if (params.has('game')) return isEs ? 'Partida anterior' : 'Previous game'
    return isEs ? 'Biblioteca' : 'Library'
  }
  if (pathname === '/play' || pathname.startsWith('/play/')) return isEs ? 'En línea' : 'Online'
  if (pathname === '/assistant') return isEs ? 'Asistente' : 'Assistant'
  if (pathname === '/settings') return isEs ? 'Ajustes' : 'Settings'
  return isEs ? 'Inicio' : 'Home'
}
