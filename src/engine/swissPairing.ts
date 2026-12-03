import type { PlayerFideProfile } from '../lib/fide'
import type { TournamentPlayer } from '../types'

export type TournamentTimeControl = 'standard' | 'rapid' | 'blitz'

/** Which half of the field gets White on board 1. Swiss-Manager can use either. */
export type FirstBoardColor = 'top' | 'bottom'

export interface Round1PlayerSlot {
  id: string
  fideId: string | null
  seed: number
  name: string
  title: string | null
  federation: string | null
  rating: number | null
}

export interface Round1Board {
  board: number
  white: Round1PlayerSlot
  black: Round1PlayerSlot
}

export interface PersistedRound1Pairing {
  tournamentId: string
  timeControl: TournamentTimeControl
  firstBoardColor?: FirstBoardColor
  calculatedAt: string
  fideUpdatedCount: number
  totalPlayers: number
  boards: Round1Board[]
  byePlayer: Round1PlayerSlot | null
}

const TITLE_WEIGHT: Record<string, number> = {
  GM: 10,
  WGM: 9,
  IM: 8,
  WIM: 7,
  FM: 6,
  WFM: 5,
  CM: 4,
  WCM: 3,
  NM: 2,
  WNM: 1
}

export function detectTournamentTimeControl(name: string): TournamentTimeControl {
  if (/\bblitz\b/i.test(name)) return 'blitz'
  if (/\b(rapid|r[áa]pid[ao]?s?)\b/i.test(name)) return 'rapid'
  return 'standard'
}

export function pickRatingForTimeControl(
  fide: Pick<PlayerFideProfile, 'standard' | 'rapid' | 'blitz'> | null | undefined,
  tc: TournamentTimeControl
): number | null {
  if (!fide) return null
  // Use only the rating that matches the event's time control. Falling back to
  // another cadence is wrong: a blitz rating must never seed a classical event.
  if (tc === 'blitz') return fide.blitz ?? null
  if (tc === 'rapid') return fide.rapid ?? null
  return fide.standard ?? null
}

function titleRank(title: string | null | undefined): number {
  if (!title) return 0
  return TITLE_WEIGHT[title.trim().toUpperCase()] ?? 0
}

export function calculateRound1Pairing(
  tournamentId: string,
  players: TournamentPlayer[],
  timeControl: TournamentTimeControl,
  fideUpdatedCount = 0,
  firstBoardColor: FirstBoardColor = 'top'
): PersistedRound1Pairing {
  const effectiveRating = (p: TournamentPlayer) => p.fideRating ?? p.ratingUsed ?? p.nationalRating ?? 0

  const sorted = [...players].sort((a, b) => {
    const rDiff = effectiveRating(b) - effectiveRating(a)
    if (rDiff !== 0) return rDiff
    const tDiff = titleRank(b.title) - titleRank(a.title)
    if (tDiff !== 0) return tDiff
    return a.name.localeCompare(b.name)
  })

  const toSlot = (p: TournamentPlayer, seed: number): Round1PlayerSlot => {
    const rating = p.fideRating ?? p.ratingUsed ?? p.nationalRating ?? null
    return {
      id: p.id,
      fideId: p.fideId,
      seed,
      name: p.name,
      title: p.title,
      federation: p.federation,
      rating: rating && rating > 0 ? rating : null
    }
  }

  const half = Math.floor(sorted.length / 2)
  const boards: Round1Board[] = []
  for (let i = 0; i < half; i += 1) {
    const top = toSlot(sorted[i], i + 1)
    const bottom = toSlot(sorted[half + i], half + i + 1)
    // Swiss-Manager lets the organizer choose which half is White on board 1.
    const topIsWhite = firstBoardColor === 'bottom' ? i % 2 === 1 : i % 2 === 0
    boards.push({
      board: i + 1,
      white: topIsWhite ? top : bottom,
      black: topIsWhite ? bottom : top
    })
  }

  const byePlayer = sorted.length % 2 === 1 ? toSlot(sorted[sorted.length - 1], sorted.length) : null

  return {
    tournamentId,
    timeControl,
    firstBoardColor,
    calculatedAt: new Date().toISOString(),
    fideUpdatedCount,
    totalPlayers: sorted.length,
    boards,
    byePlayer
  }
}
