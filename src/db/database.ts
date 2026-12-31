import type { Database, SqlValue } from 'sql.js'
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import type {
  AutoLinkResult,
  ClubDedupeResult,
  ClubDetail,
  ClubDuplicateGroup,
  ClubDuplicatePreview,
  ClubPlayerSummary,
  ClubSummary,
  ClubWin,
  Game,
  GameAnalysisSummary,
  GameTimeControl,
  FollowedPlayer,
  OnlineChatMessage,
  OnlineSessionRecord,
  OnlineSessionWithMeta,
  ParsedGame,
  ParsedPairing,
  ParsedPlayer,
  ParsedTournament,
  Player,
  PlayerAgeFilter,
  PlayerClub,
  PlayerDirectoryEntry,
  PlayerDirectorySort,
  PlayerDuplicateGroup,
  PlayerDuplicatePreview,
  PlayerDedupeResult,
  PlayerFilters,
  PlayerInfoFilter,
  PlayerPairingHistory,
  SaveOnlineSessionInput,
  Tournament,
  TournamentPairing,
  TournamentPlayer,
  TournamentSnapshot
} from '../types'
import type { FullGameAnalysis } from '../engine/analysis'
import { hashString, normalizeClubName, normalizeName, playerId } from '../lib/utils'
import { ageFromBirthYear, ageGroupBounds } from '../lib/age'
import { buildReplay, gameIdentityKey } from '../lib/pgn'
import { detectOpening } from '../engine/openings'
import { classifyGameTimeControl } from '../lib/timeControl'
import type { PlayerFideProfile } from '../lib/fide'
import { ROOKMARK_PROXY_BASE, searchFidePlayers, searchFidePlayersBulk } from '../lib/fide'
import type { PersistedRound1Pairing } from '../engine/swissPairing'

const STRONG_FIDE_ID = /^\d{6,9}$/
const NAME_TITLES = new Set(['gm', 'im', 'fm', 'cm', 'wgm', 'wim', 'wfm', 'wcm', 'nm', 'wnm'])
const NAME_PAREN_KEEP = new Set(['hijo', 'hija', 'jr', 'junior', 'sr', 'senior'])

function isStrongFideId(value: string | null | undefined): boolean {
  return Boolean(value && STRONG_FIDE_ID.test(value.trim()))
}

function dedupeNameTokens(name: string): string[] {
  const withoutHandles = name.replace(/\(([^)]*)\)/g, (_match, inner: string) => {
    const value = normalizeName(inner)
    return NAME_PAREN_KEEP.has(value) || value.startsWith('simul') ? ` ${value} ` : ' '
  })
  return normalizeName(withoutHandles)
    .split(/\s+/)
    .filter((token) => token && !NAME_TITLES.has(token))
}

function dedupeNameKey(name: string): string {
  return dedupeNameTokens(name).sort().join(' ')
}

function looseDedupeNameKey(name: string): string {
  return dedupeNameTokens(name)
    .filter((token) => token.length > 1)
    .sort()
    .join(' ')
}

const yieldToBrowser = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0)
  })

const CLUB_STOP_WORDS = new Set([
  'de',
  'del',
  'la',
  'las',
  'los',
  'el',
  'y',
  'e',
  'da',
  'do',
  'das',
  'dos',
  'di',
  'du',
  'des',
  'le',
  'les',
  'l',
  'd',
  'the',
  'of',
  'and',
  'a',
  'al'
])

const CLUB_GENERIC_WORDS = new Set([
  'club',
  'clubes',
  'asociacion',
  'academia',
  'escuela',
  'centro',
  'circulo',
  'sociedad',
  'deportivo',
  'deportiva',
  'ajedrez',
  'chess',
  'xadrez',
  'instituto'
])

const FAMILY_NAME_SUFFIXES = new Set(['hijo', 'hija', 'jr', 'junior', 'sr', 'senior'])

function clubNameTokens(name: string): string[] {
  return normalizeClubName(name)
    .split(/\s+/)
    .filter((token) => token && !CLUB_STOP_WORDS.has(token))
}

function clubTokenSet(name: string): Set<string> {
  return new Set(clubNameTokens(name))
}

function isClubTokenSubset(a: Set<string>, b: Set<string>): boolean {
  if (a.size > b.size) return false
  for (const token of a) if (!b.has(token)) return false
  return true
}

interface PlayerLinkCandidate {
  id: string
  name: string
  federation: string | null
}

function isPlaceholderGameName(name: string): boolean {
  const normalized = normalizeName(name)
  if (!normalized || normalized.length < 3) return true
  if (/^(bye|byes|unknown|guest|tbd|n a|na|null|none|sin nombre|sin jugador)$/.test(normalized)) return true
  if (normalized.startsWith('unknown') || normalized.startsWith('nobody') || normalized.startsWith('bye')) return true
  return normalized.includes('bye ') || normalized.includes(' desconocido')
}

function parseGameFideTags(pgn: string): {
  whiteFide: string | null
  blackFide: string | null
  whiteFed: string | null
  blackFed: string | null
} {
  const header = pgn.slice(0, Math.min(pgn.length, 6000))
  const tag = (pattern: RegExp): string | null => {
    const value = header.match(pattern)?.[1]?.trim()
    return value || null
  }
  const clean = (value: string | null): string | null => {
    const digits = value?.replace(/\D/g, '') ?? ''
    return /^\d{4,12}$/.test(digits) ? digits : null
  }
  const fed = (value: string | null): string | null => {
    const code = value?.trim().toUpperCase() ?? ''
    return /^[A-Z]{2,3}$/.test(code) ? code : null
  }
  return {
    whiteFide: clean(tag(/\[WhiteFideI[dD]\s+"([^"]+)"\]/i)),
    blackFide: clean(tag(/\[BlackFideI[dD]\s+"([^"]+)"\]/i)),
    whiteFed: fed(
      tag(/\[WhiteFed\s+"([^"]+)"\]/i) ?? tag(/\[WhiteFederation\s+"([^"]+)"\]/i) ?? tag(/\[WhiteTeam\s+"([^"]+)"\]/i)
    ),
    blackFed: fed(
      tag(/\[BlackFed\s+"([^"]+)"\]/i) ?? tag(/\[BlackFederation\s+"([^"]+)"\]/i) ?? tag(/\[BlackTeam\s+"([^"]+)"\]/i)
    )
  }
}

const IDB_NAME = 'rookmark-local'
const IDB_STORE = 'sqlite'
const IDB_ANALYSIS_STORE = 'analysis-journal'
const IDB_KEY = 'main'

export interface ReadOnlySqlResult {
  columns: string[]
  rows: Record<string, unknown>[]
  truncated: boolean
  totalReturned: number
  normalizedSql: string
}

const FORBIDDEN_SQL_KEYWORD =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|BEGIN|COMMIT|ROLLBACK|SAVEPOINT)\b/i

/**
 * Validates and normalizes an AI-generated SQL query to strictly allow single-statement
 * read-only SELECT / WITH CTE queries without side effects.
 */
export function validateReadOnlySql(rawSql: string): string {
  const withoutComments = String(rawSql || '')
    .replace(/^\s*(?:--[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)+/g, '')
    .trim()
    .replace(/;+\s*$/, '')
    .trim()

  if (!withoutComments) {
    throw new Error('La consulta SQL está vacía.')
  }

  // Strip single-quoted string literals and comments when checking statement safety
  const stripped = withoutComments
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')

  if (stripped.includes(';')) {
    throw new Error('Solo se permite una consulta SQL a la vez (sin ";").')
  }

  if (!/^\s*(SELECT|WITH)\b/i.test(stripped)) {
    throw new Error('Solo se permiten consultas de lectura (SELECT o WITH ... SELECT).')
  }

  const forbiddenMatch = stripped.match(FORBIDDEN_SQL_KEYWORD)
  if (forbiddenMatch) {
    throw new Error(`Operación SQL no permitida en modo lectura: ${forbiddenMatch[1].toUpperCase()}`)
  }

  return withoutComments
}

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
  current_round: number | null
  total_rounds: number | null
  is_final: number
  last_source_update: string | null
  source_key: string | null
  auto_update: number
  snapshots_count: number
}

interface PlayerBaseRow {
  id: string
  fide_id: string | null
  name: string
  normalized_name: string
  federation: string | null
  title: string | null
  sex: string | null
  birth_year: number | null
  club: string | null
}

interface PlayerDuplicateGroupInternal {
  keeper: Player
  duplicates: Player[]
  reason: 'fide' | 'name'
}

interface ClubPlayerInternal {
  id: string
  name: string
  federation: string | null
  title: string | null
  birthYear: number | null
  normalizedClub: string
  club: string
  lastSeen: string | null
  rating: number | null
  fideRating: number | null
  tournaments: number
  titles: number
  podiums: number
  averagePerformance: number | null
  averageScorePercent: number | null
}

interface ClubAggregateInternal {
  tournaments: number
  titles: number
  podiums: number
  averagePerformance: number | null
  averageScorePercent: number | null
}

interface ClubDedupeEntry {
  key: string
  name: string
  country: string
  currentPlayers: Set<string>
  historyPlayers: Set<string>
  tokenList: string[]
  tokenSet: Set<string>
  normalizedName: string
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
  average_score_percent: number | null
  latest_tournament: string | null
}

interface PlayerDirectoryRow {
  id: string
  fide_id: string | null
  name: string
  normalized_name: string
  federation: string | null
  title: string | null
  sex: string | null
  birth_year: number | null
  club: string | null
  rating: number | null
  real_fide_rating: number | null
  tournaments_count: number
  games_count: number
  is_followed: number
  is_primary: number
  average_score_percent: number | null
  latest_tournament: string | null
  followed_at: string | null
}

interface PlayerClubRow {
  player_id: string
  club: string
  normalized_club: string
  first_seen: string | null
  last_seen: string | null
  last_tournament_id: string | null
  last_tournament_date: string | null
  observations: number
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
  lichess_url: string | null
  identity_key: string | null
  time_control: string | null
  imported_at: string
}

interface SnapshotRow {
  id: string
  tournament_id: string
  round: number | null
  is_final: number
  snapshot_type: string | null
  last_source_update: string | null
  filename: string | null
  players_count: number
  imported_at: string
}

interface TournamentPairingRow {
  id: string
  tournament_id: string
  round: number
  board: number | null
  white_name: string
  black_name: string
  white_player_id: string | null
  black_player_id: string | null
  white_title: string | null
  black_title: string | null
  white_rating: number | null
  black_rating: number | null
  white_points: number | null
  black_points: number | null
  result: string
  source: string | null
  imported_at: string
}

interface ExistingTournamentPlayerRow {
  player_id: string
  rank: number | null
  rating_used: number | null
  fide_rating: number | null
  national_rating: number | null
  points: number | null
  performance: number | null
  board: number | null
  age: number | null
  raw_json: string | null
  snapshot_round: number | null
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
  is_demo INTEGER NOT NULL DEFAULT 0,
  current_round INTEGER,
  total_rounds INTEGER,
  is_final INTEGER NOT NULL DEFAULT 0,
  last_source_update TEXT,
  source_key TEXT,
  auto_update INTEGER NOT NULL DEFAULT 0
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
CREATE TABLE IF NOT EXISTS player_clubs (
  player_id TEXT NOT NULL,
  club TEXT NOT NULL,
  normalized_club TEXT NOT NULL,
  first_seen TEXT,
  last_seen TEXT,
  last_tournament_id TEXT,
  last_tournament_date TEXT,
  observations INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (player_id, normalized_club)
);
CREATE INDEX IF NOT EXISTS idx_player_clubs_player ON player_clubs(player_id);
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
  snapshot_round INTEGER,
  PRIMARY KEY (tournament_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_tp_player ON tournament_players(player_id);
CREATE TABLE IF NOT EXISTS tournament_snapshots (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round INTEGER,
  is_final INTEGER NOT NULL DEFAULT 0,
  snapshot_type TEXT,
  last_source_update TEXT,
  filename TEXT,
  players_count INTEGER NOT NULL DEFAULT 0,
  players_json TEXT,
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_tournament ON tournament_snapshots(tournament_id);
CREATE TABLE IF NOT EXISTS tournament_pairings (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  board INTEGER,
  white_name TEXT NOT NULL,
  black_name TEXT NOT NULL,
  white_player_id TEXT,
  black_player_id TEXT,
  white_title TEXT,
  black_title TEXT,
  white_rating INTEGER,
  black_rating INTEGER,
  white_points REAL,
  black_points REAL,
  result TEXT NOT NULL,
  source TEXT,
  imported_at TEXT NOT NULL,
  UNIQUE(tournament_id, round, board)
);
CREATE INDEX IF NOT EXISTS idx_pairings_tournament ON tournament_pairings(tournament_id, round, board);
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
  lichess_url TEXT,
  identity_key TEXT,
  time_control TEXT NOT NULL DEFAULT 'standard',
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_games_tournament ON games(tournament_id);
CREATE INDEX IF NOT EXISTS idx_games_names ON games(white, black);
CREATE INDEX IF NOT EXISTS idx_games_imported ON games(imported_at DESC);
CREATE TABLE IF NOT EXISTS game_analyses (
  game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  depth INTEGER NOT NULL,
  analysis_json TEXT NOT NULL,
  analyzed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS game_player_links (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, player_id)
);
CREATE INDEX IF NOT EXISTS idx_game_links_player ON game_player_links(player_id);
CREATE INDEX IF NOT EXISTS idx_game_links_game ON game_player_links(game_id);
CREATE TABLE IF NOT EXISTS player_fide_aliases (
  fide_id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_player_fide_aliases_player ON player_fide_aliases(player_id);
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
CREATE TABLE IF NOT EXISTS online_sessions (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  room_code TEXT NOT NULL,
  game_number INTEGER NOT NULL DEFAULT 1,
  played_at TEXT NOT NULL,
  white_name TEXT NOT NULL,
  black_name TEXT NOT NULL,
  white_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  black_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  my_color TEXT,
  result TEXT NOT NULL,
  termination TEXT,
  time_control_label TEXT NOT NULL,
  unlimited INTEGER NOT NULL DEFAULT 0,
  initial_fen TEXT,
  chat_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_online_sessions_played ON online_sessions(played_at DESC);
CREATE INDEX IF NOT EXISTS idx_online_sessions_game ON online_sessions(game_id);
CREATE INDEX IF NOT EXISTS idx_online_sessions_players ON online_sessions(white_player_id, black_player_id);
`

let idbPromise: Promise<IDBDatabase> | null = null

function openIndexedDb(): Promise<IDBDatabase> {
  if (idbPromise) return idbPromise
  idbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 2)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE)
      if (!db.objectStoreNames.contains(IDB_ANALYSIS_STORE)) db.createObjectStore(IDB_ANALYSIS_STORE)
    }
    request.onsuccess = () => {
      const db = request.result
      db.onclose = () => {
        idbPromise = null
      }
      db.onversionchange = () => {
        db.close()
        idbPromise = null
      }
      resolve(db)
    }
    request.onerror = () => {
      idbPromise = null
      reject(request.error)
    }
    request.onblocked = () => {
      idbPromise = null
    }
  })
  return idbPromise
}

async function readStoredDatabase(): Promise<Uint8Array | null> {
  const db = await openIndexedDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_KEY)
    request.onsuccess = () => {
      resolve((request.result as Uint8Array | undefined) ?? null)
    }
    request.onerror = () => {
      reject(request.error)
    }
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

interface AnalysisJournalEntry {
  gameId: string
  depth: number
  analysisJson: string
  analyzedAt: string
}

/**
 * Every finished Stockfish analysis is written here immediately, before the
 * (potentially very large) SQLite snapshot is exported. A reload or crash
 * during a long batch therefore never discards already-finished games.
 */
async function writeAnalysisJournalEntry(entry: AnalysisJournalEntry): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openIndexedDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_ANALYSIS_STORE, 'readwrite')
    tx.objectStore(IDB_ANALYSIS_STORE).put(entry, entry.gameId)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function readAnalysisJournal(): Promise<AnalysisJournalEntry[]> {
  if (typeof indexedDB === 'undefined') return []
  const db = await openIndexedDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction(IDB_ANALYSIS_STORE, 'readonly').objectStore(IDB_ANALYSIS_STORE).getAll()
    request.onsuccess = () => resolve((request.result as AnalysisJournalEntry[] | undefined) ?? [])
    request.onerror = () => reject(request.error)
  })
}

async function clearAnalysisJournal(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openIndexedDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_ANALYSIS_STORE, 'readwrite')
    tx.objectStore(IDB_ANALYSIS_STORE).clear()
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function deleteAnalysisJournalEntry(gameId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openIndexedDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_ANALYSIS_STORE, 'readwrite')
    tx.objectStore(IDB_ANALYSIS_STORE).delete(gameId)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function deleteStoredDatabase(): Promise<void> {
  if (idbPromise) {
    try {
      const existing = await idbPromise
      existing.close()
    } catch {
      // Ignore failed open connection before delete
    }
    idbPromise = null
  }
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(IDB_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () => resolve()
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
    isDemo: Boolean(row.is_demo),
    currentRound: row.current_round,
    totalRounds: row.total_rounds,
    isFinal: Boolean(row.is_final),
    lastSourceUpdate: row.last_source_update,
    sourceKey: row.source_key,
    autoUpdate: Boolean(row.auto_update),
    snapshotsCount: row.snapshots_count ?? 0
  }
}

function asSnapshot(row: SnapshotRow): TournamentSnapshot {
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    round: row.round,
    isFinal: Boolean(row.is_final),
    snapshotType: row.snapshot_type,
    lastSourceUpdate: row.last_source_update,
    filename: row.filename,
    playersCount: row.players_count,
    importedAt: row.imported_at
  }
}

function asTournamentPairing(row: TournamentPairingRow): TournamentPairing {
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    round: row.round,
    board: row.board,
    whiteName: row.white_name,
    blackName: row.black_name,
    whitePlayerId: row.white_player_id,
    blackPlayerId: row.black_player_id,
    whiteTitle: row.white_title,
    blackTitle: row.black_title,
    whiteRating: row.white_rating,
    blackRating: row.black_rating,
    whitePoints: row.white_points,
    blackPoints: row.black_points,
    result: row.result,
    source: row.source,
    importedAt: row.imported_at
  }
}

function ensureColumn(db: Database, table: string, column: string, declaration: string): boolean {
  const result = db.exec(`PRAGMA table_info(${table})`)
  const columns = new Set<string>((result[0]?.values ?? []).map((row) => String(row[1])))
  if (!columns.has(column)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`)
    return true
  }
  return false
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
  const timeControl: GameTimeControl =
    row.time_control === 'blitz' || row.time_control === 'rapid' ? row.time_control : 'standard'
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
    lichessUrl: row.lichess_url,
    importedAt: row.imported_at,
    timeControl
  }
}

function asPlayerBase(row: PlayerBaseRow): Player {
  return {
    id: row.id,
    fideId: row.fide_id,
    name: row.name,
    normalizedName: row.normalized_name,
    federation: row.federation,
    title: row.title,
    sex: row.sex,
    birthYear: row.birth_year,
    club: row.club
  }
}

function asFollowedPlayer(row: FollowedPlayerRow): FollowedPlayer {
  return {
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
    followedAt: row.created_at ?? '',
    tournamentsCount: row.tournaments_count ?? 0,
    averageScore: row.average_score ?? null,
    averageScorePercent: row.average_score_percent ?? null,
    latestTournament: row.latest_tournament ?? null
  }
}

function asPlayerDirectoryEntry(row: PlayerDirectoryRow): PlayerDirectoryEntry {
  return {
    id: row.id,
    fideId: row.fide_id,
    name: row.name,
    normalizedName: row.normalized_name,
    federation: row.federation,
    title: row.title,
    sex: row.sex,
    birthYear: row.birth_year,
    club: row.club,
    rating: row.rating ?? null,
    fideRating: row.real_fide_rating ?? null,
    tournamentsCount: row.tournaments_count ?? 0,
    gamesCount: row.games_count ?? 0,
    isFollowed: Boolean(row.is_followed),
    isPrimary: Boolean(row.is_primary),
    averageScorePercent: row.average_score_percent ?? null,
    latestTournament: row.latest_tournament ?? null,
    followedAt: row.followed_at ?? null
  }
}

function asPlayerClub(row: PlayerClubRow): PlayerClub {
  return {
    playerId: row.player_id,
    club: row.club,
    normalizedClub: row.normalized_club,
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    lastTournamentId: row.last_tournament_id,
    lastTournamentDate: row.last_tournament_date,
    observations: row.observations
  }
}

export interface DatabaseStats {
  tournaments: number
  players: number
  games: number
  following: number
}

export interface SaveGameResult {
  id: string
  duplicate: boolean
}

export class RookmarkDatabase {
  private static readonly ANALYSIS_CACHE_LIMIT = 120
  private static readonly ANALYSIS_SUMMARY_CACHE_LIMIT = 1200
  private static readonly PERSIST_COALESCE_MS = 120
  private static openPromise: Promise<RookmarkDatabase> | null = null
  private static lifecycleBound = false
  dedupeRemoved = 0

  private persistQueue: Promise<void> = Promise.resolve()
  private persistTimer: number | null = null
  private pendingPersist: {
    promise: Promise<void>
    resolve: () => void
    reject: (err: unknown) => void
  } | null = null
  private batchDepth = 0
  private batchDirty = false
  private analysisCache = new Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>()
  private analysisSummaryCache = new Map<string, GameAnalysisSummary>()
  private playerDuplicateCache: {
    signature: string
    groups: PlayerDuplicateGroupInternal[]
  } | null = null
  private playerDirectoryCache = new Map<
    string,
    { signature: string; result: { entries: PlayerDirectoryEntry[]; total: number } }
  >()
  private statsCacheSignature: string | null = null
  private statsCacheReady = false
  private followingCache: { signature: string; players: FollowedPlayer[] } | null = null
  private clubSummaryCache: {
    signature: string
    summaries: ClubSummary[]
  } | null = null
  private tournamentListCache: {
    signature: string
    tournaments: Tournament[]
  } | null = null
  private dataRevision = 0

  private constructor(private readonly db: Database) {
    db.run(
      `CREATE TABLE IF NOT EXISTS player_fide_aliases (
         fide_id TEXT PRIMARY KEY,
         player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE
       )`
    )
    db.run(`CREATE INDEX IF NOT EXISTS idx_player_fide_aliases_player ON player_fide_aliases(player_id)`)
    db.run(
      `CREATE TABLE IF NOT EXISTS online_sessions (
         id TEXT PRIMARY KEY,
         game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
         room_code TEXT NOT NULL,
         game_number INTEGER NOT NULL DEFAULT 1,
         played_at TEXT NOT NULL,
         white_name TEXT NOT NULL,
         black_name TEXT NOT NULL,
         white_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
         black_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
         my_color TEXT,
         result TEXT NOT NULL,
         termination TEXT,
         time_control_label TEXT NOT NULL,
         unlimited INTEGER NOT NULL DEFAULT 0,
         initial_fen TEXT,
         chat_json TEXT NOT NULL DEFAULT '[]',
         notes TEXT NOT NULL DEFAULT '',
         updated_at TEXT NOT NULL
       )`
    )
    db.run(`CREATE INDEX IF NOT EXISTS idx_online_sessions_played ON online_sessions(played_at DESC)`)
    db.run(`CREATE INDEX IF NOT EXISTS idx_online_sessions_game ON online_sessions(game_id)`)
    db.run(
      `CREATE INDEX IF NOT EXISTS idx_online_sessions_players ON online_sessions(white_player_id, black_player_id)`
    )
  }

  static open(onProgress?: (progress: { percent: number; label: string }) => void): Promise<RookmarkDatabase> {
    if (this.openPromise) return this.openPromise
    this.openPromise = (async () => {
      const report = async (percent: number, label: string) => {
        onProgress?.({ percent, label })
        await yieldToBrowser()
      }
      await report(2, 'Iniciando motor SQLite')
      const { default: initSqlJs } = await import('sql.js')
      const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
      await report(6, 'Motor SQLite listo')
      let bytes: Uint8Array | null = null
      try {
        await report(8, 'Leyendo almacenamiento local')
        bytes = await readStoredDatabase()
      } catch {
        bytes = null
      }
      let sqlite: Database
      let mutatedOnBoot = !bytes
      if (bytes) {
        const megabytes = Math.round((bytes.length / (1024 * 1024)) * 10) / 10
        await report(14, `Cargando base de datos (${megabytes} MB)`)
      } else {
        await report(14, 'Creando base de datos nueva')
      }
      try {
        sqlite = bytes ? new SQL.Database(bytes) : new SQL.Database()
      } catch {
        sqlite = new SQL.Database()
        mutatedOnBoot = true
      }
      // The SQLite WASM instance owns the database pages now; drop the extra
      // JS reference so the browser can reclaim the large byte array.
      bytes = null
      await report(56, 'Base de datos cargada')
      const service = new RookmarkDatabase(sqlite)
      await report(58, 'Verificando esquema')
      if (mutatedOnBoot) {
        service.db.exec(SCHEMA)
      } else {
        // Ensure any tables added in newer schema versions exist without rewriting existing pages unnecessarily.
        const hasPairings = service.one<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tournament_pairings'`
        )
        const hasClubs = service.one<{ name: string }>(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'player_clubs'`
        )
        if (!hasPairings || !hasClubs) {
          service.db.exec(SCHEMA)
          mutatedOnBoot = true
        }
      }
      const altered = [
        ensureColumn(service.db, 'tournaments', 'current_round', 'INTEGER'),
        ensureColumn(service.db, 'tournaments', 'total_rounds', 'INTEGER'),
        ensureColumn(service.db, 'tournaments', 'is_final', 'INTEGER NOT NULL DEFAULT 0'),
        ensureColumn(service.db, 'tournaments', 'last_source_update', 'TEXT'),
        ensureColumn(service.db, 'tournaments', 'source_key', 'TEXT'),
        ensureColumn(service.db, 'tournaments', 'auto_update', 'INTEGER NOT NULL DEFAULT 0'),
        ensureColumn(service.db, 'tournament_snapshots', 'players_json', 'TEXT'),
        ensureColumn(service.db, 'tournament_players', 'snapshot_round', 'INTEGER'),
        ensureColumn(service.db, 'games', 'lichess_url', 'TEXT'),
        ensureColumn(service.db, 'games', 'identity_key', 'TEXT'),
        ensureColumn(service.db, 'games', 'time_control', "TEXT NOT NULL DEFAULT 'standard'")
      ].some(Boolean)
      if (altered) mutatedOnBoot = true

      service.db.run(
        `CREATE TABLE IF NOT EXISTS player_fide_aliases (
           fide_id TEXT PRIMARY KEY,
           player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE
         )`
      )
      service.db.run(`CREATE INDEX IF NOT EXISTS idx_player_fide_aliases_player ON player_fide_aliases(player_id)`)

      await report(66, 'Preparando índices')
      const schemaVersion = service.one<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [
        'schema_version'
      ])?.value
      if (schemaVersion !== '4') {
        service.db.run('CREATE INDEX IF NOT EXISTS idx_tournaments_source_key ON tournaments(source_key)')
        service.db.run('CREATE INDEX IF NOT EXISTS idx_games_identity ON games(identity_key)')
        service.db.run('CREATE INDEX IF NOT EXISTS idx_games_time_control ON games(time_control)')
        service.db.run('CREATE INDEX IF NOT EXISTS idx_games_imported ON games(imported_at DESC)')
        service.db.run('CREATE INDEX IF NOT EXISTS idx_tp_player ON tournament_players(player_id)')
        service.db.run('CREATE INDEX IF NOT EXISTS idx_game_links_game ON game_player_links(game_id)')
        mutatedOnBoot = true
      }

      const identityVersion = service.one<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [
        'identity_key_version'
      ])?.value
      if (identityVersion !== '2') {
        // v0.9.17: identity keys are order-insensitive ("Name Surname" == "Surname, Name").
        await service.rekeyGamesCanonical()
        service.dedupeRemoved = await service.dedupeExistingGames()
        service.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('identity_key_version', '2')`)
        mutatedOnBoot = true
      }
      const missingIdentities =
        service.one<{ count: number }>(`SELECT COUNT(*) AS count FROM games WHERE identity_key IS NULL`)?.count ?? 0
      if (missingIdentities > 0) {
        service.dedupeRemoved = await service.dedupeExistingGames()
        mutatedOnBoot = true
      }
      const timeControlVersion = service.one<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [
        'time_control_version'
      ])?.value
      if (timeControlVersion !== '1') {
        const rows = service.query<Pick<GameRow, 'id' | 'pgn' | 'event' | 'site'>>(
          `SELECT id, pgn, event, site FROM games`
        )
        for (const row of rows) {
          const timeControl = classifyGameTimeControl({
            pgn: row.pgn,
            event: row.event,
            site: row.site
          })
          service.db.run(`UPDATE games SET time_control = ? WHERE id = ?`, [timeControl, row.id])
        }
        service.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('time_control_version', '1')`)
        mutatedOnBoot = true
      }
      const openingVersion = service.one<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [
        'opening_detection_version'
      ])?.value
      if (openingVersion !== '2') {
        const rows = service.query<{ game_id: string; analysis_json: string; pgn: string }>(
          `SELECT a.game_id, a.analysis_json, g.pgn
           FROM game_analyses a JOIN games g ON g.id = a.game_id`
        )
        let updated = 0
        for (const row of rows) {
          try {
            const replay = buildReplay(row.pgn)
            const opening = detectOpening(
              replay.moves.map((move) => move.san),
              replay.headers
            )
            if (!opening) continue
            const analysis = JSON.parse(row.analysis_json) as { opening?: unknown }
            const previous = analysis.opening as { eco?: string; name?: string } | undefined
            if (previous?.eco === opening.eco && previous?.name === opening.name) continue
            analysis.opening = opening
            service.db.run(`UPDATE game_analyses SET analysis_json = ? WHERE game_id = ?`, [
              JSON.stringify(analysis),
              row.game_id
            ])
            updated += 1
          } catch {
            // Keep the previous opening if a PGN cannot be parsed.
          }
        }
        service.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('opening_detection_version', '2')`)
        if (updated > 0) mutatedOnBoot = true
      }
      await report(74, 'Revisando datos')
      const startupCleanupVersion = service.one<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [
        'startup_cleanup_version'
      ])?.value
      if (mutatedOnBoot || startupCleanupVersion !== '3') {
        const dedupedPlayers = await service.dedupeTournamentPlayers()
        const cleanedRosterRows = service.cleanupStaleSnapshotPlayers()
        const repairedCounts = service.normalizeTournamentPlayerCounts()
        // Remove rows left behind by older deletions. Orphan analyses can be
        // reattached to a later import with the same game id and corrupt results.
        service.db.run(`DELETE FROM game_analyses WHERE game_id NOT IN (SELECT id FROM games)`)
        service.db.run(
          `DELETE FROM game_player_links WHERE game_id NOT IN (SELECT id FROM games) OR player_id NOT IN (SELECT id FROM players)`
        )
        service.db.run(`DELETE FROM player_fide_aliases WHERE player_id NOT IN (SELECT id FROM players)`)
        service.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('startup_cleanup_version', '3')`)
        if (dedupedPlayers > 0 || cleanedRosterRows > 0 || repairedCounts > 0 || startupCleanupVersion !== '3') {
          mutatedOnBoot = true
        }
      }
      await report(84, 'Vinculando partidas')
      const autoLinkVersion = service.one<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [
        'game_auto_link_version'
      ])?.value
      if (autoLinkVersion !== '1') {
        try {
          const linked = await service.autoLinkGames()
          if (linked.linksAdded > 0) mutatedOnBoot = true
          service.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('game_auto_link_version', '1')`)
          mutatedOnBoot = true
        } catch {
          // A failed auto-link must not block the app from opening.
        }
      }
      if (schemaVersion !== '4') {
        service.db.run(`INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '4')`)
        mutatedOnBoot = true
      }
      let journalApplied = 0
      try {
        const journal = await readAnalysisJournal()
        for (const entry of journal) {
          const exists = service.one<{ id: string }>(`SELECT id FROM games WHERE id = ?`, [entry.gameId])
          if (!exists) continue
          service.db.run(
            `INSERT OR REPLACE INTO game_analyses(game_id, depth, analysis_json, analyzed_at)
             VALUES (?, ?, ?, ?)`,
            [entry.gameId, entry.depth, entry.analysisJson, entry.analyzedAt]
          )
          journalApplied += 1
        }
        if (journalApplied > 0) mutatedOnBoot = true
      } catch {
        // The journal is a safety net; a failed read must not block startup.
      }
      await report(92, 'Guardando cambios')
      if (mutatedOnBoot) {
        await service.persist()
        await service.flushPersist()
        if (journalApplied > 0) {
          try {
            await clearAnalysisJournal()
          } catch {
            // Keep the journal if clearing fails; replaying it is idempotent.
          }
        }
      }
      if (!this.lifecycleBound && typeof window !== 'undefined' && typeof document !== 'undefined') {
        this.lifecycleBound = true
        window.addEventListener('pagehide', () => {
          void service.flushPersist()
        })
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') {
            void service.flushPersist()
          }
        })
      }
      await report(100, 'Listo')
      return service
    })().catch((err) => {
      this.openPromise = null
      throw err
    })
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

  private writeSnapshotToStorage(): Promise<void> {
    if (typeof indexedDB === 'undefined') return Promise.resolve()
    const task = this.persistQueue.then(() => writeStoredDatabase(this.db.export()))
    this.persistQueue = task.catch(() => undefined)
    return task
  }

  private flushPersist(): Promise<void> {
    if (this.persistTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    const pending = this.pendingPersist
    if (!pending) {
      if (this.batchDirty) {
        this.batchDirty = false
        return this.writeSnapshotToStorage()
      }
      return this.persistQueue
    }
    this.pendingPersist = null
    const task = this.writeSnapshotToStorage()
    task.then(pending.resolve, pending.reject)
    return task
  }

  private persist(): Promise<void> {
    this.dataRevision += 1
    if (this.batchDepth > 0) {
      this.batchDirty = true
      return Promise.resolve()
    }
    if (typeof indexedDB === 'undefined') return Promise.resolve()
    if (typeof window === 'undefined') return this.writeSnapshotToStorage()
    if (!this.pendingPersist) {
      let resolveFn!: () => void
      let rejectFn!: (err: unknown) => void
      const promise = new Promise<void>((resolve, reject) => {
        resolveFn = resolve
        rejectFn = reject
      })
      this.pendingPersist = { promise, resolve: resolveFn, reject: rejectFn }
    }
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer)
    }
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null
      void this.flushPersist()
    }, RookmarkDatabase.PERSIST_COALESCE_MS)
    return this.pendingPersist.promise
  }

  /**
   * Coalesces many sequential write operations so SQLite only exports and
   * persists once to IndexedDB when the outermost batch finishes.
   */
  async batch<T>(work: () => T | Promise<T>): Promise<T> {
    this.batchDepth += 1
    try {
      return await work()
    } finally {
      this.batchDepth -= 1
      if (this.batchDepth === 0 && this.batchDirty) {
        this.batchDirty = false
        try {
          // Wait for any in-flight snapshot, then write a fresh one so the
          // journal is only cleared after every batch analysis is on disk.
          await this.flushPersist()
          await this.writeSnapshotToStorage()
          await clearAnalysisJournal()
        } catch {
          // Keep the journal if the snapshot failed; startup replay is idempotent.
        }
      }
    }
  }

  isDemoWorkspace(): boolean {
    const row = this.one<{ has_any: number; has_real: number }>(
      `SELECT
         EXISTS(SELECT 1 FROM tournaments LIMIT 1) AS has_any,
         EXISTS(SELECT 1 FROM tournaments WHERE is_demo = 0 LIMIT 1) AS has_real`
    )
    return Boolean(row?.has_any) && !row?.has_real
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
    const key = String(this.one<{ n: number }>('SELECT total_changes() AS n')?.n ?? this.dataRevision)
    if (this.tournamentListCache && this.tournamentListCache.signature === key) {
      return this.tournamentListCache.tournaments
    }
    const tournaments = this.query<TournamentRow>(
      `SELECT t.*, (SELECT COUNT(*) FROM tournament_snapshots s WHERE s.tournament_id = t.id) AS snapshots_count
       FROM tournaments t ORDER BY t.imported_at DESC`
    ).map(asTournament)
    this.tournamentListCache = { signature: key, tournaments }
    return tournaments
  }

  getTournament(id: string): Tournament | null {
    const row = this.one<TournamentRow>(
      `SELECT t.*, (SELECT COUNT(*) FROM tournament_snapshots s WHERE s.tournament_id = t.id) AS snapshots_count
       FROM tournaments t WHERE t.id = ?`,
      [id]
    )
    return row ? asTournament(row) : null
  }

  async setTournamentAutoUpdate(id: string, enabled: boolean): Promise<void> {
    this.db.run(`UPDATE tournaments SET auto_update = ? WHERE id = ?`, [enabled ? 1 : 0, id])
    await this.persist()
  }

  listSnapshots(tournamentId: string): TournamentSnapshot[] {
    return this.query<SnapshotRow>(
      `SELECT * FROM tournament_snapshots WHERE tournament_id = ?
       ORDER BY COALESCE(round, -1), is_final, imported_at`,
      [tournamentId]
    ).map(asSnapshot)
  }

  async saveTournamentPairings(tournamentId: string, round: number, pairings: ParsedPairing[]): Promise<number> {
    const roster = this.query<{ id: string; normalized_name: string }>(
      `SELECT p.id, p.normalized_name
       FROM tournament_players tp
       JOIN players p ON p.id = tp.player_id
       WHERE tp.tournament_id = ?`,
      [tournamentId]
    )
    const byName = new Map<string, string>()
    for (const row of roster) {
      if (!byName.has(row.normalized_name)) byName.set(row.normalized_name, row.id)
    }
    const importedAt = new Date().toISOString()
    let saved = 0
    this.db.run('BEGIN TRANSACTION')
    try {
      this.db.run(`DELETE FROM tournament_pairings WHERE tournament_id = ? AND round = ?`, [tournamentId, round])
      for (const pairing of pairings) {
        const boardKey = pairing.board ?? `${pairing.whiteName}|${pairing.blackName}`
        const id = `pairing-${hashString(`${tournamentId}|${round}|${boardKey}`)}`
        this.db.run(
          `INSERT INTO tournament_pairings(
             id, tournament_id, round, board, white_name, black_name, white_player_id, black_player_id,
             white_title, black_title, white_rating, black_rating, white_points, black_points, result, source, imported_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            tournamentId,
            round,
            pairing.board,
            pairing.whiteName,
            pairing.blackName,
            byName.get(normalizeName(pairing.whiteName)) ?? null,
            byName.get(normalizeName(pairing.blackName)) ?? null,
            pairing.whiteTitle,
            pairing.blackTitle,
            pairing.whiteRating,
            pairing.blackRating,
            pairing.whitePoints,
            pairing.blackPoints,
            pairing.result,
            'chess-results',
            importedAt
          ]
        )
        saved += 1
      }
      this.db.run('COMMIT')
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }
    await this.persist()
    return saved
  }

  listTournamentPairings(tournamentId: string, round?: number): TournamentPairing[] {
    const rows =
      round === undefined
        ? this.query<TournamentPairingRow>(
            `SELECT * FROM tournament_pairings WHERE tournament_id = ?
             ORDER BY round DESC, COALESCE(board, 9999), white_name`,
            [tournamentId]
          )
        : this.query<TournamentPairingRow>(
            `SELECT * FROM tournament_pairings WHERE tournament_id = ? AND round = ?
             ORDER BY COALESCE(board, 9999), white_name`,
            [tournamentId, round]
          )
    return rows.map(asTournamentPairing)
  }

  getSnapshotPlayers(snapshotId: string): ParsedPlayer[] {
    const row = this.one<{ players_json: string | null }>(
      `SELECT players_json FROM tournament_snapshots WHERE id = ?`,
      [snapshotId]
    )
    if (!row?.players_json) return []
    try {
      const parsed = JSON.parse(row.players_json)
      return Array.isArray(parsed) ? (parsed as ParsedPlayer[]) : []
    } catch {
      return []
    }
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
    const followed = this.followedIds()
    const mapped = rows.map(asTournamentPlayer)
    const seenByFide = new Map<string, number>()
    const seenByName = new Map<string, number>()
    const deduped: TournamentPlayer[] = []
    for (const player of mapped) {
      const fideKey = player.fideId?.trim() || null
      const nameKey = player.normalizedName
      const existingIdx = (fideKey ? seenByFide.get(fideKey) : undefined) ?? seenByName.get(nameKey)
      if (existingIdx !== undefined) {
        const current = deduped[existingIdx]
        // Prefer followed player or row with lower (better) rank
        const preferIncoming =
          (!followed.has(current.id) && followed.has(player.id)) || (current.rank === null && player.rank !== null)
        if (preferIncoming) deduped[existingIdx] = player
        continue
      }
      const idx = deduped.length
      deduped.push(player)
      if (fideKey) seenByFide.set(fideKey, idx)
      seenByName.set(nameKey, idx)
    }
    return deduped
  }

  followedIds(): Set<string> {
    return new Set(this.query<{ player_id: string }>(`SELECT player_id FROM follows`).map((row) => row.player_id))
  }

  isFollowing(id: string): boolean {
    return Boolean(this.one(`SELECT 1 FROM follows WHERE player_id = ?`, [id]))
  }

  getPrimaryFavoriteId(): string | null {
    return this.getSetting('primary_favorite_player_id')
  }

  async setPrimaryFavoriteId(playerIdValue: string | null): Promise<void> {
    if (playerIdValue) {
      this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES ('primary_favorite_player_id', ?)`, [
        playerIdValue
      ])
    } else {
      this.db.run(`DELETE FROM settings WHERE key = 'primary_favorite_player_id'`)
    }
    await this.persist()
  }

  async toggleFollow(id: string): Promise<boolean> {
    const following = this.isFollowing(id)
    if (following) {
      this.db.run(`DELETE FROM follows WHERE player_id = ?`, [id])
      if (this.getPrimaryFavoriteId() === id) {
        this.db.run(`DELETE FROM settings WHERE key = 'primary_favorite_player_id'`)
      }
    } else {
      this.db.run(`INSERT INTO follows(player_id, created_at) VALUES (?, ?)`, [id, new Date().toISOString()])
    }
    await this.persist()
    return !following
  }

  listFollowing(playerIdFilter?: string): FollowedPlayer[] {
    const cacheSignature = playerIdFilter ? null : this.directorySignature()
    if (cacheSignature && this.followingCache?.signature === cacheSignature) {
      return this.followingCache.players
    }
    const whereClause = playerIdFilter ? `WHERE f.player_id = ?` : ''
    const params = playerIdFilter ? [playerIdFilter] : []
    const rows = this.query<FollowedPlayerRow>(
      `SELECT p.*, f.note, f.created_at
       FROM follows f
       JOIN players p ON p.id = f.player_id
       ${whereClause}
       ORDER BY f.created_at DESC`,
      params
    )
    const primaryId = this.getPrimaryFavoriteId()
    const mapped = rows.map((row) => {
      // Aggregate each followed player through the player_id index instead of
      // letting SQLite scan all tournament_players for the whole directory.
      const stats = this.one<{
        tournaments_count: number
        average_score: number | null
        average_score_percent: number | null
      }>(
        `SELECT COUNT(DISTINCT tp.tournament_id) AS tournaments_count,
                AVG(tp.points) AS average_score,
                CASE
                  WHEN SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tour.total_rounds ELSE 0 END) > 0
                  THEN MIN(100.0, ROUND(100.0 * SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tp.points ELSE 0 END)
                       / SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tour.total_rounds ELSE 0 END), 1))
                  ELSE NULL
                END AS average_score_percent
         FROM tournament_players tp
         LEFT JOIN tournaments tour ON tour.id = tp.tournament_id
         WHERE tp.player_id = ?`,
        [row.id]
      )
      const latest = this.one<{ name: string }>(
        `SELECT t.name
         FROM tournament_players tp
         JOIN tournaments t ON t.id = tp.tournament_id
         WHERE tp.player_id = ?
         ORDER BY t.imported_at DESC
         LIMIT 1`,
        [row.id]
      )
      return asFollowedPlayer({
        ...row,
        tournaments_count: stats?.tournaments_count ?? 0,
        average_score: stats?.average_score ?? null,
        average_score_percent: stats?.average_score_percent ?? null,
        latest_tournament: latest?.name ?? null
      })
    })
    const ordered = primaryId ? mapped.sort((a, b) => (a.id === primaryId ? -1 : b.id === primaryId ? 1 : 0)) : mapped
    if (cacheSignature) this.followingCache = { signature: cacheSignature, players: ordered }
    return ordered
  }

  /**
   * Searches the full local player directory (not just followed players).
   * Tokens are matched against name, federation, club and FIDE id. The result
   * is intentionally over-fetched and ranked in memory by the picker helper.
   */
  searchPlayers(query = '', options: { limit?: number; excludeId?: string } = {}): PlayerDirectoryEntry[] {
    return this.searchPlayersPage(query, options).entries
  }

  /**
   * Paginated directory search used by the general Players page. The picker
   * still uses `searchPlayers`, which preserves its old signature and defaults.
   */
  /**
   * Cheap fingerprint used by the directory and club caches. It changes when
   * players, tournament participation, links, follows or FIDE profiles change.
   */
  private directorySignature(): string {
    return String(this.one<{ n: number }>('SELECT total_changes() AS n')?.n ?? this.dataRevision)
  }

  /**
   * Materializes per-player aggregates in TEMP tables. Directory queries used
   * to aggregate all 400k+ tournament rows for every filter change; doing it
   * once per data revision keeps subsequent filtering/sorting responsive.
   */
  private ensureStatsCache(): void {
    const signatureRow = this.one<{
      tp: number
      gl: number
      tournaments: number
      tournament_stamp: string
      game_stamp: string
    }>(
      `SELECT
         (SELECT COUNT(*) FROM tournament_players) AS tp,
         (SELECT COUNT(*) FROM game_player_links) AS gl,
         (SELECT COUNT(*) FROM tournaments) AS tournaments,
         (SELECT COALESCE(MAX(imported_at), '') FROM tournaments) AS tournament_stamp,
         (SELECT COALESCE(MAX(imported_at), '') FROM games) AS game_stamp`
    )
    const signature = [
      signatureRow?.tp ?? 0,
      signatureRow?.gl ?? 0,
      signatureRow?.tournaments ?? 0,
      signatureRow?.tournament_stamp ?? '',
      signatureRow?.game_stamp ?? ''
    ].join(':')
    if (this.statsCacheReady && this.statsCacheSignature === signature) return

    this.db.run('DROP TABLE IF EXISTS temp.player_stats')
    this.db.run('DROP TABLE IF EXISTS temp.player_game_stats')
    this.db.run(
      `CREATE TEMP TABLE player_stats AS
       SELECT tp.player_id,
              COUNT(DISTINCT tp.tournament_id) AS tournaments_count,
              MAX(COALESCE(tp.fide_rating, tp.rating_used, tp.national_rating)) AS rating,
              MAX(tp.fide_rating) AS max_fide_rating,
              MAX(tp.rating_used) AS max_rating_used,
              CASE
                WHEN SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tour.total_rounds ELSE 0 END) > 0
                THEN MIN(100.0, ROUND(100.0 * SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tp.points ELSE 0 END)
                     / SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tour.total_rounds ELSE 0 END), 1))
                ELSE NULL
              END AS average_score_percent
       FROM tournament_players tp
       LEFT JOIN tournaments tour ON tour.id = tp.tournament_id
       GROUP BY tp.player_id`
    )
    this.db.run('CREATE INDEX idx_player_stats_player ON player_stats(player_id)')
    this.db.run(
      `CREATE TEMP TABLE player_game_stats AS
       SELECT player_id, COUNT(DISTINCT game_id) AS games_count
       FROM game_player_links
       GROUP BY player_id`
    )
    this.db.run('CREATE INDEX idx_player_game_stats_player ON player_game_stats(player_id)')
    this.statsCacheSignature = signature
    this.statsCacheReady = true
  }

  searchPlayersPage(
    query = '',
    options: {
      limit?: number
      offset?: number
      excludeId?: string
      federation?: string | null
      followed?: 'all' | 'followed' | 'unfollowed'
      info?: PlayerInfoFilter
      ageGroup?: PlayerAgeFilter
      sort?: PlayerDirectorySort
      direction?: 'asc' | 'desc'
    } = {}
  ): { entries: PlayerDirectoryEntry[]; total: number } {
    const cacheKey = JSON.stringify([
      query,
      options.limit ?? null,
      options.offset ?? 0,
      options.excludeId ?? null,
      options.federation ?? null,
      options.followed ?? null,
      options.info ?? null,
      options.ageGroup ?? null,
      options.sort ?? null,
      options.direction ?? null
    ])
    const signature = this.directorySignature()
    const cached = this.playerDirectoryCache.get(cacheKey)
    if (cached && cached.signature === signature) return cached.result
    this.ensureStatsCache()

    const tokens = normalizeName(query).split(/\s+/).filter(Boolean)
    const limit = Math.max(1, Math.min(options.limit ?? (tokens.length ? 240 : 80), 500))
    const offset = Math.max(0, options.offset ?? 0)
    const clauses: string[] = []
    const params: SqlValue[] = []

    if (options.excludeId) {
      clauses.push('p.id != ?')
      params.push(options.excludeId)
    }
    if (options.federation) {
      clauses.push('p.federation = ?')
      params.push(options.federation.toUpperCase())
    }
    if (options.ageGroup && options.ageGroup !== 'all') {
      const referenceYear = new Date().getFullYear()
      if (options.ageGroup === 'unknown') {
        clauses.push('(p.birth_year IS NULL OR p.birth_year < 1900 OR p.birth_year > ?)')
        params.push(referenceYear)
      } else {
        const bounds = ageGroupBounds(options.ageGroup, referenceYear)
        if (bounds) {
          clauses.push('p.birth_year IS NOT NULL AND p.birth_year <= ? AND (? - p.birth_year) BETWEEN ? AND ?')
          params.push(referenceYear, referenceYear, bounds.minAge, bounds.maxAge)
        }
      }
    }
    if (options.followed === 'followed') {
      clauses.push('EXISTS (SELECT 1 FROM follows f2 WHERE f2.player_id = p.id)')
    } else if (options.followed === 'unfollowed') {
      clauses.push('NOT EXISTS (SELECT 1 FROM follows f2 WHERE f2.player_id = p.id)')
    }

    const hasTournamentInfo = 'EXISTS (SELECT 1 FROM tournament_players tpi WHERE tpi.player_id = p.id)'
    const hasPgnInfo = 'EXISTS (SELECT 1 FROM game_player_links gli WHERE gli.player_id = p.id)'
    switch (options.info) {
      case 'with':
        clauses.push(`(${hasTournamentInfo} OR ${hasPgnInfo})`)
        break
      case 'without':
        clauses.push(`(NOT ${hasTournamentInfo} AND NOT ${hasPgnInfo})`)
        break
      case 'tournaments':
        clauses.push(hasTournamentInfo)
        break
      case 'pgns':
        clauses.push(hasPgnInfo)
        break
      case 'both':
        clauses.push(`(${hasTournamentInfo} AND ${hasPgnInfo})`)
        break
      default:
        break
    }

    for (const token of tokens) {
      clauses.push(
        `(p.normalized_name LIKE ? OR COALESCE(p.club, '') LIKE ? OR COALESCE(p.federation, '') LIKE ? OR COALESCE(p.fide_id, '') LIKE ?)`
      )
      const like = `%${token}%`
      params.push(like, like, like, like)
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const normalizedQuery = tokens.length ? tokens.join(' ') : null
    const namePrefix = tokens[0] ? `${tokens[0]}%` : null
    const countRow = this.one<{ total: number }>(`SELECT COUNT(*) AS total FROM players p ${where}`, params)
    const total = countRow?.total ?? 0

    const direction = options.direction === 'asc' ? 'ASC' : 'DESC'
    let orderBy: string
    switch (options.sort) {
      case 'name':
        orderBy = `p.name COLLATE NOCASE ${direction}`
        break
      case 'rating':
        orderBy = `(real_fide_rating IS NULL) ASC, COALESCE(real_fide_rating, 0) ${direction}, COALESCE(rating, 0) ${direction}, p.name COLLATE NOCASE`
        break
      case 'tournaments':
        orderBy = `tournaments_count ${direction}, p.name COLLATE NOCASE`
        break
      case 'games':
        orderBy = `games_count ${direction}, p.name COLLATE NOCASE`
        break
      case 'score':
        orderBy = `(average_score_percent IS NULL) ASC, COALESCE(average_score_percent, 0) ${direction}, p.name COLLATE NOCASE`
        break
      case 'recent':
        orderBy = `(followed_at IS NULL) ASC, followed_at ${direction}, p.name COLLATE NOCASE`
        break
      case 'relevance':
      default:
        orderBy = `CASE
             WHEN ? IS NOT NULL AND p.normalized_name = ? THEN 0
             WHEN ? IS NOT NULL AND p.normalized_name LIKE ? THEN 1
             ELSE 2
           END,
           is_followed DESC,
           (real_fide_rating IS NULL) ASC,
           COALESCE(real_fide_rating, 0) DESC,
           COALESCE(rating, 0) DESC,
           p.name COLLATE NOCASE`
        break
    }
    // The primary favorite is always pinned at the top for quick access.
    orderBy = `is_primary DESC, ${orderBy}`

    const rows = this.query<PlayerDirectoryRow>(
      `SELECT p.id, p.fide_id, p.name, p.normalized_name, p.federation, p.title, p.sex,
              p.birth_year, p.club,
              tp.rating AS rating,
              CASE
                WHEN p.fide_id IS NOT NULL AND p.fide_id != '' THEN COALESCE(
                  CASE WHEN json_valid(fs.value) THEN COALESCE(
                    json_extract(fs.value, '$.standard'),
                    json_extract(fs.value, '$.rapid'),
                    json_extract(fs.value, '$.blitz')
                  ) END,
                  NULLIF(tp.max_fide_rating, 0),
                  NULLIF(tp.max_rating_used, 0)
                )
                ELSE CASE WHEN json_valid(fs.value) THEN COALESCE(
                  json_extract(fs.value, '$.standard'),
                  json_extract(fs.value, '$.rapid'),
                  json_extract(fs.value, '$.blitz')
                ) END
              END AS real_fide_rating,
              COALESCE(tp.tournaments_count, 0) AS tournaments_count,
              COALESCE(gl.games_count, 0) AS games_count,
              CASE WHEN f.player_id IS NOT NULL THEN 1 ELSE 0 END AS is_followed,
              CASE WHEN s.value = p.id THEN 1 ELSE 0 END AS is_primary,
              tp.average_score_percent AS average_score_percent,
              (SELECT t2.name FROM tournament_players tp2
                JOIN tournaments t2 ON t2.id = tp2.tournament_id
                WHERE tp2.player_id = p.id
                ORDER BY t2.imported_at DESC LIMIT 1) AS latest_tournament,
              f.created_at AS followed_at
       FROM players p
       LEFT JOIN follows f ON f.player_id = p.id
       LEFT JOIN settings s ON s.key = 'primary_favorite_player_id'
       LEFT JOIN settings fs ON fs.key = 'player_fide:' || p.id
       LEFT JOIN temp.player_stats tp ON tp.player_id = p.id
       LEFT JOIN temp.player_game_stats gl ON gl.player_id = p.id
       ${where}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`,
      [
        ...params,
        ...(options.sort === 'relevance' || !options.sort
          ? [normalizedQuery, normalizedQuery, namePrefix, namePrefix]
          : []),
        limit,
        offset
      ]
    )

    const result = { entries: rows.map(asPlayerDirectoryEntry), total }
    this.playerDirectoryCache.set(cacheKey, { signature, result })
    while (this.playerDirectoryCache.size > 40) {
      const oldest = this.playerDirectoryCache.keys().next().value
      if (oldest === undefined) break
      this.playerDirectoryCache.delete(oldest)
    }
    return result
  }

  countPlayers(): number {
    return this.one<{ n: number }>(`SELECT COUNT(*) AS n FROM players`)?.n ?? 0
  }

  /** Federations present in the local directory, ordered by player count. */
  listPlayerFederations(): Array<{ federation: string; count: number }> {
    return this.query<{ federation: string; count: number }>(
      `SELECT p.federation AS federation, COUNT(*) AS count
       FROM players p
       WHERE p.federation IS NOT NULL AND p.federation != ''
       GROUP BY p.federation
       ORDER BY count DESC, p.federation`
    )
  }

  /**
   * Resolves any player in the local directory to the same aggregate shape
   * used by followed-player views. This lets flows like prep, compare and the
   * AI coach work with players that are not followed yet.
   */
  getPlayerRecord(playerIdValue: string): FollowedPlayer | null {
    const row = this.one<FollowedPlayerRow>(
      `SELECT p.*, f.note, COALESCE(f.created_at, '') AS created_at,
        COUNT(DISTINCT tp.tournament_id) AS tournaments_count,
        AVG(tp.points) AS average_score,
        CASE
          WHEN SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tour.total_rounds ELSE 0 END) > 0
          THEN MIN(100.0, ROUND(100.0 * SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tp.points ELSE 0 END)
               / SUM(CASE WHEN tp.points IS NOT NULL AND tour.total_rounds > 0 THEN tour.total_rounds ELSE 0 END), 1))
          ELSE NULL
        END AS average_score_percent,
        (SELECT t.name FROM tournament_players tp2
          JOIN tournaments t ON t.id = tp2.tournament_id
          WHERE tp2.player_id = p.id ORDER BY t.imported_at DESC LIMIT 1) AS latest_tournament
       FROM players p
       LEFT JOIN follows f ON f.player_id = p.id
       LEFT JOIN tournament_players tp ON tp.player_id = p.id
       LEFT JOIN tournaments tour ON tour.id = tp.tournament_id
       WHERE p.id = ?
       GROUP BY p.id`,
      [playerIdValue]
    )
    return row ? asFollowedPlayer(row) : null
  }

  private playerDuplicateSignature(): string {
    const row = this.one<{
      players: number
      fides: number
      links: number
      tournamentPlayers: number
      clubs: number
      follows: number
      ranks: number
      ratings: number
      names: number
    }>(
      `SELECT
         (SELECT COUNT(*) FROM players) AS players,
         (SELECT COUNT(*) FROM players WHERE fide_id IS NOT NULL AND trim(fide_id) != '') AS fides,
         (SELECT COUNT(*) FROM game_player_links) AS links,
         (SELECT COUNT(*) FROM tournament_players) AS tournamentPlayers,
         (SELECT COUNT(*) FROM player_clubs) AS clubs,
         (SELECT COUNT(*) FROM follows) AS follows,
         (SELECT COALESCE(SUM(rank), 0) FROM tournament_players) AS ranks,
         (SELECT COALESCE(SUM(rating_used), 0) FROM tournament_players) AS ratings,
         (SELECT COALESCE(SUM(LENGTH(name) * 131 + LENGTH(COALESCE(fide_id, '')) * 17), 0) FROM players) AS names`
    )
    return row ? Object.values(row).join('|') : ''
  }

  private async buildPlayerDuplicateGroups(
    onProgress?: (progress: { percent: number; label: string }) => void
  ): Promise<PlayerDuplicateGroupInternal[]> {
    const signature = this.playerDuplicateSignature()
    if (this.playerDuplicateCache && this.playerDuplicateCache.signature === signature) {
      onProgress?.({ percent: 100, label: 'Listo' })
      return this.playerDuplicateCache.groups
    }
    onProgress?.({ percent: 2, label: 'Leyendo jugadores' })
    const players = this.query<PlayerBaseRow>(
      `SELECT id, fide_id, name, normalized_name, federation, title, sex, birth_year, club
       FROM players`
    ).map(asPlayerBase)
    const byId = new Map(players.map((player) => [player.id, player]))
    const followed = this.followedIds()
    const primaryId = this.getPrimaryFavoriteId()
    onProgress?.({ percent: 8, label: 'Preparando nombres' })
    await yieldToBrowser()

    const nameKeyById = new Map<string, string>()
    const looseKeyById = new Map<string, string>()
    const tokensById = new Map<string, string[]>()
    for (let index = 0; index < players.length; index += 1) {
      const player = players[index]
      const tokens = dedupeNameTokens(player.name)
      tokensById.set(player.id, tokens)
      nameKeyById.set(player.id, tokens.slice().sort().join(' '))
      looseKeyById.set(
        player.id,
        tokens
          .filter((token) => token.length > 1)
          .sort()
          .join(' ')
      )
      if (index > 0 && index % 5000 === 0) {
        onProgress?.({
          percent: 8 + Math.round((index / Math.max(1, players.length)) * 12),
          label: 'Preparando nombres'
        })
        await yieldToBrowser()
      }
    }
    const nameKey = (player: Player): string => nameKeyById.get(player.id) ?? ''
    const looseKey = (player: Player): string => looseKeyById.get(player.id) ?? ''

    onProgress?.({ percent: 22, label: 'Calculando actividad' })
    await yieldToBrowser()
    const countBy = (table: string): Map<string, number> => {
      const rows = this.query<{ player_id: string; n: number }>(
        `SELECT player_id, COUNT(*) AS n FROM ${table} GROUP BY player_id`
      )
      return new Map(rows.map((row) => [row.player_id, row.n]))
    }
    const gameCounts = countBy('game_player_links')
    const tournamentCounts = countBy('tournament_players')
    const clubCounts = countBy('player_clubs')
    await yieldToBrowser()

    const score = (player: Player): number =>
      (player.id === primaryId ? 1_000_000 : 0) +
      (followed.has(player.id) ? 100_000 : 0) +
      (isStrongFideId(player.fideId) ? 50_000 : 0) +
      (player.fideId ? 10_000 : 0) +
      (gameCounts.get(player.id) ?? 0) * 10 +
      (tournamentCounts.get(player.id) ?? 0) * 2 +
      (clubCounts.get(player.id) ?? 0)

    const federation = (player: Player) => (player.federation ?? '').trim().toUpperCase()
    const federationsCompatible = (a: Player, b: Player): boolean => {
      const fa = federation(a)
      const fb = federation(b)
      return !fa || !fb || fa === fb
    }
    const birthsCompatible = (a: Player, b: Player): boolean =>
      a.birthYear === null || b.birthYear === null || a.birthYear === b.birthYear

    const parent = new Map<string, string>(players.map((player) => [player.id, player.id]))
    const members = new Map<string, Player[]>(players.map((player) => [player.id, [player]]))
    const find = (id: string): string => {
      let root = id
      while (parent.get(root) !== root) root = parent.get(root) as string
      while (parent.get(id) !== id) {
        const next = parent.get(id) as string
        parent.set(id, root)
        id = next
      }
      return root
    }
    const union = (a: string, b: string): string => {
      const rootA = find(a)
      const rootB = find(b)
      if (rootA === rootB) return rootA
      parent.set(rootB, rootA)
      const merged = members.get(rootA) ?? []
      merged.push(...(members.get(rootB) ?? []))
      members.delete(rootB)
      members.set(rootA, merged)
      return rootA
    }

    const byFide = new Map<string, string[]>()
    for (const player of players) {
      const fideId = player.fideId?.trim()
      if (!fideId) continue
      const list = byFide.get(fideId) ?? []
      list.push(player.id)
      byFide.set(fideId, list)
    }
    for (const ids of byFide.values()) {
      for (let index = 1; index < ids.length; index += 1) union(ids[0], ids[index])
    }

    // Two different identities in the same tournament with the same rank and
    // rating are almost always the same participant imported twice.
    const evidencePairs = new Set<string>()
    const evidenceRows = this.query<{ a: string; b: string }>(
      `SELECT a.player_id AS a, b.player_id AS b
       FROM tournament_players a
       JOIN tournament_players b
         ON a.tournament_id = b.tournament_id
        AND a.player_id < b.player_id
        AND a.rank = b.rank
        AND a.rating_used = b.rating_used
       WHERE a.rank IS NOT NULL AND a.rating_used IS NOT NULL`
    )
    const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`)
    for (const row of evidenceRows) evidencePairs.add(pairKey(row.a, row.b))
    onProgress?.({ percent: 30, label: 'Cruzando torneos' })
    await yieldToBrowser()

    const uniqueRoots = (roots: Iterable<string> | undefined): string[] => [
      ...new Set([...(roots ?? [])].map((root) => find(root)))
    ]
    const componentCompatible = (root: string, player: Player): boolean =>
      (members.get(find(root)) ?? []).some(
        (member) => federationsCompatible(member, player) && birthsCompatible(member, player)
      )
    const componentHasEvidence = (root: string, player: Player): boolean =>
      (members.get(find(root)) ?? []).some(
        (member) => member.id !== player.id && evidencePairs.has(pairKey(member.id, player.id))
      )

    const fideNameMaps = (strongOnly: boolean): { strict: Map<string, string[]>; loose: Map<string, string[]> } => {
      const strict = new Map<string, string[]>()
      const loose = new Map<string, string[]>()
      for (const player of players) {
        if (!player.fideId) continue
        if (strongOnly && !isStrongFideId(player.fideId)) continue
        const root = find(player.id)
        const strictKey = nameKey(player)
        const guaranteedLooseKey = looseKey(player)
        if (strictKey) {
          const list = strict.get(strictKey) ?? []
          if (!list.includes(root)) list.push(root)
          strict.set(strictKey, list)
        }
        if (guaranteedLooseKey) {
          const list = loose.get(guaranteedLooseKey) ?? []
          if (!list.includes(root)) list.push(root)
          loose.set(guaranteedLooseKey, list)
        }
      }
      return { strict, loose }
    }

    // Short numeric "FIDE IDs" coming from PGN exports are usually local
    // registration numbers. Attach them to the one strong FIDE identity with
    // the same name and federation.
    const strongAnchors = fideNameMaps(true)
    onProgress?.({ percent: 40, label: 'Agrupando FIDE' })
    await yieldToBrowser()
    for (const player of players) {
      if (!player.fideId || isStrongFideId(player.fideId)) continue
      let candidates = uniqueRoots(strongAnchors.strict.get(nameKey(player))).filter((root) =>
        componentCompatible(root, player)
      )
      if (!candidates.length) {
        candidates = uniqueRoots(strongAnchors.loose.get(looseKey(player))).filter(
          (root) => componentCompatible(root, player) && componentHasEvidence(root, player)
        )
      }
      if (!candidates.length) {
        // A short ID often carries an extra middle name ("Pablo Patricio").
        // Try dropping one non-family token and looking for a unique anchor.
        const tokens = tokensById.get(player.id) ?? []
        if (tokens.length >= 3) {
          const subsetRoots = new Set<string>()
          for (let index = 0; index < tokens.length; index += 1) {
            if (FAMILY_NAME_SUFFIXES.has(tokens[index])) continue
            const key = tokens
              .filter((_, tokenIndex) => tokenIndex !== index)
              .sort()
              .join(' ')
            for (const root of uniqueRoots(strongAnchors.strict.get(key))) {
              if (componentCompatible(root, player)) subsetRoots.add(root)
            }
          }
          if (subsetRoots.size === 1) candidates = [...subsetRoots]
        }
      }
      if (candidates.length === 1) union(player.id, candidates[0])
    }
    onProgress?.({ percent: 55, label: 'Uniendo variantes' })
    await yieldToBrowser()

    // Attach players without FIDE to the single compatible FIDE identity with
    // the same canonical name.
    const fideAnchors = fideNameMaps(false)
    const assigned = new Set<string>()
    for (const player of players) {
      if (player.fideId) continue
      let candidates = uniqueRoots(fideAnchors.strict.get(nameKey(player))).filter((root) =>
        componentCompatible(root, player)
      )
      if (!candidates.length) {
        candidates = uniqueRoots(fideAnchors.loose.get(looseKey(player))).filter(
          (root) => componentCompatible(root, player) && componentHasEvidence(root, player)
        )
      }
      if (candidates.length === 1) {
        union(player.id, candidates[0])
        assigned.add(player.id)
      }
    }
    onProgress?.({ percent: 70, label: 'Agrupando jugadores locales' })
    await yieldToBrowser()

    const strictGroups = new Map<string, string[]>()
    const clubGroups = new Map<string, string[]>()
    for (const player of players) {
      if (player.fideId || assigned.has(player.id)) continue
      const playerNameKey = nameKey(player)
      const fed = federation(player)
      let group: string[] | undefined
      if (player.birthYear !== null) {
        const key = `${playerNameKey}|${fed}|${player.birthYear}`
        group = strictGroups.get(key)
        if (!group) {
          group = []
          strictGroups.set(key, group)
        }
      }
      if (!group && player.club) {
        const key = `${playerNameKey}|${fed}|${normalizeClubName(player.club)}`
        const candidate = clubGroups.get(key)
        if (
          candidate &&
          candidate.every((id) => {
            const other = byId.get(id)
            return other ? birthsCompatible(player, other) : true
          })
        ) {
          group = candidate
        } else if (!candidate) {
          group = []
          clubGroups.set(key, group)
        }
      }
      if (group) {
        group.push(player.id)
        if (group.length > 1) union(group[0], player.id)
      }
    }
    onProgress?.({ percent: 85, label: 'Revisando clubes' })
    await yieldToBrowser()

    const components = new Map<string, Player[]>()
    for (const player of players) {
      const root = find(player.id)
      const list = components.get(root) ?? []
      list.push(player)
      components.set(root, list)
    }
    onProgress?.({ percent: 92, label: 'Ordenando grupos' })
    await yieldToBrowser()

    const groups = [...components.values()]
      .filter((list) => list.length > 1)
      .map((list) => {
        const ordered = [...list].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))
        return {
          keeper: ordered[0],
          duplicates: ordered.slice(1),
          reason: list.some((player) => Boolean(player.fideId)) ? ('fide' as const) : ('name' as const)
        }
      })
    onProgress?.({ percent: 100, label: 'Listo' })
    this.playerDuplicateCache = { signature, groups }
    return groups
  }

  async previewPlayerDuplicates(
    onProgress?: (progress: { percent: number; label: string }) => void
  ): Promise<PlayerDuplicatePreview> {
    const groups = await this.buildPlayerDuplicateGroups(onProgress)
    const playersBefore = this.one<{ n: number }>(`SELECT COUNT(*) AS n FROM players`)?.n ?? 0
    const duplicatesRemoved = groups.reduce((sum, group) => sum + group.duplicates.length, 0)
    const previewGroups = groups.map((group) => ({
      keeperId: group.keeper.id,
      keeperName: group.keeper.name,
      reason: group.reason,
      duplicates: group.duplicates.map((player) => ({
        id: player.id,
        name: player.name,
        fideId: player.fideId
      }))
    }))
    return {
      groups: previewGroups,
      playersBefore,
      playersAfter: playersBefore - duplicatesRemoved,
      duplicatesRemoved
    }
  }

  async dedupePlayers(options?: {
    onProgress?: (done: number, total: number) => void
    onPreviewProgress?: (progress: { percent: number; label: string }) => void
  }): Promise<PlayerDedupeResult> {
    const groups = await this.buildPlayerDuplicateGroups(options?.onPreviewProgress)
    const playersBefore = this.one<{ n: number }>(`SELECT COUNT(*) AS n FROM players`)?.n ?? 0
    if (!groups.length) {
      return { groupsMerged: 0, playersRemoved: 0, playersBefore, playersAfter: playersBefore }
    }

    let playersRemoved = 0
    const affectedTournaments = new Set<string>()
    this.db.run('BEGIN')
    try {
      for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
        const group = groups[groupIndex]
        const keeper = { ...group.keeper }
        let keeperFollowed = Boolean(this.one(`SELECT 1 FROM follows WHERE player_id = ?`, [keeper.id]))

        for (const duplicate of group.duplicates) {
          const previousKeeperFide = keeper.fideId
          if (!keeper.fideId || (!isStrongFideId(keeper.fideId) && isStrongFideId(duplicate.fideId))) {
            keeper.fideId = duplicate.fideId
          }
          if (previousKeeperFide && previousKeeperFide !== keeper.fideId) {
            this.db.run(`INSERT OR REPLACE INTO player_fide_aliases(fide_id, player_id) VALUES (?, ?)`, [
              previousKeeperFide,
              keeper.id
            ])
          }
          if (duplicate.fideId && duplicate.fideId !== keeper.fideId) {
            this.db.run(`INSERT OR REPLACE INTO player_fide_aliases(fide_id, player_id) VALUES (?, ?)`, [
              duplicate.fideId,
              keeper.id
            ])
          }
          this.db.run(`UPDATE player_fide_aliases SET player_id = ? WHERE player_id = ?`, [keeper.id, duplicate.id])
          keeper.federation = keeper.federation ?? duplicate.federation
          keeper.title = keeper.title ?? duplicate.title
          keeper.sex = keeper.sex ?? duplicate.sex
          keeper.birthYear = keeper.birthYear ?? duplicate.birthYear
          keeper.club = keeper.club ?? duplicate.club
          if (!keeper.name.includes(',') && duplicate.name.includes(',')) {
            keeper.name = duplicate.name
            keeper.normalizedName = duplicate.normalizedName
          }

          const follow = this.one<{ note: string | null; created_at: string }>(
            `SELECT note, created_at FROM follows WHERE player_id = ?`,
            [duplicate.id]
          )
          if (follow && !keeperFollowed) {
            this.db.run(`INSERT OR REPLACE INTO follows(player_id, note, created_at) VALUES (?, ?, ?)`, [
              keeper.id,
              follow.note,
              follow.created_at
            ])
            keeperFollowed = true
          }
          this.db.run(`DELETE FROM follows WHERE player_id = ?`, [duplicate.id])

          this.db.run(
            `INSERT OR IGNORE INTO game_player_links(game_id, player_id, created_at)
             SELECT game_id, ?, created_at FROM game_player_links WHERE player_id = ?`,
            [keeper.id, duplicate.id]
          )
          this.db.run(`DELETE FROM game_player_links WHERE player_id = ?`, [duplicate.id])

          const tournamentRows = this.query<{
            tournament_id: string
            rank: number | null
            rating_used: number | null
            fide_rating: number | null
            national_rating: number | null
            points: number | null
            performance: number | null
            board: number | null
            age: number | null
            raw_json: string | null
            snapshot_round: number | null
          }>(
            `SELECT tournament_id, rank, rating_used, fide_rating, national_rating, points,
                    performance, board, age, raw_json, snapshot_round
             FROM tournament_players WHERE player_id = ?`,
            [duplicate.id]
          )
          for (const row of tournamentRows) {
            affectedTournaments.add(row.tournament_id)
            const existing = this.one<{
              rank: number | null
              rating_used: number | null
              fide_rating: number | null
              national_rating: number | null
              points: number | null
              performance: number | null
              board: number | null
              age: number | null
              raw_json: string | null
              snapshot_round: number | null
            }>(
              `SELECT rank, rating_used, fide_rating, national_rating, points, performance,
                      board, age, raw_json, snapshot_round
               FROM tournament_players WHERE tournament_id = ? AND player_id = ?`,
              [row.tournament_id, keeper.id]
            )
            if (!existing) {
              this.db.run(`UPDATE tournament_players SET player_id = ? WHERE tournament_id = ? AND player_id = ?`, [
                keeper.id,
                row.tournament_id,
                duplicate.id
              ])
            } else {
              this.db.run(
                `UPDATE tournament_players SET
                   rank = COALESCE(rank, ?),
                   rating_used = COALESCE(rating_used, ?),
                   fide_rating = COALESCE(fide_rating, ?),
                   national_rating = COALESCE(national_rating, ?),
                   points = COALESCE(points, ?),
                   performance = COALESCE(performance, ?),
                   board = COALESCE(board, ?),
                   age = COALESCE(age, ?),
                   raw_json = CASE WHEN ? IS NOT NULL AND (raw_json IS NULL OR length(?) > length(raw_json)) THEN ? ELSE raw_json END,
                   snapshot_round = COALESCE(snapshot_round, ?)
                 WHERE tournament_id = ? AND player_id = ?`,
                [
                  row.rank,
                  row.rating_used,
                  row.fide_rating,
                  row.national_rating,
                  row.points,
                  row.performance,
                  row.board,
                  row.age,
                  row.raw_json,
                  row.raw_json,
                  row.raw_json,
                  row.snapshot_round,
                  row.tournament_id,
                  keeper.id
                ]
              )
              this.db.run(`DELETE FROM tournament_players WHERE tournament_id = ? AND player_id = ?`, [
                row.tournament_id,
                duplicate.id
              ])
            }
          }

          const clubRows = this.query<{
            normalized_club: string
            first_seen: string | null
            last_seen: string | null
            last_tournament_id: string | null
            last_tournament_date: string | null
            observations: number
          }>(
            `SELECT normalized_club, first_seen, last_seen, last_tournament_id, last_tournament_date, observations
             FROM player_clubs WHERE player_id = ?`,
            [duplicate.id]
          )
          for (const row of clubRows) {
            const existing = this.one<{ observations: number }>(
              `SELECT observations FROM player_clubs WHERE player_id = ? AND normalized_club = ?`,
              [keeper.id, row.normalized_club]
            )
            if (!existing) {
              this.db.run(`UPDATE player_clubs SET player_id = ? WHERE player_id = ? AND normalized_club = ?`, [
                keeper.id,
                duplicate.id,
                row.normalized_club
              ])
            } else {
              this.db.run(
                `UPDATE player_clubs SET
                   first_seen = CASE WHEN ? IS NULL THEN first_seen WHEN first_seen IS NULL THEN ? WHEN ? < first_seen THEN ? ELSE first_seen END,
                   last_seen = CASE WHEN ? IS NULL THEN last_seen WHEN last_seen IS NULL THEN ? WHEN ? > last_seen THEN ? ELSE last_seen END,
                   last_tournament_id = CASE WHEN ? IS NOT NULL AND (last_tournament_date IS NULL OR ? >= last_tournament_date) THEN ? ELSE last_tournament_id END,
                   last_tournament_date = CASE WHEN ? IS NOT NULL AND (last_tournament_date IS NULL OR ? >= last_tournament_date) THEN ? ELSE last_tournament_date END,
                   observations = observations + ?
                 WHERE player_id = ? AND normalized_club = ?`,
                [
                  row.first_seen,
                  row.first_seen,
                  row.first_seen,
                  row.first_seen,
                  row.last_seen,
                  row.last_seen,
                  row.last_seen,
                  row.last_seen,
                  row.last_tournament_id,
                  row.last_tournament_date,
                  row.last_tournament_id,
                  row.last_tournament_date,
                  row.last_tournament_date,
                  row.last_tournament_date,
                  row.observations,
                  keeper.id,
                  row.normalized_club
                ]
              )
              this.db.run(`DELETE FROM player_clubs WHERE player_id = ? AND normalized_club = ?`, [
                duplicate.id,
                row.normalized_club
              ])
            }
          }

          this.db.run(`UPDATE tournament_pairings SET white_player_id = ? WHERE white_player_id = ?`, [
            keeper.id,
            duplicate.id
          ])
          this.db.run(`UPDATE tournament_pairings SET black_player_id = ? WHERE black_player_id = ?`, [
            keeper.id,
            duplicate.id
          ])

          const fideSetting = this.getSetting(`player_fide:${duplicate.id}`)
          if (fideSetting) {
            if (!this.getSetting(`player_fide:${keeper.id}`)) {
              this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
                `player_fide:${keeper.id}`,
                fideSetting
              ])
            }
            this.db.run(`DELETE FROM settings WHERE key = ?`, [`player_fide:${duplicate.id}`])
          }

          const duplicateHandles = this.getSetting(`player_handles:${duplicate.id}`)
          if (duplicateHandles) {
            const keeperHandles = this.getSetting(`player_handles:${keeper.id}`)
            let mergedHandles = duplicateHandles
            if (keeperHandles) {
              try {
                const a = JSON.parse(keeperHandles) as { lichessUser?: string | null; chessComUser?: string | null }
                const b = JSON.parse(duplicateHandles) as { lichessUser?: string | null; chessComUser?: string | null }
                mergedHandles = JSON.stringify({
                  lichessUser: a.lichessUser ?? b.lichessUser ?? null,
                  chessComUser: a.chessComUser ?? b.chessComUser ?? null
                })
              } catch {
                // Keep the existing handles if one payload is malformed.
              }
            }
            this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
              `player_handles:${keeper.id}`,
              mergedHandles
            ])
            this.db.run(`DELETE FROM settings WHERE key = ?`, [`player_handles:${duplicate.id}`])
          }

          this.db.run(`UPDATE settings SET value = ? WHERE key = 'primary_favorite_player_id' AND value = ?`, [
            keeper.id,
            duplicate.id
          ])
          const coachThread = this.getSetting(`ai_coach_thread:${duplicate.id}`)
          if (coachThread) {
            if (!this.getSetting(`ai_coach_thread:${keeper.id}`)) {
              this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
                `ai_coach_thread:${keeper.id}`,
                coachThread
              ])
            }
            this.db.run(`DELETE FROM settings WHERE key = ?`, [`ai_coach_thread:${duplicate.id}`])
          }
          this.db.run(`UPDATE online_sessions SET white_player_id = ? WHERE white_player_id = ?`, [
            keeper.id,
            duplicate.id
          ])
          this.db.run(`UPDATE online_sessions SET black_player_id = ? WHERE black_player_id = ?`, [
            keeper.id,
            duplicate.id
          ])
          this.db.run(`DELETE FROM players WHERE id = ?`, [duplicate.id])
          playersRemoved += 1
        }

        this.db.run(
          `UPDATE players SET fide_id = ?, name = ?, normalized_name = ?, federation = ?, title = ?, sex = ?, birth_year = ?, club = ? WHERE id = ?`,
          [
            keeper.fideId,
            keeper.name,
            normalizeName(keeper.name),
            keeper.federation,
            keeper.title,
            keeper.sex,
            keeper.birthYear,
            keeper.club,
            keeper.id
          ]
        )
        if (groupIndex % 25 === 24 || groupIndex === groups.length - 1) {
          options?.onProgress?.(groupIndex + 1, groups.length)
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
      }

      for (const tournamentId of affectedTournaments) {
        this.db.run(
          `UPDATE tournaments SET players_count = (
             SELECT COUNT(*) FROM tournament_players WHERE tournament_id = tournaments.id
           ) WHERE id = ?`,
          [tournamentId]
        )
      }
      this.db.run('COMMIT')
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }

    await this.persist()
    if (playersRemoved > 0) await this.autoLinkGames()
    this.playerDuplicateCache = null
    return {
      groupsMerged: groups.length,
      playersRemoved,
      playersBefore,
      playersAfter: playersBefore - playersRemoved
    }
  }

  private loadClubPlayers(filterKey?: string): ClubPlayerInternal[] {
    const rows = this.query<{
      id: string
      name: string
      federation: string | null
      title: string | null
      birth_year: number | null
      normalized_club: string
      club: string
      last_seen: string | null
      rating: number | null
      fide_rating: number | null
      tournaments: number
      titles: number
      podiums: number
      avg_performance: number | null
      avg_score: number | null
    }>(
      `WITH current_club AS (
         SELECT player_id, normalized_club, club, last_seen,
                ROW_NUMBER() OVER (
                  PARTITION BY player_id
                  ORDER BY COALESCE(last_seen, last_tournament_date, '') DESC
                ) AS rn
         FROM player_clubs
       )
       SELECT p.id, p.name, p.federation, p.title, p.birth_year,
              c.normalized_club, c.club, c.last_seen,
              CASE
                WHEN json_valid(fs.value) THEN COALESCE(
                  json_extract(fs.value, '$.standard'),
                  json_extract(fs.value, '$.rapid'),
                  json_extract(fs.value, '$.blitz')
                )
                ELSE tp.max_rating
              END AS rating,
              CASE
                WHEN json_valid(fs.value) THEN COALESCE(
                  json_extract(fs.value, '$.standard'),
                  json_extract(fs.value, '$.rapid'),
                  json_extract(fs.value, '$.blitz')
                )
                ELSE NULLIF(tp.max_fide_rating, 0)
              END AS fide_rating,              COALESCE(tp.tournaments, 0) AS tournaments,
              COALESCE(tp.titles, 0) AS titles,
              COALESCE(tp.podiums, 0) AS podiums,
              tp.avg_performance,
              tp.avg_score
       FROM players p
       JOIN current_club c ON c.player_id = p.id AND c.rn = 1
       LEFT JOIN settings fs ON fs.key = ('player_fide:' || p.id)
       LEFT JOIN (
         SELECT tp.player_id,
                MAX(COALESCE(tp.fide_rating, tp.rating_used, tp.national_rating)) AS max_rating,
                MAX(tp.fide_rating) AS max_fide_rating,
                COUNT(DISTINCT tp.tournament_id) AS tournaments,
                COUNT(DISTINCT CASE WHEN tp.rank = 1 THEN tp.tournament_id END) AS titles,
                COUNT(DISTINCT CASE WHEN tp.rank BETWEEN 1 AND 3 THEN tp.tournament_id END) AS podiums,
                AVG(tp.performance) AS avg_performance,
                AVG(CASE WHEN tp.points IS NOT NULL AND t.total_rounds > 0
                         THEN tp.points * 100.0 / t.total_rounds END) AS avg_score
         FROM tournament_players tp
         LEFT JOIN tournaments t ON t.id = tp.tournament_id
         ${filterKey ? 'WHERE tp.player_id IN (SELECT player_id FROM player_clubs WHERE normalized_club = ?)' : ''}
         GROUP BY tp.player_id
       ) tp ON tp.player_id = p.id
       ${filterKey ? 'WHERE c.normalized_club = ?' : ''}`,
      filterKey ? [filterKey, filterKey] : []
    )
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      federation: row.federation,
      title: row.title,
      birthYear: row.birth_year ?? null,
      normalizedClub: row.normalized_club,
      club: row.club,
      lastSeen: row.last_seen,
      rating: row.rating ?? null,
      fideRating: row.fide_rating ?? null,
      tournaments: Number(row.tournaments ?? 0),
      titles: Number(row.titles ?? 0),
      podiums: Number(row.podiums ?? 0),
      averagePerformance: row.avg_performance ?? null,
      averageScorePercent: row.avg_score ?? null
    }))
  }

  private loadClubAggregates(filterKey?: string): Map<string, ClubAggregateInternal> {
    const rows = this.query<{
      normalized_club: string
      tournaments: number
      titles: number
      podiums: number
      avg_performance: number | null
      avg_score: number | null
    }>(
      `WITH current_club AS (
         SELECT player_id, normalized_club,
                ROW_NUMBER() OVER (
                  PARTITION BY player_id
                  ORDER BY COALESCE(last_seen, last_tournament_date, '') DESC
                ) AS rn
         FROM player_clubs
       )
       SELECT c.normalized_club,
              COUNT(DISTINCT tp.tournament_id) AS tournaments,
              COUNT(DISTINCT CASE WHEN tp.rank = 1 THEN tp.tournament_id END) AS titles,
              COUNT(DISTINCT CASE WHEN tp.rank BETWEEN 1 AND 3 THEN tp.tournament_id END) AS podiums,
              AVG(tp.performance) AS avg_performance,
              AVG(CASE WHEN tp.points IS NOT NULL AND t.total_rounds > 0
                       THEN tp.points * 100.0 / t.total_rounds END) AS avg_score
       FROM current_club c
       JOIN tournament_players tp ON tp.player_id = c.player_id
       JOIN tournaments t ON t.id = tp.tournament_id
       WHERE c.rn = 1
       ${filterKey ? 'AND c.normalized_club = ?' : ''}
       GROUP BY c.normalized_club`,
      filterKey ? [filterKey] : []
    )
    return new Map(
      rows.map((row) => [
        row.normalized_club,
        {
          tournaments: Number(row.tournaments ?? 0),
          titles: Number(row.titles ?? 0),
          podiums: Number(row.podiums ?? 0),
          averagePerformance: row.avg_performance ?? null,
          averageScorePercent: row.avg_score ?? null
        }
      ])
    )
  }

  private clubSummarySignature(): string {
    return String(this.one<{ n: number }>('SELECT total_changes() AS n')?.n ?? this.dataRevision)
  }

  listClubSummaries(): ClubSummary[] {
    const signature = this.clubSummarySignature()
    if (this.clubSummaryCache && this.clubSummaryCache.signature === signature) {
      return this.clubSummaryCache.summaries
    }
    const rows = this.loadClubPlayers()
    const aggregates = this.loadClubAggregates()
    const clubs = new Map<
      string,
      {
        names: Map<string, number>
        countries: Map<string, number>
        playerCount: number
        ratingSum: number
        ratingCount: number
        fideRatingSum: number
        fideRatingCount: number
        ageSum: number
        ageCount: number
      }
    >()
    for (const row of rows) {
      const current = clubs.get(row.normalizedClub) ?? {
        names: new Map<string, number>(),
        countries: new Map<string, number>(),
        playerCount: 0,
        ratingSum: 0,
        ratingCount: 0,
        fideRatingSum: 0,
        fideRatingCount: 0,
        ageSum: 0,
        ageCount: 0
      }
      current.playerCount += 1
      current.names.set(row.club, (current.names.get(row.club) ?? 0) + 1)
      const federation = (row.federation ?? '').trim().toUpperCase()
      if (federation) {
        current.countries.set(federation, (current.countries.get(federation) ?? 0) + 1)
      }
      if (row.rating !== null && row.rating > 0) {
        current.ratingSum += row.rating
        current.ratingCount += 1
      }
      if (row.fideRating !== null && row.fideRating > 0) {
        current.fideRatingSum += row.fideRating
        current.fideRatingCount += 1
      }
      const age = ageFromBirthYear(row.birthYear)
      if (age !== null) {
        current.ageSum += age
        current.ageCount += 1
      }
      clubs.set(row.normalizedClub, current)
    }

    const topKey = (counts: Map<string, number>): string | null =>
      [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null

    const summaries = [...clubs.entries()].map(([key, data]) => {
      const aggregate = aggregates.get(key)
      return {
        key,
        name: topKey(data.names) ?? key,
        country: topKey(data.countries),
        playerCount: data.playerCount,
        averageAge: data.ageCount ? Math.round(data.ageSum / data.ageCount) : null,
        averageRating: data.ratingCount ? Math.round(data.ratingSum / data.ratingCount) : null,
        averageFideRating: data.fideRatingCount ? Math.round(data.fideRatingSum / data.fideRatingCount) : null,
        averagePerformance: aggregate?.averagePerformance ?? null,
        averageScorePercent:
          aggregate?.averageScorePercent !== null && aggregate?.averageScorePercent !== undefined
            ? Math.round(aggregate.averageScorePercent * 10) / 10
            : null,
        tournaments: aggregate?.tournaments ?? 0,
        titles: aggregate?.titles ?? 0,
        podiums: aggregate?.podiums ?? 0
      }
    })
    this.clubSummaryCache = { signature, summaries }
    return summaries
  }

  getClubDetail(key: string): ClubDetail | null {
    const rows = this.loadClubPlayers(key)
    if (!rows.length) return null
    const aggregate = this.loadClubAggregates(key).get(key)
    const names = new Map<string, number>()
    const countries = new Map<string, number>()
    let ratingSum = 0
    let ratingCount = 0
    let fideRatingSum = 0
    let fideRatingCount = 0
    let ageSum = 0
    let ageCount = 0
    for (const row of rows) {
      names.set(row.club, (names.get(row.club) ?? 0) + 1)
      const federation = (row.federation ?? '').trim().toUpperCase()
      if (federation) countries.set(federation, (countries.get(federation) ?? 0) + 1)
      if (row.rating !== null && row.rating > 0) {
        ratingSum += row.rating
        ratingCount += 1
      }
      if (row.fideRating !== null && row.fideRating > 0) {
        fideRatingSum += row.fideRating
        fideRatingCount += 1
      }
      const age = ageFromBirthYear(row.birthYear)
      if (age !== null) {
        ageSum += age
        ageCount += 1
      }
    }
    const topKey = (counts: Map<string, number>): string | null =>
      [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null
    const summary: ClubSummary = {
      key,
      name: topKey(names) ?? key,
      country: topKey(countries),
      playerCount: rows.length,
      averageAge: ageCount ? Math.round(ageSum / ageCount) : null,
      averageRating: ratingCount ? Math.round(ratingSum / ratingCount) : null,
      averageFideRating: fideRatingCount ? Math.round(fideRatingSum / fideRatingCount) : null,
      averagePerformance: aggregate?.averagePerformance ?? null,
      averageScorePercent:
        aggregate?.averageScorePercent !== null && aggregate?.averageScorePercent !== undefined
          ? Math.round(aggregate.averageScorePercent * 10) / 10
          : null,
      tournaments: aggregate?.tournaments ?? 0,
      titles: aggregate?.titles ?? 0,
      podiums: aggregate?.podiums ?? 0
    }

    const players: ClubPlayerSummary[] = rows
      .map((player) => ({
        id: player.id,
        name: player.name,
        federation: player.federation,
        title: player.title,
        birthYear: player.birthYear,
        rating: player.rating,
        fideRating: player.fideRating,
        tournaments: player.tournaments,
        titles: player.titles,
        podiums: player.podiums,
        averagePerformance: player.averagePerformance,
        averageScorePercent:
          player.averageScorePercent !== null ? Math.round(player.averageScorePercent * 10) / 10 : null,
        lastSeen: player.lastSeen
      }))
      .sort(
        (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.tournaments - a.tournaments || a.name.localeCompare(b.name)
      )

    const wins = this.query<{
      tournament_id: string
      tournament_name: string
      date_text: string | null
      player_id: string
      player_name: string
    }>(
      `WITH current_club AS (
         SELECT player_id, normalized_club,
                ROW_NUMBER() OVER (
                  PARTITION BY player_id
                  ORDER BY COALESCE(last_seen, last_tournament_date, '') DESC
                ) AS rn
         FROM player_clubs
         WHERE normalized_club = ?
       )
       SELECT DISTINCT t.id AS tournament_id, t.name AS tournament_name, t.date_text,
              p.id AS player_id, p.name AS player_name
       FROM current_club c
       JOIN tournament_players tp ON tp.player_id = c.player_id
       JOIN tournaments t ON t.id = tp.tournament_id
       JOIN players p ON p.id = c.player_id
       WHERE c.rn = 1
         AND tp.rank = 1
       ORDER BY t.date_text DESC
       LIMIT 50`,
      [key]
    ).map<ClubWin>((row) => ({
      tournamentId: row.tournament_id,
      tournamentName: row.tournament_name,
      dateText: row.date_text,
      playerId: row.player_id,
      playerName: row.player_name
    }))

    return { summary, players, wins }
  }

  private loadClubDedupeEntries(): Map<string, ClubDedupeEntry> {
    const rows = this.query<{
      normalized_club: string
      club: string
      player_id: string
      federation: string | null
    }>(
      `WITH current_club AS (
         SELECT player_id, club, normalized_club,
                ROW_NUMBER() OVER (
                  PARTITION BY player_id
                  ORDER BY COALESCE(last_seen, last_tournament_date, '') DESC
                ) AS rn
         FROM player_clubs
       )
       SELECT cc.normalized_club, cc.club, cc.player_id, p.federation
       FROM current_club cc
       JOIN players p ON p.id = cc.player_id
       WHERE cc.rn = 1`
    )

    const raw = new Map<
      string,
      {
        names: Map<string, number>
        countries: Map<string, number>
        currentPlayers: Set<string>
        historyPlayers: Set<string>
      }
    >()
    for (const row of rows) {
      const entry = raw.get(row.normalized_club) ?? {
        names: new Map<string, number>(),
        countries: new Map<string, number>(),
        currentPlayers: new Set<string>(),
        historyPlayers: new Set<string>()
      }
      entry.currentPlayers.add(row.player_id)
      entry.historyPlayers.add(row.player_id)
      entry.names.set(row.club, (entry.names.get(row.club) ?? 0) + 1)
      const federation = (row.federation ?? '').trim().toUpperCase()
      if (federation) entry.countries.set(federation, (entry.countries.get(federation) ?? 0) + 1)
      raw.set(row.normalized_club, entry)
    }

    const historyRows = this.query<{ normalized_club: string; player_id: string }>(
      `SELECT normalized_club, player_id FROM player_clubs`
    )
    for (const row of historyRows) {
      raw.get(row.normalized_club)?.historyPlayers.add(row.player_id)
    }

    const topKey = (counts: Map<string, number>): string =>
      [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? ''

    const entries = new Map<string, ClubDedupeEntry>()
    for (const [key, entry] of raw) {
      const name = topKey(entry.names)
      const tokenList = clubNameTokens(name)
      entries.set(key, {
        key,
        name,
        country: topKey(entry.countries),
        currentPlayers: entry.currentPlayers,
        historyPlayers: entry.historyPlayers,
        tokenList,
        tokenSet: new Set(tokenList),
        normalizedName: normalizeClubName(name)
      })
    }
    return entries
  }

  private sharedClubPlayers(a: ClubDedupeEntry, b: ClubDedupeEntry): number {
    const [small, large] =
      a.historyPlayers.size <= b.historyPlayers.size
        ? [a.historyPlayers, b.historyPlayers]
        : [b.historyPlayers, a.historyPlayers]
    let shared = 0
    for (const playerId of small) if (large.has(playerId)) shared += 1
    return shared
  }

  private orderClubGroup(list: ClubDedupeEntry[]): {
    keeper: ClubDedupeEntry
    variants: ClubDedupeEntry[]
  } {
    const ordered = [...list].sort(
      (a, b) =>
        b.currentPlayers.size - a.currentPlayers.size || b.name.length - a.name.length || a.name.localeCompare(b.name)
    )
    return { keeper: ordered[0], variants: ordered.slice(1) }
  }

  private groupClubEntries(
    entries: ClubDedupeEntry[]
  ): Array<{ keeper: ClubDedupeEntry; variants: ClubDedupeEntry[] }> {
    const byCountry = new Map<string, ClubDedupeEntry[]>()
    for (const entry of entries) {
      const list = byCountry.get(entry.country) ?? []
      list.push(entry)
      byCountry.set(entry.country, list)
    }

    const parent = new Map<string, string>(entries.map((entry) => [entry.key, entry.key]))
    const find = (key: string): string => {
      let root = key
      while (parent.get(root) !== root) root = parent.get(root) as string
      while (parent.get(key) !== key) {
        const next = parent.get(key) as string
        parent.set(key, root)
        key = next
      }
      return root
    }
    const union = (a: string, b: string) => {
      const rootA = find(a)
      const rootB = find(b)
      if (rootA !== rootB) parent.set(rootB, rootA)
    }

    for (const list of byCountry.values()) {
      for (let i = 0; i < list.length; i += 1) {
        const a = list[i]
        for (let j = i + 1; j < list.length; j += 1) {
          const b = list[j]
          const shareToken = a.tokenList.some((token) => b.tokenSet.has(token))
          if (!shareToken && a.normalizedName[0] !== b.normalizedName[0]) continue

          const sameTokens = a.tokenList.join(' ') === b.tokenList.join(' ')
          const sameSet =
            a.tokenSet.size >= 2 && a.tokenSet.size === b.tokenSet.size && isClubTokenSubset(a.tokenSet, b.tokenSet)
          if (sameTokens || sameSet) {
            union(a.key, b.key)
            continue
          }

          const subset = isClubTokenSubset(a.tokenSet, b.tokenSet) || isClubTokenSubset(b.tokenSet, a.tokenSet)
          if (subset) {
            const [small, large] =
              a.tokenSet.size <= b.tokenSet.size ? [a.tokenSet, b.tokenSet] : [b.tokenSet, a.tokenSet]
            const extras = [...large].filter((token) => !small.has(token))
            if (
              extras.length > 0 &&
              extras.every((token) => CLUB_GENERIC_WORDS.has(token)) &&
              this.sharedClubPlayers(a, b) > 0
            ) {
              union(a.key, b.key)
              continue
            }
          }

          const [shortName, longName] =
            a.normalizedName.length <= b.normalizedName.length
              ? [a.normalizedName, b.normalizedName]
              : [b.normalizedName, a.normalizedName]
          if (
            shortName.length >= 10 &&
            longName.startsWith(shortName) &&
            longName.length - shortName.length <= 6 &&
            this.sharedClubPlayers(a, b) > 0
          ) {
            union(a.key, b.key)
          }
        }
      }
    }

    const components = new Map<string, ClubDedupeEntry[]>()
    for (const entry of entries) {
      const root = find(entry.key)
      const list = components.get(root) ?? []
      list.push(entry)
      components.set(root, list)
    }

    return [...components.values()].filter((list) => list.length > 1).map((list) => this.orderClubGroup(list))
  }

  private buildClubDuplicateGroups(): {
    groups: Array<{ keeper: ClubDedupeEntry; variants: ClubDedupeEntry[] }>
    clubsBefore: number
  } {
    const entries = [...this.loadClubDedupeEntries().values()]
    return { groups: this.groupClubEntries(entries), clubsBefore: entries.length }
  }

  async previewClubDuplicates(
    onProgress?: (progress: { percent: number; label: string }) => void
  ): Promise<ClubDuplicatePreview> {
    onProgress?.({ percent: 5, label: 'Leyendo clubes' })
    await yieldToBrowser()
    const original = [...this.loadClubDedupeEntries().values()]
    const clubsBefore = original.length
    const parent = new Map<string, string>(original.map((entry) => [entry.key, entry.key]))
    const find = (key: string): string => {
      let root = key
      while (parent.get(root) !== root) root = parent.get(root) as string
      while (parent.get(key) !== key) {
        const next = parent.get(key) as string
        parent.set(key, root)
        key = next
      }
      return root
    }
    const union = (a: string, b: string) => {
      const rootA = find(a)
      const rootB = find(b)
      if (rootA !== rootB) parent.set(rootB, rootA)
    }

    onProgress?.({ percent: 25, label: 'Comparando nombres' })
    await yieldToBrowser()
    let simulated = original
    let pending = this.groupClubEntries(simulated)
    for (let pass = 0; pass < 5 && pending.length; pass += 1) {
      for (const group of pending) {
        for (const variant of group.variants) union(group.keeper.key, variant.key)
      }
      const merged = new Map(simulated.map((entry) => [entry.key, entry]))
      for (const group of pending) {
        const currentPlayers = new Set<string>()
        const historyPlayers = new Set<string>()
        for (const entry of [group.keeper, ...group.variants]) {
          for (const playerId of entry.currentPlayers) currentPlayers.add(playerId)
          for (const playerId of entry.historyPlayers) historyPlayers.add(playerId)
          merged.delete(entry.key)
        }
        merged.set(group.keeper.key, {
          ...group.keeper,
          currentPlayers,
          historyPlayers
        })
      }
      simulated = [...merged.values()]
      pending = this.groupClubEntries(simulated)
      onProgress?.({
        percent: 25 + Math.round(((pass + 1) / 5) * 50),
        label: 'Comparando nombres'
      })
      await yieldToBrowser()
    }

    onProgress?.({ percent: 80, label: 'Revisando jugadores' })
    await yieldToBrowser()
    const components = new Map<string, ClubDedupeEntry[]>()
    for (const entry of original) {
      const root = find(entry.key)
      const list = components.get(root) ?? []
      list.push(entry)
      components.set(root, list)
    }
    const groups = [...components.values()].filter((list) => list.length > 1).map((list) => this.orderClubGroup(list))
    const clubsRemoved = groups.reduce((sum, group) => sum + group.variants.length, 0)
    onProgress?.({ percent: 100, label: 'Listo' })

    return {
      groups: groups.map<ClubDuplicateGroup>((group) => ({
        keeperKey: group.keeper.key,
        keeperName: group.keeper.name,
        country: group.keeper.country || null,
        playerCount: group.keeper.currentPlayers.size,
        variants: group.variants.map((variant) => {
          let sharedPlayers = 0
          for (const other of [group.keeper, ...group.variants]) {
            if (other.key === variant.key) continue
            sharedPlayers = Math.max(sharedPlayers, this.sharedClubPlayers(variant, other))
          }
          return {
            key: variant.key,
            name: variant.name,
            playerCount: variant.currentPlayers.size,
            sharedPlayers
          }
        })
      })),
      clubsBefore,
      clubsAfter: clubsBefore - clubsRemoved,
      clubsRemoved
    }
  }

  private mergeClubGroup(
    group: { keeper: ClubDedupeEntry; variants: ClubDedupeEntry[] },
    affectedPlayers: Set<string>
  ): void {
    const keeperName = group.keeper.name
    const keeperRows = this.query<{ player_id: string }>(
      `SELECT player_id FROM player_clubs WHERE normalized_club = ?`,
      [group.keeper.key]
    )
    for (const row of keeperRows) affectedPlayers.add(row.player_id)

    for (const variant of group.variants) {
      const displayNames = this.query<{ club: string }>(
        `SELECT DISTINCT club FROM player_clubs WHERE normalized_club = ?`,
        [variant.key]
      )
      for (const row of displayNames) {
        this.db.run(`UPDATE players SET club = ? WHERE club = ?`, [keeperName, row.club])
      }

      const rows = this.query<{
        player_id: string
        first_seen: string | null
        last_seen: string | null
        last_tournament_id: string | null
        last_tournament_date: string | null
        observations: number
      }>(
        `SELECT player_id, first_seen, last_seen, last_tournament_id, last_tournament_date, observations
         FROM player_clubs WHERE normalized_club = ?`,
        [variant.key]
      )
      for (const row of rows) {
        affectedPlayers.add(row.player_id)
        const existing = this.one<{
          first_seen: string | null
          last_seen: string | null
          last_tournament_id: string | null
          last_tournament_date: string | null
          observations: number
        }>(
          `SELECT first_seen, last_seen, last_tournament_id, last_tournament_date, observations
           FROM player_clubs WHERE player_id = ? AND normalized_club = ?`,
          [row.player_id, group.keeper.key]
        )
        if (!existing) {
          this.db.run(
            `UPDATE player_clubs SET normalized_club = ?, club = ? WHERE player_id = ? AND normalized_club = ?`,
            [group.keeper.key, keeperName, row.player_id, variant.key]
          )
          continue
        }

        const firstSeen =
          !existing.first_seen || (row.first_seen && row.first_seen < existing.first_seen)
            ? row.first_seen
            : existing.first_seen
        const lastSeen =
          !existing.last_seen || (row.last_seen && row.last_seen > existing.last_seen)
            ? row.last_seen
            : existing.last_seen
        const keepVariantTournament =
          row.last_tournament_date &&
          (!existing.last_tournament_date || row.last_tournament_date >= existing.last_tournament_date)
        this.db.run(
          `UPDATE player_clubs SET
             first_seen = ?, last_seen = ?, last_tournament_id = ?, last_tournament_date = ?,
             observations = ?, club = ?
           WHERE player_id = ? AND normalized_club = ?`,
          [
            firstSeen,
            lastSeen,
            keepVariantTournament ? row.last_tournament_id : existing.last_tournament_id,
            keepVariantTournament ? row.last_tournament_date : existing.last_tournament_date,
            existing.observations + row.observations,
            keeperName,
            row.player_id,
            group.keeper.key
          ]
        )
        this.db.run(`DELETE FROM player_clubs WHERE player_id = ? AND normalized_club = ?`, [
          row.player_id,
          variant.key
        ])
      }
    }

    this.db.run(`UPDATE player_clubs SET club = ? WHERE normalized_club = ?`, [keeperName, group.keeper.key])
  }

  async dedupeClubs(options?: { onProgress?: (done: number, total: number) => void }): Promise<ClubDedupeResult> {
    const initial = this.buildClubDuplicateGroups()
    const clubsBefore = initial.clubsBefore
    if (!initial.groups.length) {
      return { groupsMerged: 0, clubsRemoved: 0, clubsBefore, clubsAfter: clubsBefore }
    }

    let groupsMerged = 0
    let clubsRemoved = 0
    const affectedPlayers = new Set<string>()
    this.db.run('BEGIN')
    try {
      let pending = initial.groups
      for (let pass = 0; pass < 5 && pending.length; pass += 1) {
        for (let index = 0; index < pending.length; index += 1) {
          this.mergeClubGroup(pending[index], affectedPlayers)
          if (pass === 0 && (index % 25 === 24 || index === pending.length - 1)) {
            options?.onProgress?.(index + 1, pending.length)
            await new Promise((resolve) => setTimeout(resolve, 0))
          }
        }
        groupsMerged += pending.length
        clubsRemoved += pending.reduce((sum, group) => sum + group.variants.length, 0)
        pending = pass < 4 ? this.buildClubDuplicateGroups().groups : []
      }

      for (const playerId of affectedPlayers) {
        const latest = this.one<{ club: string }>(
          `SELECT club FROM player_clubs WHERE player_id = ?
           ORDER BY COALESCE(last_seen, last_tournament_date, '') DESC LIMIT 1`,
          [playerId]
        )
        if (latest) {
          this.db.run(`UPDATE players SET club = ? WHERE id = ?`, [latest.club, playerId])
        }
      }

      this.db.run('COMMIT')
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }

    const clubsAfter =
      this.one<{ n: number }>(
        `WITH current_club AS (
           SELECT normalized_club,
                  ROW_NUMBER() OVER (
                    PARTITION BY player_id
                    ORDER BY COALESCE(last_seen, last_tournament_date, '') DESC
                  ) AS rn
           FROM player_clubs
         )
         SELECT COUNT(DISTINCT normalized_club) AS n FROM current_club WHERE rn = 1`
      )?.n ?? clubsBefore - clubsRemoved

    return { groupsMerged, clubsRemoved, clubsBefore, clubsAfter }
  }

  private eventDate(dateText: string | null | undefined): string {
    const match = dateText?.match(/\b(19|20|21)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/)
    return match ? match[0].replace(/[/.]/g, '-') : new Date().toISOString()
  }

  /**
   * Records one club observation without persisting. Called inside the
   * tournament import transaction so a 200-player import stays fast.
   */
  private recordPlayerClubSync(
    playerIdValue: string,
    club: string,
    options: { tournamentId?: string | null; tournamentDate?: string | null; seenAt?: string | null }
  ): void {
    const normalizedClub = normalizeClubName(club)
    if (!normalizedClub) return
    const seenAt = options.seenAt ?? this.eventDate(options.tournamentDate)
    const existing = this.one<PlayerClubRow>(`SELECT * FROM player_clubs WHERE player_id = ? AND normalized_club = ?`, [
      playerIdValue,
      normalizedClub
    ])
    if (!existing) {
      this.db.run(
        `INSERT INTO player_clubs(
           player_id, club, normalized_club, first_seen, last_seen,
           last_tournament_id, last_tournament_date, observations
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          playerIdValue,
          club,
          normalizedClub,
          seenAt,
          seenAt,
          options.tournamentId ?? null,
          options.tournamentDate ?? null
        ]
      )
      return
    }
    const isLatest = seenAt >= (existing.last_seen ?? existing.first_seen ?? '')
    const firstSeen = !existing.first_seen || seenAt < existing.first_seen ? seenAt : existing.first_seen
    this.db.run(
      `UPDATE player_clubs SET
         club = ?, first_seen = ?, last_seen = ?,
         last_tournament_id = ?, last_tournament_date = ?, observations = observations + 1
       WHERE player_id = ? AND normalized_club = ?`,
      [
        isLatest ? club : existing.club,
        firstSeen,
        isLatest ? seenAt : existing.last_seen,
        isLatest ? (options.tournamentId ?? existing.last_tournament_id) : existing.last_tournament_id,
        isLatest ? (options.tournamentDate ?? existing.last_tournament_date) : existing.last_tournament_date,
        playerIdValue,
        normalizedClub
      ]
    )
  }

  private refreshPlayerClubSync(playerIdValue: string): void {
    const latest = this.one<PlayerClubRow>(
      `SELECT * FROM player_clubs WHERE player_id = ?
       ORDER BY COALESCE(last_seen, first_seen, '') DESC, observations DESC
       LIMIT 1`,
      [playerIdValue]
    )
    if (latest) {
      this.db.run(`UPDATE players SET club = ? WHERE id = ?`, [latest.club, playerIdValue])
    }
  }

  async recordPlayerClub(
    playerIdValue: string,
    club: string,
    options: { tournamentId?: string | null; tournamentDate?: string | null; seenAt?: string | null } = {}
  ): Promise<void> {
    this.recordPlayerClubSync(playerIdValue, club, options)
    this.refreshPlayerClubSync(playerIdValue)
    await this.persist()
  }

  getPlayerClubs(playerIdValue: string): PlayerClub[] {
    return this.query<PlayerClubRow>(
      `SELECT * FROM player_clubs WHERE player_id = ?
       ORDER BY COALESCE(last_seen, first_seen, '') DESC, observations DESC, club COLLATE NOCASE`,
      [playerIdValue]
    ).map(asPlayerClub)
  }

  async refreshAllPlayerClubs(): Promise<number> {
    const row = this.one<{ count: number }>(
      `SELECT COUNT(*) AS count FROM (SELECT DISTINCT player_id FROM player_clubs)`
    )
    this.db.run(
      `UPDATE players SET club = (
         SELECT pc.club FROM player_clubs pc WHERE pc.player_id = players.id
         ORDER BY COALESCE(pc.last_seen, pc.first_seen, '') DESC, pc.observations DESC
         LIMIT 1
       )
       WHERE id IN (SELECT DISTINCT player_id FROM player_clubs)`
    )
    await this.persist()
    return row?.count ?? 0
  }

  /**
   * Creates or updates the standalone player record for a FIDE profile. Used by
   * the "search PGNs by FIDE ID" flow so imported games can be linked even when
   * the player was not part of a previously imported tournament.
   */
  async ensureFidePlayer(input: {
    fideId: string
    name: string
    federation?: string | null
    title?: string | null
    sex?: string | null
    birthYear?: number | null
  }): Promise<string> {
    let existing = this.one<{ id: string }>(
      `SELECT p.id FROM players p
       LEFT JOIN follows f ON f.player_id = p.id
       WHERE p.fide_id = ?
       ORDER BY CASE WHEN f.player_id IS NOT NULL THEN 0 ELSE 1 END
       LIMIT 1`,
      [input.fideId]
    )
    if (!existing) {
      const alias = this.one<{ player_id: string }>(`SELECT player_id FROM player_fide_aliases WHERE fide_id = ?`, [
        input.fideId
      ])
      if (alias) existing = { id: alias.player_id }
    }
    // Reuse a player already imported from a tournament before this FIDE ID flow
    // created a second row. Only merge when the name (and federation, when both
    // are known) matches unambiguously, so two different people are never fused.
    let nameMatchId: string | null = null
    if (!existing) {
      const candidates = this.query<{ id: string; federation: string | null; is_followed: number }>(
        `SELECT p.id, p.federation, CASE WHEN f.player_id IS NOT NULL THEN 1 ELSE 0 END AS is_followed
         FROM players p
         LEFT JOIN follows f ON f.player_id = p.id
         WHERE p.normalized_name = ? AND (p.fide_id IS NULL OR p.fide_id = '')`,
        [normalizeName(input.name)]
      )
      const federation = input.federation ?? null
      const compatible = federation
        ? candidates.filter((row) => row.federation === null || row.federation === federation)
        : candidates
      const exact = federation ? compatible.filter((row) => row.federation === federation) : compatible
      const pool = exact.length ? exact : compatible
      if (pool.length === 1) nameMatchId = pool[0].id
    }
    const id =
      existing?.id ??
      nameMatchId ??
      playerId(input.fideId, input.name, input.federation ?? null, input.birthYear ?? null)
    const existingFide = this.one<{ fide_id: string | null }>(`SELECT fide_id FROM players WHERE id = ?`, [id])?.fide_id
    let incomingFide: string | null = input.fideId
    if (existingFide && existingFide !== incomingFide) {
      if (isStrongFideId(existingFide)) {
        incomingFide = null
      } else if (incomingFide) {
        this.db.run(`INSERT OR REPLACE INTO player_fide_aliases(fide_id, player_id) VALUES (?, ?)`, [existingFide, id])
      }
    }
    if (incomingFide && incomingFide !== input.fideId) {
      this.db.run(`INSERT OR REPLACE INTO player_fide_aliases(fide_id, player_id) VALUES (?, ?)`, [input.fideId, id])
    }
    this.db.run(
      `INSERT INTO players(id, fide_id, name, normalized_name, federation, title, sex, birth_year, club)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(id) DO UPDATE SET
         fide_id=COALESCE(excluded.fide_id, players.fide_id),
         name=excluded.name,
         normalized_name=excluded.normalized_name,
         federation=COALESCE(excluded.federation, players.federation),
         title=COALESCE(excluded.title, players.title),
         sex=COALESCE(excluded.sex, players.sex),
         birth_year=COALESCE(excluded.birth_year, players.birth_year)`,
      [
        id,
        incomingFide,
        input.name,
        normalizeName(input.name),
        input.federation ?? null,
        input.title ?? null,
        input.sex ?? null,
        input.birthYear ?? null
      ]
    )
    await this.persist()
    return id
  }

  listGames(query = '', limit = 50): Game[] {
    const tokens = normalizeName(query).split(/\s+/).filter(Boolean)
    if (!tokens.length) {
      return this.query<GameRow>(`SELECT * FROM games ORDER BY imported_at DESC LIMIT ?`, [limit]).map(asGame)
    }
    const metaRows = this.query<{ id: string; white: string; black: string; event: string | null }>(
      `SELECT id, white, black, event FROM games ORDER BY imported_at DESC`
    )
    const matchedIds: string[] = []
    for (const row of metaRows) {
      const haystack = normalizeName(`${row.white} ${row.black} ${row.event ?? ''}`)
      if (tokens.every((t) => haystack.includes(t))) {
        matchedIds.push(row.id)
        if (matchedIds.length >= limit) break
      }
    }
    if (!matchedIds.length) return []
    const byId = new Map<string, Game>()
    const chunkSize = 400
    for (let offset = 0; offset < matchedIds.length; offset += chunkSize) {
      const chunk = matchedIds.slice(offset, offset + chunkSize)
      const placeholders = chunk.map(() => '?').join(', ')
      for (const row of this.query<GameRow>(`SELECT * FROM games WHERE id IN (${placeholders})`, chunk)) {
        byId.set(row.id, asGame(row))
      }
    }
    return matchedIds.map((id) => byId.get(id)).filter((g): g is Game => Boolean(g))
  }

  listGameSummaries(query = '', limit = 50000): Game[] {
    const rows = this.query<GameRow>(
      `SELECT id, tournament_id, white, black, event, site, date, result, round,
              '' AS pgn, source, lichess_id, lichess_url, identity_key, imported_at, time_control
       FROM games ORDER BY imported_at DESC LIMIT ?`,
      [limit]
    ).map(asGame)
    const tokens = normalizeName(query).split(/\s+/).filter(Boolean)
    if (!tokens.length) return rows
    return rows
      .filter((game) => {
        const haystack = normalizeName(`${game.white} ${game.black} ${game.event ?? ''}`)
        return tokens.every((token) => haystack.includes(token))
      })
      .slice(0, limit)
  }

  getGamesByIds(ids: string[]): Game[] {
    if (!ids.length) return []
    const byId = new Map<string, Game>()
    const chunkSize = 400
    for (let offset = 0; offset < ids.length; offset += chunkSize) {
      const chunk = ids.slice(offset, offset + chunkSize)
      const placeholders = chunk.map(() => '?').join(', ')
      for (const row of this.query<GameRow>(`SELECT * FROM games WHERE id IN (${placeholders})`, chunk)) {
        byId.set(row.id, asGame(row))
      }
    }
    return ids.map((id) => byId.get(id)).filter((game): game is Game => Boolean(game))
  }

  getGame(id: string): Game | null {
    const row = this.one<GameRow>(`SELECT * FROM games WHERE id = ?`, [id])
    return row ? asGame(row) : null
  }

  async dedupeTournamentPlayers(): Promise<number> {
    const dupGroups = this.query<{
      tournament_id: string
      player_id: string
      fide_id: string | null
      normalized_name: string
      is_followed: number
      rank: number | null
    }>(
      `SELECT tp.tournament_id, tp.player_id, p.fide_id, p.normalized_name,
              CASE WHEN f.player_id IS NOT NULL THEN 1 ELSE 0 END AS is_followed,
              tp.rank
       FROM tournament_players tp
       JOIN players p ON p.id = tp.player_id
       LEFT JOIN follows f ON f.player_id = p.id
       ORDER BY tp.tournament_id, is_followed DESC, CASE WHEN tp.rank IS NULL THEN 1 ELSE 0 END, tp.rank ASC`
    )
    const seenByTournament = new Map<string, { fides: Set<string>; names: Set<string> }>()
    const toDelete: Array<{ tournamentId: string; playerId: string }> = []
    for (const row of dupGroups) {
      let bucket = seenByTournament.get(row.tournament_id)
      if (!bucket) {
        bucket = { fides: new Set(), names: new Set() }
        seenByTournament.set(row.tournament_id, bucket)
      }
      const fide = row.fide_id?.trim() || null
      if ((fide && bucket.fides.has(fide)) || bucket.names.has(row.normalized_name)) {
        toDelete.push({ tournamentId: row.tournament_id, playerId: row.player_id })
        continue
      }
      if (fide) bucket.fides.add(fide)
      bucket.names.add(row.normalized_name)
    }
    if (!toDelete.length) return 0
    for (const item of toDelete) {
      this.db.run(`DELETE FROM tournament_players WHERE tournament_id = ? AND player_id = ?`, [
        item.tournamentId,
        item.playerId
      ])
      this.db.run(
        `UPDATE tournaments SET players_count = (SELECT COUNT(*) FROM tournament_players WHERE tournament_id = ?) WHERE id = ?`,
        [item.tournamentId, item.tournamentId]
      )
    }
    return toDelete.length
  }

  /**
   * Older versions merged every imported snapshot into `tournament_players`.
   * That left starting-list rows (and sometimes earlier-round rows) in the
   * current standings after a later ranking snapshot existed, producing players
   * with no points and duplicated place numbers. Keep the latest snapshot as
   * the authoritative roster while preserving final-ranking rows that were
   * carried over with the starting snapshot's metadata.
   */
  cleanupStaleSnapshotPlayers(): number {
    const candidates = this.query<{
      tournament_id: string
      player_id: string
      fide_id: string | null
      name: string
      normalized_name: string
      points: number | null
      performance: number | null
      raw_json: string | null
      snapshot_round: number
      max_round: number
    }>(
      `SELECT tp.tournament_id, tp.player_id, p.fide_id, p.name, p.normalized_name,
              tp.points, tp.performance, tp.raw_json, tp.snapshot_round,
              (SELECT MAX(COALESCE(s.round, 0)) FROM tournament_snapshots s
               WHERE s.tournament_id = tp.tournament_id) AS max_round
       FROM tournament_players tp
       JOIN players p ON p.id = tp.player_id
       WHERE tp.snapshot_round IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM tournament_snapshots s
           WHERE s.tournament_id = tp.tournament_id
             AND COALESCE(s.round, 0) > tp.snapshot_round
         )`
    )
    if (!candidates.length) return 0

    const rawHasResults = (raw: string): boolean => {
      if (!raw) return false
      try {
        const parsed = JSON.parse(raw) as { points?: unknown; performance?: unknown } | null
        if (!parsed || typeof parsed !== 'object') return false
        return (
          (parsed.points !== null && parsed.points !== undefined) ||
          (parsed.performance !== null && parsed.performance !== undefined)
        )
      } catch {
        return raw.includes('"points"') || raw.includes('"performance"')
      }
    }

    const groups = new Map<string, typeof candidates>()
    for (const row of candidates) {
      const list = groups.get(row.tournament_id) ?? []
      list.push(row)
      groups.set(row.tournament_id, list)
    }
    const toDelete: Array<{ tournamentId: string; playerId: string }> = []
    const toPromote: Array<{
      tournamentId: string
      playerId: string
      round: number
      rank: number | null
    }> = []
    const changedTournaments = new Set<string>()

    for (const [tournamentId, rows] of groups) {
      const maxRound = Math.max(...rows.map((row) => row.max_round))
      if (!(maxRound > 0)) continue
      const allRows = this.query<{
        player_id: string
        rank: number | null
        points: number | null
        performance: number | null
      }>(
        `SELECT player_id, rank, points, performance
         FROM tournament_players WHERE tournament_id = ?`,
        [tournamentId]
      )
      const latest = this.query<{
        player_id: string
        fide_id: string | null
        name: string
        normalized_name: string
      }>(
        `SELECT tp.player_id, p.fide_id, p.name, p.normalized_name
         FROM tournament_players tp
         JOIN players p ON p.id = tp.player_id
         WHERE tp.tournament_id = ? AND tp.snapshot_round = ?`,
        [tournamentId, maxRound]
      )
      const latestFides = new Set<string>()
      const latestNames = new Set<string>()
      const latestKeys = new Set<string>()
      for (const row of latest) {
        const fide = row.fide_id?.trim()
        if (fide) latestFides.add(fide)
        latestNames.add(row.normalized_name)
        latestKeys.add(dedupeNameKey(row.name))
      }

      const deleteIds = new Set<string>()
      const promoteIds = new Set<string>()
      for (const row of rows) {
        const fide = row.fide_id?.trim()
        const key = dedupeNameKey(row.name)
        const duplicateOfLatest =
          Boolean(fide && latestFides.has(fide)) || latestNames.has(row.normalized_name) || latestKeys.has(key)
        const hasResults = row.points !== null || row.performance !== null || rawHasResults(row.raw_json ?? '')

        if (row.snapshot_round !== 0 || duplicateOfLatest || !hasResults) {
          deleteIds.add(row.player_id)
          toDelete.push({ tournamentId, playerId: row.player_id })
        } else {
          promoteIds.add(row.player_id)
        }
        changedTournaments.add(tournamentId)
      }

      const kept = allRows.filter((row) => !deleteIds.has(row.player_id))
      const promoted = kept.filter((row) => promoteIds.has(row.player_id))
      if (!promoted.length) continue
      const usePerformance = kept.every((row) => row.points === null) && kept.some((row) => row.performance !== null)
      const metricOf = (row: { points: number | null; performance: number | null }): number | null =>
        usePerformance ? row.performance : row.points
      const nonPromoted = kept.filter((row) => !promoteIds.has(row.player_id))
      const usedRanks = new Set<number>()
      for (const row of nonPromoted) {
        if (row.rank !== null) usedRanks.add(row.rank)
      }
      const anchors = nonPromoted
        .filter((row) => row.rank !== null && metricOf(row) !== null)
        .map((row) => ({ rank: row.rank as number, value: metricOf(row) as number }))
      const repairedRanks = new Map<string, number>()
      promoted.sort(
        (a, b) =>
          (metricOf(b) ?? Number.NEGATIVE_INFINITY) - (metricOf(a) ?? Number.NEGATIVE_INFINITY) ||
          (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) ||
          a.player_id.localeCompare(b.player_id)
      )
      for (const row of promoted) {
        const value = metricOf(row)
        let newRank: number | null = null
        if (value !== null) {
          let lower = 0
          let upper = Number.POSITIVE_INFINITY
          for (const anchor of anchors) {
            if (anchor.value > value) lower = Math.max(lower, anchor.rank)
            else if (anchor.value < value) upper = Math.min(upper, anchor.rank)
          }
          let candidate = Math.max(1, lower + 1)
          while (candidate < upper && usedRanks.has(candidate)) candidate += 1
          if (usedRanks.has(candidate)) {
            candidate = Math.max(1, lower + 1)
            while (usedRanks.has(candidate)) candidate += 1
          }
          newRank = candidate
          usedRanks.add(newRank)
          anchors.push({ rank: newRank, value })
        }
        if (newRank !== null && newRank !== row.rank) {
          repairedRanks.set(row.player_id, newRank)
        }
        toPromote.push({
          tournamentId,
          playerId: row.player_id,
          round: maxRound,
          rank: repairedRanks.get(row.player_id) ?? null
        })
      }
    }

    if (!toDelete.length && !toPromote.length) return 0
    this.db.run('BEGIN')
    try {
      for (const item of toDelete) {
        this.db.run(`DELETE FROM tournament_players WHERE tournament_id = ? AND player_id = ?`, [
          item.tournamentId,
          item.playerId
        ])
      }
      for (const item of toPromote) {
        if (item.rank !== null) {
          this.db.run(
            `UPDATE tournament_players SET snapshot_round = ?, rank = ?
             WHERE tournament_id = ? AND player_id = ?`,
            [item.round, item.rank, item.tournamentId, item.playerId]
          )
        } else {
          this.db.run(
            `UPDATE tournament_players SET snapshot_round = ?
             WHERE tournament_id = ? AND player_id = ?`,
            [item.round, item.tournamentId, item.playerId]
          )
        }
      }
      for (const tournamentId of changedTournaments) {
        this.db.run(
          `UPDATE tournaments SET players_count = (
             SELECT COUNT(*) FROM tournament_players WHERE tournament_id = tournaments.id
           ) WHERE id = ?`,
          [tournamentId]
        )
      }
      this.db.run('COMMIT')
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }
    return toDelete.length + toPromote.length
  }

  /**
   * Recomputes every stored identity key with the current (order-insensitive)
   * algorithm. Run once after upgrading so games imported before v0.9.17 stop
   * being duplicated when the only difference is the name order.
   */
  async rekeyGamesCanonical(): Promise<number> {
    const games = this.query<GameRow>(`SELECT * FROM games`)
    let changed = 0
    for (const game of games) {
      let key: string
      try {
        key = gameIdentityKey(game.pgn)
      } catch {
        continue
      }
      if (key !== game.identity_key) {
        this.db.run(`UPDATE games SET identity_key = ? WHERE id = ?`, [key, game.id])
        changed += 1
      }
    }
    return changed
  }

  async dedupeExistingGames(): Promise<number> {
    const games = this.query<GameRow>(`SELECT * FROM games ORDER BY imported_at`)
    if (!games.length) return 0
    const groups = new Map<string, GameRow[]>()
    for (const game of games) {
      let identity: string
      try {
        identity = game.identity_key || gameIdentityKey(game.pgn)
      } catch {
        identity = `legacy-${game.id}`
      }
      const list = groups.get(identity) ?? []
      list.push(game)
      groups.set(identity, list)
    }

    let removed = 0
    for (const [identity, group] of groups) {
      const keeper = [...group].sort((a, b) => {
        const score = (row: GameRow) =>
          (row.lichess_url ? 4 : 0) + (row.source === 'lichess' ? 2 : 0) + Math.min(row.pgn.length / 100_000, 1)
        return score(b) - score(a)
      })[0]
      const lichess = group.find((row) => row.lichess_url || row.lichess_id)
      this.db.run(
        `UPDATE games SET identity_key = ?, source = ?, lichess_id = COALESCE(?, lichess_id),
         lichess_url = COALESCE(?, lichess_url) WHERE id = ?`,
        [
          identity,
          group.some((row) => row.source === 'lichess') ? 'lichess' : keeper.source,
          lichess?.lichess_id ?? null,
          lichess?.lichess_url ?? null,
          keeper.id
        ]
      )
      for (const duplicate of group) {
        if (duplicate.id === keeper.id) continue
        // Keep the links and analyses that only exist on the duplicate.
        this.db.run(
          `INSERT OR IGNORE INTO game_player_links(game_id, player_id, created_at)
           SELECT ?, player_id, created_at FROM game_player_links WHERE game_id = ?`,
          [keeper.id, duplicate.id]
        )
        this.db.run(
          `INSERT OR IGNORE INTO game_analyses(game_id, depth, analysis_json, analyzed_at)
           SELECT ?, depth, analysis_json, analyzed_at FROM game_analyses WHERE game_id = ?`,
          [keeper.id, duplicate.id]
        )
        this.db.run(`DELETE FROM game_analyses WHERE game_id = ?`, [duplicate.id])
        this.db.run(`DELETE FROM game_player_links WHERE game_id = ?`, [duplicate.id])
        this.db.run(`DELETE FROM games WHERE id = ?`, [duplicate.id])
        this.analysisCache.delete(duplicate.id)
        this.analysisCache.delete(keeper.id)
        removed += 1
      }
    }
    return removed
  }

  async saveGame(game: ParsedGame, tournamentId: string | null = null): Promise<SaveGameResult> {
    let identityKey: string
    if (game.identityKey) {
      identityKey = game.identityKey
    } else {
      try {
        identityKey = gameIdentityKey(game.pgn)
      } catch {
        identityKey = hashString(game.pgn.replace(/\s+/g, ' '))
      }
    }
    const timeControl = classifyGameTimeControl({
      pgn: game.pgn,
      event: game.event,
      site: game.site
    })
    const existing = this.one<GameRow>(`SELECT * FROM games WHERE identity_key = ? ORDER BY imported_at LIMIT 1`, [
      identityKey
    ])
    if (existing) {
      this.db.run(
        `UPDATE games SET
           lichess_id = COALESCE(?, lichess_id),
           lichess_url = COALESCE(?, lichess_url),
           source = CASE WHEN ? = 'lichess' THEN 'lichess' ELSE source END,
           time_control = CASE WHEN ? != 'standard' THEN ? ELSE time_control END
         WHERE id = ?`,
        [game.lichessId, game.lichessUrl, game.source, timeControl, timeControl, existing.id]
      )
      await this.persist()
      return { id: existing.id, duplicate: true }
    }

    const id = `game-${identityKey}`
    this.db.run(
      `INSERT INTO games(
         id, tournament_id, white, black, event, site, date, result, round, pgn, source,
         lichess_id, lichess_url, identity_key, time_control, imported_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         tournament_id = excluded.tournament_id,
         lichess_id = COALESCE(excluded.lichess_id, games.lichess_id),
         lichess_url = COALESCE(excluded.lichess_url, games.lichess_url),
         identity_key = excluded.identity_key,
         time_control = CASE WHEN excluded.time_control != 'standard' THEN excluded.time_control ELSE games.time_control END`,
      [
        id,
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
        game.lichessUrl,
        identityKey,
        timeControl,
        new Date().toISOString()
      ]
    )
    await this.persist()
    return { id, duplicate: false }
  }

  private summaryFromAnalysis(
    gameId: string,
    depth: number,
    analyzedAt: string,
    analysis: FullGameAnalysis
  ): GameAnalysisSummary {
    return {
      gameId,
      depth,
      analyzedAt,
      whiteAccuracy: Number(analysis.whiteAccuracy ?? 0),
      blackAccuracy: Number(analysis.blackAccuracy ?? 0),
      whiteAcpl: Number(analysis.whiteAcpl ?? 0),
      blackAcpl: Number(analysis.blackAcpl ?? 0),
      whiteBlunders: Number(analysis.whiteBlunders ?? 0),
      blackBlunders: Number(analysis.blackBlunders ?? 0),
      whiteMistakes: Number(analysis.whiteMistakes ?? 0),
      blackMistakes: Number(analysis.blackMistakes ?? 0),
      whiteBrilliant: Number(analysis.style?.white.brilliantMoves ?? 0),
      blackBrilliant: Number(analysis.style?.black.brilliantMoves ?? 0),
      openingEco: analysis.opening?.eco ?? null,
      openingName: analysis.opening?.name ?? null,
      plies: Array.isArray(analysis.moves) ? analysis.moves.length : 0
    }
  }

  private setCachedSummary(gameId: string, summary: GameAnalysisSummary): void {
    if (this.analysisSummaryCache.has(gameId)) {
      this.analysisSummaryCache.delete(gameId)
    }
    this.analysisSummaryCache.set(gameId, summary)
    while (this.analysisSummaryCache.size > RookmarkDatabase.ANALYSIS_SUMMARY_CACHE_LIMIT) {
      const oldestKey = this.analysisSummaryCache.keys().next().value
      if (oldestKey === undefined) break
      this.analysisSummaryCache.delete(oldestKey)
    }
  }

  private setCachedAnalysis(
    gameId: string,
    entry: { depth: number; analyzedAt: string; analysis: FullGameAnalysis }
  ): void {
    if (this.analysisCache.has(gameId)) {
      this.analysisCache.delete(gameId)
    }
    this.analysisCache.set(gameId, entry)
    this.setCachedSummary(gameId, this.summaryFromAnalysis(gameId, entry.depth, entry.analyzedAt, entry.analysis))
    while (this.analysisCache.size > RookmarkDatabase.ANALYSIS_CACHE_LIMIT) {
      const oldestKey = this.analysisCache.keys().next().value
      if (oldestKey === undefined) break
      this.analysisCache.delete(oldestKey)
    }
  }

  async deleteGame(id: string): Promise<void> {
    this.db.run(`BEGIN TRANSACTION`)
    try {
      this.db.run(`DELETE FROM online_sessions WHERE game_id = ?`, [id])
      this.db.run(`DELETE FROM game_analyses WHERE game_id = ?`, [id])
      this.db.run(`DELETE FROM game_player_links WHERE game_id = ?`, [id])
      this.db.run(`DELETE FROM games WHERE id = ?`, [id])
      this.db.run(`COMMIT`)
    } catch (error) {
      this.db.run(`ROLLBACK`)
      throw error
    }
    this.analysisCache.delete(id)
    this.analysisSummaryCache.delete(id)
    try {
      await deleteAnalysisJournalEntry(id)
    } catch {
      // The startup replay ignores entries for games that no longer exist.
    }
    await this.persist()
  }

  getGameAnalysis(gameId: string): { depth: number; analyzedAt: string; analysis: FullGameAnalysis } | null {
    const cached = this.analysisCache.get(gameId)
    if (cached) {
      this.setCachedAnalysis(gameId, cached)
      return cached
    }
    const row = this.one<{ depth: number; analyzed_at: string; analysis_json: string }>(
      `SELECT depth, analyzed_at, analysis_json FROM game_analyses WHERE game_id = ?`,
      [gameId]
    )
    if (!row) return null
    try {
      const analysis = JSON.parse(row.analysis_json) as FullGameAnalysis
      if (!Array.isArray(analysis.moves)) return null
      const entry = { depth: row.depth, analyzedAt: row.analyzed_at, analysis }
      this.setCachedAnalysis(gameId, entry)
      return entry
    } catch {
      return null
    }
  }

  async saveGameAnalysis(gameId: string, depth: number, analysis: FullGameAnalysis): Promise<void> {
    const analyzedAt = new Date().toISOString()
    const analysisJson = JSON.stringify(analysis)
    this.db.run(
      `INSERT OR REPLACE INTO game_analyses(game_id, depth, analysis_json, analyzed_at)
       VALUES (?, ?, ?, ?)`,
      [gameId, depth, analysisJson, analyzedAt]
    )
    this.setCachedAnalysis(gameId, { depth, analyzedAt, analysis })
    try {
      await writeAnalysisJournalEntry({ gameId, depth, analysisJson, analyzedAt })
    } catch {
      // If IndexedDB is unavailable, the regular snapshot persistence still runs.
    }
    await this.persist()
  }

  countUnlinkedGames(): number {
    return (
      this.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM games g
         WHERE NOT EXISTS (SELECT 1 FROM game_player_links l WHERE l.game_id = g.id)`
      )?.n ?? 0
    )
  }

  countPartiallyLinkedGames(): number {
    return (
      this.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM games g
         WHERE (SELECT COUNT(*) FROM game_player_links l WHERE l.game_id = g.id) = 1`
      )?.n ?? 0
    )
  }

  partiallyLinkedGameIds(): Set<string> {
    return new Set(
      this.query<{ game_id: string }>(
        `SELECT l.game_id
         FROM game_player_links l
         JOIN games g ON g.id = l.game_id
         GROUP BY l.game_id HAVING COUNT(*) = 1`
      ).map((row) => row.game_id)
    )
  }

  async autoLinkGames(options?: {
    onlyUnlinked?: boolean
    createMissingPlayers?: boolean
    onProgress?: (done: number, total: number) => void
  }): Promise<AutoLinkResult> {
    const unlinkedBefore = this.countUnlinkedGames()
    const games = this.query<{
      id: string
      tournament_id: string | null
      white: string
      black: string
      pgn: string
    }>(
      options?.onlyUnlinked
        ? `SELECT id, tournament_id, white, black, pgn FROM games g
           WHERE NOT EXISTS (SELECT 1 FROM game_player_links l WHERE l.game_id = g.id)`
        : `SELECT id, tournament_id, white, black, pgn FROM games`
    )
    const result: AutoLinkResult = {
      gamesChecked: 0,
      gamesLinked: 0,
      linksAdded: 0,
      playersCreated: 0,
      fideIdsAssigned: 0,
      ambiguousSides: 0,
      unmatchedSides: 0,
      unlinkedBefore,
      unlinkedAfter: unlinkedBefore
    }
    if (!games.length) return result

    const players = this.query<{
      id: string
      name: string
      federation: string | null
      fide_id: string | null
    }>(`SELECT id, name, federation, fide_id FROM players`)

    const buildIndex = (
      rows: Array<{ id: string; name: string; federation: string | null; fide_id: string | null }>
    ): {
      byName: Map<string, PlayerLinkCandidate[]>
      byFide: Map<string, PlayerLinkCandidate[]>
    } => {
      const byName = new Map<string, PlayerLinkCandidate[]>()
      const byFide = new Map<string, PlayerLinkCandidate[]>()
      for (const row of rows) {
        const candidate: PlayerLinkCandidate = {
          id: row.id,
          name: row.name,
          federation: row.federation?.trim().toUpperCase() || null
        }
        const nameKey = dedupeNameKey(row.name)
        if (nameKey) {
          const list = byName.get(nameKey) ?? []
          list.push(candidate)
          byName.set(nameKey, list)
        }
        const fideId = row.fide_id?.trim()
        if (fideId) {
          const list = byFide.get(fideId) ?? []
          list.push(candidate)
          byFide.set(fideId, list)
        }
      }
      return { byName, byFide }
    }

    const globalIndex = buildIndex(players)
    const tournamentIndexes = new Map<
      string,
      { byName: Map<string, PlayerLinkCandidate[]>; byFide: Map<string, PlayerLinkCandidate[]> }
    >()
    const tournamentIndex = (tournamentId: string) => {
      const cached = tournamentIndexes.get(tournamentId)
      if (cached) return cached
      const rows = this.query<{
        id: string
        name: string
        federation: string | null
        fide_id: string | null
      }>(
        `SELECT p.id, p.name, p.federation, p.fide_id
         FROM tournament_players tp
         JOIN players p ON p.id = tp.player_id
         WHERE tp.tournament_id = ?`,
        [tournamentId]
      )
      const index = buildIndex(rows)
      tournamentIndexes.set(tournamentId, index)
      return index
    }

    const existingLinks = new Map<string, Set<string>>()
    for (const row of this.query<{ game_id: string; player_id: string }>(
      `SELECT game_id, player_id FROM game_player_links`
    )) {
      const set = existingLinks.get(row.game_id) ?? new Set<string>()
      set.add(row.player_id)
      existingLinks.set(row.game_id, set)
    }

    const resolve = (
      side: string,
      fideTag: string | null,
      fedTag: string | null,
      tournamentId: string | null
    ): { id: string | null; ambiguous: boolean } => {
      const nameKey = dedupeNameKey(side)
      const sources = tournamentId ? [tournamentIndex(tournamentId), globalIndex] : [globalIndex]
      let candidates: PlayerLinkCandidate[] = []
      for (const source of sources) {
        const pool = new Map<string, PlayerLinkCandidate>()
        if (fideTag) {
          for (const candidate of source.byFide.get(fideTag) ?? []) pool.set(candidate.id, candidate)
        }
        if (nameKey) {
          for (const candidate of source.byName.get(nameKey) ?? []) pool.set(candidate.id, candidate)
        }
        if (pool.size) {
          candidates = [...pool.values()]
          break
        }
      }

      if (!candidates.length) return { id: null, ambiguous: false }
      if (candidates.length === 1) {
        const candidate = candidates[0]
        if (fedTag && candidate.federation && candidate.federation !== fedTag.toUpperCase()) {
          return { id: null, ambiguous: false }
        }
        return { id: candidate.id, ambiguous: false }
      }
      if (fedTag) {
        const filtered = candidates.filter((candidate) => candidate.federation === fedTag.toUpperCase())
        if (filtered.length === 1) return { id: filtered[0].id, ambiguous: false }
      }
      return { id: null, ambiguous: true }
    }

    const ownTransaction = this.batchDepth === 0
    const fideAssigned = new Set<string>()
    if (ownTransaction) this.db.run('BEGIN')
    try {
      for (let index = 0; index < games.length; index += 1) {
        const game = games[index]
        result.gamesChecked += 1
        const linked = existingLinks.get(game.id) ?? new Set<string>()
        if (linked.size >= 2) continue
        const tags = parseGameFideTags(game.pgn)
        const sides: Array<{ name: string; fide: string | null; fed: string | null }> = [
          { name: game.white, fide: tags.whiteFide, fed: tags.whiteFed },
          { name: game.black, fide: tags.blackFide, fed: tags.blackFed }
        ]
        let addedForGame = 0
        for (const side of sides) {
          if (!side.name.trim()) continue
          let resolved = resolve(side.name, side.fide, side.fed, game.tournament_id)
          if (
            !resolved.id &&
            !resolved.ambiguous &&
            options?.createMissingPlayers &&
            !isPlaceholderGameName(side.name)
          ) {
            const existing = side.fide
              ? this.one<{ id: string }>(`SELECT id FROM players WHERE fide_id = ? LIMIT 1`, [side.fide])
              : null
            if (existing?.id) {
              resolved = { id: existing.id, ambiguous: false }
            } else {
              const newId = playerId(side.fide, side.name, side.fed, null)
              this.db.run(
                `INSERT OR IGNORE INTO players(
                   id, fide_id, name, normalized_name, federation, title, sex, birth_year, club
                 ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL)`,
                [newId, side.fide, side.name, normalizeName(side.name), side.fed ? side.fed.toUpperCase() : null]
              )
              const candidate: PlayerLinkCandidate = {
                id: newId,
                name: side.name,
                federation: side.fed ? side.fed.toUpperCase() : null
              }
              const nameKey = dedupeNameKey(side.name)
              if (nameKey) {
                const list = globalIndex.byName.get(nameKey) ?? []
                list.push(candidate)
                globalIndex.byName.set(nameKey, list)
              }
              if (side.fide) {
                const fideList = globalIndex.byFide.get(side.fide) ?? []
                fideList.push(candidate)
                globalIndex.byFide.set(side.fide, fideList)
              }
              result.playersCreated += 1
              resolved = { id: newId, ambiguous: false }
            }
          }
          if (!resolved.id) {
            if (resolved.ambiguous) result.ambiguousSides += 1
            else result.unmatchedSides += 1
            continue
          }
          if (side.fide && !fideAssigned.has(resolved.id)) {
            const current = this.one<{ fide_id: string | null }>(`SELECT fide_id FROM players WHERE id = ?`, [
              resolved.id
            ])
            if (current && !current.fide_id?.trim()) {
              this.db.run(`UPDATE players SET fide_id = ? WHERE id = ?`, [side.fide, resolved.id])
              result.fideIdsAssigned += 1
            }
            fideAssigned.add(resolved.id)
          }
          if (linked.has(resolved.id)) continue
          this.db.run(`INSERT OR IGNORE INTO game_player_links(game_id, player_id, created_at) VALUES (?, ?, ?)`, [
            game.id,
            resolved.id,
            new Date().toISOString()
          ])
          linked.add(resolved.id)
          addedForGame += 1
          result.linksAdded += 1
        }
        if (addedForGame > 0) result.gamesLinked += 1
        if (index % 250 === 249 || index === games.length - 1) {
          options?.onProgress?.(index + 1, games.length)
          await yieldToBrowser()
        }
      }
      if (ownTransaction) this.db.run('COMMIT')
    } catch (error) {
      if (ownTransaction) this.db.run('ROLLBACK')
      throw error
    }

    result.unlinkedAfter = this.countUnlinkedGames()
    await this.persist()
    return result
  }

  linkedPlayerIds(gameId: string): Set<string> {
    return new Set(
      this.query<{ player_id: string }>(`SELECT player_id FROM game_player_links WHERE game_id = ?`, [gameId]).map(
        (row) => row.player_id
      )
    )
  }

  async linkGameToPlayer(gameId: string, playerIdValue: string): Promise<void> {
    this.db.run(`INSERT OR IGNORE INTO game_player_links(game_id, player_id, created_at) VALUES (?, ?, ?)`, [
      gameId,
      playerIdValue,
      new Date().toISOString()
    ])
    await this.persist()
  }

  async toggleGamePlayerLink(gameId: string, playerIdValue: string): Promise<boolean> {
    const linked = Boolean(
      this.one(`SELECT 1 FROM game_player_links WHERE game_id = ? AND player_id = ?`, [gameId, playerIdValue])
    )
    if (linked) {
      this.db.run(`DELETE FROM game_player_links WHERE game_id = ? AND player_id = ?`, [gameId, playerIdValue])
    } else {
      this.db.run(`INSERT INTO game_player_links(game_id, player_id, created_at) VALUES (?, ?, ?)`, [
        gameId,
        playerIdValue,
        new Date().toISOString()
      ])
    }
    await this.persist()
    return !linked
  }

  getGameAnalysesMap(
    gameIds: string[]
  ): Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }> {
    const result = new Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>()
    if (!gameIds.length) return result
    const missingIds: string[] = []
    for (const id of gameIds) {
      const cached = this.analysisCache.get(id)
      if (cached) {
        this.setCachedAnalysis(id, cached)
        result.set(id, cached)
      } else {
        missingIds.push(id)
      }
    }
    const chunkSize = 400
    for (let offset = 0; offset < missingIds.length; offset += chunkSize) {
      const chunk = missingIds.slice(offset, offset + chunkSize)
      const placeholders = chunk.map(() => '?').join(', ')
      const rows = this.query<{ game_id: string; depth: number; analyzed_at: string; analysis_json: string }>(
        `SELECT game_id, depth, analyzed_at, analysis_json FROM game_analyses WHERE game_id IN (${placeholders})`,
        chunk
      )
      for (const row of rows) {
        try {
          const analysis = JSON.parse(row.analysis_json) as FullGameAnalysis
          if (Array.isArray(analysis.moves)) {
            const entry = { depth: row.depth, analyzedAt: row.analyzed_at, analysis }
            this.setCachedAnalysis(row.game_id, entry)
            result.set(row.game_id, entry)
          }
        } catch {
          // Ignore malformed cache entries
        }
      }
    }
    return result
  }

  /**
   * Fetches compact Stockfish metrics using SQLite json_extract so game libraries
   * can render badges and sort without parsing full 80-ply move arrays into JS heap.
   */
  getGameAnalysisSummaries(gameIds?: string[]): Map<string, GameAnalysisSummary> {
    const result = new Map<string, GameAnalysisSummary>()
    if (gameIds && !gameIds.length) return result

    const mapRow = (row: {
      game_id: string
      depth: number
      analyzed_at: string
      white_acc: number | null
      black_acc: number | null
      white_acpl: number | null
      black_acpl: number | null
      white_blunders: number | null
      black_blunders: number | null
      white_mistakes: number | null
      black_mistakes: number | null
      white_brilliant: number | null
      black_brilliant: number | null
      opening_eco: string | null
      opening_name: string | null
      plies: number | null
    }): GameAnalysisSummary => ({
      gameId: row.game_id,
      depth: row.depth,
      analyzedAt: row.analyzed_at,
      whiteAccuracy: Number(row.white_acc ?? 0),
      blackAccuracy: Number(row.black_acc ?? 0),
      whiteAcpl: Number(row.white_acpl ?? 0),
      blackAcpl: Number(row.black_acpl ?? 0),
      whiteBlunders: Number(row.white_blunders ?? 0),
      blackBlunders: Number(row.black_blunders ?? 0),
      whiteMistakes: Number(row.white_mistakes ?? 0),
      blackMistakes: Number(row.black_mistakes ?? 0),
      whiteBrilliant: Number(row.white_brilliant ?? 0),
      blackBrilliant: Number(row.black_brilliant ?? 0),
      openingEco: row.opening_eco ?? null,
      openingName: row.opening_name ?? null,
      plies: Number(row.plies ?? 0)
    })

    const selectCols = `
      game_id, depth, analyzed_at,
      CAST(json_extract(analysis_json, '$.whiteAccuracy') AS REAL) AS white_acc,
      CAST(json_extract(analysis_json, '$.blackAccuracy') AS REAL) AS black_acc,
      CAST(json_extract(analysis_json, '$.whiteAcpl') AS REAL) AS white_acpl,
      CAST(json_extract(analysis_json, '$.blackAcpl') AS REAL) AS black_acpl,
      CAST(json_extract(analysis_json, '$.whiteBlunders') AS INTEGER) AS white_blunders,
      CAST(json_extract(analysis_json, '$.blackBlunders') AS INTEGER) AS black_blunders,
      CAST(json_extract(analysis_json, '$.whiteMistakes') AS INTEGER) AS white_mistakes,
      CAST(json_extract(analysis_json, '$.blackMistakes') AS INTEGER) AS black_mistakes,
      CAST(json_extract(analysis_json, '$.style.white.brilliantMoves') AS INTEGER) AS white_brilliant,
      CAST(json_extract(analysis_json, '$.style.black.brilliantMoves') AS INTEGER) AS black_brilliant,
      json_extract(analysis_json, '$.opening.eco') AS opening_eco,
      json_extract(analysis_json, '$.opening.name') AS opening_name,
      json_array_length(analysis_json, '$.moves') AS plies
    `

    if (!gameIds) {
      const rows = this.query<Parameters<typeof mapRow>[0]>(`SELECT ${selectCols} FROM game_analyses`)
      for (const row of rows) {
        const summary = mapRow(row)
        this.setCachedSummary(row.game_id, summary)
        result.set(row.game_id, summary)
      }
      return result
    }

    const missingIds: string[] = []
    for (const id of gameIds) {
      const cached = this.analysisSummaryCache.get(id)
      if (cached) {
        this.setCachedSummary(id, cached)
        result.set(id, cached)
      } else {
        missingIds.push(id)
      }
    }
    const chunkSize = 400
    for (let offset = 0; offset < missingIds.length; offset += chunkSize) {
      const chunk = missingIds.slice(offset, offset + chunkSize)
      const placeholders = chunk.map(() => '?').join(', ')
      const rows = this.query<Parameters<typeof mapRow>[0]>(
        `SELECT ${selectCols} FROM game_analyses WHERE game_id IN (${placeholders})`,
        chunk
      )
      for (const row of rows) {
        const summary = mapRow(row)
        this.setCachedSummary(row.game_id, summary)
        result.set(row.game_id, summary)
      }
    }
    return result
  }

  getAnalyzedGameIds(): Set<string> {
    const rows = this.query<{ game_id: string }>(`SELECT game_id FROM game_analyses`)
    return new Set(rows.map((r) => r.game_id))
  }

  getFollowedPlayer(playerIdValue: string): FollowedPlayer | null {
    return this.listFollowing(playerIdValue)[0] ?? null
  }

  getFollowedGamesCount(): number {
    return (
      this.one<{ count: number }>(
        `SELECT COUNT(DISTINCT l.game_id) AS count FROM game_player_links l JOIN follows f ON f.player_id = l.player_id`
      )?.count ?? 0
    )
  }

  countLinkedGames(): number {
    return (
      this.one<{ count: number }>(
        `SELECT COUNT(DISTINCT l.game_id) AS count
         FROM game_player_links l JOIN games g ON g.id = l.game_id`
      )?.count ?? 0
    )
  }

  gamesForLinkedPlayers(limit = 50): Array<Game & { linkedPlayerName: string; linkedPlayerId: string }> {
    const rows = this.query<GameRow & { linked_player_name: string; linked_player_id: string }>(
      `SELECT g.*, p.name AS linked_player_name, p.id AS linked_player_id
       FROM games g
       JOIN game_player_links l ON l.game_id = g.id
       JOIN players p ON p.id = l.player_id
       WHERE l.player_id = (
         SELECT l2.player_id
         FROM game_player_links l2
         LEFT JOIN follows f2 ON f2.player_id = l2.player_id
         WHERE l2.game_id = g.id
         ORDER BY CASE WHEN f2.player_id IS NOT NULL THEN 0 ELSE 1 END, l2.player_id
         LIMIT 1
       )
       ORDER BY COALESCE(substr(g.date, 1, 10), substr(g.imported_at, 1, 10)) DESC, g.imported_at DESC
       LIMIT ?`,
      [limit]
    )
    return rows.map((row) => ({
      ...asGame(row),
      linkedPlayerName: row.linked_player_name,
      linkedPlayerId: row.linked_player_id
    }))
  }

  getPlayerTournamentHistory(playerIdValue: string): Array<{
    id: string
    name: string
    dateText: string | null
    rank: number | null
    playersCount: number
    points: number | null
    totalRounds: number | null
    performance: number | null
    fideRating: number | null
    ratingUsed: number | null
    scorePercent: number | null
    isFinal: boolean
    currentRound: number | null
    federation: string | null
  }> {
    const rows = this.query<{
      id: string
      name: string
      date_text: string | null
      rank: number | null
      players_count: number
      points: number | null
      total_rounds: number | null
      current_round: number | null
      performance: number | null
      fide_rating: number | null
      rating_used: number | null
      is_final: number
      federation: string | null
    }>(
      `SELECT t.id, t.name, t.date_text, tp.rank, t.players_count, tp.points,
              t.total_rounds, t.current_round, tp.performance, tp.fide_rating, tp.rating_used, t.is_final, t.federation
       FROM tournament_players tp
       JOIN tournaments t ON t.id = tp.tournament_id
       WHERE tp.player_id = ?
       ORDER BY t.imported_at DESC`,
      [playerIdValue]
    )
    return rows.map((row) => {
      const rounds = row.total_rounds ?? row.current_round ?? null
      const pts = row.points ?? null
      const scorePercent = pts !== null && rounds && rounds > 0 ? Math.min(100, Math.round((pts / rounds) * 100)) : null
      return {
        id: row.id,
        name: row.name,
        dateText: row.date_text,
        rank: row.rank ?? null,
        playersCount: row.players_count,
        points: pts,
        totalRounds: rounds,
        performance: row.performance ?? null,
        fideRating: row.fide_rating ?? null,
        ratingUsed: row.rating_used ?? null,
        scorePercent,
        isFinal: Boolean(row.is_final),
        currentRound: row.current_round ?? null,
        federation: row.federation ?? null
      }
    })
  }

  getPlayerPairingHistory(playerIdValue: string): PlayerPairingHistory[] {
    const rows = this.query<{
      id: string
      tournament_id: string
      tournament_name: string
      date_text: string | null
      round: number
      board: number | null
      white_name: string
      black_name: string
      white_rating: number | null
      black_rating: number | null
      white_player_id: string | null
      black_player_id: string | null
      result: string
    }>(
      `SELECT p.id, p.tournament_id, t.name AS tournament_name, t.date_text,
              p.round, p.board, p.white_name, p.black_name, p.white_rating, p.black_rating,
              p.white_player_id, p.black_player_id, p.result
       FROM tournament_pairings p
       JOIN tournaments t ON t.id = p.tournament_id
       JOIN tournament_players tp ON tp.tournament_id = p.tournament_id AND tp.player_id = ?
       JOIN players pl ON pl.id = tp.player_id
       WHERE p.round > 0
         AND (
           p.white_player_id = tp.player_id
           OR p.black_player_id = tp.player_id
           OR p.white_name = pl.name
           OR p.black_name = pl.name
         )
       ORDER BY t.date_text DESC, p.round ASC, p.board ASC`,
      [playerIdValue]
    )
    return rows.map((row) => ({
      id: row.id,
      tournamentId: row.tournament_id,
      tournamentName: row.tournament_name,
      dateText: row.date_text ?? null,
      round: row.round,
      board: row.board ?? null,
      whiteName: row.white_name,
      blackName: row.black_name,
      whiteRating: row.white_rating ?? null,
      blackRating: row.black_rating ?? null,
      whitePlayerId: row.white_player_id ?? null,
      blackPlayerId: row.black_player_id ?? null,
      result: row.result
    }))
  }

  gamesForPlayer(playerIdValue: string, limit?: number): Game[] {
    const capped = limit ? Math.max(1, Math.min(Math.floor(limit), 5000)) : null
    const rows = this.query<GameRow>(
      `SELECT g.*
       FROM game_player_links l
       JOIN games g ON g.id = l.game_id
       WHERE l.player_id = ?
       ORDER BY COALESCE(substr(g.date, 1, 10), substr(g.imported_at, 1, 10)) DESC, g.imported_at DESC
       ${capped ? 'LIMIT ?' : ''}`,
      capped ? [playerIdValue, capped] : [playerIdValue]
    )
    return rows.map(asGame)
  }

  gameSummariesForPlayer(playerIdValue: string, limit?: number): Game[] {
    const capped = limit ? Math.max(1, Math.min(Math.floor(limit), 5000)) : null
    const rows = this.query<GameRow>(
      `SELECT g.id, g.tournament_id, g.white, g.black, g.event, g.site, g.date, g.result, g.round,
              '' AS pgn, g.source, g.lichess_id, g.lichess_url, g.identity_key, g.imported_at, g.time_control
       FROM game_player_links l
       JOIN games g ON g.id = l.game_id
       WHERE l.player_id = ?
       ORDER BY COALESCE(substr(g.date, 1, 10), substr(g.imported_at, 1, 10)) DESC, g.imported_at DESC
       ${capped ? 'LIMIT ?' : ''}`,
      capped ? [playerIdValue, capped] : [playerIdValue]
    )
    return rows.map(asGame)
  }

  listAnalyzedGameSamples(options?: { limit?: number; offset?: number; excludePlayerId?: string }): Game[] {
    const limit = Math.max(1, Math.min(options?.limit ?? 240, 1000))
    const offset = Math.max(0, options?.offset ?? 0)
    const excludePlayerId = options?.excludePlayerId ?? null
    const rows = this.query<GameRow>(
      `SELECT g.id, g.tournament_id, g.white, g.black, g.event, g.site, g.date, g.result, g.round,
              '' AS pgn, g.source, g.lichess_id, g.lichess_url, g.identity_key, g.imported_at, g.time_control
       FROM games g
       JOIN game_analyses a ON a.game_id = g.id
       WHERE ? IS NULL OR NOT EXISTS (
         SELECT 1 FROM game_player_links l
         WHERE l.game_id = g.id AND l.player_id = ?
       )
       ORDER BY g.id
       LIMIT ? OFFSET ?`,
      [excludePlayerId, excludePlayerId, limit, offset]
    )
    return rows.map(asGame)
  }

  tournamentIdsForPlayer(playerIdValue: string): Set<string> {
    return new Set(
      this.query<{ tournament_id: string }>(
        `SELECT DISTINCT tournament_id FROM tournament_players WHERE player_id = ?`,
        [playerIdValue]
      ).map((r) => r.tournament_id)
    )
  }

  tournamentIdsForFollowed(): Set<string> {
    return new Set(
      this.query<{ tournament_id: string }>(
        `SELECT DISTINCT tp.tournament_id
         FROM tournament_players tp
         JOIN follows f ON f.player_id = tp.player_id`
      ).map((r) => r.tournament_id)
    )
  }

  gameIdsForPlayer(playerIdValue: string): Set<string> {
    return new Set(
      this.query<{ game_id: string }>(`SELECT DISTINCT game_id FROM game_player_links WHERE player_id = ?`, [
        playerIdValue
      ]).map((r) => r.game_id)
    )
  }

  gameIdsForFollowed(): Set<string> {
    return new Set(
      this.query<{ game_id: string }>(
        `SELECT DISTINCT l.game_id
         FROM game_player_links l
         JOIN follows f ON f.player_id = l.player_id`
      ).map((r) => r.game_id)
    )
  }

  allLinkedGameIds(): Set<string> {
    return new Set(
      this.query<{ game_id: string }>(
        `SELECT DISTINCT l.game_id
         FROM game_player_links l JOIN games g ON g.id = l.game_id`
      ).map((r) => r.game_id)
    )
  }

  gamesForFollowedPlayers(limit = 50): Array<Game & { linkedPlayerName: string; linkedPlayerId: string }> {
    const rows = this.query<GameRow & { linked_player_name: string; linked_player_id: string }>(
      `SELECT g.*, p.name AS linked_player_name, p.id AS linked_player_id
       FROM game_player_links l
       JOIN games g ON g.id = l.game_id
       JOIN follows f ON f.player_id = l.player_id
       JOIN players p ON p.id = l.player_id
       ORDER BY COALESCE(substr(g.date, 1, 10), substr(g.imported_at, 1, 10)) DESC, g.imported_at DESC
       LIMIT ?`,
      [limit]
    )
    return rows.map((row) => ({
      ...asGame(row),
      linkedPlayerName: row.linked_player_name,
      linkedPlayerId: row.linked_player_id
    }))
  }

  async importTournament(
    parsed: ParsedTournament,
    options: {
      name: string
      sourceUrl?: string
      dateText?: string
      filename?: string
      isDemo?: boolean
      sourceKey?: string
      round?: number | null
      totalRounds?: number | null
      isFinal?: boolean
      lastSourceUpdate?: string | null
      snapshotType?: string | null
    }
  ): Promise<string> {
    const yearText = options.dateText?.match(/\b(19|20|21)\d{2}\b/)?.[0]
    const year = yearText ? Number(yearText) : null
    const normalizedName = normalizeName(options.name)
    const federation = parsed.federation ?? null
    const incomingRound = options.round ?? parsed.round ?? null
    const incomingIsFinal = options.isFinal ?? parsed.isFinal ?? false
    const incomingTotalRounds = options.totalRounds ?? parsed.totalRounds ?? null
    const incomingLastSourceUpdate = options.lastSourceUpdate ?? parsed.lastSourceUpdate ?? null
    const normalizedKey = `name:${normalizedName}|year:${year ?? ''}|fed:${federation ?? ''}`
    const providedSourceKey = options.sourceKey ?? parsed.sourceKey ?? null
    const sourceKey = providedSourceKey ?? normalizedKey
    const existingRows = this.query<TournamentRow>(
      `SELECT t.*, (SELECT COUNT(*) FROM tournament_snapshots s WHERE s.tournament_id = t.id) AS snapshots_count
       FROM tournaments t`
    )
    const existing =
      existingRows.find((row) => row.source_key === sourceKey) ??
      // Only fall back to name/year/federation for tournaments that do not
      // have their own chess-results identity yet. Two different TNRs with the
      // same generic name (e.g. "Campeonato Regional Metropolitano") must stay
      // as separate tournaments.
      existingRows.find(
        (row) =>
          (!row.source_key || row.source_key.startsWith('name:')) &&
          normalizeName(row.name) === normalizedName &&
          (year === null || row.year === null || row.year === year) &&
          (!federation || !row.federation || row.federation === federation)
      )
    const stableSourceKey = providedSourceKey ?? existing?.source_key ?? sourceKey
    const id = existing?.id ?? `trn-${hashString(stableSourceKey)}`
    const previousRound = existing?.current_round ?? null
    const currentRound = incomingRound === null ? previousRound : Math.max(incomingRound, previousRound ?? -1)
    const totalRounds =
      Math.max(existing?.total_rounds ?? 0, incomingTotalRounds ?? 0, incomingIsFinal ? (incomingRound ?? 0) : 0) ||
      null
    const isFinal = Boolean(existing?.is_final) || incomingIsFinal
    const lastSourceUpdate =
      incomingRound === null || previousRound === null || incomingRound >= previousRound
        ? (incomingLastSourceUpdate ?? existing?.last_source_update ?? null)
        : (existing?.last_source_update ?? null)
    const importedAt = new Date().toISOString()
    const sourceUrl = options.sourceUrl || existing?.source_url || null
    const dateText = options.dateText || existing?.date_text || null

    this.db.run('BEGIN TRANSACTION')
    try {
      this.db.run(
        `INSERT INTO tournaments(
           id, name, source_url, federation, date_text, year, imported_at, filename, players_count,
           is_demo, current_round, total_rounds, is_final, last_source_update, source_key
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           source_url=COALESCE(excluded.source_url, tournaments.source_url),
           federation=COALESCE(excluded.federation, tournaments.federation),
           date_text=COALESCE(excluded.date_text, tournaments.date_text),
           year=COALESCE(excluded.year, tournaments.year),
           imported_at=excluded.imported_at,
           filename=excluded.filename,
           is_demo=MAX(tournaments.is_demo, excluded.is_demo),
           current_round=excluded.current_round,
           total_rounds=COALESCE(excluded.total_rounds, tournaments.total_rounds),
           is_final=MAX(tournaments.is_final, excluded.is_final),
           last_source_update=COALESCE(excluded.last_source_update, tournaments.last_source_update),
           source_key=excluded.source_key`,
        [
          id,
          options.name,
          sourceUrl,
          federation,
          dateText,
          year,
          importedAt,
          options.filename ?? null,
          options.isDemo ? 1 : 0,
          currentRound,
          totalRounds,
          isFinal ? 1 : 0,
          lastSourceUpdate,
          stableSourceKey
        ]
      )

      const existingPlayerRows = this.query<ExistingTournamentPlayerRow>(
        `SELECT tp.player_id, tp.rank, tp.rating_used, tp.fide_rating, tp.national_rating,
                tp.points, tp.performance, tp.board, tp.age, tp.raw_json, tp.snapshot_round
         FROM tournament_players tp WHERE tp.tournament_id = ?`,
        [id]
      )
      const existingPlayers = new Map(existingPlayerRows.map((row) => [row.player_id, row]))
      const previousMaxSnapshotRound =
        this.one<{ max_round: number | null }>(
          `SELECT MAX(round) AS max_round FROM tournament_snapshots WHERE tournament_id = ?`,
          [id]
        )?.max_round ?? null
      const existingHasResults =
        existingPlayerRows.some((row) => row.points !== null || row.performance !== null) ||
        (previousMaxSnapshotRound ?? -1) > 0
      const incomingHasResults = parsed.players.some((player) => player.points !== null || player.performance !== null)
      const existingPriority = Math.max(
        previousRound ?? -1,
        previousMaxSnapshotRound ?? -1,
        ...existingPlayerRows.map((row) => row.snapshot_round ?? -1),
        existingHasResults && previousRound === null && previousMaxSnapshotRound === null ? 1 : -1
      )
      const incomingPriority = incomingRound ?? Number.MAX_SAFE_INTEGER

      // A starting list (or any earlier round) is history once a later standings
      // snapshot exists. Previously every snapshot was unioned into the current
      // roster, so unmatched starting-list names created duplicate players with
      // their starting rank (and no points) next to the final standings.
      const replaceRoster =
        existingPlayerRows.length === 0 ||
        (incomingPriority >= existingPriority && (incomingHasResults || !existingHasResults))

      if (replaceRoster) {
        const identities = this.query<{
          player_id: string
          fide_id: string | null
          normalized_name: string
          federation: string | null
          name: string
        }>(
          `SELECT tp.player_id, p.fide_id, p.normalized_name, p.federation, p.name
         FROM tournament_players tp JOIN players p ON p.id = tp.player_id
         WHERE tp.tournament_id = ?`,
          [id]
        )
        const byFideInTournament = new Map<string, string>()
        const byName = new Map<string, Array<{ playerId: string; federation: string | null }>>()
        for (const identity of identities) {
          if (identity.fide_id) byFideInTournament.set(identity.fide_id, identity.player_id)
          const list = byName.get(identity.normalized_name) ?? []
          list.push({ playerId: identity.player_id, federation: identity.federation })
          byName.set(identity.normalized_name, list)
        }

        // Also reuse an existing global player with the same FIDE ID (preferring followed players)
        // or the same canonical name. This avoids creating a new player when a later
        // tournament import uses a different source ID or a missing FIDE ID.
        const globalByFide = new Map<string, string>()
        const globalByName = new Map<
          string,
          Array<{ playerId: string; federation: string | null; birthYear: number | null }>
        >()
        for (const row of this.query<{
          id: string
          fide_id: string | null
          name: string
          federation: string | null
          birth_year: number | null
          is_followed: number
        }>(
          `SELECT p.id, p.fide_id, p.name, p.federation, p.birth_year,
                CASE WHEN f.player_id IS NOT NULL THEN 1 ELSE 0 END AS is_followed
         FROM players p
         LEFT JOIN follows f ON f.player_id = p.id
         ORDER BY is_followed DESC`
        )) {
          if (row.fide_id && !globalByFide.has(row.fide_id)) {
            globalByFide.set(row.fide_id, row.id)
          }
          const key = dedupeNameKey(row.name)
          if (key) {
            const list = globalByName.get(key) ?? []
            list.push({
              playerId: row.id,
              federation: row.federation,
              birthYear: row.birth_year
            })
            globalByName.set(key, list)
          }
        }
        for (const alias of this.query<{ fide_id: string; player_id: string }>(
          `SELECT fide_id, player_id FROM player_fide_aliases`
        )) {
          if (!globalByFide.has(alias.fide_id)) globalByFide.set(alias.fide_id, alias.player_id)
        }
        const clubPlayers = new Set<string>()
        const seenPlayerIds = new Set<string>()

        for (const player of parsed.players) {
          const normalizedPlayerName = normalizeName(player.name)
          const namedCandidates = byName.get(normalizedPlayerName) ?? []
          const namedMatch =
            namedCandidates.find((candidate) => candidate.federation === player.federation) ??
            (namedCandidates.length === 1 ? namedCandidates[0] : undefined)
          const fideMatch = player.fideId
            ? (byFideInTournament.get(player.fideId) ?? globalByFide.get(player.fideId))
            : undefined
          const globalNameCandidates =
            namedMatch || (player.fideId && isStrongFideId(player.fideId))
              ? []
              : (globalByName.get(dedupeNameKey(player.name)) ?? []).filter(
                  (candidate) =>
                    (!player.federation || !candidate.federation || candidate.federation === player.federation) &&
                    (!player.birthYear || candidate.birthYear === null || candidate.birthYear === player.birthYear)
                )
          const globalNameMatch = globalNameCandidates.length === 1 ? globalNameCandidates[0] : undefined
          const computedId = playerId(player.fideId, player.name, player.federation, player.birthYear)
          const idForPlayer = fideMatch ?? namedMatch?.playerId ?? globalNameMatch?.playerId ?? computedId
          const existingPlayerFide = this.one<{ fide_id: string | null }>(`SELECT fide_id FROM players WHERE id = ?`, [
            idForPlayer
          ])?.fide_id
          let incomingFide = player.fideId
          if (
            existingPlayerFide &&
            incomingFide &&
            existingPlayerFide !== incomingFide &&
            isStrongFideId(existingPlayerFide)
          ) {
            // Never downgrade a real FIDE ID when an alias/short ID is imported.
            this.db.run(`INSERT OR REPLACE INTO player_fide_aliases(fide_id, player_id) VALUES (?, ?)`, [
              incomingFide,
              idForPlayer
            ])
            incomingFide = null
          }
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
              incomingFide,
              player.name,
              normalizedPlayerName,
              player.federation,
              player.title,
              player.sex,
              player.birthYear,
              player.club
            ]
          )

          const previous = existingPlayers.get(idForPlayer)
          const ageFromBirth = year && player.birthYear ? year - player.birthYear : null
          const age = ageFromBirth ?? previous?.age ?? null
          this.db.run(
            `INSERT INTO tournament_players(
            tournament_id, player_id, rank, rating_used, fide_rating, national_rating,
            points, performance, board, age, raw_json, snapshot_round
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(tournament_id, player_id) DO UPDATE SET
            rank=excluded.rank, rating_used=excluded.rating_used, fide_rating=excluded.fide_rating,
            national_rating=excluded.national_rating, points=excluded.points,
            performance=excluded.performance, board=excluded.board, age=excluded.age,
            raw_json=excluded.raw_json, snapshot_round=excluded.snapshot_round`,
            [
              id,
              idForPlayer,
              player.rank,
              player.ratingUsed ?? previous?.rating_used ?? null,
              player.fideRating ?? previous?.fide_rating ?? null,
              player.nationalRating ?? previous?.national_rating ?? null,
              player.points,
              player.performance,
              player.board,
              age,
              JSON.stringify(player.raw),
              incomingRound ?? null
            ]
          )
          seenPlayerIds.add(idForPlayer)
          existingPlayers.set(idForPlayer, {
            player_id: idForPlayer,
            rank: player.rank,
            rating_used: player.ratingUsed ?? previous?.rating_used ?? null,
            fide_rating: player.fideRating ?? previous?.fide_rating ?? null,
            national_rating: player.nationalRating ?? previous?.national_rating ?? null,
            points: player.points,
            performance: player.performance,
            board: player.board,
            age,
            raw_json: JSON.stringify(player.raw),
            snapshot_round: incomingRound ?? null
          })
          if (!namedMatch) {
            const list = byName.get(normalizedPlayerName) ?? []
            list.push({ playerId: idForPlayer, federation: player.federation })
            byName.set(normalizedPlayerName, list)
          }
          if (player.club) {
            clubPlayers.add(idForPlayer)
            this.recordPlayerClubSync(idForPlayer, player.club, {
              tournamentId: id,
              tournamentDate: dateText,
              seenAt: this.eventDate(dateText)
            })
          }
        }
        for (const playerIdValue of clubPlayers) this.refreshPlayerClubSync(playerIdValue)
        for (const row of existingPlayerRows) {
          if (!seenPlayerIds.has(row.player_id)) {
            this.db.run(`DELETE FROM tournament_players WHERE tournament_id = ? AND player_id = ?`, [id, row.player_id])
          }
        }
        const count = this.one<{ count: number }>(
          `SELECT COUNT(*) AS count FROM tournament_players WHERE tournament_id = ?`,
          [id]
        )?.count
        this.db.run(`UPDATE tournaments SET players_count = ? WHERE id = ?`, [count ?? 0, id])
      }

      if (parsed.players.length) {
        const snapshotId = `snap-${hashString(
          `${id}|${incomingRound ?? 'unknown'}|${incomingIsFinal ? 1 : 0}|${options.snapshotType ?? parsed.snapshotType ?? ''}|${incomingLastSourceUpdate ?? ''}|${options.filename ?? ''}`
        )}`
        this.db.run(
          `INSERT OR REPLACE INTO tournament_snapshots(
             id, tournament_id, round, is_final, snapshot_type, last_source_update, filename, players_count, players_json, imported_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            snapshotId,
            id,
            incomingRound,
            incomingIsFinal ? 1 : 0,
            options.snapshotType ?? parsed.snapshotType ?? null,
            incomingLastSourceUpdate,
            options.filename ?? null,
            parsed.players.length,
            // The raw spreadsheet columns are not needed to render a snapshot.
            JSON.stringify(parsed.players.map(({ raw: _raw, ...player }) => player)),
            importedAt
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

  /**
   * Removes snapshots (and stale pairings) for rounds that Chess-Results no
   * longer publishes as played. When only the starting list remains, the
   * current roster is cleared so the caller can rebuild it from that snapshot.
   */
  async pruneTournamentSnapshots(
    tournamentId: string,
    removeRounds: number[],
    removePairingRounds: number[] = []
  ): Promise<boolean> {
    const rounds = [...new Set(removeRounds.filter((round) => Number.isInteger(round) && round > 0))]
    const pairingRounds = [...new Set(removePairingRounds.filter((round) => Number.isInteger(round) && round > 0))]
    this.db.run('BEGIN')
    try {
      if (rounds.length) {
        const placeholders = rounds.map(() => '?').join(', ')
        this.db.run(`DELETE FROM tournament_snapshots WHERE tournament_id = ? AND round IN (${placeholders})`, [
          tournamentId,
          ...rounds
        ])
      }
      if (pairingRounds.length) {
        const placeholders = pairingRounds.map(() => '?').join(', ')
        this.db.run(`DELETE FROM tournament_pairings WHERE tournament_id = ? AND round IN (${placeholders})`, [
          tournamentId,
          ...pairingRounds
        ])
      }
      const remaining = this.query<{ round: number | null; is_final: number; players_count: number }>(
        `SELECT round, is_final, players_count FROM tournament_snapshots WHERE tournament_id = ?`,
        [tournamentId]
      )
      const maxRound = remaining.reduce<number | null>(
        (max, row) => (row.round === null ? max : max === null ? row.round : Math.max(max, row.round)),
        null
      )
      const currentRound = maxRound ?? (remaining.some((row) => row.round === 0) ? 0 : null)
      const hasFinal = remaining.some((row) => row.is_final === 1)
      const startingSnapshot = remaining.find((row) => row.round === 0)
      let clearedRoster = false

      if (startingSnapshot) {
        const roster = this.one<{ total: number; stale: number; withPoints: number }>(
          `SELECT COUNT(*) AS total,
                  COALESCE(SUM(CASE WHEN snapshot_round IS NOT NULL AND snapshot_round > 0 THEN 1 ELSE 0 END), 0) AS stale,
                  COALESCE(SUM(CASE WHEN points IS NOT NULL THEN 1 ELSE 0 END), 0) AS withPoints
           FROM tournament_players WHERE tournament_id = ?`,
          [tournamentId]
        )
        const hasRankingSnapshot = maxRound !== null && maxRound > 0
        if (
          !hasRankingSnapshot &&
          ((roster?.total ?? 0) === 0 ||
            (roster?.stale ?? 0) > 0 ||
            (roster?.withPoints ?? 0) > 0 ||
            (startingSnapshot.players_count > 0 && roster?.total !== startingSnapshot.players_count))
        ) {
          this.db.run(`DELETE FROM tournament_players WHERE tournament_id = ?`, [tournamentId])
          clearedRoster = true
        }
      }

      this.db.run(`UPDATE tournaments SET current_round = ?, is_final = ? WHERE id = ?`, [
        currentRound,
        hasFinal ? 1 : 0,
        tournamentId
      ])
      this.db.run(
        `UPDATE tournaments SET players_count = (
           SELECT COUNT(*) FROM tournament_players WHERE tournament_id = tournaments.id
         ) WHERE id = ?`,
        [tournamentId]
      )
      this.db.run('COMMIT')
      await this.persist()
      return clearedRoster
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }
  }

  normalizeTournamentPlayerCounts(): number {
    const mismatched = this.query<{ id: string; actual: number }>(
      `SELECT id, actual FROM (
         SELECT t.id AS id, t.players_count AS stored, COUNT(tp.player_id) AS actual
         FROM tournaments t
         LEFT JOIN tournament_players tp ON tp.tournament_id = t.id
         GROUP BY t.id
       ) WHERE stored <> actual`
    )
    if (!mismatched.length) return 0
    this.db.run('BEGIN')
    try {
      for (const row of mismatched) {
        this.db.run(`UPDATE tournaments SET players_count = ? WHERE id = ?`, [row.actual, row.id])
      }
      this.db.run('COMMIT')
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }
    return mismatched.length
  }

  async removeTournament(id: string): Promise<void> {
    this.db.run(`DELETE FROM tournament_pairings WHERE tournament_id = ?`, [id])
    this.db.run(`DELETE FROM tournaments WHERE id = ?`, [id])
    this.db.run(
      `DELETE FROM players
       WHERE id NOT IN (SELECT DISTINCT player_id FROM tournament_players)
         AND id NOT IN (SELECT DISTINCT player_id FROM game_player_links)
         AND id NOT IN (SELECT DISTINCT player_id FROM follows)
         AND id NOT IN (SELECT DISTINCT white_player_id FROM online_sessions WHERE white_player_id IS NOT NULL)
         AND id NOT IN (SELECT DISTINCT black_player_id FROM online_sessions WHERE black_player_id IS NOT NULL)`
    )
    this.db.run(`DELETE FROM player_fide_aliases WHERE player_id NOT IN (SELECT id FROM players)`)
    this.db.run(`DELETE FROM player_clubs WHERE player_id NOT IN (SELECT id FROM players)`)
    this.db.run(`DELETE FROM settings WHERE key IN (?, ?, ?)`, [
      `tournament_r1_pairing:${id}`,
      `tournament_prediction:${id}`,
      `ai_tournament_prediction:${id}`
    ])
    await this.persist()
  }

  async clearAllData(): Promise<void> {
    this.db.exec(
      `DELETE FROM online_sessions; DELETE FROM game_player_links; DELETE FROM player_fide_aliases; DELETE FROM game_analyses; DELETE FROM follows; DELETE FROM games; DELETE FROM tournament_pairings; DELETE FROM tournament_snapshots; DELETE FROM tournament_players; DELETE FROM tournaments; DELETE FROM player_clubs; DELETE FROM players; DELETE FROM saved_filters;`
    )
    this.db.exec(
      `DELETE FROM settings WHERE key IN ('primary_favorite_player_id', 'ai_sql_assistant_sessions') OR key LIKE 'player_fide:%' OR key LIKE 'ai_coach_thread:%' OR key LIKE 'ai_compare_thread:%' OR key LIKE 'ai_prep_thread:%' OR key LIKE 'ai_match_prep:%' OR key LIKE 'ai_game_commentary:%' OR key LIKE 'tournament_r1_pairing:%' OR key LIKE 'tournament_prediction:%' OR key LIKE 'tournament_scenario:%' OR key LIKE 'ai_tournament_prediction:%';`
    )
    this.analysisCache.clear()
    this.analysisSummaryCache.clear()
    await this.flushPersist()
  }

  getPlayerFideProfilesMap(playerIds?: string[]): Map<string, PlayerFideProfile> {
    const result = new Map<string, PlayerFideProfile>()
    const idSet = playerIds ? new Set(playerIds) : null
    const rows = this.query<{ key: string; value: string }>(
      `SELECT key, value FROM settings WHERE key LIKE 'player_fide:%'`
    )
    for (const row of rows) {
      const id = row.key.slice('player_fide:'.length)
      if (idSet && !idSet.has(id)) continue
      try {
        const parsed = JSON.parse(row.value) as PlayerFideProfile
        if (parsed && parsed.fideId) result.set(id, parsed)
      } catch {
        // Ignore malformed FIDE profile cache entries
      }
    }
    return result
  }

  getPlayerFideProfile(playerIdValue: string): PlayerFideProfile | null {
    const raw = this.getSetting(`player_fide:${playerIdValue}`)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as PlayerFideProfile
      return parsed && parsed.fideId ? parsed : null
    } catch {
      return null
    }
  }

  /**
   * Hydrates the three official FIDE ratings (standard/rapid/blitz) for the
   * players currently visible in a list. Uses the proxy's bulk endpoint so one
   * request covers the whole page instead of one request per player.
   */
  async syncFideProfilesForPlayers(
    playerIds: string[],
    options?: { signal?: AbortSignal; persist?: boolean }
  ): Promise<number> {
    if (!playerIds.length) return 0
    const placeholders = playerIds.map(() => '?').join(',')
    const rows = this.query<{ id: string; fide_id: string }>(
      `SELECT id, fide_id FROM players
       WHERE id IN (${placeholders}) AND fide_id IS NOT NULL AND trim(fide_id) != ''`,
      playerIds
    )
    const pending: Array<{ playerId: string; fideId: string }> = []
    for (const row of rows) {
      const fideId = row.fide_id.replace(/\D/g, '')
      if (!/^\d{4,12}$/.test(fideId)) continue
      if (this.getSetting(`player_fide:${row.id}`)) continue
      pending.push({ playerId: row.id, fideId })
    }
    if (!pending.length) return 0

    const ids = [...new Set(pending.map((entry) => entry.fideId))]
    const res = await fetch(`${ROOKMARK_PROXY_BASE}/fide/players`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ids }),
      signal: options?.signal
    })
    if (!res.ok) return 0
    const payload = (await res.json()) as {
      players?: Array<
        PlayerFideProfile & {
          fideId: string
          updatedAt?: string
        }
      >
    }
    const byFide = new Map<string, PlayerFideProfile>()
    for (const profile of payload.players ?? []) {
      if (!profile?.fideId) continue
      byFide.set(String(profile.fideId), profile)
    }
    if (!byFide.size) return 0

    let saved = 0
    this.db.run('BEGIN')
    try {
      for (const entry of pending) {
        const profile = byFide.get(entry.fideId)
        if (!profile) continue
        const merged: PlayerFideProfile = {
          fideId: entry.fideId,
          name: profile.name ?? null,
          federation: profile.federation ?? null,
          title: profile.title ?? null,
          birthYear: profile.birthYear ?? null,
          standard: profile.standard ?? null,
          rapid: profile.rapid ?? null,
          blitz: profile.blitz ?? null,
          updatedAt: profile.updatedAt ?? new Date().toISOString(),
          unrated: !profile.standard && !profile.rapid && !profile.blitz
        }
        this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
          `player_fide:${entry.playerId}`,
          JSON.stringify(merged)
        ])
        this.db.run(
          `UPDATE players SET
             birth_year = COALESCE(birth_year, ?),
             federation = COALESCE(federation, ?),
             title = COALESCE(title, ?)
           WHERE id = ?`,
          [merged.birthYear ?? null, merged.federation ?? null, merged.title ?? null, entry.playerId]
        )
        saved += 1
      }
      this.db.run('COMMIT')
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }
    if (saved > 0 && options?.persist !== false) await this.persist()
    return saved
  }

  async savePlayerFideProfile(playerIdValue: string, profile: PlayerFideProfile): Promise<void> {
    const existingFide = this.one<{ fide_id: string | null }>(`SELECT fide_id FROM players WHERE id = ?`, [
      playerIdValue
    ])?.fide_id
    let nextFide = profile.fideId || null
    if (existingFide && nextFide && existingFide !== nextFide) {
      if (isStrongFideId(existingFide)) {
        this.db.run(`INSERT OR REPLACE INTO player_fide_aliases(fide_id, player_id) VALUES (?, ?)`, [
          nextFide,
          playerIdValue
        ])
        nextFide = null
      } else {
        this.db.run(`INSERT OR REPLACE INTO player_fide_aliases(fide_id, player_id) VALUES (?, ?)`, [
          existingFide,
          playerIdValue
        ])
      }
    }
    this.db.run(
      `UPDATE players
       SET fide_id = COALESCE(?, fide_id),
           birth_year = COALESCE(?, birth_year),
           federation = COALESCE(?, federation),
           title = COALESCE(?, title)
       WHERE id = ?`,
      [nextFide, profile.birthYear ?? null, profile.federation ?? null, profile.title ?? null, playerIdValue]
    )
    if (profile.birthYear) this.backfillTournamentAges(playerIdValue)
    this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
      `player_fide:${playerIdValue}`,
      JSON.stringify(profile)
    ])
    await this.persist()
  }

  countPlayersMissingBirthYear(): number {
    return (
      this.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM players
         WHERE fide_id IS NOT NULL AND trim(fide_id) != '' AND birth_year IS NULL`
      )?.n ?? 0
    )
  }

  countPlayersWithoutFideWithGames(): number {
    return (
      this.one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM players p
         WHERE (p.fide_id IS NULL OR trim(p.fide_id) = '')
           AND EXISTS (SELECT 1 FROM game_player_links l WHERE l.player_id = p.id)`
      )?.n ?? 0
    )
  }

  async findFideIdsByName(options?: {
    limit?: number
    signal?: AbortSignal
    onProgress?: (progress: {
      done: number
      total: number
      assigned: number
      ambiguous: number
      notFound: number
      failed: number
    }) => void
  }): Promise<{
    total: number
    checked: number
    assigned: number
    ambiguous: number
    notFound: number
    failed: number
    remaining: number
  }> {
    const total = this.countPlayersWithoutFideWithGames()
    if (!total) {
      return { total: 0, checked: 0, assigned: 0, ambiguous: 0, notFound: 0, failed: 0, remaining: 0 }
    }
    const limit = Math.max(1, Math.min(options?.limit ?? 500, 2000))
    const players = this.query<{
      id: string
      name: string
      federation: string | null
      birth_year: number | null
      title: string | null
    }>(
      `SELECT p.id, p.name, p.federation, p.birth_year, p.title
       FROM players p
       WHERE (p.fide_id IS NULL OR trim(p.fide_id) = '')
         AND EXISTS (SELECT 1 FROM game_player_links l WHERE l.player_id = p.id)
       ORDER BY p.name COLLATE NOCASE
       LIMIT ?`,
      [limit]
    )

    let checked = 0
    let assigned = 0
    let ambiguous = 0
    let notFound = 0
    let failed = 0
    try {
      const batchSize = 10
      for (let start = 0; start < players.length; start += batchSize) {
        if (options?.signal?.aborted) break
        const batch = players.slice(start, start + batchSize)
        let searchResults: Array<{ name: string; results: Awaited<ReturnType<typeof searchFidePlayers>> }> = []
        try {
          searchResults = await searchFidePlayersBulk(
            batch.map((player) => player.name),
            options?.signal
          )
        } catch {
          if (options?.signal?.aborted) break
          checked += batch.length
          failed += batch.length
          options?.onProgress?.({
            done: checked,
            total: Math.min(total, players.length),
            assigned,
            ambiguous,
            notFound,
            failed
          })
          continue
        }
        const byName = new Map(searchResults.map((entry) => [entry.name, entry.results]))
        for (const player of batch) {
          checked += 1
          const results = byName.get(player.name.trim()) ?? byName.get(player.name) ?? []
          const key = dedupeNameKey(player.name)
          const playerFed = (player.federation ?? '').trim().toUpperCase()
          const matches = results.filter((candidate) => {
            if (dedupeNameKey(candidate.name) !== key) return false
            const candidateFed = (candidate.federation ?? '').trim().toUpperCase()
            if (playerFed && candidateFed && playerFed !== candidateFed) return false
            if (player.birth_year && candidate.birthYear && player.birth_year !== candidate.birthYear) {
              return false
            }
            return true
          })
          if (matches.length === 1) {
            const candidate = matches[0]
            const existing = this.query<{ id: string; name: string }>(
              `SELECT id, name FROM players WHERE fide_id = ?`,
              [candidate.fideId]
            )
            const conflict = existing.some((row) => row.id !== player.id && dedupeNameKey(row.name) !== key)
            if (conflict) {
              notFound += 1
            } else {
              this.db.run(
                `UPDATE players SET
                   fide_id = ?,
                   birth_year = COALESCE(birth_year, ?),
                   federation = COALESCE(federation, ?),
                   title = COALESCE(title, ?)
                 WHERE id = ?`,
                [
                  candidate.fideId,
                  candidate.birthYear ?? null,
                  candidate.federation ?? null,
                  candidate.title ?? null,
                  player.id
                ]
              )
              const profile: PlayerFideProfile = {
                fideId: candidate.fideId,
                name: candidate.name,
                federation: candidate.federation,
                title: candidate.title,
                birthYear: candidate.birthYear,
                standard: candidate.standard,
                rapid: candidate.rapid,
                blitz: candidate.blitz,
                updatedAt: new Date().toISOString(),
                unrated: candidate.standard === null && candidate.rapid === null && candidate.blitz === null
              }
              this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
                `player_fide:${player.id}`,
                JSON.stringify(profile)
              ])
              assigned += 1
            }
          } else if (matches.length > 1) {
            ambiguous += 1
          } else {
            notFound += 1
          }
        }
        options?.onProgress?.({
          done: checked,
          total: Math.min(total, players.length),
          assigned,
          ambiguous,
          notFound,
          failed
        })
        if (start + batchSize < players.length) {
          // Keep the worker comfortably below its 120 requests/minute bucket.
          await new Promise((resolve) => setTimeout(resolve, 500))
        }
      }
      this.backfillTournamentAges()
    } finally {
      await this.persist()
    }

    return {
      total,
      checked,
      assigned,
      ambiguous,
      notFound,
      failed,
      remaining: this.countPlayersWithoutFideWithGames()
    }
  }

  /**
   * Recomputes the stored age for every player in one tournament that has a
   * known birth year. Unlike backfillTournamentAges, this also overwrites
   * previously stored ages after a FIDE birth-year refresh.
   */
  refreshTournamentAges(tournamentIdValue: string): void {
    this.db.run(
      `UPDATE tournament_players
       SET age = (
         SELECT CASE
           WHEN t.year IS NOT NULL THEN t.year
           WHEN t.date_text GLOB '____-*' THEN CAST(substr(t.date_text, 1, 4) AS INTEGER)
           ELSE CAST(substr(t.imported_at, 1, 4) AS INTEGER)
         END
         FROM tournaments t WHERE t.id = tournament_players.tournament_id
       ) - (
         SELECT p.birth_year FROM players p WHERE p.id = tournament_players.player_id
       )
       WHERE tournament_id = ?
         AND EXISTS (
           SELECT 1 FROM players p
           WHERE p.id = tournament_players.player_id AND p.birth_year IS NOT NULL
         )
         AND EXISTS (
           SELECT 1 FROM tournaments t WHERE t.id = tournament_players.tournament_id
         )`,
      [tournamentIdValue]
    )
  }

  async refreshTournamentAgesAndPersist(tournamentIdValue: string): Promise<void> {
    this.refreshTournamentAges(tournamentIdValue)
    await this.persist()
  }

  private backfillTournamentAges(playerIdValue?: string): void {
    const playerClause = playerIdValue ? 'AND player_id = ?' : ''
    this.db.run(
      `UPDATE tournament_players
       SET age = (
         SELECT CASE
           WHEN t.year IS NOT NULL THEN t.year
           WHEN t.date_text GLOB '____-*' THEN CAST(substr(t.date_text, 1, 4) AS INTEGER)
           ELSE CAST(substr(t.imported_at, 1, 4) AS INTEGER)
         END
         FROM tournaments t WHERE t.id = tournament_players.tournament_id
       ) - (
         SELECT p.birth_year FROM players p WHERE p.id = tournament_players.player_id
       )
       WHERE age IS NULL
         ${playerClause}
         AND EXISTS (
           SELECT 1 FROM players p
           WHERE p.id = tournament_players.player_id AND p.birth_year IS NOT NULL
         )
         AND EXISTS (
           SELECT 1 FROM tournaments t WHERE t.id = tournament_players.tournament_id
         )`,
      playerIdValue ? [playerIdValue] : []
    )
  }

  async syncFideBirthYears(options?: {
    signal?: AbortSignal
    onProgress?: (progress: { done: number; total: number; updated: number; found: number }) => void
  }): Promise<{
    total: number
    checked: number
    found: number
    updated: number
    remaining: number
  }> {
    const rows = this.query<{ fide_id: string }>(
      `SELECT DISTINCT trim(fide_id) AS fide_id FROM players
       WHERE fide_id IS NOT NULL AND trim(fide_id) != '' AND birth_year IS NULL
       ORDER BY fide_id`
    )
    const ids = rows.map((row) => row.fide_id.replace(/\D/g, '')).filter((id) => /^\d{4,12}$/.test(id))
    const total = ids.length
    if (!total) {
      return { total: 0, checked: 0, found: 0, updated: 0, remaining: 0 }
    }

    let checked = 0
    let found = 0
    let updated = 0
    const batchSize = 500

    try {
      for (let start = 0; start < ids.length; start += batchSize) {
        if (options?.signal?.aborted) break
        const batch = ids.slice(start, start + batchSize)
        const res = await fetch(`${ROOKMARK_PROXY_BASE}/fide/players`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ ids: batch }),
          signal: options?.signal
        })
        if (!res.ok) throw new Error(`fide-bulk-http-${res.status}:${(await res.text()).slice(0, 300)}`)
        const payload = (await res.json()) as {
          players?: Array<
            PlayerFideProfile & {
              fideId: string
              updatedAt?: string
            }
          >
        }
        checked += batch.length
        const byFide = new Map<string, PlayerFideProfile>()
        for (const profile of payload.players ?? []) {
          if (!profile?.fideId || !profile.birthYear) continue
          byFide.set(String(profile.fideId), profile)
        }
        if (!byFide.size) {
          options?.onProgress?.({ done: checked, total, updated, found })
          continue
        }

        this.db.run('BEGIN')
        try {
          for (const [fideId, profile] of byFide) {
            const players = this.query<{ id: string }>(
              `SELECT id FROM players
               WHERE fide_id = ? AND birth_year IS NULL`,
              [fideId]
            )
            if (!players.length) continue
            found += 1
            for (const row of players) {
              this.db.run(
                `UPDATE players SET
                   birth_year = COALESCE(birth_year, ?),
                   title = COALESCE(title, ?),
                   federation = COALESCE(federation, ?)
                 WHERE id = ?`,
                [profile.birthYear ?? null, profile.title ?? null, profile.federation ?? null, row.id]
              )
              const raw = this.getSetting(`player_fide:${row.id}`)
              if (raw) {
                try {
                  const existing = JSON.parse(raw) as PlayerFideProfile
                  const merged: PlayerFideProfile = {
                    ...existing,
                    name: existing.name ?? profile.name ?? null,
                    federation: existing.federation ?? profile.federation ?? null,
                    title: existing.title ?? profile.title ?? null,
                    birthYear: existing.birthYear ?? profile.birthYear ?? null,
                    standard: existing.standard ?? profile.standard ?? null,
                    rapid: existing.rapid ?? profile.rapid ?? null,
                    blitz: existing.blitz ?? profile.blitz ?? null,
                    updatedAt: profile.updatedAt ?? existing.updatedAt
                  }
                  this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
                    `player_fide:${row.id}`,
                    JSON.stringify(merged)
                  ])
                } catch {
                  // Ignore malformed cached profiles.
                }
              }
              updated += 1
            }
          }
          this.db.run('COMMIT')
        } catch (error) {
          this.db.run('ROLLBACK')
          throw error
        }
        options?.onProgress?.({ done: checked, total, updated, found })
      }

      this.backfillTournamentAges()
    } catch (error) {
      if (!options?.signal?.aborted) throw error
    } finally {
      await this.persist()
    }

    return {
      total,
      checked,
      found,
      updated,
      remaining: this.countPlayersMissingBirthYear()
    }
  }

  getPlayerOnlineHandles(playerIdValue: string): { lichessUser: string | null; chessComUser: string | null } {
    const raw = this.getSetting(`player_handles:${playerIdValue}`)
    if (!raw) return { lichessUser: null, chessComUser: null }
    try {
      const parsed = JSON.parse(raw) as { lichessUser?: string | null; chessComUser?: string | null }
      return {
        lichessUser: parsed.lichessUser?.trim() || null,
        chessComUser: parsed.chessComUser?.trim() || null
      }
    } catch {
      return { lichessUser: null, chessComUser: null }
    }
  }

  async savePlayerOnlineHandles(
    playerIdValue: string,
    handles: { lichessUser: string | null; chessComUser: string | null }
  ): Promise<void> {
    this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
      `player_handles:${playerIdValue}`,
      JSON.stringify({
        lichessUser: handles.lichessUser?.trim() || null,
        chessComUser: handles.chessComUser?.trim() || null
      })
    ])
    await this.persist()
  }

  getSetting(key: string): string | null {
    return this.one<{ value: string }>(`SELECT value FROM settings WHERE key = ?`, [key])?.value ?? null
  }

  async setSetting(key: string, value: string): Promise<void> {
    this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [key, value])
    await this.persist()
  }

  getRound1Pairing(tournamentIdValue: string): PersistedRound1Pairing | null {
    const raw = this.getSetting(`tournament_r1_pairing:${tournamentIdValue}`)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as PersistedRound1Pairing
      return parsed && Array.isArray(parsed.boards) ? parsed : null
    } catch {
      return null
    }
  }

  async saveRound1Pairing(pairing: PersistedRound1Pairing): Promise<void> {
    this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
      `tournament_r1_pairing:${pairing.tournamentId}`,
      JSON.stringify(pairing)
    ])
    await this.persist()
  }

  async applyTournamentFideUpdates(
    tournamentIdValue: string,
    updates: Array<{ playerId: string; profile: PlayerFideProfile; ratingForEvent: number | null }>
  ): Promise<void> {
    if (!updates.length) return
    this.db.run('BEGIN')
    try {
      for (const item of updates) {
        this.db.run(
          `UPDATE players
           SET fide_id = COALESCE(?, fide_id),
               birth_year = COALESCE(?, birth_year),
               federation = COALESCE(?, federation),
               title = COALESCE(?, title)
           WHERE id = ?`,
          [
            item.profile.fideId || null,
            item.profile.birthYear ?? null,
            item.profile.federation ?? null,
            item.profile.title ?? null,
            item.playerId
          ]
        )
        if (item.ratingForEvent !== null && item.ratingForEvent > 0) {
          this.db.run(
            `UPDATE tournament_players
             SET fide_rating = ?,
                 rating_used = ?
             WHERE tournament_id = ? AND player_id = ?`,
            [item.ratingForEvent, item.ratingForEvent, tournamentIdValue, item.playerId]
          )
        } else {
          // No rating for this cadence: clear the old FIDE value instead of
          // leaving a stale blitz/rapid number in a classical event.
          const current = this.one<{
            national_rating: number | null
            raw_json: string | null
          }>(
            `SELECT national_rating, raw_json FROM tournament_players
             WHERE tournament_id = ? AND player_id = ?`,
            [tournamentIdValue, item.playerId]
          )
          let importedRating = 0
          try {
            importedRating = Number(JSON.parse(current?.raw_json ?? '{}')?.ratingUsed) || 0
          } catch {
            importedRating = 0
          }
          const fallback =
            current?.national_rating && current.national_rating > 0 ? current.national_rating : importedRating
          this.db.run(
            `UPDATE tournament_players
             SET fide_rating = NULL,
                 rating_used = ?
             WHERE tournament_id = ? AND player_id = ?`,
            [fallback, tournamentIdValue, item.playerId]
          )
        }
        this.db.run(`INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)`, [
          `player_fide:${item.playerId}`,
          JSON.stringify(item.profile)
        ])
      }
      this.backfillTournamentAges()
      this.refreshTournamentAges(tournamentIdValue)
      this.db.run('COMMIT')
      this.statsCacheReady = false
      await this.persist()
    } catch (error) {
      this.db.run('ROLLBACK')
      throw error
    }
  }

  tournamentsForPlayer(playerIdValue: string): Tournament[] {
    const rows = this.query<TournamentRow>(
      `SELECT t.*, (SELECT COUNT(*) FROM tournament_snapshots s WHERE s.tournament_id = t.id) AS snapshots_count
       FROM tournaments t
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

  private analyticsViewsReady = false

  private ensureAnalyticsViews(): void {
    if (this.analyticsViewsReady) return
    this.db.run(`
      CREATE TEMP VIEW IF NOT EXISTS v_followed_players AS
      SELECT
        p.id AS player_id,
        p.name,
        p.federation,
        p.title,
        p.sex,
        p.birth_year,
        p.club,
        p.fide_id,
        CAST(json_extract(s.value, '$.standard') AS INTEGER) AS fide_std,
        CAST(json_extract(s.value, '$.rapid') AS INTEGER) AS fide_rpd,
        CAST(json_extract(s.value, '$.blitz') AS INTEGER) AS fide_blz,
        (SELECT COUNT(DISTINCT tp.tournament_id) FROM tournament_players tp WHERE tp.player_id = p.id) AS tournaments_count,
        (SELECT COUNT(DISTINCT l.game_id) FROM game_player_links l WHERE l.player_id = p.id) AS games_count
      FROM follows f
      JOIN players p ON p.id = f.player_id
      LEFT JOIN settings s ON s.key = ('player_fide:' || p.id);

      CREATE TEMP VIEW IF NOT EXISTS v_game_metrics AS
      SELECT
        g.id AS game_id,
        g.white,
        g.black,
        g.result,
        g.date,
        g.event,
        g.source,
        g.time_control,
        ga.depth,
        ROUND(CAST(json_extract(ga.analysis_json, '$.whiteAccuracy') AS REAL), 1) AS white_acc,
        ROUND(CAST(json_extract(ga.analysis_json, '$.blackAccuracy') AS REAL), 1) AS black_acc,
        CAST(json_extract(ga.analysis_json, '$.whiteAcpl') AS INTEGER) AS white_acpl,
        CAST(json_extract(ga.analysis_json, '$.blackAcpl') AS INTEGER) AS black_acpl,
        CAST(json_extract(ga.analysis_json, '$.whiteBlunders') AS INTEGER) AS white_blunders,
        CAST(json_extract(ga.analysis_json, '$.blackBlunders') AS INTEGER) AS black_blunders,
        CAST(json_extract(ga.analysis_json, '$.style.white.brilliantMoves') AS INTEGER) AS white_brilliant,
        CAST(json_extract(ga.analysis_json, '$.style.black.brilliantMoves') AS INTEGER) AS black_brilliant,
        json_extract(ga.analysis_json, '$.opening.eco') AS opening_eco,
        json_extract(ga.analysis_json, '$.opening.name') AS opening_name,
        json_extract(ga.analysis_json, '$.reachedPhase') AS reached_phase,
        json_array_length(ga.analysis_json, '$.moves') AS plies
      FROM games g
      LEFT JOIN game_analyses ga ON ga.game_id = g.id;

      CREATE TEMP VIEW IF NOT EXISTS v_tournament_results AS
      SELECT
        t.id AS tournament_id,
        t.name AS tournament_name,
        t.date_text,
        t.year,
        t.is_final,
        t.total_rounds,
        p.id AS player_id,
        p.name AS player_name,
        p.federation,
        p.title,
        p.birth_year,
        tp.age,
        CASE WHEN f.player_id IS NOT NULL THEN 1 ELSE 0 END AS is_followed,
        tp.rank,
        tp.rating_used,
        tp.fide_rating,
        tp.points,
        tp.performance
      FROM tournament_players tp
      JOIN tournaments t ON t.id = tp.tournament_id
      JOIN players p ON p.id = tp.player_id
      LEFT JOIN follows f ON f.player_id = p.id;
    `)
    this.analyticsViewsReady = true
  }

  executeReadOnlySql(sql: string, maxRows = 100): ReadOnlySqlResult {
    const normalizedSql = validateReadOnlySql(sql)
    this.ensureAnalyticsViews()
    const statement = this.db.prepare(normalizedSql)
    const rows: Record<string, unknown>[] = []
    let truncated = false
    let columns: string[] = []
    try {
      columns = statement.getColumnNames()
      while (statement.step()) {
        if (rows.length >= maxRows) {
          truncated = true
          break
        }
        const obj = statement.getAsObject()
        const cleanRow: Record<string, unknown> = {}
        for (const col of columns) {
          const val = obj[col]
          if (typeof val === 'string' && val.length > 400) {
            cleanRow[col] = val.slice(0, 400) + '…'
          } else {
            cleanRow[col] = val ?? null
          }
        }
        rows.push(cleanRow)
      }
    } finally {
      statement.free()
    }
    return {
      columns,
      rows,
      truncated,
      totalReturned: rows.length,
      normalizedSql
    }
  }

  backup(): Uint8Array {
    return this.db.export()
  }

  async restore(bytes: Uint8Array): Promise<void> {
    this.analysisCache.clear()
    this.analysisSummaryCache.clear()
    await this.flushPersist()
    try {
      await clearAnalysisJournal()
    } catch {
      // Ignore journal cleanup failures; the restored database is authoritative.
    }
    await writeStoredDatabase(bytes)
    window.location.reload()
  }

  private mapOnlineSessionRow(row: {
    id: string
    game_id: string
    room_code: string
    game_number: number
    played_at: string
    white_name: string
    black_name: string
    white_player_id: string | null
    black_player_id: string | null
    my_color: string | null
    result: string
    termination: string | null
    time_control_label: string
    unlimited: number
    initial_fen: string | null
    chat_json: string
    notes: string
    updated_at: string
  }): OnlineSessionRecord {
    let chat: OnlineChatMessage[] = []
    try {
      const parsed = JSON.parse(row.chat_json)
      if (Array.isArray(parsed)) chat = parsed as OnlineChatMessage[]
    } catch {
      chat = []
    }
    return {
      id: row.id,
      gameId: row.game_id,
      roomCode: row.room_code,
      gameNumber: row.game_number,
      playedAt: row.played_at,
      whiteName: row.white_name,
      blackName: row.black_name,
      whitePlayerId: row.white_player_id,
      blackPlayerId: row.black_player_id,
      myColor: row.my_color === 'w' || row.my_color === 'b' ? row.my_color : null,
      result: row.result,
      termination: row.termination,
      timeControlLabel: row.time_control_label,
      unlimited: row.unlimited === 1,
      initialFen: row.initial_fen,
      chat,
      notes: row.notes ?? '',
      updatedAt: row.updated_at
    }
  }

  /**
   * Finds an existing player in the local SQLite directory by normalized name
   * or creates a lightweight player entry so coaches can organize online games
   * even for students not yet imported from a tournament.
   */
  async ensureLocalPlayer(input: {
    name: string
    federation?: string | null
    club?: string | null
    follow?: boolean
  }): Promise<Player> {
    const clean = input.name.replace(/\s+/g, ' ').trim()
    if (!clean) throw new Error('Player name is required')
    const norm = normalizeName(clean)
    const existing = this.one<PlayerBaseRow>(
      `SELECT id, fide_id, name, normalized_name, federation, title, sex, birth_year, club
       FROM players WHERE normalized_name = ? LIMIT 1`,
      [norm]
    )
    if (existing) {
      if (input.follow) {
        this.db.run(`INSERT OR IGNORE INTO follows(player_id, note, created_at) VALUES (?, ?, ?)`, [
          existing.id,
          null,
          new Date().toISOString()
        ])
        await this.persist()
      }
      return {
        id: existing.id,
        fideId: existing.fide_id,
        name: existing.name,
        normalizedName: existing.normalized_name,
        federation: existing.federation,
        title: existing.title,
        sex: existing.sex,
        birthYear: existing.birth_year,
        club: existing.club
      }
    }
    const id = `local-${hashString(`${norm}:${Date.now()}`)}`
    const federation = input.federation?.trim().toUpperCase() || null
    const club = input.club?.trim() || null
    this.db.run(
      `INSERT INTO players(id, fide_id, name, normalized_name, federation, title, sex, birth_year, club)
       VALUES (?, NULL, ?, ?, ?, NULL, NULL, NULL, ?)`,
      [id, clean, norm, federation, club]
    )
    if (input.follow) {
      this.db.run(`INSERT OR IGNORE INTO follows(player_id, note, created_at) VALUES (?, ?, ?)`, [
        id,
        null,
        new Date().toISOString()
      ])
    }
    await this.persist()
    return {
      id,
      fideId: null,
      name: clean,
      normalizedName: norm,
      federation,
      title: null,
      sex: null,
      birthYear: null,
      club
    }
  }

  async saveOnlineSession(input: SaveOnlineSessionInput): Promise<OnlineSessionRecord> {
    const id = input.id ?? `online-${input.roomCode.toUpperCase()}-g${input.gameNumber}`
    const now = new Date().toISOString()
    const chatJson = JSON.stringify(input.chat ?? [])
    const existing = this.one<{
      id: string
      notes: string
      white_player_id: string | null
      black_player_id: string | null
    }>(`SELECT id, notes, white_player_id, black_player_id FROM online_sessions WHERE id = ? OR game_id = ? LIMIT 1`, [
      id,
      input.gameId
    ])
    const targetId = existing?.id ?? id
    const whitePlayerId = input.whitePlayerId !== undefined ? input.whitePlayerId : (existing?.white_player_id ?? null)
    const blackPlayerId = input.blackPlayerId !== undefined ? input.blackPlayerId : (existing?.black_player_id ?? null)
    const notes = input.notes !== undefined ? input.notes : (existing?.notes ?? '')

    this.db.run(
      `INSERT INTO online_sessions(
         id, game_id, room_code, game_number, played_at, white_name, black_name,
         white_player_id, black_player_id, my_color, result, termination,
         time_control_label, unlimited, initial_fen, chat_json, notes, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         game_id = excluded.game_id,
         result = excluded.result,
         termination = excluded.termination,
         white_player_id = excluded.white_player_id,
         black_player_id = excluded.black_player_id,
         chat_json = excluded.chat_json,
         notes = excluded.notes,
         updated_at = excluded.updated_at`,
      [
        targetId,
        input.gameId,
        input.roomCode.toUpperCase(),
        input.gameNumber,
        input.playedAt,
        input.whiteName,
        input.blackName,
        whitePlayerId,
        blackPlayerId,
        input.myColor ?? null,
        input.result,
        input.termination ?? null,
        input.timeControlLabel,
        input.unlimited ? 1 : 0,
        input.initialFen ?? null,
        chatJson,
        notes,
        now
      ]
    )

    if (whitePlayerId) {
      this.db.run(`INSERT OR IGNORE INTO game_player_links(game_id, player_id, created_at) VALUES (?, ?, ?)`, [
        input.gameId,
        whitePlayerId,
        now
      ])
    }
    if (blackPlayerId) {
      this.db.run(`INSERT OR IGNORE INTO game_player_links(game_id, player_id, created_at) VALUES (?, ?, ?)`, [
        input.gameId,
        blackPlayerId,
        now
      ])
    }
    await this.persist()

    return {
      id: targetId,
      gameId: input.gameId,
      roomCode: input.roomCode.toUpperCase(),
      gameNumber: input.gameNumber,
      playedAt: input.playedAt,
      whiteName: input.whiteName,
      blackName: input.blackName,
      whitePlayerId,
      blackPlayerId,
      myColor: input.myColor ?? null,
      result: input.result,
      termination: input.termination ?? null,
      timeControlLabel: input.timeControlLabel,
      unlimited: input.unlimited,
      initialFen: input.initialFen ?? null,
      chat: input.chat ?? [],
      notes,
      updatedAt: now
    }
  }

  async updateOnlineSessionChat(sessionId: string, chat: OnlineChatMessage[]): Promise<void> {
    this.db.run(`UPDATE online_sessions SET chat_json = ?, updated_at = ? WHERE id = ?`, [
      JSON.stringify(chat),
      new Date().toISOString(),
      sessionId
    ])
    await this.persist()
  }

  async updateOnlineSessionNotes(sessionId: string, notes: string): Promise<void> {
    this.db.run(`UPDATE online_sessions SET notes = ?, updated_at = ? WHERE id = ?`, [
      notes,
      new Date().toISOString(),
      sessionId
    ])
    await this.persist()
  }

  async updateOnlineSessionPlayers(
    sessionId: string,
    players: { whitePlayerId: string | null; blackPlayerId: string | null }
  ): Promise<void> {
    const existing = this.one<{ game_id: string; white_player_id: string | null; black_player_id: string | null }>(
      `SELECT game_id, white_player_id, black_player_id FROM online_sessions WHERE id = ?`,
      [sessionId]
    )
    if (!existing) return
    const now = new Date().toISOString()
    this.db.run(`UPDATE online_sessions SET white_player_id = ?, black_player_id = ?, updated_at = ? WHERE id = ?`, [
      players.whitePlayerId,
      players.blackPlayerId,
      now,
      sessionId
    ])
    if (existing.white_player_id && existing.white_player_id !== players.whitePlayerId) {
      this.db.run(`DELETE FROM game_player_links WHERE game_id = ? AND player_id = ?`, [
        existing.game_id,
        existing.white_player_id
      ])
    }
    if (existing.black_player_id && existing.black_player_id !== players.blackPlayerId) {
      this.db.run(`DELETE FROM game_player_links WHERE game_id = ? AND player_id = ?`, [
        existing.game_id,
        existing.black_player_id
      ])
    }
    if (players.whitePlayerId) {
      this.db.run(`INSERT OR IGNORE INTO game_player_links(game_id, player_id, created_at) VALUES (?, ?, ?)`, [
        existing.game_id,
        players.whitePlayerId,
        now
      ])
    }
    if (players.blackPlayerId) {
      this.db.run(`INSERT OR IGNORE INTO game_player_links(game_id, player_id, created_at) VALUES (?, ?, ?)`, [
        existing.game_id,
        players.blackPlayerId,
        now
      ])
    }
    await this.persist()
  }

  private hydrateOnlineSessions(
    rows: Array<{
      id: string
      game_id: string
      room_code: string
      game_number: number
      played_at: string
      white_name: string
      black_name: string
      white_player_id: string | null
      black_player_id: string | null
      my_color: string | null
      result: string
      termination: string | null
      time_control_label: string
      unlimited: number
      initial_fen: string | null
      chat_json: string
      notes: string
      updated_at: string
      pgn: string
      time_control: string
    }>
  ): OnlineSessionWithMeta[] {
    if (!rows.length) return []
    const gameIds = rows.map((r) => r.game_id)
    const summaries = this.getGameAnalysisSummaries(gameIds)

    const playerIds = new Set<string>()
    for (const r of rows) {
      if (r.white_player_id) playerIds.add(r.white_player_id)
      if (r.black_player_id) playerIds.add(r.black_player_id)
    }
    const playersById = new Map<string, Player>()
    if (playerIds.size > 0) {
      const idsArr = [...playerIds]
      const placeholders = idsArr.map(() => '?').join(',')
      const playerRows = this.query<PlayerBaseRow>(
        `SELECT id, fide_id, name, normalized_name, federation, title, sex, birth_year, club
         FROM players WHERE id IN (${placeholders})`,
        idsArr
      )
      for (const p of playerRows) {
        playersById.set(p.id, {
          id: p.id,
          fideId: p.fide_id,
          name: p.name,
          normalizedName: p.normalized_name,
          federation: p.federation,
          title: p.title,
          sex: p.sex,
          birthYear: p.birth_year,
          club: p.club
        })
      }
    }

    return rows.map((row) => {
      const base = this.mapOnlineSessionRow(row)
      const summary = summaries.get(row.game_id) ?? null
      return {
        ...base,
        pgn: row.pgn,
        timeControl:
          row.time_control === 'blitz' || row.time_control === 'rapid' || row.time_control === 'standard'
            ? row.time_control
            : 'standard',
        openingEco: summary?.openingEco ?? null,
        openingName: summary?.openingName ?? null,
        analysis: summary,
        whitePlayer: base.whitePlayerId ? (playersById.get(base.whitePlayerId) ?? null) : null,
        blackPlayer: base.blackPlayerId ? (playersById.get(base.blackPlayerId) ?? null) : null
      }
    })
  }

  listOnlineSessions(options?: { playerId?: string; query?: string; limit?: number }): OnlineSessionWithMeta[] {
    const limit = Math.max(1, Math.min(500, options?.limit ?? 200))
    const params: SqlValue[] = []
    const clauses: string[] = []
    if (options?.playerId) {
      clauses.push(`(s.white_player_id = ? OR s.black_player_id = ?)`)
      params.push(options.playerId, options.playerId)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    params.push(limit)
    const rows = this.query<{
      id: string
      game_id: string
      room_code: string
      game_number: number
      played_at: string
      white_name: string
      black_name: string
      white_player_id: string | null
      black_player_id: string | null
      my_color: string | null
      result: string
      termination: string | null
      time_control_label: string
      unlimited: number
      initial_fen: string | null
      chat_json: string
      notes: string
      updated_at: string
      pgn: string
      time_control: string
    }>(
      `SELECT s.*, g.pgn, g.time_control
       FROM online_sessions s
       JOIN games g ON g.id = s.game_id
       ${where}
       ORDER BY s.played_at DESC
       LIMIT ?`,
      params
    )
    const hydrated = this.hydrateOnlineSessions(rows)
    const q = normalizeName(options?.query ?? '')
    if (!q) return hydrated
    const tokens = q.split(/\s+/).filter(Boolean)
    return hydrated.filter((item) => {
      const hay = normalizeName(
        `${item.whiteName} ${item.blackName} ${item.whitePlayer?.name ?? ''} ${item.blackPlayer?.name ?? ''} ${item.openingEco ?? ''} ${item.openingName ?? ''} ${item.notes} ${item.roomCode}`
      )
      return tokens.every((t) => hay.includes(t))
    })
  }

  getOnlineSessionByGameId(gameId: string): OnlineSessionWithMeta | null {
    const rows = this.query<{
      id: string
      game_id: string
      room_code: string
      game_number: number
      played_at: string
      white_name: string
      black_name: string
      white_player_id: string | null
      black_player_id: string | null
      my_color: string | null
      result: string
      termination: string | null
      time_control_label: string
      unlimited: number
      initial_fen: string | null
      chat_json: string
      notes: string
      updated_at: string
      pgn: string
      time_control: string
    }>(
      `SELECT s.*, g.pgn, g.time_control
       FROM online_sessions s
       JOIN games g ON g.id = s.game_id
       WHERE s.game_id = ?
       LIMIT 1`,
      [gameId]
    )
    return this.hydrateOnlineSessions(rows)[0] ?? null
  }

  async deleteOnlineSession(sessionId: string, deleteGame = false): Promise<void> {
    const existing = this.one<{ game_id: string }>(`SELECT game_id FROM online_sessions WHERE id = ?`, [sessionId])
    if (!existing) return
    this.db.run(`DELETE FROM online_sessions WHERE id = ?`, [sessionId])
    if (deleteGame) {
      await this.deleteGame(existing.game_id)
      return
    }
    await this.persist()
  }

  getAnalysisCacheSize(): number {
    return this.analysisCache.size
  }

  static async readRawBackup(): Promise<Uint8Array | null> {
    return readStoredDatabase()
  }

  static async resetLocalDatabase(): Promise<void> {
    try {
      await clearAnalysisJournal()
    } catch {
      // Ignore; deleting the whole IndexedDB database below also removes it.
    }
    await deleteStoredDatabase()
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

  static fromSqlJsDatabase(raw: Database): RookmarkDatabase {
    return new RookmarkDatabase(raw)
  }
}
