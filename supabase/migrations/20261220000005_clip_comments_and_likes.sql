-- Part 2: Clip comments (nullable clip_id column on spot_comments) and clip likes.
-- Both are idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS).

-- Add nullable clip_id to spot_comments so the CommentsSection can be reused
-- for per-clip comment threads without a separate table.
ALTER TABLE spot_comments ADD COLUMN IF NOT EXISTS clip_id uuid REFERENCES spot_clips(id) ON DELETE CASCADE;

-- Index so clip-scoped queries don't scan the whole table.
CREATE INDEX IF NOT EXISTS spot_comments_clip_id_idx ON spot_comments (clip_id) WHERE clip_id IS NOT NULL;

-- Clip likes table — one row per (clip_id, user_id) pair.
CREATE TABLE IF NOT EXISTS clip_likes (
  clip_id    uuid NOT NULL REFERENCES spot_clips(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clip_id, user_id)
);

-- Enable RLS so the anon role cannot write directly.
ALTER TABLE clip_likes ENABLE ROW LEVEL SECURITY;

-- Anyone can read like counts (needed for anonymous spot pages).
CREATE POLICY IF NOT EXISTS "clip_likes_select_public"
  ON clip_likes FOR SELECT USING (true);

-- Only authenticated users can like/unlike their own rows.
CREATE POLICY IF NOT EXISTS "clip_likes_insert_self"
  ON clip_likes FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY IF NOT EXISTS "clip_likes_delete_self"
  ON clip_likes FOR DELETE USING (auth.uid() = user_id);
