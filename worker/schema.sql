-- PULSE RUSH Cloudflare D1 SQLite Schema

CREATE TABLE IF NOT EXISTS leaderboard (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_key TEXT NOT NULL,
  client_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (date_key, client_id)
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_date_score
  ON leaderboard (date_key, score DESC);

CREATE TABLE IF NOT EXISTS duels (
  id TEXT PRIMARY KEY,
  seed TEXT NOT NULL,
  rival_name TEXT NOT NULL,
  rival_score INTEGER NOT NULL,
  checkpoints_json TEXT NOT NULL,
  accepts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS entitlements (
  client_id TEXT PRIMARY KEY,
  ad_free INTEGER NOT NULL DEFAULT 0,
  rival_pro INTEGER NOT NULL DEFAULT 0,
  season_pass INTEGER NOT NULL DEFAULT 0,
  revive_tokens INTEGER NOT NULL DEFAULT 0,
  unlocked_skins_json TEXT NOT NULL DEFAULT '["pulse-cyan"]',
  active_skin TEXT NOT NULL DEFAULT 'pulse-cyan',
  signature TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS purchases (
  stripe_session_id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  client_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  mode TEXT,
  payload_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_telemetry_event_created
  ON telemetry_events (event, created_at);
