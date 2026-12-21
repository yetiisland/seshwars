# Push Notification Setup

Covers everything needed to wire up APNs (iOS) and FCM HTTP v1 (Android) for the
`send-push` Edge Function and the database push trigger.

---

## 1. APNs auth key (iOS)

APNs authentication uses a signing key (.p8), which never expires.

1. Sign in at [developer.apple.com](https://developer.apple.com) > Certificates,
   IDs & Profiles > Keys.
2. Click **+**, name it (e.g. "Sesh Wars Push"), check **APNs**, click **Register**.
3. Download the `.p8` file once — you cannot download it again.
4. Note the **Key ID** shown on the detail page (10 chars, e.g. `AB12CD34EF`).
5. Find your **Team ID** in the top-right of the Developer portal (also 10 chars).
6. Keep the raw `.p8` file contents (the PEM block starting with
   `-----BEGIN PRIVATE KEY-----`). Do **not** base64-encode it — paste it directly
   as the `APNS_PRIVATE_KEY` secret (see §4 below).

---

## 2. Firebase project (Android FCM HTTP v1)

FCM HTTP v1 uses a service account for authentication instead of a legacy server
key. The service account JSON is the only credential needed for Android.

1. Go to [console.firebase.google.com](https://console.firebase.google.com) and
   open (or create) the project.
2. Add your Android app: package name `com.seshwars.app`.
3. Download `google-services.json` and place it in `android/app/`. This file is
   needed to build the Android app; the build still compiles without it (the
   `@capacitor-firebase/messaging` plugin handles its absence gracefully in CI),
   but push token registration will not work at runtime.
4. Go to **Project settings > Service accounts**.
5. Click **Generate new private key** — download the JSON file. This is your
   `FCM_SERVICE_ACCOUNT_JSON` secret (paste the full JSON contents as a single
   string — no base64 needed).

---

## 3. Xcode capabilities (iOS)

1. Open `ios/App/App.xcworkspace` in Xcode.
2. Select the `App` target > **Signing & Capabilities**.
3. Click **+ Capability** and add **Push Notifications**.
4. Add **Background Modes** and check **Remote notifications**.
5. Confirm bundle identifier matches `APNS_BUNDLE_ID` (e.g. `com.seshwars.app`).
6. Build and run on a **physical device** — simulators cannot receive push.

### iOS Notification Service Extension (rich push with images)

The NSE target (`NotificationService`) is already added to the Xcode project
programmatically. It lives at `ios/App/NotificationService/NotificationService.swift`
and downloads the `imageUrl` from the push payload, attaching it as a
`UNNotificationAttachment`.

If Xcode loses the target (e.g. after a cap sync wipes custom targets), re-run:
```bash
ruby scripts/add_nse_target.rb
```

The `send-push` function sets `mutable-content: 1` in every APNs payload that
includes an image URL. Without the NSE, notifications still deliver — just without
the image.

---

## 4. Supabase secrets

Add these in **Supabase dashboard > Project Settings > Edge Functions > Secrets**,
or via the CLI. Remove any old `FCM_SERVER_KEY` / `APNS_KEY_P8` secrets if present.

```bash
# FCM HTTP v1 — full JSON contents of the service account key file
supabase secrets set FCM_SERVICE_ACCOUNT_JSON='{ "type": "service_account", ... }'

# APNs — raw PEM string (the full -----BEGIN PRIVATE KEY----- block)
supabase secrets set APNS_PRIVATE_KEY='-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49...
-----END PRIVATE KEY-----'

supabase secrets set APNS_KEY_ID=AB12CD34EF
supabase secrets set APNS_TEAM_ID=YOURTEAMID
supabase secrets set APNS_BUNDLE_ID=com.seshwars.app

# 'true' for App Store / production APNs; omit or 'false' for sandbox
supabase secrets set APNS_PRODUCTION=true
```

---

## 5. Deploy the Edge Function

```bash
supabase functions deploy send-push
```

The function accepts:

```json
{
  "user_id": "uuid",
  "title": "New Comment",
  "body": "@skater commented on your spot",
  "data": { "screen": "spot", "spotSlug": "manny-pad-downtown" },
  "image_url": "https://<project>.supabase.co/storage/v1/object/public/spot-photos/..."
}
```

It looks up `device_tokens` for the user and dispatches via APNs (iOS) or
FCM HTTP v1 (Android). Stale tokens (`UNREGISTERED` / `BadDeviceToken`) are
automatically deleted from `device_tokens`.

---

## 6. Run the migrations

Two SQL migrations must be applied to the production database:

```bash
# Community photo auto-notification trigger
supabase db push  # or run the SQL file manually in the dashboard SQL editor
```

Files:
- `supabase/migrations/20261221000001_community_photos_auto.sql` — inserts an
  in-app notification for the spot owner when a community photo is approved.
- `supabase/migrations/20261221000002_push_trigger.sql` — fires the `send-push`
  edge function on every new row in `notifications`.

---

## 7. Run the database push trigger migration

The migration file `supabase/migrations/20261221000002_push_trigger.sql` contains
a placeholder `REPLACE_WITH_SUPABASE_ANON_KEY` that you must fill in before running:

1. Open `supabase/migrations/20261221000002_push_trigger.sql`
2. Replace `REPLACE_WITH_SUPABASE_ANON_KEY` with the value of `VITE_SUPABASE_ANON_KEY`
   from your `.env` file (this is the public anon key -- safe to paste in the SQL editor)
3. Paste the full SQL into **Supabase dashboard > SQL Editor** and click **Run**

The anon key is used only to authenticate the HTTP call to the edge function. The
`send-push` function uses its own `SUPABASE_SERVICE_ROLE_KEY` env var (automatically
injected by Supabase) for all privileged database operations.

---

## 8. Notes

- Token registration is gated behind the `isPreviewOn()` preview flag — only
  accounts with **Preview new features** enabled will register device tokens.
- Logout automatically deletes the user's device tokens via `unregisterPushToken`.
- Stale token pruning is automatic: a 410/`UNREGISTERED`/`BadDeviceToken` response
  triggers an immediate `DELETE` from `device_tokens`.
- Push images on Android use FCM's `notification.image` field — no additional
  native setup needed.
- Push images on iOS require the Notification Service Extension (see §3 above).
