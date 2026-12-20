import { describe, expect, it } from 'vitest'
import { calculateTournamentStats } from './tournamentStats'

describe('calculateTournamentStats', () => {
  it('computes averages, median, Elo bands, federations and unrated players', () => {
    const stats = calculateTournamentStats([
      { ratingUsed: 1797, fideRating: 1810, age: 35, title: null, federation: 'CHI' },
      { ratingUsed: 1500, fideRating: null, age: 15, title: 'CM', federation: 'ARG' },
      { ratingUsed: 2200, fideRating: 2250, age: null, title: 'GM', federation: 'CHI' },
      { ratingUsed: 0, fideRating: null, age: 20, title: null, federation: null }
    ])

    expect(stats.players).toBe(4)
    expect(stats.ratedPlayers).toBe(3)
    expect(stats.unratedPlayers).toBe(1)
    expect(stats.averageRating).toBe(1832.3)
    expect(stats.averageFideRating).toBe(2030)
    expect(stats.averageAge).toBe(23.3)
    expect(stats.medianRating).toBe(1797)
    expect(stats.minRating).toBe(1500)
    expect(stats.maxRating).toBe(2200)
    expect(stats.titledPlayers).toBe(2)
    expect(stats.federations).toEqual([
      { code: 'CHI', count: 2 },
      { code: 'ARG', count: 1 }
    ])
    expect(stats.bands.find((band) => band.id === '1400-1599')?.count).toBe(1)
    expect(stats.bands.find((band) => band.id === '1600-1799')?.count).toBe(1)
    expect(stats.bands.find((band) => band.id === '2200-plus')?.count).toBe(1)
    expect(stats.bands.find((band) => band.id === 'unrated')?.count).toBe(1)
  })

  it('returns empty stats safely', () => {
    const stats = calculateTournamentStats([])
    expect(stats.averageRating).toBeNull()
    expect(stats.averageAge).toBeNull()
    expect(stats.bands.every((band) => band.percent === 0)).toBe(true)
  })
})
