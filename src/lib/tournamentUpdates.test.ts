import { describe, expect, it } from 'vitest'
import { chessResultsTnrFromTournament } from './tournamentUpdates'

describe('chessResultsTnrFromTournament', () => {
  it('reads the tournament number from the source key', () => {
    expect(
      chessResultsTnrFromTournament({ sourceKey: 'chess-results-tnr-1487544', sourceUrl: null })
    ).toBe('1487544')
  })

  it('falls back to the source URL', () => {
    expect(
      chessResultsTnrFromTournament({
        sourceKey: null,
        sourceUrl: 'https://chess-results.com/tnr1550764.aspx?lan=1'
      })
    ).toBe('1550764')
  })

  it('returns null for tournaments without a Chess-Results identity', () => {
    expect(chessResultsTnrFromTournament({ sourceKey: 'name:local', sourceUrl: null })).toBeNull()
  })
})
