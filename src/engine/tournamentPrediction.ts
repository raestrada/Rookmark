import type { RookmarkDatabase } from '../db/database'
import type { Tournament, TournamentPlayer } from '../types'
import { detectTournamentTimeControl } from './swissPairing'

export type TimeControl = ReturnType<typeof detectTournamentTimeControl>
import { buildPlayerCoachingProfile } from './playerProfile'
import { buildTournamentProfile, isTournamentUnstarted } from './tournamentProfile'
import { findHeadToHeadMatchups } from './headToHead'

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
  players: PredictedPlayerRow[]
  followedSummary: PredictedPlayerRow[]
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

function expectedScore(eloA: number, eloB: number): number {
  return 1 / (1 + 10 ** ((eloB - eloA) / 400))
}

function drawProbability(eloA: number, eloB: number): number {
  const avg = (eloA + eloB) / 2
  const diff = Math.abs(eloA - eloB)
  const base = Math.max(0.08, Math.min(0.32, 0.11 + (avg - 1200) / 7000))
  return Math.max(0.04, Math.min(0.32, base * Math.exp(-diff / 340)))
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
  isFollowed: boolean
  isPrimaryFavorite: boolean
  signals: string[]
}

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

function simulateSingleIteration(
  players: SimulationInputPlayer[],
  acc: SimAccumulators,
  mode: PredictionMode,
  remainingRounds: number,
  h2hEdges: Map<string, number>,
  rand: () => number
): void {
  const n = acc.n
  const formElo = new Float64Array(n)
  const pts = new Float64Array(n)
  const oppIds: Array<Set<number>> = Array.from({ length: n }, () => new Set<number>())

  for (let i = 0; i < n; i += 1) {
    formElo[i] = Math.max(800, Math.min(2950, players[i].effectiveElo + gaussianRandom(rand) * players[i].sigma))
    pts[i] = mode === 'live' ? (players[i].currentPoints ?? 0) : 0
  }

  const order = Array.from({ length: n }, (_, i) => i)

  for (let r = 0; r < remainingRounds; r += 1) {
    order.sort((a, b) => {
      if (pts[b] !== pts[a]) return pts[b] - pts[a]
      return formElo[b] - formElo[a]
    })

    const paired = new Uint8Array(n)
    for (let pos = 0; pos < n; pos += 1) {
      const i = order[pos]
      if (paired[i]) continue

      let oppPos = -1
      for (let scan = pos + 1; scan < n; scan += 1) {
        const cand = order[scan]
        if (!paired[cand] && !oppIds[i].has(cand)) {
          oppPos = scan
          break
        }
      }
      if (oppPos === -1) {
        for (let scan = pos + 1; scan < n; scan += 1) {
          const cand = order[scan]
          if (!paired[cand]) {
            oppPos = scan
            break
          }
        }
      }

      if (oppPos === -1) {
        paired[i] = 1
        pts[i] += 1
        continue
      }

      const j = order[oppPos]
      paired[i] = 1
      paired[j] = 1
      oppIds[i].add(j)
      oppIds[j].add(i)

      const edgeKey = `${players[i].playerId}|${players[j].playerId}`
      const h2hBonus = h2hEdges.get(edgeKey) ?? 0
      const eloA = formElo[i] + h2hBonus
      const eloB = formElo[j]
      const expA = expectedScore(eloA, eloB)
      const dProb = drawProbability(eloA, eloB)
      const winA = Math.max(0, expA - dProb / 2)
      const roll = rand()
      if (roll < winA) {
        pts[i] += 1
      } else if (roll < winA + dProb) {
        pts[i] += 0.5
        pts[j] += 0.5
      } else {
        pts[j] += 1
      }
    }
  }

  const buchholz = new Float64Array(n)
  for (let i = 0; i < n; i += 1) {
    let sum = 0
    for (const opp of oppIds[i]) sum += pts[opp]
    buchholz[i] = sum
  }

  order.sort((a, b) => {
    if (pts[b] !== pts[a]) return pts[b] - pts[a]
    if (buchholz[b] !== buchholz[a]) return buchholz[b] - buchholz[a]
    return formElo[b] - formElo[a]
  })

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

function finalizePredictionResult(params: {
  tournamentId: string
  timeControl: TimeControl
  mode: PredictionMode
  totalRounds: number
  completedRounds: number
  remainingRounds: number
  iterations: number
  fideRefreshedCount: number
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
    players: rows,
    followedSummary: rows.filter((r) => r.isFollowed)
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
    iterations = defaultIterationsForField(players.length),
    fideRefreshedCount = 0,
    seed = Date.now()
  } = params

  const remainingRounds =
    mode === 'live' ? Math.max(1, totalRounds - completedRounds) : Math.max(1, totalRounds)
  const n = players.length
  const rand = mulberry32(seed)
  const acc = createAccumulators(n)

  if (n > 0) {
    for (let iter = 0; iter < iterations; iter += 1) {
      simulateSingleIteration(players, acc, mode, remainingRounds, h2hEdges, rand)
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
    iterations = defaultIterationsForField(players.length),
    fideRefreshedCount = 0,
    seed = Date.now(),
    onProgress
  } = params

  const remainingRounds =
    mode === 'live' ? Math.max(1, totalRounds - completedRounds) : Math.max(1, totalRounds)
  const n = players.length
  const rand = mulberry32(seed)
  const acc = createAccumulators(n)
  const chunkSize = n > 70 ? 120 : 200

  if (n > 0) {
    for (let done = 0; done < iterations; ) {
      const end = Math.min(iterations, done + chunkSize)
      for (let iter = done; iter < end; iter += 1) {
        simulateSingleIteration(players, acc, mode, remainingRounds, h2hEdges, rand)
      }
      done = end
      if (onProgress) {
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
        await new Promise((resolve) => setTimeout(resolve, 0))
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
    players,
    acc
  })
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

  // Compute field median rating for unrated player anchor
  const knownRatings: number[] = []
  for (const p of players) {
    const fide = db.getPlayerFideProfile(p.id)
    const r =
      (timeControl === 'rapid'
        ? fide?.rapid ?? fide?.standard
        : timeControl === 'blitz'
          ? fide?.blitz ?? fide?.standard
          : fide?.standard ?? fide?.rapid) ??
      p.fideRating ??
      p.ratingUsed ??
      p.nationalRating
    if (r && r > 0) knownRatings.push(r)
  }
  const unratedAnchor = Math.max(1000, Math.min(1450, Math.round(median(knownRatings) - 160)))

  const simPlayers: SimulationInputPlayer[] = players.map((p) => {
    const followed = followedMap.get(p.id) ?? null
    const fide = db.getPlayerFideProfile(p.id)
    const fideElo = fide
      ? timeControl === 'rapid'
        ? fide.rapid ?? fide.standard ?? fide.blitz ?? null
        : timeControl === 'blitz'
          ? fide.blitz ?? fide.rapid ?? fide.standard ?? null
          : fide.standard ?? fide.rapid ?? fide.blitz ?? null
      : p.fideRating && p.fideRating > 0
        ? p.fideRating
        : null
    const seedElo = p.ratingUsed && p.ratingUsed > 0 ? p.ratingUsed : p.fideRating ?? p.nationalRating ?? null

    let stockfishElo: number | null = null
    let avgPerformance: number | null = null
    const signals: string[] = []

    if (fideElo) signals.push('FIDE')
    else if (seedElo) signals.push('Seed')

    if (followed) {
      signals.push('Seguida')
      const games = db.gamesForPlayer(followed.id)
      const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
      const coachProfile = buildPlayerCoachingProfile(followed, games, analyses)
      if (coachProfile.analyzedGames >= 2 && coachProfile.estimatedElo) {
        stockfishElo = Math.round(coachProfile.estimatedElo)
        signals.push('Stockfish')
      }
      const history = db.getPlayerTournamentHistory(followed.id).filter((h) => h.id !== tournament.id)
      const tProfile = buildTournamentProfile(history)
      if (tProfile.averagePerformance && tProfile.totalTournaments >= 2) {
        avgPerformance = Math.round(tProfile.averagePerformance)
        signals.push('Historial')
      }
    }

    // Weighted true-strength estimation
    let weightedSum = 0
    let totalWeight = 0
    const primaryAnchor = fideElo ?? seedElo
    if (primaryAnchor) {
      weightedSum += primaryAnchor * 0.5
      totalWeight += 0.5
    }
    if (avgPerformance) {
      weightedSum += avgPerformance * 0.25
      totalWeight += 0.25
    }
    if (stockfishElo) {
      weightedSum += stockfishElo * 0.25
      totalWeight += 0.25
    }

    const effectiveElo = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : unratedAnchor
    const sigma =
      totalWeight >= 0.75 ? 48 : primaryAnchor ? 68 : 105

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

  return {
    tournamentId: tournament.id,
    timeControl,
    mode,
    totalRounds: inferredRounds,
    completedRounds,
    players: simPlayers,
    h2hEdges,
    iterations: options?.iterations ?? defaultIterationsForField(players.length),
    fideRefreshedCount: options?.fideRefreshedCount ?? 0
  }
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
  const prepared = preparePredictionInputs(db, tournament, players, options)
  return runSwissMonteCarloAsync({
    ...prepared,
    onProgress: options?.onProgress
  })
}
