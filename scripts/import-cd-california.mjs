#!/usr/bin/env node
/**
 * Import California skateparks from concretedisciples.com into Sesh Wars.
 *
 * Usage:
 *   node scripts/import-cd-california.mjs [--dry-run] [--skip-scrape] [--skip-import]
 *
 * Credentials:
 *   .env               → VITE_SUPABASE_URL, VITE_MAPBOX_TOKEN
 *   .env.import.local  → SUPABASE_SERVICE_ROLE_KEY
 *
 * Progress:  scripts/import-output/cd-california.json
 * Output:    scripts/import-output/cd-california.html
 * Folders:   appended to scripts/import-output/park-photo-folders.json
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'

// ── Env ───────────────────────────────────────────────────────────────────────
function loadEnvFile(path) {
  try {
    return Object.fromEntries(
      readFileSync(path, 'utf8')
        .split('\n')
        .filter(l => l.includes('=') && !l.startsWith('#'))
        .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
    )
  } catch { return {} }
}
const env = { ...loadEnvFile('.env'), ...loadEnvFile('.env.import.local') }
const SUPABASE_URL = env.VITE_SUPABASE_URL
const SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY
const MAPBOX_TOKEN = env.VITE_MAPBOX_TOKEN
if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !MAPBOX_TOKEN) {
  console.error('Missing VITE_SUPABASE_URL / VITE_MAPBOX_TOKEN (from .env) and SUPABASE_SERVICE_ROLE_KEY (from .env.import.local)')
  process.exit(1)
}

// ── Paths ─────────────────────────────────────────────────────────────────────
const OUTPUT_DIR   = 'scripts/import-output'
const DATA_FILE    = `${OUTPUT_DIR}/cd-california.json`
const HTML_FILE    = `${OUTPUT_DIR}/cd-california.html`
const FOLDERS_FILE = `${OUTPUT_DIR}/park-photo-folders.json`
const DRIVE_BASE   = '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos/California'

mkdirSync(OUTPUT_DIR, { recursive: true })

// ── CLI ───────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2)
const DRY_RUN     = args.includes('--dry-run')
const SKIP_SCRAPE = args.includes('--skip-scrape')
const SKIP_IMPORT = args.includes('--skip-import')

// ── Utilities ─────────────────────────────────────────────────────────────────
function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }
function rand(a, b) { return a + Math.floor(Math.random() * (b - a + 1)) }

function slugify(title, suffix = '') {
  const base = title.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return suffix ? `${base}-${suffix}` : base
}

function normalizeTitle(raw) {
  const decoded = raw
    .replace(/&#8211;|&#x2013;|&ndash;/gi, ' ')
    .replace(/&#8212;|&#x2014;|&mdash;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .trim()
  return decoded
    .replace(/\s*[-–—]\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

// Returns title-cased name; if name is too generic, returns "<City> Skatepark"
function titleForSpot(rawName, city) {
  const title = normalizeTitle(rawName)
  const core = title.toLowerCase()
    .replace(/\bskate\s+park\b/g, '')
    .replace(/\bskatepark\b/g, '')
    .replace(/\bpark\b/g, '')
    .replace(/\bthe\b/g, '')
    .replace(/\bsk8\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim()
  if (!core || core.length < 2) return normalizeTitle(`${city} Skatepark`)
  return title
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLon = (lon2 - lon1) * Math.PI / 180
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

// Strip stop words for name matching (rule B)
function normalizeForMatch(name) {
  if (!name) return ''
  return name.toLowerCase()
    .replace(/\bskate\s+park\b/g, '')
    .replace(/\bskatepark\b/g, '')
    .replace(/\bpark\b/g, '')
    .replace(/\bthe\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Extract city from a Mapbox place_name ("123 St, City, State Zip, Country")
function cityFromAddress(address) {
  if (!address) return null
  const parts = address.split(',').map(p => p.trim())
  if (parts.length >= 2) return parts[1].toLowerCase()
  return null
}

function escapeRe(str) { return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

function sanitizeFolderName(name) {
  return name.replace(/[/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
}

function htmlEsc(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// ── Fetch ─────────────────────────────────────────────────────────────────────
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 SeshWarsImport/1.0'

async function fetchHtml(url, withDelay = true) {
  if (withDelay) await sleep(rand(2000, 4000))
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.text()
    } catch (err) {
      if (attempt === 2) throw new Error(`Failed fetching ${url}: ${err.message}`)
      await sleep(3000)
    }
  }
}

// ── Coordinate & Field Extraction ────────────────────────────────────────────
function stripTags(s) { return s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim() }

function isValidCaliforniaCoord(lat, lng) {
  return lat >= 32.5 && lat <= 42.1 && lng >= -124.5 && lng <= -114.0
}

// CD uses Open Graph / Facebook Place meta tags for coordinates.
// <meta property="place:location:latitude" content="37.9804300" />
// <meta property="place:location:longitude" content="-122.2659500" />
function extractCoords(html) {
  const latM = html.match(/property="place:location:latitude"\s+content="([-\d.]+)"/i) ||
               html.match(/content="([-\d.]+)"\s+property="place:location:latitude"/i)
  const lngM = html.match(/property="place:location:longitude"\s+content="([-\d.]+)"/i) ||
               html.match(/content="([-\d.]+)"\s+property="place:location:longitude"/i)
  if (latM && lngM) {
    const lat = parseFloat(latM[1]), lng = parseFloat(lngM[1])
    if (isValidCaliforniaCoord(lat, lng)) return { lat, lng }
  }

  // Fallback: data-dest-coord="LAT,LNG"
  const dc = html.match(/data-dest-coord="([-\d.]+),([-\d.]+)"/)
  if (dc) {
    const lat = parseFloat(dc[1]), lng = parseFloat(dc[2])
    if (isValidCaliforniaCoord(lat, lng)) return { lat, lng }
  }

  // Fallback: Google Maps embed !3dLAT!4dLNG
  const pb = html.match(/!3d([-\d.]+)!4d([-\d.]+)/)
  if (pb) {
    const lat = parseFloat(pb[1]), lng = parseFloat(pb[2])
    if (isValidCaliforniaCoord(lat, lng)) return { lat, lng }
  }

  return null
}

// CD og:title format: "Park Name - City, Region" or "Park Name - , Region"
// Returns { parkName, city } parsed from og:title meta tag.
function extractOgTitleFields(html) {
  const m = html.match(/property="og:title"\s+content="([^"]+)"/i) ||
            html.match(/content="([^"]+)"\s+property="og:title"/i)
  if (!m) return { parkName: null, city: null }
  const raw = m[1]
  // Format: "Park Name - City, Region - Concrete Disciples..."
  // Split on first " - " to separate park name from rest
  const dashIdx = raw.indexOf(' - ')
  if (dashIdx === -1) return { parkName: raw.trim(), city: null }
  const parkName = raw.slice(0, dashIdx).trim()
  const rest = raw.slice(dashIdx + 3)
  // rest = "City, Region - Site Name" — city is before first comma
  const commaIdx = rest.indexOf(',')
  const city = commaIdx > 0 ? rest.slice(0, commaIdx).trim() : null
  return { parkName, city: city || null }
}

// ── Status Detection ──────────────────────────────────────────────────────────
function detectStatus(html) {
  if (/category-closed|cat-closed/i.test(html))                              return 'closed'
  if (/category-demolished|category-rip\b/i.test(html))                     return 'closed'
  if (/STATUS:\s*closed/i.test(html))                                        return 'closed'
  if (/permanently\s+closed/i.test(html))                                    return 'closed'
  if (/this\s+park\s+(?:is|has\s+been)\s+(?:closed|demolished)/i.test(html)) return 'closed'
  if (/park\s+is\s+no\s+longer/i.test(html))                                return 'closed'
  if (/STATUS:\s*under\s+construction/i.test(html))                          return 'construction'
  return 'active'
}

// ── Title Extraction (fallback for edge cases) ────────────────────────────────
function extractTitle(html) {
  const h1 = html.match(/<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i) ||
             html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
  if (h1) return stripTags(h1[1]).trim()
  return null
}

// ── CD Site Scraping ──────────────────────────────────────────────────────────

async function discoverCaliforniaPages() {
  console.log('Fetching USA guide page...')
  const html = await fetchHtml('https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/')

  const links = new Set()
  // Match any CD guide link containing "california"
  const re = /href="(https?:\/\/(?:www\.)?concretedisciples\.com\/global-skatepark-directory\/usa-skateparks-guide\/[a-z0-9-]*california[a-z0-9-]*\/)"/gi
  let m
  while ((m = re.exec(html)) !== null) {
    const url = m[1]
    // Must have at least one segment after usa-skateparks-guide/
    const after = url.replace(/.*usa-skateparks-guide\//, '').replace(/\/$/, '')
    if (after && !after.includes('/')) links.add(url)
  }

  // Also try known common patterns as fallback
  const candidates = [
    'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/california-skateparks/',
    'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/northern-california-skateparks/',
    'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/southern-california-skateparks/',
    'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/central-california-skateparks/',
    'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/norcal-skateparks/',
    'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/socal-skateparks/',
  ]
  for (const url of candidates) {
    if (!links.has(url)) {
      try {
        await sleep(rand(2000, 4000))
        const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) })
        if (res.ok) { links.add(url); console.log(`  Found via probe: ${url}`) }
      } catch {}
    }
  }

  const result = [...links]
  if (result.length === 0) throw new Error('No California pages found on the USA guide')
  console.log(`California pages (${result.length}): ${result.join(', ')}`)
  return result
}

// Return all direct-child park links and which are in a closed section
function parseParkLinksFromHtml(html, regionUrl) {
  const base = regionUrl.replace(/\/$/, '')
  // Links must be direct children: base/SLUG/
  const re = new RegExp(`href="(${escapeRe(base)}/([^/"]+)/)"`, 'gi')

  const all = []
  let m
  while ((m = re.exec(html)) !== null) {
    const url = m[1]
    if (/\/page\/\d+\/$/.test(url)) continue  // pagination
    all.push(url)
  }

  // Determine which are in a "closed / RIP / demolished" section
  const closedSet = new Set()
  for (const url of all) {
    const idx = html.indexOf(`href="${url}"`)
    if (idx === -1) continue
    const before = html.slice(Math.max(0, idx - 3000), idx)
    // Find last h2/h3 heading before this link
    const headings = [...before.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)]
    if (!headings.length) continue
    const lastH = stripTags(headings[headings.length - 1][1])
    if (/\b(closed|rip|demolished|no longer|permanently closed)\b/i.test(lastH)) {
      closedSet.add(url)
    }
  }

  return { all: [...new Set(all)], closed: closedSet }
}

function extractPaginationLinks(html, regionUrl) {
  const base = regionUrl.replace(/\/$/, '')
  const re = new RegExp(`href="(${escapeRe(base)}/page/(\\d+)/)"`, 'gi')
  const seen = new Set()
  const links = []
  let m
  while ((m = re.exec(html)) !== null) {
    const n = parseInt(m[2])
    if (!seen.has(n)) { seen.add(n); links.push({ url: m[1], n }) }
  }
  return links.sort((a, b) => a.n - b.n)
}

async function collectRegionalPage(regionUrl) {
  console.log(`\nRegional page: ${regionUrl}`)
  const html = await fetchHtml(regionUrl)

  let { all, closed } = parseParkLinksFromHtml(html, regionUrl)

  // Follow pagination
  const pages = extractPaginationLinks(html, regionUrl)
  for (const { url, n } of pages) {
    if (n <= 1) continue
    console.log(`  Fetching page ${n}...`)
    const pageHtml = await fetchHtml(url)
    const extra = parseParkLinksFromHtml(pageHtml, regionUrl)
    for (const u of extra.all) {
      if (!all.includes(u)) all.push(u)
      if (extra.closed.has(u)) closed.add(u)
    }
  }

  const active = all.filter(u => !closed.has(u))
  console.log(`  ${all.length} total links (${active.length} active, ${closed.size} in closed section)`)
  return { active, closed: [...closed] }
}

// Skip URLs that aren't actual park pages
function isNonParkUrl(url) {
  return /\/(new|submit|contact|about|category|tag|page)\/?$/.test(url)
}

async function parseParkPage(url) {
  const html = await fetchHtml(url)
  const { parkName, city } = extractOgTitleFields(html)
  const coords = extractCoords(html)
  const status = detectStatus(html)
  // Fallback title from H1 if og:title didn't parse cleanly
  const h1Title = extractTitle(html)
  const rawTitle = parkName || h1Title

  return {
    rawTitle,
    city:       city || null,
    rawAddress: null,
    state:      'CA',
    lat:        coords?.lat ?? null,
    lng:        coords?.lng ?? null,
    status,
  }
}

// ── Geocoding ─────────────────────────────────────────────────────────────────

async function forwardGeocode(streetAddress, city, state = 'CA') {
  const q = city
    ? `${streetAddress}, ${city}, ${state}, USA`
    : `${streetAddress}, ${state}, USA`
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(q)}.json` +
    `?access_token=${MAPBOX_TOKEN}&country=US&types=address,poi&limit=1`
  const res = await fetch(url)
  const json = await res.json()
  const feat = json.features?.[0]
  if (!feat) return null
  const types = feat.place_type || []
  if (!types.some(t => ['address', 'poi'].includes(t))) return null
  const [lng, lat] = feat.center
  if (!isValidCaliforniaCoord(lat, lng)) return null
  return { lat, lng, formattedAddress: feat.place_name }
}

async function reverseGeocode(lat, lng) {
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json` +
    `?access_token=${MAPBOX_TOKEN}&types=address,place&limit=1`
  const res = await fetch(url)
  const json = await res.json()
  return json.features?.[0]?.place_name ?? null
}

// ── Dedup ─────────────────────────────────────────────────────────────────────

function checkDuplicate(park, existingSpots) {
  const nName = normalizeForMatch(park.title)
  const nCity = park.city?.toLowerCase().trim() ?? ''

  let closestA = null   // Rule A: within 300m
  let flagSpot  = null  // Flag: 300-1000m skatepark

  for (const ex of existingSpots) {
    // Rule C: same street address
    if (park.formattedAddress && ex.address) {
      const a1 = park.formattedAddress.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
      const a2 = ex.address.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
      if (a1.length > 4 && a1 === a2) {
        return { isDup: true, rule: 'C', spot: ex, distance: 0 }
      }
    }

    // Rule B: same city + matching name (ANY distance)
    if (nName.length >= 3 && nCity) {
      const exCity = cityFromAddress(ex.address) ?? ''
      const citiesMatch = exCity && (exCity.includes(nCity) || nCity.includes(exCity))
      if (citiesMatch) {
        const nEx = normalizeForMatch(ex.title)
        if (nEx.length >= 3 && nEx === nName) {
          const dist = (ex.latitude && ex.longitude && park.lat && park.lng)
            ? Math.round(haversineMeters(park.lat, park.lng, ex.latitude, ex.longitude))
            : null
          return { isDup: true, rule: 'B', spot: ex, distance: dist }
        }
      }
    }

    if (!ex.latitude || !ex.longitude || !park.lat || !park.lng) continue
    const dist = haversineMeters(park.lat, park.lng, ex.latitude, ex.longitude)

    // Rule A: within 300m
    if (dist <= 300) {
      if (!closestA || dist < closestA.dist) closestA = { spot: ex, dist: Math.round(dist) }
      continue
    }

    // Flag: 300-1000m skatepark
    if (dist <= 1000 && ex.type === 'Skatepark') {
      if (!flagSpot || dist < flagSpot.dist) flagSpot = { spot: ex, dist: Math.round(dist) }
    }
  }

  if (closestA) return { isDup: true, rule: 'A', spot: closestA.spot, distance: closestA.dist }
  return { isDup: false, flagSpot }
}

// ── Supabase ──────────────────────────────────────────────────────────────────

async function loadAllSpots(admin) {
  console.log('Loading all existing spots...')
  const spots = []
  let page = 0
  while (true) {
    const { data, error } = await admin
      .from('spots')
      .select('id, title, slug, latitude, longitude, address, type')
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(`Load spots page ${page}: ${error.message}`)
    if (!data?.length) break
    spots.push(...data)
    if (data.length < 1000) break
    page++
  }
  console.log(`Loaded ${spots.length} existing spots`)
  return spots
}

async function getUserId(admin) {
  const { data: { users }, error } = await admin.auth.admin.listUsers({ perPage: 1000 })
  if (error) throw new Error(`listUsers: ${error.message}`)
  const user = users.find(u => u.email === 'taylorselgas@gmail.com')
  if (!user) throw new Error('taylorselgas@gmail.com not found')
  return user.id
}

async function insertSpot(admin, park, userId) {
  const payload = {
    title:              park.title,
    slug:               park.slug,
    type:               'Skatepark',
    features:           [],
    bust_rating:        null,
    lighting:           null,
    is_multi_spot:      false,
    description:        '',
    address:            park.formattedAddress || '',
    latitude:           park.lat,
    longitude:          park.lng,
    photos:             [],
    added_by:           userId,
    moderation_status:  'approved',
    visibility:         'public',
    credit_name:        null,
    credit_url:         null,
  }
  const { data: spot, error } = await admin.from('spots').insert(payload).select().single()
  if (error || !spot) throw new Error(`Insert failed: ${error?.message}`)
  return spot
}

// ── Google Drive Folders ──────────────────────────────────────────────────────

function createDriveFolder(city, spotTitle, spotSlug, spotId) {
  const safeCity   = sanitizeFolderName(city)
  const safeTitle  = sanitizeFolderName(spotTitle)
  const folderName = `${safeTitle} [${spotSlug}]`
  const parkFolder = `${DRIVE_BASE}/${safeCity}/${folderName}`
  const addedPath  = `${parkFolder}/_added`
  mkdirSync(addedPath, { recursive: true })
  return { parkFolder, addedPath }
}

// ── Progress File ─────────────────────────────────────────────────────────────

function loadData() {
  if (!existsSync(DATA_FILE)) return { regional_pages: [], parks: [], scrape_complete: false }
  try { return JSON.parse(readFileSync(DATA_FILE, 'utf8')) }
  catch { return { regional_pages: [], parks: [], scrape_complete: false } }
}

function saveData(data) {
  data.last_updated = new Date().toISOString()
  writeFileSync(DATA_FILE, JSON.stringify(data, null, 2))
}

// ── HTML Report ───────────────────────────────────────────────────────────────

function buildHtmlReport(data) {
  const added       = data.parks.filter(p => p.action === 'added')
  const flagged     = data.parks.filter(p => p.action === 'added' && p.flag_spot)
  const skippedDup  = data.parks.filter(p => p.action === 'skipped-dup')
  const skippedOther= data.parks.filter(p => p.action === 'skipped-other' || p.action === 'dry-run')

  const spotLink = (slug, text) =>
    slug ? `<a href="https://www.seshwars.com/spots/${htmlEsc(slug)}" target="_blank">${htmlEsc(text)}</a>`
         : htmlEsc(text)

  const addedRows = added.map(p => `
    <tr>
      <td>${spotLink(p.spot_slug, p.title || p.name || '')}</td>
      <td>${htmlEsc(p.city || '')}</td>
      <td>${htmlEsc(p.spot_slug || '')}</td>
    </tr>`).join('') || '<tr><td colspan="3" class="none">None</td></tr>'

  const flaggedRows = flagged.map(p => `
    <tr>
      <td>${spotLink(p.spot_slug, p.title || '')}</td>
      <td>${spotLink(p.flag_spot?.slug, p.flag_spot?.title || '')}</td>
      <td>${p.flag_spot?.dist ?? ''}m</td>
    </tr>`).join('') || '<tr><td colspan="3" class="none">None</td></tr>'

  const dupRows = skippedDup.map(p => `
    <tr>
      <td><a href="${htmlEsc(p.url)}" target="_blank">${htmlEsc(p.name || p.url)}</a></td>
      <td>${spotLink(p.matched_spot?.slug, p.matched_spot?.title || '')}</td>
      <td>${p.matched_spot?.distance != null ? p.matched_spot.distance + 'm' : '—'}</td>
      <td>Rule ${htmlEsc(p.matched_spot?.rule || '?')}</td>
    </tr>`).join('') || '<tr><td colspan="4" class="none">None</td></tr>'

  const otherRows = skippedOther.map(p => `
    <tr>
      <td><a href="${htmlEsc(p.url)}" target="_blank">${htmlEsc(p.name || p.url)}</a></td>
      <td>${htmlEsc(p.skip_reason || p.action || '')}</td>
    </tr>`).join('') || '<tr><td colspan="2" class="none">None</td></tr>'

  const h = (label, count) =>
    `<h2 style="background:#d4785a;color:#fff;font-weight:bold;padding:10px 16px;margin:28px 0 8px;border-radius:4px;">${htmlEsc(label)} (${count})</h2>`

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>California Skatepark Import</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 1200px; margin: 24px auto; padding: 0 16px; }
  h1   { font-size: 1.5em; }
  .meta { color: #555; font-size: .9em; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: .9em; }
  th { text-align: left; border-bottom: 2px solid #ddd; padding: 6px 10px; }
  td { padding: 6px 10px; border-bottom: 1px solid #eee; }
  tr:hover td { background: #fff8f6; }
  a { color: #d4785a; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .none { color: #aaa; font-style: italic; }
</style>
</head>
<body>
<h1>California Skatepark Import</h1>
<div class="meta">
  Generated ${new Date().toISOString().slice(0,16).replace('T',' ')} ·
  ${added.length} added · ${flagged.length} flagged ·
  ${skippedDup.length} skipped (dup) · ${skippedOther.length} skipped (other)
  <br>Regional pages: ${data.regional_pages.map(u => `<a href="${htmlEsc(u)}" target="_blank">${htmlEsc(u)}</a>`).join(', ')}
</div>

${h('Added', added.length)}
<table>
  <thead><tr><th>Title</th><th>City</th><th>Slug</th></tr></thead>
  <tbody>${addedRows}</tbody>
</table>

${h('Flagged as Possible Duplicates', flagged.length)}
<table>
  <thead><tr><th>New Spot</th><th>Nearby Existing Spot</th><th>Distance</th></tr></thead>
  <tbody>${flaggedRows}</tbody>
</table>

${h('Skipped as Duplicates', skippedDup.length)}
<table>
  <thead><tr><th>Listing Name</th><th>Matched Spot</th><th>Distance</th><th>Rule</th></tr></thead>
  <tbody>${dupRows}</tbody>
</table>

${h('Skipped for Other Reasons', skippedOther.length)}
<table>
  <thead><tr><th>Listing</th><th>Reason</th></tr></thead>
  <tbody>${otherRows}</tbody>
</table>
</body>
</html>`
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\nSesh Wars — Concrete Disciples California Import')
  console.log('─'.repeat(70))
  if (DRY_RUN) console.log('MODE: DRY RUN (no spots will be inserted)\n')

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const userId = await getUserId(admin)
  console.log(`User ID: ${userId}`)

  let data = loadData()

  // ── Phase 1: Scrape ────────────────────────────────────────────────────────
  if (!SKIP_SCRAPE && !data.scrape_complete) {
    console.log('\n── Phase 1: Scraping ──')

    if (!data.regional_pages?.length) {
      data.regional_pages = await discoverCaliforniaPages()
      saveData(data)
    } else {
      console.log(`Using ${data.regional_pages.length} known regional pages`)
    }

    if (!data.parks) data.parks = []
    const seenUrls = new Set(data.parks.map(p => p.url))

    for (const regionUrl of data.regional_pages) {
      const { active, closed } = await collectRegionalPage(regionUrl)

      // Record closed-in-listing entries
      for (const url of closed) {
        if (!seenUrls.has(url)) {
          seenUrls.add(url)
          data.parks.push({
            url, name: null, rawAddress: '', city: null, state: 'CA',
            lat: null, lng: null, formattedAddress: null,
            skip_reason: 'closed-on-listing-page', matched_spot: null,
            spot_id: null, spot_slug: null, spot_title: null, title: null, slug: null,
            action: 'skipped-other', regional_page: regionUrl, flag_spot: null, drive_folder: null,
          })
        }
      }

      // Parse each active park page
      for (const url of active) {
        if (seenUrls.has(url)) {
          console.log(`  SKIP (seen): ${url}`)
          continue
        }
        // Skip submission / non-park pages
        if (isNonParkUrl(url)) {
          console.log(`  SKIP (non-park): ${url}`)
          seenUrls.add(url)
          continue
        }
        seenUrls.add(url)
        console.log(`  Parsing: ${url}`)

        try {
          const info = await parseParkPage(url)
          const entry = {
            url,
            name:            info.rawTitle,
            rawAddress:      info.rawAddress || '',
            city:            info.city,
            state:           'CA',
            lat:             info.lat,
            lng:             info.lng,
            formattedAddress: null,
            skip_reason:     null,
            matched_spot:    null,
            spot_id:         null,
            spot_slug:       null,
            spot_title:      null,
            title:           null,
            slug:            null,
            action:          info.status !== 'active' ? 'skipped-other' : null,
            skip_reason:     info.status !== 'active' ? `status-${info.status}` : null,
            regional_page:   regionUrl,
            flag_spot:       null,
            drive_folder:    null,
            scraped_at:      new Date().toISOString(),
          }
          data.parks.push(entry)
          console.log(`    ${info.rawTitle || '(no title)'} | city:${info.city} | coords:${info.lat},${info.lng} | ${info.status}`)
        } catch (err) {
          console.error(`    SCRAPE FAILED: ${err.message}`)
          data.parks.push({
            url, name: null, rawAddress: '', city: null, state: 'CA',
            lat: null, lng: null, formattedAddress: null,
            skip_reason: `scrape-error: ${err.message}`, matched_spot: null,
            spot_id: null, spot_slug: null, spot_title: null, title: null, slug: null,
            action: 'skipped-other', regional_page: regionUrl, flag_spot: null, drive_folder: null,
            scraped_at: new Date().toISOString(),
          })
        }
        saveData(data)
      }
    }

    data.scrape_complete = true
    saveData(data)
    const activeParsed = data.parks.filter(p => p.action !== 'skipped-other').length
    console.log(`\nScrape complete: ${data.parks.length} total (${activeParsed} active)`)
  } else {
    console.log(`\nScrape: skipped (${data.parks?.length ?? 0} parks in progress file)`)
  }

  if (SKIP_IMPORT) {
    writeHtmlAndOpen(data)
    return
  }

  // ── Phase 2: Geocode + Dedup + Import ─────────────────────────────────────
  console.log('\n── Phase 2: Geocode + Import ──')
  const existingSpots = await loadAllSpots(admin)

  let cntAdded = 0, cntSkippedDup = 0, cntSkippedOther = 0, cntFlagged = 0

  for (const park of data.parks) {
    // Resume: skip already processed
    if (park.action) {
      if (park.action === 'added')       cntAdded++
      else if (park.action === 'skipped-dup') cntSkippedDup++
      else                               cntSkippedOther++
      if (park.flag_spot)                cntFlagged++
      continue
    }

    const shortUrl = park.url.replace(/.*usa-skateparks-guide\//, '').replace(/\/$/, '')
    console.log(`\n  [${shortUrl}]`)

    // Need title
    if (!park.name) {
      park.action = 'skipped-other'; park.skip_reason = 'no-title'
      saveData(data); cntSkippedOther++; continue
    }

    // Geocode if no coordinates
    if (!park.lat || !park.lng) {
      if (!park.rawAddress && !park.city) {
        park.action = 'skipped-other'; park.skip_reason = 'no-coordinates-or-address'
        saveData(data); cntSkippedOther++; continue
      }
      const addr = park.rawAddress || park.city
      console.log(`    Forward geocoding: "${addr}"`)
      const geo = await forwardGeocode(addr, park.rawAddress ? park.city : null, 'CA')
      await sleep(400)
      if (!geo) {
        park.action = 'skipped-other'; park.skip_reason = 'geocode-failed'
        saveData(data); cntSkippedOther++; continue
      }
      park.lat = geo.lat
      park.lng = geo.lng
      park.formattedAddress = geo.formattedAddress
      // Extract city from geocoded address if we didn't have one
      if (!park.city) {
        park.city = cityFromAddress(geo.formattedAddress) || null
        if (park.city) park.city = park.city.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
      }
      console.log(`    Geocoded: ${park.lat}, ${park.lng}`)
    }

    // Reverse geocode for formatted address (if we have coords but no address yet)
    if (!park.formattedAddress) {
      park.formattedAddress = await reverseGeocode(park.lat, park.lng)
      await sleep(400)
      // Extract city from reverse geocoded address if still missing
      if (!park.city && park.formattedAddress) {
        const c = cityFromAddress(park.formattedAddress)
        if (c) park.city = c.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
      }
    }
    if (!park.formattedAddress) park.formattedAddress = ''

    // Build title
    const city = park.city || 'California'
    park.title = titleForSpot(park.name, city)
    console.log(`    Title: ${park.title} | City: ${city}`)
    console.log(`    Address: ${park.formattedAddress}`)

    // Dedup
    const dup = checkDuplicate(park, existingSpots)
    if (dup.isDup) {
      console.log(`    SKIP (dup Rule ${dup.rule}): "${dup.spot.title}" ~${dup.distance}m`)
      park.action = 'skipped-dup'
      park.matched_spot = { id: dup.spot.id, title: dup.spot.title, slug: dup.spot.slug, distance: dup.distance, rule: dup.rule }
      saveData(data); cntSkippedDup++; continue
    }
    if (dup.flagSpot) {
      console.log(`    FLAG: nearby skatepark "${dup.flagSpot.spot.title}" ~${dup.flagSpot.dist}m`)
      park.flag_spot = { id: dup.flagSpot.spot.id, title: dup.flagSpot.spot.title, slug: dup.flagSpot.spot.slug, dist: dup.flagSpot.dist }
    }

    // Generate slug
    park.slug = slugify(park.title, Math.random().toString(36).slice(2, 6))

    if (DRY_RUN) {
      console.log(`    DRY RUN: would insert slug=${park.slug}`)
      park.action = 'dry-run'
      saveData(data); continue
    }

    // Insert
    try {
      const spot = await insertSpot(admin, park, userId)
      park.spot_id    = spot.id
      park.spot_slug  = spot.slug
      park.spot_title = spot.title
      park.action     = 'added'

      // Print field verification
      const fields = [
        ['id',                spot.id],
        ['slug',              spot.slug],
        ['title',             spot.title],
        ['type',              spot.type],
        ['features',          JSON.stringify(spot.features)],
        ['lighting',          spot.lighting],
        ['description',       JSON.stringify(spot.description)],
        ['address',           spot.address],
        ['lat/lng',           `${spot.latitude}, ${spot.longitude}`],
        ['photos',            (spot.photos || []).length],
        ['visibility',        spot.visibility],
        ['moderation_status', spot.moderation_status],
        ['added_by',          spot.added_by],
        ['credit_name',       spot.credit_name],
      ]
      for (const [k, v] of fields) console.log(`      ${k.padEnd(20)}: ${v}`)

      // Add to in-memory list for subsequent dedup
      existingSpots.push({ id: spot.id, title: spot.title, slug: spot.slug, latitude: spot.latitude, longitude: spot.longitude, address: spot.address, type: 'Skatepark' })

      cntAdded++
      if (park.flag_spot) cntFlagged++
      console.log(`    ✓ Added`)
    } catch (err) {
      console.error(`    ✗ Insert failed: ${err.message}`)
      park.action = 'skipped-other'; park.skip_reason = `insert-error: ${err.message}`
      cntSkippedOther++
    }
    saveData(data)
  }

  // ── Phase 3: Drive Folders ─────────────────────────────────────────────────
  console.log('\n── Phase 3: Drive folders ──')
  const foldersJson = existsSync(FOLDERS_FILE)
    ? JSON.parse(readFileSync(FOLDERS_FILE, 'utf8'))
    : {}

  let cntFolders = 0
  for (const park of data.parks.filter(p => p.action === 'added' && !p.drive_folder)) {
    const city = park.city || (park.formattedAddress?.split(',')[1]?.trim()) || 'Unknown'
    try {
      const { parkFolder, addedPath } = createDriveFolder(city, park.spot_title, park.spot_slug, park.spot_id)
      park.drive_folder = parkFolder
      foldersJson[addedPath] = park.spot_id
      cntFolders++
      console.log(`  ${addedPath}`)
    } catch (err) {
      console.error(`  Folder error for "${park.spot_title}": ${err.message}`)
    }
    saveData(data)
  }
  writeFileSync(FOLDERS_FILE, JSON.stringify(foldersJson, null, 2))
  console.log(`${cntFolders} folder(s) created/verified`)

  // ── Phase 4: HTML Report ───────────────────────────────────────────────────
  writeHtmlAndOpen(data)

  // ── Summary ────────────────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(70))
  console.log('CALIFORNIA IMPORT SUMMARY')
  console.log(`  Regional pages found : ${data.regional_pages.length}`)
  for (const p of data.regional_pages) console.log(`    ${p}`)
  console.log(`  Total parks found    : ${data.parks.length}`)
  console.log(`  Added                : ${cntAdded}`)
  console.log(`  Flagged (added+near) : ${cntFlagged}`)
  console.log(`  Skipped (dup)        : ${cntSkippedDup}`)
  console.log(`  Skipped (other)      : ${cntSkippedOther}`)
  console.log(`  Drive folders        : ${cntFolders}`)
  console.log(`  Report               : ${HTML_FILE}`)
}

function writeHtmlAndOpen(data) {
  const html = buildHtmlReport(data)
  writeFileSync(HTML_FILE, html)
  console.log(`\nReport written: ${HTML_FILE}`)
  try { execSync(`open "${HTML_FILE}"`) } catch {}
}

main().catch(err => {
  console.error('\nFATAL:', err.message)
  console.error(err.stack)
  process.exit(1)
})
