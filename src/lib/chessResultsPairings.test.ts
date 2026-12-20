import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { parseChessResultsPairings } from './chessResultsPairings'

function workbookBuffer(rows: unknown[][]): ArrayBuffer {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Pairings')
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })
  return bytes as ArrayBuffer
}

describe('parseChessResultsPairings', () => {
  it('parses boards, players, ratings, points and results', () => {
    const buffer = workbookBuffer([
      ['From the Tournament-Database of Chess-Results https://chess-results.com'],
      ['Test Open'],
      ['Round 3 on 2026/07/15 at 10:00'],
      ['Bo.', 'No.', null, null, 'White', 'Rtg', 'Pts.', 'Result', 'Pts.', null, 'Black', 'Rtg', null, 'No.'],
      [1, 1, '   ', 'IM', 'Player A', '2466', 2, '1 - 0', 1.5, null, 'Player B', '1825', '   ', 37],
      [2, 38, '   ', null, 'Player C', '1816', 1, '½ - ½', 1, 'GM', 'Player D', '2447', '   ', 2]
    ])

    const result = parseChessResultsPairings(buffer, 1)

    expect(result.round).toBe(3)
    expect(result.dateText).toBe('2026-07-15')
    expect(result.pairings).toHaveLength(2)
    expect(result.pairings[0]).toMatchObject({
      board: 1,
      whiteName: 'Player A',
      blackName: 'Player B',
      whiteTitle: 'IM',
      whiteRating: 2466,
      blackRating: 1825,
      whitePoints: 2,
      blackPoints: 1.5,
      result: '1-0'
    })
    expect(result.pairings[1].result).toBe('1/2-1/2')
  })

  it('keeps scheduled boards without results as pending and normalizes forfeits', () => {
    const buffer = workbookBuffer([
      ['Round 1'],
      ['Bo.', 'White', 'Result', 'Black'],
      [1, 'Player A', '+ - -', 'Player B'],
      [2, 'Player C', '- - +', 'Player D'],
      [3, 'Player E', '', 'Player F']
    ])

    const result = parseChessResultsPairings(buffer, 1)

    expect(result.pairings.map((pairing) => pairing.result)).toEqual(['1-0', '0-1', '*'])
    expect(result.pairings[2]).toMatchObject({
      whiteName: 'Player E',
      blackName: 'Player F',
      result: '*'
    })
  })
})
