export type AgeGroup =
  | 'u8'
  | 'u10'
  | 'u12'
  | 'u14'
  | 'u16'
  | 'u18'
  | 'u20'
  | 'absolute'
  | 'senior50'
  | 'senior65'

const GROUP_ORDER: AgeGroup[] = [
  'u8',
  'u10',
  'u12',
  'u14',
  'u16',
  'u18',
  'u20',
  'absolute',
  'senior50',
  'senior65'
]

export function ageFromBirthYear(
  birthYear: number | null | undefined,
  referenceYear = new Date().getFullYear()
): number | null {
  if (!birthYear || birthYear < 1900 || birthYear > referenceYear) return null
  return referenceYear - birthYear
}

export function ageGroupFromAge(age: number | null | undefined): AgeGroup | null {
  if (age === null || age === undefined || age < 0) return null
  if (age <= 7) return 'u8'
  if (age <= 9) return 'u10'
  if (age <= 11) return 'u12'
  if (age <= 13) return 'u14'
  if (age <= 15) return 'u16'
  if (age <= 17) return 'u18'
  if (age <= 19) return 'u20'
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

/** SQL-compatible birth-year bounds. `maxAge`/`minAge` are inclusive ages. */
export function ageGroupBounds(
  group: AgeGroup,
  referenceYear = new Date().getFullYear()
): { minAge: number; maxAge: number } | null {
  switch (group) {
    case 'u8':
      return { minAge: 0, maxAge: 7 }
    case 'u10':
      return { minAge: 0, maxAge: 9 }
    case 'u12':
      return { minAge: 0, maxAge: 11 }
    case 'u14':
      return { minAge: 0, maxAge: 13 }
    case 'u16':
      return { minAge: 0, maxAge: 15 }
    case 'u18':
      return { minAge: 0, maxAge: 17 }
    case 'u20':
      return { minAge: 0, maxAge: 19 }
    case 'absolute':
      return { minAge: 20, maxAge: 49 }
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

export function ageGroupOptions(isEs: boolean): Array<{ value: AgeGroup | 'all' | 'unknown'; label: string }> {
  const groups = GROUP_ORDER.map((group) => ({
    value: group,
    label: ageGroupLabel(group, isEs)
  }))
  return [
    { value: 'all', label: isEs ? 'Todas las edades' : 'All ages' },
    ...groups,
    { value: 'unknown', label: isEs ? 'Sin edad' : 'No age' }
  ]
}
