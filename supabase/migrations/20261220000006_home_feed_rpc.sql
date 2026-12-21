-- Home feed: index to speed up chronological queries across activity tables.
-- The app queries spots, spot_reviews, spot_community_photos, and spot_clips
-- ordered by created_at DESC for the home feed. These partial indexes cover
-- the common case (public + approved) and avoid full table scans.

CREATE INDEX IF NOT EXISTS spots_feed_idx
  ON spots (created_at DESC)
  WHERE visibility = 'public' AND moderation_status = 'approved';

CREATE INDEX IF NOT EXISTS spot_reviews_feed_idx
  ON spot_reviews (created_at DESC);

CREATE INDEX IF NOT EXISTS spot_community_photos_feed_idx
  ON spot_community_photos (created_at DESC)
  WHERE moderation_status = 'approved';

CREATE INDEX IF NOT EXISTS spot_clips_feed_idx
  ON spot_clips (created_at DESC)
  WHERE moderation_status = 'approved' OR moderation_status IS NULL;
