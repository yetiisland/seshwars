#!/usr/bin/env node
/**
 * Re-check every park that was city-level-skipped across all CD state imports.
 * Tries OG coords → Mapbox POI → Mapbox address/street → Mapbox name+city+state.
 * Usage: node scripts/cd-cityskip-recheck.mjs
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { titleForSpot } from './lib/skatepark-title.mjs'

// ── Env ───────────────────────────────────────────────────────────────────────
function loadEnvFile(path) {
  try {
    return Object.fromEntries(
      readFileSync(path, 'utf8').split('\n')
        .filter(l => l.includes('=') && !l.startsWith('#'))
        .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
    )
  } catch { return {} }
}
const env            = { ...loadEnvFile('.env'), ...loadEnvFile('.env.import.local') }
const SUPABASE_URL   = env.VITE_SUPABASE_URL
const SVC_KEY        = env.SUPABASE_SERVICE_ROLE_KEY
const MAPBOX_TOKEN   = env.VITE_MAPBOX_TOKEN
if (!SUPABASE_URL || !SVC_KEY || !MAPBOX_TOKEN) {
  console.error('Missing env vars — check .env and .env.import.local'); process.exit(1)
}

const DRIVE_ROOT   = '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos'
const FOLDERS_FILE = 'scripts/import-output/park-photo-folders.json'
const PROGRESS_FILE = 'scripts/import-output/cd-cityskip-recheck.json'
const HTML_FILE     = 'scripts/import-output/cd-cityskip-recheck.html'

// ── State info ────────────────────────────────────────────────────────────────
const STATE_INFO = {
  AL:{ name:'Alabama',       driveFolder:'Alabama',       latMin:30.1,latMax:35.1,lngMin:-88.6,lngMax:-84.9 },
  AK:{ name:'Alaska',        driveFolder:'Alaska',        latMin:51.0,latMax:71.5,lngMin:-180, lngMax:-129  },
  AZ:{ name:'Arizona',       driveFolder:'Arizona',       latMin:31.3,latMax:37.1,lngMin:-114.9,lngMax:-109.0 },
  AR:{ name:'Arkansas',      driveFolder:'Arkansas',      latMin:33.0,latMax:36.6,lngMin:-94.7,lngMax:-89.6 },
  CA:{ name:'California',    driveFolder:'California',    latMin:32.5,latMax:42.0,lngMin:-124.5,lngMax:-114.1 },
  CO:{ name:'Colorado',      driveFolder:'Colorado',      latMin:36.9,latMax:41.1,lngMin:-109.1,lngMax:-102.0 },
  CT:{ name:'Connecticut',   driveFolder:'Connecticut',   latMin:40.9,latMax:42.1,lngMin:-73.7,lngMax:-71.8 },
  DC:{ name:'Washington DC', driveFolder:'Washington DC', latMin:38.8,latMax:39.0,lngMin:-77.2,lngMax:-76.9 },
  DE:{ name:'Delaware',      driveFolder:'Delaware',      latMin:38.4,latMax:39.9,lngMin:-75.8,lngMax:-75.0 },
  FL:{ name:'Florida',       driveFolder:'Florida',       latMin:24.4,latMax:31.1,lngMin:-87.7,lngMax:-80.0 },
  GA:{ name:'Georgia',       driveFolder:'Georgia',       latMin:30.4,latMax:35.0,lngMin:-85.7,lngMax:-80.8 },
  HI:{ name:'Hawaii',        driveFolder:'Hawaii',        latMin:18.9,latMax:22.3,lngMin:-160.3,lngMax:-154.7 },
  ID:{ name:'Idaho',         driveFolder:'Idaho',         latMin:41.9,latMax:49.1,lngMin:-117.3,lngMax:-111.0 },
  IL:{ name:'Illinois',      driveFolder:'Illinois',      latMin:36.9,latMax:42.6,lngMin:-91.5,lngMax:-87.0 },
  IN:{ name:'Indiana',       driveFolder:'Indiana',       latMin:37.8,latMax:41.8,lngMin:-88.1,lngMax:-84.8 },
  IA:{ name:'Iowa',          driveFolder:'Iowa',          latMin:40.4,latMax:43.5,lngMin:-96.6,lngMax:-90.1 },
  KS:{ name:'Kansas',        driveFolder:'Kansas',        latMin:36.9,latMax:40.1,lngMin:-102.1,lngMax:-94.6 },
  KY:{ name:'Kentucky',      driveFolder:'Kentucky',      latMin:36.5,latMax:39.2,lngMin:-89.6,lngMax:-81.9 },
  LA:{ name:'Louisiana',     driveFolder:'Louisiana',     latMin:28.9,latMax:33.1,lngMin:-94.1,lngMax:-88.8 },
  ME:{ name:'Maine',         driveFolder:'Maine',         latMin:42.9,latMax:47.5,lngMin:-71.1,lngMax:-66.9 },
  MD:{ name:'Maryland',      driveFolder:'Maryland',      latMin:37.9,latMax:39.7,lngMin:-79.5,lngMax:-75.0 },
  MA:{ name:'Massachusetts', driveFolder:'Massachusetts', latMin:41.2,latMax:42.9,lngMin:-73.5,lngMax:-69.9 },
  MI:{ name:'Michigan',      driveFolder:'Michigan',      latMin:41.7,latMax:48.3,lngMin:-90.4,lngMax:-82.4 },
  MN:{ name:'Minnesota',     driveFolder:'Minnesota',     latMin:43.5,latMax:49.4,lngMin:-97.2,lngMax:-89.5 },
  MS:{ name:'Mississippi',   driveFolder:'Mississippi',   latMin:30.1,latMax:35.1,lngMin:-91.7,lngMax:-88.1 },
  MO:{ name:'Missouri',      driveFolder:'Missouri',      latMin:35.9,latMax:40.6,lngMin:-95.8,lngMax:-89.1 },
  MT:{ name:'Montana',       driveFolder:'Montana',       latMin:44.4,latMax:49.0,lngMin:-116.1,lngMax:-104.0 },
  NE:{ name:'Nebraska',      driveFolder:'Nebraska',      latMin:39.9,latMax:43.0,lngMin:-104.1,lngMax:-95.3 },
  NV:{ name:'Nevada',        driveFolder:'Nevada',        latMin:35.0,latMax:42.0,lngMin:-120.0,lngMax:-114.0 },
  NH:{ name:'New Hampshire', driveFolder:'New Hampshire', latMin:42.7,latMax:45.3,lngMin:-72.6,lngMax:-70.6 },
  NJ:{ name:'New Jersey',    driveFolder:'New Jersey',    latMin:38.9,latMax:41.4,lngMin:-75.6,lngMax:-73.9 },
  NM:{ name:'New Mexico',    driveFolder:'New Mexico',    latMin:31.3,latMax:37.0,lngMin:-109.1,lngMax:-103.0 },
  NY:{ name:'New York',      driveFolder:'New York',      latMin:40.5,latMax:45.1,lngMin:-79.8,lngMax:-71.9 },
  NC:{ name:'North Carolina',driveFolder:'North Carolina',latMin:33.8,latMax:36.6,lngMin:-84.3,lngMax:-75.5 },
  ND:{ name:'North Dakota',  driveFolder:'North Dakota',  latMin:45.9,latMax:49.0,lngMin:-104.1,lngMax:-96.5 },
  OH:{ name:'Ohio',          driveFolder:'Ohio',          latMin:38.4,latMax:42.3,lngMin:-84.8,lngMax:-80.5 },
  OK:{ name:'Oklahoma',      driveFolder:'Oklahoma',      latMin:33.6,latMax:37.1,lngMin:-103.0,lngMax:-94.4 },
  OR:{ name:'Oregon',        driveFolder:'Oregon',        latMin:41.9,latMax:46.3,lngMin:-124.7,lngMax:-116.5 },
  PA:{ name:'Pennsylvania',  driveFolder:'Pennsylvania',  latMin:39.7,latMax:42.3,lngMin:-80.5,lngMax:-74.7 },
  RI:{ name:'Rhode Island',  driveFolder:'Rhode Island',  latMin:41.1,latMax:42.0,lngMin:-71.9,lngMax:-71.1 },
  SC:{ name:'South Carolina',driveFolder:'South Carolina',latMin:32.0,latMax:35.2,lngMin:-83.4,lngMax:-78.5 },
  SD:{ name:'South Dakota',  driveFolder:'South Dakota',  latMin:42.5,latMax:45.9,lngMin:-104.1,lngMax:-96.4 },
  TN:{ name:'Tennessee',     driveFolder:'Tennessee',     latMin:34.9,latMax:36.7,lngMin:-90.3,lngMax:-81.6 },
  TX:{ name:'Texas',         driveFolder:'Texas',         latMin:25.8,latMax:36.5,lngMin:-106.7,lngMax:-93.5 },
  UT:{ name:'Utah',          driveFolder:'Utah',          latMin:36.9,latMax:42.0,lngMin:-114.1,lngMax:-109.0 },
  VT:{ name:'Vermont',       driveFolder:'Vermont',       latMin:42.7,latMax:45.0,lngMin:-73.4,lngMax:-71.5 },
  VA:{ name:'Virginia',      driveFolder:'Virginia',      latMin:36.5,latMax:39.5,lngMin:-83.7,lngMax:-75.2 },
  WA:{ name:'Washington',    driveFolder:'Washington',    latMin:45.5,latMax:49.1,lngMin:-124.9,lngMax:-116.9 },
  WV:{ name:'West Virginia', driveFolder:'West Virginia', latMin:37.2,latMax:40.6,lngMin:-82.7,lngMax:-77.7 },
  WI:{ name:'Wisconsin',     driveFolder:'Wisconsin',     latMin:42.5,latMax:47.1,lngMin:-92.9,lngMax:-86.2 },
  WY:{ name:'Wyoming',       driveFolder:'Wyoming',       latMin:40.9,latMax:45.1,lngMin:-111.1,lngMax:-104.0 },
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }
function rand(a, b) { return a + Math.floor(Math.random() * (b - a)) }
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 SeshWarsImport/1.0'

function htmlEsc(str) {
  return String(str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLon = (lon2 - lon1) * Math.PI / 180
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a))
}

function normalizeForMatch(name) {
  if (!name) return ''
  return name.toLowerCase()
    .replace(/\bskate\s+park\b/g,'').replace(/\bskatepark\b/g,'')
    .replace(/\bpark\b/g,'').replace(/\bthe\b/g,'')
    .replace(/[^a-z0-9]+/g,' ').replace(/\s+/g,' ').trim()
}

function sanitizeFolderName(name) {
  return name.replace(/[/\\:*?"<>|]/g,'_').replace(/\s+/g,' ').trim()
}

function slugify(title, suffix = '') {
  const base = title.toLowerCase().replace(/[^a-z0-9\s-]/g,'').replace(/\s+/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'')
  return suffix ? `${base}-${suffix}` : base
}

function isValidCoordForState(lat, lng, stateInfo) {
  return lat >= stateInfo.latMin && lat <= stateInfo.latMax && lng >= stateInfo.lngMin && lng <= stateInfo.lngMax
}

// ── Determine correct state from URL/data ─────────────────────────────────────
function correctState(park) {
  const url = park.url || ''
  if (url.includes('/washington-d-c-skateparks/') || url.includes('/district-of-columbia/')) return 'DC'
  if (park.stateCode === 'KS' && url.includes('/arkansas/')) return 'AR'
  return park.stateCode
}

// ── Fetch ─────────────────────────────────────────────────────────────────────
async function fetchHtml(url) {
  await sleep(rand(2000, 4000))
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.text()
    } catch (err) {
      if (attempt === 2) throw err
      await sleep(3000)
    }
  }
}

// ── Page parsers ──────────────────────────────────────────────────────────────
function stripTags(s) { return s.replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').trim() }

function extractOgCoords(html, stateInfo) {
  const latM = html.match(/property="place:location:latitude"\s+content="([-\d.]+)"/i) ||
               html.match(/content="([-\d.]+)"\s+property="place:location:latitude"/i)
  const lngM = html.match(/property="place:location:longitude"\s+content="([-\d.]+)"/i) ||
               html.match(/content="([-\d.]+)"\s+property="place:location:longitude"/i)
  if (latM && lngM) {
    const lat = parseFloat(latM[1]), lng = parseFloat(lngM[1])
    if (isValidCoordForState(lat, lng, stateInfo)) return { lat, lng, source: 'og' }
  }
  const dc = html.match(/data-dest-coord="([-\d.]+),([-\d.]+)"/)
  if (dc) {
    const lat = parseFloat(dc[1]), lng = parseFloat(dc[2])
    if (isValidCoordForState(lat, lng, stateInfo)) return { lat, lng, source: 'data-coord' }
  }
  const pb = html.match(/!3d([-\d.]+)!4d([-\d.]+)/)
  if (pb) {
    const lat = parseFloat(pb[1]), lng = parseFloat(pb[2])
    if (isValidCoordForState(lat, lng, stateInfo)) return { lat, lng, source: 'maps-embed' }
  }
  return null
}

function extractOgTitle(html) {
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
  if (city) {
    city = city.split(' - ')[0].trim()
    city = city.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  }
  return { parkName, city: city || null }
}

function extractH1(html) {
  const h1 = html.match(/<h1[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i) ||
             html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
  return h1 ? stripTags(h1[1]).trim() : null
}

function extractAddressFromPage(html) {
  // Schema.org streetAddress
  const schema = html.match(/"streetAddress"\s*:\s*"([^"]+)"/i)
  if (schema) return schema[1].trim()
  // Google Maps embed q= param
  const mapsQ = html.match(/maps\?(?:q|query)=([^"&]+)/i)
  if (mapsQ) {
    const decoded = decodeURIComponent(mapsQ[1]).replace(/\+/g,' ').trim()
    if (decoded.length > 5 && /\d/.test(decoded)) return decoded
  }
  // Maps embed /place/ address
  const placeM = html.match(/\/maps\/place\/([^"/@]+)\//i)
  if (placeM) {
    const decoded = decodeURIComponent(placeM[1]).replace(/\+/g,' ').trim()
    if (decoded.length > 5 && /\d/.test(decoded)) return decoded
  }
  // Address-looking text near "address" label
  const addrLabel = html.match(/address[^<]{0,30}:?\s*<[^>]+>([^<]+)/i)
  if (addrLabel) {
    const t = stripTags(addrLabel[1]).trim()
    if (t.length > 5 && /\d/.test(t)) return t
  }
  return null
}

function detectStatus(html) {
  if (/category-closed|cat-closed/i.test(html)) return 'closed'
  if (/category-demolished|category-rip\b/i.test(html)) return 'closed'
  if (/STATUS:\s*closed/i.test(html)) return 'closed'
  if (/permanently\s+closed/i.test(html)) return 'closed'
  if (/this\s+park\s+(?:is|has\s+been)\s+(?:closed|demolished)/i.test(html)) return 'closed'
  if (/park\s+is\s+no\s+longer/i.test(html)) return 'closed'
  return 'active'
}

// ── Geocoding ─────────────────────────────────────────────────────────────────
async function geocodePoi(query, stateInfo) {
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
    `?access_token=${MAPBOX_TOKEN}&country=US&types=poi&limit=5`
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!res.ok) return null
  const json = await res.json()
  for (const feat of json.features || []) {
    const [lng, lat] = feat.center
    if (!isValidCoordForState(lat, lng, stateInfo)) continue
    // Check state context
    const ctx = (feat.context || []).map(c => c.text || '').join(' ').toLowerCase()
    if (!ctx.includes(stateInfo.name.toLowerCase().split(' ')[0])) continue
    return { lat, lng, formattedAddress: feat.place_name, method: 'geocode-poi' }
  }
  return null
}

async function geocodeAddressOrStreet(query, stateInfo) {
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
    `?access_token=${MAPBOX_TOKEN}&country=US&types=address,street&limit=3`
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!res.ok) return null
  const json = await res.json()
  for (const feat of json.features || []) {
    const [lng, lat] = feat.center
    if (!isValidCoordForState(lat, lng, stateInfo)) continue
    const ctx = (feat.context || []).map(c => c.text || '').join(' ').toLowerCase()
    if (!ctx.includes(stateInfo.name.toLowerCase().split(' ')[0])) continue
    return { lat, lng, formattedAddress: feat.place_name, method: 'geocode-address-street' }
  }
  return null
}

async function geocodeGeneral(query, stateInfo) {
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
    `?access_token=${MAPBOX_TOKEN}&country=US&types=poi,address,street&limit=5`
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!res.ok) return null
  const json = await res.json()
  for (const feat of json.features || []) {
    const [lng, lat] = feat.center
    if (!isValidCoordForState(lat, lng, stateInfo)) continue
    if (feat.place_type?.includes('place')) continue // reject city-center
    const ctx = (feat.context || []).map(c => c.text || '').join(' ').toLowerCase()
    if (!ctx.includes(stateInfo.name.toLowerCase().split(' ')[0])) continue
    return { lat, lng, formattedAddress: feat.place_name, method: 'geocode-general' }
  }
  return null
}

async function reverseGeocode(lat, lng) {
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json` +
    `?access_token=${MAPBOX_TOKEN}&types=address,place&limit=1`
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!res.ok) return null
  const json = await res.json()
  return json.features?.[0]?.place_name ?? null
}

async function tryGeocode(name, city, stateInfo, streetAddress) {
  await sleep(300)
  const stateName = stateInfo.name

  // Step a: handled before calling this function (OG coords from re-fetched page)

  // Step b: Mapbox POI search
  const poiQ = city ? `${name}, ${city}, ${stateName}` : `${name}, ${stateName}`
  const poi = await geocodePoi(poiQ, stateInfo)
  if (poi) return poi
  await sleep(300)

  // Step c: Mapbox Geocoding with street address
  if (streetAddress) {
    const addrQ = streetAddress.includes(stateName) ? streetAddress : `${streetAddress}, ${stateName}`
    const addr = await geocodeAddressOrStreet(addrQ, stateInfo)
    if (addr) return addr
    await sleep(300)
  }

  // Step d: General geocoding of name city state
  const genQ = city ? `${name} ${city} ${stateName}` : `${name} ${stateName}`
  const gen = await geocodeGeneral(genQ, stateInfo)
  if (gen) return gen

  return null
}

// ── Supabase ──────────────────────────────────────────────────────────────────
async function loadAllSpots(admin) {
  const spots = []
  let page = 0
  while (true) {
    const { data, error } = await admin.from('spots').select('id,title,slug,latitude,longitude,address,type')
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(`Load spots: ${error.message}`)
    if (!data?.length) break
    spots.push(...data)
    if (data.length < 1000) break
    page++
  }
  return spots
}

async function getUserId(admin) {
  const { data: { users }, error } = await admin.auth.admin.listUsers({ perPage: 1000 })
  if (error) throw new Error(`listUsers: ${error.message}`)
  const user = users.find(u => u.email === 'taylorselgas@gmail.com')
  if (!user) throw new Error('taylorselgas@gmail.com not found')
  return user.id
}

function checkDuplicate(park, existingSpots, stateInfo) {
  const nName = normalizeForMatch(park.title)
  const nCity = park.city?.toLowerCase().trim() ?? ''
  for (const ex of existingSpots) {
    if (park.formattedAddress && ex.address) {
      const a1 = park.formattedAddress.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g,'')
      const a2 = ex.address.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g,'')
      if (a1.length > 4 && a1 === a2) return { isDup: true, rule: 'C', spot: ex, distance: 0 }
    }
    if (ex.latitude && ex.longitude) {
      const dist = haversineMeters(park.lat, park.lng, ex.latitude, ex.longitude)
      if (dist <= 300) return { isDup: true, rule: 'A', spot: ex, distance: Math.round(dist) }
    }
    if (nName.length >= 3 && nCity && ex.address) {
      const exCity = ex.address.split(',')[1]?.trim().toLowerCase() ?? ''
      if (exCity && (exCity.includes(nCity) || nCity.includes(exCity))) {
        if (normalizeForMatch(ex.title) === nName) return { isDup: true, rule: 'B', spot: ex, distance: null }
      }
    }
  }
  return { isDup: false }
}

async function preInsertCheck(admin, park, stateInfo) {
  const pad = 0.003
  const { data: nearby } = await admin.from('spots').select('id,title,slug,latitude,longitude,address')
    .eq('type','Skatepark')
    .gte('latitude', park.lat - pad).lte('latitude', park.lat + pad)
    .gte('longitude', park.lng - pad).lte('longitude', park.lng + pad)
  for (const s of nearby || []) {
    if (!s.latitude || !s.longitude) continue
    const dist = haversineMeters(park.lat, park.lng, s.latitude, s.longitude)
    if (dist <= 300) return { isDup: true, spot: s, rule: 'A-live', distance: Math.round(dist) }
  }
  const nName = normalizeForMatch(park.title)
  if (nName.length >= 4) {
    const words = park.title.split(' ').slice(0,2).join('%')
    const { data: named } = await admin.from('spots').select('id,title,slug,address')
      .eq('type','Skatepark').ilike('title',`%${words}%`).limit(20)
    for (const s of named || []) {
      if (!s.address?.includes(stateInfo.name) && !s.address?.match(new RegExp(`,\\s*[A-Z]{2}\\s+\\d`))) continue
      if (normalizeForMatch(s.title) === nName) return { isDup: true, spot: s, rule: 'B-live', distance: null }
    }
  }
  return { isDup: false }
}

async function insertSpot(admin, park, userId) {
  const payload = {
    title: park.title, slug: park.slug, type: 'Skatepark',
    features: [], bust_rating: null, lighting: null, is_multi_spot: false,
    description: '', address: park.formattedAddress || '',
    latitude: park.lat, longitude: park.lng,
    photos: [], added_by: userId,
    moderation_status: 'approved', visibility: 'public',
    credit_name: null, credit_url: null,
  }
  const { data: spot, error } = await admin.from('spots').insert(payload).select().single()
  if (error || !spot) throw new Error(`Insert failed: ${error?.message}`)
  return spot
}

async function generateSlug(admin, title) {
  let base = slugify(title)
  let candidate = base
  for (let i = 2; i < 50; i++) {
    const { data } = await admin.from('spots').select('id').eq('slug', candidate).limit(1)
    if (!data?.length) return candidate
    candidate = `${base}-${i}`
  }
  throw new Error(`Could not find unique slug for "${title}"`)
}

// ── Drive folders ─────────────────────────────────────────────────────────────
function createDriveFolder(city, spotTitle, spotSlug, driveFolder) {
  const base      = `${DRIVE_ROOT}/${driveFolder}`
  const safeCity  = sanitizeFolderName(city)
  const safeTitle = sanitizeFolderName(spotTitle)
  const parkFolder = `${base}/${safeCity}/${safeTitle} [${spotSlug}]`
  const addedPath  = `${parkFolder}/_added`
  mkdirSync(addedPath, { recursive: true })
  return { parkFolder, addedPath }
}

function appendFolderEntry(addedPath, spotId) {
  let folders = {}
  if (existsSync(FOLDERS_FILE)) {
    try { folders = JSON.parse(readFileSync(FOLDERS_FILE, 'utf8')) } catch {}
  }
  folders[addedPath] = spotId
  writeFileSync(FOLDERS_FILE, JSON.stringify(folders, null, 2))
}

// ── Progress ──────────────────────────────────────────────────────────────────
function loadProgress() {
  if (!existsSync(PROGRESS_FILE)) return { results: [] }
  try { return JSON.parse(readFileSync(PROGRESS_FILE, 'utf8')) } catch { return { results: [] } }
}

function saveProgress(data) {
  writeFileSync(PROGRESS_FILE, JSON.stringify(data, null, 2))
}

// ── Source JSON updaters ──────────────────────────────────────────────────────
function updateSourceJson(sourceFile, url, updates) {
  try {
    const d = JSON.parse(readFileSync(sourceFile, 'utf8'))
    const idx = d.parks?.findIndex(p => p.url === url)
    if (idx !== undefined && idx >= 0) {
      Object.assign(d.parks[idx], updates)
      writeFileSync(sourceFile, JSON.stringify(d, null, 2))
    }
  } catch {}
}

// ── Collect all city-level parks ──────────────────────────────────────────────
function collectCityLevelParks() {
  const stateFiles = [
    ['scripts/import-output/cd-florida.json', null],
    ['scripts/import-output/cd-california.json', null],
    ['scripts/import-output/cd-fl-ca-fix.json', null],
    ['scripts/import-output/cd-texas.json', null],
    ...['ny','or','wa','hi','ak','nv','id','az','ut','mt','wy','nm','nd','sd','ne','ks','ok','mn','ia','ar','mo','la','wi','ms','il','al','in','tn','ky','mi','ga','oh','sc','wv','nc','va','dc','pa','md','de','nj','ct','vt','ma','nh','ri','me']
      .map(s => [`scripts/import-output/cd-${s}.json`, s.toUpperCase()])
  ]
  const all = []
  for (const [f, codeHint] of stateFiles) {
    if (!existsSync(f)) continue
    try {
      const d = JSON.parse(readFileSync(f, 'utf8'))
      const stateCode = d.state_code || codeHint || f.match(/cd-(\w+)\.json/)?.[1]?.toUpperCase()
      const parks = (d.parks || []).filter(p => p.skip_reason === 'city-level')
      for (const p of parks) all.push({ ...p, stateCode, sourceFile: f })
    } catch {}
  }
  return all
}

// ── HTML report ───────────────────────────────────────────────────────────────
function buildHtml(results) {
  const h = label =>
    `<h2 style="background:#d4785a;color:#fff;font-weight:bold;padding:10px 16px;margin:28px 0 8px;border-radius:4px;">${htmlEsc(label)}</h2>`

  const added    = results.filter(r => r.outcome === 'added')
  const dups     = results.filter(r => r.outcome === 'dup')
  const skipped  = results.filter(r => r.outcome === 'skipped')
  const errors   = results.filter(r => r.outcome === 'error')

  const addedRows = added.map(r => `
  <tr>
    <td>${htmlEsc(r.correctState)}</td>
    <td><a href="https://www.seshwars.com/spots/${htmlEsc(r.slug||'')}" target="_blank">${htmlEsc(r.title)}</a></td>
    <td>${htmlEsc(r.city||'')}</td>
    <td>${htmlEsc(r.method||'')}</td>
    <td><a href="${htmlEsc(r.url||'')}" target="_blank">listing</a></td>
  </tr>`).join('') || '<tr><td colspan="5" style="color:#aaa;font-style:italic">None</td></tr>'

  const dupRows = dups.map(r => `
  <tr>
    <td>${htmlEsc(r.correctState)}</td>
    <td>${htmlEsc(r.name||r.title||'')}</td>
    <td><a href="https://www.seshwars.com/spots/${htmlEsc(r.dupSpot?.slug||'')}" target="_blank">${htmlEsc(r.dupSpot?.title||'')}</a></td>
    <td>${r.dupDistance != null ? r.dupDistance+'m' : r.dupRule||''}</td>
    <td><a href="${htmlEsc(r.url||'')}" target="_blank">listing</a></td>
  </tr>`).join('') || '<tr><td colspan="5" style="color:#aaa;font-style:italic">None</td></tr>'

  const skipRows = [...skipped, ...errors].map(r => `
  <tr>
    <td>${htmlEsc(r.correctState)}</td>
    <td><a href="${htmlEsc(r.url||'')}" target="_blank">${htmlEsc(r.name||'')}</a></td>
    <td>${htmlEsc(r.city||'')}</td>
    <td>${htmlEsc(r.failedAttempts?.join('; ')||r.reason||'')}</td>
  </tr>`).join('') || '<tr><td colspan="4" style="color:#aaa;font-style:italic">None</td></tr>'

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>CD City-Skip Recheck</title>
<style>
  body{font-family:system-ui,sans-serif;max-width:1200px;margin:24px auto;padding:0 16px}
  h1{font-size:1.5em;color:#d4785a}
  .meta{color:#555;font-size:.9em;margin-bottom:24px}
  table{width:100%;border-collapse:collapse;margin-bottom:8px;font-size:.9em}
  th{text-align:left;border-bottom:2px solid #ddd;padding:6px 10px;background:#faf8f5}
  td{padding:6px 10px;border-bottom:1px solid #eee}
  tr:hover td{background:#fff8f6}
  a{color:#d4785a;text-decoration:none}
  a:hover{text-decoration:underline}
</style>
</head>
<body>
<h1>CD City-Skip Recheck</h1>
<div class="meta">Generated ${new Date().toISOString().slice(0,16).replace('T',' ')} · ${added.length} added · ${dups.length} dups · ${skipped.length+errors.length} still unresolved</div>
<div class="meta"><strong>Root cause:</strong> (1) KS pattern "kansas" matched "arkansas" → 33 AR parks geocoded against wrong KS bounds → all failed isValidCoord. (2) WA excludePattern "washington-dc" didn't match slug "washington-d-c-skateparks" → 9 DC parks scraped into WA with wrong bounds. (3) forwardGeocode only accepted Mapbox types "address" and "poi", rejecting "street" intersections.</div>

${h(`Added (${added.length})`)}
<table>
  <thead><tr><th>State</th><th>Title</th><th>City</th><th>Located via</th><th>Listing</th></tr></thead>
  <tbody>${addedRows}</tbody>
</table>

${h(`Skipped as Duplicates (${dups.length})`)}
<table>
  <thead><tr><th>State</th><th>Name</th><th>Matched Existing Spot</th><th>Distance / Rule</th><th>Listing</th></tr></thead>
  <tbody>${dupRows}</tbody>
</table>

${h(`Still Unresolved (${skipped.length + errors.length})`)}
<table>
  <thead><tr><th>State</th><th>Listing</th><th>City</th><th>Attempts Failed</th></tr></thead>
  <tbody>${skipRows}</tbody>
</table>
</body>
</html>`
}

// ── Main ──────────────────────────────────────────────────────────────────────
const admin = createClient(SUPABASE_URL, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } })

const progress = loadProgress()
const doneUrls = new Set(progress.results.map(r => r.url))
const results  = [...progress.results]

console.log('CD City-Skip Recheck')
console.log('════════════════════════════════════════════════════════════════')

const userId = await getUserId(admin)
console.log(`User ID: ${userId}`)

const allParks = collectCityLevelParks()
console.log(`\nFound ${allParks.length} city-level-skipped parks across all state files`)

const existingSpots = await loadAllSpots(admin)
console.log(`Loaded ${existingSpots.length} existing spots\n`)

for (const park of allParks) {
  if (doneUrls.has(park.url)) {
    console.log(`  [skip] already processed: ${park.url?.split('/').slice(-2,-1)[0]}`)
    continue
  }

  const sc        = correctState(park)
  const stateInfo = STATE_INFO[sc]
  if (!stateInfo) {
    console.log(`  [warn] No STATE_INFO for ${sc}, skipping: ${park.name}`)
    const r = { url: park.url, name: park.name, city: park.city, correctState: sc, outcome: 'skipped', reason: `no state info for ${sc}` }
    results.push(r); saveProgress({ results }); doneUrls.add(park.url); continue
  }

  console.log(`\n[${sc}] ${park.name || '(no name)'} | ${park.city || '(no city)'} | ${park.url?.split('/').slice(-2,-1)[0]}`)

  // ── Re-fetch page ──
  let html, freshName, freshCity, streetAddress
  try {
    html = await fetchHtml(park.url)
    const og   = extractOgTitle(html)
    freshName  = og.parkName || extractH1(html) || park.name
    freshCity  = og.city || park.city || null
    streetAddress = extractAddressFromPage(html)
    if (detectStatus(html) === 'closed') {
      console.log(`    closed — skipping`)
      const r = { url: park.url, name: freshName, city: freshCity, correctState: sc, outcome: 'skipped', reason: 'closed', stateCode: park.stateCode }
      results.push(r); saveProgress({ results }); doneUrls.add(park.url); continue
    }
    console.log(`    name:"${freshName}" city:"${freshCity}" addr:"${streetAddress||'none'}"`)
  } catch (err) {
    console.error(`    fetch failed: ${err.message}`)
    const r = { url: park.url, name: park.name, city: park.city, correctState: sc, outcome: 'error', reason: `fetch failed: ${err.message}`, stateCode: park.stateCode, failedAttempts: ['fetch-failed'] }
    results.push(r); saveProgress({ results }); doneUrls.add(park.url); continue
  }

  if (!freshName || freshName === '- , Iowa Skateparks' || freshName === '-') {
    // Try slug as name fallback
    const slugName = (park.url?.split('/').slice(-2,-1)[0] || '').replace(/-/g,' ').replace(/\s+/g,' ').trim()
    if (slugName.length > 2) {
      freshName = slugName.split(' ').map(w => w.charAt(0).toUpperCase()+w.slice(1)).join(' ')
    } else {
      console.log(`    no usable name — skipping`)
      const r = { url: park.url, name: park.name, city: freshCity, correctState: sc, outcome: 'skipped', reason: 'no-name', stateCode: park.stateCode, failedAttempts: ['no-name'] }
      results.push(r); saveProgress({ results }); doneUrls.add(park.url); continue
    }
  }

  // ── Step a: OG coords from re-fetched page ──
  const failedAttempts = []
  let geo = null

  const ogCoords = extractOgCoords(html, stateInfo)
  if (ogCoords) {
    geo = { ...ogCoords, formattedAddress: null, method: `og-${ogCoords.source}` }
    // Reverse geocode for address
    const addr = await reverseGeocode(ogCoords.lat, ogCoords.lng)
    if (addr) geo.formattedAddress = addr
    console.log(`    ✓ OG coords: ${ogCoords.lat},${ogCoords.lng} (${ogCoords.source})`)
  } else {
    failedAttempts.push('og-coords-absent')
  }

  // ── Steps b/c/d: Mapbox geocoding ──
  if (!geo) {
    geo = await tryGeocode(freshName, freshCity, stateInfo, streetAddress)
    if (geo) {
      console.log(`    ✓ geocode (${geo.method}): ${geo.lat},${geo.lng}`)
    } else {
      failedAttempts.push('geocode-poi', streetAddress ? 'geocode-address' : 'geocode-no-addr', 'geocode-general')
      console.log(`    ✗ geocode failed — staying unresolved`)
      const r = { url: park.url, name: freshName, city: freshCity, correctState: sc, outcome: 'skipped', reason: 'geocode-failed', stateCode: park.stateCode, failedAttempts }
      results.push(r); saveProgress({ results }); doneUrls.add(park.url); continue
    }
  }

  // ── Build title & slug ──
  const title = titleForSpot(freshName, freshCity || stateInfo.name)
  const city  = freshCity || geo.formattedAddress?.split(',')[1]?.trim() || stateInfo.name

  // ── Dedup check (in-memory) ──
  const dupCheck = checkDuplicate({ title, lat: geo.lat, lng: geo.lng, city, formattedAddress: geo.formattedAddress }, existingSpots, stateInfo)
  if (dupCheck.isDup) {
    console.log(`    dup (rule ${dupCheck.rule}): ${dupCheck.spot?.title}`)
    const r = { url: park.url, name: freshName, title, city, correctState: sc, outcome: 'dup', dupRule: dupCheck.rule, dupSpot: { slug: dupCheck.spot?.slug, title: dupCheck.spot?.title }, dupDistance: dupCheck.distance, stateCode: park.stateCode }
    results.push(r); saveProgress({ results }); doneUrls.add(park.url)
    updateSourceJson(park.sourceFile, park.url, { action: 'skipped-dup', skip_reason: null, matched_spot: dupCheck.spot?.id })
    continue
  }

  // ── Pre-insert live check ──
  const liveCheck = await preInsertCheck(admin, { title, lat: geo.lat, lng: geo.lng, formattedAddress: geo.formattedAddress }, stateInfo)
  if (liveCheck.isDup) {
    console.log(`    live-dup (rule ${liveCheck.rule}): ${liveCheck.spot?.title}`)
    const r = { url: park.url, name: freshName, title, city, correctState: sc, outcome: 'dup', dupRule: liveCheck.rule, dupSpot: { slug: liveCheck.spot?.slug, title: liveCheck.spot?.title }, dupDistance: liveCheck.distance, stateCode: park.stateCode }
    results.push(r); saveProgress({ results }); doneUrls.add(park.url)
    updateSourceJson(park.sourceFile, park.url, { action: 'skipped-dup', skip_reason: null, matched_spot: liveCheck.spot?.id })
    continue
  }

  // ── Insert ──
  const slug = await generateSlug(admin, title)
  let spot
  try {
    spot = await insertSpot(admin, { title, slug, lat: geo.lat, lng: geo.lng, formattedAddress: geo.formattedAddress, city }, userId)
    console.log(`    ✓ added: ${title} [${slug}]`)
  } catch (err) {
    console.error(`    insert error: ${err.message}`)
    const r = { url: park.url, name: freshName, title, city, correctState: sc, outcome: 'error', reason: `insert: ${err.message}`, stateCode: park.stateCode }
    results.push(r); saveProgress({ results }); doneUrls.add(park.url); continue
  }

  // ── Drive folder ──
  try {
    const { addedPath } = createDriveFolder(city, title, slug, stateInfo.driveFolder)
    appendFolderEntry(addedPath, spot.id)
    console.log(`    drive: ${addedPath}`)
  } catch (err) {
    console.error(`    drive folder error: ${err.message}`)
  }

  // ── Update source JSON ──
  updateSourceJson(park.sourceFile, park.url, {
    action: 'added', skip_reason: null, title, slug, spot_id: spot.id, spot_slug: slug,
    lat: geo.lat, lng: geo.lng, formattedAddress: geo.formattedAddress,
    recheck_method: geo.method,
  })

  // ── Add to in-memory spots list ──
  existingSpots.push({ id: spot.id, title, slug, latitude: geo.lat, longitude: geo.lng, address: geo.formattedAddress, type: 'Skatepark' })

  const r = { url: park.url, name: freshName, title, slug, city, correctState: sc, outcome: 'added', method: geo.method, stateCode: park.stateCode }
  results.push(r); saveProgress({ results }); doneUrls.add(park.url)
}

// ── Summary ───────────────────────────────────────────────────────────────────
const added   = results.filter(r => r.outcome === 'added')
const dups    = results.filter(r => r.outcome === 'dup')
const skipped = results.filter(r => r.outcome === 'skipped' || r.outcome === 'error')
console.log('\n════════════════════════════════════════════════════════════════')
console.log(`RECHECK COMPLETE: ${allParks.length} parks rechecked`)
console.log(`  Added:       ${added.length}`)
console.log(`  Duplicates:  ${dups.length}`)
console.log(`  Unresolved:  ${skipped.length}`)
const byMethod = {}
added.forEach(r => { byMethod[r.method] = (byMethod[r.method]||0)+1 })
Object.entries(byMethod).forEach(([m,c]) => console.log(`    ${m}: ${c}`))

// ── HTML ──────────────────────────────────────────────────────────────────────
writeFileSync(HTML_FILE, buildHtml(results))
console.log(`\nReport: ${HTML_FILE}`)
