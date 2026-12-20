-- Device tokens for push notifications (APNs / FCM).

CREATE TABLE IF NOT EXISTS device_tokens (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  created_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE (user_id, token)
);

CREATE INDEX IF NOT EXISTS device_tokens_user_id_idx ON device_tokens (user_id);

ALTER TABLE device_tokens ENABLE ROW LEVEL SECURITY;

-- Users can read their own tokens.
CREATE POLICY "device_tokens_read_own"
  ON device_tokens FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Users can register their own token.
CREATE POLICY "device_tokens_insert_own"
  ON device_tokens FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- Users can remove their own token (logout / unregister).
CREATE POLICY "device_tokens_delete_own"
  ON device_tokens FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);
