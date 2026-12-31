import initSqlJs from 'sql.js'
import { describe, expect, it } from 'vitest'
import { RookmarkDatabase } from './database'
import { parsePgnGames } from '../lib/pgn'

async function createMemoryDb(): Promise<RookmarkDatabase> {
  const SQL = await initSqlJs()
  const raw = new SQL.Database()
  raw.run(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE tournaments (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, source_url TEXT, federation TEXT, date_text TEXT,
      year INTEGER, imported_at TEXT NOT NULL, filename TEXT, players_count INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0, current_round INTEGER, total_rounds INTEGER,
      is_final INTEGER NOT NULL DEFAULT 0, last_source_update TEXT, source_key TEXT,
      auto_update INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE players (
      id TEXT PRIMARY KEY, fide_id TEXT, name TEXT NOT NULL, normalized_name TEXT NOT NULL,
      federation TEXT, title TEXT, sex TEXT, birth_year INTEGER, club TEXT
    );
    CREATE TABLE player_clubs (
      player_id TEXT NOT NULL, club TEXT NOT NULL, normalized_club TEXT NOT NULL,
      country TEXT, first_seen TEXT, last_seen TEXT, PRIMARY KEY (player_id, normalized_club)
    );
    CREATE TABLE tournament_players (
      tournament_id TEXT NOT NULL, player_id TEXT NOT NULL, rank INTEGER, rating_used INTEGER,
      fide_rating INTEGER, national_rating INTEGER, points REAL, performance INTEGER, board INTEGER,
      age INTEGER, raw_json TEXT, snapshot_round INTEGER, PRIMARY KEY (tournament_id, player_id)
    );
    CREATE TABLE tournament_snapshots (
      id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL, round INTEGER, is_final INTEGER NOT NULL DEFAULT 0,
      snapshot_type TEXT, last_source_update TEXT, filename TEXT, players_count INTEGER NOT NULL DEFAULT 0,
      players_json TEXT, imported_at TEXT NOT NULL
    );
    CREATE TABLE tournament_pairings (
      id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL, round INTEGER NOT NULL, board INTEGER,
      white_name TEXT NOT NULL, black_name TEXT NOT NULL, white_title TEXT, black_title TEXT,
      white_rating INTEGER, black_rating INTEGER, white_points REAL, black_points REAL,
      result TEXT NOT NULL, white_player_id TEXT, black_player_id TEXT, source TEXT,
      imported_at TEXT NOT NULL
    );
    CREATE TABLE games (
      id TEXT PRIMARY KEY, tournament_id TEXT, white TEXT NOT NULL, black TEXT NOT NULL,
      event TEXT, site TEXT, date TEXT, result TEXT NOT NULL, round TEXT, pgn TEXT NOT NULL,
      source TEXT NOT NULL, lichess_id TEXT, lichess_url TEXT, identity_key TEXT,
      time_control TEXT NOT NULL DEFAULT 'standard', imported_at TEXT NOT NULL
    );
    CREATE TABLE game_analyses (
      game_id TEXT PRIMARY KEY, depth INTEGER NOT NULL, analysis_json TEXT NOT NULL, analyzed_at TEXT NOT NULL
    );
    CREATE TABLE game_player_links (
      game_id TEXT NOT NULL, player_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (game_id, player_id)
    );
    CREATE TABLE follows (player_id TEXT PRIMARY KEY, note TEXT, created_at TEXT NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE saved_filters (id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
  `)
  const db = RookmarkDatabase.fromSqlJsDatabase(raw)
  // Avoid IndexedDB persistence inside Node unit tests
  ;(db as unknown as { persist: () => Promise<void> }).persist = async () => undefined
  ;(db as unknown as { flushPersist: () => Promise<void> }).flushPersist = async () => undefined
  return db
}

describe('online_sessions & local coach organizer', () => {
  it('creates local students, saves online sessions, filters by player, updates notes and chat', async () => {
    const db = await createMemoryDb()
    const coach = await db.ensureLocalPlayer({ name: 'Profe Rodrigo', follow: true })
    const student = await db.ensureLocalPlayer({ name: 'Alumno Mateo', follow: true })
    expect(coach.id).toBeTruthy()
    expect(student.id).toBeTruthy()

    // Idempotent lookup by normalized name
    const studentAgain = await db.ensureLocalPlayer({ name: '  alumno   mateo ' })
    expect(studentAgain.id).toBe(student.id)

    const pgn = `[Event "Rookmark Live · 5+3"]\n[Site "Rookmark Live"]\n[Date "2026.12.31"]\n[White "Profe Rodrigo"]\n[Black "Alumno Mateo"]\n[Result "1-0"]\n[TimeControl "5+3"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 1-0`
    const parsed = parsePgnGames(pgn).games[0]
    const savedGame = await db.saveGame(parsed, null)

    const session = await db.saveOnlineSession({
      gameId: savedGame.id,
      roomCode: 'K7MP4Q9R',
      gameNumber: 1,
      playedAt: '2026-12-31T15:00:00.000Z',
      whiteName: 'Profe Rodrigo',
      blackName: 'Alumno Mateo',
      whitePlayerId: coach.id,
      blackPlayerId: student.id,
      myColor: 'w',
      result: '1-0',
      termination: 'resign',
      timeControlLabel: '5+3',
      unlimited: false,
      chat: [{ id: 'm1', sender: 'w', name: 'Profe Rodrigo', text: '¡Buena partida!', timestamp: 1000 }]
    })

    const byStudent = db.listOnlineSessions({ playerId: student.id })
    expect(byStudent).toHaveLength(1)
    expect(byStudent[0].whitePlayer?.name).toBe('Profe Rodrigo')
    expect(byStudent[0].blackPlayer?.name).toBe('Alumno Mateo')
    expect(byStudent[0].chat).toHaveLength(1)

    await db.updateOnlineSessionNotes(session.id, 'Revisar defensa Ruy López')
    await db.updateOnlineSessionChat(session.id, [
      ...byStudent[0].chat,
      { id: 'm2', sender: 'b', name: 'Alumno Mateo', text: 'Gracias profe!', timestamp: 2000 }
    ])

    const byNote = db.listOnlineSessions({ query: 'ruy lopez' })
    expect(byNote).toHaveLength(1)
    expect(byNote[0].notes).toBe('Revisar defensa Ruy López')
    expect(byNote[0].chat).toHaveLength(2)

    const fetchedByGame = db.getOnlineSessionByGameId(savedGame.id)
    expect(fetchedByGame?.id).toBe(session.id)

    await db.updateOnlineSessionPlayers(session.id, { whitePlayerId: coach.id, blackPlayerId: null })
    expect(db.listOnlineSessions({ playerId: student.id })).toHaveLength(0)

    await db.deleteOnlineSession(session.id, true)
    expect(db.listOnlineSessions()).toHaveLength(0)
    expect(db.getGame(savedGame.id)).toBeNull()
  })
})
