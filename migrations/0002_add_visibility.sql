ALTER TABLE links ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private'));

UPDATE links
SET visibility = 'public'
WHERE visibility IS NULL OR visibility NOT IN ('public', 'private');

CREATE INDEX IF NOT EXISTS idx_links_visibility_order
ON links(visibility, favorite DESC, added_at DESC, title COLLATE NOCASE);
