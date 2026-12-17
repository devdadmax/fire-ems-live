-- When this board's stored calls last changed (an insert or a correction). Call lists are cached
-- at the edge under this value, so a new call invalidates them at once.
ALTER TABLE feed_status ADD COLUMN calls_changed_at TEXT;
UPDATE feed_status SET calls_changed_at = last_success_at;

-- The weekly summary per board, recomputed by ingest at most once an hour and only when calls
-- changed. Serving it is a single-row read instead of a scan of the board's week.
CREATE TABLE summaries (
  board TEXT PRIMARY KEY,
  computed_at TEXT NOT NULL,
  -- calls_changed_at of the board when this summary was computed.
  calls_version TEXT,
  body TEXT NOT NULL
);
