import { createClient } from '@supabase/supabase-js'
import { transformImageUrl } from '../../src/utils/imageUrl.js'

const normalizeType = (t) => (t === 'Park' ? 'Skatepark' : t)

function parseCityState(address) {
  if (!address) return { city: null, state: null }
  const parts = address.split(',').map((s) => s.trim()).filter(Boolean)
  if (parts.length >= 3) {
    const city = parts[parts.length - 2]
    const stateZip = parts[parts.length - 1]
    const m = stateZip.match(/^([A-Z]{2})\b/)
    return { city, state: m ? m[1] : stateZip }
  }
  if (parts.length === 2) {
    const m = parts[1].match(/^([A-Z]{2})\b/)
    if (m) return { city: parts[0], state: m[1] }
    return { city: parts[1], state: null }
  }
  return { city: null, state: null }
}

function buildTitle(spot) {
  if (!spot) return 'Sesh Wars'
  const type = normalizeType(spot.type || 'Spot')
  const { city, state } = parseCityState(spot.address)
  if (city && state) return `${spot.title} | ${type} in ${city}, ${state} | Sesh Wars`
  if (city) return `${spot.title} | ${type} in ${city} | Sesh Wars`
  return `${spot.title} | ${type} | Sesh Wars`
}

function buildDescription(spot) {
  if (!spot) return 'Discover and share skate spots near you.'
  if (spot.description) return spot.description.slice(0, 160)
  const type = normalizeType(spot.type || 'Spot').toLowerCase()
  const { city, state } = parseCityState(spot.address)
  if (city && state) return `Skate this ${type} in ${city}, ${state}. See photos, features and directions on Sesh Wars.`
  if (city) return `Skate this ${type} in ${city}. See photos, features and directions on Sesh Wars.`
  return `Skate this ${type}. See photos, features and directions on Sesh Wars.`
}

export default async function handler(req, res) {
  const { slug } = req.query

  const supabase = createClient(
    process.env.VITE_SUPABASE_URL,
    process.env.VITE_SUPABASE_ANON_KEY
  )

  let spot = null
  const cols = 'title,description,photos,slug,id,type,address,latitude,longitude,visibility,moderation_status'
  const { data: bySlug } = await supabase.from('spots').select(cols).eq('slug', slug).maybeSingle()
  if (bySlug) {
    spot = bySlug
  } else {
    const { data: byId } = await supabase.from('spots').select(cols).eq('id', slug).maybeSingle()
    spot = byId
  }

  const canonicalSlug = spot?.slug || slug
  const canonicalUrl = `https://www.seshwars.com/spots/${canonicalSlug}`
  const appUrl = `/spots/${canonicalSlug}`

  const isPublic = spot && spot.visibility === 'public' && spot.moderation_status === 'approved'
  const noIndex = !isPublic

  const title = buildTitle(spot)
  const description = buildDescription(spot)
  const image = spot?.photos?.[0] ? transformImageUrl(spot.photos[0], 1200) : 'https://www.seshwars.com/sw-webclip.png'

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

  const { city, state } = spot ? parseCityState(spot.address) : { city: null, state: null }
  const jsonLd = spot ? JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Place',
    name: spot.title,
    description: spot.description || undefined,
    url: canonicalUrl,
    image: spot.photos?.[0] ? transformImageUrl(spot.photos[0], 1200) : undefined,
    ...(spot.latitude != null && spot.longitude != null ? {
      geo: { '@type': 'GeoCoordinates', latitude: spot.latitude, longitude: spot.longitude },
    } : {}),
    ...(spot.address ? {
      address: {
        '@type': 'PostalAddress',
        streetAddress: spot.address,
        ...(city ? { addressLocality: city } : {}),
        ...(state ? { addressRegion: state } : {}),
        addressCountry: 'US',
      },
    } : {}),
  }) : null

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="theme-color" content="#d4785a" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  ${noIndex ? '<meta name="robots" content="noindex,nofollow" />' : ''}
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Sesh Wars" />
  <meta property="og:title" content="${esc(spot?.title || 'Sesh Wars')}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:image" content="${esc(image)}" />
  <meta property="og:url" content="${esc(canonicalUrl)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(spot?.title || 'Sesh Wars')}" />
  <meta name="twitter:description" content="${esc(description)}" />
  <meta name="twitter:image" content="${esc(image)}" />
  <meta name="apple-itunes-app" content="app-id=6779744364, app-argument=${esc(canonicalUrl)}" />
  <link rel="canonical" href="${esc(canonicalUrl)}" />
  ${jsonLd ? `<script type="application/ld+json">${jsonLd}</script>` : ''}
  <meta http-equiv="refresh" content="0;url=${esc(appUrl)}" />
  <script>window.location.replace(${JSON.stringify(appUrl)})</script>
</head>
<body style="font-family:sans-serif;padding:20px">
  <p>Redirecting to <a href="${esc(appUrl)}">${esc(spot?.title || 'Sesh Wars')}</a>...</p>
</body>
</html>`

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (noIndex) {
    res.setHeader('Cache-Control', 'no-store')
  } else {
    res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=3600')
  }
  res.status(200).send(html)
}
