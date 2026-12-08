CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  host TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '未分类',
  tags_json TEXT NOT NULL DEFAULT '[]',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  favicon_url TEXT NOT NULL DEFAULT '',
  added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_links_url ON links(url);
CREATE INDEX IF NOT EXISTS idx_links_order ON links(favorite DESC, added_at DESC, title COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_links_category ON links(category);
