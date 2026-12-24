const DAY_MS = 86_400_000
const YEAR_MS = 365.25 * DAY_MS

export type StrengthTrendDirection = 'rising' | 'stable' | 'falling'
export type StrengthSource = 'blended' | 'stockfish' | 'fide_perf' | 'fide' | 'perf' | null

export interface StockfishGameSample {
  acpl: number
  plies?: number | null
  source?: string | null
  dateMs?: number | null
}

export interface TemporalStrengthPoint {
  dateMs: number
  elo: number
  sigma: number
}

export interface TemporalStrengthInput {
  games?: Array<{
    acpl: number | null
    accuracy?: number | null
    plies?: number | null
    date?: string | null
    dateMs?: number | null
    source?: string | null
    anomaly?: string | null
    analyzed?: boolean
  }>
  tournaments?: Array<{
    performance?: number | null
    fideRating?: number | null
    ratingUsed?: number | null
    dateText?: string | null
    totalRounds?: number | null
    currentRound?: number | null
    isFinal?: boolean
  }>
  fideProfile?: {
    standard: number | null
    rapid: number | null
    blitz: number | null
    birthYear?: number | null
    updatedAt?: string | null
  } | null
  birthYear?: number | null
  referenceDateMs?: number
}

export interface TemporalStrengthEstimate {
  elo: number | null
  sigma: number | null
  trendEloPerYear: number | null
  trendDirection: StrengthTrendDirection | null
  source: StrengthSource
  effectiveSamples: number
  timeline: TemporalStrengthPoint[]
  breakdown: {
    stockfishElo: number | null
    fideElo: number | null
    performanceElo: number | null
  }
}

function round5(value: number): number {
  return Math.round(value / 5) * 5
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function validYear(year: number): boolean {
  return Number.isInteger(year) && year >= 1950 && year <= 2100
}

function validRating(val: number | null | undefined): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 400 && val <= 3000
}

function ageAtReference(birthYear: number | null | undefined, referenceDateMs: number): number | null {
  if (!birthYear || !Number.isFinite(birthYear) || birthYear < 1900) return null
  const refYear = new Date(referenceDateMs).getUTCFullYear()
  const age = refYear - birthYear
  return age >= 3 && age <= 115 ? age : null
}

function isOnlineSource(source: string | null | undefined): boolean {
  return /lichess|chess\.?com/i.test(source ?? '')
}

/**
 * Empirical FIDE OTB-to-ACPL curve refit in the paper (Eq. 3):
 * Phi_SF(l) = clamp(4237.82 - 659.03 * ln(max(3, l)), 600, 2900).
 */
export function estimateEloFromAcpl(acpl: number): number {
  const raw = 4237.82 - 659.03 * Math.log(Math.max(3, acpl))
  return clamp(Math.round(raw), 600, 2900)
}

/**
 * Parses PGN dates (YYYY.MM.DD, YYYY.MM.??, YYYY.??.??), ISO strings,
 * DD/MM/YYYY, DD.MM.YYYY, or standalone 4-digit years into UTC ms.
 */
export function parseStrengthDateMs(raw: string | null | undefined): number | null {
  if (!raw) return null
  const text = raw.trim()
  if (!text || /^\?{2,4}/.test(text)) return null

  // YYYY.MM.DD or YYYY-MM-DD or YYYY/MM/DD (with optional ?? placeholders or trailing time)
  const ymd = text.match(/^(\d{4})[./-](\d{1,2}|\?\?)[./-](\d{1,2}|\?\?)/)
  if (ymd) {
    const year = Number(ymd[1])
    if (!validYear(year)) return null
    const month = ymd[2] === '??' ? 7 : Number(ymd[2])
    const day = ymd[3] === '??' ? (ymd[2] === '??' ? 1 : 15) : Number(ymd[3])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return Date.UTC(year, month - 1, day)
    }
    return Date.UTC(year, 6, 1)
  }

  // DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY
  const dmy = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/)
  if (dmy) {
    const day = Number(dmy[1])
    const month = Number(dmy[2])
    const year = Number(dmy[3])
    if (validYear(year) && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return Date.UTC(year, month - 1, day)
    }
  }

  // Embedded YYYY-MM-DD or YYYY.MM.DD
  const embeddedYmd = text.match(/\b(\d{4})[./-](\d{1,2})[./-](\d{1,2})\b/)
  if (embeddedYmd) {
    const year = Number(embeddedYmd[1])
    const month = Number(embeddedYmd[2])
    const day = Number(embeddedYmd[3])
    if (validYear(year) && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return Date.UTC(year, month - 1, day)
    }
  }

  // Embedded DD/MM/YYYY or DD.MM.YYYY
  const embeddedDmy = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/)
  if (embeddedDmy) {
    const day = Number(embeddedDmy[1])
    const month = Number(embeddedDmy[2])
    const year = Number(embeddedDmy[3])
    if (validYear(year) && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return Date.UTC(year, month - 1, day)
    }
  }

  // Standalone 4-digit year
  const onlyYear = text.match(/^(\d{4})$/)
  if (onlyYear) {
    const year = Number(onlyYear[1])
    if (validYear(year)) return Date.UTC(year, 6, 1)
  }

  const parsed = Date.parse(text)
  if (Number.isFinite(parsed)) {
    const year = new Date(parsed).getUTCFullYear()
    if (validYear(year)) return parsed
  }
  return null
}

/**
 * Computes a combined recency, length, and source weight for a single game sample.
 * Half-life is 120 days for youth players (<= 18) and 180 days otherwise.
 */
export function computeGameRecencyWeight(
  sample: { dateMs?: number | null; plies?: number | null; source?: string | null },
  options?: { referenceDateMs?: number; birthYear?: number | null }
): number {
  const refMs = options?.referenceDateMs ?? Date.now()
  const age = ageAtReference(options?.birthYear, refMs)
  const halfLifeDays = age !== null && age <= 18 ? 120 : 180

  let timeWeight = 0.5
  if (sample.dateMs !== null && sample.dateMs !== undefined && Number.isFinite(sample.dateMs)) {
    const ageDays = Math.max(0, (refMs - sample.dateMs) / DAY_MS)
    timeWeight = Math.max(0.12, Math.exp((-Math.LN2 * ageDays) / halfLifeDays))
  }
  const lengthWeight = clamp((sample.plies ?? 40) / 40, 0.45, 1)
  const sourceWeight = isOnlineSource(sample.source) ? 0.55 : 1.0
  return timeWeight * lengthWeight * sourceWeight
}

/**
 * Estimates Stockfish Elo from per-game intrinsic Elo with recency, game length, and source weights.
 * Evaluates Elo per game before averaging to avoid Jensen's inequality bias on raw ACPL.
 */
export function computeRecencyWeightedStockfishElo(
  samples: StockfishGameSample[],
  options?: { referenceDateMs?: number; birthYear?: number | null }
): { elo: number | null; effectiveGames: number } {
  const valid = samples.filter((s) => Number.isFinite(s.acpl) && s.acpl >= 0)
  if (!valid.length) return { elo: null, effectiveGames: 0 }
  if (valid.length === 1) {
    return { elo: estimateEloFromAcpl(valid[0].acpl), effectiveGames: 1 }
  }

  let sumWE = 0
  let sumW = 0
  let sumW2 = 0

  for (const sample of valid) {
    const gameElo = estimateEloFromAcpl(sample.acpl)
    const weight = computeGameRecencyWeight(sample, options)

    sumWE += weight * gameElo
    sumW += weight
    sumW2 += weight * weight
  }

  if (sumW <= 0) return { elo: null, effectiveGames: 0 }
  return {
    elo: clamp(round5(sumWE / sumW), 700, 2800),
    effectiveGames: sumW2 > 0 ? (sumW * sumW) / sumW2 : 0
  }
}

type ObsKind = 'fide_hist' | 'perf' | 'pgn' | 'fide_curr'

const KIND_ORDER: Record<ObsKind, number> = {
  fide_hist: 0,
  perf: 1,
  pgn: 2,
  fide_curr: 3
}

interface RawObservation {
  dateMs: number | null
  hadDate: boolean
  value: number
  variance: number
  kind: ObsKind
}

interface KalmanObservation {
  dateMs: number
  hadDate: boolean
  value: number
  variance: number
  kind: ObsKind
}

function medianNumber(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function computeRecencyPerformance(
  tournaments: NonNullable<TemporalStrengthInput['tournaments']>,
  refMs: number
): { performanceElo: number | null; count: number } {
  let wSum = 0
  let wTotal = 0
  let count = 0
  for (const t of tournaments) {
    if (t.isFinal === false && (!t.currentRound || t.currentRound <= 0)) continue
    if (!validRating(t.performance)) continue
    let weight = 0.5
    const dateMs = parseStrengthDateMs(t.dateText)
    if (dateMs !== null) {
      const ageDays = Math.max(0, (refMs - dateMs) / DAY_MS)
      weight = Math.max(0.15, Math.exp((-Math.LN2 * ageDays) / 180))
    }
    wSum += t.performance * weight
    wTotal += weight
    count += 1
  }
  return {
    performanceElo: wTotal > 0 ? round5(wSum / wTotal) : null,
    count
  }
}

/**
 * 1D Temporal Kalman Filter + Rauch-Tung-Striebel (RTS) Smoother fusing Stockfish PGN
 * analyses, tournament performances, historical tournament FIDE ratings, and current FIDE.
 */
export function estimateTemporalStrength(input: TemporalStrengthInput): TemporalStrengthEstimate {
  const refMs = input.referenceDateMs ?? Date.now()
  const birthYear = input.birthYear ?? input.fideProfile?.birthYear ?? null
  const age = ageAtReference(birthYear, refMs)
  const isYouth = age !== null && age <= 18
  const q =
    age === null ? 135 : age <= 18 ? 185 : age <= 24 ? 135 : age >= 55 ? 120 : 110

  const rawObs: RawObservation[] = []
  const sfSamples: StockfishGameSample[] = []

  for (const g of input.games ?? []) {
    if (g.analyzed === false || g.anomaly != null) continue
    if (g.acpl === null || g.acpl === undefined || !Number.isFinite(g.acpl) || g.acpl < 0) continue

    const dateMs = g.dateMs ?? parseStrengthDateMs(g.date)
    const value = estimateEloFromAcpl(g.acpl)
    const baseSigma = isOnlineSource(g.source) ? 285 : 220
    const pliesFactor = Math.sqrt(40 / clamp(g.plies ?? 40, 12, 80))
    const obsSigma = baseSigma * pliesFactor

    sfSamples.push({
      acpl: g.acpl,
      plies: g.plies,
      source: g.source,
      dateMs
    })
    rawObs.push({
      dateMs,
      hadDate: dateMs !== null,
      value,
      variance: obsSigma * obsSigma,
      kind: 'pgn'
    })
  }

  let latestHistoricalFide: { dateMs: number; value: number } | null = null
  const tournaments = input.tournaments ?? []
  for (const t of tournaments) {
    if (t.isFinal === false && (!t.currentRound || t.currentRound <= 0)) continue
    const dateMs = parseStrengthDateMs(t.dateText)

    if (validRating(t.performance)) {
      const rawRounds = t.isFinal ? (t.totalRounds ?? t.currentRound) : t.currentRound
      const rounds = clamp(rawRounds ?? 7, 2, 15)
      const variance = (240 * 240) / rounds + 55 * 55
      rawObs.push({
        dateMs,
        hadDate: dateMs !== null,
        value: t.performance,
        variance,
        kind: 'perf'
      })
    }

    if (validRating(t.fideRating)) {
      const fideSigma = isYouth ? 95 : 65
      rawObs.push({
        dateMs,
        hadDate: dateMs !== null,
        value: t.fideRating,
        variance: fideSigma * fideSigma,
        kind: 'fide_hist'
      })
      const cmpDate = dateMs ?? 0
      if (!latestHistoricalFide || cmpDate >= latestHistoricalFide.dateMs) {
        latestHistoricalFide = { dateMs: cmpDate, value: t.fideRating }
      }
    }
  }

  const fideProfile = input.fideProfile ?? null
  let currentFideValue: number | null = null
  let currentFideSigma = 58
  if (fideProfile) {
    if (validRating(fideProfile.standard)) {
      currentFideValue = fideProfile.standard
      currentFideSigma = isYouth ? 85 : 58
    } else if (validRating(fideProfile.rapid)) {
      currentFideValue = fideProfile.rapid
      currentFideSigma = isYouth ? 105 : 80
    } else if (validRating(fideProfile.blitz)) {
      currentFideValue = fideProfile.blitz
      currentFideSigma = isYouth ? 115 : 92
    }
  }

  if (currentFideValue !== null) {
    const updatedMs = parseStrengthDateMs(fideProfile?.updatedAt)
    const dateMs = updatedMs !== null ? Math.min(refMs, updatedMs) : refMs
    rawObs.push({
      dateMs,
      hadDate: true,
      value: currentFideValue,
      variance: currentFideSigma * currentFideSigma,
      kind: 'fide_curr'
    })
  }

  if (!rawObs.length) {
    return {
      elo: null,
      sigma: null,
      trendEloPerYear: null,
      trendDirection: null,
      source: null,
      effectiveSamples: 0,
      timeline: [],
      breakdown: {
        stockfishElo: null,
        fideElo: null,
        performanceElo: null
      }
    }
  }

  const datedMs = rawObs.filter((o) => o.dateMs !== null).map((o) => Math.min(refMs, o.dateMs!))
  const fallbackDateMs = datedMs.length ? medianNumber(datedMs) : refMs

  const obs: KalmanObservation[] = rawObs
    .map((o) => {
      const clampedDate = o.dateMs !== null ? Math.min(refMs, o.dateMs) : fallbackDateMs
      const variance = o.dateMs !== null ? o.variance : o.variance * (datedMs.length > 0 ? 1.35 * 1.35 : 1)
      return {
        dateMs: clampedDate,
        hadDate: o.hadDate,
        value: o.value,
        variance,
        kind: o.kind
      }
    })
    .sort((a, b) => a.dateMs - b.dateMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind])

  const n = obs.length
  const thetaFilt = new Float64Array(n)
  const pFilt = new Float64Array(n)
  const thetaPred = new Float64Array(n)
  const pPred = new Float64Array(n)

  thetaFilt[0] = obs[0].value
  pFilt[0] = obs[0].variance
  thetaPred[0] = obs[0].value
  pPred[0] = obs[0].variance

  for (let k = 1; k < n; k += 1) {
    const dtYears = Math.max(0, (obs[k].dateMs - obs[k - 1].dateMs) / YEAR_MS)
    thetaPred[k] = thetaFilt[k - 1]
    pPred[k] = pFilt[k - 1] + q * q * dtYears
    const gain = pPred[k] / (pPred[k] + obs[k].variance)
    thetaFilt[k] = thetaPred[k] + gain * (obs[k].value - thetaPred[k])
    pFilt[k] = Math.max(100, (1 - gain) * pPred[k])
  }

  const dtToday = clamp((refMs - obs[n - 1].dateMs) / YEAR_MS, 0, 4)
  const thetaToday = thetaFilt[n - 1]
  const pToday = pFilt[n - 1] + q * q * dtToday

  const elo = clamp(round5(thetaToday), 700, 2850)
  const sigma = Math.round(Math.min(250, Math.sqrt(pToday)))

  // Backward Rauch-Tung-Striebel (RTS) Smoother
  const thetaSmooth = new Float64Array(n)
  const pSmooth = new Float64Array(n)
  thetaSmooth[n - 1] = thetaFilt[n - 1]
  pSmooth[n - 1] = pFilt[n - 1]

  for (let k = n - 2; k >= 0; k -= 1) {
    const gain = pPred[k + 1] > 0 ? pFilt[k] / pPred[k + 1] : 0
    thetaSmooth[k] = thetaFilt[k] + gain * (thetaSmooth[k + 1] - thetaPred[k + 1])
    pSmooth[k] = Math.max(100, pFilt[k] + gain * gain * (pSmooth[k + 1] - pPred[k + 1]))
  }

  // Collapse same-day observations into a clean timeline
  const dayMap = new Map<number, TemporalStrengthPoint>()
  for (let k = 0; k < n; k += 1) {
    const dayKey = Math.floor(obs[k].dateMs / DAY_MS)
    dayMap.set(dayKey, {
      dateMs: obs[k].dateMs,
      elo: clamp(round5(thetaSmooth[k]), 700, 2850),
      sigma: Math.round(Math.min(250, Math.sqrt(pSmooth[k])))
    })
  }
  const timeline = [...dayMap.values()].sort((a, b) => a.dateMs - b.dateMs)

  // Bayesian-shrunk trend from smoothed dated observations
  const datedSmoothed: Array<{ dateMs: number; theta: number; p: number }> = []
  for (let k = 0; k < n; k += 1) {
    if (obs[k].hadDate) {
      datedSmoothed.push({
        dateMs: obs[k].dateMs,
        theta: thetaSmooth[k],
        p: pSmooth[k]
      })
    }
  }

  let trendEloPerYear: number | null = null
  let trendDirection: StrengthTrendDirection | null = null

  if (datedSmoothed.length >= 3) {
    const endPt = datedSmoothed[datedSmoothed.length - 1]
    const totalSpanMs = endPt.dateMs - datedSmoothed[0].dateMs
    if (totalSpanMs >= 60 * DAY_MS) {
      const windowCutoff = endPt.dateMs - 1.5 * YEAR_MS
      const inWindow = datedSmoothed.filter((pt) => pt.dateMs >= windowCutoff)
      let startPt = inWindow[0] ?? datedSmoothed[0]
      if (endPt.dateMs - startPt.dateMs < 60 * DAY_MS) {
        startPt = datedSmoothed[0]
      }
      const dtYears = (endPt.dateMs - startPt.dateMs) / YEAR_MS
      if (dtYears >= 60 / 365.25) {
        const delta = endPt.theta - startPt.theta
        const rawSlope = delta / dtYears
        const spanShrink = (dtYears * dtYears) / (dtYears * dtYears + 0.35 * 0.35)
        const sigmaDiff = Math.sqrt(endPt.p + startPt.p)
        const z = Math.abs(delta) / Math.max(40, sigmaDiff)
        const snrShrink = (z * z) / (z * z + 0.6 * 0.6)
        const shrunk = rawSlope * spanShrink * snrShrink
        trendEloPerYear = clamp(round5(shrunk), -350, 350)
        trendDirection =
          trendEloPerYear >= 35 ? 'rising' : trendEloPerYear <= -35 ? 'falling' : 'stable'
      }
    }
  }

  const hasSf = obs.some((o) => o.kind === 'pgn')
  const hasFide = obs.some((o) => o.kind === 'fide_curr' || o.kind === 'fide_hist')
  const hasPerf = obs.some((o) => o.kind === 'perf')

  let source: StrengthSource = null
  if (hasSf && (hasFide || hasPerf)) source = 'blended'
  else if (hasFide && hasPerf) source = 'fide_perf'
  else if (hasSf) source = 'stockfish'
  else if (hasFide) source = 'fide'
  else if (hasPerf) source = 'perf'

  const sfBreakdown = computeRecencyWeightedStockfishElo(sfSamples, {
    referenceDateMs: refMs,
    birthYear
  })
  const perfBreakdown = computeRecencyPerformance(tournaments, refMs)

  return {
    elo,
    sigma,
    trendEloPerYear,
    trendDirection,
    source,
    effectiveSamples: Math.round(sfBreakdown.effectiveGames + perfBreakdown.count + (hasFide ? 1 : 0)),
    timeline,
    breakdown: {
      stockfishElo: sfBreakdown.elo,
      fideElo: currentFideValue ?? latestHistoricalFide?.value ?? null,
      performanceElo: perfBreakdown.performanceElo
    }
  }
}

export function formatStrengthTrend(
  trendEloPerYear: number | null | undefined,
  trendDirection: StrengthTrendDirection | null | undefined,
  isEs: boolean
): string | null {
  if (!trendDirection) return null
  const unit = isEs ? '/año' : '/yr'
  if (trendDirection === 'rising' && trendEloPerYear != null) {
    return `↗ +${Math.abs(trendEloPerYear)}${unit}`
  }
  if (trendDirection === 'falling' && trendEloPerYear != null) {
    return `↘ -${Math.abs(trendEloPerYear)}${unit}`
  }
  return isEs ? '→ Estable' : '→ Steady'
}
