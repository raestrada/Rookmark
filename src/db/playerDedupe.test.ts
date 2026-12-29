import path from 'node:path'
import initSqlJs from 'sql.js'
import { describe, expect, it, vi } from 'vitest'
import { RookmarkDatabase } from './database'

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
  `)
  raw.run(`INSERT INTO tournaments(id,name,imported_at,players_count) VALUES ('t1','Test Open','2026-01-01',3)`)
  raw.run(`INSERT INTO players VALUES ('fide-100','100','Doe, Jane','doe jane','CHI','WFM','F',2010,'Club A')`)
  raw.run(`INSERT INTO players VALUES ('local-x',NULL,'Jane Doe','jane doe','CHI',NULL,NULL,NULL,'Club A')`)
  raw.run(`INSERT INTO players VALUES ('fide-100b','100','Doe, Jane A.','doe jane a','CHI',NULL,NULL,2010,NULL)`)
  raw.run(`INSERT INTO players VALUES ('local-y',NULL,'Jane Doe','jane doe','ARG',NULL,NULL,NULL,NULL)`)
  raw.run(`INSERT INTO players VALUES ('local-z',NULL,'Other Player','other player','CHI',NULL,NULL,NULL,NULL)`)
  raw.run(`INSERT INTO follows VALUES ('fide-100','note','2026-01-01')`)
  raw.run(`INSERT INTO settings VALUES ('primary_favorite_player_id','fide-100')`)
  raw.run(`INSERT INTO settings VALUES ('player_fide:fide-100','{"fideId":"100","standard":1800}')`)
  raw.run(`INSERT INTO settings VALUES ('player_fide:local-x','{"fideId":"100","standard":1700}')`)
  raw.run(`INSERT INTO settings VALUES ('player_handles:local-x','{"lichessUser":"jane"}')`)
  for (const game of ['g1', 'g2']) raw.run(`INSERT INTO game_player_links VALUES ('${game}','fide-100','2026-01-01')`)
  raw.run(`INSERT INTO game_player_links VALUES ('g3','local-x','2026-01-01')`)
  raw.run(`INSERT INTO game_player_links VALUES ('g4','fide-100b','2026-01-01')`)
  raw.run(`INSERT INTO tournament_players VALUES ('t1','fide-100',1,1800,1800,NULL,5,1800,1,16,NULL,NULL)`)
  raw.run(`INSERT INTO tournament_players VALUES ('t1','local-x',NULL,NULL,NULL,NULL,7,NULL,NULL,NULL,NULL,NULL)`)
  raw.run(`INSERT INTO tournament_players VALUES ('t1','local-y',NULL,NULL,NULL,NULL,4,NULL,NULL,NULL,NULL,NULL)`)
  raw.run(
    `INSERT INTO player_clubs VALUES ('fide-100','Club A','club a','2025-01-01','2025-06-01','t1','2025-06-01',3)`
  )
  raw.run(`INSERT INTO player_clubs VALUES ('local-x','Club A','club a','2024-01-01','2025-07-01','t1','2025-07-01',2)`)
  return RookmarkDatabase.fromSqlJsDatabase(raw)
}

describe('player deduplication', () => {
  it('previews and merges safe duplicates without touching different federations', async () => {
    const db = await createDb()
    const preview = await db.previewPlayerDuplicates()
    expect(preview.groups).toHaveLength(1)
    expect(preview.duplicatesRemoved).toBe(2)
    expect(preview.playersBefore).toBe(5)
    expect(preview.playersAfter).toBe(3)
    expect(preview.groups[0].keeperId).toBe('fide-100')
    expect(preview.groups[0].duplicates.map((p) => p.id).sort()).toEqual(['fide-100b', 'local-x'])

    const result = await db.dedupePlayers()
    expect(result.playersRemoved).toBe(2)
    expect(result.playersAfter).toBe(3)

    const remaining = (db as any).db
      .exec(`SELECT id FROM players ORDER BY id`)[0]
      .values.map((row: unknown[]) => String(row[0]))
    expect(remaining).toEqual(['fide-100', 'local-y', 'local-z'])
    expect(db.gameIdsForPlayer('fide-100').size).toBe(4)
    expect(db.getSetting('player_handles:fide-100')).toContain('jane')
    expect(db.getSetting('player_handles:local-x')).toBeNull()
    expect(db.getSetting('player_fide:local-x')).toBeNull()
    expect(db.getSetting('player_fide:fide-100')).toContain('1800')

    const tournament = db.getTournament('t1')
    expect(tournament?.playersCount).toBe(2)
    const club = (db as any).db.exec(
      `SELECT observations FROM player_clubs WHERE player_id='fide-100' AND normalized_club='club a'`
    )[0]?.values?.[0]?.[0]
    expect(club).toBe(5)
  })

  it('merges decorated names and short FIDE ids into the real FIDE identity', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`INSERT INTO tournaments(id,name,imported_at,players_count) VALUES ('t2','Second Open','2026-02-01',8)`)
    raw.run(`
      INSERT INTO players VALUES
        ('fide-real','3406342','PEREZ GORMAZ Matias (DrEstranged)','perez gormaz matias drestranged','CHI','IM','M',NULL,'Club A'),
        ('fide-short','2383','PEREZ GORMAZ, Matias','perez gormaz matias','CHI','IM','M',NULL,NULL),
        ('local-im',NULL,'Perez Gormaz, Matias IM','perez gormaz matias im','CHI',NULL,'M',NULL,NULL),
        ('local-name',NULL,'Perez Gormaz Matias','perez gormaz matias','CHI','IM','M',NULL,'Club A'),
        ('local-m',NULL,'PEREZ GORMAZ Matias M','perez gormaz matias m','CHI',NULL,'M',NULL,NULL),
        ('local-son',NULL,'Perez Gormaz, Matias (Hijo)','perez gormaz matias hijo','CHI','IM','M',NULL,NULL)
    `)
    raw.run(`
      INSERT INTO tournament_players(tournament_id, player_id, rank, rating_used, points) VALUES
        ('t2','fide-real',1,2409,7.5),
        ('t2','local-m',1,2409,7.5)
    `)

    const preview = await db.previewPlayerDuplicates()
    const group = preview.groups.find((entry) =>
      [entry.keeperName, ...entry.duplicates.map((duplicate) => duplicate.name)].some(
        (name) => name.includes('PEREZ GORMAZ') || name.includes('Perez Gormaz')
      )
    )
    expect(group).toBeDefined()
    expect(group?.keeperId).toBe('fide-real')
    expect(group?.duplicates.map((duplicate) => duplicate.id).sort()).toEqual([
      'fide-short',
      'local-im',
      'local-m',
      'local-name'
    ])
    expect(group?.duplicates.map((duplicate) => duplicate.id)).not.toContain('local-son')

    const result = await db.dedupePlayers()
    expect(result.playersRemoved).toBeGreaterThanOrEqual(4)
    expect(db.getPlayerRecord('fide-real')?.name).toContain('PEREZ GORMAZ')
    expect((db as any).db.exec(`SELECT 1 FROM players WHERE id='fide-short'`)).toHaveLength(0)
    expect((db as any).db.exec(`SELECT 1 FROM players WHERE id='local-son'`)).toHaveLength(1)
  })

  it('does not merge two different strong FIDE identities with the same name', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`
      INSERT INTO players VALUES
        ('fide-a','3400001','PEREZ GORMAZ, Matias','perez gormaz matias','CHI','IM','M',NULL,NULL),
        ('fide-b','3400002','PEREZ GORMAZ Matias','perez gormaz matias','CHI','IM','M',NULL,NULL)
    `)

    const preview = await db.previewPlayerDuplicates()
    const names = preview.groups.flatMap((group) => [
      group.keeperName,
      ...group.duplicates.map((duplicate) => duplicate.name)
    ])
    expect(names.filter((name) => name.includes('PEREZ GORMAZ'))).toHaveLength(0)
  })
})

describe('club deduplication', () => {
  it('merges safe name variants and preserves history and cards', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`
      INSERT INTO players VALUES
        ('club-1',NULL,'Player One','player one','CHI',NULL,NULL,NULL,'Club De Ajedrez Chile'),
        ('club-2',NULL,'Player Two','player two','CHI',NULL,NULL,NULL,'Club Chile'),
        ('club-3',NULL,'Player Three','player three','CHI',NULL,NULL,NULL,'chile'),
        ('club-4',NULL,'Player Four','player four','CHI',NULL,NULL,NULL,'Club De Ajedrez Chiloe'),
        ('club-5',NULL,'Player Five','player five','CHI',NULL,NULL,NULL,'Club Ajedrez Chile'),
        ('club-6',NULL,'Player Six','player six','CHI',NULL,NULL,NULL,'San Antonio'),
        ('club-7',NULL,'Player Seven','player seven','CHI',NULL,NULL,NULL,'Club San Antonio'),
        ('club-shared',NULL,'Player Shared','player shared','CHI',NULL,NULL,NULL,'Club Chile')
    `)
    raw.run(`
      INSERT INTO player_clubs(player_id, club, normalized_club, first_seen, last_seen, observations) VALUES
        ('club-1','Club De Ajedrez Chile','club de ajedrez chile','2020-01-01','2026-06-01',2),
        ('club-2','Club Chile','club chile','2021-01-01','2026-05-01',1),
        ('club-3','chile','chile','2021-02-01','2026-04-01',1),
        ('club-4','Club De Ajedrez Chiloe','club de ajedrez chiloe','2021-03-01','2026-03-01',1),
        ('club-5','Club Ajedrez Chile','club ajedrez chile','2021-04-01','2026-02-01',1),
        ('club-6','San Antonio','san antonio','2021-05-01','2026-01-01',1),
        ('club-7','Club San Antonio','club san antonio','2021-06-01','2026-01-01',1),
        ('club-shared','Club De Ajedrez Chile','club de ajedrez chile','2019-01-01','2025-01-01',4),
        ('club-shared','chile','chile','2024-01-01','2024-12-01',1),
        ('club-shared','Club Chile','club chile','2025-02-01','2026-07-01',2)
    `)

    const preview = await db.previewClubDuplicates()
    const chileGroup = preview.groups.find((group) => group.keeperName.includes('Chile'))
    expect(chileGroup).toBeDefined()
    const names = [chileGroup!.keeperName, ...chileGroup!.variants.map((variant) => variant.name)]
    expect(names.sort()).toEqual(['Club Ajedrez Chile', 'Club Chile', 'Club De Ajedrez Chile', 'chile'])
    expect(names).not.toContain('Club De Ajedrez Chiloe')
    expect(names).not.toContain('San Antonio')
    expect(names).not.toContain('Club San Antonio')
    expect(preview.clubsRemoved).toBeGreaterThanOrEqual(3)

    const result = await db.dedupeClubs()
    expect(result.clubsRemoved).toBe(preview.clubsRemoved)
    expect(result.clubsAfter).toBe(preview.clubsAfter)
    const repeated = await db.previewClubDuplicates()
    expect(repeated.groups).toHaveLength(0)

    const sharedClub = (db as any).db.exec(
      `SELECT club, observations FROM player_clubs WHERE player_id='club-shared'`
    )[0]?.values?.[0]
    expect(String(sharedClub?.[0])).toContain('Chile')
    expect(Number(sharedClub?.[1])).toBe(7)

    const playerClub = (db as any).db.exec(`SELECT club FROM players WHERE id='club-3'`)[0]?.values?.[0]?.[0]
    expect(String(playerClub)).toContain('Chile')
    const summaries = db.listClubSummaries()
    const merged = summaries.find((club) => club.name.includes('Chile') && club.country === 'CHI')
    expect(merged?.playerCount).toBeGreaterThanOrEqual(4)
  })
})

describe('FIDE aliases after dedupe', () => {
  it('keeps old short IDs pointing to the merged player on later imports', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`
      INSERT INTO players VALUES
        ('fide-real','3407128','SALINAS HERRERA, Pablo','salinas herrera pablo','CHI','IM','M',NULL,NULL),
        ('fide-short','2447','SALINAS HERRERA, Pablo Patricio','salinas herrera pablo patricio','CHI','IM','M',NULL,NULL)
    `)

    const preview = await db.previewPlayerDuplicates()
    const salinas = preview.groups.find((group) =>
      [group.keeperName, ...group.duplicates.map((duplicate) => duplicate.name)].some((name) =>
        name.includes('SALINAS HERRERA')
      )
    )
    expect(salinas?.keeperId).toBe('fide-real')
    expect(salinas?.duplicates.map((duplicate) => duplicate.id)).toContain('fide-short')

    await db.dedupePlayers()
    const alias = raw.exec(`SELECT fide_id, player_id FROM player_fide_aliases WHERE fide_id = '2447'`)[0]?.values?.[0]
    expect(alias).toEqual(['2447', 'fide-real'])

    const ensured = await db.ensureFidePlayer({
      fideId: '2447',
      name: 'SALINAS HERRERA, Pablo Patricio',
      federation: 'CHI'
    })
    expect(ensured).toBe('fide-real')

    const before = Number(raw.exec(`SELECT COUNT(*) FROM players`)[0]?.values?.[0]?.[0])
    await db.importTournament(
      {
        name: 'Alias import test',
        federation: 'CHI',
        sheetNames: [],
        warnings: [],
        players: [
          {
            name: 'SALINAS HERRERA, Pablo Patricio',
            fideId: '2447',
            federation: 'CHI',
            title: 'IM',
            sex: null,
            birthYear: null,
            club: null,
            rank: 1,
            ratingUsed: 2500,
            fideRating: 2500,
            nationalRating: null,
            points: 1,
            performance: null,
            board: 1,
            raw: {}
          }
        ]
      },
      { name: 'Alias import test', dateText: '2026-01-01' }
    )
    const after = Number(raw.exec(`SELECT COUNT(*) FROM players`)[0]?.values?.[0]?.[0])
    expect(after).toBe(before)
    const importedPlayer = raw.exec(
      `SELECT player_id FROM tournament_players tp
       JOIN tournaments t ON t.id = tp.tournament_id
       WHERE t.name = 'Alias import test'`
    )[0]?.values?.[0]?.[0]
    expect(importedPlayer).toBe('fide-real')
  })
})

describe('game auto-linking', () => {
  it('links by FIDE tag, exact name and avoids ambiguous names', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`
      INSERT INTO players VALUES
        ('p-magnus','1503014','Carlsen, Magnus','carlsen magnus','NOR','GM','M',1990,NULL),
        ('p-matias','3406342','PEREZ GORMAZ Matias','perez gormaz matias','CHI','IM','M',1993,NULL),
        ('p-juan-a',NULL,'Juan Perez','juan perez','CHI',NULL,'M',2000,NULL),
        ('p-juan-b',NULL,'Juan Perez','juan perez','ARG',NULL,'M',1991,NULL)
    `)
    raw.run(`
      INSERT INTO games(id, tournament_id, white, black, result, pgn, source, identity_key, time_control, imported_at) VALUES
        ('g-auto-1', NULL, 'Magnus Carlsen', 'PEREZ GORMAZ Matias', '1-0', '1. e4 e5 1-0', 'pgn', 'auto-1', 'standard', '2026-01-01T00:00:00Z'),
        ('g-auto-2', NULL, 'White Name', 'Black Name', '0-1', '[WhiteFideId "3406342"]\n[BlackFideId "1503014"]\n1. d4 d5 0-1', 'pgn', 'auto-2', 'standard', '2026-01-02T00:00:00Z'),
        ('g-auto-3', NULL, 'Juan Perez', 'Unknown Player', '1/2-1/2', '1. c4 c5 1/2-1/2', 'pgn', 'auto-3', 'standard', '2026-01-03T00:00:00Z')
    `)
    raw.run(`DELETE FROM game_player_links WHERE game_id NOT IN (SELECT id FROM games)`)

    const result = await db.autoLinkGames()
    expect(result.gamesChecked).toBe(3)
    expect(result.gamesLinked).toBe(2)
    expect(result.linksAdded).toBe(4)
    expect(result.ambiguousSides).toBe(1)
    expect(result.unlinkedAfter).toBe(1)
    expect([...db.linkedPlayerIds('g-auto-1')].sort()).toEqual(['p-magnus', 'p-matias'])
    expect([...db.linkedPlayerIds('g-auto-2')].sort()).toEqual(['p-magnus', 'p-matias'])
    expect(db.linkedPlayerIds('g-auto-3').size).toBe(0)
    expect(db.countLinkedGames()).toBe(2)
    expect(db.allLinkedGameIds().size).toBe(2)
    expect(db.gamesForLinkedPlayers(20)).toHaveLength(2)

    raw.run(
      `INSERT INTO games(id, tournament_id, white, black, result, pgn, source, identity_key, time_control, imported_at)
       VALUES ('g-partial', NULL, 'Magnus Carlsen', 'Other', '1-0', '1. e4 e5 1-0', 'pgn', 'partial', 'standard', '2026-01-06T00:00:00Z')`
    )
    raw.run(
      `INSERT INTO game_player_links(game_id, player_id, created_at) VALUES ('g-partial', 'p-magnus', '2026-01-06T00:00:00Z')`
    )
    expect(db.countPartiallyLinkedGames()).toBe(1)
    expect(db.partiallyLinkedGameIds().has('g-partial')).toBe(true)
  })

  it('assigns a missing FIDE ID from the PGN tags of an existing player', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`
      INSERT INTO players VALUES
        ('p-no-fide',NULL,'No Fide Player','no fide player','CHI',NULL,'M',NULL,NULL)
    `)
    raw.run(`
      INSERT INTO games(id, tournament_id, white, black, result, pgn, source, identity_key, time_control, imported_at) VALUES
        ('g-fide-fill', NULL, 'No Fide Player', 'Someone Else', '1-0', '[WhiteFideId "7654321"]\n1. e4 e5 1-0', 'pgn', 'fide-fill', 'standard', '2026-01-06T00:00:00Z')
    `)

    const result = await db.autoLinkGames()
    expect(result.fideIdsAssigned).toBe(1)
    const row = raw.exec(`SELECT fide_id FROM players WHERE id='p-no-fide'`)[0]?.values?.[0]?.[0]
    expect(row).toBe('7654321')
  })

  it('can create missing FIDE players from PGN tags when explicitly asked', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`
      INSERT INTO games(id, tournament_id, white, black, result, pgn, source, identity_key, time_control, imported_at) VALUES
        ('g-new-player', NULL, 'New Player', 'Nobody', '1-0', '[WhiteFideId "9999999"]\n1. e4 e5 1-0', 'pgn', 'new-player', 'standard', '2026-01-04T00:00:00Z'),
        ('g-new-name', NULL, 'Brand New Player', 'Nobody', '1-0', '1. d4 d5 1-0', 'pgn', 'new-name', 'standard', '2026-01-05T00:00:00Z')
    `)

    const result = await db.autoLinkGames({ createMissingPlayers: true })
    expect(result.playersCreated).toBe(2)
    expect(result.linksAdded).toBe(2)
    const created = raw.exec(`SELECT id, fide_id, name FROM players WHERE fide_id = '9999999'`)[0]?.values?.[0]
    expect(created).toBeDefined()
    expect([...db.linkedPlayerIds('g-new-player')]).toEqual([String(created?.[0])])
    const nameCreated = raw.exec(`SELECT id FROM players WHERE normalized_name = 'brand new player'`)[0]?.values?.[0]
    expect(nameCreated).toBeDefined()
    expect([...db.linkedPlayerIds('g-new-name')]).toEqual([String(nameCreated?.[0])])
  })
})

describe('FIDE birth year sync', () => {
  it('fills birth years, merges cached profiles and backfills tournament ages', async () => {
    const db = await createDb()
    const raw = (db as any).db as import('sql.js').Database
    raw.run(`
      INSERT INTO players VALUES
        ('fide-bulk','3406342','PEREZ GORMAZ, Matias','perez gormaz matias','CHI','IM','M',NULL,NULL)
    `)
    raw.run(`
      INSERT INTO tournament_players(tournament_id, player_id, rank, rating_used, points, age)
      VALUES ('t1','fide-bulk',1,2400,7,NULL)
    `)
    raw.run(`
      INSERT INTO settings(key, value) VALUES
        ('player_fide:fide-bulk', '{"fideId":"3406342","name":null,"birthYear":null,"standard":2354,"rapid":null,"blitz":null,"updatedAt":"2026-01-01T00:00:00.000Z"}')
    `)

    const originalFetch = global.fetch
    global.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            players: [
              {
                fideId: '3406342',
                name: 'Perez Gormaz, Matias',
                federation: 'CHI',
                title: 'IM',
                birthYear: 1993,
                standard: 2354,
                rapid: 2346,
                blitz: 2325,
                updatedAt: '2026-12-01T00:00:00.000Z'
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    ) as unknown as typeof fetch

    try {
      const result = await db.syncFideBirthYears()
      expect(result.updated).toBe(1)
      expect(result.remaining).toBe(0)

      const player = raw.exec(`SELECT birth_year, title, federation FROM players WHERE id='fide-bulk'`)[0]?.values?.[0]
      expect(player).toEqual([1993, 'IM', 'CHI'])

      const age = raw.exec(`SELECT age FROM tournament_players WHERE player_id='fide-bulk'`)[0]?.values?.[0]?.[0]
      expect(age).toBe(new Date().getFullYear() - 1993)

      const setting = JSON.parse(
        String(raw.exec(`SELECT value FROM settings WHERE key='player_fide:fide-bulk'`)[0]?.values?.[0]?.[0])
      ) as { birthYear: number; standard: number; rapid: number }
      expect(setting.birthYear).toBe(1993)
      expect(setting.standard).toBe(2354)
      expect(setting.rapid).toBe(2346)
    } finally {
      global.fetch = originalFetch
    }
  })
})
