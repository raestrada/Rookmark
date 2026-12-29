import path from 'node:path'
import initSqlJs from 'sql.js'
import { describe, expect, it } from 'vitest'
import { RookmarkDatabase } from './database'
import type { ParsedPlayer, ParsedTournament } from '../types'

async function createDb(): Promise<RookmarkDatabase> {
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
    CREATE TABLE player_fide_aliases (fide_id TEXT PRIMARY KEY, player_id TEXT NOT NULL);
  `)
  return RookmarkDatabase.fromSqlJsDatabase(raw)
}

function parsedPlayer(input: Partial<ParsedPlayer> & { name: string }): ParsedPlayer {
  return {
    fideId: null,
    federation: 'CHI',
    title: null,
    sex: null,
    birthYear: null,
    club: null,
    rank: null,
    ratingUsed: null,
    fideRating: null,
    nationalRating: null,
    points: null,
    performance: null,
    board: null,
    raw: {},
    ...input
  }
}

function parsedTournament(players: ParsedPlayer[], extra: Partial<ParsedTournament> = {}): ParsedTournament {
  return {
    name: 'Roster Test Open',
    federation: 'CHI',
    players,
    sheetNames: ['Sheet1'],
    warnings: [],
    ...extra
  }
}

describe('tournament roster snapshots', () => {
  it('uses the final ranking as the roster and removes starting-list players that are absent from it', async () => {
    const db = await createDb()

    await db.importTournament(
      parsedTournament(
        [
          parsedPlayer({
            name: 'Vasquez Schroeder, Rodrigo',
            fideId: '3400042',
            rank: 1,
            ratingUsed: 2515
          }),
          parsedPlayer({
            name: 'Seguel Caro, Andres',
            fideId: '3453910',
            rank: 2,
            ratingUsed: 1705
          })
        ],
        { snapshotType: 'starting' }
      ),
      {
        name: 'Challenger Open',
        dateText: '2026-10-05',
        round: 0,
        isFinal: false,
        snapshotType: 'starting'
      }
    )

    const tournamentId = db.listTournaments()[0].id
    await db.importTournament(
      parsedTournament(
        [
          parsedPlayer({
            name: 'VASQUEZ SCHROEDER, Rodrigo',
            rank: 1,
            ratingUsed: 2453,
            fideRating: 2453,
            points: 8,
            performance: 2663,
            raw: { points: 8, performance: '2663' }
          }),
          parsedPlayer({
            name: 'PEREZ PONSA, Federico',
            rank: 2,
            ratingUsed: 2542,
            fideRating: 2542,
            points: 7,
            performance: 2495,
            raw: { points: 7, performance: '2495' }
          })
        ],
        { snapshotType: 'final' }
      ),
      {
        name: 'Challenger Open',
        dateText: '2026-10-05',
        round: 5,
        totalRounds: 5,
        isFinal: true,
        snapshotType: 'final'
      }
    )

    const players = db.getTournamentPlayers(tournamentId)
    expect(players.map((player) => player.name).sort()).toEqual(['PEREZ PONSA, Federico', 'VASQUEZ SCHROEDER, Rodrigo'])
    const vasquez = players.find((player) => player.name.includes('VASQUEZ'))
    expect(vasquez?.id).toBe('fide-3400042')
    expect(vasquez?.rank).toBe(1)
    expect(vasquez?.points).toBe(8)
    expect(db.getTournament(tournamentId)?.playersCount).toBe(2)
  })

  it('ignores an older starting snapshot imported after final standings', async () => {
    const db = await createDb()
    const finalImport = parsedTournament(
      [
        parsedPlayer({
          name: 'VASQUEZ SCHROEDER, Rodrigo',
          rank: 1,
          ratingUsed: 2453,
          fideRating: 2453,
          points: 8,
          performance: 2663,
          raw: { points: 8, performance: 2663 }
        })
      ],
      { snapshotType: 'final' }
    )
    const tournamentId = await db.importTournament(finalImport, {
      name: 'Challenger Open',
      dateText: '2026-10-05',
      round: 5,
      totalRounds: 5,
      isFinal: true,
      snapshotType: 'final'
    })

    await db.importTournament(
      parsedTournament(
        [
          parsedPlayer({
            name: 'Vasquez Schroeder Rodrigo',
            fideId: '3400042',
            rank: 1,
            ratingUsed: 2515
          }),
          parsedPlayer({
            name: 'Seguel Caro Andres',
            fideId: '3453910',
            rank: 2,
            ratingUsed: 1705
          })
        ],
        { snapshotType: 'starting' }
      ),
      {
        name: 'Challenger Open',
        dateText: '2026-10-05',
        round: 0,
        isFinal: false,
        sourceKey: finalImport.sourceKey ?? undefined,
        snapshotType: 'starting'
      }
    )

    const players = db.getTournamentPlayers(tournamentId)
    expect(players).toHaveLength(1)
    expect(players[0]).toMatchObject({ rank: 1, points: 8, performance: 2663 })
    expect(db.getTournament(tournamentId)?.currentRound).toBe(5)
    expect(db.getTournament(tournamentId)?.playersCount).toBe(1)
  })

  it('cleans legacy starting-list rows while keeping final rows carried over by an older import', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`INSERT INTO tournaments(id,name,imported_at,players_count,current_round,total_rounds,is_final)
             VALUES ('t1','Legacy Open','2026-01-01',5,9,9,1)`)
    raw.run(`INSERT INTO tournament_snapshots(id,tournament_id,round,is_final,snapshot_type,players_count,imported_at)
             VALUES ('s0','t1',0,0,'starting',5,'2026-01-01'),('s9','t1',9,1,'final',5,'2026-01-02')`)
    raw.run(`
      INSERT INTO players VALUES
        ('fide-1','1','One, Final','one final','CHI',NULL,NULL,NULL,NULL),
        ('fide-2','2','Two, Final','two final','CHI',NULL,NULL,NULL,NULL),
        ('fide-3','3','Three, Final','three final','CHI',NULL,NULL,NULL,NULL),
        ('fide-4','4','Four, Final','four final','CHI',NULL,NULL,NULL,NULL),
        ('fide-5','5','Five, Start','five start','CHI',NULL,NULL,NULL,NULL)
    `)
    raw.run(`
      INSERT INTO tournament_players(tournament_id,player_id,rank,points,performance,raw_json,snapshot_round) VALUES
        ('t1','fide-1',1,7.5,2500,'{"points":7.5,"performance":"2500"}',9),
        ('t1','fide-2',2,7,2450,'{"points":7,"performance":"2450"}',9),
        ('t1','fide-3',3,6.5,2400,'{"points":6.5,"performance":"2400"}',9),
        ('t1','fide-4',4,6,2350,'{"points":6,"performance":"2350"}',0),
        ('t1','fide-5',1,NULL,NULL,'{"rank":1,"name":"Five Start","fideId":"5"}',0)
    `)

    const cleaned = db.cleanupStaleSnapshotPlayers()
    expect(cleaned).toBe(2)
    const rows = raw.exec(
      `SELECT player_id, snapshot_round FROM tournament_players WHERE tournament_id = 't1' ORDER BY player_id`
    )[0]?.values
    expect(rows).toEqual([
      ['fide-1', 9],
      ['fide-2', 9],
      ['fide-3', 9],
      ['fide-4', 9]
    ])
    expect(db.getTournament('t1')?.playersCount).toBe(4)
  })

  it('repairs duplicated ranks carried over from a starting snapshot using the final score order', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`INSERT INTO tournaments(id,name,imported_at,players_count,current_round,total_rounds,is_final)
             VALUES ('t2','Legacy Rank Open','2026-01-01',6,9,9,1)`)
    raw.run(`INSERT INTO tournament_snapshots(id,tournament_id,round,is_final,snapshot_type,players_count,imported_at)
             VALUES ('s0','t2',0,0,'starting',6,'2026-01-01'),('s9','t2',9,1,'final',6,'2026-01-02')`)
    raw.run(`
      INSERT INTO players VALUES
        ('fide-a','10','A, Final','a final','CHI',NULL,NULL,NULL,NULL),
        ('fide-b','11','B, Final','b final','CHI',NULL,NULL,NULL,NULL),
        ('fide-c','12','C, Final','c final','CHI',NULL,NULL,NULL,NULL),
        ('fide-d','13','D, Final','d final','CHI',NULL,NULL,NULL,NULL),
        ('fide-e','14','E, Promoted','e promoted','CHI',NULL,NULL,NULL,NULL),
        ('fide-f','15','F, Start','f start','CHI',NULL,NULL,NULL,NULL)
    `)
    raw.run(`
      INSERT INTO tournament_players(tournament_id,player_id,rank,points,performance,raw_json,snapshot_round) VALUES
        ('t2','fide-a',1,7.5,2550,'{"points":7.5,"performance":2550}',9),
        ('t2','fide-b',2,7.5,2540,'{"points":7.5,"performance":2540}',9),
        ('t2','fide-c',4,7.0,2500,'{"points":7,"performance":2500}',9),
        ('t2','fide-d',5,6.5,2450,'{"points":6.5,"performance":2450}',9),
        ('t2','fide-e',1,7.0,NULL,'{"rank":1,"name":"E, Promoted","fideId":"14"}',0),
        ('t2','fide-f',2,NULL,NULL,'{"rank":2,"name":"F, Start","fideId":"15"}',0)
    `)

    expect(db.cleanupStaleSnapshotPlayers()).toBe(2)
    const rows = raw.exec(
      `SELECT player_id, rank, snapshot_round FROM tournament_players WHERE tournament_id = 't2' ORDER BY rank`
    )[0]?.values
    expect(rows).toEqual([
      ['fide-a', 1, 9],
      ['fide-b', 2, 9],
      ['fide-e', 3, 9],
      ['fide-c', 4, 9],
      ['fide-d', 5, 9]
    ])
  })

  it('prunes impossible ranking snapshots and lets the starting list rebuild the roster', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`INSERT INTO tournaments(id,name,imported_at,players_count,current_round,total_rounds,is_final,source_key,date_text)
             VALUES ('t3','IRT Demo','2026-12-19',1,4,6,0,'chess-results-tnr-999','2026-12-19')`)
    raw.run(`INSERT INTO tournament_snapshots(id,tournament_id,round,is_final,snapshot_type,players_count,imported_at)
             VALUES ('s0','t3',0,0,'starting',2,'2026-12-19'),('s4','t3',4,0,'ranking',1,'2026-12-19')`)
    raw.run(`INSERT INTO players VALUES
             ('fide-a','10','A, Final','a final','CHI',NULL,NULL,NULL,NULL),
             ('fide-b','11','B, Final','b final','CHI',NULL,NULL,NULL,NULL)`)
    raw.run(`INSERT INTO tournament_players(tournament_id,player_id,rank,points,snapshot_round)
             VALUES ('t3','fide-a',1,4,4)`)
    raw.run(`INSERT INTO tournament_pairings(id,tournament_id,round,board,white_name,black_name,result,imported_at)
             VALUES ('p4','t3',4,1,'A, Final','B, Final','*','2026-12-19'),
                    ('p5','t3',5,1,'A, Final','B, Final','*','2026-12-19')`)

    expect(await db.pruneTournamentSnapshots('t3', [4], [5])).toBe(true)
    expect(db.getTournament('t3')).toMatchObject({
      currentRound: 0,
      totalRounds: 6,
      isFinal: false,
      playersCount: 0
    })
    expect(db.listSnapshots('t3')).toHaveLength(1)
    expect(db.listTournamentPairings('t3').map((pairing) => pairing.round)).toEqual([4])

    await db.importTournament(
      parsedTournament(
        [
          parsedPlayer({ name: 'A, Final', fideId: '10', rank: 1, ratingUsed: 1800 }),
          parsedPlayer({ name: 'B, Final', fideId: '11', rank: 2, ratingUsed: 1700 })
        ],
        { snapshotType: 'starting' }
      ),
      {
        name: 'IRT Demo',
        dateText: '2026-12-19',
        sourceKey: 'chess-results-tnr-999',
        round: 0,
        totalRounds: 6,
        isFinal: false,
        snapshotType: 'starting'
      }
    )
    expect(db.getTournament('t3')).toMatchObject({
      currentRound: 0,
      totalRounds: 6,
      isFinal: false,
      playersCount: 2
    })
    expect(db.getTournamentPlayers('t3')).toHaveLength(2)
    expect(db.getTournamentPlayers('t3').every((player) => player.points === null)).toBe(true)
    expect(
      db.getPlayerPairingHistory('fide-a').map((pairing) => ({
        round: pairing.round,
        result: pairing.result
      }))
    ).toEqual([{ round: 4, result: '*' }])
  })
})
