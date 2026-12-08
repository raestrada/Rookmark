import type { FollowedPlayer, Game } from '../types'
import { createFrameBudget } from '../lib/asyncYield'
import { buildReplay } from '../lib/pgn'
import { START_FEN } from '../lib/utils'
import { detectPlayerSide } from './playerProfile'

export interface OpeningTreeSampleGame {
  id: string
  white: string
  black: string
  result: string
  event: string | null
  date: string | null
}

export interface OpeningTreeNode {
  san: string
  from: string | null
  to: string | null
  fen: string
  ply: number
  games: number
  wins: number
  draws: number
  losses: number
  scorePercent: number
  sampleGames: OpeningTreeSampleGame[]
  children: OpeningTreeNode[]
}

export type OpeningColorFilter = 'all' | 'w' | 'b'

function outcomeForSide(result: string, side: 'w' | 'b'): 'win' | 'draw' | 'loss' | null {
  const clean = result.trim()
  if (clean === '1/2-1/2' || clean === '½-½') return 'draw'
  if (clean === '1-0') return side === 'w' ? 'win' : 'loss'
  if (clean === '0-1') return side === 'b' ? 'win' : 'loss'
  return null
}

interface MutableNode {
  san: string
  from: string | null
  to: string | null
  fen: string
  ply: number
  games: number
  wins: number
  draws: number
  losses: number
  sampleGames: OpeningTreeSampleGame[]
  children: Map<string, MutableNode>
}

function finalizeNode(node: MutableNode): OpeningTreeNode {
  const decided = node.wins + node.draws + node.losses
  const scorePercent = decided > 0 ? Math.round(((node.wins + node.draws * 0.5) / decided) * 100) : 0
  const children = [...node.children.values()]
    .map(finalizeNode)
    .sort((a, b) => b.games - a.games || b.scorePercent - a.scorePercent || a.san.localeCompare(b.san))
  return {
    san: node.san,
    from: node.from,
    to: node.to,
    fen: node.fen,
    ply: node.ply,
    games: node.games,
    wins: node.wins,
    draws: node.draws,
    losses: node.losses,
    scorePercent,
    sampleGames: node.sampleGames,
    children
  }
}

function createRootNode(): MutableNode {
  return {
    san: 'root',
    from: null,
    to: null,
    fen: START_FEN,
    ply: 0,
    games: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    sampleGames: [],
    children: new Map()
  }
}

function addGameToOpeningTree(
  root: MutableNode,
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>,
  game: Game,
  colorFilter: OpeningColorFilter,
  maxPlies: number
): void {
  const side = detectPlayerSide(player, game)
  if (!side) return
  if (colorFilter !== 'all' && side !== colorFilter) return

  let replay
  try {
    replay = buildReplay(game.pgn)
  } catch {
    return
  }
  if (!replay.moves.length) return

  const outcome = outcomeForSide(game.result, side)
  const sample: OpeningTreeSampleGame = {
    id: game.id,
    white: game.white,
    black: game.black,
    result: game.result,
    event: game.event,
    date: game.date
  }

  const recordOutcome = (node: MutableNode) => {
    node.games += 1
    if (outcome === 'win') node.wins += 1
    else if (outcome === 'draw') node.draws += 1
    else if (outcome === 'loss') node.losses += 1
    if (node.sampleGames.length < 6) node.sampleGames.push(sample)
  }

  recordOutcome(root)
  let cursor = root
  const limit = Math.min(maxPlies, replay.moves.length)
  for (let i = 0; i < limit; i += 1) {
    const m = replay.moves[i]
    let child = cursor.children.get(m.san)
    if (!child) {
      child = {
        san: m.san,
        from: m.from,
        to: m.to,
        fen: m.after,
        ply: i + 1,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        sampleGames: [],
        children: new Map()
      }
      cursor.children.set(m.san, child)
    }
    recordOutcome(child)
    cursor = child
  }
}

export function buildPlayerOpeningTree(
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>,
  games: Game[],
  colorFilter: OpeningColorFilter = 'all',
  maxPlies = 16
): OpeningTreeNode {
  const root = createRootNode()
  for (const game of games) {
    addGameToOpeningTree(root, player, game, colorFilter, maxPlies)
  }
  return finalizeNode(root)
}

export async function buildPlayerOpeningTreeAsync(
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>,
  games: Game[],
  colorFilter: OpeningColorFilter = 'all',
  maxPlies = 16,
  options?: {
    signal?: AbortSignal
    onProgress?: (done: number, total: number) => void
  }
): Promise<OpeningTreeNode> {
  const root = createRootNode()
  const budget = createFrameBudget(10)
  for (let i = 0; i < games.length; i += 1) {
    options?.signal?.throwIfAborted()
    addGameToOpeningTree(root, player, games[i], colorFilter, maxPlies)
    if ((i + 1) % 8 === 0 || i === games.length - 1) {
      options?.onProgress?.(i + 1, games.length)
    }
    if (i < games.length - 1) {
      await budget.maybeYield(options?.signal)
    }
  }
  return finalizeNode(root)
}

export function getOpeningTreePath(
  root: OpeningTreeNode,
  pathSans: string[]
): { node: OpeningTreeNode; trail: OpeningTreeNode[] } {
  const trail: OpeningTreeNode[] = []
  let current = root
  for (const san of pathSans) {
    const next = current.children.find((c) => c.san === san)
    if (!next) break
    trail.push(next)
    current = next
  }
  return { node: current, trail }
}
