CREATE TABLE IF NOT EXISTS daily_cache (
  id TEXT PRIMARY KEY,
  date_key TEXT NOT NULL,
  source TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(date_key, source)
);

CREATE INDEX IF NOT EXISTS idx_daily_cache_date_source ON daily_cache(date_key, source);
CREATE INDEX IF NOT EXISTS idx_daily_cache_source_date ON daily_cache(source, date_key DESC);
