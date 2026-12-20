import type { ParsedPairing } from '../types'
import { normalizeName } from './utils'

export type EloGameScore = 0 | 0.5 | 1

export interface EloProjection {
  k: number
  expectedScore: number
  win: number
  draw: number
  loss: number
}

export interface EloRatingSource {
  id?: string | null
  name: string
  ratingUsed: number | null
  age?: number | null
}

export type EloPairingInput = Pick<
  ParsedPairing,
  'round' | 'whiteName' | 'blackName' | 'whiteRating' | 'blackRating' | 'result'
> & {
  whitePlayerId?: string | null
  blackPlayerId?: string | null
}

export interface PairingEloInfo {
  white: {
    rating: number | null
    projection: EloProjection | null
    actual: number | null
  }
  black: {
    rating: number | null
    projection: EloProjection | null
    actual: number | null
  }
}

export interface EloChangeSummary {
  byId: Map<string, number>
  byName: Map<string, number>
  gamesById: Map<string, number>
  gamesByName: Map<string, number>
}

export function roundRatingDelta(value: number): number {
  return Math.round(value * 10) / 10
}

export function expectedScore(rating: number, opponentRating: number): number {
  return 1 / (1 + 10 ** ((opponentRating - rating) / 400))
}

/**
 * Approximation of FIDE's K factor using only the data we store.
 * The table can use a real birth age; unknown ages default to adult K.
 */
export function kFactorFor(rating: number, age?: number | null): number {
  if (age !== null && age !== undefined && age < 18 && rating < 2300) return 40
  if (rating >= 2400) return 10
  return 20
}

export function eloProjection(
  rating: number,
  opponentRating: number,
  age?: number | null
): EloProjection {
  const expected = expectedScore(rating, opponentRating)
  const k = kFactorFor(rating, age)
  return {
    k,
    expectedScore: expected,
    win: roundRatingDelta(k * (1 - expected)),
    draw: roundRatingDelta(k * (0.5 - expected)),
    loss: roundRatingDelta(-k * expected)
  }
}

export function scoreFromResult(result: string, side: 'white' | 'black'): EloGameScore | null {
  const compact = (result ?? '').replace(/\s+/g, '')
  let whiteScore: EloGameScore | null = null
  if (compact === '1-0' || compact === '+--' || compact === '+-') whiteScore = 1
  else if (compact === '0-1' || compact === '--+' || compact === '-+') whiteScore = 0
  else if (
    compact === '1/2-1/2' ||
    compact === '½-½' ||
    compact === '0.5-0.5' ||
    compact === '0,5-0,5'
  ) {
    whiteScore = 0.5
  }
  if (whiteScore === null) return null
  return side === 'white' ? whiteScore : ((1 - whiteScore) as EloGameScore)
}

function positiveRating(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && value > 0 ? value : null
}

export function pairingEloInfo(
  pairing: Pick<ParsedPairing, 'result'>,
  ratings: {
    white: number | null | undefined
    black: number | null | undefined
    whiteAge?: number | null
    blackAge?: number | null
  }
): PairingEloInfo {
  const whiteRating = positiveRating(ratings.white)
  const blackRating = positiveRating(ratings.black)
  if (whiteRating === null || blackRating === null) {
    return {
      white: { rating: whiteRating, projection: null, actual: null },
      black: { rating: blackRating, projection: null, actual: null }
    }
  }
  const whiteProjection = eloProjection(whiteRating, blackRating, ratings.whiteAge)
  const blackProjection = eloProjection(blackRating, whiteRating, ratings.blackAge)
  const whiteScore = scoreFromResult(pairing.result, 'white')
  if (whiteScore === null) {
    return {
      white: { rating: whiteRating, projection: whiteProjection, actual: null },
      black: { rating: blackRating, projection: blackProjection, actual: null }
    }
  }
  return {
    white: {
      rating: whiteRating,
      projection: whiteProjection,
      actual: roundRatingDelta(whiteProjection.k * (whiteScore - whiteProjection.expectedScore))
    },
    black: {
      rating: blackRating,
      projection: blackProjection,
      actual: roundRatingDelta(
        blackProjection.k * (1 - whiteScore - blackProjection.expectedScore)
      )
    }
  }
}

export function computeCumulativeEloChanges(
  pairings: EloPairingInput[],
  roster: EloRatingSource[],
  maxRound: number | null = null
): EloChangeSummary {
  const rosterByName = new Map<string, EloRatingSource>()
  for (const player of roster) {
    rosterByName.set(normalizeName(player.name), player)
  }
  const byId = new Map<string, number>()
  const byName = new Map<string, number>()
  const gamesById = new Map<string, number>()
  const gamesByName = new Map<string, number>()

  const add = (
    maps: { values: Map<string, number>; games: Map<string, number> },
    key: string,
    delta: number
  ) => {
    maps.values.set(key, (maps.values.get(key) ?? 0) + delta)
    maps.games.set(key, (maps.games.get(key) ?? 0) + 1)
  }

  for (const pairing of pairings) {
    if (maxRound !== null && pairing.round > maxRound) continue
    const whiteName = normalizeName(pairing.whiteName)
    const blackName = normalizeName(pairing.blackName)
    const whiteRoster = rosterByName.get(whiteName)
    const blackRoster = rosterByName.get(blackName)
    const info = pairingEloInfo(pairing, {
      white: pairing.whiteRating ?? whiteRoster?.ratingUsed ?? null,
      black: pairing.blackRating ?? blackRoster?.ratingUsed ?? null,
      whiteAge: whiteRoster?.age ?? null,
      blackAge: blackRoster?.age ?? null
    })
    if (info.white.actual !== null) {
      add({ values: byName, games: gamesByName }, whiteName, info.white.actual)
      const whiteId = pairing.whitePlayerId ?? whiteRoster?.id ?? null
      if (whiteId) add({ values: byId, games: gamesById }, whiteId, info.white.actual)
    }
    if (info.black.actual !== null) {
      add({ values: byName, games: gamesByName }, blackName, info.black.actual)
      const blackId = pairing.blackPlayerId ?? blackRoster?.id ?? null
      if (blackId) add({ values: byId, games: gamesById }, blackId, info.black.actual)
    }
  }

  for (const [key, value] of byId) byId.set(key, roundRatingDelta(value))
  for (const [key, value] of byName) byName.set(key, roundRatingDelta(value))
  return { byId, byName, gamesById, gamesByName }
}

export function eloChangeForPlayer(
  summary: EloChangeSummary,
  player: { id?: string | null; name: string }
): number | null {
  if (player.id) {
    const byId = summary.byId.get(player.id)
    if (byId !== undefined) return byId
  }
  const byName = summary.byName.get(normalizeName(player.name))
  return byName ?? null
}
