/**
 * Shared SQLite schema documentation shown to every AI agent that can call
 * the `run_sql` tool. Keeping it in one place avoids the assistant and the
 * coaching panels drifting apart as the schema evolves.
 */
export const ASSISTANT_SCHEMA_DOC = `ESQUEMA SQLITE DISPONIBLE EN ROOKMARK (solo lectura vía \`run_sql\`):
1) VISTAS ANALÍTICAS RECOMENDADAS:
- v_followed_players(player_id, name, federation, title, sex, birth_year, club, fide_id, fide_std, fide_rpd, fide_blz, tournaments_count, games_count)
- v_game_metrics(game_id, white, black, result, date, event, source, time_control, depth, white_acc, black_acc, white_acpl, black_acpl, white_blunders, black_blunders, white_brilliant, black_brilliant, opening_eco, opening_name, reached_phase, plies)
- v_tournament_results(tournament_id, tournament_name, date_text, year, is_final, total_rounds, player_id, player_name, federation, title, birth_year, age, is_followed, rank, rating_used, fide_rating, points, performance)

2) TABLAS BASE:
- tournaments(id, name, source_url, federation, date_text, year, imported_at, players_count, is_demo, current_round, total_rounds, is_final)
- players(id, fide_id, name, normalized_name, federation, title, sex, birth_year, club)
- tournament_players(tournament_id, player_id, rank, rating_used, fide_rating, national_rating, points, performance, board, age)
- games(id, tournament_id, white, black, event, site, date, result, round, source, time_control, lichess_url, imported_at)
- game_analyses(game_id, depth, analysis_json, analyzed_at)
- game_player_links(game_id, player_id, created_at)
- player_fide_aliases(fide_id, player_id)
- follows(player_id, note, created_at)

HERRAMIENTAS DISPONIBLES:
- \`run_sql\`: Consultas SELECT / WITH de solo lectura para rankings, filtros, promedios y cruces entre torneos y partidas. Recuerda filtrar partidas anómalas con \`plies >= 8 AND plies <= 250\` al promediar ACPL/precisión.
- \`get_player_profile\`: Fuerza estimada temporal Kalman (\`elo ± sigma\`, tendencia Elo/año y línea temporal), métricas de motor ponderadas por recencia por defecto (\`window="weighted"\`, o \`"6m"\`/\`"1y"\`/\`"all"\`), deltas de evolución por fase/estilo, arquetipo, aperturas, splits Blancas/Negras y torneos de un jugador seguido.
- \`inspect_game\`: Lee el PGN completo numerado (sin truncamiento) y los momentos críticos Stockfish guardados (\`ply\`, \`fenBefore\`, \`playedSan\`, \`bestMoveSan\`, \`cpLoss\`) de un \`game_id\`.
- \`evaluate_position\`: Ejecuta **Stockfish WASM local** (MultiPV 3) sobre cualquier \`fen\` o sobre \`game_id\` + \`ply\`. Devuelve mejor jugada SAN, evaluación y 3 variantes principales.
- \`analyze_game_stockfish\`: Ejecuta **Stockfish WASM local** sobre una partida completa (\`game_id\`), guarda el análisis en SQLite y devuelve precisión, ACPL y momentos críticos. Úsala cuando una partida aún no esté analizada o se pida análisis de motor.
- \`search_position\`: Busca una posición (\`fen\` o secuencia \`moves\` tipo "1. e4 c5 2. Nf3") en todas las partidas de SQLite y resume próximas jugadas y W/D/L.`

/**
 * Shared dual-engine methodology guide appended to both `buildAssistantToolPolicy`
 * (Coach, Compare, Match Prep, Commentary, Tournament Prediction) and the SQL chat
 * assistant so every AI agent interprets Stockfish × Maia-3 metrics consistently.
 */
export function buildDualEngineMethodologyDoc(isEs: boolean): string {
  if (isEs) {
    return `METODOLOGÍA DUAL DE ROOKMARK (Stockfish × Maia-3):
- **Stockfish — proceso y techo (\`process\`):** usa \`trimmedAcpl85\` (\`Trim85\`), \`blunderTaxCp\`, \`robustAccuracy85\` y \`ceilingSfElo\` (techo \`P85\`) junto al ACPL medio. En jugadores con cola pesada de errores, 1–2 blunders distorsionan la media aritmética y la precisión armónica; esa brecha refleja **fuerza de juego y varianza de cola** (no la edad por sí sola). Revisa \`advantageRate\` vs \`conversionRate\` (\`>= +150 cp\`) y \`blunderAnatomy\` (\`winning >= +150\`, \`equal -120..+149\`, \`losing < -120\`).
- **Maia-3 — lente humano (\`humanLens\`):** modelo humano entrenado en Lichess Blitz (cacheado dentro de \`game_analyses.analysis_json\`). Si \`saturatedTop=true\` (\`maiaBlitzElo >= 2360\`, habitual en \`1800+\` OTB clásico), **NO** interpretes el Elo Maia como techo real: dilo explícitamente y apóyate en \`ceilingSfElo\` y etiquetas de jugada.
- **Etiquetas de jugada:** \`mature\` (aprobada por Stockfish y mucho más común en 2450 que en 1200), \`creative\` (sana pero rara en 1200) y \`venom\` (\`V_prac^sym\`: veneno práctico simétrico por par de Elo dentro de un corredor seguro de Stockfish).
- **Predicción de torneos (v0.35.3+):** la simulación suiza Monte Carlo reconstruye en vivo los pareos reales, colores y base de Buchholz desde \`tournament_pairings\`, usa fuerza temporal **Kalman** cuando hay historial y separa ruido de torneo/partida (\`0.65σ / 0.75σ\`).
- **Sparring y entrenamiento:** no bases diagnósticos principales en arquetipos heurísticos ni tasas \`Book24\`; prioriza datos de proceso, \`humanLens\`, repertorio real y Elo de entrenamiento en Zona de Desarrollo Próximo (ZPD: \`Elo + 75\`, o \`Elo - 50\` si el score en la debilidad es \`< 30%\`).`
  }
  return `ROOKMARK DUAL-ENGINE METHODOLOGY (Stockfish × Maia-3):
- **Stockfish — process & ceiling (\`process\`):** read \`trimmedAcpl85\` (\`Trim85\`), \`blunderTaxCp\`, \`robustAccuracy85\`, and \`ceilingSfElo\` (\`P85\` ceiling) alongside arithmetic ACPL. Rare tail blunders distort raw ACPL and harmonic accuracy; that gap reflects **playing strength and tail variance** (not age alone). Inspect \`advantageRate\` vs \`conversionRate\` (\`>= +150 cp\`) and \`blunderAnatomy\` (\`winning >= +150\`, \`equal -120..+149\`, \`losing < -120\`).
- **Maia-3 — human lens (\`humanLens\`):** human prior trained on Lichess Blitz (cached inside \`game_analyses.analysis_json\`). When \`saturatedTop=true\` (\`maiaBlitzElo >= 2360\`, typical for \`1800+\` classical OTB), **do NOT** quote Maia Elo as a true cap—state saturation explicitly and anchor on \`ceilingSfElo\` plus move tags.
- **Move tags:** \`mature\` (Stockfish-safe and much more frequent at 2450 than 1200), \`creative\` (sound yet rare at 1200), and \`venom\` (\`V_prac^sym\`: rating-pair-symmetric practical venom within a safe Stockfish corridor).
- **Tournament forecasting (v0.35.3+):** live Swiss Monte Carlo reconstructs exact played pairings, color balance, and Buchholz history from \`tournament_pairings\`, uses temporal **Kalman** strength when history exists, and splits tournament/game variance (\`0.65σ / 0.75σ\`).
- **Sparring & training:** do not anchor primary diagnoses on heuristic archetype labels or \`Book24\` hit rates; rely on process metrics, \`humanLens\`, actual repertoire, and ZPD training Elo (\`Elo + 75\`, or \`Elo - 50\` when score in the weakness is \`< 30%\`).`
}
