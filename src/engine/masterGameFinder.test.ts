import { describe, expect, it, vi, afterEach } from 'vitest'
import { Chess } from 'chess.js'
import type { FollowedPlayer, Game } from '../types'
import { buildPlayerCoachingProfile } from './playerProfile'
import { CURATED_MASTER_GAMES } from './curatedMasterGames'
import {
  buildPlayerStudyBrief,
  discoverMasterGame,
  shortDisplayName
} from './masterGameFinder'

const MOCK_PLAYER: FollowedPlayer = {
  id: 'p-fav',
  fideId: '3464687',
  name: 'ESTRADA CORTES, Victoria Sofia',
  normalizedName: 'estrada cortes victoria sofia',
  federation: 'CHI',
  title: null,
  sex: 'F',
  birthYear: 2012,
  club: 'Club Ejemplo',
  followedAt: '2026-01-01T00:00:00Z',
  note: null,
  tournamentsCount: 3,
  averageScore: 4.5,
  averageScorePercent: 64,
  latestTournament: 'Torneo Nacional'
}

const SAMPLE_PLAYER_GAME: Game = {
  id: 'g-1',
  tournamentId: null,
  white: 'ESTRADA CORTES, Victoria Sofia',
  black: 'Rival, Test',
  event: 'Torneo',
  site: null,
  date: '2026.02.10',
  result: '1-0',
  round: '1',
  pgn: `[Event "Torneo"]
[White "ESTRADA CORTES, Victoria Sofia"]
[Black "Rival, Test"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+ 8. Nbxd2 d5 9. exd5 Nxd5 10. O-O O-O 1-0`,
  source: 'pgn',
  lichessId: null,
  lichessUrl: null,
  importedAt: '2026-02-10T00:00:00Z',
  timeControl: 'standard'
}

describe('CURATED_MASTER_GAMES integrity', () => {
  it('contains unique IDs and 100% legal PGNs verified by chess.js', () => {
    const ids = new Set<string>()
    for (const game of CURATED_MASTER_GAMES) {
      expect(ids.has(game.id)).toBe(false)
      ids.add(game.id)

      const chess = new Chess()
      expect(() => chess.loadPgn(game.pgn), `Invalid PGN in ${game.id}`).not.toThrow()
      expect(chess.history().length, `Too few plies in ${game.id}`).toBeGreaterThanOrEqual(24)
      expect(game.watchForEs.length).toBeGreaterThanOrEqual(2)
      expect(game.watchForEn.length).toBeGreaterThanOrEqual(2)
    }
  })
})

describe('masterGameFinder', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('formats comma-separated player names cleanly', () => {
    expect(shortDisplayName('ESTRADA CORTES, Victoria Sofia')).toBe('Victoria Estrada')
    expect(shortDisplayName('Magnus Carlsen')).toBe('Magnus Carlsen')
  })

  it('builds a study brief even when no games are Stockfish-analyzed yet', () => {
    const profile = buildPlayerCoachingProfile(MOCK_PLAYER, [SAMPLE_PLAYER_GAME], new Map())
    const brief = buildPlayerStudyBrief(MOCK_PLAYER, profile, [SAMPLE_PLAYER_GAME])

    expect(brief.playerId).toBe(MOCK_PLAYER.id)
    expect(brief.shortName).toBe('Victoria Estrada')
    expect(brief.topOpening?.eco).toBe('C53')
    expect(brief.seeds.length).toBeGreaterThan(2)
  })

  it('never repeats a curated game until the full pool is exhausted, then resets cleanly', async () => {
    const profile = buildPlayerCoachingProfile(MOCK_PLAYER, [SAMPLE_PLAYER_GAME], new Map())
    const brief = buildPlayerStudyBrief(MOCK_PLAYER, profile, [SAMPLE_PLAYER_GAME])

    const seen = new Set<string>()
    for (let i = 0; i < CURATED_MASTER_GAMES.length; i += 1) {
      const rec = await discoverMasterGame({
        brief,
        angle: 'balanced',
        seenKeys: seen,
        preferOffline: true,
        random: () => 0.37
      })
      expect(seen.has(rec.key)).toBe(false)
      expect(rec.historyReset).toBe(false)
      seen.add(rec.key)
    }

    expect(seen.size).toBe(CURATED_MASTER_GAMES.length)

    // Next roll after exhausting all curated games resets gracefully
    const afterExhaust = await discoverMasterGame({
      brief,
      angle: 'improve',
      seenKeys: seen,
      preferOffline: true,
      random: () => 0.42
    })
    expect(afterExhaust.historyReset).toBe(true)
    expect(afterExhaust.parsedGame.pgn).toContain('1.')
  })

  it('discovers unseen GM games from Lichess Masters API and skips seen IDs', async () => {
    const profile = buildPlayerCoachingProfile(MOCK_PLAYER, [SAMPLE_PLAYER_GAME], new Map())
    const brief = buildPlayerStudyBrief(MOCK_PLAYER, profile, [SAMPLE_PLAYER_GAME])

    const sampleMasterPgn = `[Event "Tata Steel Masters"]
[White "Carlsen, Magnus"]
[Black "Caruana, Fabiano"]
[Result "1-0"]
[ECO "C53"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O a6 7. a4 Ba7 8. Re1 O-O
9. h3 h6 10. Nbd2 Re8 11. Nf1 Be6 12. Bxe6 Rxe6 13. Be3 Bxe3 14. Nxe3 d5 1-0`

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('explorer.lichess.ovh/masters?')) {
        return new Response(
          JSON.stringify({
            opening: { eco: 'C53', name: 'Italian Game: Classical' },
            moves: [],
            topGames: [
              {
                id: 'already1',
                winner: 'white',
                white: { name: 'Kasparov, G.', rating: 2800 },
                black: { name: 'Anand, V.', rating: 2780 },
                year: 2000
              },
              {
                id: 'freshgm2',
                winner: 'white',
                white: { name: 'Carlsen, M.', rating: 2850 },
                black: { name: 'Caruana, F.', rating: 2800 },
                year: 2023
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('explorer.lichess.ovh/masters/pgn/freshgm2')) {
        return new Response(sampleMasterPgn, { status: 200 })
      }
      return new Response('', { status: 404 })
    })

    const rec = await discoverMasterGame({
      brief,
      angle: 'balanced',
      seenKeys: ['lichess:already1'],
      random: () => 0.8 // > 0.25 so it tries Lichess Masters online
    })

    expect(fetchMock).toHaveBeenCalled()
    expect(rec.source).toBe('lichess-masters')
    expect(rec.key).toBe('lichess:freshgm2')
    expect(rec.lichessUrl).toBe('https://lichess.org/freshgm2')
    expect(rec.white).toContain('Carlsen')
    expect(rec.parsedGame.lichessId).toBe('freshgm2')
  })
})
