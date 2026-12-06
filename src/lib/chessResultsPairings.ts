import * as XLSX from 'xlsx'
import type { ParsedPairing } from '../types'
import { cleanText, parseFloatOrNull, parseIntOrNull } from './utils'

export interface ChessResultsPairingsResult {
  round: number
  dateText: string | null
  pairings: ParsedPairing[]
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

function normalizeResult(raw: string | null): string {
  const compact = (raw ?? '').replace(/\s+/g, '')
  if (!compact) return '*'
  if (compact === '1-0' || compact === '+--' || compact === '+-') return '1-0'
  if (compact === '0-1' || compact === '--+' || compact === '-+') return '0-1'
  if (compact === '½-½' || compact === '0.5-0.5' || compact === '1/2-1/2') return '1/2-1/2'
  return '*'
}

function titleOrNull(value: unknown): string | null {
  const title = cleanText(value)?.toUpperCase().replace(/[^A-Z]/g, '')
  return title && title.length <= 4 ? title : null
}

/**
 * Reads a Chess-Results "Pairings/Results" Excel export. It includes the board,
 * both players, ratings, points and the result, but not the moves.
 */
export function parseChessResultsPairings(
  buffer: ArrayBuffer,
  fallbackRound: number
): ChessResultsPairingsResult {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  let round = fallbackRound
  let dateText: string | null = null
  const pairings: ParsedPairing[] = []

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: null,
      raw: true,
      blankrows: false
    })

    let headerIndex = -1
    let whiteIndex = -1
    let blackIndex = -1
    let resultIndex = -1
    for (let index = 0; index < Math.min(rows.length, 40); index += 1) {
      const headers = rows[index].map(normalizeHeader)
      const white = headers.findIndex((cell) => ['white', 'blancas', 'blanc', 'weiss'].includes(cell))
      const black = headers.findIndex((cell) => ['black', 'negras', 'noir', 'schwarz'].includes(cell))
      const result = headers.findIndex((cell) =>
        ['result', 'resultado', 'resultat', 'ergebnis'].includes(cell)
      )
      if (white >= 0 && black >= 0 && result >= 0) {
        headerIndex = index
        whiteIndex = white
        blackIndex = black
        resultIndex = result
        break
      }
    }
    if (headerIndex < 0) continue

    for (const row of rows.slice(0, headerIndex + 1)) {
      const text = row.map((cell) => String(cell ?? '')).join(' ')
      const roundMatch = text.match(/(?:Round|Ronda)\s+(\d+)(?:\s+on\s+(\d{4})[/-](\d{1,2})[/-](\d{1,2}))?/i)
      if (roundMatch) {
        round = Number(roundMatch[1])
        if (roundMatch[2]) {
          dateText = `${roundMatch[2]}-${roundMatch[3].padStart(2, '0')}-${roundMatch[4].padStart(2, '0')}`
        }
      }
    }

    for (const row of rows.slice(headerIndex + 1)) {
      const whiteName = cleanText(row[whiteIndex])
      const blackName = cleanText(row[blackIndex])
      const result = normalizeResult(cleanText(row[resultIndex]))
      if (!whiteName || !blackName || result === '*') continue
      pairings.push({
        round,
        board: parseIntOrNull(row[0]),
        whiteName,
        blackName,
        whiteTitle: titleOrNull(row[whiteIndex - 1]),
        blackTitle: titleOrNull(row[blackIndex - 1]),
        whiteRating: parseIntOrNull(row[whiteIndex + 1]),
        blackRating: parseIntOrNull(row[blackIndex + 1]),
        whitePoints: parseFloatOrNull(row[whiteIndex + 2]),
        blackPoints: parseFloatOrNull(row[resultIndex + 1]),
        result
      })
    }

    if (pairings.length) break
  }

  return { round, dateText, pairings }
}
