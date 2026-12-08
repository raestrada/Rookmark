import { describe, expect, it } from 'vitest'
import { buildPlayerOpeningTree, buildPlayerOpeningTreeAsync, getOpeningTreePath } from './openingTree'
import type { Game } from '../types'

function makeGame(id: string, white: string, black: string, result: string, moves: string): Game {
  return {
    id,
    pgn: `[Event "Test"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n${moves} ${result}`,
    white,
    black,
    result,
    event: 'Test',
    site: null,
    round: null,
    date: '2026-06-01',
    tournamentId: null,
    source: 'pgn',
    lichessId: null,
    lichessUrl: null,
    importedAt: '2026-06-01T00:00:00Z'
  }
}

describe('buildPlayerOpeningTree', () => {
  const player = { name: 'Estrada Cortes Victoria Sofia', normalizedName: 'estrada cortes victoria sofia' }
  const games = [
    makeGame('g1', 'Estrada Cortes, Victoria Sofia', 'Rival 1', '1-0', '1. e4 e5 2. Nf3 Nc6'),
    makeGame('g2', 'Estrada Cortes, Victoria Sofia', 'Rival 2', '0-1', '1. e4 c5 2. Nf3 d6'),
    makeGame('g3', 'Rival 3', 'Estrada Cortes, Victoria Sofia', '0-1', '1. d4 d5 2. c4 e6')
  ]

  it('builds a move trie with W/D/L stats and color filtering', () => {
    const whiteTree = buildPlayerOpeningTree(player, games, 'w')
    expect(whiteTree.games).toBe(2)
    expect(whiteTree.children).toHaveLength(1)
    expect(whiteTree.children[0].san).toBe('e4')
    expect(whiteTree.children[0].wins).toBe(1)
    expect(whiteTree.children[0].losses).toBe(1)
    expect(whiteTree.children[0].scorePercent).toBe(50)

    const { node } = getOpeningTreePath(whiteTree, ['e4', 'e5'])
    expect(node.games).toBe(1)
    expect(node.wins).toBe(1)
    expect(node.scorePercent).toBe(100)

    const blackTree = buildPlayerOpeningTree(player, games, 'b')
    expect(blackTree.games).toBe(1)
    expect(blackTree.children[0].san).toBe('d4')
    expect(blackTree.children[0].wins).toBe(1)
  })

  it('builds asynchronously with exact parity and AbortSignal cancellation', async () => {
    const syncTree = buildPlayerOpeningTree(player, games, 'w')
    const progress: Array<[number, number]> = []
    const asyncTree = await buildPlayerOpeningTreeAsync(player, games, 'w', 16, {
      onProgress: (done, total) => progress.push([done, total])
    })

    expect(asyncTree).toEqual(syncTree)
    expect(progress[progress.length - 1]).toEqual([games.length, games.length])

    const controller = new AbortController()
    controller.abort()
    await expect(
      buildPlayerOpeningTreeAsync(player, games, 'all', 16, { signal: controller.signal })
    ).rejects.toThrow()
  })
})
