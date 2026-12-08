CREATE INDEX IF NOT EXISTS idx_links_visibility_favorite_added_id
  ON links (visibility, favorite, added_at, id);

CREATE INDEX IF NOT EXISTS idx_notes_visibility_updated_id
  ON notes (visibility, updated_at, id);
