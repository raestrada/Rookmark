import path from 'node:path'
import initSqlJs from 'sql.js'
import { describe, expect, it } from 'vitest'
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
    CREATE TABLE tournaments (id TEXT PRIMARY KEY, name TEXT NOT NULL, imported_at TEXT NOT NULL, total_rounds INTEGER);
    CREATE TABLE tournament_players (tournament_id TEXT NOT NULL, player_id TEXT NOT NULL, rank INTEGER, rating_used INTEGER, fide_rating INTEGER, national_rating INTEGER, points REAL, performance INTEGER, board INTEGER, age INTEGER, raw_json TEXT, snapshot_round INTEGER, PRIMARY KEY (tournament_id, player_id));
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

  it('lists federations present in the directory', async () => {
    const { db } = await seed()
    expect(db.listPlayerFederations().map((row) => row.federation).sort()).toEqual(['NOR', 'PER', 'USA'])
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
})
