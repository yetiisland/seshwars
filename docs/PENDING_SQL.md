# Pending SQL

Run these migrations in order against the production Supabase database before
deploying features that depend on them. Each script is idempotent (IF NOT
EXISTS / IF EXISTS guards where possible).

Copy the contents of each file into the Supabase SQL editor or run via CLI:
```
supabase db push
```

---

## Part 2 — Community Photos

**File:** `supabase/migrations/20261220000001_spot_community_photos.sql`

Creates the `spot_community_photos` table so logged-in users can add photos to
any public spot. The app detects the missing table and silently hides the
feature until this migration is run.

```sql
-- paste contents of supabase/migrations/20261220000001_spot_community_photos.sql
```

**What unlocks after running:**
- Community photos load and display appended after owner photos in SpotDetail
- [FLAG] "Be the first to add a photo" CTA on spots with no photos
- [FLAG] Last gallery tile "Got photos of this spot? Add yours"

---

## Part 4 — Spot Likes

**File:** `supabase/migrations/20261220000002_spot_likes.sql`

Creates the `spot_likes` table (spot_id, user_id, created_at PK). Used by the
[FLAG] Instagram-style spot page redesign for the heart/like action row.

**What unlocks after running:**
- [FLAG] Heart icon in action row with like count
- [FLAG] Double-tap big photo = like animation
- Like count visible on spot pages (action row)

---

## Part 6 — Device Tokens (Push Notifications)

**File:** `supabase/migrations/20261220000003_device_tokens.sql`

Creates the `device_tokens` table so registered iOS/Android devices can receive
push notifications. The app detects the missing table and silently skips token
registration until this migration is run. The `send-push` Edge Function
(supabase/functions/send-push/index.ts) must be deployed separately after
configuring APNs/FCM credentials in the Supabase secrets — see docs/PUSH_SETUP.md.

**What unlocks after running:**
- [FLAG] Device token registered on login for native iOS/Android builds
- send-push Edge Function can look up tokens and dispatch APNs/FCM notifications

---

## Part 7 — Bbox Spot Index + RPC

**File:** `supabase/migrations/20261220000004_spots_bbox_index.sql`

Creates a composite index on `(latitude, longitude)` for public+approved spots
and an RPC `spots_in_bbox(lat_min, lat_max, lng_min, lng_max)` returning up to
500 spots within a bounding box. Used by the [FLAG] map-area loader in MapView.

**What unlocks after running:**
- [FLAG] Map panning/zooming fires bbox queries that augment the global spot index
- Faster map load in areas with many spots once 10k+ spots are in the database

---

## Part 2 (new) — Clip Comments + Likes

**File:** `supabase/migrations/20261220000005_clip_comments_and_likes.sql`

Adds a nullable `clip_id` column to `spot_comments` (so the existing CommentsSection
can serve per-clip threads) and creates the `clip_likes` table (clip_id, user_id PK).

**What unlocks after running:**
- [FLAG] Comment sheet on each clip in the lightbox (swipe-up CommentsSection)
- [FLAG] Heart icon + like count at the bottom of each clip in the lightbox

---

## Part 3 — Home Feed Indexes

**File:** `supabase/migrations/20261220000006_home_feed_rpc.sql`

Adds partial indexes on `created_at DESC` for the four tables the [FLAG] Home
feed queries: `spots`, `spot_reviews`, `spot_community_photos`, and `spot_clips`.
No new tables or RPCs — the app queries these tables directly with client-side
radius widening.

**What unlocks after running:**
- [FLAG] Home feed chronological queries run faster as row counts grow
- Improves load time for the Home tab activity feed
