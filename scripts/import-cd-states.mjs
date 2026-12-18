#!/usr/bin/env node
/**
 * Import active skateparks from concretedisciples.com for a US state.
 *
 * Usage:
 *   node scripts/import-cd-states.mjs --state NY [--dry-run] [--skip-scrape] [--skip-import]
 *
 * Credentials: .env → VITE_SUPABASE_URL, VITE_MAPBOX_TOKEN
 *              .env.import.local → SUPABASE_SERVICE_ROLE_KEY
 *
 * Progress: scripts/import-output/cd-<state>.json
 * Report:   scripts/import-output/cd-<state>.html
 * Folders:  appended to scripts/import-output/park-photo-folders.json
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { normalizeTitle, titleForSpot } from './lib/skatepark-title.mjs'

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
const SUPABASE_URL     = env.VITE_SUPABASE_URL
const SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY
const MAPBOX_TOKEN     = env.VITE_MAPBOX_TOKEN
if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !MAPBOX_TOKEN) {
  console.error('Missing env vars — check .env and .env.import.local')
  process.exit(1)
}

// ── CLI ───────────────────────────────────────────────────────────────────────
const args        = process.argv.slice(2)
const DRY_RUN     = args.includes('--dry-run')
const SKIP_SCRAPE = args.includes('--skip-scrape')
const SKIP_IMPORT = args.includes('--skip-import')
const stateIdx    = args.indexOf('--state')
const STATE_CODE  = stateIdx !== -1 ? args[stateIdx + 1]?.toUpperCase() : null

if (!STATE_CODE) {
  console.error('Usage: node scripts/import-cd-states.mjs --state <CODE> [--dry-run] [--skip-scrape] [--skip-import]')
  process.exit(1)
}

const DONE_STATES = new Set(['CA', 'FL', 'TX'])
if (DONE_STATES.has(STATE_CODE)) {
  console.error(`${STATE_CODE} is already imported. Skipping.`)
  process.exit(0)
}

// ── State info ────────────────────────────────────────────────────────────────
const STATE_INFO = {
  AL: { name:'Alabama',         driveFolder:'Alabama',          latMin:30.1,latMax:35.1,lngMin:-88.6,lngMax:-84.9, patterns:['alabama'] },
  AK: { name:'Alaska',          driveFolder:'Alaska',           latMin:51.0,latMax:71.5,lngMin:-180, lngMax:-129,  patterns:['alaska'] },
  AZ: { name:'Arizona',         driveFolder:'Arizona',          latMin:31.3,latMax:37.1,lngMin:-114.9,lngMax:-109.0, patterns:['arizona'] },
  AR: { name:'Arkansas',        driveFolder:'Arkansas',         latMin:33.0,latMax:36.6,lngMin:-94.7,lngMax:-89.6, patterns:['arkansas'] },
  CO: { name:'Colorado',        driveFolder:'Colorado',         latMin:36.9,latMax:41.1,lngMin:-109.1,lngMax:-102.0, patterns:['colorado'] },
  CT: { name:'Connecticut',     driveFolder:'Connecticut',      latMin:40.9,latMax:42.1,lngMin:-73.7,lngMax:-71.8, patterns:['connecticut'] },
  DC: { name:'Washington DC',   driveFolder:'Washington DC',    latMin:38.8,latMax:39.0,lngMin:-77.2,lngMax:-76.9, patterns:['washington-dc','district-of-columbia'] },
  DE: { name:'Delaware',        driveFolder:'Delaware',         latMin:38.4,latMax:39.9,lngMin:-75.8,lngMax:-75.0, patterns:['delaware'] },
  GA: { name:'Georgia',         driveFolder:'Georgia',          latMin:30.4,latMax:35.0,lngMin:-85.7,lngMax:-80.8, patterns:['georgia'] },
  HI: { name:'Hawaii',          driveFolder:'Hawaii',           latMin:18.9,latMax:22.3,lngMin:-160.3,lngMax:-154.7, patterns:['hawaii'] },
  ID: { name:'Idaho',           driveFolder:'Idaho',            latMin:41.9,latMax:49.1,lngMin:-117.3,lngMax:-111.0, patterns:['idaho'] },
  IL: { name:'Illinois',        driveFolder:'Illinois',         latMin:36.9,latMax:42.6,lngMin:-91.5,lngMax:-87.0, patterns:['illinois'] },
  IN: { name:'Indiana',         driveFolder:'Indiana',          latMin:37.8,latMax:41.8,lngMin:-88.1,lngMax:-84.8, patterns:['indiana'] },
  IA: { name:'Iowa',            driveFolder:'Iowa',             latMin:40.4,latMax:43.5,lngMin:-96.6,lngMax:-90.1, patterns:['iowa'] },
  KS: { name:'Kansas',          driveFolder:'Kansas',           latMin:36.9,latMax:40.1,lngMin:-102.1,lngMax:-94.6, patterns:['kansas'] },
  KY: { name:'Kentucky',        driveFolder:'Kentucky',         latMin:36.5,latMax:39.2,lngMin:-89.6,lngMax:-81.9, patterns:['kentucky'] },
  LA: { name:'Louisiana',       driveFolder:'Louisiana',        latMin:28.9,latMax:33.1,lngMin:-94.1,lngMax:-88.8, patterns:['louisiana'] },
  ME: { name:'Maine',           driveFolder:'Maine',            latMin:43.0,latMax:47.5,lngMin:-71.2,lngMax:-66.9, patterns:['maine'] },
  MD: { name:'Maryland',        driveFolder:'Maryland',         latMin:37.9,latMax:39.8,lngMin:-79.5,lngMax:-74.9, patterns:['maryland'] },
  MA: { name:'Massachusetts',   driveFolder:'Massachusetts',    latMin:41.2,latMax:42.9,lngMin:-73.5,lngMax:-69.9, patterns:['massachusetts'] },
  MI: { name:'Michigan',        driveFolder:'Michigan',         latMin:41.7,latMax:48.3,lngMin:-90.5,lngMax:-82.1, patterns:['michigan'] },
  MN: { name:'Minnesota',       driveFolder:'Minnesota',        latMin:43.5,latMax:49.4,lngMin:-97.2,lngMax:-89.5, patterns:['minnesota'] },
  MS: { name:'Mississippi',     driveFolder:'Mississippi',      latMin:30.2,latMax:35.1,lngMin:-91.7,lngMax:-88.1, patterns:['mississippi'] },
  MO: { name:'Missouri',        driveFolder:'Missouri',         latMin:36.0,latMax:40.6,lngMin:-95.8,lngMax:-89.1, patterns:['missouri'] },
  MT: { name:'Montana',         driveFolder:'Montana',          latMin:44.4,latMax:49.1,lngMin:-116.1,lngMax:-104.0, patterns:['montana'] },
  NE: { name:'Nebraska',        driveFolder:'Nebraska',         latMin:40.0,latMax:43.0,lngMin:-104.1,lngMax:-95.3, patterns:['nebraska'] },
  NV: { name:'Nevada',          driveFolder:'Nevada',           latMin:35.0,latMax:42.1,lngMin:-120.0,lngMax:-114.0, patterns:['nevada'] },
  NH: { name:'New Hampshire',   driveFolder:'New Hampshire',    latMin:42.7,latMax:45.3,lngMin:-72.6,lngMax:-70.6, patterns:['new-hampshire'] },
  NJ: { name:'New Jersey',      driveFolder:'New Jersey',       latMin:38.9,latMax:41.4,lngMin:-75.6,lngMax:-73.9, patterns:['new-jersey'] },
  NM: { name:'New Mexico',      driveFolder:'New Mexico',       latMin:31.3,latMax:37.1,lngMin:-109.1,lngMax:-103.0, patterns:['new-mexico'] },
  NY: { name:'New York',        driveFolder:'New York',         latMin:40.5,latMax:45.1,lngMin:-79.8,lngMax:-71.9, patterns:['new-york','long-island','nyc','upstate-new-york'] },
  NC: { name:'North Carolina',  driveFolder:'North Carolina',   latMin:33.8,latMax:36.6,lngMin:-84.4,lngMax:-75.5, patterns:['north-carolina'] },
  ND: { name:'North Dakota',    driveFolder:'North Dakota',     latMin:45.9,latMax:49.1,lngMin:-104.2,lngMax:-96.6, patterns:['north-dakota'] },
  OH: { name:'Ohio',            driveFolder:'Ohio',             latMin:38.4,latMax:42.3,lngMin:-84.9,lngMax:-80.5, patterns:['ohio'] },
  OK: { name:'Oklahoma',        driveFolder:'Oklahoma',         latMin:33.6,latMax:37.1,lngMin:-103.1,lngMax:-94.4, patterns:['oklahoma'] },
  OR: { name:'Oregon',          driveFolder:'Oregon',           latMin:41.9,latMax:46.3,lngMin:-124.6,lngMax:-116.5, patterns:['oregon'] },
  PA: { name:'Pennsylvania',    driveFolder:'Pennsylvania',     latMin:39.7,latMax:42.5,lngMin:-80.5,lngMax:-74.7, patterns:['pennsylvania'] },
  RI: { name:'Rhode Island',    driveFolder:'Rhode Island',     latMin:41.1,latMax:42.1,lngMin:-71.9,lngMax:-71.1, patterns:['rhode-island'] },
  SC: { name:'South Carolina',  driveFolder:'South Carolina',   latMin:32.0,latMax:35.3,lngMin:-83.4,lngMax:-78.5, patterns:['south-carolina'] },
  SD: { name:'South Dakota',    driveFolder:'South Dakota',     latMin:42.5,latMax:45.9,lngMin:-104.1,lngMax:-96.4, patterns:['south-dakota'] },
  TN: { name:'Tennessee',       driveFolder:'Tennessee',        latMin:35.0,latMax:36.8,lngMin:-90.4,lngMax:-81.6, patterns:['tennessee'] },
  UT: { name:'Utah',            driveFolder:'Utah',             latMin:37.0,latMax:42.1,lngMin:-114.1,lngMax:-109.0, patterns:['utah'] },
  VT: { name:'Vermont',         driveFolder:'Vermont',          latMin:42.7,latMax:45.1,lngMin:-73.5,lngMax:-71.5, patterns:['vermont'] },
  VA: { name:'Virginia',        driveFolder:'Virginia',         latMin:36.5,latMax:39.5,lngMin:-83.7,lngMax:-75.2, patterns:['virginia'], excludePatterns:['west-virginia'] },
  WA: { name:'Washington',      driveFolder:'Washington',       latMin:45.5,latMax:49.1,lngMin:-124.9,lngMax:-116.9, patterns:['washington'], excludePatterns:['washington-dc','washington-d-c','district-of-columbia'] },
  WV: { name:'West Virginia',   driveFolder:'West Virginia',    latMin:37.2,latMax:40.6,lngMin:-82.7,lngMax:-77.7, patterns:['west-virginia'] },
  WI: { name:'Wisconsin',       driveFolder:'Wisconsin',        latMin:42.5,latMax:47.1,lngMin:-92.9,lngMax:-86.2, patterns:['wisconsin'] },
  WY: { name:'Wyoming',         driveFolder:'Wyoming',          latMin:41.0,latMax:45.1,lngMin:-111.1,lngMax:-104.1, patterns:['wyoming'] },
}

if (!STATE_INFO[STATE_CODE]) {
  console.error(`Unknown state code: ${STATE_CODE}`)
  process.exit(1)
}

const STATE = STATE_INFO[STATE_CODE]
const OUTPUT_DIR   = 'scripts/import-output'
const DATA_FILE    = `${OUTPUT_DIR}/cd-${STATE_CODE.toLowerCase()}.json`
const HTML_FILE    = `${OUTPUT_DIR}/cd-${STATE_CODE.toLowerCase()}.html`
const FOLDERS_FILE = `${OUTPUT_DIR}/park-photo-folders.json`
const DRIVE_ROOT   = '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos'
const DRIVE_BASE   = `${DRIVE_ROOT}/${STATE.driveFolder}`

mkdirSync(OUTPUT_DIR, { recursive: true })

// ── Utilities ─────────────────────────────────────────────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms))
const rand  = (a, b) => a + Math.floor(Math.random() * (b - a + 1))

function slugify(title, suffix = '') {
  const base = title.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return suffix ? `${base}-${suffix}` : base
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R    = 6371000
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLon = (lon2 - lon1) * Math.PI / 180
  const a    = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function normalizeForMatch(name) {
  if (!name) return ''
  return name.toLowerCase()
    .replace(/\bskate\s+park\b/g, '').replace(/\bskatepark\b/g, '')
    .replace(/\bpark\b/g, '').replace(/\bthe\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function cityFromAddress(address) {
  if (!address) return null
  const parts = address.split(',').map(p => p.trim())
  return parts.length >= 2 ? parts[1].toLowerCase() : null
}

function escapeRe(str) { return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

function sanitizeFolderName(name) {
  return name.replace(/[/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
}

function htmlEsc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function urlSlug(url) { return url.replace(/\/$/, '').split('/').pop() }

function isValidCoord(lat, lng) {
  return lat >= STATE.latMin && lat <= STATE.latMax && lng >= STATE.lngMin && lng <= STATE.lngMax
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

// ── URL Discovery ─────────────────────────────────────────────────────────────
async function discoverStateGuideUrls() {
  console.log('  Discovering CD guide pages for ' + STATE_CODE + '...')
  const html = await fetchHtml('https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/', false)
  const re   = /href="(https?:\/\/(?:www\.)?concretedisciples\.com\/global-skatepark-directory\/usa-skateparks-guide\/([^"/?#]+)\/)"/gi
  const found = new Set()
  let m
  while ((m = re.exec(html)) !== null) {
    // Normalize to always use www.
    const url  = m[1].replace('://concretedisciples.com', '://www.concretedisciples.com')
    const slug = m[2].toLowerCase()
    if (/^(submit|contact|about|category|page|feed|wp-)/.test(slug)) continue
    const wordMatch  = p => new RegExp(`(?:^|-)${p.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?:-|$)`).test(slug)
    const matchesAny = STATE.patterns.some(wordMatch)
    const excluded   = (STATE.excludePatterns || []).some(wordMatch)
    if (matchesAny && !excluded) found.add(url)
  }
  const urls = [...found]
  console.log(`  Found ${urls.length} guide page(s): ${urls.map(u => u.replace(/.*usa-skateparks-guide\//,'')).join(', ')}`)
  return urls
}

// ── Parsers ───────────────────────────────────────────────────────────────────
function stripTags(s) { return s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim() }

function extractCoords(html) {
  const latM = html.match(/property="place:location:latitude"\s+content="([-\d.]+)"/i) ||
               html.match(/content="([-\d.]+)"\s+property="place:location:latitude"/i)
  const lngM = html.match(/property="place:location:longitude"\s+content="([-\d.]+)"/i) ||
               html.match(/content="([-\d.]+)"\s+property="place:location:longitude"/i)
  if (latM && lngM) {
    const lat = parseFloat(latM[1]), lng = parseFloat(lngM[1])
    if (isValidCoord(lat, lng)) return { lat, lng, source: 'og' }
  }
  const dc = html.match(/data-dest-coord="([-\d.]+),([-\d.]+)"/)
  if (dc) {
    const lat = parseFloat(dc[1]), lng = parseFloat(dc[2])
    if (isValidCoord(lat, lng)) return { lat, lng, source: 'data-coord' }
  }
  const pb = html.match(/!3d([-\d.]+)!4d([-\d.]+)/)
  if (pb) {
    const lat = parseFloat(pb[1]), lng = parseFloat(pb[2])
    if (isValidCoord(lat, lng)) return { lat, lng, source: 'maps-embed' }
  }
  return null
}

function extractOgTitleFields(html) {
  const m = html.match(/property="og:title"\s+content="([^"]+)"/i) ||
            html.match(/content="([^"]+)"\s+property="og:title"/i)
  if (!m) return { parkName: null, city: null }
  const raw      = m[1]
  const dashIdx  = raw.indexOf(' - ')
  if (dashIdx === -1) return { parkName: raw.trim(), city: null }
  const parkName = raw.slice(0, dashIdx).trim()
  const rest     = raw.slice(dashIdx + 3)
  const commaIdx = rest.indexOf(',')
  let city       = commaIdx > 0 ? rest.slice(0, commaIdx).trim() : null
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
  return h1 ? stripTags(h1[1]).trim() : null
}

function extractPaginationPages(html, regionUrl) {
  const segment = regionUrl.replace(/\?.*$/, '').replace(/\/$/, '').split('/').pop()
  const pages   = new Set()
  const re      = /href="([^"]*pg=(\d+)[^"]*)"/gi
  let m
  while ((m = re.exec(html)) !== null) {
    if (m[1].includes(segment)) pages.add(parseInt(m[2]))
  }
  return [...pages].filter(n => n > 1).sort((a, b) => a - b)
}

function isNonParkSlug(slug) {
  return /^(new|submit|contact|about|category|tag|page|feed|wp-|search|closed|rip|demolished|\d+)$/.test(slug)
}

function extractParkLinks(html, regionUrl) {
  const base = regionUrl.replace(/\?.*$/, '').replace(/\/$/, '')
  const re   = new RegExp(`href="(${escapeRe(base)}/([^/"?#]+)/)"`, 'gi')
  const links = new Set()
  let m
  while ((m = re.exec(html)) !== null) {
    if (!isNonParkSlug(m[2])) links.add(m[1])
  }
  return [...links]
}

function findClosedLinks(html, links) {
  const closed = new Set()
  for (const url of links) {
    const idx = html.indexOf(`href="${url}"`)
    if (idx === -1) continue
    const before   = html.slice(Math.max(0, idx - 3000), idx)
    const headings = [...before.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)]
    if (!headings.length) continue
    const lastH = stripTags(headings[headings.length - 1][1])
    if (/\b(closed|rip|demolished|no longer|permanently closed)\b/i.test(lastH)) closed.add(url)
  }
  return closed
}

async function collectRegion(regionUrl) {
  console.log(`\n  Region: ${regionUrl}`)
  const html   = await fetchHtml(regionUrl)
  let links    = extractParkLinks(html, regionUrl)
  const closed = findClosedLinks(html, links)

  const pageNums = extractPaginationPages(html, regionUrl)
  console.log(`  Page 1: ${links.length} links; pagination: ${pageNums.length ? pageNums.join(',') : 'none'}`)

  for (const pg of pageNums) {
    const pageUrl  = `${regionUrl}?pg=${pg}`
    console.log(`  Fetching ?pg=${pg}…`)
    let pageHtml
    try {
      pageHtml = await fetchHtml(pageUrl)
    } catch (err) {
      console.error(`    ?pg=${pg} failed (${err.message}), continuing with collected links so far`)
      continue
    }
    const extra    = extractParkLinks(pageHtml, regionUrl)
    const extraClosed = findClosedLinks(pageHtml, extra)
    for (const u of extra) {
      if (!links.includes(u)) links.push(u)
      if (extraClosed.has(u)) closed.add(u)
    }
    console.log(`    ?pg=${pg}: ${extra.length} links (cumulative: ${links.length})`)
  }

  const unique = [...new Set(links)]
  const active = unique.filter(u => !closed.has(u))
  console.log(`  Total: ${unique.length} unique (${active.length} active, ${closed.size} in closed sections)`)
  return { regionUrl, pageCount: 1 + pageNums.length, totalLinks: unique.length, active, closedCount: closed.size }
}

// ── Geocoding ─────────────────────────────────────────────────────────────────
async function forwardGeocode(query) {
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
    `?access_token=${MAPBOX_TOKEN}&country=US&types=address,poi,street&limit=1`
  const res  = await fetch(url)
  const json = await res.json()
  const feat = json.features?.[0]
  if (!feat) return null
  const types = feat.place_type || []
  if (!types.some(t => ['address', 'poi', 'street'].includes(t))) return null
  const [lng, lat] = feat.center
  if (!isValidCoord(lat, lng)) return null
  return { lat, lng, formattedAddress: feat.place_name }
}

async function reverseGeocode(lat, lng) {
  const url  = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json` +
    `?access_token=${MAPBOX_TOKEN}&types=address,place&limit=1`
  const res  = await fetch(url)
  const json = await res.json()
  return json.features?.[0]?.place_name ?? null
}

// ── Dedup ─────────────────────────────────────────────────────────────────────
function checkDuplicate(park, existingSpots) {
  const nName = normalizeForMatch(park.title)
  const nCity = park.city?.toLowerCase().trim() ?? ''
  let closestA = null
  let flagSpot = null

  for (const ex of existingSpots) {
    if (park.formattedAddress && ex.address) {
      const a1 = park.formattedAddress.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
      const a2 = ex.address.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
      if (a1.length > 4 && a1 === a2) return { isDup: true, rule: 'C', spot: ex, distance: 0 }
    }
    if (nName.length >= 3 && nCity) {
      const exCity = cityFromAddress(ex.address) ?? ''
      if (exCity && (exCity.includes(nCity) || nCity.includes(exCity))) {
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
  console.log('Loading all existing spots…')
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

async function preInsertCheck(admin, park) {
  const pad  = 0.003
  const lat  = park.lat, lng = park.lng
  const nName = normalizeForMatch(park.title)

  const { data: nearby } = await admin
    .from('spots')
    .select('id, title, slug, latitude, longitude, address')
    .eq('type', 'Skatepark')
    .gte('latitude',  lat - pad).lte('latitude',  lat + pad)
    .gte('longitude', lng - pad).lte('longitude', lng + pad)
  for (const s of nearby || []) {
    if (!s.latitude || !s.longitude) continue
    const dist = haversineMeters(lat, lng, s.latitude, s.longitude)
    if (dist <= 300) return { isDup: true, spot: s, rule: 'A-live', distance: Math.round(dist) }
  }

  if (nName.length >= 4) {
    const words = park.title.split(' ').slice(0, 2).join('%')
    const { data: named } = await admin
      .from('spots')
      .select('id, title, slug, address')
      .eq('type', 'Skatepark')
      .ilike('title', `%${words}%`)
      .limit(20)
    const stateNameFull = STATE.name
    for (const s of named || []) {
      if (!s.address?.includes(stateNameFull) && !s.address?.match(new RegExp(`,\\s*${STATE_CODE}\\s+\\d`))) continue
      if (normalizeForMatch(s.title) === nName) {
        return { isDup: true, spot: s, rule: 'B-live', distance: null }
      }
    }
  }
  return { isDup: false }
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

// ── Drive folders ─────────────────────────────────────────────────────────────
function createDriveFolder(city, spotTitle, spotSlug) {
  const safeCity   = sanitizeFolderName(city)
  const safeTitle  = sanitizeFolderName(spotTitle)
  const parkFolder = `${DRIVE_BASE}/${safeCity}/${safeTitle} [${spotSlug}]`
  const addedPath  = `${parkFolder}/_added`
  mkdirSync(addedPath, { recursive: true })
  return { parkFolder, addedPath }
}

// ── Progress ──────────────────────────────────────────────────────────────────
function loadData() {
  if (!existsSync(DATA_FILE)) return { sources: [], parks: [], scrape_complete: false }
  try { return JSON.parse(readFileSync(DATA_FILE, 'utf8')) }
  catch { return { sources: [], parks: [], scrape_complete: false } }
}

function saveData(data) {
  data.last_updated = new Date().toISOString()
  writeFileSync(DATA_FILE, JSON.stringify(data, null, 2))
}

// ── Reconcile ─────────────────────────────────────────────────────────────────
async function reconcileState(admin, data, userId) {
  console.log('\n── Phase 4: Reconcile ──')
  const issues = []

  // Load all DB spots in state bounding box
  const { data: stateSpots, error } = await admin
    .from('spots')
    .select('id, title, slug, latitude, longitude, address, type, photos, added_by, credit_url')
    .eq('type', 'Skatepark')
    .gte('latitude',  STATE.latMin).lte('latitude',  STATE.latMax)
    .gte('longitude', STATE.lngMin).lte('longitude', STATE.lngMax)
  if (error) { console.error(`  Reconcile load failed: ${error.message}`); return issues }
  console.log(`  Loaded ${stateSpots.length} Skatepark spots in state bounds`)

  const activeParkUrls = new Set(
    data.parks
      .filter(p => p.action === 'added' || p.action === 'skipped-dup')
      .map(p => p.url)
  )

  for (const park of data.parks) {
    if (!['added', 'skipped-dup'].includes(park.action)) continue
    if (!park.lat || !park.lng) continue

    const nName = normalizeForMatch(park.title || park.name || '')
    const nCity = (park.city || '').toLowerCase().trim()

    // Find all matching spots
    const matches = stateSpots.filter(s => {
      if (!s.latitude || !s.longitude) return false
      const dist = haversineMeters(park.lat, park.lng, s.latitude, s.longitude)
      if (dist <= 300) return true
      if (nName.length >= 3 && nCity) {
        const exCity = cityFromAddress(s.address) ?? ''
        if (exCity && (exCity.includes(nCity) || nCity.includes(exCity))) {
          const nEx = normalizeForMatch(s.title)
          if (nEx.length >= 3 && nEx === nName) return true
        }
      }
      return false
    })

    if (matches.length === 0 && park.action === 'added') {
      // Check spot still exists by spot_id
      if (park.spot_id) {
        const { data: check } = await admin.from('spots').select('id').eq('id', park.spot_id).single()
        if (!check) {
          issues.push({ type: 'MISSING', url: park.url, name: park.name, spot_id: park.spot_id })
          console.log(`  MISSING: ${park.name} (spot_id ${park.spot_id} not found)`)
        }
      }
    } else if (matches.length > 1) {
      // Extra copies — find CD-imported ones (our spot_id)
      const ourSpot = matches.find(s => s.id === park.spot_id)
      if (ourSpot && ourSpot.id !== park.spot_id) continue
      const cdCopies = matches.filter(s =>
        s.id === park.spot_id ||
        (s.added_by === userId && s.credit_url === null && (!s.photos || s.photos.length === 0))
      )
      const keepers = matches.filter(s => !cdCopies.some(c => c.id === s.id))

      if (cdCopies.length > 0 && keepers.length > 0) {
        for (const copy of cdCopies) {
          if (copy.photos?.length > 0) {
            console.log(`  EXTRA (has photos, skip delete): ${copy.title} [${copy.id}]`)
            issues.push({ type: 'EXTRA_HAS_PHOTOS', url: park.url, name: park.name, spot_id: copy.id, spot_title: copy.title })
            continue
          }
          // Backup + delete
          const backupFile = `${OUTPUT_DIR}/cd-reconcile-backup-${STATE_CODE.toLowerCase()}.json`
          const backupArr  = existsSync(backupFile) ? JSON.parse(readFileSync(backupFile, 'utf8')) : []
          backupArr.push({ ...copy, backed_up_at: new Date().toISOString() })
          writeFileSync(backupFile, JSON.stringify(backupArr, null, 2))

          const { error: delErr } = await admin.from('spots').delete().eq('id', copy.id).select()
          if (delErr) {
            console.error(`  DELETE failed for ${copy.id}: ${delErr.message}`)
            issues.push({ type: 'EXTRA_DELETE_FAILED', spot_id: copy.id, error: delErr.message })
          } else {
            console.log(`  DELETED extra copy: ${copy.title} [${copy.id}]`)
            issues.push({ type: 'EXTRA_DELETED', url: park.url, name: park.name, spot_id: copy.id, spot_title: copy.title, kept: keepers[0]?.id })
            if (park.spot_id === copy.id) {
              park.action = 'deleted-dup'
              park.reconcile_note = `deleted as extra copy; kept ${keepers[0]?.id}`
            }
          }
        }
      }
    }
  }

  data.reconcile_issues = issues
  data.reconcile_complete = true
  saveData(data)
  console.log(`  Reconcile done: ${issues.length} issue(s)`)
  return issues
}

// ── HTML report ───────────────────────────────────────────────────────────────
function buildHtmlReport(data) {
  const added        = data.parks.filter(p => p.action === 'added')
  const flagged      = added.filter(p => p.flag_spot)
  const skippedDup   = data.parks.filter(p => p.action === 'skipped-dup')
  const skippedCity  = data.parks.filter(p => p.action === 'skipped-other' && p.skip_reason === 'city-level')
  const skippedOther = data.parks.filter(p => p.action === 'skipped-other' && p.skip_reason !== 'city-level')
  const issues       = data.reconcile_issues || []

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

  const cityRows = skippedCity.map(p => `
    <tr>
      <td><a href="${htmlEsc(p.url)}" target="_blank">${htmlEsc(p.name || p.url)}</a></td>
      <td>${htmlEsc(p.city || '')}</td>
    </tr>`).join('') || '<tr><td colspan="2" class="none">None</td></tr>'

  const otherRows = skippedOther.map(p => `
    <tr>
      <td><a href="${htmlEsc(p.url)}" target="_blank">${htmlEsc(p.name || p.url)}</a></td>
      <td>${htmlEsc(p.skip_reason || '')}</td>
    </tr>`).join('') || '<tr><td colspan="2" class="none">None</td></tr>'

  const issueRows = issues.map(i => `
    <tr>
      <td>${htmlEsc(i.type)}</td>
      <td><a href="${htmlEsc(i.url || '')}" target="_blank">${htmlEsc(i.name || '')}</a></td>
      <td>${htmlEsc(i.spot_id || i.kept || '')}</td>
    </tr>`).join('') || '<tr><td colspan="3" class="none">None</td></tr>'

  const h = (label, count) =>
    `<h2 style="background:#d4785a;color:#fff;font-weight:bold;padding:10px 16px;margin:28px 0 8px;border-radius:4px;">${htmlEsc(label)} (${count})</h2>`

  const sourceLinks = (data.sources || []).map(s =>
    `<a href="${htmlEsc(s.regionUrl)}" target="_blank">${htmlEsc(s.regionUrl.replace(/.*usa-skateparks-guide\//,''))}</a> (${s.pageCount} pages, ${s.totalLinks} parks)`
  ).join('<br>')

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${htmlEsc(STATE.name)} Skatepark Import</title>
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
</style>
</head>
<body>
<h1>${htmlEsc(STATE.name)} Skatepark Import — Concrete Disciples</h1>
<div class="meta">
  Generated ${new Date().toISOString().slice(0,16).replace('T',' ')} ·
  ${added.length} added · ${flagged.length} flagged · ${skippedDup.length} dup ·
  ${skippedCity.length} city-level · ${skippedOther.length} other skips
  <br>Sources:<br>${sourceLinks}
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

${h('Skipped for City-Level Location', skippedCity.length)}
<table>
  <thead><tr><th>Listing</th><th>City</th></tr></thead>
  <tbody>${cityRows}</tbody>
</table>

${h('Skipped for Other Reasons', skippedOther.length)}
<table>
  <thead><tr><th>Listing</th><th>Reason</th></tr></thead>
  <tbody>${otherRows}</tbody>
</table>

${h('Reconcile Issues', issues.length)}
<table>
  <thead><tr><th>Type</th><th>Listing</th><th>Spot ID</th></tr></thead>
  <tbody>${issueRows}</tbody>
</table>
</body>
</html>`
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\nSesh Wars — Concrete Disciples Import: ${STATE.name}`)
  console.log('─'.repeat(70))
  if (DRY_RUN) console.log('MODE: DRY RUN\n')

  const admin  = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const userId = await getUserId(admin)
  console.log(`User ID: ${userId}`)

  let data = loadData()

  // ── Phase 1: Discover guide pages ─────────────────────────────────────────
  if (!data.sources || !data.sources.length) {
    const urls = await discoverStateGuideUrls()
    if (!urls.length) {
      console.error(`No CD guide pages found for ${STATE_CODE}. Check patterns in STATE_INFO.`)
      // Try a direct guess as fallback
      const fallback = `https://www.concretedisciples.com/global-skatepark-directory/usa-skateparks-guide/${STATE.name.toLowerCase().replace(/\s+/g, '-')}-skateparks/`
      console.log(`  Trying fallback: ${fallback}`)
      urls.push(fallback)
    }
    data.guide_urls = urls
    saveData(data)
  }

  const SOURCES = data.guide_urls || []

  // ── Phase 2: Scrape ────────────────────────────────────────────────────────
  if (!SKIP_SCRAPE && !data.scrape_complete) {
    console.log('\n── Phase 2: Scraping (all pages with ?pg=N) ──')
    if (!data.parks)   data.parks   = []
    if (!data.sources) data.sources = []
    const seenUrls = new Set(data.parks.map(p => p.url))

    for (const regionUrl of SOURCES) {
      let result
      try {
        result = await collectRegion(regionUrl)
      } catch (err) {
        console.error(`  Region failed: ${err.message}`)
        continue
      }
      const { pageCount, totalLinks, active, closedCount } = result

      if (!data.sources.find(s => s.regionUrl === regionUrl)) {
        data.sources.push({ regionUrl, pageCount, totalLinks, closedCount })
        saveData(data)
      }

      for (const url of active) {
        if (seenUrls.has(url)) continue
        seenUrls.add(url)
        if (isNonParkSlug(urlSlug(url))) continue

        console.log(`  Parsing: ${urlSlug(url)}`)
        try {
          const html   = await fetchHtml(url)
          const { parkName, city } = extractOgTitleFields(html)
          const coords = extractCoords(html)
          const status = detectStatus(html)
          const h1     = extractH1(html)

          data.parks.push({
            url, region_url: regionUrl,
            name:         parkName || h1,
            city,
            lat:          coords?.lat ?? null,
            lng:          coords?.lng ?? null,
            coord_source: coords?.source ?? null,
            formattedAddress: null,
            title: null, slug: null, spot_id: null, spot_slug: null,
            action:      status !== 'active' ? 'skipped-other' : null,
            skip_reason: status !== 'active' ? `status-${status}` : null,
            matched_spot: null, flag_spot: null, drive_folder: null,
            scraped_at: new Date().toISOString(),
          })
          console.log(`    ${parkName || h1 || '(no title)'} | city:${city} | coords:${coords?.lat ?? 'null'},${coords?.lng ?? 'null'} | ${status}`)
        } catch (err) {
          console.error(`    SCRAPE FAILED: ${err.message}`)
          data.parks.push({
            url, region_url: regionUrl, name: null, city: null,
            lat: null, lng: null, formattedAddress: null,
            title: null, slug: null, spot_id: null, spot_slug: null,
            action: 'skipped-other', skip_reason: `scrape-error: ${err.message}`,
            matched_spot: null, flag_spot: null, drive_folder: null,
            scraped_at: new Date().toISOString(),
          })
        }
        saveData(data)
      }
    }

    data.scrape_complete = true
    saveData(data)
    const activeParsed = data.parks.filter(p => !p.action).length
    console.log(`\nScrape complete: ${data.parks.length} total (${activeParsed} active)`)
  } else {
    console.log(`\nScrape: skipped (${data.parks?.length ?? 0} in progress file)`)
  }

  if (SKIP_IMPORT) {
    writeHtmlReport(data)
    return
  }

  // ── Phase 3: Geocode + Dedup + Import ─────────────────────────────────────
  console.log('\n── Phase 3: Geocode + Import ──')
  const existingSpots = await loadAllSpots(admin)
  let cntAdded = 0, cntSkippedDup = 0, cntSkippedOther = 0, cntFlagged = 0

  for (const park of data.parks) {
    if (park.action) {
      if (park.action === 'added')            cntAdded++
      else if (park.action === 'skipped-dup') cntSkippedDup++
      else                                    cntSkippedOther++
      if (park.flag_spot)                     cntFlagged++
      continue
    }

    const short = urlSlug(park.url)
    console.log(`\n  [${short}]`)

    if (!park.name) {
      park.action = 'skipped-other'; park.skip_reason = 'no-title'
      saveData(data); cntSkippedOther++; continue
    }

    // Geocode if no coords
    if (!park.lat || !park.lng) {
      const c = park.city || ''
      const q = c ? `${park.name}, ${c}, ${STATE.name}, USA` : `${park.name}, ${STATE.name}, USA`
      console.log(`    Forward geocode: "${q}"`)
      const geo = await forwardGeocode(q)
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

    const city    = park.city || STATE.name
    park.title    = titleForSpot(park.name, city)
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

    park.slug = slugify(park.title, Math.random().toString(36).slice(2, 6))

    if (DRY_RUN) {
      console.log(`    DRY RUN: would insert slug=${park.slug}`)
      park.action = 'dry-run'; saveData(data); continue
    }

    // Live DB re-check
    const liveDup = await preInsertCheck(admin, park)
    if (liveDup.isDup) {
      console.log(`    SKIP (live dup Rule ${liveDup.rule}): "${liveDup.spot.title}" ~${liveDup.distance ?? '?'}m`)
      park.action = 'skipped-dup'
      park.matched_spot = { id: liveDup.spot.id, title: liveDup.spot.title, slug: liveDup.spot.slug, distance: liveDup.distance, rule: liveDup.rule }
      saveData(data); cntSkippedDup++; continue
    }

    try {
      const spot  = await insertSpot(admin, park, userId)
      park.spot_id    = spot.id
      park.spot_slug  = spot.slug
      park.spot_title = spot.title
      park.action     = 'added'

      const fields = [
        ['id', spot.id], ['slug', spot.slug], ['title', spot.title],
        ['type', spot.type], ['address', spot.address],
        ['lat/lng', `${spot.latitude}, ${spot.longitude}`],
        ['visibility', spot.visibility], ['moderation_status', spot.moderation_status],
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

  // ── Phase 3b: Drive folders ────────────────────────────────────────────────
  console.log('\n── Phase 3b: Drive folders ──')
  const foldersJson = existsSync(FOLDERS_FILE)
    ? JSON.parse(readFileSync(FOLDERS_FILE, 'utf8'))
    : {}

  let cntFolders = 0
  for (const park of data.parks.filter(p => p.action === 'added' && !p.drive_folder)) {
    const city = park.city || park.formattedAddress?.split(',')[1]?.trim() || STATE.name
    try {
      const { parkFolder, addedPath } = createDriveFolder(city, park.spot_title, park.spot_slug)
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
  console.log(`${cntFolders} folder(s) created`)

  // ── Phase 4: Reconcile ─────────────────────────────────────────────────────
  if (!data.reconcile_complete) {
    await reconcileState(admin, data, userId)
  } else {
    console.log('\n── Phase 4: Reconcile (already done) ──')
  }

  // ── Phase 5: HTML report ───────────────────────────────────────────────────
  writeHtmlReport(data)

  // ── Summary ────────────────────────────────────────────────────────────────
  const issues = data.reconcile_issues || []
  console.log('\n' + '═'.repeat(70))
  console.log(`STATE ${STATE_CODE} | listings: ${data.parks.length} | added: ${cntAdded} | dup-skipped: ${cntSkippedDup} | city-level: ${data.parks.filter(p=>p.skip_reason==='city-level').length} | flagged: ${cntFlagged} | reconcile-issues: ${issues.length}`)
  console.log(`  Drive folders: ${cntFolders}`)
  console.log(`  Report: ${HTML_FILE}`)
}

function writeHtmlReport(data) {
  const html = buildHtmlReport(data)
  writeFileSync(HTML_FILE, html)
  console.log(`\nReport written: ${HTML_FILE}`)
}

main().catch(err => {
  console.error('\nFATAL:', err.message)
  console.error(err.stack)
  process.exit(1)
})
