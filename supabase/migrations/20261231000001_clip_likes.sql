-- Idempotent: creates clip_likes table with RLS if not already present.
-- (Table was introduced in 20261220000005_clip_comments_and_likes.sql;
-- this migration is a safe no-op if that one already ran.)

CREATE TABLE IF NOT EXISTS clip_likes (
  clip_id    uuid NOT NULL REFERENCES spot_clips(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clip_id, user_id)
);

ALTER TABLE clip_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "clip_likes_select_public" ON clip_likes;
CREATE POLICY "clip_likes_select_public"
  ON clip_likes FOR SELECT USING (true);

DROP POLICY IF EXISTS "clip_likes_insert_self" ON clip_likes;
CREATE POLICY "clip_likes_insert_self"
  ON clip_likes FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "clip_likes_delete_self" ON clip_likes;
CREATE POLICY "clip_likes_delete_self"
  ON clip_likes FOR DELETE USING (auth.uid() = user_id);
