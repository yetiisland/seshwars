// Builds the Supabase on-the-fly thumbnail URL for spot list cards
// (SpotCard — list view, map peek, saved lists, shared lists).
//
// Without a cover_crop: requests width=700&height=394 (16:9 at 2×) with
// resize=cover so the server crops to the card's shape and portrait photos
// don't send unused vertical space.
//
// With a cover_crop: the browser positions the full image with CSS, so we
// request width=700&resize=contain (no height) and let the saved crop work.
//
// In both cases quality=70 and no format param — Supabase already serves
// WebP automatically when the browser sends Accept: image/webp.
export function spotThumbUrl(url, coverCrop) {
  if (!url) return url
  if (!url.includes('/object/public/')) return url
  const base = url.replace('/object/public/', '/render/image/public/')
  if (coverCrop) {
    return `${base}?width=700&quality=70&resize=contain`
  }
  return `${base}?width=700&height=394&quality=70&resize=cover`
}
