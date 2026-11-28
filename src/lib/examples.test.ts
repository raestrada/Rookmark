import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSpreadsheetBuffer } from './spreadsheet'

function fixtureBuffer(name: string): ArrayBuffer {
  const bytes = fs.readFileSync(path.resolve(process.cwd(), 'examples', name))
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

describe('real Chess-Results details export', () => {
  it('recognizes the metadata-only workbook instead of calling it an unrelated spreadsheet', () => {
    const parsed = parseSpreadsheetBuffer(fixtureBuffer('chessResultsList_init.xlsx'))

    expect(parsed.players).toHaveLength(0)
    expect(parsed.isChessResults).toBe(true)
    expect(parsed.detectedName).toBe('Circuito Internacional Femenino 2026 She Plays')
    expect(parsed.federation).toBe('CHI')
    expect(parsed.dateText).toBe('2026-11-04 to 2026-11-07')
    expect(parsed.sourceUrl).toContain('chess-results.com/tnr1473542.aspx')
  })
})
