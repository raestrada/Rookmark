import {
  estimateTemporalStrength,
  type StrengthSource,
  type StrengthTrendDirection,
  type TemporalStrengthInput,
  type TemporalStrengthPoint
} from '../engine/strengthModel'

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
  /** Official FIDE answered that the player currently has no rating. */
  unrated?: boolean
}

export interface FideSearchResult {
  fideId: string
  name: string
  federation: string | null
  title: string | null
  birthYear: number | null
  standard: number | null
  rapid: number | null
  blitz: number | null
}

/** Public Cloudflare Worker that proxies chess-results and the official FIDE page. */
export const ROOKMARK_PROXY_BASE = 'https://rookmark-proxy.rodrigo-estrada.workers.dev'

/** Search the official FIDE list by name. Returns up to 100 candidates. */
export async function searchFidePlayers(
  name: string,
  signal?: AbortSignal
): Promise<FideSearchResult[]> {
  const query = name.trim()
  if (query.length < 3) return []
  const res = await fetch(
    `${ROOKMARK_PROXY_BASE}/fide/search?name=${encodeURIComponent(query)}`,
    {
      headers: { Accept: 'application/json' },
      signal: signal ?? AbortSignal.timeout(20000)
    }
  )
  if (!res.ok) throw new Error(`fide-search-http-${res.status}`)
  const data = (await res.json()) as { results?: FideSearchResult[] }
  return Array.isArray(data.results) ? data.results : []
}

export async function searchFidePlayersBulk(
  names: string[],
  signal?: AbortSignal
): Promise<Array<{ name: string; results: FideSearchResult[] }>> {
  const clean = names.map((name) => name.trim()).filter((name) => name.length >= 3)
  if (!clean.length) return []
  const res = await fetch(`${ROOKMARK_PROXY_BASE}/fide/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ names: clean.slice(0, 20) }),
    signal: signal ?? AbortSignal.timeout(30000)
  })
  if (!res.ok) throw new Error(`fide-search-http-${res.status}`)
  const data = (await res.json()) as {
    results?: Array<{ name: string; results: FideSearchResult[] }>
  }
  return Array.isArray(data.results) ? data.results : []
}

interface OfficialFidePayload {
  fideId: string
  name: string | null
  federation: string | null
  federationName: string | null
  title: string | null
  sex: string | null
  birthYear: number | null
  standard: number | null
  rapid: number | null
  blitz: number | null
  standardLabel?: string | null
  rapidLabel?: string | null
  blitzLabel?: string | null
  source?: string
}

function numOrNull(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null
}

function isUnratedLabel(value: unknown): boolean {
  const text = String(value ?? '').trim().toLowerCase()
  return (
    text === '0' ||
    text === 'not rated' ||
    text === 'unrated' ||
    text.includes('sin rating') ||
    text.includes('no rating')
  )
}

function officialSaysUnrated(official: OfficialFidePayload): boolean {
  const ratings = [official.standard, official.rapid, official.blitz]
  if (ratings.some((value) => Number(value) > 0)) return false
  const labels = [official.standardLabel, official.rapidLabel, official.blitzLabel]
  return labels.some((label) => isUnratedLabel(label))
}

/** Official ratings scraped from ratings.fide.com (handles "Not rated" as null). */
async function fetchOfficialFideProfile(fideId: string, signal?: AbortSignal): Promise<OfficialFidePayload> {
  // The worker answers with no-store, but older PWA versions cached it for 6h.
  // A changing query bypasses that browser cache so "refresh" always refreshes.
  const res = await fetch(`${ROOKMARK_PROXY_BASE}/fide/player/${fideId}?t=${Date.now()}`, {
    headers: { Accept: 'application/json' },
    signal: signal ?? AbortSignal.timeout(15000)
  })
  if (!res.ok) throw new Error(`fide-proxy-http-${res.status}`)
  return (await res.json()) as OfficialFidePayload
}

/** Lichess mirror: fast, CORS-enabled, gives the 3-letter federation code. */
async function fetchLichessFideMirror(fideId: string, signal?: AbortSignal): Promise<OfficialFidePayload> {
  const res = await fetch(`https://lichess.org/api/fide/player/${fideId}?t=${Date.now()}`, {
    headers: { Accept: 'application/json' },
    signal: signal ?? AbortSignal.timeout(15000)
  })
  if (!res.ok) throw new Error(`lichess-mirror-http-${res.status}`)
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
  return {
    fideId: String(data.id ?? fideId),
    name: data.name ?? null,
    federation: data.federation ?? null,
    federationName: null,
    title: data.title ?? null,
    sex: null,
    birthYear: numOrNull(data.year),
    standard: numOrNull(data.standard),
    rapid: numOrNull(data.rapid),
    blitz: numOrNull(data.blitz)
  }
}

export interface FideProfileStore {
  getPlayerFideProfile(playerId: string): PlayerFideProfile | null
  savePlayerFideProfile(playerId: string, profile: PlayerFideProfile): Promise<void>
}

export interface CombinedEloEstimate {
  elo: number | null
  source: StrengthSource
  sigma?: number | null
  trendEloPerYear?: number | null
  trendDirection?: StrengthTrendDirection | null
  timeline?: TemporalStrengthPoint[]
  effectiveSamples?: number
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
 * Fetches official FIDE player data (birth year, title, federation, Standard/Rapid/Blitz ratings).
 *
 * Tries the official ratings.fide.com page first through our Cloudflare Worker (it also
 * lists unrated players); when FIDE throttles the cloud IP, falls back to the Lichess
 * mirror of the official FIDE lists, which includes all three ratings.
 */
export async function fetchFideProfile(rawId: string, signal?: AbortSignal): Promise<PlayerFideProfile> {
  const fideId = cleanFideId(rawId)
  if (!fideId) {
    throw new Error('ID FIDE inválido (debe tener entre 4 y 12 dígitos).')
  }

  let official: OfficialFidePayload | null = null
  try {
    official = await fetchOfficialFideProfile(fideId, signal)
  } catch (error) {
    // A 404 means neither the official page nor the mirror lists the ID.
    if (error instanceof Error && error.message === 'fide-proxy-http-404') {
      throw new Error(
        `El ID FIDE ${fideId} no aparece en el ranking (puede ser un ID nuevo sin rating o un ID incorrecto).`
      )
    }
  }

  if (official) {
    const profile: PlayerFideProfile = {
      fideId: official.fideId || fideId,
      name: official.name ?? null,
      federation: official.federation ?? null,
      title: official.title ?? null,
      birthYear: numOrNull(official.birthYear),
      standard: numOrNull(official.standard),
      rapid: numOrNull(official.rapid),
      blitz: numOrNull(official.blitz),
      updatedAt: new Date().toISOString(),
      unrated: officialSaysUnrated(official)
    }
    // The monthly list sometimes lacks the birth year (or the live page was
    // degraded). The Lichess mirror is cheap and often fills the gap.
    if (!profile.birthYear) {
      try {
        const mirror = await fetchLichessFideMirror(fideId, signal)
        profile.name ??= mirror.name
        profile.federation ??= mirror.federation
        profile.title ??= mirror.title
        profile.birthYear = mirror.birthYear
        profile.standard ??= mirror.standard
        profile.rapid ??= mirror.rapid
        profile.blitz ??= mirror.blitz
      } catch {
        // Keep the official response when the mirror has no extra data.
      }
    }
    return profile
  }

  let mirror: OfficialFidePayload
  try {
    mirror = await fetchLichessFideMirror(fideId, signal)
  } catch (error) {
    if (error instanceof Error && error.message === 'lichess-mirror-http-404') {
      throw new Error(
        `El ID FIDE ${fideId} no aparece en el ranking (puede ser un ID nuevo sin rating o un ID incorrecto).`
      )
    }
    throw new Error('No se pudo consultar FIDE. Revisa tu conexión e inténtalo de nuevo.')
  }

  return {
    fideId: mirror.fideId || fideId,
    name: mirror.name ?? null,
    federation: mirror.federation ?? null,
    title: mirror.title ?? null,
    birthYear: numOrNull(mirror.birthYear),
    standard: numOrNull(mirror.standard),
    rapid: numOrNull(mirror.rapid),
    blitz: numOrNull(mirror.blitz),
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
 * Keeps the last known profile fields when a refresh comes back incomplete.
 * FIDE occasionally answers with ratings omitted when its page is throttled.
 */
function mergeFideProfile(
  existing: PlayerFideProfile | null,
  fresh: PlayerFideProfile
): PlayerFideProfile {
  if (fresh.unrated) {
    // Official FIDE says this player is currently unrated. Do not resurrect a
    // stale rating from the cached profile or the Lichess mirror.
    return {
      ...fresh,
      name: fresh.name ?? existing?.name ?? null,
      federation: fresh.federation ?? existing?.federation ?? null,
      title: fresh.title ?? existing?.title ?? null,
      birthYear: fresh.birthYear ?? existing?.birthYear ?? null,
      standard: null,
      rapid: null,
      blitz: null
    }
  }
  return {
    ...fresh,
    name: fresh.name ?? existing?.name ?? null,
    federation: fresh.federation ?? existing?.federation ?? null,
    title: fresh.title ?? existing?.title ?? null,
    birthYear: fresh.birthYear ?? existing?.birthYear ?? null,
    standard: fresh.standard ?? existing?.standard ?? null,
    rapid: fresh.rapid ?? existing?.rapid ?? null,
    blitz: fresh.blitz ?? existing?.blitz ?? null
  }
}

/**
 * Forces a network refresh for a player's FIDE profile, regardless of cache
 * age or manual edits. Used by explicit "update now" actions.
 */
export async function refreshPlayerFideProfile(
  store: FideProfileStore,
  playerId: string,
  rawFideId: string | null | undefined,
  signal?: AbortSignal
): Promise<{ profile: PlayerFideProfile | null; updated: boolean }> {
  const existing = store.getPlayerFideProfile(playerId)
  const fideId = cleanFideId(rawFideId ?? existing?.fideId ?? '')
  if (!fideId) return { profile: existing, updated: false }
  const fresh = await fetchFideProfile(fideId, signal)
  const merged = mergeFideProfile(existing, fresh)
  await store.savePlayerFideProfile(playerId, merged)
  return { profile: merged, updated: true }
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
    return await refreshPlayerFideProfile(store, playerId, fideId)
  } catch {
    return { profile: existing, updated: false }
  }
}

/**
 * Estimates current playing strength by combining Stockfish ACPL-based Elo,
 * official FIDE rating (Standard -> Rapid -> Blitz), and Chess-Results tournament performance.
 * When temporal games or tournaments are provided, uses a 1D Temporal Kalman Filter + RTS smoother.
 */
export function estimateCombinedElo(input: {
  stockfishElo: number | null
  fideProfile: PlayerFideProfile | null
  averagePerformance: number | null
  games?: TemporalStrengthInput['games']
  tournaments?: TemporalStrengthInput['tournaments']
  birthYear?: number | null
  referenceDateMs?: number
}): CombinedEloEstimate {
  if (input.games !== undefined || input.tournaments !== undefined) {
    const temporal = estimateTemporalStrength({
      games: input.games,
      tournaments: input.tournaments,
      fideProfile: input.fideProfile,
      birthYear: input.birthYear,
      referenceDateMs: input.referenceDateMs
    })
    if (temporal.elo !== null) {
      return {
        elo: temporal.elo,
        source: temporal.source,
        sigma: temporal.sigma,
        trendEloPerYear: temporal.trendEloPerYear,
        trendDirection: temporal.trendDirection,
        timeline: temporal.timeline,
        effectiveSamples: temporal.effectiveSamples
      }
    }
  }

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
