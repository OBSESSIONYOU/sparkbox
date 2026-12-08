CREATE INDEX IF NOT EXISTS idx_links_vis_fav_added_id_order
  ON links (visibility, favorite DESC, added_at DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_links_fav_added_id_order
  ON links (favorite DESC, added_at DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_notes_vis_fav_updated_added_id_order
  ON notes (visibility, favorite DESC, updated_at DESC, added_at DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_notes_fav_updated_added_id_order
  ON notes (favorite DESC, updated_at DESC, added_at DESC, id ASC);
