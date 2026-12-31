import path from 'node:path'
import initSqlJs from 'sql.js'
import { describe, expect, it, vi } from 'vitest'
import { RookmarkDatabase, validateReadOnlySql } from '../db/database'
import type { StockfishEngine } from '../engine/stockfish'
import { sanitizeRichHtmlWithSvg } from './aiCoach'
import { executeAssistantToolCall } from './assistantTools'
import {
  buildSqlAssistantSystemPrompt,
  compactHistoryContent,
  ensureNonEmptyAssistantHtml,
  runSqlAssistantTurn
} from './sqlAssistant'

describe('validateReadOnlySql', () => {
  it('includes the shared dual-engine methodology guide in the SQL chat system prompt', () => {
    const es = buildSqlAssistantSystemPrompt(true)
    const en = buildSqlAssistantSystemPrompt(false)
    expect(es).toContain('Trim85')
    expect(es).toContain('Maia-3')
    expect(es).toContain('saturatedTop')
    expect(en).toContain('Trim85')
    expect(en).toContain('V_prac^sym')
    expect(en).toContain('Kalman')
  })

  it('allows single SELECT and WITH CTE queries (even with leading comments or trailing semicolon)', () => {
    expect(validateReadOnlySql('  -- comment\nSELECT * FROM players LIMIT 10;  ')).toBe(
      'SELECT * FROM players LIMIT 10'
    )
    expect(
      validateReadOnlySql("WITH cte AS (SELECT id FROM games WHERE white LIKE '%Delete%') SELECT * FROM cte")
    ).toContain('WITH cte AS')
  })

  it('blocks writes, DDL, PRAGMA, and multi-statement queries', () => {
    expect(() => validateReadOnlySql('DELETE FROM games')).toThrow()
    expect(() => validateReadOnlySql('DROP TABLE players')).toThrow()
    expect(() => validateReadOnlySql('INSERT INTO follows VALUES ("a","","")')).toThrow()
    expect(() => validateReadOnlySql('UPDATE players SET name = "x"')).toThrow()
    expect(() => validateReadOnlySql('PRAGMA table_info(players)')).toThrow()
    expect(() => validateReadOnlySql('SELECT 1; DROP TABLE games')).toThrow()
    expect(() => validateReadOnlySql('   ')).toThrow()
  })
})

describe('RookmarkDatabase.executeReadOnlySql + analytics views', () => {
  it('queries v_followed_players, v_game_metrics, and v_tournament_results cleanly', async () => {
    const SQL = await initSqlJs({
      locateFile: (file) => path.join(process.cwd(), 'node_modules/sql.js/dist', file)
    })
    const raw = new SQL.Database()
    raw.run(`
      CREATE TABLE tournaments (id TEXT PRIMARY KEY, name TEXT NOT NULL, source_url TEXT, federation TEXT, date_text TEXT, year INTEGER, imported_at TEXT NOT NULL, filename TEXT, players_count INTEGER NOT NULL DEFAULT 0, is_demo INTEGER NOT NULL DEFAULT 0, current_round INTEGER, total_rounds INTEGER, is_final INTEGER NOT NULL DEFAULT 0, last_source_update TEXT, source_key TEXT);
      CREATE TABLE players (id TEXT PRIMARY KEY, fide_id TEXT, name TEXT NOT NULL, normalized_name TEXT NOT NULL, federation TEXT, title TEXT, sex TEXT, birth_year INTEGER, club TEXT);
      CREATE TABLE tournament_players (tournament_id TEXT NOT NULL, player_id TEXT NOT NULL, rank INTEGER, rating_used INTEGER, fide_rating INTEGER, national_rating INTEGER, points REAL, performance INTEGER, board INTEGER, age INTEGER, raw_json TEXT, snapshot_round INTEGER, PRIMARY KEY (tournament_id, player_id));
      CREATE TABLE tournament_snapshots (id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL, round INTEGER, is_final INTEGER NOT NULL DEFAULT 0, snapshot_type TEXT, last_source_update TEXT, filename TEXT, players_count INTEGER NOT NULL DEFAULT 0, imported_at TEXT NOT NULL);
      CREATE TABLE games (id TEXT PRIMARY KEY, tournament_id TEXT, white TEXT NOT NULL, black TEXT NOT NULL, event TEXT, site TEXT, date TEXT, result TEXT NOT NULL, round TEXT, pgn TEXT NOT NULL, source TEXT NOT NULL, lichess_id TEXT, lichess_url TEXT, identity_key TEXT, time_control TEXT NOT NULL DEFAULT 'standard', imported_at TEXT NOT NULL);
      CREATE TABLE game_analyses (game_id TEXT PRIMARY KEY, depth INTEGER NOT NULL, analysis_json TEXT NOT NULL, analyzed_at TEXT NOT NULL);
      CREATE TABLE game_player_links (game_id TEXT NOT NULL, player_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (game_id, player_id));
      CREATE TABLE follows (player_id TEXT PRIMARY KEY, note TEXT, created_at TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE saved_filters (id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
    `)

    raw.run(
      `INSERT INTO players VALUES ('p1', '12345678', 'Rivera, Alex', 'rivera alex', 'CHI', NULL, 'F', 2016, 'Club')`
    )
    raw.run(`INSERT INTO follows VALUES ('p1', NULL, '2026-01-01')`)
    raw.run(
      `INSERT INTO settings VALUES ('player_fide:p1', '{"fideId":"12345678","standard":1450,"rapid":1430,"blitz":1310}')`
    )
    raw.run(
      `INSERT INTO tournaments VALUES ('t1', 'Torneo Demo', NULL, 'CHI', '2026-11-01', 2026, '2026-11-01', NULL, 30, 0, 9, 9, 1, NULL, NULL)`
    )
    raw.run(`INSERT INTO tournament_players VALUES ('t1', 'p1', 4, 1450, 1450, NULL, 6.5, 1520, NULL, 10, NULL, NULL)`)
    raw.run(
      `INSERT INTO games VALUES ('g1', 't1', 'Rivera, Alex', 'Rival', 'Sudamericano', 'Montevideo', '2026.11.01', '1-0', '1', '1. e4 e5 1-0', 'pgn', NULL, NULL, 'k1', 'standard', '2026-11-01')`
    )
    raw.run(
      `INSERT INTO game_analyses VALUES ('g1', 12, '{"whiteAccuracy":82.4,"blackAccuracy":71.2,"whiteAcpl":65,"blackAcpl":140,"whiteBlunders":1,"blackBlunders":3,"opening":{"eco":"C50","name":"Italian Game"},"reachedPhase":"endgame","style":{"white":{"brilliantMoves":1},"black":{"brilliantMoves":0}},"moves":[1,2,3,4,5,6,7,8,9,10]}', '2026-11-01')`
    )
    raw.run(`INSERT INTO game_player_links VALUES ('g1', 'p1', '2026-11-01')`)

    const db = RookmarkDatabase.fromSqlJsDatabase(raw)

    const pRes = db.executeReadOnlySql('SELECT name, fide_std, tournaments_count, games_count FROM v_followed_players')
    expect(pRes.rows).toEqual([{ name: 'Rivera, Alex', fide_std: 1450, tournaments_count: 1, games_count: 1 }])

    const gRes = db.executeReadOnlySql(
      'SELECT white_acc, white_acpl, white_brilliant, opening_eco, plies FROM v_game_metrics WHERE game_id = "g1"'
    )
    expect(gRes.rows).toEqual([{ white_acc: 82.4, white_acpl: 65, white_brilliant: 1, opening_eco: 'C50', plies: 10 }])

    const tRes = db.executeReadOnlySql('SELECT tournament_name, rank, points, is_followed FROM v_tournament_results')
    expect(tRes.rows).toEqual([{ tournament_name: 'Torneo Demo', rank: 4, points: 6.5, is_followed: 1 }])
  })
})

describe('sanitizeRichHtmlWithSvg', () => {
  it('keeps pure inline SVG charts while stripping script, foreignObject, use, and event handlers', () => {
    const dirty = `
      <div>
        <h3>Ranking</h3>
        <svg viewBox="0 0 400 120" role="img" onload="alert(1)">
          <rect x="10" y="20" width="120" height="24" fill="#2e9d68" onclick="evil()" />
          <text x="140" y="36" fill="currentColor">Alex</text>
          <foreignObject><div>bad</div></foreignObject>
          <use href="#x" />
          <script>alert(2)</script>
        </svg>
      </div>
    `
    const clean = sanitizeRichHtmlWithSvg(dirty)
    expect(clean).toContain('<svg')
    expect(clean).toContain('<rect')
    expect(clean).toContain('Alex')
    expect(clean).not.toContain('script')
    expect(clean).not.toContain('foreignObject')
    expect(clean).not.toContain('foreignobject')
    expect(clean).not.toContain('<use')
    expect(clean).not.toContain('onload')
    expect(clean).not.toContain('onclick')
  })
})

describe('ensureNonEmptyAssistantHtml', () => {
  it('falls back to escaped paragraph HTML when sanitizedHtml is empty but rawContent has plain text', () => {
    const html = ensureNonEmptyAssistantHtml({
      sanitizedHtml: '',
      rawContent: 'Alex <Sub-10> tuvo 6.5 puntos.\n\nSegunda línea.\n<suggestions>["Otra?"]</suggestions>',
      queries: [],
      isEs: true
    })
    expect(html).toContain('<p>Alex &lt;Sub-10&gt; tuvo 6.5 puntos.</p>')
    expect(html).toContain('<p>Segunda línea.</p>')
    expect(html).not.toContain('Otra?')
  })

  it('builds a non-empty diagnostic summary when SQL queries ran but the model returned empty text', () => {
    const html = ensureNonEmptyAssistantHtml({
      sanitizedHtml: '',
      rawContent: '',
      queries: [
        { sql: 'SELECT * FROM players', rowCount: 12, truncated: false },
        { sql: 'SELECT * FROM bad_table', rowCount: 0, truncated: false, error: 'no such table: bad_table' }
      ],
      isEs: true
    })
    expect(html).toContain('Se ejecutaron <strong>2</strong> consulta(s)/herramienta(s)')
    expect(html).toContain('12 resultados')
    expect(html).toContain('no such table: bad_table')
  })

  it('renders an HTML table preview when SQL returned rows but prose was empty', () => {
    const html = ensureNonEmptyAssistantHtml({
      sanitizedHtml: '',
      rawContent: '',
      queries: [{ toolName: 'run_sql', sql: 'SELECT name FROM players', rowCount: 1, truncated: false }],
      lastSqlPreview: {
        sql: 'SELECT name, fide_std FROM v_followed_players',
        columns: ['name', 'fide_std'],
        rows: [{ name: 'Rivera, Alex', fide_std: 1450 }]
      },
      isEs: true
    })
    expect(html).toContain('<table>')
    expect(html).toContain('Rivera, Alex')
    expect(html).toContain('1450')
  })

  it('never returns empty HTML even when zero tools ran and model returned blank content', () => {
    const html = ensureNonEmptyAssistantHtml({
      sanitizedHtml: '',
      rawContent: '',
      queries: [],
      isEs: true
    })
    expect(html.trim().length).toBeGreaterThan(20)
  })
})

async function buildSampleDb(): Promise<RookmarkDatabase> {
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(process.cwd(), 'node_modules/sql.js/dist', file)
  })
  const raw = new SQL.Database()
  raw.run(`
    CREATE TABLE tournaments (id TEXT PRIMARY KEY, name TEXT NOT NULL, source_url TEXT, federation TEXT, date_text TEXT, year INTEGER, imported_at TEXT NOT NULL, filename TEXT, players_count INTEGER NOT NULL DEFAULT 0, is_demo INTEGER NOT NULL DEFAULT 0, current_round INTEGER, total_rounds INTEGER, is_final INTEGER NOT NULL DEFAULT 0, last_source_update TEXT, source_key TEXT);
    CREATE TABLE players (id TEXT PRIMARY KEY, fide_id TEXT, name TEXT NOT NULL, normalized_name TEXT NOT NULL, federation TEXT, title TEXT, sex TEXT, birth_year INTEGER, club TEXT);
    CREATE TABLE tournament_players (tournament_id TEXT NOT NULL, player_id TEXT NOT NULL, rank INTEGER, rating_used INTEGER, fide_rating INTEGER, national_rating INTEGER, points REAL, performance INTEGER, board INTEGER, age INTEGER, raw_json TEXT, snapshot_round INTEGER, PRIMARY KEY (tournament_id, player_id));
    CREATE TABLE tournament_snapshots (id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL, round INTEGER, is_final INTEGER NOT NULL DEFAULT 0, snapshot_type TEXT, last_source_update TEXT, filename TEXT, players_count INTEGER NOT NULL DEFAULT 0, imported_at TEXT NOT NULL);
    CREATE TABLE games (id TEXT PRIMARY KEY, tournament_id TEXT, white TEXT NOT NULL, black TEXT NOT NULL, event TEXT, site TEXT, date TEXT, result TEXT NOT NULL, round TEXT, pgn TEXT NOT NULL, source TEXT NOT NULL, lichess_id TEXT, lichess_url TEXT, identity_key TEXT, time_control TEXT NOT NULL DEFAULT 'standard', imported_at TEXT NOT NULL);
    CREATE TABLE game_analyses (game_id TEXT PRIMARY KEY, depth INTEGER NOT NULL, analysis_json TEXT NOT NULL, analyzed_at TEXT NOT NULL);
    CREATE TABLE game_player_links (game_id TEXT NOT NULL, player_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (game_id, player_id));
    CREATE TABLE follows (player_id TEXT PRIMARY KEY, note TEXT, created_at TEXT NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE saved_filters (id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
  `)
  raw.run(
    `INSERT INTO players VALUES ('p1', '12345678', 'Rivera, Alex', 'rivera alex', 'CHI', NULL, 'F', 2016, 'Club')`
  )
  raw.run(`INSERT INTO follows VALUES ('p1', NULL, '2026-01-01')`)
  raw.run(
    `INSERT INTO settings VALUES ('player_fide:p1', '{"fideId":"12345678","standard":1450,"rapid":1430,"blitz":1310}')`
  )
  raw.run(
    `INSERT INTO tournaments VALUES ('t1', 'Torneo Demo', NULL, 'CHI', '2026-11-01', 2026, '2026-11-01', NULL, 30, 0, 9, 9, 1, NULL, NULL)`
  )
  raw.run(`INSERT INTO tournament_players VALUES ('t1', 'p1', 4, 1450, 1450, NULL, 6.5, 1520, NULL, 10, NULL, NULL)`)
  raw.run(
    `INSERT INTO games VALUES ('g1', 't1', 'Rivera, Alex', 'Rival', 'Sudamericano', 'Montevideo', '2026.11.01', '1-0', '1', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O 1-0', 'pgn', NULL, NULL, 'k1', 'standard', '2026-11-01')`
  )
  raw.run(`INSERT INTO game_player_links VALUES ('g1', 'p1', '2026-11-01')`)
  return RookmarkDatabase.fromSqlJsDatabase(raw)
}

describe('compactHistoryContent & assistant tools', () => {
  it('strips SVG charts and suggestions tags from prior assistant turns', () => {
    const compacted = compactHistoryContent(
      'assistant',
      '<h3>Resumen</h3><svg viewBox="0 0 640 260"><rect x="0" y="0" width="50" height="10" /></svg><p>Alex lidera.</p><suggestions>["A?"]</suggestions>'
    )
    expect(compacted).toContain('Resumen')
    expect(compacted).toContain('Alex lidera.')
    expect(compacted).not.toContain('<rect')
    expect(compacted).not.toContain('<suggestions>')
  })

  it('executes evaluate_position (Stockfish WASM mock), inspect_game, search_position, and get_player_profile', async () => {
    const db = await buildSampleDb()
    const fakeEngine = {
      evaluate: vi.fn(async () => ({
        depth: 13,
        bestMove: 'f1b5',
        ponder: null,
        lines: [
          { multipv: 1, depth: 13, scoreType: 'cp' as const, score: 38, pv: ['f1b5', 'a7a6'] },
          { multipv: 2, depth: 13, scoreType: 'cp' as const, score: 25, pv: ['f1c4', 'f8c5'] }
        ]
      })),
      stop: vi.fn()
    } as unknown as StockfishEngine

    const evalRes = await executeAssistantToolCall(
      'evaluate_position',
      JSON.stringify({ game_id: 'g1', ply: 4, depth: 13 }),
      { db, isEs: true, getEngine: () => fakeEngine }
    )
    expect(evalRes.log.error).toBeUndefined()
    expect((evalRes.payload as { bestMoveSan: string; evaluation: string }).bestMoveSan).toBe('Bb5')
    expect((evalRes.payload as { topLines: Array<{ sanLine: string[] }> }).topLines[0].sanLine).toEqual(['Bb5', 'a6'])

    const inspectRes = await executeAssistantToolCall('inspect_game', JSON.stringify({ game_id: 'g1' }), {
      db,
      isEs: true,
      getEngine: () => fakeEngine
    })
    expect((inspectRes.payload as { movetext: string; plies: number }).plies).toBe(9)
    expect((inspectRes.payload as { movetext: string }).movetext).toContain('3. Bb5 a6')

    const searchRes = await executeAssistantToolCall(
      'search_position',
      JSON.stringify({ moves: '1. e4 e5 2. Nf3 Nc6' }),
      { db, isEs: true, getEngine: () => fakeEngine }
    )
    expect((searchRes.payload as { totalMatches: number; nextMoves: Array<{ san: string }> }).totalMatches).toBe(1)
    expect((searchRes.payload as { nextMoves: Array<{ san: string }> }).nextMoves[0].san).toBe('Bb5')

    const profileRes = await executeAssistantToolCall('get_player_profile', JSON.stringify({ player: 'Alex' }), {
      db,
      isEs: true,
      getEngine: () => fakeEngine
    })
    const profilePayload = profileRes.payload as {
      player: { fideStandard: number }
      strength: { estimatedElo: number | null; sigma: number | null; source: string | null }
      coaching: { timeWindow: string; isRecencyWeighted: boolean }
    }
    expect(profilePayload.player.fideStandard).toBe(1450)
    expect(profilePayload.strength.estimatedElo).not.toBeNull()
    expect(profilePayload.strength.sigma).not.toBeNull()
    expect(profilePayload.coaching.timeWindow).toBe('weighted')
    expect(profilePayload.coaching.isRecencyWeighted).toBe(true)

    const allWindowRes = await executeAssistantToolCall(
      'get_player_profile',
      JSON.stringify({ player: 'Alex', window: 'all' }),
      { db, isEs: true, getEngine: () => fakeEngine }
    )
    expect(
      (allWindowRes.payload as { coaching: { timeWindow: string; isRecencyWeighted: boolean } }).coaching
    ).toMatchObject({ timeWindow: 'all', isRecencyWeighted: false })
  })

  it('keeps tools declared with tool_choice="none" on final synthesis and handles multi-turn follow-up cleanly', async () => {
    const db = await buildSampleDb()
    const fetchCalls: Array<Record<string, unknown>> = []
    const originalFetch = globalThis.fetch
    let stepCall = 0

    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      fetchCalls.push(parsedBody)
      stepCall += 1
      if (stepCall === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_1',
                      type: 'function',
                      function: {
                        name: 'run_sql',
                        arguments: JSON.stringify({ sql: 'SELECT name FROM v_followed_players' })
                      }
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (stepCall === 2) {
        // Simulate exhausted prose forcing synthesis step
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_2',
                      type: 'function',
                      function: {
                        name: 'inspect_game',
                        arguments: JSON.stringify({ game_id: 'g1' })
                      }
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content:
                  '<h3>Alex Rivera</h3><p>Confirmado tras seguimiento.</p><suggestions>["¿Algo más?"]</suggestions>'
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as typeof fetch

    try {
      const res = await runSqlAssistantTurn({
        apiKey: 'sk-or-v1-test-key-1234567890',
        model: 'google/gemini-2.5-flash',
        db,
        history: [
          { role: 'user', content: 'Primera pregunta' },
          { role: 'assistant', content: '<p>Primera</p><svg viewBox="0 0 10 10"><rect /></svg>' }
        ],
        question: 'Segunda pregunta',
        isEs: true,
        maxSteps: 2
      })

      expect(res.html).toContain('Alex Rivera')
      expect(res.queries).toHaveLength(2)
      expect(fetchCalls).toHaveLength(3)
      // Verify Turn 2 history stripped the prior SVG
      const firstCallMessages = fetchCalls[0].messages as Array<{ content: string }>
      expect(JSON.stringify(firstCallMessages)).not.toContain('<rect />')
      // Verify final synthesis call keeps `tools` defined and sets `tool_choice: 'none'`
      expect(Array.isArray(fetchCalls[2].tools)).toBe(true)
      expect(fetchCalls[2].tool_choice).toBe('none')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('caches game analyses in memory and invalidates on saveGameAnalysis and deleteGame', async () => {
    const db = await buildSampleDb()
    expect(db.getAnalysisCacheSize()).toBe(0)

    const sampleAnalysis = {
      moves: [],
      whiteAccuracy: 88,
      blackAccuracy: 79,
      whiteAcpl: 32,
      blackAcpl: 55,
      whiteBlunders: 0,
      blackBlunders: 1,
      whiteMistakes: 1,
      blackMistakes: 2,
      whiteInaccuracies: 0,
      blackInaccuracies: 1,
      keyMoment: null,
      depth: 12
    }

    await db.saveGameAnalysis('g1', 12, sampleAnalysis)
    expect(db.getAnalysisCacheSize()).toBe(1)
    expect(db.getGameAnalysis('g1')?.analysis.whiteAccuracy).toBe(88)
    expect(db.getGameAnalysesMap(['g1']).get('g1')?.depth).toBe(12)

    await db.deleteGame('g1')
    expect(db.getAnalysisCacheSize()).toBe(0)
    expect(db.getGameAnalysis('g1')).toBeNull()
  })
})
