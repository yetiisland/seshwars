-- Community photos: any logged-in user can add photos to a public spot.
-- Photos are moderated (pending → approved/rejected) before appearing.

CREATE TABLE IF NOT EXISTS spot_community_photos (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  spot_id uuid NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  photo_url text NOT NULL,
  moderation_status text NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS spot_community_photos_spot_id_idx
  ON spot_community_photos (spot_id, moderation_status);

ALTER TABLE spot_community_photos ENABLE ROW LEVEL SECURITY;

-- Anyone can read approved photos.
CREATE POLICY "community_photos_read_approved"
  ON spot_community_photos FOR SELECT
  USING (moderation_status = 'approved');

-- Logged-in users can insert their own rows.
CREATE POLICY "community_photos_insert_own"
  ON spot_community_photos FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- Users can delete their own photos.
CREATE POLICY "community_photos_delete_own"
  ON spot_community_photos FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- Service role updates moderation_status (no client-side policy needed;
-- service role bypasses RLS).
