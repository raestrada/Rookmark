import { describe, expect, it } from 'vitest'
import { chessResultsTournamentSourceKey, chessResultsTournamentSourceUrl } from './chessResultsTournaments'

describe('chess-results tournament helpers', () => {
  it('uses the tournament number as the stable source key', () => {
    expect(chessResultsTournamentSourceKey('1550764')).toBe('chess-results-tnr-1550764')
  })

  it('builds the public tournament URL', () => {
    expect(chessResultsTournamentSourceUrl('1550764')).toBe(
      'https://chess-results.com/tnr1550764.aspx?lan=1'
    )
  })
})
