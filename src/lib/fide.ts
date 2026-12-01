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
  manual?: boolean
}

export interface FideProfileStore {
  getPlayerFideProfile(playerId: string): PlayerFideProfile | null
  savePlayerFideProfile(playerId: string, profile: PlayerFideProfile): Promise<void>
}

export interface CombinedEloEstimate {
  elo: number | null
  source: 'blended' | 'stockfish' | 'fide_perf' | 'fide' | 'perf' | null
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

export function isFideProfileStale(profile: PlayerFideProfile | null, maxAgeHours = 24): boolean {
  if (!profile?.updatedAt) return true
  const ts = Date.parse(profile.updatedAt)
  if (!Number.isFinite(ts)) return true
  return Date.now() - ts > maxAgeHours * 3600 * 1000
}

/**
 * Ensures a player's FIDE profile is cached in SQLite if they have a valid FIDE ID
 * and no fresh profile exists yet. Network failures silently fall back to cached data.
 */
export async function syncPlayerFideProfileIfNeeded(
  store: FideProfileStore,
  playerId: string,
  rawFideId: string | null | undefined,
  maxAgeHours = 24
): Promise<{ profile: PlayerFideProfile | null; updated: boolean }> {
  const existing = store.getPlayerFideProfile(playerId)
  const fideId = cleanFideId(rawFideId ?? existing?.fideId ?? '')
  if (!fideId) return { profile: existing, updated: false }
  if (existing?.manual) {
    return { profile: existing, updated: false }
  }
  if (existing && existing.fideId === fideId && !isFideProfileStale(existing, maxAgeHours)) {
    return { profile: existing, updated: false }
  }
  try {
    const fresh = await fetchFideProfile(fideId)
    await store.savePlayerFideProfile(playerId, fresh)
    return { profile: fresh, updated: true }
  } catch {
    return { profile: existing, updated: false }
  }
}

/**
 * Estimates current playing strength by combining Stockfish ACPL-based Elo,
 * official FIDE rating (Standard -> Rapid -> Blitz), and Chess-Results tournament performance.
 */
export function estimateCombinedElo(input: {
  stockfishElo: number | null
  fideProfile: PlayerFideProfile | null
  averagePerformance: number | null
}): CombinedEloEstimate {
  const sf = input.stockfishElo
  const fide = input.fideProfile?.standard ?? input.fideProfile?.rapid ?? input.fideProfile?.blitz ?? null
  const perf = input.averagePerformance ? Math.round(input.averagePerformance) : null
  const round5 = (v: number) => Math.round(v / 5) * 5

  if (sf !== null && fide !== null && perf !== null) {
    return { elo: round5(sf * 0.45 + fide * 0.35 + perf * 0.2), source: 'blended' }
  }
  if (sf !== null && fide !== null) {
    return { elo: round5(sf * 0.55 + fide * 0.45), source: 'blended' }
  }
  if (sf !== null && perf !== null) {
    return { elo: round5(sf * 0.65 + perf * 0.35), source: 'blended' }
  }
  if (fide !== null && perf !== null) {
    return { elo: round5(fide * 0.65 + perf * 0.35), source: 'fide_perf' }
  }
  if (sf !== null) return { elo: sf, source: 'stockfish' }
  if (fide !== null) return { elo: fide, source: 'fide' }
  if (perf !== null) return { elo: round5(perf), source: 'perf' }
  return { elo: null, source: null }
}
