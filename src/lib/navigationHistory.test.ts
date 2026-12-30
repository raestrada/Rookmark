import { describe, expect, it } from 'vitest'
import { getNavSection, getRouteBackLabel, updateHistoryStack, type HistoryEntry } from './navigationHistory'

describe('navigationHistory', () => {
  it('maps every route path to one of the unified navigation sections', () => {
    expect(getNavSection('/')).toBe('home')
    expect(getNavSection('/tournaments')).toBe('tournaments')
    expect(getNavSection('/tournament/abc')).toBe('tournaments')
    expect(getNavSection('/following')).toBe('players')
    expect(getNavSection('/following/p1')).toBe('players')
    expect(getNavSection('/following/compare')).toBe('players')
    expect(getNavSection('/clubs')).toBe('players')
    expect(getNavSection('/training')).toBe('training')
    expect(getNavSection('/exercises')).toBe('training')
    expect(getNavSection('/analysis')).toBe('analysis')
    expect(getNavSection('/assistant')).toBe('assistant')
    expect(getNavSection('/settings')).toBe('settings')
    expect(getNavSection('/unknown')).toBe('home')
  })

  it('tracks history stack across PUSH, REPLACE, POP, dedupes consecutive matches, and caps length', () => {
    const e1: HistoryEntry = { key: 'k1', pathname: '/training', search: '' }
    const e2: HistoryEntry = { key: 'k2', pathname: '/analysis', search: '?game=g1' }
    const e2Dup: HistoryEntry = { key: 'k2b', pathname: '/analysis', search: '?game=g1' }
    const e3: HistoryEntry = { key: 'k3', pathname: '/analysis', search: '?game=g2' }

    let stack = updateHistoryStack([], e1, 'PUSH')
    expect(stack).toEqual([e1])

    stack = updateHistoryStack(stack, e2, 'PUSH')
    expect(stack).toEqual([e1, e2])

    // Dedupes identical consecutive pathname+search on PUSH
    expect(updateHistoryStack(stack, e2Dup, 'PUSH')).toEqual([e1, e2])

    // REPLACE swaps top entry
    stack = updateHistoryStack(stack, e3, 'REPLACE')
    expect(stack).toEqual([e1, e3])

    // POP rewinds to matching key
    stack = updateHistoryStack(stack, e1, 'POP')
    expect(stack).toEqual([e1])

    // POP on empty/unknown resets to [entry]
    expect(updateHistoryStack(stack, e3, 'POP')).toEqual([e3])

    // REPLACE on empty creates [entry]
    expect(updateHistoryStack([], e1, 'REPLACE')).toEqual([e1])

    // Cap at 40 entries
    let big: HistoryEntry[] = []
    for (let i = 0; i < 50; i += 1) {
      big = updateHistoryStack(big, { key: `k${i}`, pathname: `/following/p${i}`, search: '' }, 'PUSH')
    }
    expect(big.length).toBe(40)
    expect(big[0].key).toBe('k10')
    expect(big[39].key).toBe('k49')
  })

  it('produces concise ES and EN back labels for all routes', () => {
    expect(getRouteBackLabel('/', '', true)).toBe('Inicio')
    expect(getRouteBackLabel('/', '', false)).toBe('Home')
    expect(getRouteBackLabel('/training', '?player=p1', true)).toBe('Entrenar')
    expect(getRouteBackLabel('/training', '?player=p1', false)).toBe('Training')
    expect(getRouteBackLabel('/exercises', '', true)).toBe('Ejercicios')
    expect(getRouteBackLabel('/following/compare', '', true)).toBe('Comparar')
    expect(getRouteBackLabel('/following/p1', '', true)).toBe('Jugador')
    expect(getRouteBackLabel('/clubs', '', false)).toBe('Clubs')
    expect(getRouteBackLabel('/tournament/t1', '', true)).toBe('Torneo')
    expect(getRouteBackLabel('/analysis', '?game=g1', true)).toBe('Partida anterior')
    expect(getRouteBackLabel('/analysis', '?game=g1', false)).toBe('Previous game')
    expect(getRouteBackLabel('/analysis', '', true)).toBe('Biblioteca')
    expect(getRouteBackLabel('/analysis', '', false)).toBe('Library')
  })
})
