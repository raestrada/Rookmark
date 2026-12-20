import { scoreFromResult } from '../lib/eloChange'
import { normalizeName } from '../lib/utils'
import { dpFromScore } from './fideRatingForecast'

export interface PerformancePairingInput {
  round: number
  whiteName: string
  blackName: string
  whiteRating: number | null
  blackRating: number | null
  result: string
  whitePlayerId?: string | null
  blackPlayerId?: string | null
}

export interface PerformanceRosterPlayer {
  id?: string | null
  name: string
  ratingUsed?: number | null
}

export interface PerformanceSummary {
  byId: Map<string, number>
  byName: Map<string, number>
  gamesById: Map<string, number>
  gamesByName: Map<string, number>
}

interface Accumulator {
  opponentSum: number
  scoreSum: number
  games: number
}

function positiveRating(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && value > 0 ? value : null
}

/**
 * Tournament performance rating (Rp = average opponent Elo + dp(score%))
 * from completed pairing results, optionally through a given round. Games
 * without a completed result or without a rated opponent are ignored.
 */
export function computeRoundPerformance(
  pairings: PerformancePairingInput[],
  roster: PerformanceRosterPlayer[],
  maxRound: number | null = null
): PerformanceSummary {
  const rosterByName = new Map<string, PerformanceRosterPlayer>()
  for (const player of roster) rosterByName.set(normalizeName(player.name), player)
  const byIdAcc = new Map<string, Accumulator>()
  const byNameAcc = new Map<string, Accumulator>()
  const gamesByIdAcc = new Map<string, Set<string>>()
  const gamesByNameAcc = new Map<string, Set<string>>()

  const add = (
    acc: Map<string, Accumulator>,
    key: string,
    opponentRating: number,
    score: number
  ) => {
    const current = acc.get(key) ?? { opponentSum: 0, scoreSum: 0, games: 0 }
    current.opponentSum += opponentRating
    current.scoreSum += score
    current.games += 1
    acc.set(key, current)
  }
  const markGame = (acc: Map<string, Set<string>>, key: string, pairing: PerformancePairingInput) => {
    const set = acc.get(key) ?? new Set<string>()
    set.add(`${pairing.round}|${pairing.whiteName}|${pairing.blackName}`)
    acc.set(key, set)
  }

  for (const pairing of pairings) {
    if (maxRound !== null && pairing.round > maxRound) continue
    const whiteScore = scoreFromResult(pairing.result, 'white')
    if (whiteScore === null || pairing.round <= 0) continue
    const whiteName = normalizeName(pairing.whiteName)
    const blackName = normalizeName(pairing.blackName)
    const whiteRoster = rosterByName.get(whiteName)
    const blackRoster = rosterByName.get(blackName)
    const blackRating = positiveRating(pairing.blackRating ?? blackRoster?.ratingUsed ?? null)
    const whiteRating = positiveRating(pairing.whiteRating ?? whiteRoster?.ratingUsed ?? null)
    const whiteId = pairing.whitePlayerId ?? whiteRoster?.id ?? null
    const blackId = pairing.blackPlayerId ?? blackRoster?.id ?? null

    if (blackRating !== null) {
      add(byNameAcc, whiteName, blackRating, whiteScore)
      markGame(gamesByNameAcc, whiteName, pairing)
      if (whiteId) {
        add(byIdAcc, whiteId, blackRating, whiteScore)
        markGame(gamesByIdAcc, whiteId, pairing)
      }
    }
    if (whiteRating !== null) {
      add(byNameAcc, blackName, whiteRating, 1 - whiteScore)
      markGame(gamesByNameAcc, blackName, pairing)
      if (blackId) {
        add(byIdAcc, blackId, whiteRating, 1 - whiteScore)
        markGame(gamesByIdAcc, blackId, pairing)
      }
    }
  }

  const finalize = (acc: Map<string, Accumulator>): Map<string, number> => {
    const result = new Map<string, number>()
    for (const [key, value] of acc) {
      if (value.games <= 0) continue
      const performance = Math.round(
        value.opponentSum / value.games + dpFromScore(value.scoreSum / value.games)
      )
      result.set(key, performance)
    }
    return result
  }
  const countGames = (acc: Map<string, Set<string>>): Map<string, number> => {
    const result = new Map<string, number>()
    for (const [key, set] of acc) result.set(key, set.size)
    return result
  }

  return {
    byId: finalize(byIdAcc),
    byName: finalize(byNameAcc),
    gamesById: countGames(gamesByIdAcc),
    gamesByName: countGames(gamesByNameAcc)
  }
}

export function performanceForPlayer(
  summary: PerformanceSummary,
  player: { id?: string | null; name: string }
): number | null {
  if (player.id) {
    const byId = summary.byId.get(player.id)
    if (byId !== undefined) return byId
  }
  const byName = summary.byName.get(normalizeName(player.name))
  return byName ?? null
}
