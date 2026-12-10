import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  estimateCombinedElo,
  fetchFideProfile,
  refreshPlayerFideProfile,
  syncPlayerFideProfileIfNeeded,
  ROOKMARK_PROXY_BASE,
  type PlayerFideProfile
} from './fide'

const originalFetch = globalThis.fetch

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('fetchFideProfile', () => {
  it('reads the official FIDE page through the worker first', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.startsWith(ROOKMARK_PROXY_BASE)) {
        return jsonResponse({
          fideId: '23930055',
          name: 'Dominguez Ortuno, Camila',
          federation: 'VE',
          federationName: 'Venezuela',
          title: null,
          birthYear: 2016,
          standard: null,
          rapid: 1528,
          blitz: 1459,
          source: 'fide'
        })
      }
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch

    const profile = await fetchFideProfile('23930055')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain(`${ROOKMARK_PROXY_BASE}/fide/player/23930055?t=`)
    expect(profile).toMatchObject({
      fideId: '23930055',
      name: 'Dominguez Ortuno, Camila',
      federation: 'VE',
      birthYear: 2016,
      standard: null,
      rapid: 1528,
      blitz: 1459
    })
  })

  it('treats an official 404 as a missing player without trying the mirror', async () => {
    const urls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return jsonResponse({ error: 'not-found' }, 404)
    }) as typeof fetch

    await expect(fetchFideProfile('99999999')).rejects.toThrow('El ID FIDE 99999999 no aparece en el ranking')
    expect(urls).toHaveLength(1)
  })

  it('falls back to the Lichess mirror when the official page is unreachable', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(ROOKMARK_PROXY_BASE)) throw new Error('network down')
      return jsonResponse({
        id: 3488837,
        name: 'Lillo Aravena, Electra',
        federation: 'CL',
        title: 'WFM',
        year: 2016,
        standard: 1600,
        blitz: 1447
      })
    }) as typeof fetch

    const profile = await fetchFideProfile('3488837')
    expect(profile).toMatchObject({
      fideId: '3488837',
      name: 'Lillo Aravena, Electra',
      federation: 'CL',
      title: 'WFM',
      birthYear: 2016,
      standard: 1600,
      rapid: null,
      blitz: 1447
    })
  })

  it('does not erase a saved rating when a refresh returns empty ratings', async () => {
    const existing: PlayerFideProfile = {
      fideId: '3490440',
      name: 'Estrada Cortes, Victoria Sofia',
      federation: 'CHI',
      title: null,
      birthYear: 2017,
      standard: null,
      rapid: null,
      blitz: 1428,
      updatedAt: '2026-12-01T00:00:00.000Z'
    }
    const saved: PlayerFideProfile[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(ROOKMARK_PROXY_BASE)) {
        return jsonResponse({
          fideId: '3490440',
          name: 'Estrada Cortes, Victoria Sofia',
          federation: 'CHI',
          title: null,
          birthYear: 2017,
          standard: null,
          rapid: null,
          blitz: null
        })
      }
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch

    const result = await syncPlayerFideProfileIfNeeded(
      {
        getPlayerFideProfile: () => existing,
        savePlayerFideProfile: async (_playerId, profile) => {
          saved.push(profile)
        }
      },
      'fide-3490440',
      '3490440',
      0
    )

    expect(result.profile?.blitz).toBe(1428)
    expect(saved[0].blitz).toBe(1428)
  })

  it('forces a refresh even when the cached profile is fresh', async () => {
    const existing: PlayerFideProfile = {
      fideId: '3490440',
      name: 'Estrada Cortes, Victoria Sofia',
      federation: 'CHI',
      title: null,
      birthYear: 2017,
      standard: 2000,
      rapid: 1900,
      blitz: 1800,
      updatedAt: new Date().toISOString()
    }
    const saved: PlayerFideProfile[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(ROOKMARK_PROXY_BASE)) {
        return jsonResponse({
          fideId: '3490440',
          name: 'Estrada Cortes, Victoria Sofia',
          federation: 'CHI',
          title: 'WFM',
          birthYear: 2017,
          standard: 2100,
          rapid: 2000,
          blitz: 1900
        })
      }
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch

    const result = await refreshPlayerFideProfile(
      {
        getPlayerFideProfile: () => existing,
        savePlayerFideProfile: async (_playerId, profile) => {
          saved.push(profile)
        }
      },
      'fide-3490440',
      '3490440'
    )

    expect(result.updated).toBe(true)
    expect(saved[0].standard).toBe(2100)
    expect(saved[0].rapid).toBe(2000)
    expect(saved[0].blitz).toBe(1900)
    expect(saved[0].title).toBe('WFM')
  })

  it('clears a stale rating when official FIDE says the player is unrated', async () => {
    const existing: PlayerFideProfile = {
      fideId: '3490440',
      name: 'Estrada Cortes, Victoria Sofia',
      federation: 'CHI',
      title: null,
      birthYear: 2017,
      standard: null,
      rapid: null,
      blitz: 1428,
      updatedAt: '2026-12-01T00:00:00.000Z'
    }
    const saved: PlayerFideProfile[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(ROOKMARK_PROXY_BASE)) {
        return jsonResponse({
          fideId: '3490440',
          name: null,
          federation: null,
          title: null,
          birthYear: null,
          standard: null,
          rapid: null,
          blitz: null,
          standardLabel: 'Not rated',
          rapidLabel: 'Not rated',
          blitzLabel: 'Not rated'
        })
      }
      throw new Error(`unexpected fetch ${url}`)
    }) as typeof fetch

    const result = await refreshPlayerFideProfile(
      {
        getPlayerFideProfile: () => existing,
        savePlayerFideProfile: async (_playerId, profile) => {
          saved.push(profile)
        }
      },
      'fide-3490440',
      '3490440'
    )

    expect(result.updated).toBe(true)
    expect(result.profile?.unrated).toBe(true)
    expect(result.profile?.blitz).toBeNull()
    expect(saved[0].blitz).toBeNull()
    expect(saved[0].unrated).toBe(true)
  })

  it('reports a clear error when both sources fail', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(ROOKMARK_PROXY_BASE)) return jsonResponse({ error: 'upstream' }, 502)
      return jsonResponse({ error: 'upstream' }, 502)
    }) as typeof fetch

    await expect(fetchFideProfile('3488837')).rejects.toThrow('No se pudo consultar FIDE')
  })
})

describe('estimateCombinedElo', () => {
  it('preserves legacy scalar blend when temporal arrays are omitted', () => {
    const res = estimateCombinedElo({
      stockfishElo: 1800,
      fideProfile: {
        fideId: '1',
        birthYear: 2000,
        standard: 1700,
        rapid: null,
        blitz: null,
        updatedAt: '2026-06-01T00:00:00Z'
      },
      averagePerformance: 1750
    })
    expect(res.elo).toBe(1755)
    expect(res.source).toBe('blended')
    expect(res.sigma).toBeUndefined()
  })

  it('uses the temporal Kalman model with sigma, trend, and timeline when games/tournaments are passed', () => {
    const res = estimateCombinedElo({
      stockfishElo: 1650,
      fideProfile: {
        fideId: '2',
        birthYear: 2013,
        standard: 1720,
        rapid: null,
        blitz: null,
        updatedAt: '2026-06-20T00:00:00Z'
      },
      averagePerformance: 1600,
      birthYear: 2013,
      referenceDateMs: Date.UTC(2026, 6, 1),
      tournaments: [
        { dateText: '2024.08.01', performance: 1420, fideRating: 1400, totalRounds: 9, isFinal: true },
        { dateText: '2025.08.01', performance: 1580, fideRating: 1560, totalRounds: 9, isFinal: true },
        { dateText: '2026.06.01', performance: 1760, fideRating: 1720, totalRounds: 9, isFinal: true }
      ],
      games: [
        { date: '2024.08.02', acpl: 66, plies: 60, analyzed: true },
        { date: '2026.06.02', acpl: 35, plies: 66, analyzed: true }
      ]
    })

    expect(res.elo).not.toBeNull()
    expect(res.elo!).toBeGreaterThanOrEqual(1690)
    expect(res.sigma).not.toBeNull()
    expect(res.trendDirection).toBe('rising')
    expect(res.timeline?.length).toBeGreaterThanOrEqual(3)
    expect(res.source).toBe('blended')
  })
})
