CREATE TABLE IF NOT EXISTS fish (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT NOT NULL DEFAULT 'server-1',
  token_hash TEXT NOT NULL UNIQUE,
  recovery_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  ascii_grid TEXT NOT NULL,
  width_chars INTEGER NOT NULL,
  height_lines INTEGER NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  peak_points INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  shield_broken INTEGER NOT NULL DEFAULT 0,
  daily_pts_fed INTEGER NOT NULL DEFAULT 0,
  daily_pts_day TEXT NOT NULL,
  last_fed_at INTEGER,
  hunger_updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  vx REAL NOT NULL,
  vy REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fish_server_id ON fish (server_id);

CREATE TABLE IF NOT EXISTS death_logs (
  token_hash TEXT PRIMARY KEY,
  recovery_hash TEXT NOT NULL,
  fish_name TEXT NOT NULL,
  peak_points INTEGER NOT NULL,
  lived_ms INTEGER NOT NULL,
  cause TEXT NOT NULL CHECK (cause IN ('starved', 'eaten', 'bitten')),
  killer_name TEXT,
  killer_tier INTEGER,
  died_at INTEGER NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_death_logs_recovery ON death_logs (recovery_hash);
CREATE INDEX IF NOT EXISTS idx_death_logs_died_at ON death_logs (died_at);

CREATE TABLE IF NOT EXISTS server_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
