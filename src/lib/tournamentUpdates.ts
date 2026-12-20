import type { ParsedPairing, ParsedTournament, Tournament } from '../types'
import { ROOKMARK_PROXY_BASE } from './fide'
import {
  chessResultsTournamentSourceKey,
  chessResultsTournamentSourceUrl
} from './chessResultsTournaments'
import { resolveChessResultsTnr } from './chessResultsTournamentSearch'

export interface TournamentUpdateStore {
  importTournament(
    parsed: ParsedTournament,
    options: {
      name: string
      sourceUrl?: string
      dateText?: string
      filename?: string
      sourceKey?: string
      round?: number | null
      totalRounds?: number | null
      isFinal?: boolean
      lastSourceUpdate?: string | null
      snapshotType?: string | null
    }
  ): Promise<string>
  saveTournamentPairings(
    tournamentId: string,
    round: number,
    pairings: ParsedPairing[]
  ): Promise<number>
  pruneTournamentSnapshots?(
    tournamentId: string,
    removeRounds: number[],
    removePairingRounds?: number[]
  ): Promise<boolean>
}

export interface TournamentUpdateProgress {
  round: number
  totalRounds: number
  snapshots: number
  pairings: number
}

export interface TournamentUpdateResult {
  tnr: string
  totalRounds: number
  snapshots: number
  pairings: number
  skipped: number
  errors: string[]
}

type UpdateTournament = Pick<
  Tournament,
  'id' | 'name' | 'sourceKey' | 'sourceUrl' | 'dateText' | 'totalRounds' | 'playersCount' | 'federation'
>

function requestSignal(signal?: AbortSignal, timeoutMs = 45000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const RETRYABLE_PROXY_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504])

export async function fetchChessResultsWithRetry(
  url: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
  label: string,
  maxAttempts = 3
): Promise<Response> {
  let lastError: unknown = new Error(`${label}-fetch-failed`)
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    signal?.throwIfAborted()
    try {
      const response = await fetch(url, {
        ...init,
        signal: requestSignal(signal)
      })
      if (response.ok) return response
      const error = new Error(`${label}-http-${response.status}`)
      if (!RETRYABLE_PROXY_STATUSES.has(response.status) || attempt === maxAttempts - 1) {
        throw error
      }
      lastError = error
    } catch (reason) {
      if (signal?.aborted || (reason as Error)?.name === 'AbortError') throw reason
      if (reason instanceof Error && reason.message.startsWith(`${label}-http-`)) throw reason
      lastError = reason
      if (attempt === maxAttempts - 1) throw reason
    }
    await pause(650 * (attempt + 1))
  }
  throw lastError
}

/** Extracts the Chess-Results tournament number from an imported tournament. */
export function chessResultsTnrFromTournament(
  tournament: Pick<Tournament, 'sourceKey' | 'sourceUrl'>
): string | null {
  const match =
    tournament.sourceKey?.match(/chess-results-tnr-(\d+)/i) ??
    tournament.sourceUrl?.match(/tnr(\d+)\.aspx/i)
  return match?.[1] ?? null
}

async function fetchSnapshot(
  tnr: string,
  art: number,
  round: number | null,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const params = new URLSearchParams({
    lan: '1',
    zeilen: '0',
    turdet: 'YES',
    flag: '30',
    prt: '4',
    excel: '2010'
  })
  params.set('art', String(art))
  if (round !== null) params.set('rd', String(round))
  const path = `/tnr${tnr}.aspx?${params.toString()}`
  const response = await fetchChessResultsWithRetry(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(path)}`,
    {
      headers: {
        Accept:
          'application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      }
    },
    signal,
    'chess-results-round'
  )
  return response.arrayBuffer()
}

async function fetchPairings(
  tnr: string,
  round: number,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const params = new URLSearchParams({
    lan: '1',
    zeilen: '0',
    art: '2',
    rd: String(round),
    turdet: 'YES',
    flag: '30',
    prt: '4',
    excel: '2010'
  })
  const path = `/tnr${tnr}.aspx?${params.toString()}`
  const response = await fetchChessResultsWithRetry(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(path)}`,
    {
      headers: {
        Accept:
          'application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      }
    },
    signal,
    'chess-results-pairings'
  )
  return response.arrayBuffer()
}

async function fetchRoundCount(tnr: string, signal?: AbortSignal): Promise<number> {
  const path = `/tnr${tnr}.aspx?lan=1&turdet=YES&flag=30`
  const response = await fetch(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(path)}`,
    { signal: requestSignal(signal), headers: { Accept: 'text/html' } }
  )
  if (!response.ok) return 0
  const html = await response.text()
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ')
  const match =
    text.match(/Number of rounds\s*:?\s*(\d+)/i) ??
    text.match(/N[uú]mero de rondas\s*:?\s*(\d+)/i)
  return match ? Number(match[1]) : 0
}

/**
 * Refreshes one Chess-Results tournament snapshot by snapshot: starting rank
 * plus the standings after every published round. Later rounds have priority
 * in `importTournament`, so the tournament's player rows end at the latest
 * published round. Missing/empty future rounds are skipped.
 */
export async function updateTournamentFromChessResults(
  store: TournamentUpdateStore,
  tournament: UpdateTournament,
  options: { signal?: AbortSignal; onProgress?: (progress: TournamentUpdateProgress) => void } = {}
): Promise<TournamentUpdateResult> {
  const tnr =
    chessResultsTnrFromTournament(tournament) ??
    (await resolveChessResultsTnr(
      tournament.name,
      tournament.dateText,
      tournament.playersCount,
      options.signal
    ))
  if (!tnr) throw new Error('missing-chess-results-tnr')

  const [{ parseSpreadsheetBuffer }, { parseChessResultsPairings }] = await Promise.all([
    import('./spreadsheet'),
    import('./chessResultsPairings')
  ])

  const sourceUrl = chessResultsTournamentSourceUrl(tnr)
  const sourceKey = chessResultsTournamentSourceKey(tnr)
  let snapshots = 0
  let pairings = 0
  let skipped = 0
  const errors: string[] = []

  const start = parseSpreadsheetBuffer(
    await fetchSnapshot(tnr, 0, null, options.signal),
    { name: tournament.name, dateText: tournament.dateText ?? undefined }
  )
  const totalRounds =
    start.totalRounds ??
    tournament.totalRounds ??
    (await fetchRoundCount(tnr, options.signal))
  const baseOptions = {
    name: start.detectedName?.trim() || tournament.name,
    sourceUrl: start.sourceUrl ?? sourceUrl,
    dateText: start.dateText ?? tournament.dateText ?? undefined,
    sourceKey: start.sourceKey ?? sourceKey,
    lastSourceUpdate: start.lastSourceUpdate,
    totalRounds
  }

  const startImportOptions = {
    ...baseOptions,
    filename: `chess-results-tnr-${tnr}-start.xlsx`,
    round: 0,
    isFinal: false,
    snapshotType: 'starting'
  }
  let startImported = false
  if (start.players.length > 0) {
    await store.importTournament(start, startImportOptions)
    startImported = true
    snapshots += 1
  } else {
    skipped += 1
  }
  options.onProgress?.({ round: 0, totalRounds, snapshots, pairings })
  if (totalRounds > 0) await pause(600)

  const invalidRounds = new Set<number>()
  const noPairingRounds = new Set<number>()
  for (let round = 1; round <= totalRounds; round += 1) {
    options.signal?.throwIfAborted()
    let parsed: ParsedTournament | null = null
    let snapshotFetchOk = false
    try {
      parsed = parseSpreadsheetBuffer(
        await fetchSnapshot(tnr, 1, round, options.signal),
        { name: baseOptions.name, dateText: baseOptions.dateText }
      )
      snapshotFetchOk = true
    } catch (reason) {
      if (options.signal?.aborted) throw reason
      errors.push(`round-${round}: ${reason instanceof Error ? reason.message : 'error'}`)
    }

    await pause(400)
    let pairingsParsed: { pairings: ParsedPairing[] } | null = null
    let pairingsFetchOk = false
    try {
      const parsedPairings = parseChessResultsPairings(
        await fetchPairings(tnr, round, options.signal),
        round
      )
      pairingsFetchOk = true
      pairingsParsed = parsedPairings
      if (parsedPairings.pairings.length) {
        pairings += await store.saveTournamentPairings(
          tournament.id,
          round,
          parsedPairings.pairings
        )
      } else {
        noPairingRounds.add(round)
      }
    } catch (reason) {
      if (options.signal?.aborted) throw reason
      errors.push(`pairings-${round}: ${reason instanceof Error ? reason.message : 'error'}`)
    }

    if (snapshotFetchOk && parsed) {
      if (parsed.players.length === 0) {
        skipped += 1
        if (pairingsFetchOk && (pairingsParsed?.pairings.length ?? 0) === 0) {
          invalidRounds.add(round)
        }
      } else {
        // Chess-Results occasionally exposes "Rank after Round N" exports
        // before/carrying unplayed results while the pairings for that round
        // have no completed games. Do not turn those source placeholders into
        // current standings.
        const hasCompletedPairings = (pairingsParsed?.pairings ?? []).some(
          (pairing) => pairing.result !== '*'
        )
        const isFinalSnapshot = round === totalRounds && Boolean(parsed.isFinal)
        const inconsistentSnapshot =
          pairingsFetchOk && !hasCompletedPairings && !isFinalSnapshot
        if (inconsistentSnapshot) {
          skipped += 1
          invalidRounds.add(round)
        } else {
          try {
            await store.importTournament(parsed, {
              ...baseOptions,
              name: parsed.detectedName?.trim() || baseOptions.name,
              dateText: parsed.dateText ?? baseOptions.dateText,
              lastSourceUpdate: parsed.lastSourceUpdate ?? baseOptions.lastSourceUpdate,
              filename: `chess-results-tnr-${tnr}-round-${round}.xlsx`,
              round,
              totalRounds,
              isFinal: round === totalRounds,
              snapshotType: 'ranking'
            })
            snapshots += 1
          } catch (reason) {
            if (options.signal?.aborted) throw reason
            errors.push(`round-${round}: ${reason instanceof Error ? reason.message : 'error'}`)
          }
        }
      }
    }

    options.onProgress?.({ round, totalRounds, snapshots, pairings })
    if (round < totalRounds) {
      // The public proxy allows 120 requests/minute; this keeps a deep batch
      // below that limit even when many tournaments are selected.
      await pause(600)
    }
  }

  if (
    startImported &&
    (invalidRounds.size || noPairingRounds.size) &&
    store.pruneTournamentSnapshots
  ) {
    try {
      const clearedRoster = await store.pruneTournamentSnapshots(
        tournament.id,
        [...invalidRounds].sort((a, b) => a - b),
        [...noPairingRounds].sort((a, b) => a - b)
      )
      if (clearedRoster && start.players.length > 0) {
        await store.importTournament(start, startImportOptions)
      }
    } catch (reason) {
      if (options.signal?.aborted) throw reason
      errors.push(`cleanup: ${reason instanceof Error ? reason.message : 'error'}`)
    }
  }

  return { tnr, totalRounds, snapshots, pairings, skipped, errors }
}
