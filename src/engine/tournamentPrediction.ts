import type { RookmarkDatabase } from '../db/database'
import type { Tournament, TournamentPlayer } from '../types'
import { createFrameBudget, paintFrame } from '../lib/asyncYield'
import { detectTournamentTimeControl } from './swissPairing'

export type TimeControl = ReturnType<typeof detectTournamentTimeControl>
import { buildPlayerCoachingProfile, toTemporalGames } from './playerProfile'
import { buildTournamentProfile, isTournamentUnstarted } from './tournamentProfile'
import { findHeadToHeadMatchups } from './headToHead'
import { estimateTemporalStrength, parseStrengthDateMs } from './strengthModel'

export type PredictionMode = 'pre-tournament' | 'live' | 'retrospective'

export interface PredictedPlayerRow {
  playerId: string
  name: string
  federation: string | null
  title: string | null
  fideId: string | null
  seedRank: number | null
  actualRank: number | null
  currentPoints: number | null
  seedElo: number | null
  fideElo: number | null
  stockfishElo: number | null
  avgPerformance: number | null
  effectiveElo: number
  sigma: number
  isFollowed: boolean
  isPrimaryFavorite: boolean
  signals: string[]
  expectedPoints: number
  expectedRank: number
  winProb: number
  podiumProb: number
  top5Prob: number
  top10Prob: number
  bestRank: number
  worstRank: number
}

export interface SimulatedScenarioRow {
  rank: number
  playerId: string
  name: string
  federation: string | null
  title: string | null
  isFollowed: boolean
  isPrimaryFavorite: boolean
  effectiveElo: number
  fideElo: number | null
  points: number
  buchholzCut1: number
  wins: number
  draws: number
  losses: number
}

export interface SimulatedScenarioUpset {
  round: number
  winnerName: string
  winnerElo: number
  loserName: string
  loserElo: number
  eloGap: number
}

export interface SimulatedTournamentScenario {
  seed: number
  generatedAt: string
  usedRealRound1: boolean
  standings: SimulatedScenarioRow[]
  upsets: SimulatedScenarioUpset[]
}

export interface TournamentPredictionResult {
  tournamentId: string
  generatedAt: string
  timeControl: TimeControl
  mode: PredictionMode
  totalRounds: number
  completedRounds: number
  remainingRounds: number
  iterations: number
  fideRefreshedCount: number
  usedRealRound1?: boolean
  players: PredictedPlayerRow[]
  followedSummary: PredictedPlayerRow[]
  sampleScenario?: SimulatedTournamentScenario | null
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gaussianRandom(rand: () => number): number {
  let u = 0
  let v = 0
  while (u === 0) u = rand()
  while (v === 0) v = rand()
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v)
}

const WHITE_ADVANTAGE_ELO = 35

/**
 * Davidson (1970) Bradley-Terry ternary outcome model with White advantage.
 * Scales draw propensity (nu) empirically by average Elo level:
 * ~15-22% draws at 1200-1600 youth/club level, rising toward ~50% at 2600+ GM level,
 * and naturally collapsing on large rating mismatches.
 */
export function davidsonOutcomeProbs(
  eloWhite: number,
  eloBlack: number,
  drawMultiplier = 1
): { winWhite: number; draw: number; winBlack: number } {
  const avgElo = (eloWhite + eloBlack) / 2
  const diff = eloWhite + WHITE_ADVANTAGE_ELO - eloBlack
  const gamma = 10 ** (diff / 400)
  // Empirical draw parameter nu: ~0.26 at 1200, ~0.46 at 1600, ~0.78 at 2100, ~1.25 at 2600
  const baseNu = Math.max(0.18, Math.min(1.45, 0.22 * Math.exp((avgElo - 1100) / 860)))
  const nu = Math.max(0.14, Math.min(1.8, baseNu * Math.max(0.65, Math.min(1.4, drawMultiplier))))
  const drawTerm = nu * Math.sqrt(gamma)
  const denom = gamma + 1 + drawTerm
  return {
    winWhite: gamma / denom,
    draw: drawTerm / denom,
    winBlack: 1 / denom
  }
}

/**
 * Exponentially recency-weighted tournament performance (half-life ~180 days)
 * so recent growth in youth players weighs significantly more than 1-2 year old tournaments.
 */
export function computeRecencyWeightedPerformance(
  history: Array<{
    performance: number | null
    dateText: string | null
    isFinal?: boolean
    currentRound?: number | null
  }>,
  referenceDateMs = Date.now()
): { performance: number | null; count: number } {
  let wSum = 0
  let wTotal = 0
  let count = 0
  for (const h of history) {
    if (h.performance === null || !Number.isFinite(h.performance) || h.performance <= 0) continue
    if (h.isFinal === false && (!h.currentRound || h.currentRound === 0)) continue
    let weight = 0.55
    if (h.dateText) {
      const parsed = Date.parse(h.dateText)
      if (Number.isFinite(parsed)) {
        const ageDays = Math.max(0, (referenceDateMs - parsed) / 86_400_000)
        weight = Math.max(0.15, Math.exp(-ageDays / 260))
      }
    }
    wSum += h.performance * weight
    wTotal += weight
    count += 1
  }
  return {
    performance: wTotal > 0 ? Math.round(wSum / wTotal) : null,
    count
  }
}

/**
 * Fit an empirical linear calibration mapping Stockfish ACPL Elo onto the FIDE Elo scale
 * using players who have both ratings. Prevents systematic +250..+350 Elo bias on followed players.
 */
export function buildStockfishCalibrator(pairs: Array<{ fide: number; sf: number }>): (rawSf: number) => number {
  if (pairs.length >= 4) {
    const n = pairs.length
    let sumX = 0
    let sumY = 0
    for (const p of pairs) {
      sumX += p.sf
      sumY += p.fide
    }
    const meanX = sumX / n
    const meanY = sumY / n
    let num = 0
    let den = 0
    for (const p of pairs) {
      const dx = p.sf - meanX
      num += dx * (p.fide - meanY)
      den += dx * dx
    }
    if (den >= 2500) {
      const slope = Math.max(0.5, Math.min(1.6, num / den))
      const intercept = meanY - slope * meanX
      return (rawSf: number) => Math.max(900, Math.min(2850, Math.round(intercept + slope * rawSf)))
    }
  }
  if (pairs.length >= 1) {
    const offsets = pairs.map((p) => p.sf - p.fide)
    const medOffset = Math.max(-120, Math.min(250, median(offsets)))
    return (rawSf: number) => Math.max(900, Math.min(2850, Math.round(rawSf - medOffset)))
  }
  return (rawSf: number) => Math.max(900, Math.min(2850, Math.round(rawSf)))
}

/**
 * Bayesian shrinkage for true-strength estimation so small PGN / tournament samples
 * and unrated players cannot overestimate or distort a player's effective Elo.
 */
export function estimateBayesianEffectiveElo(params: {
  primaryAnchor: number | null
  unratedAnchor: number
  stockfishElo: number | null
  analyzedGames: number
  avgPerformance: number | null
  playedTournaments: number
}): { effectiveElo: number; sigma: number; usedStockfish: boolean; usedPerformance: boolean } {
  const { primaryAnchor, unratedAnchor, stockfishElo, analyzedGames, avgPerformance, playedTournaments } = params

  const baseAnchor = primaryAnchor ?? unratedAnchor
  const clampToAnchor = (val: number, maxDelta: number) =>
    Math.max(baseAnchor - maxDelta, Math.min(baseAnchor + maxDelta, val))

  // Stockfish weight scales smoothly with sample size (0 for <=2 games to avoid small-sample inflation)
  let sfWeight = 0
  let sfMaxDelta = 120
  if (stockfishElo !== null && analyzedGames >= 3) {
    if (analyzedGames >= 12) {
      sfWeight = 0.22
      sfMaxDelta = 200
    } else if (analyzedGames >= 6) {
      sfWeight = 0.14
      sfMaxDelta = 160
    } else {
      sfWeight = 0.08
      sfMaxDelta = 120
    }
  }

  // Recent tournament performance weight scales with completed tournaments
  let perfWeight = 0
  let perfMaxDelta = 140
  if (avgPerformance !== null && playedTournaments >= 2) {
    if (playedTournaments >= 5) {
      perfWeight = 0.18
      perfMaxDelta = 200
    } else {
      perfWeight = 0.1
      perfMaxDelta = 140
    }
  }

  // Always anchor to primaryAnchor (or unratedAnchor for unrated players) so small samples stay regularized
  const anchorWeight = primaryAnchor !== null ? 0.65 : 0.72
  let weightedSum = baseAnchor * anchorWeight
  let totalWeight = anchorWeight

  if (perfWeight > 0 && avgPerformance !== null) {
    weightedSum += clampToAnchor(avgPerformance, perfMaxDelta) * perfWeight
    totalWeight += perfWeight
  }
  if (sfWeight > 0 && stockfishElo !== null) {
    weightedSum += clampToAnchor(stockfishElo, sfMaxDelta) * sfWeight
    totalWeight += sfWeight
  }

  const effectiveElo = Math.round(weightedSum / totalWeight)

  // Glicko-2 inspired rating uncertainty (RD): tighter only with deep multi-source evidence
  const sigma =
    primaryAnchor === null
      ? sfWeight >= 0.14
        ? 90
        : 105
      : sfWeight >= 0.14 && perfWeight >= 0.1
        ? 46
        : sfWeight > 0 || perfWeight > 0
          ? 58
          : 70

  return {
    effectiveElo,
    sigma,
    usedStockfish: sfWeight > 0,
    usedPerformance: perfWeight > 0
  }
}

function median(values: number[]): number {
  if (!values.length) return 1300
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

export interface SimulationInputPlayer {
  playerId: string
  name: string
  federation: string | null
  title: string | null
  fideId: string | null
  seedRank: number | null
  actualRank: number | null
  currentPoints: number | null
  seedElo: number | null
  fideElo: number | null
  stockfishElo: number | null
  avgPerformance: number | null
  effectiveElo: number
  sigma: number
  /** Zero-sum White/Black Elo asymmetry (±20 max): +bias as White, -bias as Black */
  colorBiasElo?: number
  /** Individual draw propensity multiplier for Davidson nu (0.75..1.28, default 1) */
  drawFactor?: number
  isFollowed: boolean
  isPrimaryFavorite: boolean
  signals: string[]
}

export interface Round1LockedPairing {
  boards: Array<[number, number]>
  byeIdx: number | null
}

export interface LivePairingRecord {
  wIdx: number
  bIdx: number
  wScore: 0 | 0.5 | 1
}

const LIVE_WHITE_WIN_RE = /^1\s*-\s*0$/
const LIVE_BLACK_WIN_RE = /^0\s*-\s*1$/
const LIVE_DRAW_RE = /^(?:1\/2\s*-\s*1\/2|½\s*-\s*½|0\.5\s*-\s*0\.5|1\/2)$/

/**
 * Reconstructs already-played pairings (opponents, color history, Buchholz base)
 * from `tournament_pairings` up to `completedRounds` for accurate live Monte Carlo simulation.
 */
export function buildInitialLiveState(
  pairings: Array<{ round: number; whitePlayerId: string | null; blackPlayerId: string | null; result: string }>,
  players: Array<{ playerId: string }>,
  completedRounds: number
): LivePairingRecord[] {
  if (completedRounds <= 0 || pairings.length === 0 || players.length === 0) return []
  const idxById = new Map(players.map((p, idx) => [p.playerId, idx]))
  const out: LivePairingRecord[] = []
  for (const g of pairings) {
    if (g.round > completedRounds) continue
    if (!g.whitePlayerId || !g.blackPlayerId) continue
    const wIdx = idxById.get(g.whitePlayerId)
    const bIdx = idxById.get(g.blackPlayerId)
    if (wIdx === undefined || bIdx === undefined || wIdx === bIdx) continue
    const res = g.result.trim()
    let wScore: 0 | 0.5 | 1 | null = null
    if (LIVE_WHITE_WIN_RE.test(res)) wScore = 1
    else if (LIVE_BLACK_WIN_RE.test(res)) wScore = 0
    else if (LIVE_DRAW_RE.test(res)) wScore = 0.5
    if (wScore === null) continue
    out.push({ wIdx, bIdx, wScore })
  }
  return out
}

const TOUR_NOISE_SCALE = 0.65
const GAME_NOISE_SCALE = 0.75

export function defaultIterationsForField(playerCount: number): number {
  if (playerCount <= 40) return 3000
  if (playerCount <= 90) return 2500
  return 2000
}

export interface SimulationProgress {
  done: number
  total: number
  leaderName: string | null
  leaderWinProb: number
}

interface SimAccumulators {
  n: number
  winCounts: Int32Array
  podiumCounts: Int32Array
  top5Counts: Int32Array
  top10Counts: Int32Array
  sumPoints: Float64Array
  sumRanks: Float64Array
  bestRanks: Int32Array
  worstRanks: Int32Array
}

function createAccumulators(n: number): SimAccumulators {
  return {
    n,
    winCounts: new Int32Array(n),
    podiumCounts: new Int32Array(n),
    top5Counts: new Int32Array(n),
    top10Counts: new Int32Array(n),
    sumPoints: new Float64Array(n),
    sumRanks: new Float64Array(n),
    bestRanks: new Int32Array(n).fill(n || 1),
    worstRanks: new Int32Array(n).fill(1)
  }
}

interface SimScratch {
  formElo: Float64Array
  pts: Float64Array
  colorDiff: Int8Array
  wins: Int16Array
  draws: Int16Array
  losses: Int16Array
  paired: Uint8Array
  buchholzCut1: Float64Array
  buchholzFull: Float64Array
  sb: Float64Array
  oppIds: Array<Set<number>>
  gameResults: Array<Array<{ opp: number; score: number }>>
  order: number[]
}

function createSimScratch(n: number): SimScratch {
  return {
    formElo: new Float64Array(n),
    pts: new Float64Array(n),
    colorDiff: new Int8Array(n),
    wins: new Int16Array(n),
    draws: new Int16Array(n),
    losses: new Int16Array(n),
    paired: new Uint8Array(n),
    buchholzCut1: new Float64Array(n),
    buchholzFull: new Float64Array(n),
    sb: new Float64Array(n),
    oppIds: Array.from({ length: n }, () => new Set<number>()),
    gameResults: Array.from({ length: n }, () => []),
    order: Array.from({ length: n }, (_, i) => i)
  }
}

function simulateSingleIteration(
  players: SimulationInputPlayer[],
  acc: SimAccumulators | null,
  mode: PredictionMode,
  remainingRounds: number,
  h2hEdges: Map<string, number>,
  rand: () => number,
  round1Locked?: Round1LockedPairing | null,
  captureScenarioSeed?: number,
  scratch?: SimScratch,
  initialLiveState?: LivePairingRecord[] | null
): SimulatedTournamentScenario | null {
  const n = players.length
  const s = scratch ?? createSimScratch(n)
  const {
    formElo,
    pts,
    colorDiff,
    wins,
    draws,
    losses,
    paired,
    buchholzCut1,
    buchholzFull,
    sb,
    oppIds,
    gameResults,
    order
  } = s
  if (scratch) {
    colorDiff.fill(0)
    wins.fill(0)
    draws.fill(0)
    losses.fill(0)
    for (let i = 0; i < n; i += 1) {
      oppIds[i].clear()
      gameResults[i].length = 0
      order[i] = i
    }
  }
  const upsets: SimulatedScenarioUpset[] = []

  // Split variance into tournament-level form (0.65 sigma) and per-game volatility (0.75 sigma)
  for (let i = 0; i < n; i += 1) {
    formElo[i] = Math.max(
      800,
      Math.min(2950, players[i].effectiveElo + gaussianRandom(rand) * players[i].sigma * TOUR_NOISE_SCALE)
    )
    pts[i] = mode === 'live' ? (players[i].currentPoints ?? 0) : 0
  }

  // Restore exact played opponents, color balance, and game history for accurate live Swiss & Buchholz
  if (mode === 'live' && initialLiveState && initialLiveState.length > 0) {
    for (let k = 0; k < initialLiveState.length; k += 1) {
      const rec = initialLiveState[k]
      oppIds[rec.wIdx].add(rec.bIdx)
      oppIds[rec.bIdx].add(rec.wIdx)
      colorDiff[rec.wIdx] += 1
      colorDiff[rec.bIdx] -= 1
      gameResults[rec.wIdx].push({ opp: rec.bIdx, score: rec.wScore })
      gameResults[rec.bIdx].push({ opp: rec.wIdx, score: 1 - rec.wScore })
      if (rec.wScore === 1) {
        wins[rec.wIdx] += 1
        losses[rec.bIdx] += 1
      } else if (rec.wScore === 0.5) {
        draws[rec.wIdx] += 1
        draws[rec.bIdx] += 1
      } else {
        losses[rec.wIdx] += 1
        wins[rec.bIdx] += 1
      }
    }
  }

  for (let r = 0; r < remainingRounds; r += 1) {
    const pairs: Array<[number, number]> = []
    let usedLockedR1 = false

    if (r === 0 && round1Locked && round1Locked.boards.length > 0) {
      usedLockedR1 = true
      for (const [wIdx, bIdx] of round1Locked.boards) {
        pairs.push([wIdx, bIdx])
      }
      if (round1Locked.byeIdx !== null && round1Locked.byeIdx >= 0 && round1Locked.byeIdx < n) {
        pts[round1Locked.byeIdx] += 1
        wins[round1Locked.byeIdx] += 1
      }
    } else {
      order.sort((a, b) => {
        if (pts[b] !== pts[a]) return pts[b] - pts[a]
        return formElo[b] - formElo[a]
      })

      // Dutch Swiss score-group pairing: split each score bracket into Top Half vs Bottom Half
      paired.fill(0)
      let idxStart = 0
      while (idxStart < n) {
        const score = pts[order[idxStart]]
        let idxEnd = idxStart + 1
        while (idxEnd < n && pts[order[idxEnd]] === score) idxEnd += 1
        const bracketSize = idxEnd - idxStart
        const half = Math.max(1, Math.floor(bracketSize / 2))

        for (let offset = 0; offset < bracketSize; offset += 1) {
          const i = order[idxStart + offset]
          if (paired[i]) continue

          let chosen = -1
          const preferredStart = idxStart + Math.max(offset + 1, half)
          for (let scan = preferredStart; scan < idxEnd; scan += 1) {
            const cand = order[scan]
            if (!paired[cand] && !oppIds[i].has(cand)) {
              chosen = cand
              break
            }
          }
          if (chosen === -1) {
            for (let scan = idxStart + offset + 1; scan < idxEnd; scan += 1) {
              const cand = order[scan]
              if (!paired[cand] && !oppIds[i].has(cand)) {
                chosen = cand
                break
              }
            }
          }
          if (chosen === -1) {
            for (let scan = idxEnd; scan < n; scan += 1) {
              const cand = order[scan]
              if (!paired[cand] && !oppIds[i].has(cand)) {
                chosen = cand
                break
              }
            }
          }
          if (chosen === -1) {
            for (let scan = idxStart + offset + 1; scan < n; scan += 1) {
              const cand = order[scan]
              if (!paired[cand]) {
                chosen = cand
                break
              }
            }
          }

          if (chosen === -1) {
            paired[i] = 1
            pts[i] += 1 // Bye
            wins[i] += 1
          } else {
            paired[i] = 1
            paired[chosen] = 1
            pairs.push([i, chosen])
          }
        }
        idxStart = idxEnd
      }
    }

    for (let pIdx = 0; pIdx < pairs.length; pIdx += 1) {
      const [a, b] = pairs[pIdx]
      oppIds[a].add(b)
      oppIds[b].add(a)

      const aIsWhite = usedLockedR1
        ? true
        : colorDiff[a] < colorDiff[b]
          ? true
          : colorDiff[a] > colorDiff[b]
            ? false
            : (pIdx + r) % 2 === 0
      const whiteIdx = aIsWhite ? a : b
      const blackIdx = aIsWhite ? b : a
      colorDiff[whiteIdx] += 1
      colorDiff[blackIdx] -= 1

      const pW = players[whiteIdx]
      const pB = players[blackIdx]
      const edgeKey = `${pW.playerId}|${pB.playerId}`
      const h2hBonus = h2hEdges.get(edgeKey) ?? 0
      const gameNoiseW = gaussianRandom(rand) * pW.sigma * GAME_NOISE_SCALE
      const gameNoiseB = gaussianRandom(rand) * pB.sigma * GAME_NOISE_SCALE
      const eloW = formElo[whiteIdx] + gameNoiseW + (pW.colorBiasElo ?? 0) + h2hBonus
      const eloB = formElo[blackIdx] + gameNoiseB - (pB.colorBiasElo ?? 0)
      const drawMult = Math.sqrt((pW.drawFactor ?? 1) * (pB.drawFactor ?? 1))
      const { winWhite, draw } = davidsonOutcomeProbs(eloW, eloB, drawMult)
      const roll = rand()
      if (roll < winWhite) {
        pts[whiteIdx] += 1
        wins[whiteIdx] += 1
        losses[blackIdx] += 1
        gameResults[whiteIdx].push({ opp: blackIdx, score: 1 })
        gameResults[blackIdx].push({ opp: whiteIdx, score: 0 })
        if (captureScenarioSeed !== undefined && pB.effectiveElo - pW.effectiveElo >= 75) {
          upsets.push({
            round: r + 1,
            winnerName: pW.name,
            winnerElo: pW.effectiveElo,
            loserName: pB.name,
            loserElo: pB.effectiveElo,
            eloGap: pB.effectiveElo - pW.effectiveElo
          })
        }
      } else if (roll < winWhite + draw) {
        pts[whiteIdx] += 0.5
        pts[blackIdx] += 0.5
        draws[whiteIdx] += 1
        draws[blackIdx] += 1
        gameResults[whiteIdx].push({ opp: blackIdx, score: 0.5 })
        gameResults[blackIdx].push({ opp: whiteIdx, score: 0.5 })
      } else {
        pts[blackIdx] += 1
        wins[blackIdx] += 1
        losses[whiteIdx] += 1
        gameResults[whiteIdx].push({ opp: blackIdx, score: 0 })
        gameResults[blackIdx].push({ opp: whiteIdx, score: 1 })
        if (captureScenarioSeed !== undefined && pW.effectiveElo - pB.effectiveElo >= 75) {
          upsets.push({
            round: r + 1,
            winnerName: pB.name,
            winnerElo: pB.effectiveElo,
            loserName: pW.name,
            loserElo: pW.effectiveElo,
            eloGap: pW.effectiveElo - pB.effectiveElo
          })
        }
      }
    }
  }

  // FIDE tiebreaks: Buchholz Cut-1 -> Full Buchholz -> Sonneborn-Berger
  for (let i = 0; i < n; i += 1) {
    let sum = 0
    let minOpp = Infinity
    let sbSum = 0
    const list = gameResults[i]
    for (let k = 0; k < list.length; k += 1) {
      const oppScore = pts[list[k].opp]
      sum += oppScore
      if (oppScore < minOpp) minOpp = oppScore
      if (list[k].score === 1) sbSum += oppScore
      else if (list[k].score === 0.5) sbSum += oppScore * 0.5
    }
    buchholzFull[i] = sum
    buchholzCut1[i] = list.length > 1 && Number.isFinite(minOpp) ? sum - minOpp : sum
    sb[i] = sbSum
  }

  order.sort((a, b) => {
    if (pts[b] !== pts[a]) return pts[b] - pts[a]
    if (buchholzCut1[b] !== buchholzCut1[a]) return buchholzCut1[b] - buchholzCut1[a]
    if (buchholzFull[b] !== buchholzFull[a]) return buchholzFull[b] - buchholzFull[a]
    if (sb[b] !== sb[a]) return sb[b] - sb[a]
    return formElo[b] - formElo[a]
  })

  if (acc) {
    for (let rankIdx = 0; rankIdx < n; rankIdx += 1) {
      const idx = order[rankIdx]
      const rank = rankIdx + 1
      acc.sumPoints[idx] += pts[idx]
      acc.sumRanks[idx] += rank
      if (rank === 1) acc.winCounts[idx] += 1
      if (rank <= 3) acc.podiumCounts[idx] += 1
      if (rank <= 5) acc.top5Counts[idx] += 1
      if (rank <= 10) acc.top10Counts[idx] += 1
      if (rank < acc.bestRanks[idx]) acc.bestRanks[idx] = rank
      if (rank > acc.worstRanks[idx]) acc.worstRanks[idx] = rank
    }
  }

  if (captureScenarioSeed !== undefined) {
    upsets.sort((a, b) => b.eloGap - a.eloGap)
    return {
      seed: captureScenarioSeed,
      generatedAt: new Date().toISOString(),
      usedRealRound1: Boolean(round1Locked && round1Locked.boards.length > 0),
      standings: order.map((idx, rankIdx) => {
        const p = players[idx]
        return {
          rank: rankIdx + 1,
          playerId: p.playerId,
          name: p.name,
          federation: p.federation,
          title: p.title,
          isFollowed: p.isFollowed,
          isPrimaryFavorite: p.isPrimaryFavorite,
          effectiveElo: p.effectiveElo,
          fideElo: p.fideElo,
          points: pts[idx],
          buchholzCut1: Math.round(buchholzCut1[idx] * 10) / 10,
          wins: wins[idx],
          draws: draws[idx],
          losses: losses[idx]
        }
      }),
      upsets: upsets.slice(0, 8)
    }
  }
  return null
}

function finalizePredictionResult(params: {
  tournamentId: string
  timeControl: TimeControl
  mode: PredictionMode
  totalRounds: number
  completedRounds: number
  remainingRounds: number
  iterations: number
  fideRefreshedCount: number
  usedRealRound1?: boolean
  sampleScenario?: SimulatedTournamentScenario | null
  players: SimulationInputPlayer[]
  acc: SimAccumulators
}): TournamentPredictionResult {
  const { players, acc, iterations } = params
  const rows: PredictedPlayerRow[] = players.map((p, idx) => ({
    ...p,
    expectedPoints: Math.round((acc.sumPoints[idx] / Math.max(1, iterations)) * 100) / 100,
    expectedRank: Math.round((acc.sumRanks[idx] / Math.max(1, iterations)) * 10) / 10,
    winProb: Math.round((acc.winCounts[idx] / Math.max(1, iterations)) * 1000) / 10,
    podiumProb: Math.round((acc.podiumCounts[idx] / Math.max(1, iterations)) * 1000) / 10,
    top5Prob: Math.round((acc.top5Counts[idx] / Math.max(1, iterations)) * 1000) / 10,
    top10Prob: Math.round((acc.top10Counts[idx] / Math.max(1, iterations)) * 1000) / 10,
    bestRank: acc.bestRanks[idx],
    worstRank: acc.worstRanks[idx]
  }))

  rows.sort((a, b) => {
    if (b.expectedPoints !== a.expectedPoints) return b.expectedPoints - a.expectedPoints
    if (b.winProb !== a.winProb) return b.winProb - a.winProb
    return a.expectedRank - b.expectedRank
  })

  return {
    tournamentId: params.tournamentId,
    generatedAt: new Date().toISOString(),
    timeControl: params.timeControl,
    mode: params.mode,
    totalRounds: params.totalRounds,
    completedRounds: params.completedRounds,
    remainingRounds: params.remainingRounds,
    iterations,
    fideRefreshedCount: params.fideRefreshedCount,
    usedRealRound1: params.usedRealRound1,
    players: rows,
    followedSummary: rows.filter((r) => r.isFollowed),
    sampleScenario: params.sampleScenario ?? null
  }
}

export function runSwissMonteCarlo(params: {
  tournamentId: string
  timeControl: TimeControl
  mode: PredictionMode
  totalRounds: number
  completedRounds: number
  players: SimulationInputPlayer[]
  h2hEdges?: Map<string, number>
  round1Locked?: Round1LockedPairing | null
  initialLiveState?: LivePairingRecord[] | null
  iterations?: number
  fideRefreshedCount?: number
  seed?: number
}): TournamentPredictionResult {
  const {
    tournamentId,
    timeControl,
    mode,
    totalRounds,
    completedRounds,
    players,
    h2hEdges = new Map<string, number>(),
    round1Locked = null,
    initialLiveState = null,
    iterations = defaultIterationsForField(players.length),
    fideRefreshedCount = 0,
    seed = Date.now()
  } = params

  const remainingRounds = mode === 'live' ? Math.max(1, totalRounds - completedRounds) : Math.max(1, totalRounds)
  const n = players.length
  const rand = mulberry32(seed)
  const acc = createAccumulators(n)
  let sampleScenario: SimulatedTournamentScenario | null = null

  if (n > 0) {
    for (let iter = 0; iter < iterations; iter += 1) {
      const captured = simulateSingleIteration(
        players,
        acc,
        mode,
        remainingRounds,
        h2hEdges,
        rand,
        round1Locked,
        iter === iterations - 1 ? seed : undefined,
        undefined,
        initialLiveState
      )
      if (captured) sampleScenario = captured
    }
  }

  return finalizePredictionResult({
    tournamentId,
    timeControl,
    mode,
    totalRounds,
    completedRounds,
    remainingRounds,
    iterations,
    fideRefreshedCount,
    usedRealRound1: Boolean(round1Locked && round1Locked.boards.length > 0),
    sampleScenario,
    players,
    acc
  })
}

export async function runSwissMonteCarloAsync(params: {
  tournamentId: string
  timeControl: TimeControl
  mode: PredictionMode
  totalRounds: number
  completedRounds: number
  players: SimulationInputPlayer[]
  h2hEdges?: Map<string, number>
  round1Locked?: Round1LockedPairing | null
  initialLiveState?: LivePairingRecord[] | null
  iterations?: number
  fideRefreshedCount?: number
  seed?: number
  onProgress?: (progress: SimulationProgress) => void
}): Promise<TournamentPredictionResult> {
  const {
    tournamentId,
    timeControl,
    mode,
    totalRounds,
    completedRounds,
    players,
    h2hEdges = new Map<string, number>(),
    round1Locked = null,
    initialLiveState = null,
    iterations = defaultIterationsForField(players.length),
    fideRefreshedCount = 0,
    seed = Date.now(),
    onProgress
  } = params

  const remainingRounds = mode === 'live' ? Math.max(1, totalRounds - completedRounds) : Math.max(1, totalRounds)
  const n = players.length
  const rand = mulberry32(seed)
  const acc = createAccumulators(n)
  const scratch = createSimScratch(n)
  const budget = createFrameBudget(10)
  const subBatch = n > 70 ? 25 : 50
  let sampleScenario: SimulatedTournamentScenario | null = null

  if (n > 0) {
    let lastProgressAt = 0
    for (let done = 0; done < iterations;) {
      const end = Math.min(iterations, done + subBatch)
      for (let iter = done; iter < end; iter += 1) {
        const captured = simulateSingleIteration(
          players,
          acc,
          mode,
          remainingRounds,
          h2hEdges,
          rand,
          round1Locked,
          iter === iterations - 1 ? seed : undefined,
          scratch,
          initialLiveState
        )
        if (captured) sampleScenario = captured
      }
      done = end
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      if (onProgress && (done === iterations || now - lastProgressAt >= 40)) {
        lastProgressAt = now
        let bestIdx = 0
        for (let i = 1; i < n; i += 1) {
          if (acc.sumPoints[i] > acc.sumPoints[bestIdx]) bestIdx = i
        }
        onProgress({
          done,
          total: iterations,
          leaderName: players[bestIdx]?.name ?? null,
          leaderWinProb: Math.round((acc.winCounts[bestIdx] / done) * 1000) / 10
        })
      }
      if (done < iterations) {
        await budget.maybeYield()
      }
    }
  }

  return finalizePredictionResult({
    tournamentId,
    timeControl,
    mode,
    totalRounds,
    completedRounds,
    remainingRounds,
    iterations,
    fideRefreshedCount,
    usedRealRound1: Boolean(round1Locked && round1Locked.boards.length > 0),
    sampleScenario,
    players,
    acc
  })
}

function computeTemporalOverride(params: {
  tournamentDateText: string | null
  coachProfile: ReturnType<typeof buildPlayerCoachingProfile>
  history: ReturnType<RookmarkDatabase['getPlayerTournamentHistory']>
  fide: ReturnType<RookmarkDatabase['getPlayerFideProfile']>
}): { elo: number; sigma: number } | null {
  const referenceDateMs = parseStrengthDateMs(params.tournamentDateText) ?? Date.now()
  const temporal = estimateTemporalStrength({
    games: toTemporalGames(params.coachProfile.games),
    tournaments: params.history.map((h) => ({
      performance: h.performance,
      fideRating: h.fideRating ?? null,
      dateText: h.dateText,
      totalRounds: h.totalRounds ?? null,
      currentRound: h.currentRound ?? null,
      isFinal: h.isFinal
    })),
    fideProfile: params.fide
      ? {
          standard: params.fide.standard,
          rapid: params.fide.rapid,
          blitz: params.fide.blitz,
          birthYear: params.fide.birthYear,
          updatedAt: params.fide.updatedAt
        }
      : null,
    referenceDateMs
  })
  if (temporal.elo === null || temporal.sigma === null || temporal.effectiveSamples < 2) return null
  return { elo: temporal.elo, sigma: temporal.sigma }
}

function preparePredictionInputs(
  db: RookmarkDatabase,
  tournament: Tournament,
  players: TournamentPlayer[],
  options?: { fideRefreshedCount?: number; iterations?: number }
) {
  const timeControl = detectTournamentTimeControl(tournament.name)
  const unstarted = isTournamentUnstarted(tournament)
  const inferredRounds =
    tournament.totalRounds && tournament.totalRounds > 0
      ? tournament.totalRounds
      : players.length <= 10
        ? Math.max(5, players.length - 1)
        : players.length <= 32
          ? 7
          : 9
  const completedRounds = unstarted
    ? 0
    : tournament.isFinal
      ? inferredRounds
      : Math.max(0, Math.min(inferredRounds, tournament.currentRound ?? 0))
  const mode: PredictionMode = tournament.isFinal
    ? 'retrospective'
    : completedRounds > 0 && completedRounds < inferredRounds
      ? 'live'
      : 'pre-tournament'

  const followedList = db.listFollowing()
  const followedMap = new Map(followedList.map((f) => [f.id, f]))
  const primaryFavId = db.getPrimaryFavoriteId()
  const fideMap = db.getPlayerFideProfilesMap(players.map((p) => p.id))

  // Compute field median rating for unrated player anchor
  const knownRatings: number[] = []
  for (const p of players) {
    const fide = fideMap.get(p.id) ?? null
    const r =
      (timeControl === 'rapid'
        ? (fide?.rapid ?? fide?.standard)
        : timeControl === 'blitz'
          ? (fide?.blitz ?? fide?.standard)
          : (fide?.standard ?? fide?.rapid)) ??
      p.fideRating ??
      p.ratingUsed ??
      p.nationalRating
    if (r && r > 0) knownRatings.push(r)
  }
  const unratedAnchor = Math.max(1000, Math.min(1450, Math.round(median(knownRatings) - 160)))

  // Pre-collect followed players' Stockfish, recency-weighted performance, and style micro-factors
  const precomputed = players.map((p) => {
    const followed = followedMap.get(p.id) ?? null
    const fide = fideMap.get(p.id) ?? null
    const fideElo = fide
      ? timeControl === 'rapid'
        ? (fide.rapid ?? fide.standard ?? fide.blitz ?? null)
        : timeControl === 'blitz'
          ? (fide.blitz ?? fide.rapid ?? fide.standard ?? null)
          : (fide.standard ?? fide.rapid ?? fide.blitz ?? null)
      : p.fideRating && p.fideRating > 0
        ? p.fideRating
        : null
    const seedElo = p.ratingUsed && p.ratingUsed > 0 ? p.ratingUsed : (p.fideRating ?? p.nationalRating ?? null)
    const primaryAnchor = fideElo ?? seedElo

    let rawStockfishElo: number | null = null
    let analyzedGames = 0
    let avgPerformance: number | null = null
    let playedTournaments = 0
    let colorBiasElo = 0
    let drawFactor = 1
    let blunderSigmaBonus = 0
    let temporalOverride: { elo: number; sigma: number } | null = null

    if (followed) {
      const games = db.gamesForPlayer(followed.id)
      const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
      const coachProfile = buildPlayerCoachingProfile(followed, games, analyses)
      analyzedGames = coachProfile.analyzedGames
      if (coachProfile.estimatedElo) {
        rawStockfishElo = Math.round(coachProfile.estimatedElo)
      }

      // Micro-factor 1: Zero-sum White/Black color asymmetry (±20 Elo max, >=4 games each)
      if (
        coachProfile.asWhite.games >= 4 &&
        coachProfile.asBlack.games >= 4 &&
        coachProfile.asWhite.avgAccuracy !== null &&
        coachProfile.asBlack.avgAccuracy !== null
      ) {
        const accGap = coachProfile.asWhite.avgAccuracy - coachProfile.asBlack.avgAccuracy
        colorBiasElo = Math.max(-20, Math.min(20, Math.round(accGap * 1.4)))
      }

      // Micro-factor 2: Individual draw propensity for Davidson nu (0.76..1.26)
      if (coachProfile.analyzedGames >= 4) {
        const agg = coachProfile.style.aggressiveness ?? 45
        const pro = coachProfile.style.prophylaxis ?? 65
        const rawMult = 1 + (pro - 65) * 0.006 - (agg - 45) * 0.007
        drawFactor = Math.max(0.76, Math.min(1.26, Math.round(rawMult * 100) / 100))
      }

      // Micro-factor 3: Volatility bonus from blunder rate (per-game blunders)
      if (coachProfile.analyzedGames >= 4) {
        const blundersPerGame =
          coachProfile.games.reduce((s, g) => s + g.blunders, 0) / Math.max(1, coachProfile.analyzedGames)
        if (blundersPerGame > 1.8) {
          blunderSigmaBonus = Math.min(18, Math.round((blundersPerGame - 1.8) * 7))
        }
      }

      const history = db.getPlayerTournamentHistory(followed.id).filter((h) => h.id !== tournament.id)
      const recencyPerf = computeRecencyWeightedPerformance(history)
      const tProfile = buildTournamentProfile(history)
      playedTournaments = Math.max(recencyPerf.count, tProfile.totalTournaments)
      if (recencyPerf.performance) {
        avgPerformance = recencyPerf.performance
      } else if (tProfile.averagePerformance) {
        avgPerformance = Math.round(tProfile.averagePerformance)
      }
      temporalOverride = computeTemporalOverride({
        tournamentDateText: tournament.dateText,
        coachProfile,
        history,
        fide
      })
    }

    return {
      p,
      followed,
      fide,
      fideElo,
      seedElo,
      primaryAnchor,
      rawStockfishElo,
      analyzedGames,
      avgPerformance,
      playedTournaments,
      colorBiasElo,
      drawFactor,
      blunderSigmaBonus,
      temporalOverride
    }
  })

  const calibrationPairs = precomputed
    .filter((item) => item.primaryAnchor !== null && item.rawStockfishElo !== null && item.analyzedGames >= 3)
    .map((item) => ({ fide: item.primaryAnchor!, sf: item.rawStockfishElo! }))
  const calibrateSf = buildStockfishCalibrator(calibrationPairs)

  const simPlayers: SimulationInputPlayer[] = precomputed.map((item) => {
    const {
      p,
      followed,
      fide,
      fideElo,
      seedElo,
      primaryAnchor,
      rawStockfishElo,
      analyzedGames,
      avgPerformance,
      playedTournaments,
      colorBiasElo,
      drawFactor,
      blunderSigmaBonus,
      temporalOverride
    } = item
    const stockfishElo = rawStockfishElo !== null ? calibrateSf(rawStockfishElo) : null
    const signals: string[] = []

    if (fideElo) signals.push('FIDE')
    else if (seedElo) signals.push('Seed')
    if (followed) signals.push('Seguida')

    const bayesian = estimateBayesianEffectiveElo({
      primaryAnchor,
      unratedAnchor,
      stockfishElo,
      analyzedGames,
      avgPerformance,
      playedTournaments
    })
    if (bayesian.usedStockfish) signals.push(`Stockfish (${analyzedGames})`)
    if (bayesian.usedPerformance) signals.push('Historial')

    const effectiveElo = temporalOverride ? temporalOverride.elo : bayesian.effectiveElo
    const sigma =
      (temporalOverride ? Math.max(40, Math.min(140, temporalOverride.sigma)) : bayesian.sigma) + blunderSigmaBonus
    if (temporalOverride) signals.push('Kalman')

    return {
      playerId: p.id,
      name: p.name,
      federation: p.federation,
      title: p.title,
      fideId: fide?.fideId ?? p.fideId,
      seedRank: unstarted ? p.rank : null,
      actualRank: !unstarted ? p.rank : null,
      currentPoints: !unstarted ? p.points : null,
      seedElo,
      fideElo,
      stockfishElo,
      avgPerformance,
      effectiveElo,
      sigma,
      colorBiasElo,
      drawFactor,
      isFollowed: Boolean(followed),
      isPrimaryFavorite: primaryFavId === p.id,
      signals
    }
  })

  // Direct Head-to-Head psychological/matchup edge between followed players in this tournament
  const h2hEdges = new Map<string, number>()
  const followedInTournament = players
    .map((p) => followedMap.get(p.id))
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
  for (let i = 0; i < followedInTournament.length; i += 1) {
    for (let j = i + 1; j < followedInTournament.length; j += 1) {
      const a = followedInTournament[i]
      const b = followedInTournament[j]
      const h2h = findHeadToHeadMatchups(db, a, b)
      if (h2h.total >= 1) {
        const diff = h2h.winsA - h2h.winsB
        const bonus = Math.max(-35, Math.min(35, diff * 18))
        if (bonus !== 0) {
          h2hEdges.set(`${a.id}|${b.id}`, bonus)
          h2hEdges.set(`${b.id}|${a.id}`, -bonus)
        }
      }
    }
  }

  // Lock Round 1 to actual FIDE Swiss boards if pre-tournament and Round 1 pairing was calculated
  let round1Locked: Round1LockedPairing | null = null
  if (mode === 'pre-tournament') {
    const savedR1 = db.getRound1Pairing(tournament.id)
    if (savedR1 && savedR1.boards.length > 0) {
      const idxById = new Map(simPlayers.map((p, idx) => [p.playerId, idx]))
      const boards: Array<[number, number]> = []
      const used = new Set<number>()
      for (const b of savedR1.boards) {
        const w = idxById.get(b.white.id)
        const bl = idxById.get(b.black.id)
        if (w !== undefined && bl !== undefined && !used.has(w) && !used.has(bl)) {
          boards.push([w, bl])
          used.add(w)
          used.add(bl)
        }
      }
      if (boards.length * 2 >= simPlayers.length - 1) {
        const byeIdx = savedR1.byePlayer ? (idxById.get(savedR1.byePlayer.id) ?? null) : null
        round1Locked = { boards, byeIdx }
      }
    }
  }

  const initialLiveState =
    mode === 'live'
      ? buildInitialLiveState(db.listTournamentPairings(tournament.id), simPlayers, completedRounds)
      : null

  return {
    tournamentId: tournament.id,
    timeControl,
    mode,
    totalRounds: inferredRounds,
    completedRounds,
    players: simPlayers,
    h2hEdges,
    round1Locked,
    initialLiveState,
    iterations: options?.iterations ?? defaultIterationsForField(players.length),
    fideRefreshedCount: options?.fideRefreshedCount ?? 0
  }
}

export function simulateOneRealisticScenario(
  db: RookmarkDatabase,
  tournament: Tournament,
  players: TournamentPlayer[],
  seed = Date.now()
): SimulatedTournamentScenario | null {
  if (players.length < 2) return null
  const prepared = preparePredictionInputs(db, tournament, players)
  const remainingRounds =
    prepared.mode === 'live'
      ? Math.max(1, prepared.totalRounds - prepared.completedRounds)
      : Math.max(1, prepared.totalRounds)
  const rand = mulberry32(seed)
  return simulateSingleIteration(
    prepared.players,
    null,
    prepared.mode,
    remainingRounds,
    prepared.h2hEdges,
    rand,
    prepared.round1Locked,
    seed,
    undefined,
    prepared.initialLiveState
  )
}

async function preparePredictionInputsAsync(
  db: RookmarkDatabase,
  tournament: Tournament,
  players: TournamentPlayer[],
  options?: { fideRefreshedCount?: number; iterations?: number }
) {
  const timeControl = detectTournamentTimeControl(tournament.name)
  const unstarted = isTournamentUnstarted(tournament)
  const inferredRounds =
    tournament.totalRounds && tournament.totalRounds > 0
      ? tournament.totalRounds
      : players.length <= 10
        ? Math.max(5, players.length - 1)
        : players.length <= 32
          ? 7
          : 9
  const completedRounds = unstarted
    ? 0
    : tournament.isFinal
      ? inferredRounds
      : Math.max(0, Math.min(inferredRounds, tournament.currentRound ?? 0))
  const mode: PredictionMode = tournament.isFinal
    ? 'retrospective'
    : completedRounds > 0 && completedRounds < inferredRounds
      ? 'live'
      : 'pre-tournament'

  const followedList = db.listFollowing()
  const followedMap = new Map(followedList.map((f) => [f.id, f]))
  const primaryFavId = db.getPrimaryFavoriteId()
  const fideMap = db.getPlayerFideProfilesMap(players.map((p) => p.id))
  const budget = createFrameBudget(10)

  const knownRatings: number[] = []
  for (const p of players) {
    const fide = fideMap.get(p.id) ?? null
    const r =
      (timeControl === 'rapid'
        ? (fide?.rapid ?? fide?.standard)
        : timeControl === 'blitz'
          ? (fide?.blitz ?? fide?.standard)
          : (fide?.standard ?? fide?.rapid)) ??
      p.fideRating ??
      p.ratingUsed ??
      p.nationalRating
    if (r && r > 0) knownRatings.push(r)
  }
  const unratedAnchor = Math.max(1000, Math.min(1450, Math.round(median(knownRatings) - 160)))

  const precomputed: Array<{
    p: TournamentPlayer
    followed: (typeof followedList)[number] | null
    fide: ReturnType<typeof db.getPlayerFideProfile>
    fideElo: number | null
    seedElo: number | null
    primaryAnchor: number | null
    rawStockfishElo: number | null
    analyzedGames: number
    avgPerformance: number | null
    playedTournaments: number
    colorBiasElo: number
    drawFactor: number
    blunderSigmaBonus: number
    temporalOverride: { elo: number; sigma: number } | null
  }> = []

  for (const p of players) {
    const followed = followedMap.get(p.id) ?? null
    const fide = fideMap.get(p.id) ?? null
    const fideElo = fide
      ? timeControl === 'rapid'
        ? (fide.rapid ?? fide.standard ?? fide.blitz ?? null)
        : timeControl === 'blitz'
          ? (fide.blitz ?? fide.rapid ?? fide.standard ?? null)
          : (fide.standard ?? fide.rapid ?? fide.blitz ?? null)
      : p.fideRating && p.fideRating > 0
        ? p.fideRating
        : null
    const seedElo = p.ratingUsed && p.ratingUsed > 0 ? p.ratingUsed : (p.fideRating ?? p.nationalRating ?? null)
    const primaryAnchor = fideElo ?? seedElo

    let rawStockfishElo: number | null = null
    let analyzedGames = 0
    let avgPerformance: number | null = null
    let playedTournaments = 0
    let colorBiasElo = 0
    let drawFactor = 1
    let blunderSigmaBonus = 0
    let temporalOverride: { elo: number; sigma: number } | null = null

    if (followed) {
      const games = db.gamesForPlayer(followed.id)
      const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
      const coachProfile = buildPlayerCoachingProfile(followed, games, analyses)
      analyzedGames = coachProfile.analyzedGames
      if (coachProfile.estimatedElo) {
        rawStockfishElo = Math.round(coachProfile.estimatedElo)
      }
      if (
        coachProfile.asWhite.games >= 4 &&
        coachProfile.asBlack.games >= 4 &&
        coachProfile.asWhite.avgAccuracy !== null &&
        coachProfile.asBlack.avgAccuracy !== null
      ) {
        const accGap = coachProfile.asWhite.avgAccuracy - coachProfile.asBlack.avgAccuracy
        colorBiasElo = Math.max(-20, Math.min(20, Math.round(accGap * 1.4)))
      }
      if (coachProfile.analyzedGames >= 4) {
        const agg = coachProfile.style.aggressiveness ?? 45
        const pro = coachProfile.style.prophylaxis ?? 65
        const rawMult = 1 + (pro - 65) * 0.006 - (agg - 45) * 0.007
        drawFactor = Math.max(0.76, Math.min(1.26, Math.round(rawMult * 100) / 100))
        const blundersPerGame =
          coachProfile.games.reduce((s, g) => s + g.blunders, 0) / Math.max(1, coachProfile.analyzedGames)
        if (blundersPerGame > 1.8) {
          blunderSigmaBonus = Math.min(18, Math.round((blundersPerGame - 1.8) * 7))
        }
      }
      const history = db.getPlayerTournamentHistory(followed.id).filter((h) => h.id !== tournament.id)
      const recencyPerf = computeRecencyWeightedPerformance(history)
      const tProfile = buildTournamentProfile(history)
      playedTournaments = Math.max(recencyPerf.count, tProfile.totalTournaments)
      if (recencyPerf.performance) avgPerformance = recencyPerf.performance
      else if (tProfile.averagePerformance) avgPerformance = Math.round(tProfile.averagePerformance)
      temporalOverride = computeTemporalOverride({
        tournamentDateText: tournament.dateText,
        coachProfile,
        history,
        fide
      })
      await budget.maybeYield()
    }

    precomputed.push({
      p,
      followed,
      fide,
      fideElo,
      seedElo,
      primaryAnchor,
      rawStockfishElo,
      analyzedGames,
      avgPerformance,
      playedTournaments,
      colorBiasElo,
      drawFactor,
      blunderSigmaBonus,
      temporalOverride
    })
  }

  const calibrationPairs = precomputed
    .filter((item) => item.primaryAnchor !== null && item.rawStockfishElo !== null && item.analyzedGames >= 3)
    .map((item) => ({ fide: item.primaryAnchor!, sf: item.rawStockfishElo! }))
  const calibrateSf = buildStockfishCalibrator(calibrationPairs)

  const simPlayers: SimulationInputPlayer[] = precomputed.map((item) => {
    const stockfishElo = item.rawStockfishElo !== null ? calibrateSf(item.rawStockfishElo) : null
    const signals: string[] = []
    if (item.fideElo) signals.push('FIDE')
    else if (item.seedElo) signals.push('Seed')
    if (item.followed) signals.push('Seguida')

    const bayesian = estimateBayesianEffectiveElo({
      primaryAnchor: item.primaryAnchor,
      unratedAnchor,
      stockfishElo,
      analyzedGames: item.analyzedGames,
      avgPerformance: item.avgPerformance,
      playedTournaments: item.playedTournaments
    })
    if (bayesian.usedStockfish) signals.push(`Stockfish (${item.analyzedGames})`)
    if (bayesian.usedPerformance) signals.push('Historial')

    const effectiveElo = item.temporalOverride ? item.temporalOverride.elo : bayesian.effectiveElo
    const sigma =
      (item.temporalOverride ? Math.max(40, Math.min(140, item.temporalOverride.sigma)) : bayesian.sigma) +
      item.blunderSigmaBonus
    if (item.temporalOverride) signals.push('Kalman')

    return {
      playerId: item.p.id,
      name: item.p.name,
      federation: item.p.federation,
      title: item.p.title,
      fideId: item.fide?.fideId ?? item.p.fideId,
      seedRank: unstarted ? item.p.rank : null,
      actualRank: !unstarted ? item.p.rank : null,
      currentPoints: !unstarted ? item.p.points : null,
      seedElo: item.seedElo,
      fideElo: item.fideElo,
      stockfishElo,
      avgPerformance: item.avgPerformance,
      effectiveElo,
      sigma,
      colorBiasElo: item.colorBiasElo,
      drawFactor: item.drawFactor,
      isFollowed: Boolean(item.followed),
      isPrimaryFavorite: primaryFavId === item.p.id,
      signals
    }
  })

  const h2hEdges = new Map<string, number>()
  const followedInTournament = players
    .map((p) => followedMap.get(p.id))
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
  for (let i = 0; i < followedInTournament.length; i += 1) {
    for (let j = i + 1; j < followedInTournament.length; j += 1) {
      const a = followedInTournament[i]
      const b = followedInTournament[j]
      const h2h = findHeadToHeadMatchups(db, a, b)
      if (h2h.total >= 1) {
        const diff = h2h.winsA - h2h.winsB
        const bonus = Math.max(-35, Math.min(35, diff * 18))
        if (bonus !== 0) {
          h2hEdges.set(`${a.id}|${b.id}`, bonus)
          h2hEdges.set(`${b.id}|${a.id}`, -bonus)
        }
      }
      await budget.maybeYield()
    }
  }

  let round1Locked: Round1LockedPairing | null = null
  if (mode === 'pre-tournament') {
    const savedR1 = db.getRound1Pairing(tournament.id)
    if (savedR1 && savedR1.boards.length > 0) {
      const idxById = new Map(simPlayers.map((p, idx) => [p.playerId, idx]))
      const boards: Array<[number, number]> = []
      const used = new Set<number>()
      for (const b of savedR1.boards) {
        const w = idxById.get(b.white.id)
        const bl = idxById.get(b.black.id)
        if (w !== undefined && bl !== undefined && !used.has(w) && !used.has(bl)) {
          boards.push([w, bl])
          used.add(w)
          used.add(bl)
        }
      }
      if (boards.length * 2 >= simPlayers.length - 1) {
        const byeIdx = savedR1.byePlayer ? (idxById.get(savedR1.byePlayer.id) ?? null) : null
        round1Locked = { boards, byeIdx }
      }
    }
  }

  const initialLiveState =
    mode === 'live'
      ? buildInitialLiveState(db.listTournamentPairings(tournament.id), simPlayers, completedRounds)
      : null

  return {
    tournamentId: tournament.id,
    timeControl,
    mode,
    totalRounds: inferredRounds,
    completedRounds,
    players: simPlayers,
    h2hEdges,
    round1Locked,
    initialLiveState,
    iterations: options?.iterations ?? defaultIterationsForField(players.length),
    fideRefreshedCount: options?.fideRefreshedCount ?? 0
  }
}

export async function simulateOneRealisticScenarioAsync(
  db: RookmarkDatabase,
  tournament: Tournament,
  players: TournamentPlayer[],
  seed = Date.now()
): Promise<SimulatedTournamentScenario | null> {
  if (players.length < 2) return null
  await paintFrame()
  const prepared = await preparePredictionInputsAsync(db, tournament, players)
  const remainingRounds =
    prepared.mode === 'live'
      ? Math.max(1, prepared.totalRounds - prepared.completedRounds)
      : Math.max(1, prepared.totalRounds)
  const rand = mulberry32(seed)
  return simulateSingleIteration(
    prepared.players,
    null,
    prepared.mode,
    remainingRounds,
    prepared.h2hEdges,
    rand,
    prepared.round1Locked,
    seed,
    undefined,
    prepared.initialLiveState
  )
}

export function buildTournamentPrediction(
  db: RookmarkDatabase,
  tournament: Tournament,
  players: TournamentPlayer[],
  options?: { fideRefreshedCount?: number; iterations?: number }
): TournamentPredictionResult {
  return runSwissMonteCarlo(preparePredictionInputs(db, tournament, players, options))
}

export async function buildTournamentPredictionAsync(
  db: RookmarkDatabase,
  tournament: Tournament,
  players: TournamentPlayer[],
  options?: {
    fideRefreshedCount?: number
    iterations?: number
    onProgress?: (progress: SimulationProgress) => void
  }
): Promise<TournamentPredictionResult> {
  await paintFrame()
  const prepared = await preparePredictionInputsAsync(db, tournament, players, options)
  return runSwissMonteCarloAsync({
    ...prepared,
    onProgress: options?.onProgress
  })
}
