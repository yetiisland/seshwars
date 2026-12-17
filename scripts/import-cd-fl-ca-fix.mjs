#!/usr/bin/env node
/**
 * import-cd-fl-ca-fix.mjs
 *
 * Follows ALL pagination (?pg=N) on CD guide pages for CA and FL,
 * imports missing parks, skips city-level-only geocodes, and retries
 * previously city-level-skipped FL parks.
 *
 * Usage:
 *   node scripts/import-cd-fl-ca-fix.mjs [--dry-run] [--skip-scrape] [--skip-import]
 *
 * Credentials: .env → VITE_SUPABASE_URL, VITE_MAPBOX_TOKEN
 *              .env.import.local → SUPABASE_SERVICE_ROLE_KEY
 *
 * Progress: scripts/import-output/cd-fl-ca-fix.json
 * Report:   scripts/import-output/cd-fl-ca-fix.html
 * Folders:  appended to scripts/import-output/park-photo-folders.json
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
const SUPABASE_URL    = env.VITE_SUPABASE_URL
const SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY
const MAPBOX_TOKEN    = env.VITE_MAPBOX_TOKEN
if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !MAPBOX_TOKEN) {
  console.error('Missing VITE_SUPABASE_URL / VITE_MAPBOX_TOKEN (from .env) and SUPABASE_SERVICE_ROLE_KEY (.env.import.local)')
  process.exit(1)
}

// ── Paths ─────────────────────────────────────────────────────────────────────
const OUTPUT_DIR    = 'scripts/import-output'
const DATA_FILE     = `${OUTPUT_DIR}/cd-fl-ca-fix.json`
const HTML_FILE     = `${OUTPUT_DIR}/cd-fl-ca-fix.html`
const FOLDERS_FILE  = `${OUTPUT_DIR}/park-photo-folders.json`
const CA_PREV_FILE  = `${OUTPUT_DIR}/cd-california.json`
const FL_PREV_FILE  = `${OUTPUT_DIR}/cd-florida.json`
const DRIVE_BASE    = {
  CA: '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos/California',
  FL: '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos/Florida',
}

mkdirSync(OUTPUT_DIR, { recursive: true })

// ── CLI ───────────────────────────────────────────────────────────────────────
const args        = process.argv.slice(2)
const DRY_RUN     = args.includes('--dry-run')
const SKIP_SCRAPE = args.includes('--skip-scrape')
const SKIP_IMPORT = args.includes('--skip-import')

// ── Guide page sources ────────────────────────────────────────────────────────
const SOURCES = [
  { state: 'CA', regionUrl: 'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/northern-california/' },
  { state: 'CA', regionUrl: 'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/southern-california/' },
  { state: 'FL', regionUrl: 'https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/florida-skateparks/' },
]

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

function urlSlug(url) {
  return url.replace(/\/$/, '').split('/').pop()
}

// ── Coordinate Validation ─────────────────────────────────────────────────────
function isValidStateCoord(lat, lng, state) {
  if (state === 'CA') return lat >= 32.5 && lat <= 42.1 && lng >= -124.5 && lng <= -114.0
  if (state === 'FL') return lat >= 24.4 && lat <= 31.1 && lng >= -87.6 && lng <= -79.9
  return false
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

// ── Parsers ───────────────────────────────────────────────────────────────────
function stripTags(s) { return s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim() }

function extractCoords(html, state) {
  const latM = html.match(/property="place:location:latitude"\s+content="([-\d.]+)"/i) ||
               html.match(/content="([-\d.]+)"\s+property="place:location:latitude"/i)
  const lngM = html.match(/property="place:location:longitude"\s+content="([-\d.]+)"/i) ||
               html.match(/content="([-\d.]+)"\s+property="place:location:longitude"/i)
  if (latM && lngM) {
    const lat = parseFloat(latM[1]), lng = parseFloat(lngM[1])
    if (isValidStateCoord(lat, lng, state)) return { lat, lng, source: 'og' }
  }
  const dc = html.match(/data-dest-coord="([-\d.]+),([-\d.]+)"/)
  if (dc) {
    const lat = parseFloat(dc[1]), lng = parseFloat(dc[2])
    if (isValidStateCoord(lat, lng, state)) return { lat, lng, source: 'data-coord' }
  }
  const pb = html.match(/!3d([-\d.]+)!4d([-\d.]+)/)
  if (pb) {
    const lat = parseFloat(pb[1]), lng = parseFloat(pb[2])
    if (isValidStateCoord(lat, lng, state)) return { lat, lng, source: 'maps-embed' }
  }
  return null
}

function extractOgTitleFields(html) {
  const m = html.match(/property="og:title"\s+content="([^"]+)"/i) ||
            html.match(/content="([^"]+)"\s+property="og:title"/i)
  if (!m) return { parkName: null, city: null }
  const raw = m[1]
  const dashIdx = raw.indexOf(' - ')
  if (dashIdx === -1) return { parkName: raw.trim(), city: null }
  const parkName = raw.slice(0, dashIdx).trim()
  const rest = raw.slice(dashIdx + 3)
  const commaIdx = rest.indexOf(',')
  let city = commaIdx > 0 ? rest.slice(0, commaIdx).trim() : null
  // Normalize city: title-case; strip " - SOMETHING" duplicates
  if (city) {
    city = city.split(' - ')[0].trim()
    city = city.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  }
  return { parkName, city: city || null }
}

function detectStatus(html) {
  if (/category-closed|cat-closed/i.test(html))                               return 'closed'
  if (/category-demolished|category-rip\b/i.test(html))                      return 'closed'
  if (/STATUS:\s*closed/i.test(html))                                         return 'closed'
  if (/permanently\s+closed/i.test(html))                                     return 'closed'
  if (/this\s+park\s+(?:is|has\s+been)\s+(?:closed|demolished)/i.test(html)) return 'closed'
  if (/park\s+is\s+no\s+longer/i.test(html))                                 return 'closed'
  if (/STATUS:\s*under\s+construction/i.test(html))                           return 'construction'
  return 'active'
}

function extractH1(html) {
  const h1 = html.match(/<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i) ||
             html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
  if (h1) return stripTags(h1[1]).trim()
  return null
}

// ── Pagination: CD uses ?pg=N ─────────────────────────────────────────────────
function extractPaginationPages(html, regionUrl) {
  const base = regionUrl.replace(/\?.*$/, '').replace(/\/$/, '')
  const pages = new Set()
  const re = /href="([^"]*pg=(\d+)[^"]*)"/gi
  let m
  while ((m = re.exec(html)) !== null) {
    // Only include links for this region
    if (m[1].includes(base.split('/').slice(-2, -1)[0])) {
      pages.add(parseInt(m[2]))
    }
  }
  return [...pages].filter(n => n > 1).sort((a, b) => a - b)
}

// ── Park Link Extraction ───────────────────────────────────────────────────────
function isNonParkSlug(slug) {
  return /^(new|submit|contact|about|category|tag|page|feed|wp-|search|closed|rip|demolished|\d+)$/.test(slug)
}

function extractParkLinks(html, regionUrl) {
  const base = regionUrl.replace(/\?.*$/, '').replace(/\/$/, '')
  const re = new RegExp(`href="(${escapeRe(base)}/([^/"?#]+)/)"`, 'gi')
  const links = new Set()
  let m
  while ((m = re.exec(html)) !== null) {
    const url = m[1], slug = m[2]
    if (isNonParkSlug(slug)) continue
    links.add(url)
  }
  return [...links]
}

// ── Closed-section Detection ───────────────────────────────────────────────────
function findClosedLinks(html, links) {
  const closedSet = new Set()
  for (const url of links) {
    const idx = html.indexOf(`href="${url}"`)
    if (idx === -1) continue
    const before = html.slice(Math.max(0, idx - 3000), idx)
    const headings = [...before.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)]
    if (!headings.length) continue
    const lastH = stripTags(headings[headings.length - 1][1])
    if (/\b(closed|rip|demolished|no longer|permanently closed)\b/i.test(lastH)) {
      closedSet.add(url)
    }
  }
  return closedSet
}

// ── Load Already-Processed Slugs ──────────────────────────────────────────────
function loadProcessedSlugs() {
  const processed = new Set()

  // CA: all parks that were previously processed (all 50 were added)
  try {
    const caData = JSON.parse(readFileSync(CA_PREV_FILE, 'utf8'))
    for (const p of caData.parks || []) {
      if (p.url) processed.add(`CA:${urlSlug(p.url)}`)
    }
    console.log(`CA prev processed: ${[...processed].filter(s=>s.startsWith('CA:')).length} slugs`)
  } catch (e) { console.warn('Could not load CA prev file:', e.message) }

  // FL: added + skipped_duplicates (not city-level skips — we retry those)
  try {
    const flData = JSON.parse(readFileSync(FL_PREV_FILE, 'utf8'))
    const before = processed.size
    for (const p of flData.added || []) {
      if (p.url) processed.add(`FL:${urlSlug(p.url)}`)
    }
    for (const p of flData.skipped_duplicates || []) {
      if (p.url) processed.add(`FL:${urlSlug(p.url)}`)
    }
    // skipped_other: skip if NOT city-level (don't retry closed/non-park)
    for (const p of flData.skipped_other || []) {
      if (p.url && (!p.reason || !p.reason.includes('city-level'))) {
        processed.add(`FL:${urlSlug(p.url)}`)
      }
    }
    console.log(`FL prev processed: ${[...processed].filter(s=>s.startsWith('FL:')).length} slugs`)
  } catch (e) { console.warn('Could not load FL prev file:', e.message) }

  return processed
}

// Load FL parks that were previously skipped for city-level (we'll retry these)
function loadFlCityLevelSkips() {
  try {
    const flData = JSON.parse(readFileSync(FL_PREV_FILE, 'utf8'))
    return (flData.skipped_other || []).filter(p => p.reason && p.reason.includes('city-level'))
  } catch { return [] }
}

// ── Geocoding ─────────────────────────────────────────────────────────────────
async function forwardGeocode(query, state) {
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
    `?access_token=${MAPBOX_TOKEN}&country=US&types=address,poi&limit=1`
  const res = await fetch(url)
  const json = await res.json()
  const feat = json.features?.[0]
  if (!feat) return null
  const types = feat.place_type || []
  if (!types.some(t => ['address', 'poi'].includes(t))) return null  // city-level only
  const [lng, lat] = feat.center
  if (!isValidStateCoord(lat, lng, state)) return null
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
  let closestA = null
  let flagSpot  = null

  for (const ex of existingSpots) {
    if (park.formattedAddress && ex.address) {
      const a1 = park.formattedAddress.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
      const a2 = ex.address.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
      if (a1.length > 4 && a1 === a2) {
        return { isDup: true, rule: 'C', spot: ex, distance: 0 }
      }
    }
    if (nName.length >= 3 && nCity) {
      const exCity = cityFromAddress(ex.address) ?? ''
      const citiesMatch = exCity && (exCity.includes(nCity) || nCity.includes(exCity))
      if (citiesMatch) {
        const nEx = normalizeForMatch(ex.title)
        if (nEx.length >= 3 && nEx === nName) {
          const dist = (ex.latitude && ex.longitude && park.lat && park.lng)
            ? Math.round(haversineMeters(park.lat, park.lng, ex.latitude, ex.longitude)) : null
          return { isDup: true, rule: 'B', spot: ex, distance: dist }
        }
      }
    }
    if (!ex.latitude || !ex.longitude || !park.lat || !park.lng) continue
    const dist = haversineMeters(park.lat, park.lng, ex.latitude, ex.longitude)
    if (dist <= 300) {
      if (!closestA || dist < closestA.dist) closestA = { spot: ex, dist: Math.round(dist) }
      continue
    }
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
    title:             park.title,
    slug:              park.slug,
    type:              'Skatepark',
    features:          [],
    bust_rating:       null,
    lighting:          null,
    is_multi_spot:     false,
    description:       '',
    address:           park.formattedAddress || '',
    latitude:          park.lat,
    longitude:         park.lng,
    photos:            [],
    added_by:          userId,
    moderation_status: 'approved',
    visibility:        'public',
    credit_name:       null,
    credit_url:        null,
  }
  const { data: spot, error } = await admin.from('spots').insert(payload).select().single()
  if (error || !spot) throw new Error(`Insert failed: ${error?.message}`)
  return spot
}

// ── Drive Folders ─────────────────────────────────────────────────────────────
function createDriveFolder(state, city, spotTitle, spotSlug, spotId) {
  const base      = DRIVE_BASE[state]
  const safeCity  = sanitizeFolderName(city)
  const safeTitle = sanitizeFolderName(spotTitle)
  const folder    = `${safeTitle} [${spotSlug}]`
  const parkFolder = `${base}/${safeCity}/${folder}`
  const addedPath  = `${parkFolder}/_added`
  mkdirSync(addedPath, { recursive: true })
  return { parkFolder, addedPath }
}

// ── Progress ──────────────────────────────────────────────────────────────────
function loadData() {
  if (!existsSync(DATA_FILE)) return { discovery_complete: false, fix_attempts: [], parks: [], import_complete: false }
  try { return JSON.parse(readFileSync(DATA_FILE, 'utf8')) }
  catch { return { discovery_complete: false, fix_attempts: [], parks: [], import_complete: false } }
}

function saveData(data) {
  data.last_updated = new Date().toISOString()
  writeFileSync(DATA_FILE, JSON.stringify(data, null, 2))
}

// ── HTML Report ───────────────────────────────────────────────────────────────
function buildHtmlReport(data) {
  const added        = data.parks.filter(p => p.action === 'added')
  const flagged      = data.parks.filter(p => p.action === 'added' && p.flag_spot)
  const skippedDup   = data.parks.filter(p => p.action === 'skipped-dup')
  const skippedCity  = data.parks.filter(p => p.action === 'skipped-other' && p.skip_reason === 'city-level')
  const fixedPins    = (data.fix_attempts || []).filter(f => f.outcome === 'fixed')
  const stillBad     = (data.fix_attempts || []).filter(f => f.outcome === 'still-city-level' || f.outcome === 'failed')

  const addedCA = added.filter(p => p.state === 'CA')
  const addedFL = added.filter(p => p.state === 'FL')

  const spotLink = (slug, text) =>
    slug ? `<a href="https://www.seshwars.com/spots/${htmlEsc(slug)}" target="_blank">${htmlEsc(text)}</a>`
         : htmlEsc(text)

  const addedRowsCA = addedCA.map(p => `
    <tr><td>${spotLink(p.spot_slug, p.title||'')}</td><td>${htmlEsc(p.city||'')}</td><td>${htmlEsc(p.spot_slug||'')}</td></tr>`
  ).join('') || '<tr><td colspan="3" class="none">None</td></tr>'

  const addedRowsFL = addedFL.map(p => `
    <tr><td>${spotLink(p.spot_slug, p.title||'')}</td><td>${htmlEsc(p.city||'')}</td><td>${htmlEsc(p.spot_slug||'')}</td></tr>`
  ).join('') || '<tr><td colspan="3" class="none">None</td></tr>'

  const flaggedRows = flagged.map(p => `
    <tr><td>${spotLink(p.spot_slug, p.title||'')}</td><td>${htmlEsc(p.state||'')}</td><td>${spotLink(p.flag_spot?.slug, p.flag_spot?.title||'')}</td><td>${p.flag_spot?.dist??''}m</td></tr>`
  ).join('') || '<tr><td colspan="4" class="none">None</td></tr>'

  const dupRows = skippedDup.map(p => `
    <tr>
      <td><a href="${htmlEsc(p.url)}" target="_blank">${htmlEsc(p.name||p.url)}</a></td>
      <td>${htmlEsc(p.state||'')}</td>
      <td>${spotLink(p.matched_spot?.slug, p.matched_spot?.title||'')}</td>
      <td>${p.matched_spot?.distance!=null ? p.matched_spot.distance+'m' : '—'}</td>
      <td>Rule ${htmlEsc(p.matched_spot?.rule||'?')}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="none">None</td></tr>'

  const cityRows = skippedCity.map(p => `
    <tr>
      <td><a href="${htmlEsc(p.url)}" target="_blank">${htmlEsc(p.name||p.url)}</a></td>
      <td>${htmlEsc(p.state||'')}</td>
      <td>${htmlEsc(p.city||'')}</td>
    </tr>`).join('') || '<tr><td colspan="3" class="none">None</td></tr>'

  const fixedRows = fixedPins.map(f => `
    <tr>
      <td>${spotLink(f.slug, f.title||'')}</td>
      <td>${htmlEsc(f.old_address||'')}</td>
      <td>${htmlEsc(f.new_address||'')}</td>
    </tr>`).join('') || '<tr><td colspan="3" class="none">None</td></tr>'

  const badRows = stillBad.map(f => `
    <tr>
      <td><a href="${htmlEsc(f.url)}" target="_blank">${htmlEsc(f.name||f.url)}</a></td>
      <td>${htmlEsc(f.state||'')}</td>
      <td>${htmlEsc(f.outcome||'')}</td>
    </tr>`).join('') || '<tr><td colspan="3" class="none">None</td></tr>'

  const h = (label, count) =>
    `<h2 style="background:#d4785a;color:#fff;font-weight:bold;padding:10px 16px;margin:28px 0 8px;border-radius:4px;">${htmlEsc(label)} (${count})</h2>`

  const sources = SOURCES.map(s =>
    `<a href="${htmlEsc(s.regionUrl)}" target="_blank">${htmlEsc(s.regionUrl.replace(/.*usa-skateparks-guide\//,''))}</a>`
  ).join(', ')

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>CD CA + FL Fix Import</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 1200px; margin: 24px auto; padding: 0 16px; }
  h1 { font-size: 1.5em; }
  .meta { color: #555; font-size: .9em; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: .9em; }
  th { text-align: left; border-bottom: 2px solid #ddd; padding: 6px 10px; }
  td { padding: 6px 10px; border-bottom: 1px solid #eee; }
  tr:hover td { background: #fff8f6; }
  a { color: #d4785a; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .none { color: #aaa; font-style: italic; }
  .sub { font-size: .95em; font-weight: 600; margin: 16px 0 4px; color: #555; }
</style>
</head>
<body>
<h1>Concrete Disciples — CA + FL Fix Import</h1>
<div class="meta">
  Generated ${new Date().toISOString().slice(0,16).replace('T',' ')} ·
  ${added.length} added (${addedCA.length} CA, ${addedFL.length} FL) ·
  ${flagged.length} flagged · ${skippedDup.length} dup · ${skippedCity.length} city-level skipped ·
  ${fixedPins.length} pins fixed · ${stillBad.length} need manual fix
  <br>Sources: ${sources}
</div>

${h('1 · Newly Added — California', addedCA.length)}
<table>
  <thead><tr><th>Title</th><th>City</th><th>Slug</th></tr></thead>
  <tbody>${addedRowsCA}</tbody>
</table>

${h('1 · Newly Added — Florida', addedFL.length)}
<table>
  <thead><tr><th>Title</th><th>City</th><th>Slug</th></tr></thead>
  <tbody>${addedRowsFL}</tbody>
</table>

${h('2 · Flagged as Possible Duplicates', flagged.length)}
<table>
  <thead><tr><th>New Spot</th><th>State</th><th>Nearby Existing Spot</th><th>Distance</th></tr></thead>
  <tbody>${flaggedRows}</tbody>
</table>

${h('3 · Skipped as Duplicates', skippedDup.length)}
<table>
  <thead><tr><th>Listing Name</th><th>State</th><th>Matched Spot</th><th>Distance</th><th>Rule</th></tr></thead>
  <tbody>${dupRows}</tbody>
</table>

${h('4 · Skipped for City-Level Location', skippedCity.length)}
<table>
  <thead><tr><th>Listing</th><th>State</th><th>City</th></tr></thead>
  <tbody>${cityRows}</tbody>
</table>

${h('5 · City-Level Pins Fixed', fixedPins.length)}
<table>
  <thead><tr><th>Spot</th><th>Old Address</th><th>New Address</th></tr></thead>
  <tbody>${fixedRows}</tbody>
</table>

${h('6 · City-Level Pins — Still Need Manual Fix', stillBad.length)}
<table>
  <thead><tr><th>Listing</th><th>State</th><th>Outcome</th></tr></thead>
  <tbody>${badRows}</tbody>
</table>
</body>
</html>`
}

// ── Collect region page (all pagination) ────────────────────────────────────────
async function collectRegionPages(source) {
  const { state, regionUrl } = source
  console.log(`\n  Region: ${regionUrl}`)
  const html = await fetchHtml(regionUrl)

  let links = extractParkLinks(html, regionUrl)
  const closed = findClosedLinks(html, links)

  // Discover all pagination pages
  const pageNums = extractPaginationPages(html, regionUrl)
  console.log(`  Page 1: ${links.length} park links; pagination pages: ${pageNums.length > 0 ? pageNums.join(',') : 'none'}`)

  for (const pg of pageNums) {
    const pageUrl = `${regionUrl}?pg=${pg}`
    console.log(`  Fetching ?pg=${pg}...`)
    const pageHtml = await fetchHtml(pageUrl)
    const extraLinks = extractParkLinks(pageHtml, regionUrl)
    const extraClosed = findClosedLinks(pageHtml, extraLinks)
    for (const u of extraLinks) {
      if (!links.includes(u)) links.push(u)
      if (extraClosed.has(u)) closed.add(u)
    }
    console.log(`    ?pg=${pg}: ${extraLinks.length} links (cumulative: ${links.length})`)
  }

  const active = [...new Set(links)].filter(u => !closed.has(u))
  console.log(`  Total: ${links.length} unique links (${active.length} active, ${closed.size} in closed sections)`)
  return { state, regionUrl, active, closedCount: closed.size }
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log('\nSesh Wars — CD CA + FL Fix Import (pagination + city-level fix)')
  console.log('─'.repeat(70))
  if (DRY_RUN) console.log('MODE: DRY RUN\n')

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const userId = await getUserId(admin)
  console.log(`User ID: ${userId}`)

  let data = loadData()
  if (!data.fix_attempts) data.fix_attempts = []

  // ── Phase 1: Discover all park URLs via pagination ─────────────────────────
  if (!SKIP_SCRAPE && !data.discovery_complete) {
    console.log('\n── Phase 1: Discovery (all pages with ?pg=N) ──')

    const processedSlugs = loadProcessedSlugs()
    if (!data.parks) data.parks = []
    const seenUrls = new Set(data.parks.map(p => p.url))

    for (const source of SOURCES) {
      const { state, regionUrl, active, closedCount } = await collectRegionPages(source)

      for (const url of active) {
        if (seenUrls.has(url)) continue
        seenUrls.add(url)

        const slug = urlSlug(url)
        const alreadyProcessed = processedSlugs.has(`${state}:${slug}`)

        if (alreadyProcessed) {
          // Skip fetching the page — already in Sesh Wars or was a valid skip
          data.parks.push({
            url, state, region_url: regionUrl, name: null, city: null,
            lat: null, lng: null, formattedAddress: null, title: null, slug: null,
            spot_id: null, spot_slug: null, action: 'skipped-prev-import',
            skip_reason: 'already-processed-in-previous-import',
            matched_spot: null, flag_spot: null, drive_folder: null, scraped_at: new Date().toISOString(),
          })
          continue
        }

        // New park: parse the page
        console.log(`  Parsing [${state}]: ${url}`)
        try {
          const html = await fetchHtml(url)
          const { parkName, city } = extractOgTitleFields(html)
          const coords = extractCoords(html, state)
          const status = detectStatus(html)
          const h1 = extractH1(html)

          data.parks.push({
            url, state, region_url: regionUrl,
            name: parkName || h1,
            city,
            lat: coords?.lat ?? null,
            lng: coords?.lng ?? null,
            coord_source: coords?.source ?? null,
            formattedAddress: null,
            title: null, slug: null, spot_id: null, spot_slug: null,
            action: status !== 'active' ? 'skipped-other' : null,
            skip_reason: status !== 'active' ? `status-${status}` : null,
            matched_spot: null, flag_spot: null, drive_folder: null,
            region_url: regionUrl, scraped_at: new Date().toISOString(),
          })
          console.log(`    ${parkName||h1||'(no title)'} | city:${city} | coords:${coords?.lat??'null'},${coords?.lng??'null'} | ${status}`)
        } catch (err) {
          console.error(`    SCRAPE FAILED: ${err.message}`)
          data.parks.push({
            url, state, region_url: regionUrl, name: null, city: null,
            lat: null, lng: null, formattedAddress: null, title: null, slug: null,
            spot_id: null, spot_slug: null, action: 'skipped-other',
            skip_reason: `scrape-error: ${err.message}`,
            matched_spot: null, flag_spot: null, drive_folder: null, scraped_at: new Date().toISOString(),
          })
        }
        saveData(data)
      }
    }

    data.discovery_complete = true
    saveData(data)

    const newParks = data.parks.filter(p => p.action !== 'skipped-prev-import')
    console.log(`\nDiscovery complete: ${data.parks.length} total (${newParks.length} new, ${data.parks.length - newParks.length} prev-imported)`)
  } else {
    console.log(`\nDiscovery: skipped (${data.parks?.length ?? 0} in progress file)`)
  }

  // ── Phase 2: Fix city-level skipped parks from previous FL import ──────────
  console.log('\n── Phase 2: Fix city-level skips from previous FL import ──')
  const flCitySkips = loadFlCityLevelSkips()
  console.log(`FL city-level skipped parks to retry: ${flCitySkips.length}`)

  for (const prev of flCitySkips) {
    const slug = urlSlug(prev.url)
    const already = data.fix_attempts.find(f => f.url === prev.url)
    if (already) { console.log(`  SKIP (already attempted): ${slug}`); continue }

    console.log(`  Retrying: ${prev.url}`)
    try {
      const html = await fetchHtml(prev.url)
      const { parkName, city } = extractOgTitleFields(html)
      const coords = extractCoords(html, 'FL')

      let lat = null, lng = null, formattedAddress = null, geocodeSrc = null

      if (coords) {
        lat = coords.lat; lng = coords.lng
        formattedAddress = await reverseGeocode(lat, lng)
        await sleep(400)
        geocodeSrc = 'og'
        console.log(`    Found OG coords: ${lat},${lng}`)
      } else {
        // Try forward geocoding name + city
        const name = parkName || prev.name
        const c = city || prev.city
        if (name && c) {
          const q = `${name}, ${c}, FL, USA`
          console.log(`    Forward geocode: "${q}"`)
          const geo = await forwardGeocode(q, 'FL')
          await sleep(400)
          if (geo) {
            lat = geo.lat; lng = geo.lng; formattedAddress = geo.formattedAddress
            geocodeSrc = 'forward'
            console.log(`    Geocoded: ${lat},${lng}`)
          } else {
            console.log(`    Still city-level or failed`)
          }
        }
      }

      if (lat && lng) {
        // This park will be added in Phase 3 as a new park
        // Add it to data.parks if not already there
        const inParks = data.parks.find(p => urlSlug(p.url) === slug && p.state === 'FL')
        if (!inParks) {
          data.parks.push({
            url: prev.url, state: 'FL', region_url: null,
            name: parkName || prev.name, city: city || prev.city,
            lat, lng, coord_source: geocodeSrc, formattedAddress,
            title: null, slug: null, spot_id: null, spot_slug: null,
            action: null, skip_reason: null, matched_spot: null,
            flag_spot: null, drive_folder: null,
            scraped_at: new Date().toISOString(), is_fix_retry: true,
          })
        }
        data.fix_attempts.push({ url: prev.url, name: prev.name, state: 'FL', outcome: 'geocoded-will-import' })
      } else {
        data.fix_attempts.push({ url: prev.url, name: prev.name, state: 'FL', outcome: 'still-city-level' })
      }
    } catch (err) {
      console.error(`    Error: ${err.message}`)
      data.fix_attempts.push({ url: prev.url, name: prev.name, state: 'FL', outcome: 'failed', error: err.message })
    }
    saveData(data)
  }

  if (SKIP_IMPORT) {
    writeHtmlAndOpen(data)
    return
  }

  // ── Phase 3: Geocode + Dedup + Import ─────────────────────────────────────
  console.log('\n── Phase 3: Geocode + Import ──')
  const existingSpots = await loadAllSpots(admin)
  let cntAdded = 0, cntSkippedDup = 0, cntSkippedOther = 0, cntFlagged = 0

  for (const park of data.parks) {
    // Resume: skip already processed
    if (park.action) {
      if (park.action === 'added')           cntAdded++
      else if (park.action === 'skipped-dup') cntSkippedDup++
      else if (park.action !== 'skipped-prev-import') cntSkippedOther++
      if (park.flag_spot) cntFlagged++
      continue
    }

    const shortUrl = urlSlug(park.url)
    console.log(`\n  [${park.state}] ${shortUrl}`)

    if (!park.name) {
      park.action = 'skipped-other'; park.skip_reason = 'no-title'
      saveData(data); cntSkippedOther++; continue
    }

    // Geocode if no coordinates
    if (!park.lat || !park.lng) {
      const c = park.city || ''
      const q = c ? `${park.name}, ${c}, ${park.state}, USA` : `${park.name}, ${park.state}, USA`
      console.log(`    Forward geocode: "${q}"`)
      const geo = await forwardGeocode(q, park.state)
      await sleep(400)
      if (!geo) {
        console.log(`    SKIP: city-level only or geocode failed`)
        park.action = 'skipped-other'; park.skip_reason = 'city-level'
        saveData(data); cntSkippedOther++; continue
      }
      park.lat = geo.lat; park.lng = geo.lng; park.formattedAddress = geo.formattedAddress
      if (!park.city) {
        const c2 = cityFromAddress(geo.formattedAddress)
        if (c2) park.city = c2.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
      }
    }

    // Reverse geocode for address string
    if (!park.formattedAddress) {
      park.formattedAddress = await reverseGeocode(park.lat, park.lng)
      await sleep(400)
      if (!park.city && park.formattedAddress) {
        const c2 = cityFromAddress(park.formattedAddress)
        if (c2) park.city = c2.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
      }
    }
    if (!park.formattedAddress) park.formattedAddress = ''

    // Build title
    const city = park.city || (park.state === 'CA' ? 'California' : 'Florida')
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
      park.action = 'dry-run'; saveData(data); continue
    }

    // Live DB re-check right before insert — prevents concurrent-run duplicates
    {
      const pad = 0.003 // ~300m
      const { data: nearby } = await admin.from('spots').select('id,title,slug,latitude,longitude,address')
        .eq('type', 'Skatepark')
        .gte('latitude', park.lat - pad).lte('latitude', park.lat + pad)
        .gte('longitude', park.lng - pad).lte('longitude', park.lng + pad)
      let liveDup = null
      for (const s of nearby || []) {
        if (!s.latitude || !s.longitude) continue
        const dist = haversineMeters(park.lat, park.lng, s.latitude, s.longitude)
        if (dist <= 300) { liveDup = { spot: s, rule: 'A-live', distance: Math.round(dist) }; break }
      }
      if (!liveDup) {
        const nName = normalizeForMatch(park.title)
        const words = park.title.split(' ').slice(0, 2).join('%')
        const { data: named } = await admin.from('spots').select('id,title,slug,address')
          .eq('type', 'Skatepark').ilike('title', `%${words}%`).limit(20)
        for (const s of named || []) {
          const bState = isValidStateCoord(s.address?.match(/lat.*?(\d+\.\d+)/)?.[1], 0, park.state) ? park.state : null
          if (normalizeForMatch(s.title) === nName) { liveDup = { spot: s, rule: 'B-live', distance: null }; break }
        }
      }
      if (liveDup) {
        console.log(`    SKIP (live dup Rule ${liveDup.rule}): "${liveDup.spot.title}" ~${liveDup.distance ?? '?'}m`)
        park.action = 'skipped-dup'
        park.matched_spot = { id: liveDup.spot.id, title: liveDup.spot.title, slug: liveDup.spot.slug, distance: liveDup.distance, rule: liveDup.rule }
        saveData(data); cntSkippedDup++; continue
      }
    }

    // Insert
    try {
      const spot = await insertSpot(admin, park, userId)
      park.spot_id    = spot.id
      park.spot_slug  = spot.slug
      park.spot_title = spot.title
      park.action     = 'added'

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

  // ── Phase 4: Drive Folders ─────────────────────────────────────────────────
  console.log('\n── Phase 4: Drive folders ──')
  const foldersJson = existsSync(FOLDERS_FILE)
    ? JSON.parse(readFileSync(FOLDERS_FILE, 'utf8'))
    : {}

  let cntFolders = 0
  for (const park of data.parks.filter(p => p.action === 'added' && !p.drive_folder)) {
    const city = park.city || (park.formattedAddress?.split(',')[1]?.trim()) || 'Unknown'
    try {
      const { parkFolder, addedPath } = createDriveFolder(park.state, city, park.spot_title, park.spot_slug, park.spot_id)
      park.drive_folder = parkFolder
      foldersJson[addedPath] = park.spot_id
      cntFolders++
      console.log(`  [${park.state}] ${addedPath}`)
    } catch (err) {
      console.error(`  Folder error for "${park.spot_title}": ${err.message}`)
    }
    saveData(data)
  }
  writeFileSync(FOLDERS_FILE, JSON.stringify(foldersJson, null, 2))
  console.log(`${cntFolders} folder(s) created`)

  // ── Phase 5: HTML Report ───────────────────────────────────────────────────
  writeHtmlAndOpen(data)

  // ── Summary ────────────────────────────────────────────────────────────────
  const addedCA = data.parks.filter(p => p.action === 'added' && p.state === 'CA').length
  const addedFL = data.parks.filter(p => p.action === 'added' && p.state === 'FL').length
  const skippedCity = data.parks.filter(p => p.action === 'skipped-other' && p.skip_reason === 'city-level').length

  console.log('\n' + '═'.repeat(70))
  console.log('SUMMARY')
  console.log(`  Sources         : ${SOURCES.map(s => s.regionUrl.replace(/.*usa-skateparks-guide\//,'')).join(', ')}`)
  console.log(`  Added (CA)      : ${addedCA}`)
  console.log(`  Added (FL)      : ${addedFL}`)
  console.log(`  Flagged         : ${cntFlagged}`)
  console.log(`  Skipped (dup)   : ${cntSkippedDup}`)
  console.log(`  Skipped (city)  : ${skippedCity}`)
  console.log(`  Pins fixed      : ${(data.fix_attempts||[]).filter(f=>f.outcome==='fixed').length}`)
  console.log(`  Drive folders   : ${cntFolders}`)
  console.log(`  Report          : ${HTML_FILE}`)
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
