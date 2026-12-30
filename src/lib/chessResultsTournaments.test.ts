import { describe, expect, it, vi } from 'vitest'
import {
  chessResultsTournamentSourceKey,
  chessResultsTournamentSourceUrl,
  fetchChessResultsTournamentExport
} from './chessResultsTournaments'

describe('chess-results tournament helpers', () => {
  it('uses the tournament number as the stable source key', () => {
    expect(chessResultsTournamentSourceKey('1550764')).toBe('chess-results-tnr-1550764')
  })

  it('builds the public tournament URL', () => {
    expect(chessResultsTournamentSourceUrl('1550764')).toBe('https://chess-results.com/tnr1550764.aspx?lan=1')
  })

  it('requests the complete player list instead of Chess-Results 150-row default', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request) => new Response(new ArrayBuffer(0)))
    vi.stubGlobal('fetch', fetchMock)
    await fetchChessResultsTournamentExport('1487544')
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.searchParams.get('path')).toContain('zeilen=99999')
    vi.unstubAllGlobals()
  })
})
