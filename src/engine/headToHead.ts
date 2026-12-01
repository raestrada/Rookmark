import type { RookmarkDatabase } from '../db/database'
import type { FollowedPlayer } from '../types'
import { detectPlayerSide } from './playerProfile'

export interface HeadToHeadMatchup {
  id: string
  source: 'pgn' | 'crosstable'
  date: string | null
  event: string
  round: string | null
  whiteName: string
  blackName: string
  whitePlayerId: string | null
  blackPlayerId: string | null
  result: string
  gameId: string | null
  tournamentId: string | null
}

export interface HeadToHeadSummary {
  total: number
  winsA: number
  draws: number
  winsB: number
  scoreA: number
  scoreB: number
  matchups: HeadToHeadMatchup[]
}

function outcomeForA(result: string, aIsWhite: boolean): 'a' | 'draw' | 'b' | null {
  const clean = result.trim()
  if (clean === '1/2-1/2' || clean === '½-½' || clean === '=') return 'draw'
  if (clean === '1-0') return aIsWhite ? 'a' : 'b'
  if (clean === '0-1') return aIsWhite ? 'b' : 'a'
  return null
}

function parseCrosstableRoundCell(raw: string): { oppRank: number; color: 'w' | 'b'; result: string } | null {
  const m = raw.trim().match(/^(\d+)\s*([wb])\s*(1|0|½|0\.5|=)$/i)
  if (!m) return null
  const oppRank = Number(m[1])
  const color = m[2].toLowerCase() as 'w' | 'b'
  const pts = m[3]
  const isDraw = pts === '½' || pts === '0.5' || pts === '='
  const result = isDraw ? '1/2-1/2' : color === 'w' ? (pts === '1' ? '1-0' : '0-1') : pts === '1' ? '0-1' : '1-0'
  return { oppRank, color, result }
}

export function findHeadToHeadMatchups(
  db: RookmarkDatabase,
  playerA: FollowedPlayer,
  playerB: FollowedPlayer
): HeadToHeadSummary {
  const matchups: HeadToHeadMatchup[] = []
  const seenKeys = new Set<string>()

  // 1. Direct PGN games between playerA and playerB (check links on either player)
  const gamesMap = new Map<string, ReturnType<RookmarkDatabase['gamesForPlayer']>[number]>()
  for (const g of db.gamesForPlayer(playerA.id)) gamesMap.set(g.id, g)
  for (const g of db.gamesForPlayer(playerB.id)) gamesMap.set(g.id, g)
  for (const g of gamesMap.values()) {
    const sideA = detectPlayerSide(playerA, g)
    const sideB = detectPlayerSide(playerB, g)
    if (!sideA || !sideB || sideA === sideB) continue

    const aIsWhite = sideA === 'w'
    const key = `pgn:${g.date ?? ''}:${g.result}:${g.event ?? ''}`
    seenKeys.add(key)
    matchups.push({
      id: `pgn-${g.id}`,
      source: 'pgn',
      date: g.date,
      event: g.event ?? 'PGN',
      round: null,
      whiteName: aIsWhite ? playerA.name : playerB.name,
      blackName: aIsWhite ? playerB.name : playerA.name,
      whitePlayerId: aIsWhite ? playerA.id : playerB.id,
      blackPlayerId: aIsWhite ? playerB.id : playerA.id,
      result: g.result,
      gameId: g.id,
      tournamentId: null
    })
  }

  // 2. Direct pairings inside shared Chess-Results crosstables (raw_json round columns)
  const tA = db.tournamentsForPlayer(playerA.id)
  const mapB = new Map(db.tournamentsForPlayer(playerB.id).map((t) => [t.id, t]))
  for (const t of tA) {
    if (!mapB.has(t.id)) continue
    const tPlayers = db.getTournamentPlayers(t.id)
    const entryA = tPlayers.find((p) => p.id === playerA.id)
    const entryB = tPlayers.find((p) => p.id === playerB.id)
    if (!entryA?.rawJson || !entryB?.rank) continue

    let rawObj: Record<string, unknown>
    try {
      rawObj = JSON.parse(entryA.rawJson) as Record<string, unknown>
    } catch {
      continue
    }

    for (const [col, val] of Object.entries(rawObj)) {
      if (!/^\d+\.?\s*rd$/i.test(col.trim())) continue
      const parsed = parseCrosstableRoundCell(String(val ?? ''))
      if (!parsed || parsed.oppRank !== entryB.rank) continue

      const roundNum = col.match(/\d+/)?.[0] ?? null
      const aIsWhite = parsed.color === 'w'
      // Skip if we already have a PGN for this exact event & result
      const alreadyInPgn = matchups.some(
        (m) =>
          m.source === 'pgn' &&
          m.result === parsed.result &&
          ((t.dateText && m.date && m.date.slice(0, 7) === t.dateText.slice(0, 7)) ||
            m.event.toLowerCase().includes(t.name.toLowerCase().slice(0, 14)))
      )
      if (alreadyInPgn) continue

      const dedupKey = `ct:${t.id}:${roundNum ?? ''}`
      if (seenKeys.has(dedupKey)) continue
      seenKeys.add(dedupKey)

      matchups.push({
        id: `ct-${t.id}-${roundNum ?? 'r'}`,
        source: 'crosstable',
        date: t.dateText,
        event: t.name,
        round: roundNum,
        whiteName: aIsWhite ? playerA.name : playerB.name,
        blackName: aIsWhite ? playerB.name : playerA.name,
        whitePlayerId: aIsWhite ? playerA.id : playerB.id,
        blackPlayerId: aIsWhite ? playerB.id : playerA.id,
        result: parsed.result,
        gameId: null,
        tournamentId: t.id
      })
    }
  }

  matchups.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))

  let winsA = 0
  let draws = 0
  let winsB = 0
  for (const m of matchups) {
    const out = outcomeForA(m.result, m.whitePlayerId === playerA.id)
    if (out === 'a') winsA += 1
    else if (out === 'draw') draws += 1
    else if (out === 'b') winsB += 1
  }

  return {
    total: matchups.length,
    winsA,
    draws,
    winsB,
    scoreA: winsA + draws * 0.5,
    scoreB: winsB + draws * 0.5,
    matchups
  }
}
