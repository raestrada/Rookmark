import type { GameTimeControl, GameTimeControlFilter } from '../types'

export interface TimeControlInput {
  pgn: string
  event?: string | null
  site?: string | null
}

function extractTag(pgn: string, tag: string): string | null {
  const match = pgn.match(new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`, 'i'))
  return match?.[1]?.trim() || null
}

function parseTimeControlValue(raw: string, site: string | null): number | null {
  const value = raw.trim()
  if (!value || value === '-' || value === '?') return null

  const lower = value.toLowerCase()
  if (/\bstandard\b|\bcl[áa]sic[oa]\b/.test(lower)) return 120
  if (/\bblitz\b/.test(lower)) return 5
  if (/\brapid\b|\br[áa]pid/.test(lower)) return 15

  const plusIdx = value.indexOf('+')
  const basePart = plusIdx >= 0 ? value.slice(0, plusIdx) : value
  const incPart = plusIdx >= 0 ? value.slice(plusIdx + 1) : ''

  const numbersIn = (text: string): number[] =>
    [...text.matchAll(/\d+(?:[.,]\d+)?/g)]
      .map((match) => Number(match[0].replace(',', '.')))
      .filter((n) => Number.isFinite(n) && n > 0)

  const baseNumbers = numbersIn(basePart)
  const incNumbers = numbersIn(incPart)
  if (!baseNumbers.length) return null

  // Multi-stage controls (e.g. 40/7200:1800+30) are expressed in seconds.
  const isMultiStage = /[/:]/.test(value)
  const mentionsMinutes = /minut|minuto/.test(lower)
  // Lichess user games put seconds in TimeControl; broadcast/Chess-Results PGNs
  // overwhelmingly use minutes for short bases like 60+30 or 10+5.
  const lichessUserGame = /lichess\.org\/(?!broadcast)/i.test(site ?? '')
  const base = baseNumbers.reduce((sum, n) => sum + n, 0)
  const incrementSeconds = incNumbers[0] ?? 0

  let baseMinutes: number
  if (isMultiStage || (!mentionsMinutes && base >= 300) || (!mentionsMinutes && lichessUserGame && base < 300)) {
    baseMinutes = base / 60
  } else {
    baseMinutes = base
  }
  return baseMinutes + incrementSeconds
}

function fromKeywords(input: TimeControlInput): GameTimeControl | null {
  const haystack = `${input.event ?? ''} ${input.site ?? ''}`.toLowerCase()
  if (/\bblitz\b/.test(haystack)) return 'blitz'
  if (/\brapid\b|\br[áa]pid[ao]?s?\b/.test(haystack)) return 'rapid'
  if (/\bstandard\b|\bcl[áa]sic[oa]\b/.test(haystack)) return 'standard'
  return null
}

/**
 * Classifies a stored PGN as standard, rapid or blitz.
 *
 * Priority: the PGN [TimeControl] header, then event/site keywords, then
 * standard as the safe default requested by the product.
 */
export function classifyGameTimeControl(input: TimeControlInput): GameTimeControl {
  const header = extractTag(input.pgn, 'TimeControl')
  if (header) {
    const totalMinutes = parseTimeControlValue(header, input.site ?? null)
    if (totalMinutes !== null) {
      if (totalMinutes <= 10) return 'blitz'
      if (totalMinutes < 60) return 'rapid'
      return 'standard'
    }
  }
  return fromKeywords(input) ?? 'standard'
}

export function filterGamesByTimeControl<T extends { timeControl?: GameTimeControl }>(
  games: T[],
  filter: GameTimeControlFilter
): T[] {
  if (filter === 'all') return games
  return games.filter((game) => (game.timeControl ?? 'standard') === filter)
}
