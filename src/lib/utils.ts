export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

export function normalizeName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Extracts a PGN header value by tag name without building a dynamic RegExp.
 * Header tags are case-insensitive and values are returned trimmed.
 */
export function extractPgnTag(pgn: string, tag: string): string | null {
  const wanted = `[${tag.toLowerCase()}`
  for (const rawLine of pgn.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line.toLowerCase().startsWith(wanted)) continue
    const rest = line.slice(wanted.length).trimStart()
    if (!rest.startsWith('"')) continue
    const end = rest.indexOf('"', 1)
    if (end < 1) continue
    if (
      !rest
        .slice(end + 1)
        .trimStart()
        .startsWith(']')
    )
      continue
    return rest.slice(1, end).trim() || null
  }
  return null
}

/**
 * Club names exported by Chess-Results are sometimes truncated ("... de S").
 * This keeps accent/case variants together without merging genuinely different
 * clubs.
 */
export function normalizeClubName(value: string): string {
  return normalizeName(value)
    .replace(/\bde s\b/g, ' ')
    .replace(/\s+\b(?:de|s)\b\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function hashString(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

export function playerId(
  fideId: string | null,
  name: string,
  federation: string | null,
  birthYear: number | null
): string {
  if (fideId) return `fide-${fideId}`
  return `local-${hashString(`${normalizeName(name)}|${federation ?? ''}|${birthYear ?? ''}`)}`
}

export function parseIntOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  const match = String(value).replace(/\s/g, '').match(/-?\d+/)
  if (!match) return null
  const parsed = Number(match[0])
  return Number.isFinite(parsed) ? parsed : null
}

export function parseFloatOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  let text = String(value).trim().replace(/\s/g, '')
  if (!text) return null
  text = text.replace('½', '.5').replace(/^\./, '0.').replace(',', '.')
  const match = text.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const parsed = Number(match[0])
  return Number.isFinite(parsed) ? parsed : null
}

export function cleanText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const text = String(value).replace(/\s+/g, ' ').trim()
  return text || null
}

export function extractYear(value: unknown): number | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getUTCFullYear()
  if (typeof value === 'number' && value > 1800 && value < 2200) return Math.trunc(value)
  const match = String(value ?? '').match(/\b(18|19|20|21)\d{2}\b/)
  return match ? Number(match[0]) : null
}

export function formatScore(points: number | null): string {
  if (points === null) return '—'
  return Number.isInteger(points) ? String(points) : points.toFixed(1).replace('.0', '').replace('.5', '½')
}

export function formatDate(value: string | null, locale: string): string {
  if (!value) return '—'
  const formatter = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' })
  const parts = value.split(/\s+to\s+/i)
  if (parts.length === 2 && /^\d{4}-\d{2}-\d{2}$/.test(parts[0]) && /^\d{4}-\d{2}-\d{2}$/.test(parts[1])) {
    const start = new Date(`${parts[0]}T12:00:00`)
    const end = new Date(`${parts[1]}T12:00:00`)
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      return `${formatter.format(start)} – ${formatter.format(end)}`
    }
  }
  const year = value.match(/\b(18|19|20|21)\d{2}\b/)?.[0]
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : null
  if (!date || Number.isNaN(date.getTime())) return year ?? value
  return formatter.format(date)
}

export function formatNumber(value: number | null, locale: string): string {
  if (value === null) return '—'
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  return `${minutes} min ${rest} s`
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value?.trim()) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}
