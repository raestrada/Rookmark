import type { ParsedGame } from '../types'
import { ROOKMARK_PROXY_BASE } from './fide'
import { parsePgnGames } from './pgn'

const FORM_PATH = '/partiesuche.aspx?lan=1'

export interface ChessResultsPgnResult {
  games: ParsedGame[]
  errors: string[]
}

/**
 * Accepts FIDE IDs, bare numbers or full ratings.fide.com profile URLs and
 * returns unique 4-12 digit IDs in input order.
 */
export function parseFideIds(input: string): string[] {
  const ids = new Set<string>()
  for (const match of input.matchAll(/ratings\.fide\.com\/profile\/(\d{4,12})/gi)) {
    ids.add(match[1])
  }
  for (const token of input.split(/[^\d]+/)) {
    if (/^\d{4,12}$/.test(token)) ids.add(token)
  }
  return [...ids]
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function formBody(html: string, fideId: string): URLSearchParams {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const form = doc.querySelector('form')
  const body = new URLSearchParams()
  if (!form) return body
  for (const input of form.querySelectorAll<HTMLInputElement>('input[name]')) {
    const type = (input.getAttribute('type') ?? 'text').toLowerCase()
    if (type === 'submit' || type === 'button' || type === 'image') continue
    if ((type === 'checkbox' || type === 'radio') && !input.checked) continue
    body.set(input.getAttribute('name')!, input.value ?? '')
  }
  for (const select of form.querySelectorAll<HTMLSelectElement>('select[name]')) {
    const option = select.querySelector('option[selected]') ?? select.querySelector('option')
    if (option) body.set(select.getAttribute('name')!, option.getAttribute('value') ?? '')
  }
  body.set('ctl00$P1$Txt_FideID', fideId)
  // 5 = 2000 rows, the largest option in the chess-results search form.
  body.set('ctl00$P1$combo_anzahl_zeilen', '5')
  body.set('ctl00$P1$cb_DownLoadPGN', 'Download as PGN-File')
  return body
}

/**
 * Downloads every PGN published on Chess-Results for one FIDE ID through the
 * Rookmark proxy. The caller decides which games are missing and imports them.
 */
export async function fetchChessResultsGamesByFideId(
  fideId: string,
  signal?: AbortSignal
): Promise<ChessResultsPgnResult> {
  // The public proxy is normally fast; the timeout keeps a stalled request from
  // blocking the whole batch forever.
  const requestSignal = signal ?? AbortSignal.timeout(30000)
  const formResponse = await fetch(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(FORM_PATH)}`,
    { signal: requestSignal, headers: { Accept: 'text/html' } }
  )
  if (!formResponse.ok) throw new Error(`chess-results-form-http-${formResponse.status}`)
  const html = await formResponse.text()
  const body = formBody(html, fideId)
  if (!body.has('__VIEWSTATE')) throw new Error('chess-results-form-invalid')

  const response = await fetch(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(FORM_PATH)}`,
    {
      method: 'POST',
      signal: requestSignal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/plain,text/html' },
      body: body.toString()
    }
  )
  if (!response.ok) throw new Error(`chess-results-pgn-http-${response.status}`)
  const text = await response.text()
  if (/no game was found|no games found|no records found/i.test(text) || !/\[Event\s+"/i.test(text)) {
    return { games: [], errors: [] }
  }
  const parsed = parsePgnGames(text, 'chess-results')
  return { games: parsed.games, errors: parsed.errors }
}

/** Small pause between FIDE IDs so the public proxy does not burst. */
export async function politeChessResultsPause(): Promise<void> {
  await sleep(350)
}
