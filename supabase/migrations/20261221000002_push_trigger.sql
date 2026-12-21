-- Push notification trigger: fires send-push edge function on every new notification.
-- Uses pg_net extension (available on all Supabase projects).
--
-- BEFORE RUNNING: replace REPLACE_WITH_SUPABASE_ANON_KEY below with the value of
-- VITE_SUPABASE_ANON_KEY from your .env file. The anon key is public and safe to
-- paste here -- send-push uses its own SUPABASE_SERVICE_ROLE_KEY env var for DB
-- operations; the caller only needs a valid JWT to invoke the function.
--
-- App does NOT break if this migration has not been run -- push notifications just
-- will not fire from server-side events.

-- ── Enable pg_net if not already active ──────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS pg_net;

-- ── Helper: transform a spot photo URL to a ~1000px Supabase-transformed URL ─
CREATE OR REPLACE FUNCTION _spot_cover_thumb(photo_url text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN photo_url IS NULL THEN NULL
    WHEN photo_url LIKE '%/storage/v1/object/public/%'
      THEN photo_url || '?width=1000&resize=contain'
    ELSE photo_url
  END
$$;

-- ── Main push trigger function ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION push_on_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  actor_username text;
  spot_title     text;
  spot_cover     text;
  push_title     text;
  push_body      text;
  push_data      jsonb;
  payload        jsonb;
BEGIN
  -- Actor username
  IF NEW.actor_id IS NOT NULL THEN
    SELECT COALESCE(username, first_name, 'Someone')
    INTO actor_username
    FROM profiles WHERE id = NEW.actor_id;
  END IF;
  actor_username := COALESCE(actor_username, 'Someone');

  -- Spot info + cover photo
  IF NEW.spot_id IS NOT NULL THEN
    SELECT title, _spot_cover_thumb(photos[1])
    INTO spot_title, spot_cover
    FROM spots WHERE id = NEW.spot_id;
  END IF;

  -- Build message per notification type
  CASE NEW.type
    WHEN 'friend_request' THEN
      push_title := 'New Follow Request';
      push_body  := '@' || actor_username || ' wants to follow you';
      push_data  := '{"screen":"notifications"}'::jsonb;

    WHEN 'friend_accepted' THEN
      push_title := 'Follow Accepted';
      push_body  := '@' || actor_username || ' accepted your follow request';
      push_data  := '{"screen":"notifications"}'::jsonb;

    WHEN 'community_photo' THEN
      push_title := 'New Photo Added';
      push_body  := '@' || actor_username || ' added a photo to '
                    || COALESCE(spot_title, 'your spot');
      push_data  := jsonb_build_object(
        'screen', 'spot',
        'spotSlug', (SELECT slug FROM spots WHERE id = NEW.spot_id)
      );

    WHEN 'spot_comment' THEN
      push_title := 'New Comment';
      push_body  := '@' || actor_username || ' commented on '
                    || COALESCE(spot_title, 'a spot');
      push_data  := jsonb_build_object(
        'screen', 'spot',
        'spotSlug', (SELECT slug FROM spots WHERE id = NEW.spot_id)
      );

    WHEN 'spot_like' THEN
      push_title := 'New Like';
      push_body  := '@' || actor_username || ' liked '
                    || COALESCE(spot_title, 'your spot');
      push_data  := jsonb_build_object(
        'screen', 'spot',
        'spotSlug', (SELECT slug FROM spots WHERE id = NEW.spot_id)
      );

    WHEN 'list_invite' THEN
      push_title := 'List Invite';
      push_body  := '@' || actor_username || ' added you to a trick list';
      push_data  := '{"screen":"notifications"}'::jsonb;

    WHEN 'admin_update' THEN
      push_title := 'Sesh Wars';
      push_body  := 'You have a new message from the team';
      push_data  := '{"screen":"notifications"}'::jsonb;

    ELSE
      RETURN NEW;
  END CASE;

  payload := jsonb_build_object(
    'user_id',   NEW.recipient_id,
    'title',     push_title,
    'body',      push_body,
    'data',      push_data
  );

  IF spot_cover IS NOT NULL THEN
    payload := payload || jsonb_build_object('image_url', spot_cover);
  END IF;

  -- Fire-and-forget HTTP call via pg_net (async -- never blocks the INSERT).
  -- Replace REPLACE_WITH_SUPABASE_ANON_KEY with VITE_SUPABASE_ANON_KEY from .env
  PERFORM net.http_post(
    url     := 'https://owcaxgklusdofhqncxyh.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer REPLACE_WITH_SUPABASE_ANON_KEY'
    ),
    body    := payload::text
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Push failure must never abort a notification row insert.
  RETURN NEW;
END;
$$;

-- ── Trigger ───────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS tr_push_on_notification ON notifications;
CREATE TRIGGER tr_push_on_notification
  AFTER INSERT ON notifications
  FOR EACH ROW
  EXECUTE FUNCTION push_on_notification();
