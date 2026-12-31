/**
 * Rookmark proxy worker.
 *
 * Solves two problems the browser can't solve on its own:
 *  1. chess-results.com does not send CORS headers, so its pages/Excel exports
 *     cannot be read by the PWA. Everything is streamed through here.
 *  2. The official FIDE profile page is HTML; this worker parses it and returns
 *     JSON (including "Not rated" players, which the Lichess mirror omits).
 *
 * Public, read-only endpoints:
 *   GET  /health
 *   GET  /fide/player/23930055           -> JSON profile
 *   GET  /fide/calculations?id=..&period=2026-12-01&rating=0 -> HTML fragment
 *   GET  /chess-results?path=/tnr123.aspx?lan=2&art=1...
 *   POST /chess-results?path=/PartieSuche.aspx  (form body forwarded)
 *   GET  /chess-results/player-tournaments?fide=3464687 -> JSON tournament list
 *   GET  /proxy?url=https://s2.chess-results.com/...  (allow-listed hosts)
 */

import { LiveRoom, type DurableObjectNamespace } from './liveRoom'

export { LiveRoom }

const ALLOWED_HOSTS = new Set([
  'chess-results.com',
  'www.chess-results.com',
  's2.chess-results.com',
  's3.chess-results.com',
  'ratings.fide.com'
])

/** Browser origins that may call this worker. Localhost stays open for development. */
const ALLOWED_ORIGINS = new Set(['https://rookmark.app', 'https://www.rookmark.app', 'https://raestrada.github.io'])

function isAllowedOrigin(origin: string): boolean {
  if (ALLOWED_ORIGINS.has(origin)) return true
  if (/^https:\/\/([a-z0-9-]+\.)*rookmark\.app$/.test(origin)) return true
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
  'Access-Control-Max-Age': '86400'
}

/** Cheap hardening headers applied to every response, including cached ones. */
const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'cross-origin'
}

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

function withCors(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [key, value] of Object.entries({ ...CORS_HEADERS, ...SECURITY_HEADERS })) headers.set(key, value)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  })
}

function text(body: string, status = 200, contentType = 'text/plain; charset=utf-8'): Response {
  return new Response(body, {
    status,
    headers: {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'no-store'
    }
  })
}

function rateLimited(retryAfter: number): Response {
  return new Response(JSON.stringify({ error: 'rate-limited', retryAfter }), {
    status: 429,
    headers: {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': String(retryAfter)
    }
  })
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, ' ')
    .trim()
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, ' '))
}

interface FideProfile {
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
  standardLabel: string | null
  rapidLabel: string | null
  blitzLabel: string | null
  source: 'fide' | 'fide-list'
  fetchedAt: string
}

export function parseFideProfile(html: string, fideId: string): FideProfile {
  const ogTitle = html.match(/property="og:title"\s+content="([^"]+)"/i)?.[1]
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  const rawName = ogTitle ?? titleTag ?? ''
  const name =
    decodeEntities(rawName)
      .replace(/\s*FIDE (Chess )?Profile\s*$/i, '')
      .trim() || null

  const blockValue = (cls: 'standart' | 'rapid' | 'blitz'): string | null => {
    const patterns: Record<typeof cls, RegExp> = {
      standart: /class="profile-standart profile-game[^"]*"[\s\S]{0,400}?<p>([^<]*)<\/p>/i,
      rapid: /class="profile-rapid profile-game[^"]*"[\s\S]{0,400}?<p>([^<]*)<\/p>/i,
      blitz: /class="profile-blitz profile-game[^"]*"[\s\S]{0,400}?<p>([^<]*)<\/p>/i
    }
    const match = html.match(patterns[cls])
    return match ? decodeEntities(match[1]) : null
  }
  const toRating = (label: string | null): number | null => {
    if (!label || /not rated/i.test(label)) return null
    const digits = label.replace(/[^\d]/g, '')
    if (!digits) return null
    const value = Number(digits)
    return Number.isFinite(value) && value > 0 ? value : null
  }

  const standardLabel = blockValue('standart')
  const rapidLabel = blockValue('rapid')
  const blitzLabel = blockValue('blitz')

  const flag = html.match(/\/images\/flags\/([a-z]{2,3})\.svg/i)?.[1]?.toUpperCase() ?? null
  const countryBlock = html.match(/class="profile-info-country\s*"[^>]*>([\s\S]*?)<\/div>/i)?.[1]
  const federationName = countryBlock ? stripTags(countryBlock) || null : null

  const birthYear = Number(html.match(/profile-info-byear\s*"[^>]*>\s*(\d{4})/i)?.[1] ?? '') || null
  const sex = stripTags(html.match(/class="profile-info-sex\s*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? '') || null
  const titleRaw = stripTags(html.match(/class="profile-info-title\s*"[^>]*>[\s\S]*?<p>([\s\S]*?)<\/p>/i)?.[1] ?? '')
  const title = titleRaw && !/^none$/i.test(titleRaw) ? titleRaw : null

  return {
    fideId,
    name,
    federation: flag,
    federationName,
    title,
    sex,
    birthYear,
    standard: toRating(standardLabel),
    rapid: toRating(rapidLabel),
    blitz: toRating(blitzLabel),
    standardLabel,
    rapidLabel,
    blitzLabel,
    source: 'fide',
    fetchedAt: new Date().toISOString()
  }
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 15000): Promise<Response> {
  const signal = AbortSignal.timeout(ms)
  return fetch(url, {
    ...init,
    signal,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: '*/*',
      ...(init.headers as Record<string, string> | undefined)
    }
  })
}

/** FIDE throttles bursts from cloud IPs; retry a couple of times before giving up. */
async function fetchFideWithRetry(url: string, init: RequestInit = {}): Promise<Response> {
  let last: Response | null = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetchWithTimeout(url, init)
    if (res.status !== 429 && res.status < 500) return res
    last = res
    await new Promise((resolve) => setTimeout(resolve, 600 * 2 ** attempt))
  }
  return last as Response
}

interface MirrorProfile {
  id?: number | string
  name?: string
  federation?: string
  title?: string
  year?: number
  standard?: number
  rapid?: number
  blitz?: number
}

/** Lichess keeps a CORS-friendly mirror of the FIDE list; used when FIDE is throttling. */
async function fallbackLichessMirror(fideId: string): Promise<Response> {
  try {
    // Lichess throttles anonymous bursts too; reuse the same backoff policy.
    const res = await fetchFideWithRetry(`https://lichess.org/api/fide/player/${fideId}`, {
      headers: { Accept: 'application/json' }
    })
    if (res.status === 404) return json({ error: 'not-found', fideId }, 404)
    if (!res.ok) return json({ error: 'upstream', status: res.status }, 502)
    const data = (await res.json()) as MirrorProfile
    const n = (v: unknown): number | null => {
      const value = Number(v)
      return Number.isFinite(value) && value > 0 ? Math.round(value) : null
    }
    return json({
      fideId,
      name: data.name ?? null,
      federation: data.federation ?? null,
      federationName: null,
      title: data.title ?? null,
      sex: null,
      birthYear: n(data.year),
      standard: n(data.standard),
      rapid: n(data.rapid),
      blitz: n(data.blitz),
      standardLabel: data.standard ? String(data.standard) : 'Not rated',
      rapidLabel: data.rapid ? String(data.rapid) : 'Not rated',
      blitzLabel: data.blitz ? String(data.blitz) : 'Not rated',
      source: 'lichess-mirror',
      degraded: true,
      fetchedAt: new Date().toISOString()
    })
  } catch {
    return json({ error: 'upstream-unreachable' }, 502)
  }
}

async function handleFideProfile(id: string, debug = false, db?: D1Database): Promise<Response> {
  const fideId = id.replace(/\D/g, '')
  if (!fideId) return json({ error: 'invalid-fide-id' }, 400)

  // Official monthly lists in D1: instant, authoritative and immune to FIDE's
  // datacenter-IP throttling. A row with all ratings null means "not rated".
  if (db) {
    try {
      const row = await db
        .prepare(
          `SELECT id, name, federation, title, birth_year, standard, rapid, blitz, updated_at
           FROM fide_players WHERE id = ?`
        )
        .bind(fideId)
        .first<FideRow>()
      if (row) {
        const hasData =
          row.name || row.federation || row.title || row.birth_year || row.standard || row.rapid || row.blitz
        if (hasData) {
          const profile = profileFromFideRow(row)
          const response = new Response(JSON.stringify(profile), {
            headers: {
              ...CORS_HEADERS,
              ...SECURITY_HEADERS,
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store'
            }
          })
          return response
        }
        // A placeholder row from the ID list: fall through to the live sources
        // so unrated/new players can still return their birth year.
      }
    } catch {
      // D1 unavailable: fall through to the live sources.
    }
  }

  // FIDE's own ratings page lists unrated players, but FIDE's WAF throttles
  // datacenter IPs (including Cloudflare's), so the CORS mirror runs in parallel:
  // it provides the FIDE 3-letter federation code and covers blocked requests.
  const mirrorPromise = fallbackLichessMirror(fideId)

  // FIDE's CDN occasionally serves a 3-byte BOM for a bare /profile/<id> URL
  // (cache poisoning). A versioned query string bypasses that cache entry.
  // FIDE's WAF also throttles datacenter IPs (including Cloudflare's), so the
  // CORS mirror below is the practical source for ratings.
  const attempts = [`https://ratings.fide.com/profile/${fideId}?v=2`]

  let parsed: FideProfile | null = null
  const trace: Array<{
    url: string
    status: number
    bytes: number
    ct: string | null
    headers?: Record<string, string>
    preview?: string
  }> = []
  for (const upstreamUrl of attempts) {
    // No retry here: if FIDE throttles the Cloudflare egress IP, the mirror below
    // answers immediately and retrying only makes bulk syncs slower.
    const upstream = await fetchWithTimeout(upstreamUrl)
    const ct = upstream.headers.get('content-type')
    const headers: Record<string, string> = {
      server: upstream.headers.get('server') ?? '',
      micro: upstream.headers.get('x-micro-cache') ?? '',
      len: upstream.headers.get('content-length') ?? '',
      cf: upstream.headers.get('cf-cache-status') ?? '',
      enc: upstream.headers.get('content-encoding') ?? ''
    }
    if (upstream.status === 429 || upstream.status >= 500 || !upstream.ok) {
      trace.push({ url: upstreamUrl, status: upstream.status, bytes: 0, ct, headers })
      continue
    }
    const html = await upstream.text()
    trace.push({
      url: upstreamUrl,
      status: upstream.status,
      bytes: html.length,
      ct,
      headers,
      preview: html.slice(0, 160)
    })
    // A tiny body is the rate-limited/poisoned response, not a real profile.
    if (html.length < 1024) continue
    const candidate = parseFideProfile(html, fideId)
    if (
      candidate.federationName ||
      candidate.birthYear ||
      candidate.title ||
      candidate.standard ||
      candidate.rapid ||
      candidate.blitz
    ) {
      parsed = candidate
      break
    }
  }

  // FIDE answers 200 with a generic page for unknown IDs, and its anti-bot layer is
  // aggressive: let the Lichess FIDE mirror arbitrate "not found" vs "blocked".
  if (!parsed) {
    const mirror = await mirrorPromise
    if (!debug) return mirror
    const body = await mirror
      .clone()
      .json()
      .catch(() => null)
    return json({ trace, mirrorStatus: mirror.status, mirror: body }, mirror.status === 404 ? 404 : 200)
  }

  // The official page only exposes the ISO-2 flag code (e.g. "VE"); the rest of the
  // app keys federation flags by FIDE's 3-letter code (e.g. "VEN").
  try {
    const mirror = await mirrorPromise
    if (mirror.ok) {
      const data = (await mirror.json()) as { federation?: string }
      if (data.federation && /^[A-Z]{3}$/.test(data.federation)) parsed.federation = data.federation
    }
  } catch {
    // Keep the ISO-2 code if the mirror is unavailable.
  }

  const response = new Response(JSON.stringify(parsed), {
    headers: {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  })
  return response
}

/**
 * FIDE's individual rating calculation is loaded by AJAX and needs the referer +
 * session cookie of the calculations page, so both requests are chained here.
 */
async function handleFideCalculations(url: URL): Promise<Response> {
  const id = url.searchParams.get('id')?.replace(/\D/g, '')
  const period = url.searchParams.get('period') ?? ''
  const rating = url.searchParams.get('rating') ?? '0'
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(period)) return json({ error: 'invalid-params' }, 400)

  const pageUrl = `https://ratings.fide.com/calculations.phtml?id_number=${id}&period=${period}&rating=${rating}`
  const warm = await fetchWithTimeout(pageUrl, { headers: { Accept: 'text/html' } })
  const cookie =
    warm.headers
      .get('set-cookie')
      ?.split(',')
      .map((c) => c.split(';')[0])
      .join('; ') ?? ''

  const ajaxUrl = `https://ratings.fide.com/a_indv_calculation.php?id_number=${id}&rating_period=${period}&t=${rating}`
  const res = await fetchWithTimeout(ajaxUrl, {
    headers: {
      Accept: 'text/html',
      Referer: pageUrl,
      'X-Requested-With': 'XMLHttpRequest',
      ...(cookie ? { Cookie: cookie } : {})
    }
  })
  const body = await res.text()
  return text(body, res.ok ? 200 : 502, 'text/html; charset=utf-8')
}

function normalizeChessResultsPath(path: string): string {
  if (!path.startsWith('/')) return `/${path}`
  return path
}

export interface PlayerTournament {
  tnr: string
  name: string
  playerName: string
  date: string | null
  federation: string | null
  rank: number | null
  rounds: number | null
  players: number | null
}

const ATTR_PATTERNS = {
  name: /\bname\s*=\s*"([^"]*)"/i,
  type: /\btype\s*=\s*"([^"]*)"/i,
  value: /\bvalue\s*=\s*"([^"]*)"/i
} as const

function attrValue(tag: string, name: keyof typeof ATTR_PATTERNS): string | null {
  const match = tag.match(ATTR_PATTERNS[name])
  return match ? decodeEntities(match[1]) : null
}

function numberOrNull(value: string): number | null {
  const digits = value.replace(/[^\d]/g, '')
  if (!digits) return null
  const number = Number(digits)
  return Number.isFinite(number) ? number : null
}

/** Parses the grid returned by Chess-Results' player search form. */
export function parsePlayerTournamentRows(html: string): PlayerTournament[] {
  const byTnr = new Map<string, PlayerTournament>()
  const rowPattern = /<tr[^>]*class="\s*CRg[12]\s*"[^>]*>([\s\S]*?)<\/tr>/gi
  for (const rowMatch of html.matchAll(rowPattern)) {
    const row = rowMatch[1]
    const hrefs = [...row.matchAll(/<a[^>]*href="([^"]*tnr\d+\.aspx[^"]*)"/gi)].map((match) => decodeEntities(match[1]))
    const tournamentHref = hrefs.find((href) => !/art=9/i.test(href)) ?? hrefs[0]
    const tnr = tournamentHref?.match(/tnr(\d+)\.aspx/i)?.[1]
    if (!tnr) continue

    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => stripTags(match[1]))
    if (cells.length < 10) continue

    const date = cells[6]?.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/)
    const federation = cells[4]?.match(/^[A-Za-z]{2,3}$/) ? cells[4].toUpperCase() : null
    const entry: PlayerTournament = {
      tnr,
      name: cells[5] || `Tournament ${tnr}`,
      playerName: cells[0] || '',
      date: date ? `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}` : null,
      federation,
      rank: numberOrNull(cells[7]) || null,
      rounds: numberOrNull(cells[8]),
      players: numberOrNull(cells[9])
    }
    const previous = byTnr.get(tnr)
    if (!previous) {
      byTnr.set(tnr, entry)
    } else if (previous.rank === null && entry.rank !== null) {
      byTnr.set(tnr, { ...previous, rank: entry.rank })
    }
  }
  return [...byTnr.values()].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
}

async function handlePlayerTournaments(url: URL): Promise<Response> {
  const fideId = (url.searchParams.get('fide') ?? '').trim()
  if (!/^\d{4,12}$/.test(fideId)) return json({ error: 'invalid-fide-id' }, 400)

  const searchUrl = 'https://s2.chess-results.com/SpielerSuche.aspx?lan=1&SNode=S0'
  const formResponse = await fetchWithTimeout(searchUrl, { headers: { Accept: 'text/html' } }, 20000)
  if (!formResponse.ok) return json({ error: 'chess-results-form', status: formResponse.status }, 502)
  const formHtml = await formResponse.text()

  const fields = new URLSearchParams()
  for (const tag of formHtml.match(/<input\b[^>]*>/gi) ?? []) {
    const name = attrValue(tag, 'name')
    if (!name) continue
    const type = (attrValue(tag, 'type') ?? 'text').toLowerCase()
    if (type === 'submit' || type === 'button' || type === 'image') continue
    if ((type === 'checkbox' || type === 'radio') && !/\bchecked\b/i.test(tag)) continue
    fields.append(name, attrValue(tag, 'value') ?? '')
  }
  fields.set('ctl00$P1$txt_fideID', fideId)
  fields.set('ctl00$P1$combo_Sort', '2')
  fields.set('ctl00$P1$combo_anzahl_zeilen', '5')
  fields.set('ctl00$P1$cb_suchen', 'Search')

  const response = await fetchWithTimeout(
    searchUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'text/html'
      },
      body: fields.toString()
    },
    30000
  )
  if (!response.ok) return json({ error: 'chess-results-search', status: response.status }, 502)

  return json({ fideId, tournaments: parsePlayerTournamentRows(await response.text()) })
}

async function handleChessResults(request: Request, url: URL): Promise<Response> {
  const path = url.searchParams.get('path')
  if (!path) return json({ error: 'missing-path' }, 400)
  const upstreamUrl = new URL(`https://s2.chess-results.com${normalizeChessResultsPath(path)}`)

  const init: RequestInit = {
    method: request.method === 'POST' ? 'POST' : 'GET',
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/vnd.ms-excel,*/*',
      ...(request.method === 'POST'
        ? { 'Content-Type': request.headers.get('content-type') ?? 'application/x-www-form-urlencoded' }
        : {})
    }
  }
  if (init.method === 'POST') init.body = await request.text()

  const cache = caches.default
  const cacheKey = new Request(`https://rookmark-proxy.internal/cr${upstreamUrl.pathname}${upstreamUrl.search}`, {
    method: 'GET'
  })
  if (init.method === 'GET') {
    const cached = await cache.match(cacheKey)
    if (cached) return withCors(cached)
  }

  const upstream = await fetchWithTimeout(upstreamUrl.toString(), init, 25000)
  if (!upstream.ok) return json({ error: 'upstream', status: upstream.status }, 502)

  const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream'
  const buffer = await upstream.arrayBuffer()
  const response = new Response(buffer, {
    headers: {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=300'
    }
  })
  if (init.method === 'GET') await cache.put(cacheKey, response.clone())
  return response
}

async function handleProxy(url: URL): Promise<Response> {
  const target = url.searchParams.get('url')
  if (!target) return json({ error: 'missing-url' }, 400)
  let parsed: URL
  try {
    parsed = new URL(target)
  } catch {
    return json({ error: 'invalid-url' }, 400)
  }
  if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return json({ error: 'host-not-allowed' }, 403)

  const upstream = await fetchWithTimeout(parsed.toString(), {}, 25000)
  const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream'
  const buffer = await upstream.arrayBuffer()
  return new Response(buffer, {
    status: upstream.status,
    headers: {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=300'
    }
  })
}

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = unknown>(): Promise<T | null>
}

interface D1Database {
  prepare(query: string): D1PreparedStatement
}

interface FideRow {
  id: string
  name: string | null
  federation: string | null
  title: string | null
  birth_year: number | null
  standard: number | null
  rapid: number | null
  blitz: number | null
  updated_at: string
}

function profileFromFideRow(row: FideRow): FideProfile {
  return {
    fideId: row.id,
    name: row.name ?? null,
    federation: row.federation ?? null,
    federationName: null,
    title: row.title ?? null,
    sex: null,
    birthYear: row.birth_year ?? null,
    standard: row.standard ?? null,
    rapid: row.rapid ?? null,
    blitz: row.blitz ?? null,
    standardLabel: row.standard ? String(row.standard) : 'Not rated',
    rapidLabel: row.rapid ? String(row.rapid) : 'Not rated',
    blitzLabel: row.blitz ? String(row.blitz) : 'Not rated',
    source: 'fide-list',
    fetchedAt: row.updated_at
  }
}

interface FideSearchResult {
  fideId: string
  name: string
  federation: string | null
  title: string | null
  birthYear: number | null
  standard: number | null
  rapid: number | null
  blitz: number | null
}

function parseFideSearchHtml(html: string): FideSearchResult[] {
  const results: FideSearchResult[] = []
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []
  for (const row of rows) {
    const fideId = row.match(/href=["']?\/profile\/(\d+)/i)?.[1] ?? row.match(/data-label="FIDEID"[^>]*>\s*(\d+)/i)?.[1]
    if (!fideId) continue
    const name = stripTags(row.match(/class="found_name"[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? '')
    if (!name) continue
    const federation =
      row.match(/\/svg\/([A-Z]{3})\.svg/i)?.[1]?.toUpperCase() ??
      row.match(/\/flags\/([a-z]{2,3})\.svg/i)?.[1]?.toUpperCase() ??
      null
    const titleRaw = stripTags(row.match(/data-label="title"[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? '')
    const birthYear = Number(row.match(/data-label="B-Year"[^>]*>\s*(\d{4})/i)?.[1] ?? '') || null
    const ratings = [...row.matchAll(/data-label="Rtg"[^>]*>\s*([^<]*)</gi)].map((match) => {
      const value = Number(String(match[1] ?? '').replace(/[^\d]/g, ''))
      return Number.isFinite(value) && value > 0 ? value : null
    })
    results.push({
      fideId,
      name,
      federation,
      title: titleRaw && !/^none$/i.test(titleRaw) ? titleRaw : null,
      birthYear,
      standard: ratings[0] ?? null,
      rapid: ratings[1] ?? null,
      blitz: ratings[2] ?? null
    })
    if (results.length >= 100) break
  }
  return results
}

async function fetchFideSearch(name: string): Promise<FideSearchResult[]> {
  const query = name.trim()
  if (query.length < 3) return []
  const target = `https://ratings.fide.com/incl_search_l.php?search=${encodeURIComponent(query)}&simple=1`
  const response = await fetchWithTimeout(target, {
    headers: {
      Referer: 'https://ratings.fide.com/',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'text/html'
    }
  })
  if (!response.ok) throw new Error(`fide-search-http-${response.status}`)
  return parseFideSearchHtml(await response.text())
}

async function handleFideSearch(request: Request, url: URL): Promise<Response> {
  if (request.method === 'POST') {
    let names: string[] = []
    try {
      const payload = (await request.json()) as { names?: unknown }
      if (Array.isArray(payload.names)) {
        names = payload.names
          .map((value) => String(value ?? '').trim())
          .filter((value) => value.length >= 3)
          .slice(0, 20)
      }
    } catch {
      return json({ error: 'invalid-json' }, 400)
    }
    const results = await Promise.all(
      names.map(async (name) => {
        try {
          return { name, results: await fetchFideSearch(name) }
        } catch {
          return { name, results: [] as FideSearchResult[] }
        }
      })
    )
    return json({ results })
  }

  const name = (url.searchParams.get('name') ?? '').trim()
  if (name.length < 3) return json({ results: [] })
  try {
    return json({ results: await fetchFideSearch(name) })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'fide-search-failed'
    return json({ results: [], error: message }, 502)
  }
}

async function handleFidePlayers(request: Request, db?: D1Database): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405)
  if (!db) return json({ error: 'fide-db-unavailable' }, 503)

  let payload: { ids?: unknown }
  try {
    payload = (await request.json()) as { ids?: unknown }
  } catch {
    return json({ error: 'invalid-json' }, 400)
  }
  const ids = Array.isArray(payload.ids)
    ? [
        ...new Set(
          payload.ids.map((value) => String(value ?? '').replace(/\D/g, '')).filter((value) => /^\d{4,12}$/.test(value))
        )
      ].slice(0, 500)
    : []
  if (!ids.length) return json({ players: [] })

  const result = await db
    .prepare(
      `SELECT id, name, federation, title, birth_year, standard, rapid, blitz, updated_at
       FROM fide_players WHERE id IN (SELECT value FROM json_each(?))`
    )
    .bind(JSON.stringify(ids))
    .all<FideRow>()

  return json({ players: (result.results ?? []).map(profileFromFideRow) })
}

interface Env {
  RATE_LIMITER?: RateLimiter
  FIDE_DB?: D1Database
  LIVE_ROOMS?: DurableObjectNamespace
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function generateRoomCode(): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < 8; i += 1) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length]
  }
  return out
}

function normalizeRoomCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[^A-Z2-9]/g, '')
  return /^[A-Z2-9]{8,12}$/.test(code) ? code : null
}

/**
 * Strict burst guard, local to the Worker isolate. The platform limiter is
 * eventually consistent and lets sequential bursts through, so this second layer
 * stops a single client from hammering us in a tight loop. It is best-effort
 * (isolates can be recycled) but costs nothing and never blocks normal syncs.
 */
const burstHits = new Map<string, number[]>()
const BURST_LIMIT = 40
const BURST_WINDOW_MS = 10_000

function isBurstLimited(key: string): boolean {
  const now = Date.now()
  const hits = (burstHits.get(key) ?? []).filter((t) => now - t < BURST_WINDOW_MS)
  if (hits.length >= BURST_LIMIT) {
    burstHits.set(key, hits)
    return true
  }
  hits.push(now)
  burstHits.set(key, hits)
  if (burstHits.size > 5000) {
    for (const [k, v] of burstHits) {
      if (!v.length || now - v[v.length - 1] > BURST_WINDOW_MS) burstHits.delete(k)
    }
  }
  return false
}

export default {
  async fetch(request: Request, env: Env = {}): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } })
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return json({ error: 'method-not-allowed' }, 405)
    }

    const url = new URL(request.url)
    const path = url.pathname.replace(/\/+$/, '') || '/'

    // CORS is not a security boundary, but rejecting unknown browser origins stops
    // other sites from embedding this proxy. Direct scripts are handled by the
    // per-IP rate limiter below.
    const origin = request.headers.get('Origin')
    if (origin && !isAllowedOrigin(origin)) {
      return json({ error: 'origin-not-allowed' }, 403)
    }

    if (path !== '/' && path !== '/health') {
      const bucket = path.startsWith('/fide')
        ? 'fide'
        : path.startsWith('/live')
          ? 'live'
          : path === '/proxy' || path.startsWith('/chess-results')
            ? 'proxy'
            : 'general'
      const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
      const key = `${bucket}:${ip}`

      // Skip HTTP burst limiting on WebSocket upgrades only? No, keep it strict to block spam.
      if (isBurstLimited(key)) return rateLimited(10)

      if (env.RATE_LIMITER) {
        const { success } = await env.RATE_LIMITER.limit({ key })
        if (!success) return rateLimited(60)
      }
    }

    try {
      if (path === '/' || path === '/health') {
        return json({ ok: true, service: 'rookmark-proxy', version: 2 })
      }
      if (path === '/live/rooms' && request.method === 'POST') {
        if (!env.LIVE_ROOMS) return json({ error: 'live-rooms-unavailable' }, 503)
        let body: Record<string, unknown>
        try {
          body = (await request.json()) as Record<string, unknown>
        } catch {
          return json({ error: 'invalid-json' }, 400)
        }
        const roomCode = generateRoomCode()
        const stub = env.LIVE_ROOMS.get(env.LIVE_ROOMS.idFromName(roomCode))
        const res = await stub.fetch('https://live.internal/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, roomCode })
        })
        return withCors(res)
      }
      const liveWsMatch = path.match(/^\/live\/rooms\/([A-Za-z0-9]{8,12})\/ws$/)
      if (liveWsMatch) {
        if (!env.LIVE_ROOMS) return json({ error: 'live-rooms-unavailable' }, 503)
        const roomCode = normalizeRoomCode(liveWsMatch[1])
        if (!roomCode) return json({ error: 'invalid-room-code' }, 400)
        const stub = env.LIVE_ROOMS.get(env.LIVE_ROOMS.idFromName(roomCode))
        const target = new URL(`https://live.internal/ws${url.search}`)
        return stub.fetch(target.toString(), {
          method: 'GET',
          headers: request.headers
        })
      }
      const liveInfoMatch = path.match(/^\/live\/rooms\/([A-Za-z0-9]{8,12})$/)
      if (liveInfoMatch && request.method === 'GET') {
        if (!env.LIVE_ROOMS) return json({ error: 'live-rooms-unavailable' }, 503)
        const roomCode = normalizeRoomCode(liveInfoMatch[1])
        if (!roomCode) return json({ error: 'invalid-room-code' }, 400)
        const stub = env.LIVE_ROOMS.get(env.LIVE_ROOMS.idFromName(roomCode))
        const res = await stub.fetch(`https://live.internal/info?code=${encodeURIComponent(roomCode)}`)
        return withCors(res)
      }
      if (path === '/fide/search') {
        return await handleFideSearch(request, url)
      }
      if (path === '/fide/players') {
        return await handleFidePlayers(request, env.FIDE_DB)
      }
      if (path === '/fide/player') {
        return await handleFideProfile(
          url.searchParams.get('id') ?? '',
          url.searchParams.get('debug') === '1',
          env.FIDE_DB
        )
      }
      const fidePlayer = path.match(/^\/fide\/player\/(\d{4,12})$/)
      if (fidePlayer) {
        return await handleFideProfile(fidePlayer[1], url.searchParams.get('debug') === '1', env.FIDE_DB)
      }
      if (path === '/fide/calculations') return await handleFideCalculations(url)
      if (path === '/chess-results/player-tournaments') return await handlePlayerTournaments(url)
      if (path === '/chess-results') return await handleChessResults(request, url)
      if (path === '/proxy') return await handleProxy(url)
      return json({ error: 'not-found' }, 404)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown'
      return json({ error: 'worker-exception', message }, 500)
    }
  }
}
