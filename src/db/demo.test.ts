import path from 'node:path'
import initSqlJs from 'sql.js'
import { describe, expect, it } from 'vitest'
import { RookmarkDatabase } from './database'
import { seedDemoData } from './demo'

async function createTestDb(): Promise<RookmarkDatabase> {
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(process.cwd(), 'node_modules/sql.js/dist', file)
  })
  const raw = new SQL.Database()
  raw.run(`
    CREATE TABLE tournaments (id TEXT PRIMARY KEY, name TEXT NOT NULL, source_url TEXT, federation TEXT, date_text TEXT, year INTEGER, imported_at TEXT NOT NULL, filename TEXT, players_count INTEGER NOT NULL DEFAULT 0, is_demo INTEGER NOT NULL DEFAULT 0, current_round INTEGER, total_rounds INTEGER, is_final INTEGER NOT NULL DEFAULT 0, last_source_update TEXT, source_key TEXT, auto_update INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE players (id TEXT PRIMARY KEY, fide_id TEXT, name TEXT NOT NULL, normalized_name TEXT NOT NULL, federation TEXT, title TEXT, sex TEXT, birth_year INTEGER, club TEXT);
    CREATE TABLE tournament_players (tournament_id TEXT NOT NULL, player_id TEXT NOT NULL, rank INTEGER, rating_used INTEGER, fide_rating INTEGER, national_rating INTEGER, points REAL, performance INTEGER, board INTEGER, age INTEGER, raw_json TEXT, snapshot_round INTEGER, PRIMARY KEY (tournament_id, player_id));
    CREATE TABLE tournament_snapshots (id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL, round INTEGER, is_final INTEGER NOT NULL DEFAULT 0, snapshot_type TEXT, last_source_update TEXT, filename TEXT, players_count INTEGER NOT NULL DEFAULT 0, players_json TEXT, imported_at TEXT NOT NULL);
    CREATE TABLE games (id TEXT PRIMARY KEY, tournament_id TEXT, white TEXT NOT NULL, black TEXT NOT NULL, event TEXT, site TEXT, date TEXT, result TEXT NOT NULL, round TEXT, pgn TEXT NOT NULL, source TEXT NOT NULL, lichess_id TEXT, lichess_url TEXT, identity_key TEXT, time_control TEXT NOT NULL DEFAULT 'standard', imported_at TEXT NOT NULL);
    CREATE TABLE tournament_pairings (id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL, round INTEGER NOT NULL, board INTEGER, white_name TEXT NOT NULL, black_name TEXT NOT NULL, white_player_id TEXT, black_player_id TEXT, white_title TEXT, black_title TEXT, white_rating INTEGER, black_rating INTEGER, white_points REAL, black_points REAL, result TEXT NOT NULL, source TEXT, imported_at TEXT NOT NULL, UNIQUE(tournament_id, round, board));
    CREATE TABLE player_clubs (player_id TEXT NOT NULL, club TEXT NOT NULL, normalized_club TEXT NOT NULL, first_seen TEXT, last_seen TEXT, last_tournament_id TEXT, last_tournament_date TEXT, observations INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (player_id, normalized_club));
    CREATE TABLE game_analyses (game_id TEXT PRIMARY KEY, depth INTEGER NOT NULL, analysis_json TEXT NOT NULL, analyzed_at TEXT NOT NULL);
    CREATE TABLE game_player_links (game_id TEXT NOT NULL, player_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (game_id, player_id));
    CREATE TABLE follows (player_id TEXT PRIMARY KEY, note TEXT, created_at TEXT NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE saved_filters (id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
  `)
  return RookmarkDatabase.fromSqlJsDatabase(raw)
}

describe('seedDemoData', () => {
  it('seeds 3 followed players, analyzed linked PGNs, AI reports, and clears cleanly on reset', async () => {
    const db = await createTestDb()
    const count = await seedDemoData(db)

    expect(count).toBe(3)
    const stats = await db.stats()
    expect(stats.tournaments).toBe(3)
    expect(stats.following).toBe(3)
    expect(stats.games).toBe(8)

    const tournaments = db.listTournaments()
    expect(tournaments.every((t) => t.isDemo)).toBe(true)

    const following = db.listFollowing()
    expect(following.map((p) => p.name).sort()).toEqual([
      'Anika Sharma',
      'Lucía Valdés',
      'Mateus Ferreira'
    ])

    for (const player of following) {
      const gameIds = Array.from(db.gameIdsForPlayer(player.id))
      expect(gameIds.length).toBeGreaterThanOrEqual(3)
      const coachThread = db.getSetting(`ai_coach_thread:${player.id}`)
      expect(coachThread).toBeTruthy()
      const firstAnalysis = db.getGameAnalysis(gameIds[0])
      expect(firstAnalysis?.analysis.moves.length).toBeGreaterThan(10)
    }

    const lucia = following.find((p) => p.name === 'Lucía Valdés')!
    const mateus = following.find((p) => p.name === 'Mateus Ferreira')!
    const sortedPair = [lucia.id, mateus.id].sort()
    expect(db.getSetting(`ai_compare_thread:${sortedPair[0]}:${sortedPair[1]}`)).toBeTruthy()
    const openTournament = tournaments.find((t) => t.name.includes('Rookmark Open'))!
    expect(db.getSetting(`ai_tournament_prediction:${openTournament.id}`)).toBeTruthy()

    const sqlSessionsRaw = db.getSetting('ai_sql_assistant_sessions')
    expect(sqlSessionsRaw).toBeTruthy()
    expect(sqlSessionsRaw).toContain('<svg')

    await db.clearAllData()
    const afterStats = await db.stats()
    expect(afterStats).toEqual({ tournaments: 0, players: 0, games: 0, following: 0 })
    expect(db.getSetting('ai_sql_assistant_sessions')).toBeNull()
    expect(db.getSetting(`ai_coach_thread:${lucia.id}`)).toBeNull()
  })
})
