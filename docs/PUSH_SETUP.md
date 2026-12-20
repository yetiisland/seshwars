# Push Notification Setup

Covers everything needed to wire up APNs (iOS) and FCM (Android) for the
`send-push` Edge Function.

---

## 1. APNs auth key (iOS)

APNs authentication uses a signing key (.p8), which never expires and works
across all your apps and devices (unlike certificates).

1. Sign in at [developer.apple.com](https://developer.apple.com) > Certificates,
   IDs & Profiles > Keys.
2. Click **+** to create a new key.
3. Name it (e.g. "Sesh Wars Push") and check **Apple Push Notifications service (APNs)**.
4. Click **Continue**, then **Register**.
5. Download the `.p8` file once -- you cannot download it again.
6. Note the **Key ID** shown on the key detail page (10 chars, e.g. `AB12CD34EF`).
7. Find your **Team ID** in the top-right of the Developer portal (also 10 chars).
8. Base64-encode the `.p8` file contents:
   ```
   base64 -i AuthKey_AB12CD34EF.p8 | tr -d '\n'
   ```
   Copy the output -- this is your `APNS_KEY_P8` secret.

---

## 2. Firebase project (Android + optional iOS via FCM)

FCM can deliver to Android devices. You can optionally route iOS through FCM too
(requires uploading the .p8 key to Firebase), which gives you a single send path.

1. Go to [console.firebase.google.com](https://console.firebase.google.com) and
   create a project (or use an existing one).
2. Add your Android app: package name `com.seshwars.app` (match your
   `android/app/build.gradle` applicationId).
3. Download `google-services.json` and place it in `android/app/`.
4. For iOS via FCM: in Firebase project settings > Cloud Messaging > Apple app
   configuration, upload the same .p8 key with your Key ID and Team ID.
5. In Firebase project settings > Cloud Messaging > **Server key**, copy the
   server key value. This is your `FCM_SERVER_KEY` secret.

---

## 3. Xcode capabilities (iOS)

1. Open `ios/App/App.xcworkspace` in Xcode.
2. Select the `App` target > **Signing & Capabilities**.
3. Click **+ Capability** and add **Push Notifications**.
4. Also add **Background Modes** and check **Remote notifications**.
5. Make sure the bundle identifier matches `APNS_BUNDLE_ID`
   (e.g. `com.seshwars.app`).
6. Build and run on a physical device (simulator cannot receive push).

---

## 4. Supabase secrets

Add these in the Supabase dashboard > Project Settings > Edge Functions > Secrets,
or via CLI:

```bash
supabase secrets set FCM_SERVER_KEY=<value>
supabase secrets set APNS_KEY_P8=<base64-encoded-p8>
supabase secrets set APNS_KEY_ID=<10-char-key-id>
supabase secrets set APNS_TEAM_ID=<10-char-team-id>
supabase secrets set APNS_BUNDLE_ID=com.seshwars.app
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
  "title": "New spot nearby",
  "body": "Your friend added a spot",
  "data": { "spotId": "uuid", "screen": "spot" }
}
```

It looks up `device_tokens` for the user and dispatches to each registered
device via APNs (iOS) or FCM (Android).

---

## 6. Run the migration

Before any of this works, run the SQL migration in `docs/PENDING_SQL.md`
(Part 6 -- Device Tokens) against the production database so the `device_tokens`
table exists.

---

## Notes

- The `send-push` function is NOT yet deployed (code only). Deploy it once APNs
  and FCM credentials are ready.
- Token registration in the app is gated behind the [FLAG] preview flag
  (`isPreviewOn()`), so it only fires for accounts with Preview new features on.
- Stale/invalid tokens should be pruned from `device_tokens` after confirmed
  delivery failures (APNs error `BadDeviceToken`, FCM error `NotRegistered`).
  The current function logs errors but does not auto-prune -- add that once
  the function is live and you can observe real traffic.
