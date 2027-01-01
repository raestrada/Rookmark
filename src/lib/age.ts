export type AgeGroup = 'u8' | 'u10' | 'u12' | 'u14' | 'u16' | 'u18' | 'u20' | 'absolute' | 'senior50' | 'senior65'

const GROUP_ORDER: AgeGroup[] = ['u8', 'u10', 'u12', 'u14', 'u16', 'u18', 'u20', 'absolute', 'senior50', 'senior65']

export function ageFromBirthYear(
  birthYear: number | null | undefined,
  referenceYear = new Date().getFullYear()
): number | null {
  if (!birthYear || birthYear < 1900 || birthYear > referenceYear) return null
  return referenceYear - birthYear
}

/**
 * FIDE age-category classification by birth year:
 * - Youth U-N: must NOT have reached age N before January 1 of `referenceYear`,
 *   which means `birthYear >= referenceYear - N`, i.e. `referenceYear - birthYear <= N`.
 *   Example for 2026: U8 <= 8 (2018+), U10 <= 10 (2016+), U12 <= 12 (2014+),
 *   U14 <= 14 (2012+), U16 <= 16 (2010+), U18 <= 18 (2008+), U20 <= 20 (2006+).
 * - Senior 50+ / 65+: reaches age 50 / 65 during `referenceYear` (`>= 50` / `>= 65`).
 */
export function ageGroupFromAge(age: number | null | undefined): AgeGroup | null {
  if (age === null || age === undefined || age < 0) return null
  if (age <= 8) return 'u8'
  if (age <= 10) return 'u10'
  if (age <= 12) return 'u12'
  if (age <= 14) return 'u14'
  if (age <= 16) return 'u16'
  if (age <= 18) return 'u18'
  if (age <= 20) return 'u20'
  if (age >= 65) return 'senior65'
  if (age >= 50) return 'senior50'
  return 'absolute'
}

export function ageGroupFromBirthYear(
  birthYear: number | null | undefined,
  referenceYear = new Date().getFullYear()
): AgeGroup | null {
  return ageGroupFromAge(ageFromBirthYear(birthYear, referenceYear))
}

export function ageGroupLabel(group: AgeGroup | null, isEs: boolean): string {
  if (!group) return '—'
  if (group === 'absolute') return isEs ? 'Absoluto' : 'Open'
  if (group === 'senior50') return isEs ? 'Senior 50+' : 'Senior 50+'
  if (group === 'senior65') return isEs ? 'Senior 65+' : 'Senior 65+'
  return `${isEs ? 'Sub-' : 'U'}${group.slice(1)}`
}

/**
 * SQL-compatible inclusive birth-year age bounds (`referenceYear - birthYear`).
 * Follows FIDE regulations: U-N includes players born in `referenceYear - N` or later.
 */
export function ageGroupBounds(
  group: AgeGroup,
  referenceYear = new Date().getFullYear()
): { minAge: number; maxAge: number } | null {
  switch (group) {
    case 'u8':
      return { minAge: 0, maxAge: 8 }
    case 'u10':
      return { minAge: 0, maxAge: 10 }
    case 'u12':
      return { minAge: 0, maxAge: 12 }
    case 'u14':
      return { minAge: 0, maxAge: 14 }
    case 'u16':
      return { minAge: 0, maxAge: 16 }
    case 'u18':
      return { minAge: 0, maxAge: 18 }
    case 'u20':
      return { minAge: 0, maxAge: 20 }
    case 'absolute':
      return { minAge: 21, maxAge: 49 }
    case 'senior50':
      return { minAge: 50, maxAge: 200 }
    case 'senior65':
      return { minAge: 65, maxAge: 200 }
    default:
      return null
  }
}

export function birthYearMatchesAgeGroup(
  birthYear: number | null | undefined,
  group: AgeGroup,
  referenceYear = new Date().getFullYear()
): boolean {
  const bounds = ageGroupBounds(group, referenceYear)
  if (!bounds) return true
  const age = ageFromBirthYear(birthYear, referenceYear)
  if (age === null) return false
  return age >= bounds.minAge && age <= bounds.maxAge
}

export function ageGroupOptions(
  isEs: boolean,
  referenceYear = new Date().getFullYear()
): Array<{ value: AgeGroup | 'all' | 'unknown'; label: string }> {
  const groups = GROUP_ORDER.map((group) => {
    const base = ageGroupLabel(group, isEs)
    if (group.startsWith('u')) {
      const cutoff = referenceYear - Number(group.slice(1))
      return { value: group, label: `${base} (${cutoff}+)` }
    }
    if (group === 'senior50') return { value: group, label: `${base} (≤${referenceYear - 50})` }
    if (group === 'senior65') return { value: group, label: `${base} (≤${referenceYear - 65})` }
    return { value: group, label: base }
  })
  return [
    { value: 'all', label: isEs ? 'Todas las edades' : 'All ages' },
    ...groups,
    { value: 'unknown', label: isEs ? 'Sin edad' : 'No age' }
  ]
}
