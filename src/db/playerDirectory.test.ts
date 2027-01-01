import path from 'node:path'
import initSqlJs from 'sql.js'
import { describe, expect, it, vi } from 'vitest'
import { RookmarkDatabase } from './database'

async function openTestDb() {
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(process.cwd(), 'node_modules/sql.js/dist', file)
  })
  const raw = new SQL.Database()
  raw.run(`
    CREATE TABLE players (id TEXT PRIMARY KEY, fide_id TEXT, name TEXT NOT NULL, normalized_name TEXT NOT NULL, federation TEXT, title TEXT, sex TEXT, birth_year INTEGER, club TEXT);
    CREATE TABLE player_clubs (player_id TEXT NOT NULL, club TEXT NOT NULL, normalized_club TEXT NOT NULL, first_seen TEXT, last_seen TEXT, last_tournament_id TEXT, last_tournament_date TEXT, observations INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (player_id, normalized_club));
    CREATE TABLE follows (player_id TEXT PRIMARY KEY, note TEXT, created_at TEXT NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE tournaments (id TEXT PRIMARY KEY, name TEXT NOT NULL, imported_at TEXT NOT NULL, total_rounds INTEGER, is_demo INTEGER NOT NULL DEFAULT 0, date_text TEXT, year INTEGER);
    CREATE TABLE tournament_players (tournament_id TEXT NOT NULL, player_id TEXT NOT NULL, rank INTEGER, rating_used INTEGER, fide_rating INTEGER, national_rating INTEGER, points REAL, performance INTEGER, board INTEGER, age INTEGER, raw_json TEXT, snapshot_round INTEGER, PRIMARY KEY (tournament_id, player_id));
    CREATE TABLE games (id TEXT PRIMARY KEY, tournament_id TEXT, white TEXT NOT NULL, black TEXT NOT NULL, event TEXT, site TEXT, date TEXT, result TEXT NOT NULL, round TEXT, pgn TEXT NOT NULL, source TEXT NOT NULL, lichess_id TEXT, lichess_url TEXT, identity_key TEXT, time_control TEXT NOT NULL DEFAULT 'standard', imported_at TEXT NOT NULL);
    CREATE TABLE game_analyses (game_id TEXT PRIMARY KEY, depth INTEGER NOT NULL, analysis_json TEXT NOT NULL, analyzed_at TEXT NOT NULL);
    CREATE TABLE game_player_links (game_id TEXT NOT NULL, player_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (game_id, player_id));
  `)
  const db = RookmarkDatabase.fromSqlJsDatabase(raw)
  return { db, raw }
}

async function seed() {
  const { db, raw } = await openTestDb()
  raw.run(`
    INSERT INTO players(id, fide_id, name, normalized_name, federation, title, sex, birth_year, club) VALUES
      ('p1', '1503014', 'Carlsen, Magnus', 'carlsen magnus', 'NOR', 'GM', 'M', 1990, 'Oslo'),
      ('p2', '3801234', 'Pérez, Ana', 'perez ana', 'PER', NULL, 'F', 2004, 'Lima Chess'),
      ('p3', NULL, 'Doe, John', 'doe john', 'USA', NULL, 'M', 1998, NULL);
    INSERT INTO settings(key, value) VALUES ('primary_favorite_player_id', 'p1');
    INSERT INTO follows(player_id, note, created_at) VALUES ('p1', NULL, '2026-01-01T00:00:00.000Z');
    INSERT INTO tournaments(id, name, imported_at, total_rounds) VALUES
      ('t1', 'Rookmark Open', '2026-01-01T00:00:00.000Z', 9),
      ('t2', 'Lima Rapid', '2026-02-01T00:00:00.000Z', 7);
    INSERT INTO tournament_players(tournament_id, player_id, fide_rating, points) VALUES
      ('t1', 'p1', 2830, 7),
      ('t2', 'p2', 2200, 5.5);
    INSERT INTO game_player_links(game_id, player_id, created_at) VALUES
      ('g1', 'p1', '2026-01-01T00:00:00.000Z'),
      ('g2', 'p1', '2026-01-01T00:00:00.000Z'),
      ('g3', 'p2', '2026-02-01T00:00:00.000Z');
  `)
  return { db, raw }
}

describe('player directory search', () => {
  it('searches the full directory with rating, games and follow state', async () => {
    const { db } = await seed()
    const results = db.searchPlayers('carlsen')

    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({
      id: 'p1',
      name: 'Carlsen, Magnus',
      federation: 'NOR',
      rating: 2830,
      fideRating: 2830,
      tournamentsCount: 1,
      gamesCount: 2,
      isFollowed: true,
      isPrimary: true
    })
  })

  it('matches federation, club and FIDE id', async () => {
    const { db } = await seed()

    expect(db.searchPlayers('PER').map((p) => p.id)).toContain('p2')
    expect(db.searchPlayers('lima').map((p) => p.id)).toContain('p2')
    expect(db.searchPlayers('3801234').map((p) => p.id)).toEqual(['p2'])
  })

  it('excludes the player already selected on the other side', async () => {
    const { db } = await seed()
    expect(db.searchPlayers('', { excludeId: 'p1' }).map((p) => p.id)).not.toContain('p1')
  })

  it('paginates the full directory and returns the total count', async () => {
    const { db } = await seed()
    const first = db.searchPlayersPage('', { limit: 1, offset: 0, sort: 'name', direction: 'asc' })
    const second = db.searchPlayersPage('', { limit: 1, offset: 1, sort: 'name', direction: 'asc' })

    expect(first.total).toBe(3)
    expect(first.entries).toHaveLength(1)
    expect(second.entries).toHaveLength(1)
    expect(second.entries[0].id).not.toBe(first.entries[0].id)
  })

  it('filters by federation and follow state', async () => {
    const { db } = await seed()

    expect(db.searchPlayersPage('', { federation: 'PER' }).total).toBe(1)
    expect(db.searchPlayersPage('', { followed: 'followed' }).entries.map((p) => p.id)).toEqual(['p1'])
    expect(db.searchPlayersPage('', { followed: 'unfollowed' }).total).toBe(2)
  })

  it('filters players with and without tournament/PGN information', async () => {
    const { db, raw } = await seed()
    raw.run(`
      INSERT INTO players(id, fide_id, name, normalized_name, federation) VALUES
        ('p4', NULL, 'Tournament Only', 'tournament only', 'ESP'),
        ('p5', NULL, 'Pgns Only', 'pgns only', 'ESP');
      INSERT INTO tournament_players(tournament_id, player_id, points) VALUES ('t1', 'p4', 3);
      INSERT INTO game_player_links(game_id, player_id, created_at) VALUES ('g4', 'p5', '2026-03-01T00:00:00.000Z');
    `)

    expect(
      db
        .searchPlayersPage('', { info: 'with' })
        .entries.map((p) => p.id)
        .sort()
    ).toEqual(['p1', 'p2', 'p4', 'p5'])
    expect(db.searchPlayersPage('', { info: 'without' }).entries.map((p) => p.id)).toEqual(['p3'])
    expect(
      db
        .searchPlayersPage('', { info: 'tournaments' })
        .entries.map((p) => p.id)
        .sort()
    ).toEqual(['p1', 'p2', 'p4'])
    expect(
      db
        .searchPlayersPage('', { info: 'pgns' })
        .entries.map((p) => p.id)
        .sort()
    ).toEqual(['p1', 'p2', 'p5'])
    expect(
      db
        .searchPlayersPage('', { info: 'both' })
        .entries.map((p) => p.id)
        .sort()
    ).toEqual(['p1', 'p2'])
  })

  it('returns score, latest event and follow metadata for the merged directory', async () => {
    const { db } = await seed()
    const carlsen = db.searchPlayersPage('carlsen', { sort: 'name', direction: 'asc' }).entries[0]

    expect(carlsen).toMatchObject({
      averageScorePercent: 77.8,
      latestTournament: 'Rookmark Open',
      followedAt: '2026-01-01T00:00:00.000Z'
    })
  })

  it('sorts by score and recent follow while pinning the primary favorite', async () => {
    const { db } = await seed()

    const byScore = db.searchPlayersPage('', { sort: 'score', direction: 'desc' })
    expect(byScore.entries[0].id).toBe('p1')
    expect(byScore.entries.map((p) => p.id).indexOf('p3')).toBeGreaterThan(0)

    const byRecent = db.searchPlayersPage('', { sort: 'recent', direction: 'desc' })
    expect(byRecent.entries[0].id).toBe('p1')
  })

  it('lists federations present in the directory', async () => {
    const { db } = await seed()
    expect(
      db
        .listPlayerFederations()
        .map((row) => row.federation)
        .sort()
    ).toEqual(['NOR', 'PER', 'USA'])
  })

  it('filters the directory by FIDE birth-year age category', async () => {
    const { db, raw } = await seed()
    const year = new Date().getFullYear()
    raw.run(
      `INSERT INTO players(id, fide_id, name, normalized_name, federation, title, sex, birth_year, club) VALUES
        ('p-u10-cut', NULL, 'U10 Cutoff Player', 'u10 cutoff player', 'CHI', NULL, 'M', ${year - 10}, NULL),
        ('p-u12-cut', NULL, 'U12 Cutoff Player', 'u12 cutoff player', 'CHI', NULL, 'M', ${year - 12}, NULL),
        ('p-noage', NULL, 'No Age Player', 'no age player', 'CHI', NULL, 'M', NULL, NULL)`
    )

    expect(db.searchPlayersPage('', { ageGroup: 'u10' }).entries.map((entry) => entry.id)).toEqual(['p-u10-cut'])
    expect(
      db
        .searchPlayersPage('', { ageGroup: 'u12' })
        .entries.map((entry) => entry.id)
        .sort()
    ).toEqual(['p-u10-cut', 'p-u12-cut'])
    expect(
      db
        .searchPlayersPage('', { ageGroup: 'absolute' })
        .entries.map((entry) => entry.id)
        .sort()
    ).toEqual(['p1', 'p2', 'p3'])
    expect(db.searchPlayersPage('', { ageGroup: 'unknown' }).entries.map((entry) => entry.id)).toEqual(['p-noage'])
  })

  it('uses the real FIDE rating as the primary directory rating', async () => {
    const { db, raw } = await seed()
    raw.run(
      `INSERT INTO settings(key, value) VALUES ('player_fide:p2', '{"fideId":"3801234","standard":null,"rapid":2310,"blitz":2280}')`
    )

    const player = db.searchPlayers('3801234')[0]
    expect(player.rating).toBe(2200)
    expect(player.fideRating).toBe(2310)
  })

  it('keeps club history and displays the most recent club', async () => {
    const { db } = await seed()

    await db.recordPlayerClub('p2', 'Lima Chess', { tournamentDate: '2026-02-01' })
    await db.recordPlayerClub('p2', 'Club De Ajedrez Chile', { tournamentDate: '2026-09-12' })

    const clubs = db.getPlayerClubs('p2')
    expect(clubs.map((club) => club.club)).toEqual(['Club De Ajedrez Chile', 'Lima Chess'])
    expect(db.getPlayerRecord('p2')?.club).toBe('Club De Ajedrez Chile')
  })

  it('refreshes stale tournament ages after a birth-year update', async () => {
    const { db, raw } = await seed()
    raw.run(`UPDATE tournament_players SET age = 99 WHERE player_id = 'p1' AND tournament_id = 't1'`)
    raw.run(`UPDATE players SET birth_year = 2000 WHERE id = 'p1'`)

    db.refreshTournamentAges('t1')

    const player = db.getTournamentPlayers('t1').find((entry) => entry.id === 'p1')
    expect(player?.age).toBe(26)
  })

  it('resolves non-followed players with aggregate tournament data', async () => {
    const { db } = await seed()
    const record = db.getPlayerRecord('p2')

    expect(record).not.toBeNull()
    expect(record).toMatchObject({
      id: 'p2',
      name: 'Pérez, Ana',
      federation: 'PER',
      tournamentsCount: 1
    })
    expect(record?.averageScore).toBeCloseTo(5.5)
    expect(record?.averageScorePercent).toBeCloseTo(78.6, 1)
    expect(record?.latestTournament).toBe('Lima Rapid')
  })

  it('detects demo workspaces via indexed EXISTS queries', async () => {
    const { db, raw } = await seed()
    // Mixed/real tournaments -> not demo workspace
    expect(db.isDemoWorkspace()).toBe(false)

    // When all existing tournaments are flagged is_demo = 1 -> demo workspace
    raw.run(`UPDATE tournaments SET is_demo = 1`)
    expect(db.isDemoWorkspace()).toBe(true)

    // Empty tournaments table -> not demo workspace
    raw.run(`DELETE FROM tournaments`)
    expect(db.isDemoWorkspace()).toBe(false)
  })

  it('coalesces nested writes inside db.batch() and returns the callback value', async () => {
    const { db } = await seed()
    const result = await db.batch(async () => {
      await db.recordPlayerClub('p3', 'Club A', { tournamentDate: '2026-01-01' })
      await db.batch(async () => {
        await db.recordPlayerClub('p3', 'Club B', { tournamentDate: '2026-03-01' })
      })
      return 'done'
    })

    expect(result).toBe('done')
    expect(db.getPlayerClubs('p3').map((c) => c.club)).toEqual(['Club B', 'Club A'])
  })

  it('aggregates club performance, titles and current members', async () => {
    const { db, raw } = await seed()
    await db.recordPlayerClub('p1', 'Oslo', { tournamentDate: '2026-01-01' })
    await db.recordPlayerClub('p2', 'Oslo', { tournamentDate: '2026-02-01' })
    raw.run(
      `UPDATE tournament_players SET rank = 1, performance = 2500 WHERE tournament_id = 't1' AND player_id = 'p1'`
    )
    raw.run(
      `UPDATE tournament_players SET rank = 2, performance = 2300 WHERE tournament_id = 't2' AND player_id = 'p2'`
    )

    const oslo = db.listClubSummaries().find((club) => club.key === 'oslo')
    expect(oslo).toMatchObject({
      playerCount: 2,
      averageRating: 2515,
      averageFideRating: 2515,
      tournaments: 2,
      titles: 1,
      podiums: 2
    })
    expect(oslo?.averagePerformance).toBeCloseTo(2400)
    expect(oslo?.averageScorePercent).toBeCloseTo(78.2, 1)

    const detail = db.getClubDetail('oslo')
    expect(detail?.players.map((player) => player.id).sort()).toEqual(['p1', 'p2'])
    expect(detail?.wins).toHaveLength(1)
    expect(detail?.wins[0]).toMatchObject({ tournamentId: 't1', playerId: 'p1' })

    raw.run(
      `INSERT INTO settings(key, value) VALUES ('player_fide:p1', '{"fideId":"1503014","standard":null,"rapid":null,"blitz":null}')`
    )
    const unrated = db.listClubSummaries().find((club) => club.key === 'oslo')
    expect(unrated?.averageRating).toBe(2200)
    expect(unrated?.averageFideRating).toBe(2200)
    const unratedDetail = db.getClubDetail('oslo')
    expect(unratedDetail?.players.find((player) => player.id === 'p1')?.fideRating).toBeNull()
  })

  it('hydrates standard, rapid and blitz ratings in one bulk request', async () => {
    const { db } = await seed()
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            players: [
              {
                fideId: '1503014',
                name: 'Carlsen, Magnus',
                federation: 'NOR',
                title: 'GM',
                birthYear: 1990,
                standard: 2830,
                rapid: 2800,
                blitz: 2850
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    )
    vi.stubGlobal('fetch', fetchMock)
    try {
      const saved = await db.syncFideProfilesForPlayers(['p1'])
      expect(saved).toBe(1)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(db.getPlayerFideProfile('p1')).toMatchObject({
        standard: 2830,
        rapid: 2800,
        blitz: 2850
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('loads game summaries without PGN and fetches full games on demand', async () => {
    const { db, raw } = await seed()
    raw.run(
      `INSERT INTO games(id, white, black, result, pgn, source, imported_at) VALUES ('g-summary', 'Carlsen', 'Opponent', '1-0', '1. e4 e5 1-0', 'pgn', '2026-01-01T00:00:00Z')`
    )
    const summaries = db.listGameSummaries('', 10)
    expect(summaries.length).toBeGreaterThan(0)
    expect(summaries.every((game) => game.pgn === '')).toBe(true)
    const full = db.getGamesByIds(summaries.map((game) => game.id))
    expect(full).toHaveLength(summaries.length)
    expect(full.every((game) => game.pgn.length > 0)).toBe(true)
  })

  it('extracts lightweight Stockfish summaries via json_extract and caches them', async () => {
    const { db, raw } = await seed()
    raw.run(
      `INSERT INTO games(id, white, black, result, pgn, source, imported_at) VALUES ('g1', 'Carlsen', 'Opponent', '1-0', '1. e4 e5 1-0', 'pgn', '2026-01-01T00:00:00Z')`
    )
    raw.run(`INSERT INTO game_analyses(game_id, depth, analysis_json, analyzed_at) VALUES (?, ?, ?, ?)`, [
      'g1',
      12,
      JSON.stringify({
        whiteAccuracy: 94.2,
        blackAccuracy: 86.5,
        whiteAcpl: 11,
        blackAcpl: 28,
        whiteBlunders: 0,
        blackBlunders: 2,
        whiteMistakes: 1,
        blackMistakes: 3,
        style: { white: { brilliantMoves: 1 }, black: { brilliantMoves: 0 } },
        opening: { eco: 'C50', name: 'Italian Game' },
        moves: [{}, {}, {}, {}]
      }),
      '2026-01-02T00:00:00Z'
    ])

    const summaries = db.getGameAnalysisSummaries(['g1'])
    const g1 = summaries.get('g1')
    expect(g1).toMatchObject({
      gameId: 'g1',
      depth: 12,
      whiteAccuracy: 94.2,
      blackAccuracy: 86.5,
      whiteBlunders: 0,
      blackBlunders: 2,
      whiteBrilliant: 1,
      blackBrilliant: 0,
      openingEco: 'C50',
      openingName: 'Italian Game',
      plies: 4
    })

    // Cached read avoids SQLite errors/changes even if DB row is removed
    raw.run(`DELETE FROM game_analyses WHERE game_id = 'g1'`)
    expect(db.getGameAnalysisSummaries(['g1']).get('g1')?.openingEco).toBe('C50')
  })
})
