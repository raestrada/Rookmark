import { describe, expect, it, vi } from 'vitest'
import * as XLSX from 'xlsx'
import {
  chessResultsTnrFromTournament,
  fetchChessResultsWithRetry,
  updateTournamentFromChessResults
} from './tournamentUpdates'

describe('chessResultsTnrFromTournament', () => {
  it('reads the tournament number from the source key', () => {
    expect(chessResultsTnrFromTournament({ sourceKey: 'chess-results-tnr-1487544', sourceUrl: null })).toBe('1487544')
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

function workbookBuffer(rows: unknown[][]): ArrayBuffer {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Sheet1')
  return XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}

function startBuffer(): ArrayBuffer {
  return workbookBuffer([
    ['From the Tournament-Database of Chess-Results https://chess-results.com'],
    ['Demo 2027'],
    ['Number of rounds : 1'],
    ['Last update 19.12.2026 01:42:59'],
    ['Starting rank'],
    ['No.', null, null, 'Name', 'FideID', 'FED', 'Rtg'],
    [1, null, null, 'Player One', '1234567', 'CHI', 1800],
    [2, null, null, 'Player Two', '7654321', 'CHI', 1700]
  ])
}

function rankingBuffer(round: number, points: number): ArrayBuffer {
  return workbookBuffer([
    ['From the Tournament-Database of Chess-Results https://chess-results.com'],
    ['Demo 2027'],
    ['Number of rounds : 1'],
    ['Last update 19.12.2026 01:42:59'],
    [`Rank after Round ${round}`],
    ['Rk.', 'SNo', null, null, 'Name', 'FED', 'Rtg', 'Pts. '],
    [1, 1, null, null, 'Player One', 'CHI', 1800, points]
  ])
}

function pairingsBuffer(result: string | null): ArrayBuffer {
  return workbookBuffer([
    ['From the Tournament-Database of Chess-Results https://chess-results.com'],
    ['Demo 2027'],
    ['Emparejamientos/Resultados'],
    ['1. Ronda el 2026/12/19 a las 14:30'],
    ['M.', 'No.', null, null, 'White', 'Elo', 'Pts.', 'Resultado', 'Pts.', null, 'Black', 'Elo', null, 'No.'],
    [1, 1, null, null, 'Player One', '1800', 0, result, 0, null, 'Player Two', '1700', null, 2]
  ])
}

function createStore() {
  const imported: Array<{ round: number; players: number }> = []
  const pruned: Array<{ rounds: number[]; pairingRounds: number[] }> = []
  const savedPairings: number[] = []
  const store = {
    async importTournament(parsed: { players: unknown[] }, options: { round?: number | null }) {
      imported.push({ round: options.round ?? -1, players: parsed.players.length })
      return 'trn-demo'
    },
    async saveTournamentPairings(_tournamentId: string, round: number) {
      savedPairings.push(round)
      return 1
    },
    async pruneTournamentSnapshots(_tournamentId: string, rounds: number[], pairingRounds: number[] = []) {
      pruned.push({ rounds, pairingRounds })
      return true
    }
  }
  return { store, imported, pruned, savedPairings }
}

function tournament() {
  return {
    id: 'trn-demo',
    name: 'Demo 2027',
    sourceKey: 'chess-results-tnr-1508016',
    sourceUrl: null,
    dateText: '2026-12-19',
    totalRounds: 1,
    playersCount: 2,
    federation: 'CHI'
  }
}

function stubChessResultsFetch(result: string | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const path = new URL(String(input)).searchParams.get('path') ?? ''
      if (path.includes('art=2')) return new Response(pairingsBuffer(result))
      if (path.includes('art=1')) return new Response(rankingBuffer(1, result ? 1 : 0))
      return new Response(startBuffer())
    })
  )
}

describe('updateTournamentFromChessResults', () => {
  it('ignores ranking exports whose pairings have no completed games and prunes stale rounds', async () => {
    stubChessResultsFetch(null)
    const { store, imported, pruned, savedPairings } = createStore()
    const result = await updateTournamentFromChessResults(store, tournament())
    expect(result.snapshots).toBe(1)
    expect(result.skipped).toBe(1)
    expect(imported.every((entry) => entry.round === 0)).toBe(true)
    expect(savedPairings).toEqual([1])
    expect(pruned).toContainEqual({ rounds: [1], pairingRounds: [] })
    vi.unstubAllGlobals()
  })

  it('imports ranking exports once the round pairings contain completed games', async () => {
    stubChessResultsFetch('1-0')
    const { store, imported, pruned, savedPairings } = createStore()
    const result = await updateTournamentFromChessResults(store, tournament())
    expect(result.snapshots).toBe(2)
    expect(imported.map((entry) => entry.round)).toEqual([0, 1])
    expect(savedPairings).toEqual([1])
    expect(pruned).toHaveLength(0)
    vi.unstubAllGlobals()
  })

  it('downloads every snapshot and pairing row without the 150-row truncation', async () => {
    const paths: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const path = new URL(String(input)).searchParams.get('path') ?? ''
        paths.push(path)
        if (path.includes('art=2')) return new Response(pairingsBuffer('1-0'))
        if (path.includes('art=1')) return new Response(rankingBuffer(1, 1))
        return new Response(startBuffer())
      })
    )
    const { store } = createStore()
    await updateTournamentFromChessResults(store, tournament())
    expect(paths.length).toBeGreaterThan(0)
    expect(paths.every((path) => path.includes('zeilen=99999'))).toBe(true)
    vi.unstubAllGlobals()
  })

  it('retries transient proxy 502/503 responses', async () => {
    let calls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1
        if (calls === 1) return new Response('{"error":"upstream","status":503}', { status: 502 })
        return new Response('ok', { status: 200 })
      })
    )
    const response = await fetchChessResultsWithRetry(
      'https://example.test/chess-results',
      {},
      undefined,
      'chess-results-round',
      2
    )
    expect(response.status).toBe(200)
    expect(calls).toBe(2)
    vi.unstubAllGlobals()
  })
})
