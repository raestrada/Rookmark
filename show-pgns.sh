#!/usr/bin/env bash
set -e
DB='/mnt/c/Users/Rodrigo Estrada/Downloads/rookmark-2026-12-12-u16-completado.sqlite'
sqlite3 "$DB" "SELECT pgn FROM games WHERE id='game-1qpg4ag'" | head -18
echo '--- R5 metadata-only ---'
sqlite3 "$DB" "SELECT pgn FROM games WHERE id LIKE 'game-cr-1txehfi'" | head -18
echo '--- R2 ---'
sqlite3 "$DB" "SELECT pgn FROM games WHERE id='game-r9e0or'" | head -18
