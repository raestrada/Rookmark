import type { Database, SqlValue } from 'sql.js'
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import type {
  Game,
  FollowedPlayer,
  ParsedGame,
  ParsedTournament,
  Player,
  PlayerFilters,
  Tournament,
  TournamentPlayer
} from '../types'
import { hashString, normalizeName, playerId } from '../lib/utils'

const IDB_NAME = 'rookmark-local'
const IDB_STORE = 'sqlite'
const IDB_KEY = 'main'

interface TournamentRow {
  id: string
  name: string
  source_url: string | null
  federation: string | null
  date_text: string | null
  year: number | null
  imported_at: string
  filename: string | null
  players_count: number
  is_demo: number
}

interface PlayerRow {
  id: string
  tournament_id: string
  fide_id: string | null
  name: string
  normalized_name: string
  federation: string | null
  title: string | null
  sex: string | null
  birth_year: number | null
  club: string | null
  rank: number | null
  rating_used: number | null
  fide_rating: number | null
  national_rating: number | null
  points: number | null
  performance: number | null
  board: number | null
  age: number | null
  raw_json: string | null
}

interface FollowedPlayerRow {
  id: string
  fide_id: string | null
  name: string
  normalized_name: string
  federation: string | null
  title: string | null
  sex: string | null
  birth_year: number | null
  club: string | null
  note: string | null
  created_at: string
  tournaments_count: number
  average_score: number | null
  latest_tournament: string | null
}

interface GameRow {
  id: string
  tournament_id: string | null
  white: string
  black: string
  event: string | null
  site: string | null
  date: string | null
  result: string
  round: string | null
  pgn: string
  source: string
  lichess_id: string | null
  imported_at: string
}

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_url TEXT,
  federation TEXT,
  date_text TEXT,
  year INTEGER,
  imported_at TEXT NOT NULL,
  filename TEXT,
  players_count INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  fide_id TEXT,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  federation TEXT,
  title TEXT,
  sex TEXT,
  birth_year INTEGER,
  club TEXT
);
CREATE INDEX IF NOT EXISTS idx_players_fide ON players(fide_id);
CREATE INDEX IF NOT EXISTS idx_players_name ON players(normalized_name);
CREATE TABLE IF NOT EXISTS tournament_players (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  rank INTEGER,
  rating_used INTEGER,
  fide_rating INTEGER,
  national_rating INTEGER,
  points REAL,
  performance INTEGER,
  board INTEGER,
  age INTEGER,
  raw_json TEXT,
  PRIMARY KEY (tournament_id, player_id)
);
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  tournament_id TEXT REFERENCES tournaments(id) ON DELETE SET NULL,
  white TEXT NOT NULL,
  black TEXT NOT NULL,
  event TEXT,
  site TEXT,
  date TEXT,
  result TEXT NOT NULL,
  round TEXT,
  pgn TEXT NOT NULL,
  source TEXT NOT NULL,
  lichess_id TEXT,
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_games_tournament ON games(tournament_id);
CREATE INDEX IF NOT EXISTS idx_games_names ON games(white, black);
CREATE TABLE IF NOT EXISTS follows (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS saved_filters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function readStoredDatabase(): Promise<Uint8Array | null> {
  const db = await openIndexedDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_KEY)
    request.onsuccess = () => resolve((request.result as Uint8Array | undefined) ?? null)
    request.onerror = () => reject(request.error)
  })
}

async function writeStoredDatabase(bytes: Uint8Array): Promise<void> {
  const db = await openIndexedDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).put(bytes, IDB_KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

function asTournament(row: TournamentRow): Tournament {
  return {
    id: row.id,
    name: row.name,
    sourceUrl: row.source_url,
    federation: row.federation,
    dateText: row.date_text,
    year: row.year,
    importedAt: row.imported_at,
    filename: row.filename,
    playersCount: row.players_count,
    isDemo: Boolean(row.is_demo)
  }
}

function asTournamentPlayer(row: PlayerRow): TournamentPlayer {
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    fideId: row.fide_id,
    name: row.name,
    normalizedName: row.normalized_name,
    federation: row.federation,
    title: row.title,
    sex: row.sex,
    birthYear: row.birth_year,
    club: row.club,
    rank: row.rank,
    ratingUsed: row.rating_used,
    fideRating: row.fide_rating,
    nationalRating: row.national_rating,
    points: row.points,
    performance: row.performance,
    board: row.board,
    age: row.age,
    rawJson: row.raw_json
  }
}

function asGame(row: GameRow): Game {
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    white: row.white,
    black: row.black,
    event: row.event,
    site: row.site,
    date: row.date,
    result: row.result,
    round: row.round,
    pgn: row.pgn,
    source: row.source,
    lichessId: row.lichess_id,
    importedAt: row.imported_at
  }
}

export interface DatabaseStats {
  tournaments: number
  players: number
  games: number
  following: number
}

export class RookmarkDatabase {
  private static openPromise: Promise<RookmarkDatabase> | null = null

  private constructor(private readonly db: Database) {}

  static open(): Promise<RookmarkDatabase> {
    if (this.openPromise) return this.openPromise
    this.openPromise = (async () => {
      const { default: initSqlJs } = await import('sql.js')
      const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
      let bytes: Uint8Array | null = null
      try {
        bytes = await readStoredDatabase()
      } catch {
        bytes = null
      }
      const sqlite = bytes ? new SQL.Database(bytes) : new SQL.Database()
      const service = new RookmarkDatabase(sqlite)
      service.db.exec(SCHEMA)
      service.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '1')`)
      await service.persist()
      return service
    })()
    return this.openPromise
  }

  private query<T>(sql: string, params: SqlValue[] = []): T[] {
    const statement = this.db.prepare(sql)
    try {
      statement.bind(params)
      const rows: T[] = []
      while (statement.step()) rows.push(statement.getAsObject() as T)
      return rows
    } finally {
      statement.free()
    }
  }

  private one<T>(sql: string, params: SqlValue[] = []): T | null {
    return this.query<T>(sql, params)[0] ?? null
  }

  private async persist(): Promise<void> {
    await writeStoredDatabase(this.db.export())
  }

  async stats(): Promise<DatabaseStats> {
    const row = this.one<{ tournaments: number; players: number; games: number }>(
      `SELECT
        (SELECT COUNT(*) FROM tournaments) AS tournaments,
        (SELECT COUNT(*) FROM players) AS players,
        (SELECT COUNT(*) FROM games) AS games`
    )
    const following = this.one<{ count: number }>(`SELECT COUNT(*) AS count FROM follows`)?.count ?? 0
    return {
      tournaments: row?.tournaments ?? 0,
      players: row?.players ?? 0,
      games: row?.games ?? 0,
      following
    }
  }

  listTournaments(): Tournament[] {
    return this.query<TournamentRow>(`SELECT * FROM tournaments ORDER BY imported_at DESC`).map(asTournament)
  }

  getTournament(id: string): Tournament | null {
    const row = this.one<TournamentRow>(`SELECT * FROM tournaments WHERE id = ?`, [id])
    return row ? asTournament(row) : null
  }

  getTournamentPlayers(tournamentId: string): TournamentPlayer[] {
    const rows = this.query<PlayerRow>(
      `SELECT p.id, p.fide_id, p.name, p.normalized_name, p.federation, p.title, p.sex,
              p.birth_year, p.club, tp.tournament_id, tp.rank, tp.rating_used,
              tp.fide_rating, tp.national_rating, tp.points, tp.performance, tp.board,
              tp.age, tp.raw_json
       FROM tournament_players tp
       JOIN players p ON p.id = tp.player_id
       WHERE tp.tournament_id = ?
       ORDER BY CASE WHEN tp.rank IS NULL THEN 1 ELSE 0 END, tp.rank, p.name`,
      [tournamentId]
    )
    return rows.map(asTournamentPlayer)
  }

  followedIds(): Set<string> {
    return new Set(this.query<{ player_id: string }>(`SELECT player_id FROM follows`).map((row) => row.player_id))
  }

  isFollowing(id: string): boolean {
    return Boolean(this.one(`SELECT 1 FROM follows WHERE player_id = ?`, [id]))
  }

  async toggleFollow(id: string): Promise<boolean> {
    const following = this.isFollowing(id)
    if (following) {
      this.db.run(`DELETE FROM follows WHERE player_id = ?`, [id])
    } else {
      this.db.run(`INSERT INTO follows(player_id, created_at) VALUES (?, ?)`, [id, new Date().toISOString()])
    }
    await this.persist()
    return !following
  }

  listFollowing(): FollowedPlayer[] {
    const rows = this.query<FollowedPlayerRow>(
      `SELECT p.*, f.note, f.created_at,
        COUNT(DISTINCT tp.tournament_id) AS tournaments_count,
        AVG(tp.points) AS average_score,
        (SELECT t.name FROM tournament_players tp2
          JOIN tournaments t ON t.id = tp2.tournament_id
          WHERE tp2.player_id = p.id ORDER BY t.imported_at DESC LIMIT 1) AS latest_tournament
       FROM follows f
       JOIN players p ON p.id = f.player_id
       LEFT JOIN tournament_players tp ON tp.player_id = p.id
       GROUP BY p.id
       ORDER BY f.created_at DESC`
    )
    return rows.map((row) => ({
      id: row.id,
      fideId: row.fide_id,
      name: row.name,
      normalizedName: row.normalized_name,
      federation: row.federation,
      title: row.title,
      sex: row.sex,
      birthYear: row.birth_year,
      club: row.club,
      note: row.note,
      followedAt: row.created_at,
      tournamentsCount: row.tournaments_count,
      averageScore: row.average_score,
      latestTournament: row.latest_tournament
    }))
  }

  listGames(query = '', limit = 50): Game[] {
    const normalized = normalizeName(query)
    const rows = normalized
      ? this.query<GameRow>(
          `SELECT * FROM games
           WHERE lower(white) LIKE ? OR lower(black) LIKE ? OR lower(event) LIKE ?
           ORDER BY imported_at DESC LIMIT ?`,
          [`%${query.toLowerCase()}%`, `%${query.toLowerCase()}%`, `%${query.toLowerCase()}%`, limit]
        )
      : this.query<GameRow>(`SELECT * FROM games ORDER BY imported_at DESC LIMIT ?`, [limit])
    return rows.map(asGame)
  }

  getGame(id: string): Game | null {
    const row = this.one<GameRow>(`SELECT * FROM games WHERE id = ?`, [id])
    return row ? asGame(row) : null
  }

  async saveGame(game: ParsedGame, tournamentId: string | null = null): Promise<string> {
    this.db.run(
      `INSERT INTO games(id, tournament_id, white, black, event, site, date, result, round, pgn, source, lichess_id, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET tournament_id = excluded.tournament_id, lichess_id = excluded.lichess_id`,
      [
        game.id,
        tournamentId,
        game.white,
        game.black,
        game.event,
        game.site,
        game.date,
        game.result,
        game.round,
        game.pgn,
        game.source,
        game.lichessId,
        new Date().toISOString()
      ]
    )
    await this.persist()
    return game.id
  }

  async deleteGame(id: string): Promise<void> {
    this.db.run(`DELETE FROM games WHERE id = ?`, [id])
    await this.persist()
  }

  async importTournament(
    parsed: ParsedTournament,
    options: {
      name: string
      sourceUrl?: string
      dateText?: string
      filename?: string
      isDemo?: boolean
    }
  ): Promise<string> {
    const year = options.dateText?.match(/\b(19|20|21)\d{2}\b/)?.[0]
    const id = `trn-${hashString(
      `${options.name}|${options.dateText ?? ''}|${options.sourceUrl ?? ''}|${parsed.federation ?? ''}`
    )}`
    const importedAt = new Date().toISOString()

    this.db.run('BEGIN TRANSACTION')
    try {
      this.db.run(
        `INSERT INTO tournaments(id, name, source_url, federation, date_text, year, imported_at, filename, players_count, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, source_url=excluded.source_url, federation=excluded.federation,
           date_text=excluded.date_text, year=excluded.year, imported_at=excluded.imported_at,
           filename=excluded.filename, players_count=excluded.players_count, is_demo=excluded.is_demo`,
        [
          id,
          options.name,
          options.sourceUrl || null,
          parsed.federation,
          options.dateText || null,
          year ? Number(year) : null,
          importedAt,
          options.filename ?? null,
          parsed.players.length,
          options.isDemo ? 1 : 0
        ]
      )
      this.db.run(`DELETE FROM tournament_players WHERE tournament_id = ?`, [id])

      for (const player of parsed.players) {
        const idForPlayer = playerId(player.fideId, player.name, player.federation, player.birthYear)
        this.db.run(
          `INSERT INTO players(id, fide_id, name, normalized_name, federation, title, sex, birth_year, club)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             fide_id=COALESCE(excluded.fide_id, players.fide_id),
             name=excluded.name, normalized_name=excluded.normalized_name,
             federation=COALESCE(excluded.federation, players.federation),
             title=COALESCE(excluded.title, players.title),
             sex=COALESCE(excluded.sex, players.sex),
             birth_year=COALESCE(excluded.birth_year, players.birth_year),
             club=COALESCE(excluded.club, players.club)`,
          [
            idForPlayer,
            player.fideId,
            player.name,
            normalizeName(player.name),
            player.federation,
            player.title,
            player.sex,
            player.birthYear,
            player.club
          ]
        )
        const age = year && player.birthYear ? Number(year) - player.birthYear : null
        this.db.run(
          `INSERT OR REPLACE INTO tournament_players(
            tournament_id, player_id, rank, rating_used, fide_rating, national_rating,
            points, performance, board, age, raw_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            idForPlayer,
            player.rank,
            player.ratingUsed,
            player.fideRating,
            player.nationalRating,
            player.points,
            player.performance,
            player.board,
            age,
            JSON.stringify(player.raw)
          ]
        )
      }
      this.db.run('COMMIT')
      await this.persist()
      return id
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }
  }

  async removeTournament(id: string): Promise<void> {
    this.db.run(`DELETE FROM tournaments WHERE id = ?`, [id])
    this.db.run(`DELETE FROM players WHERE id NOT IN (SELECT DISTINCT player_id FROM tournament_players)`)
    await this.persist()
  }

  async clearAllData(): Promise<void> {
    this.db.exec(
      `DELETE FROM follows; DELETE FROM games; DELETE FROM tournament_players; DELETE FROM tournaments; DELETE FROM players; DELETE FROM saved_filters;`
    )
    await this.persist()
  }

  getSetting(key: string): string | null {
    return this.one<{ value: string }>(`SELECT value FROM settings WHERE key = ?`, [key])?.value ?? null
  }

  async setSetting(key: string, value: string): Promise<void> {
    this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [key, value])
    await this.persist()
  }

  tournamentsForPlayer(playerIdValue: string): Tournament[] {
    const rows = this.query<TournamentRow>(
      `SELECT t.* FROM tournaments t
       JOIN tournament_players tp ON tp.tournament_id = t.id
       WHERE tp.player_id = ?
       ORDER BY t.imported_at DESC`,
      [playerIdValue]
    )
    return rows.map(asTournament)
  }

  /* Kept for future saved views; the current UI filters in memory for instant response. */
  buildFilterClause(filters: PlayerFilters): { sql: string; params: SqlValue[] } {
    const clauses: string[] = []
    const params: SqlValue[] = []
    if (filters.query) {
      clauses.push(`p.normalized_name LIKE ?`)
      params.push(`%${normalizeName(filters.query)}%`)
    }
    if (filters.minAge) {
      clauses.push(`tp.age >= ?`)
      params.push(Number(filters.minAge))
    }
    if (filters.maxAge) {
      clauses.push(`tp.age <= ?`)
      params.push(Number(filters.maxAge))
    }
    if (filters.minFide) {
      clauses.push(`tp.fide_rating >= ?`)
      params.push(Number(filters.minFide))
    }
    if (filters.maxFide) {
      clauses.push(`tp.fide_rating <= ?`)
      params.push(Number(filters.maxFide))
    }
    if (filters.federation) {
      clauses.push(`p.federation = ?`)
      params.push(filters.federation)
    }
    if (filters.title) {
      clauses.push(`p.title = ?`)
      params.push(filters.title)
    }
    return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params }
  }

  backup(): Uint8Array {
    return this.db.export()
  }

  async restore(bytes: Uint8Array): Promise<void> {
    await writeStoredDatabase(bytes)
    window.location.reload()
  }

  static async requestPersistence(): Promise<boolean> {
    if (!navigator.storage?.persist) return false
    return navigator.storage.persist()
  }

  static async storageEstimate(): Promise<{ usage: number; quota: number } | null> {
    if (!navigator.storage?.estimate) return null
    const estimate = await navigator.storage.estimate()
    return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 }
  }
}
