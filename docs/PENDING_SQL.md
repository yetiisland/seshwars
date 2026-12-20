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
