import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { parseSpreadsheetBuffer } from './spreadsheet'

function workbookBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const workbook = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name)
  }
  const output = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  return output
}

describe('parseSpreadsheetBuffer', () => {
  it('merges a Spanish ranking sheet with a starting list and fills missing fields', () => {
    const buffer = workbookBuffer({
      Clasificación: [
        ['Rk.', 'Nombre', 'Rtg', 'FED', 'Pts.'],
        [1, 'Lucía Valdés', 2440, 'ESP', '7,5'],
        [2, 'Mateus Ferreira', 2590, 'BRA', 7]
      ],
      'Ranking inicial': [
        ['No.', 'Name', 'FideID', 'RtgI', 'RtgN', 'Brth'],
        [1, 'Lucía Valdés', '99999999', 2440, 2360, 2001],
        [2, 'Mateus Ferreira', '99999998', 2590, 2510, 1998]
      ]
    })

    const parsed = parseSpreadsheetBuffer(buffer, { name: 'Demo Open' })
    expect(parsed.players).toHaveLength(2)
    expect(parsed.federation).toBe('ESP')
    const lucia = parsed.players[0]
    expect(lucia.name).toBe('Lucía Valdés')
    expect(lucia.fideId).toBe('99999999')
    expect(lucia.fideRating).toBe(2440)
    expect(lucia.nationalRating).toBe(2360)
    expect(lucia.birthYear).toBe(2001)
    expect(lucia.points).toBe(7.5)
    expect(lucia.rank).toBe(1)
  })

  it('recognizes English aliases and ignores non-player sheets', () => {
    const buffer = workbookBuffer({
      Info: [['Tournament'], ['Demo Open']],
      Players: [
        ['Rank', 'Name', 'FIDE ID', 'FIDE Elo', 'National Elo', 'Birth year', 'Club / city', 'Points'],
        [1, 'Demo Player', '1234567', 2300, 2200, 2005, 'Demo Club', 6.5]
      ]
    })
    const parsed = parseSpreadsheetBuffer(buffer, { name: 'English Open' })
    expect(parsed.players).toHaveLength(1)
    expect(parsed.players[0]).toMatchObject({
      name: 'Demo Player',
      fideId: '1234567',
      fideRating: 2300,
      nationalRating: 2200,
      birthYear: 2005,
      club: 'Demo Club',
      points: 6.5
    })
  })

  it('returns no players for an unrelated spreadsheet', () => {
    const buffer = workbookBuffer({ Sheet1: [['foo', 'bar'], [1, 2]] })
    expect(parseSpreadsheetBuffer(buffer).players).toHaveLength(0)
  })

  it('reads Chess-Results starting lists where the title column has no header', () => {
    const buffer = workbookBuffer({
      Sheet1: [
        ['From the Tournament-Database of Chess-Results https://chess-results.com'],
        ['Torneo Demo'],
        ['Starting rank'],
        ['No.', null, 'Name', 'FideID', 'FED', 'Rtg', 'Club/City'],
        [1, 'IM', 'PEREZ DEMO, Matias', '1234567', 'CHI', 2230, 'Club Demo']
      ]
    })
    const parsed = parseSpreadsheetBuffer(buffer)
    expect(parsed.players[0]).toMatchObject({
      name: 'PEREZ DEMO, Matias',
      title: 'IM',
      fideId: '1234567',
      federation: 'CHI',
      ratingUsed: 2230,
      club: 'Club Demo',
      rank: 1
    })
    expect(parsed.round).toBe(0)
    expect(parsed.isFinal).toBe(false)
    expect(parsed.snapshotType).toBe('starting')
  })

  it('recognizes a non-final round snapshot and last update', () => {
    const buffer = workbookBuffer({
      Sheet1: [
        ['From the Tournament-Database of Chess-Results https://chess-results.com'],
        ['Torneo Demo'],
        ['Last update 07.11.2026 18:00:30'],
        ['Ranking list after 3 Rounds'],
        ['Rk.', 'Name', 'FED', 'Rtg', 'Pts.'],
        [1, 'PEREZ DEMO, Matias', 'CHI', 2230, 3]
      ]
    })
    const parsed = parseSpreadsheetBuffer(buffer)
    expect(parsed.players).toHaveLength(1)
    expect(parsed.round).toBe(3)
    expect(parsed.isFinal).toBe(false)
    expect(parsed.lastSourceUpdate).toBe('07.11.2026 18:00:30')
  })

  it('recognizes a final ranking snapshot', () => {
    const buffer = workbookBuffer({
      Sheet1: [
        ['From the Tournament-Database of Chess-Results https://chess-results.com'],
        ['Torneo Demo'],
        ['Last update 07.11.2026 18:00:30'],
        ['Final Ranking after 7 Rounds'],
        ['Rk.', 'Name', 'FED', 'Rtg', 'Pts.'],
        [1, 'PEREZ DEMO, Matias', 'CHI', 2230, 6]
      ]
    })
    const parsed = parseSpreadsheetBuffer(buffer)
    expect(parsed.round).toBe(7)
    expect(parsed.totalRounds).toBe(7)
    expect(parsed.isFinal).toBe(true)
    expect(parsed.snapshotType).toBe('final')
  })

  it('does not merge two different players who share a name', () => {
    const buffer = workbookBuffer({
      Players: [
        ['No.', 'Name', 'FideID', 'FED', 'RtgI'],
        [1, 'Alex Demo', '1111111', 'ESP', 2200],
        [2, 'Alex Demo', '2222222', 'ESP', 2100]
      ]
    })
    expect(parseSpreadsheetBuffer(buffer).players).toHaveLength(2)
  })
})
