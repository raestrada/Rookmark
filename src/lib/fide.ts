export interface PlayerFideProfile {
  fideId: string
  name?: string | null
  federation?: string | null
  title?: string | null
  birthYear: number | null
  standard: number | null
  rapid: number | null
  blitz: number | null
  updatedAt: string
}

export function cleanFideId(raw: string): string | null {
  const digits = raw.replace(/\D+/g, '').trim()
  return /^\d{4,12}$/.test(digits) ? digits : null
}

export function ageFromBirthYear(birthYear: number | null): number | null {
  if (!birthYear || birthYear < 1900 || birthYear > new Date().getFullYear()) return null
  return new Date().getFullYear() - birthYear
}

/**
 * Fetches official FIDE player data (birth year, title, federation, Standard/Rapid/Blitz ratings)
 * via Lichess's public CORS-enabled FIDE mirror (`https://lichess.org/api/fide/player/:id`).
 */
export async function fetchFideProfile(rawId: string): Promise<PlayerFideProfile> {
  const fideId = cleanFideId(rawId)
  if (!fideId) {
    throw new Error('ID FIDE inválido (debe tener entre 4 y 12 dígitos).')
  }

  const res = await fetch(`https://lichess.org/api/fide/player/${fideId}`, {
    headers: { Accept: 'application/json' }
  })
  if (res.status === 404) {
    throw new Error(`No se encontró el ID FIDE ${fideId}.`)
  }
  if (!res.ok) {
    throw new Error(`No se pudo consultar FIDE (HTTP ${res.status}).`)
  }

  const data = (await res.json()) as {
    id?: number | string
    name?: string
    federation?: string
    title?: string
    year?: number
    standard?: number
    rapid?: number
    blitz?: number
  }

  const numOrNull = (v: unknown): number | null => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null
  }

  return {
    fideId: String(data.id ?? fideId),
    name: data.name ?? null,
    federation: data.federation ?? null,
    title: data.title ?? null,
    birthYear: numOrNull(data.year),
    standard: numOrNull(data.standard),
    rapid: numOrNull(data.rapid),
    blitz: numOrNull(data.blitz),
    updatedAt: new Date().toISOString()
  }
}
