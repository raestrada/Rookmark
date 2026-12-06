import { ROOKMARK_PROXY_BASE } from './fide'
import { normalizeName } from './utils'

const SEARCH_PATH = '/turniersuche.aspx?lan=1&SNode=S0'

interface TournamentSearchCandidate {
  tnr: string
  normalizedName: string
  federation: string | null
  startDate: string | null
  endDate: string | null
  players: number | null
}

function requestSignal(signal?: AbortSignal, timeoutMs = 30000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function formBody(html: string): URLSearchParams {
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
  return body
}

function numberOrNull(value: string | undefined): number | null {
  const digits = (value ?? '').replace(/[^\d]/g, '')
  if (!digits) return null
  const number = Number(digits)
  return Number.isFinite(number) ? number : null
}

function parseDates(value: string | null | undefined): string[] {
  return [...(value ?? '').matchAll(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/g)].map(
    (match) =>
      `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`
  )
}

function normalizeDate(value: string | null | undefined): string | null {
  const match = value?.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/)
  return match
    ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`
    : null
}

async function fetchTournamentTitle(
  tnr: string,
  signal?: AbortSignal
): Promise<string | null> {
  const path = `/tnr${tnr}.aspx?lan=1`
  const response = await fetch(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(path)}`,
    { signal: requestSignal(signal), headers: { Accept: 'text/html' } }
  )
  if (!response.ok) return null
  const html = await response.text()
  const titleHtml = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  if (!titleHtml) return null
  const title = new DOMParser().parseFromString(titleHtml, 'text/html').body.textContent ?? ''
  const parts = title.split(' - ')
  return (parts.length > 1 ? parts.slice(1).join(' - ') : title).trim() || null
}

/**
 * Finds the Chess-Results tournament number for tournaments imported without a
 * source URL. Chess-Results truncates tournament names in the search table, so
 * the resolver also uses dates and player counts, and falls back to reading the
 * full page title for the few remaining candidates.
 */
export async function resolveChessResultsTnr(
  name: string,
  dateText: string | null | undefined,
  playersCount: number | null | undefined,
  signal?: AbortSignal
): Promise<string | null> {
  const formResponse = await fetch(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(SEARCH_PATH)}`,
    { signal: requestSignal(signal), headers: { Accept: 'text/html' } }
  )
  if (!formResponse.ok) return null
  const body = formBody(await formResponse.text())
  if (!body.has('__VIEWSTATE')) return null

  body.set('ctl00$P1$txt_bez', name)
  body.set('ctl00$P1$combo_art', '5')
  body.set('ctl00$P1$combo_sort', '2')
  body.set('ctl00$P1$combo_anzahl_zeilen', '1')
  body.set('ctl00$P1$cb_suchen', 'Search')

  const response = await fetch(
    `${ROOKMARK_PROXY_BASE}/chess-results?path=${encodeURIComponent(SEARCH_PATH)}`,
    {
      method: 'POST',
      signal: requestSignal(signal),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'text/html'
      },
      body: body.toString()
    }
  )
  if (!response.ok) return null

  const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
  const candidates = new Map<string, TournamentSearchCandidate>()
  for (const anchor of doc.querySelectorAll<HTMLAnchorElement>('a[href*="tnr"]')) {
    const href = anchor.getAttribute('href') ?? ''
    const tnr = href.match(/tnr(\d+)\.aspx/i)?.[1]
    const text = anchor.textContent?.trim() ?? ''
    if (!tnr || !text || candidates.has(tnr)) continue
    const row = anchor.closest('tr')
    const cells = [...(row?.querySelectorAll('td') ?? [])].map((cell) => cell.textContent?.trim() ?? '')
    const tnrIndex = cells.findIndex((cell) => cell === tnr)
    const dates = cells
      .map((cell) => normalizeDate(cell))
      .filter((date): date is string => Boolean(date))
    candidates.set(tnr, {
      tnr,
      normalizedName: normalizeName(text),
      federation: cells[2]?.match(/^[A-Za-z]{2,3}$/)?.[0]?.toUpperCase() ?? null,
      startDate: dates[0] ?? null,
      endDate: dates[1] ?? null,
      players: tnrIndex > 0 ? numberOrNull(cells[tnrIndex - 1]) : null
    })
  }

  const target = normalizeName(name)
  if (!target) return null
  const targetDates = parseDates(dateText)
  const targetStart = targetDates[0] ?? null
  const targetEnd = targetDates[targetDates.length - 1] ?? null
  const targetYear = targetStart?.slice(0, 4) ?? dateText?.match(/\b(19|20|21)\d{2}\b/)?.[0] ?? null

  let pool = [...candidates.values()].filter(
    (candidate) =>
      candidate.normalizedName === target ||
      candidate.normalizedName.startsWith(target) ||
      target.startsWith(candidate.normalizedName)
  )
  if (!pool.length) return null
  const exactNames = pool.filter((candidate) => candidate.normalizedName === target)
  if (exactNames.length === 1) return exactNames[0].tnr
  if (exactNames.length > 1) pool = exactNames

  if (targetStart && targetEnd) {
    const byDate = pool.filter(
      (candidate) => candidate.startDate === targetStart && candidate.endDate === targetEnd
    )
    if (byDate.length) pool = byDate
  } else if (targetYear) {
    const byYear = pool.filter(
      (candidate) =>
        !candidate.startDate ||
        candidate.startDate.startsWith(targetYear) ||
        candidate.endDate?.startsWith(targetYear)
    )
    if (byYear.length) pool = byYear
  }

  if (playersCount && playersCount > 0) {
    const exactPlayers = pool.filter((candidate) => candidate.players === playersCount)
    if (exactPlayers.length === 1) return exactPlayers[0].tnr
    if (exactPlayers.length > 1) pool = exactPlayers
    else {
      const closePlayers = pool.filter(
        (candidate) =>
          candidate.players !== null && Math.abs(candidate.players - playersCount) <= 2
      )
      if (closePlayers.length === 1) return closePlayers[0].tnr
      if (closePlayers.length > 1) pool = closePlayers
    }
  }

  if (pool.length === 1) return pool[0].tnr
  if (playersCount && playersCount > 0) {
    pool.sort((a, b) => {
      const aDistance = a.players === null ? Number.POSITIVE_INFINITY : Math.abs(a.players - playersCount)
      const bDistance = b.players === null ? Number.POSITIVE_INFINITY : Math.abs(b.players - playersCount)
      return aDistance - bDistance
    })
  }
  for (const candidate of pool.slice(0, 8)) {
    const fullTitle = await fetchTournamentTitle(candidate.tnr, signal)
    if (!fullTitle) continue
    // Only an exact title match is safe: the main festival title is a prefix
    // of every sub-event title.
    if (normalizeName(fullTitle) === target) return candidate.tnr
  }
  return null
}
