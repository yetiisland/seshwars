-- Push notification trigger: fires send-push edge function on every new notification.
-- Uses pg_net extension (available on all Supabase projects).
-- App does NOT break if this migration has not been run — it just means
-- push notifications won't fire from server-side events.
--
-- BEFORE RUNNING: set these database settings (replace <...> with real values):
--   ALTER DATABASE postgres SET app.edge_functions_url = 'https://<project>.supabase.co/functions/v1';
--   ALTER DATABASE postgres SET app.service_role_key = '<service-role-key>';
--
-- Or configure the Supabase Database Webhook manually in the dashboard under
-- Database → Webhooks → notifications INSERT → send-push edge function.

-- ── Enable pg_net if not already active ──────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS pg_net;

-- ── Helper: transform a spot photo URL to a ~1000px Supabase-transformed URL ─
CREATE OR REPLACE FUNCTION _spot_cover_thumb(photo_url text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN photo_url IS NULL THEN NULL
    -- Supabase Storage transform API: append width query param
    WHEN photo_url LIKE '%/storage/v1/object/public/%'
      THEN photo_url || '?width=1000&resize=contain'
    ELSE photo_url
  END
$$;

-- ── Main push trigger function ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION push_on_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  edge_url text;
  svc_key  text;
  actor_username text;
  spot_title     text;
  spot_cover     text;
  push_title     text;
  push_body      text;
  push_data      jsonb;
  payload        jsonb;
BEGIN
  -- Read configuration; silently abort if not set.
  edge_url := current_setting('app.edge_functions_url', true);
  svc_key  := current_setting('app.service_role_key',  true);
  IF edge_url IS NULL OR svc_key IS NULL THEN
    RETURN NEW;
  END IF;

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
      -- Unknown type — skip push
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

  -- Fire-and-forget HTTP call; never block the INSERT on failure.
  PERFORM net.http_post(
    url     := edge_url || '/send-push',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || svc_key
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
