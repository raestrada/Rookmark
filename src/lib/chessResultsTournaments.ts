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

function requestSignal(signal?: AbortSignal, timeoutMs = 45000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504])

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
  label: string,
  timeoutMs: number,
  maxAttempts = 3
): Promise<Response> {
  let lastError: unknown = new Error(`${label}-fetch-failed`)
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    signal?.throwIfAborted()
    try {
      const response = await fetch(url, {
        ...init,
        signal: requestSignal(signal, timeoutMs)
      })
      if (response.ok) return response
      const error = new Error(`${label}-http-${response.status}`)
      if (!RETRYABLE_STATUSES.has(response.status) || attempt === maxAttempts - 1) {
        throw error
      }
      lastError = error
    } catch (reason) {
      if (signal?.aborted || (reason as Error)?.name === 'AbortError') throw reason
      if (reason instanceof Error && reason.message.startsWith(`${label}-http-`)) throw reason
      lastError = reason
      if (attempt === maxAttempts - 1) throw reason
    }
    await new Promise((resolve) => setTimeout(resolve, 650 * (attempt + 1)))
  }
  throw lastError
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
  const response = await fetchWithRetry(
    `${ROOKMARK_PROXY_BASE}/chess-results/player-tournaments?fide=${encodeURIComponent(fideId)}`,
    { headers: { Accept: 'application/json' } },
    signal,
    'chess-results-tournaments',
    30000
  )
  const data = (await response.json()) as PlayerTournamentsResponse
  return Array.isArray(data.tournaments) ? data.tournaments : []
}

/**
 * Chess-Results treats `zeilen=0` as its default 150-row page, so large
 * tournaments get truncated. 99999 is the value used by its "Show complete
 * list" link and returns every registered player.
 */
const CHESS_RESULTS_ALL_ROWS = '99999'

/** Final-ranking Excel export for one tournament, ready for the spreadsheet parser. */
export async function fetchChessResultsTournamentExport(tnr: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (!/^\d+$/.test(tnr)) throw new Error('invalid-tnr')
  const path = `/tnr${tnr}.aspx?lan=1&zeilen=${CHESS_RESULTS_ALL_ROWS}&turdet=YES&flag=30&prt=4&excel=2010`
  const response = await fetchWithRetry(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(path)}`,
    {
      headers: {
        Accept: 'application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      }
    },
    signal,
    'chess-results-export',
    45000
  )
  return response.arrayBuffer()
}
