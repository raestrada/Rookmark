import { ROOKMARK_PROXY_BASE } from './fide'
import { normalizeName } from './utils'

const SEARCH_PATH = '/turniersuche.aspx?lan=1&SNode=S0'

interface TournamentSearchCandidate {
  tnr: string
  normalizedName: string
  dates: string[]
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

/**
 * Finds the Chess-Results tournament number for tournaments imported without a
 * source URL. The app still accepts manual spreadsheets, so some existing rows
 * only have a name and date. Searching the official tournament index lets the
 * bulk updater refresh those rows too.
 */
export async function resolveChessResultsTnr(
  name: string,
  dateText: string | null | undefined,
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
    const rowText = anchor.closest('tr')?.textContent ?? ''
    candidates.set(tnr, {
      tnr,
      normalizedName: normalizeName(text),
      dates: rowText.match(/\d{4}[/-]\d{1,2}[/-]\d{1,2}/g) ?? []
    })
  }

  const target = normalizeName(name)
  if (!target) return null
  const targetYear = dateText?.match(/\b(19|20|21)\d{2}\b/)?.[0] ?? null
  const exact = [...candidates.values()].filter((candidate) => candidate.normalizedName === target)
  if (exact.length === 1) return exact[0].tnr
  if (exact.length > 1) {
    const byYear = exact.filter(
      (candidate) => !targetYear || candidate.dates.some((date) => date.startsWith(targetYear))
    )
    return byYear.length === 1 ? byYear[0].tnr : null
  }

  const prefix = [...candidates.values()].filter(
    (candidate) =>
      candidate.normalizedName.length >= 12 &&
      (candidate.normalizedName.startsWith(target) || target.startsWith(candidate.normalizedName))
  )
  return prefix.length === 1 ? prefix[0].tnr : null
}
