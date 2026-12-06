import { ROOKMARK_PROXY_BASE } from './fide'

export interface ChessResultsTournamentSummary {
  tnr: string
  name: string
  playerName: string
  date: string | null
  federation: string | null
  rank: number | null
  rounds: number | null
  players: number | null
}

interface PlayerTournamentsResponse {
  fideId?: string
  tournaments?: ChessResultsTournamentSummary[]
}

export function chessResultsTournamentSourceKey(tnr: string): string {
  return `chess-results-tnr-${tnr}`
}

export function chessResultsTournamentSourceUrl(tnr: string): string {
  return `https://chess-results.com/tnr${tnr}.aspx?lan=1`
}

/** Tournament history published by Chess-Results for one FIDE ID. */
export async function fetchChessResultsTournamentsByFideId(
  fideId: string,
  signal?: AbortSignal
): Promise<ChessResultsTournamentSummary[]> {
  const response = await fetch(
    `${ROOKMARK_PROXY_BASE}/chess-results/player-tournaments?fide=${encodeURIComponent(fideId)}`,
    {
      signal: signal ?? AbortSignal.timeout(30000),
      headers: { Accept: 'application/json' }
    }
  )
  if (!response.ok) throw new Error(`chess-results-tournaments-http-${response.status}`)
  const data = (await response.json()) as PlayerTournamentsResponse
  return Array.isArray(data.tournaments) ? data.tournaments : []
}

/** Final-ranking Excel export for one tournament, ready for the spreadsheet parser. */
export async function fetchChessResultsTournamentExport(
  tnr: string,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  if (!/^\d+$/.test(tnr)) throw new Error('invalid-tnr')
  const path = `/tnr${tnr}.aspx?lan=1&zeilen=0&turdet=YES&flag=30&prt=4&excel=2010`
  const response = await fetch(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(path)}`,
    {
      signal: signal ?? AbortSignal.timeout(45000),
      headers: {
        Accept:
          'application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      }
    }
  )
  if (!response.ok) throw new Error(`chess-results-export-http-${response.status}`)
  return response.arrayBuffer()
}
