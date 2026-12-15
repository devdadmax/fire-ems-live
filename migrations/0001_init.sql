-- Normalized calls, one row per agency call. `id` is `${board}:${source_id}`.
CREATE TABLE calls (
  id TEXT PRIMARY KEY,
  board TEXT NOT NULL,
  source_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  received_local TEXT NOT NULL,
  raw_type TEXT NOT NULL,
  type_slug TEXT,
  category TEXT NOT NULL,
  address TEXT NOT NULL,
  lat REAL,
  lon REAL,
  units TEXT NOT NULL DEFAULT '[]',
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX calls_board_received ON calls (board, received_at DESC);
CREATE INDEX calls_received ON calls (received_at);

-- Health of each feed, updated on every poll.
CREATE TABLE feed_status (
  board TEXT PRIMARY KEY,
  last_attempt_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  last_error_at TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_fetched INTEGER,
  last_rejected INTEGER,
  last_inserted INTEGER,
  last_updated INTEGER
);
