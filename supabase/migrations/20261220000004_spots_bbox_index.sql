-- Composite index for map bounding-box queries (Part 7 flag-gated feature).
-- Partial index targeting only public + approved spots, which are the only
-- rows the anonymous bbox RPC returns.

CREATE INDEX IF NOT EXISTS spots_bbox_lat_lng_idx
  ON spots (latitude, longitude)
  WHERE visibility = 'public' AND moderation_status = 'approved';

-- RPC used by the [FLAG] map-area loader.  Returns up to 500 spots within a
-- lat/lng bounding box. Limited to public + approved spots only.
-- Columns match the INDEX_COLS list in src/hooks/useSpots.js so the bbox
-- results can be merged into the same spot objects.
CREATE OR REPLACE FUNCTION spots_in_bbox(
  lat_min  float8,
  lat_max  float8,
  lng_min  float8,
  lng_max  float8
)
RETURNS TABLE (
  id                        uuid,
  slug                      text,
  title                     text,
  type                      text,
  photos                    text[],
  cover_crop                jsonb,
  bust_rating               text,
  lighting                  text,
  features                  text[],
  description               text,
  is_multi_spot             boolean,
  visibility                text,
  moderation_status         text,
  added_by                  uuid,
  latitude                  float8,
  longitude                 float8,
  address                   text,
  created_at                timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    id, slug, title, type, photos, cover_crop,
    bust_rating, lighting, features, description, is_multi_spot,
    visibility, moderation_status, added_by,
    latitude, longitude, address, created_at
  FROM spots
  WHERE latitude  BETWEEN lat_min  AND lat_max
    AND longitude BETWEEN lng_min  AND lng_max
    AND visibility        = 'public'
    AND moderation_status = 'approved'
  ORDER BY created_at DESC
  LIMIT 500;
$$;

GRANT EXECUTE ON FUNCTION spots_in_bbox(float8, float8, float8, float8) TO anon, authenticated;
