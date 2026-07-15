-- Add moderation status, orthogonal to access (visibility).
-- Existing rows are treated as settled/published: legacy private data is NOT
-- dumped into the moderation queue (privacy-safe), and live public data stays live.
ALTER TABLE persons ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'pending';
UPDATE persons SET status = 'published';
CREATE INDEX IF NOT EXISTS idx_persons_status ON persons(status);
