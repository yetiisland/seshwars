-- Spot likes: logged-in users can like any public spot.

CREATE TABLE IF NOT EXISTS spot_likes (
  spot_id uuid NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (spot_id, user_id)
);

CREATE INDEX IF NOT EXISTS spot_likes_spot_id_idx ON spot_likes (spot_id);

ALTER TABLE spot_likes ENABLE ROW LEVEL SECURITY;

-- Anyone can read like counts.
CREATE POLICY "spot_likes_read"
  ON spot_likes FOR SELECT
  USING (true);

-- Logged-in users can like (insert their own row).
CREATE POLICY "spot_likes_insert_own"
  ON spot_likes FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- Users can unlike (delete their own row).
CREATE POLICY "spot_likes_delete_own"
  ON spot_likes FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- Notification row on like (optional — requires notification type added to spots).
-- App inserts this after inserting the like; service role not required.
-- We handle this via the client insert; no trigger needed here.
