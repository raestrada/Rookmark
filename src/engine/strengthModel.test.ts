import { describe, expect, it } from 'vitest'
import {
  computeRecencyWeightedStockfishElo,
  estimateEloFromAcpl,
  estimateTemporalStrength,
  formatStrengthTrend,
  parseStrengthDateMs
} from './strengthModel'

describe('parseStrengthDateMs', () => {
  it('parses PGN, partial, ISO, and DD/MM/YYYY dates while rejecting placeholders', () => {
    expect(parseStrengthDateMs('2025.08.14')).toBe(Date.UTC(2025, 7, 14))
    expect(parseStrengthDateMs('2025.08.??')).toBe(Date.UTC(2025, 7, 15))
    expect(parseStrengthDateMs('2025.??.??')).toBe(Date.UTC(2025, 6, 1))
    expect(parseStrengthDateMs('2026-03-09T12:00:00Z')).toBe(Date.UTC(2026, 2, 9))
    expect(parseStrengthDateMs('14/08/2025')).toBe(Date.UTC(2025, 7, 14))
    expect(parseStrengthDateMs('2024')).toBe(Date.UTC(2024, 6, 1))
    expect(parseStrengthDateMs('????.??.??')).toBeNull()
    expect(parseStrengthDateMs('')).toBeNull()
    expect(parseStrengthDateMs(null)).toBeNull()
  })
})

describe('computeRecencyWeightedStockfishElo', () => {
  it('matches estimateEloFromAcpl identically for a single game', () => {
    const res = computeRecencyWeightedStockfishElo([
      { acpl: 42, plies: 70, source: 'pgn', dateMs: Date.UTC(2025, 0, 1) }
    ])
    expect(res.elo).toBe(estimateEloFromAcpl(42))
    expect(res.effectiveGames).toBe(1)
  })

  it('weights recent OTB games more heavily than old games and online blitz', () => {
    const refMs = Date.UTC(2026, 6, 1)
    const res = computeRecencyWeightedStockfishElo(
      [
        { acpl: 70, plies: 60, source: 'pgn', dateMs: Date.UTC(2024, 0, 10) },
        { acpl: 70, plies: 60, source: 'pgn', dateMs: Date.UTC(2024, 2, 10) },
        { acpl: 33, plies: 70, source: 'pgn', dateMs: Date.UTC(2026, 5, 10) },
        { acpl: 33, plies: 70, source: 'pgn', dateMs: Date.UTC(2026, 5, 20) }
      ],
      { referenceDateMs: refMs, birthYear: 2012 }
    )
    expect(res.elo).not.toBeNull()
    expect(res.elo!).toBeGreaterThan(1720)
  })
})

describe('estimateTemporalStrength', () => {
  it('tracks a rising youth player from 1400 to 1800 near current level with rising trend', () => {
    const refMs = Date.UTC(2026, 6, 1)
    const estimate = estimateTemporalStrength({
      birthYear: 2012,
      referenceDateMs: refMs,
      tournaments: [
        { dateText: '2024.07.10', performance: 1400, fideRating: 1380, totalRounds: 9, isFinal: true },
        { dateText: '2025.01.15', performance: 1540, fideRating: 1460, totalRounds: 9, isFinal: true },
        { dateText: '2025.07.15', performance: 1680, fideRating: 1580, totalRounds: 9, isFinal: true },
        { dateText: '2026.01.20', performance: 1770, fideRating: 1690, totalRounds: 9, isFinal: true },
        { dateText: '2026.06.10', performance: 1820, fideRating: 1750, totalRounds: 9, isFinal: true }
      ],
      games: [
        { date: '2024.07.12', acpl: 68, plies: 60, analyzed: true },
        { date: '2025.01.18', acpl: 52, plies: 64, analyzed: true },
        { date: '2025.07.18', acpl: 41, plies: 68, analyzed: true },
        { date: '2026.06.12', acpl: 33, plies: 72, analyzed: true },
        { date: '2026.06.14', acpl: 32, plies: 70, analyzed: true }
      ],
      fideProfile: {
        standard: 1750,
        rapid: null,
        blitz: null,
        birthYear: 2012,
        updatedAt: '2026-06-25T00:00:00Z'
      }
    })

    expect(estimate.elo).not.toBeNull()
    expect(estimate.elo!).toBeGreaterThanOrEqual(1740)
    expect(estimate.elo!).toBeLessThanOrEqual(1850)
    expect(estimate.trendDirection).toBe('rising')
    expect(estimate.trendEloPerYear).not.toBeNull()
    expect(estimate.trendEloPerYear!).toBeGreaterThan(80)
    expect(estimate.source).toBe('blended')
    expect(estimate.timeline.length).toBeGreaterThanOrEqual(5)
  })

  it('tracks a declining veteran player from 2100 down toward 1850 with falling trend', () => {
    const refMs = Date.UTC(2026, 6, 1)
    const estimate = estimateTemporalStrength({
      birthYear: 1965,
      referenceDateMs: refMs,
      tournaments: [
        { dateText: '2024.07.10', performance: 2110, fideRating: 2100, totalRounds: 9, isFinal: true },
        { dateText: '2025.01.15', performance: 2010, fideRating: 2050, totalRounds: 9, isFinal: true },
        { dateText: '2025.07.15', performance: 1940, fideRating: 1980, totalRounds: 9, isFinal: true },
        { dateText: '2026.01.20', performance: 1870, fideRating: 1910, totalRounds: 9, isFinal: true },
        { dateText: '2026.06.10', performance: 1840, fideRating: 1860, totalRounds: 9, isFinal: true }
      ],
      games: [
        { date: '2024.07.12', acpl: 20, plies: 76, analyzed: true },
        { date: '2025.07.18', acpl: 26, plies: 68, analyzed: true },
        { date: '2026.06.12', acpl: 31, plies: 66, analyzed: true },
        { date: '2026.06.14', acpl: 30, plies: 70, analyzed: true }
      ],
      fideProfile: {
        standard: 1860,
        rapid: null,
        blitz: null,
        birthYear: 1965,
        updatedAt: '2026-06-25T00:00:00Z'
      }
    })

    expect(estimate.elo).not.toBeNull()
    expect(estimate.elo!).toBeGreaterThanOrEqual(1820)
    expect(estimate.elo!).toBeLessThanOrEqual(1910)
    expect(estimate.trendDirection).toBe('falling')
    expect(estimate.trendEloPerYear).not.toBeNull()
    expect(estimate.trendEloPerYear!).toBeLessThan(-50)
  })

  it('applies Bayesian shrinkage so 2 lucky low-ACPL games cannot inflate an established FIDE rating', () => {
    const refMs = Date.UTC(2026, 6, 1)
    const estimate = estimateTemporalStrength({
      birthYear: 1995,
      referenceDateMs: refMs,
      fideProfile: {
        standard: 1550,
        rapid: null,
        blitz: null,
        birthYear: 1995,
        updatedAt: '2026-06-20T00:00:00Z'
      },
      games: [
        { date: '2026-06-15', acpl: 19, plies: 50, analyzed: true }, // ~2115 Elo raw
        { date: '2026-06-16', acpl: 20, plies: 48, analyzed: true }  // ~2090 Elo raw
      ]
    })

    expect(estimate.elo).not.toBeNull()
    expect(estimate.elo!).toBeGreaterThanOrEqual(1545)
    expect(estimate.elo!).toBeLessThanOrEqual(1640)
  })

  it('increases uncertainty sigma after prolonged inactivity without drifting the mean', () => {
    const games = [
      { date: '2024.06.01', acpl: 40, plies: 60, analyzed: true },
      { date: '2024.06.05', acpl: 42, plies: 60, analyzed: true }
    ]
    const fideProfile = {
      standard: 1700,
      rapid: null,
      blitz: null,
      birthYear: 1998,
      updatedAt: '2024-06-10T00:00:00Z'
    }

    const active = estimateTemporalStrength({
      games,
      fideProfile,
      referenceDateMs: Date.UTC(2024, 5, 11)
    })
    const inactive = estimateTemporalStrength({
      games,
      fideProfile,
      referenceDateMs: Date.UTC(2026, 5, 11)
    })

    expect(active.elo).toBe(inactive.elo)
    expect(inactive.sigma!).toBeGreaterThan(active.sigma!)
  })

  it('degrades gracefully when games have no dates', () => {
    const estimate = estimateTemporalStrength({
      games: [
        { date: '????.??.??', acpl: 45, plies: 50, analyzed: true },
        { date: null, acpl: 48, plies: 54, analyzed: true }
      ]
    })

    expect(estimate.elo).not.toBeNull()
    expect(Number.isFinite(estimate.elo)).toBe(true)
    expect(estimate.trendEloPerYear).toBeNull()
    expect(estimate.trendDirection).toBeNull()
    expect(estimate.source).toBe('stockfish')
  })

  it('formats strength trend strings cleanly in Spanish and English', () => {
    expect(formatStrengthTrend(140, 'rising', true)).toBe('↗ +140/año')
    expect(formatStrengthTrend(-65, 'falling', false)).toBe('↘ -65/yr')
    expect(formatStrengthTrend(10, 'stable', true)).toBe('→ Estable')
    expect(formatStrengthTrend(null, null, false)).toBeNull()
  })
})
