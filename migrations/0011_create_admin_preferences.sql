CREATE TABLE IF NOT EXISTS admin_preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  reading_list_json TEXT NOT NULL DEFAULT '[]',
  saved_filter_views_json TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);

INSERT OR IGNORE INTO admin_preferences (id) VALUES (1);
