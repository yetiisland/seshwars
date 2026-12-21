-- Community photos: notification trigger + idempotent indexes
-- App does NOT break if this migration has not been run.
-- The trigger is advisory; upload succeeds whether or not it fires.

-- ── Notification function ─────────────────────────────────────────────────────
-- Inserts an in-app notification for the spot owner when a community photo
-- is added.  Skips self-uploads (uploader == owner).  Uses ON CONFLICT DO NOTHING
-- so double-fires (e.g. from statement retries) are harmless.
CREATE OR REPLACE FUNCTION notify_community_photo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO notifications (recipient_id, actor_id, spot_id, type)
  SELECT s.added_by, NEW.user_id, NEW.spot_id, 'community_photo'
  FROM spots s
  WHERE s.id = NEW.spot_id
    AND s.added_by IS NOT NULL
    AND s.added_by <> NEW.user_id
  ON CONFLICT DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the photo insert.
  RETURN NEW;
END;
$$;

-- ── Trigger ───────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS tr_community_photo_notification ON spot_community_photos;
CREATE TRIGGER tr_community_photo_notification
  AFTER INSERT ON spot_community_photos
  FOR EACH ROW
  WHEN (NEW.moderation_status = 'approved')
  EXECUTE FUNCTION notify_community_photo();

-- ── Performance index ─────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_community_photos_spot_status
  ON spot_community_photos (spot_id, moderation_status);

CREATE INDEX IF NOT EXISTS idx_community_photos_user
  ON spot_community_photos (user_id);
