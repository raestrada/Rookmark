CREATE TABLE IF NOT EXISTS fide_players (
  id TEXT PRIMARY KEY,
  name TEXT,
  federation TEXT,
  title TEXT,
  birth_year INTEGER,
  standard INTEGER,
  rapid INTEGER,
  blitz INTEGER,
  updated_at TEXT NOT NULL
);
