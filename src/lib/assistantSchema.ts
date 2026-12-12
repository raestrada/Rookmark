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
