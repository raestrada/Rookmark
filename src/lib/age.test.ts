import { describe, expect, it } from 'vitest'
import {
  ageFromBirthYear,
  ageGroupBounds,
  ageGroupFromBirthYear,
  ageGroupLabel,
  birthYearMatchesAgeGroup
} from './age'

describe('age groups', () => {
  it('computes ages and age categories from a birth year', () => {
    expect(ageFromBirthYear(2014, 2026)).toBe(12)
    expect(ageGroupFromBirthYear(2014, 2026)).toBe('u14')
    expect(ageGroupFromBirthYear(2016, 2026)).toBe('u12')
    expect(ageGroupFromBirthYear(2018, 2026)).toBe('u10')
    expect(ageGroupFromBirthYear(2020, 2026)).toBe('u8')
    expect(ageGroupFromBirthYear(2007, 2026)).toBe('u20')
    expect(ageGroupFromBirthYear(2006, 2026)).toBe('absolute')
    expect(ageGroupFromBirthYear(2000, 2026)).toBe('absolute')
    expect(ageGroupFromBirthYear(1970, 2026)).toBe('senior50')
    expect(ageGroupFromBirthYear(1960, 2026)).toBe('senior65')
    expect(ageGroupFromBirthYear(null, 2026)).toBeNull()
  })

  it('matches inclusive age bounds', () => {
    expect(birthYearMatchesAgeGroup(2016, 'u12', 2026)).toBe(true)
    expect(birthYearMatchesAgeGroup(2015, 'u12', 2026)).toBe(true)
    expect(birthYearMatchesAgeGroup(2014, 'u12', 2026)).toBe(false)
    expect(birthYearMatchesAgeGroup(2013, 'u14', 2026)).toBe(true)
    expect(birthYearMatchesAgeGroup(1975, 'senior50', 2026)).toBe(true)
    expect(birthYearMatchesAgeGroup(2000, 'senior50', 2026)).toBe(false)
    expect(ageGroupBounds('absolute')).toEqual({ minAge: 20, maxAge: 49 })
  })

  it('labels categories in Spanish and English', () => {
    expect(ageGroupLabel('u12', true)).toBe('Sub-12')
    expect(ageGroupLabel('u12', false)).toBe('U12')
    expect(ageGroupLabel('absolute', true)).toBe('Absoluto')
    expect(ageGroupLabel('senior65', true)).toBe('Senior 65+')
    expect(ageGroupLabel(null, true)).toBe('—')
  })
})
