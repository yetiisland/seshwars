#!/usr/bin/env node
/**
 * cd-reconcile.mjs
 * Reconcile Concrete Disciples skatepark imports for FL, CA, TX.
 * Usage: node scripts/cd-reconcile.mjs [--dry-run]
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, rmSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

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
const env          = { ...loadEnvFile('.env'), ...loadEnvFile('.env.import.local') }
const SUPABASE_URL = env.VITE_SUPABASE_URL
const SERVICE_KEY  = env.SUPABASE_SERVICE_ROLE_KEY
const MAPBOX_TOKEN = env.VITE_MAPBOX_TOKEN

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const DRY_RUN = process.argv.includes('--dry-run')
if (DRY_RUN) console.log('DRY RUN — no DB writes or Drive changes\n')

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
})

// ── Constants ─────────────────────────────────────────────────────────────────
const OUTPUT_DIR       = 'scripts/import-output'
const TODAY            = new Date().toISOString().slice(0, 10)
const BACKUP_OLD       = `${OUTPUT_DIR}/cd-duplicates-backup-2026-12-17.json`
const BACKUP_NEW       = `${OUTPUT_DIR}/cd-reconcile-backup-${TODAY}.json`
const REPORT_FILE      = `${OUTPUT_DIR}/cd-reconcile.html`
const FOLDERS_FILE     = `${OUTPUT_DIR}/park-photo-folders.json`
const CD_CUTOFF        = '2026-12-16T00:00:00Z'
const IMPORT_EMAIL     = 'taylorselgas@gmail.com'

const DRIVE_BASE = {
  FL: '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos/Florida',
  CA: '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos/California',
  TX: '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos/Texas',
}
const STATE_FULL = { FL: 'Florida', CA: 'California', TX: 'Texas' }
// [minLat, maxLat, minLng, maxLng]
const STATE_BOUNDS = {
  FL: [24.4, 31.1, -87.7, -79.9],
  CA: [32.5, 42.1, -124.5, -114.1],
  TX: [25.8, 36.5, -106.7, -93.5],
}
const GENERIC_NAMES = ['centennial', 'greenfield', 'live oak', 'monument', 'mountain view', 'pioneer']

mkdirSync(OUTPUT_DIR, { recursive: true })

// ── Utilities ─────────────────────────────────────────────────────────────────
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
    .replace(/\bskate\s+park\b/g, '').replace(/\bskatepark\b/g, '')
    .replace(/\bpark\b/g, '').replace(/\bthe\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function slugify(title, suffix = '') {
  const base = title.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-')
    .replace(/-+/g, '-').replace(/^-|-$/g, '')
  return suffix ? `${base}-${suffix}` : base
}

function normalizeTitle(raw) {
  if (!raw) return ''
  return raw
    .replace(/&#8211;|&#x2013;|&ndash;/gi, ' ').replace(/&#8212;|&#x2014;|&mdash;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&nbsp;/gi, ' ')
    .replace(/\s*[-–—]\s*/g, ' ').replace(/\s{2,}/g, ' ').trim()
    .split(' ').filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

function titleForSpot(rawName, city) {
  const title = normalizeTitle(rawName)
  const core = title.toLowerCase()
    .replace(/\bskate\s+park\b/g, '').replace(/\bskatepark\b/g, '')
    .replace(/\bpark\b/g, '').replace(/\bthe\b/g, '').replace(/\bsk8\b/g, '')
    .replace(/[^a-z0-9]/g, '').trim()
  if (!core || core.length < 2) return normalizeTitle(`${city} Skatepark`)
  return title
}

function sanitizeFolderName(name) {
  return name.replace(/[/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
}

function htmlEsc(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function getSpotState(spot) {
  const lat = spot.latitude, lng = spot.longitude
  if (!lat || !lng) return null
  for (const [state, [minLat, maxLat, minLng, maxLng]] of Object.entries(STATE_BOUNDS)) {
    if (lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng) return state
  }
  return null
}

function isCdImport(spot, importUserId) {
  return spot.added_by === importUserId &&
    spot.type?.toLowerCase() === 'skatepark' &&
    !spot.credit_url &&
    spot.created_at >= CD_CUTOFF
}

function addressHasFullStateName(address, state) {
  const full = STATE_FULL[state]
  if (!address || !full) return false
  return address.includes(full)
}

function fixAddressAbbrev(address, state) {
  if (!address) return null
  const full = STATE_FULL[state]
  if (!full) return null
  const replaced = address.replace(
    new RegExp(`(,\\s*|\\s+)${state}(\\s+\\d{5}|\\s*,|\\s*$)`, 'g'),
    `$1${full}$2`
  )
  return replaced !== address ? replaced : null
}

async function reverseGeocode(lat, lng) {
  if (!MAPBOX_TOKEN) return null
  try {
    await new Promise(r => setTimeout(r, 300))
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?access_token=${MAPBOX_TOKEN}&types=address,place&limit=1`
    const res = await fetch(url)
    const json = await res.json()
    return json.features?.[0]?.place_name ?? null
  } catch { return null }
}

// ── Load listings ─────────────────────────────────────────────────────────────
function loadListings() {
  const flData  = JSON.parse(readFileSync(`${OUTPUT_DIR}/cd-florida.json`, 'utf8'))
  const fixData = JSON.parse(readFileSync(`${OUTPUT_DIR}/cd-fl-ca-fix.json`, 'utf8'))
  const caData  = JSON.parse(readFileSync(`${OUTPUT_DIR}/cd-california.json`, 'utf8'))
  const txData  = JSON.parse(readFileSync(`${OUTPUT_DIR}/cd-texas.json`, 'utf8'))
  const fixParks = fixData.parks || []

  // FL: 191 from cd-florida.json (188 with coords) + 3 geocode-fixed from fix run
  const flMap = new Map()
  for (const p of (flData.collected || [])) {
    if (p.lat && p.lng) {
      flMap.set(p.url, { url: p.url, name: p.name, city: p.city || '', state: 'FL', lat: p.lat, lng: p.lng, formattedAddress: p.address || '' })
    }
  }
  for (const p of fixParks.filter(p => p.state === 'FL' && p.lat && p.lng)) {
    if (!flMap.has(p.url)) {
      flMap.set(p.url, { url: p.url, name: p.name, city: p.city || '', state: 'FL', lat: p.lat, lng: p.lng, formattedAddress: p.formattedAddress || '' })
    }
  }

  // CA: fix run parks with coords (276) + initial CA parks for the skipped-prev-import ones (50)
  const caMap = new Map()
  // Start with fix run CA parks that have coords
  for (const p of fixParks.filter(p => p.state === 'CA' && p.lat && p.lng)) {
    caMap.set(p.url, { url: p.url, name: p.name, city: p.city || '', state: 'CA', lat: p.lat, lng: p.lng, formattedAddress: p.formattedAddress || '' })
  }
  // Fill in coords for fix-run CA parks that were skipped-prev-import (null coords)
  for (const p of (caData.parks || [])) {
    if (p.lat && p.lng) {
      if (!caMap.has(p.url)) {
        caMap.set(p.url, { url: p.url, name: p.name, city: p.city || '', state: 'CA', lat: p.lat, lng: p.lng, formattedAddress: p.formattedAddress || '' })
      }
    }
  }

  // TX: all parks with coords from cd-texas.json
  const txMap = new Map()
  for (const p of (txData.parks || [])) {
    if (p.lat && p.lng) {
      txMap.set(p.url, { url: p.url, name: p.name, city: p.city || '', state: 'TX', lat: p.lat, lng: p.lng, formattedAddress: p.formattedAddress || '' })
    }
  }

  const byState = {
    FL: dedupeListings([...flMap.values()]),
    CA: dedupeListings([...caMap.values()]),
    TX: dedupeListings([...txMap.values()]),
  }

  for (const [st, listings] of Object.entries(byState)) {
    console.log(`  ${st}: ${listings.length} unique listings`)
  }
  return byState
}

function dedupeListings(listings) {
  const unique = []
  for (const l of listings) {
    const isDup = unique.some(u => {
      const dist = haversineMeters(u.lat, u.lng, l.lat, l.lng)
      if (dist <= 300) return true
      if (u.city?.toLowerCase().trim() === l.city?.toLowerCase().trim() &&
          normalizeForMatch(u.name) === normalizeForMatch(l.name) &&
          normalizeForMatch(u.name).length >= 3) return true
      return false
    })
    if (!isDup) unique.push(l)
  }
  return unique
}

// ── Supabase loaders ──────────────────────────────────────────────────────────
async function loadAllSkateparks() {
  console.log('Loading all Skatepark spots…')
  const spots = []
  let page = 0
  while (true) {
    const { data, error } = await admin.from('spots')
      .select('id, title, slug, type, address, latitude, longitude, photos, added_by, created_at, credit_url, credit_name, visibility, moderation_status')
      .ilike('type', 'skatepark')
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(`Load spots page ${page}: ${error.message}`)
    if (!data?.length) break
    spots.push(...data)
    if (data.length < 1000) break
    page++
  }
  console.log(`  Loaded ${spots.length} Skatepark spots`)
  return spots
}

async function getImportUserId() {
  const { data: { users }, error } = await admin.auth.admin.listUsers({ perPage: 1000 })
  if (error) throw new Error(`listUsers: ${error.message}`)
  const user = users.find(u => u.email === IMPORT_EMAIL)
  if (!user) throw new Error(`${IMPORT_EMAIL} not found`)
  return user.id
}

async function getActivityCounts(spotIds) {
  const counts = new Map(spotIds.map(id => [id, { reviews: 0, saves: 0, reports: 0, trickListSpots: 0 }]))
  for (let i = 0; i < spotIds.length; i += 100) {
    const batch = spotIds.slice(i, i + 100)
    const [revR, saveR, repR, tlR] = await Promise.all([
      admin.from('spot_reviews').select('spot_id').in('spot_id', batch),
      admin.from('saved_spots').select('spot_id').in('spot_id', batch),
      admin.from('spot_reports').select('spot_id').in('spot_id', batch),
      admin.from('trick_list_spots').select('spot_id').in('spot_id', batch),
    ])
    for (const r of revR.data  || []) counts.has(r.spot_id) && counts.get(r.spot_id).reviews++
    for (const r of saveR.data || []) counts.has(r.spot_id) && counts.get(r.spot_id).saves++
    for (const r of repR.data  || []) counts.has(r.spot_id) && counts.get(r.spot_id).reports++
    for (const r of tlR.data   || []) counts.has(r.spot_id) && counts.get(r.spot_id).trickListSpots++
  }
  return counts
}

// ── Matching ──────────────────────────────────────────────────────────────────
function matchSpotsToListing(listing, allSpots) {
  const nName = normalizeForMatch(listing.name)
  const seen  = new Set()
  const matches = []

  for (const spot of allSpots) {
    if (!spot.latitude || !spot.longitude) continue
    const spotState = getSpotState(spot)
    if (spotState && spotState !== listing.state) continue

    const dist = haversineMeters(listing.lat, listing.lng, spot.latitude, spot.longitude)
    if (dist <= 300) {
      if (!seen.has(spot.id)) { seen.add(spot.id); matches.push({ spot, dist, rule: 'distance' }) }
      continue
    }
    if (dist <= 50000 && nName.length >= 5 && nName === normalizeForMatch(spot.title)) {
      if (!seen.has(spot.id)) { seen.add(spot.id); matches.push({ spot, dist, rule: 'name' }) }
    }
  }
  return matches
}

function classifyListings(byState, allSpots, importUserId) {
  const ok = [], missing = [], extraCopies = []
  for (const [state, listings] of Object.entries(byState)) {
    for (const listing of listings) {
      const matches = matchSpotsToListing(listing, allSpots)
      if (matches.length === 0)      missing.push({ listing, state })
      else if (matches.length === 1) ok.push({ listing, spot: matches[0].spot, state })
      else                            extraCopies.push({ listing, spots: matches.map(m => m.spot), state })
    }
  }
  return { ok, missing, extraCopies }
}

function findOrphans(cdSpots, byState) {
  return cdSpots.filter(spot => {
    const spotState = getSpotState(spot)
    if (!spotState || !byState[spotState]) return true
    return !byState[spotState].some(listing => {
      const dist = haversineMeters(listing.lat, listing.lng, spot.latitude, spot.longitude)
      if (dist <= 300) return true
      if (normalizeForMatch(listing.name).length >= 5 &&
          normalizeForMatch(listing.name) === normalizeForMatch(spot.title)) return true
      return false
    })
  })
}

// ── Choose which spot to keep ─────────────────────────────────────────────────
function chooseKeep(spots, importUserId, activityCounts) {
  const nonCd = spots.filter(s => !isCdImport(s, importUserId))
  if (nonCd.length > 0) return nonCd[0]
  return spots.slice().sort((a, b) => {
    const pa = (a.photos || []).length, pb = (b.photos || []).length
    if (pa !== pb) return pb - pa
    const ca = activityCounts.get(a.id) || {}, cb = activityCounts.get(b.id) || {}
    const ta = (ca.reviews||0)+(ca.saves||0)+(ca.reports||0)+(ca.trickListSpots||0)
    const tb = (cb.reviews||0)+(cb.saves||0)+(cb.reports||0)+(cb.trickListSpots||0)
    if (ta !== tb) return tb - ta
    return a.created_at < b.created_at ? -1 : 1
  })[0]
}

// ── Live pre-insert dup check ─────────────────────────────────────────────────
async function preInsertCheck(lat, lng, name) {
  const pad = 0.003
  const { data: nearby } = await admin.from('spots')
    .select('id, title, slug, latitude, longitude, address')
    .ilike('type', 'skatepark')
    .gte('latitude', lat - pad).lte('latitude', lat + pad)
    .gte('longitude', lng - pad).lte('longitude', lng + pad)
  for (const s of nearby || []) {
    if (!s.latitude || !s.longitude) continue
    const dist = haversineMeters(lat, lng, s.latitude, s.longitude)
    if (dist <= 300) return { isDup: true, spot: s }
  }
  const nName = normalizeForMatch(name)
  if (nName.length >= 5) {
    const words = name.split(' ').slice(0, 2).join('%')
    const { data: named } = await admin.from('spots').select('id,title,slug,address')
      .ilike('type', 'skatepark').ilike('title', `%${words}%`).limit(20)
    for (const s of named || []) {
      if (normalizeForMatch(s.title) === nName) return { isDup: true, spot: s }
    }
  }
  return { isDup: false }
}

// ── Restore from backup ───────────────────────────────────────────────────────
async function restoreFromBackup(backupSpot, importUserId) {
  const live = await preInsertCheck(backupSpot.latitude, backupSpot.longitude, backupSpot.title)
  if (live.isDup) return { status: 'already-exists', spot: live.spot }

  const payload = {
    id:                backupSpot.id,
    title:             backupSpot.title,
    slug:              backupSpot.slug,
    type:              'Skatepark',
    features:          [],
    bust_rating:       null,
    lighting:          null,
    is_multi_spot:     false,
    description:       '',
    address:           backupSpot.address || '',
    latitude:          backupSpot.latitude,
    longitude:         backupSpot.longitude,
    photos:            backupSpot.photos || [],
    added_by:          backupSpot.added_by || importUserId,
    moderation_status: 'approved',
    visibility:        'public',
    credit_name:       null,
    credit_url:        null,
  }

  if (DRY_RUN) return { status: 'dry-run', spot: { ...payload, created_at: backupSpot.created_at } }

  const { data: spot, error } = await admin.from('spots').insert(payload).select().single()
  if (error) throw new Error(`Restore failed for ${backupSpot.title}: ${error.message}`)
  return { status: 'restored', spot }
}

// ── Create new spot ───────────────────────────────────────────────────────────
async function createNewSpot(listing, importUserId) {
  const title  = titleForSpot(listing.name, listing.city)
  const suffix = Math.random().toString(36).slice(2, 6)
  const slug   = slugify(title, suffix)

  let address = listing.formattedAddress || ''
  if (!addressHasFullStateName(address, listing.state)) {
    const geocoded = await reverseGeocode(listing.lat, listing.lng)
    if (geocoded && addressHasFullStateName(geocoded, listing.state)) {
      address = geocoded
    } else {
      address = listing.city ? `${listing.city}, ${STATE_FULL[listing.state]}, USA` : `${STATE_FULL[listing.state]}, USA`
    }
  }

  const live = await preInsertCheck(listing.lat, listing.lng, title)
  if (live.isDup) return { status: 'already-exists', spot: live.spot }

  const payload = {
    title, slug, type: 'Skatepark',
    features: [], bust_rating: null, lighting: null, is_multi_spot: false,
    description: '', address,
    latitude: listing.lat, longitude: listing.lng,
    photos: [], added_by: importUserId,
    moderation_status: 'approved', visibility: 'public',
    credit_name: null, credit_url: null,
  }

  if (DRY_RUN) return { status: 'dry-run', spot: { ...payload, id: `dry-${Date.now()}`, created_at: new Date().toISOString() } }

  const { data: spot, error } = await admin.from('spots').insert(payload).select().single()
  if (error) throw new Error(`Insert failed for ${title}: ${error.message}`)
  return { status: 'created', spot }
}

// ── Delete spot ───────────────────────────────────────────────────────────────
const reconcileBackupList = []

async function deleteSpot(spot, reason) {
  reconcileBackupList.push({ ...spot, _delete_reason: reason })
  if (DRY_RUN) { console.log(`    DRY RUN: would delete ${spot.title} (${spot.id})`); return }
  const { data, error } = await admin.from('spots').delete().eq('id', spot.id).select()
  if (error) throw new Error(`Delete failed ${spot.title}: ${error.message}`)
  if (!data?.length) throw new Error(`Delete returned no rows for ${spot.id}`)
}

// ── Address fix ───────────────────────────────────────────────────────────────
async function fixSpotAddress(spot, state) {
  const current = spot.address || ''
  const fixed = fixAddressAbbrev(current, state)
  if (fixed) {
    if (!DRY_RUN) {
      const { error } = await admin.from('spots').update({ address: fixed }).eq('id', spot.id)
      if (error) throw new Error(`Address update failed ${spot.id}: ${error.message}`)
    }
    return { updated: true, oldAddress: current, newAddress: fixed }
  }

  if (MAPBOX_TOKEN) {
    const geocoded = await reverseGeocode(spot.latitude, spot.longitude)
    if (geocoded && addressHasFullStateName(geocoded, state)) {
      if (!DRY_RUN) {
        const { error } = await admin.from('spots').update({ address: geocoded }).eq('id', spot.id)
        if (error) throw new Error(`Address update failed ${spot.id}: ${error.message}`)
      }
      return { updated: true, oldAddress: current, newAddress: geocoded }
    }
  }

  // Fallback: city + state
  const firstPart = current.split(',')[0]?.trim() || ''
  const hasStreet = /\d/.test(firstPart)
  const fallback = hasStreet
    ? `${firstPart}, ${STATE_FULL[state]}, USA`
    : `${STATE_FULL[state]}, USA`
  if (fallback !== current) {
    if (!DRY_RUN) {
      const { error } = await admin.from('spots').update({ address: fallback }).eq('id', spot.id)
      if (error) throw new Error(`Address update failed ${spot.id}: ${error.message}`)
    }
    return { updated: true, oldAddress: current, newAddress: fallback }
  }

  return { updated: false }
}

// ── Drive folders ─────────────────────────────────────────────────────────────
function loadFolders() {
  try { return JSON.parse(readFileSync(FOLDERS_FILE, 'utf8')) } catch { return {} }
}
function saveFolders(folders) {
  if (!DRY_RUN) writeFileSync(FOLDERS_FILE, JSON.stringify(folders, null, 2))
}

function createDriveFolder(state, city, title, slug) {
  const base = DRIVE_BASE[state]
  if (!base) return null
  const parkFolder = `${base}/${sanitizeFolderName(city || 'Unknown')}/${sanitizeFolderName(title)} [${slug}]`
  const addedPath  = `${parkFolder}/_added`
  if (!DRY_RUN) mkdirSync(addedPath, { recursive: true })
  return { parkFolder, addedPath }
}

function isFolderEmpty(folderPath) {
  try {
    for (const item of readdirSync(folderPath)) {
      if (item === '_added') {
        if (readdirSync(`${folderPath}/_added`).length > 0) return false
      } else { return false }
    }
    return true
  } catch { return false }
}

function getPhotosInFolder(dir) {
  const exts = new Set(['.jpg','.jpeg','.png','.gif','.webp','.heic','.mov','.mp4'])
  const photos = []
  try {
    function walk(d) {
      for (const f of readdirSync(d)) {
        const full = `${d}/${f}`
        try {
          if (statSync(full).isDirectory()) walk(full)
          else if (exts.has(f.slice(f.lastIndexOf('.')).toLowerCase())) photos.push(full)
        } catch {}
      }
    }
    walk(dir)
  } catch {}
  return photos
}

// ── HTML Report ───────────────────────────────────────────────────────────────
function spotLink(slug, text) {
  return slug
    ? `<a href="https://www.seshwars.com/spots/${htmlEsc(slug)}" target="_blank">${htmlEsc(text || slug)}</a>`
    : htmlEsc(text || '')
}

function buildHtml({ restored, created, deleted, addressesFixed, orphans, genericNamePairs, beforeCounts, afterCounts, zeroMissing, zeroExtra, missingAfter, extraAfter }) {
  const h2 = (t) => `<h2 style="background:#d4785a;color:#fff;font-weight:bold;padding:8px 12px;margin:20px 0 8px">${t}</h2>`
  const th = `border:1px solid #ccc;padding:4px 8px;background:#f5f5f5;text-align:left`
  const td = `border:1px solid #ccc;padding:4px 8px`

  let html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>CD Reconcile ${TODAY}</title>
<style>body{font-family:system-ui,sans-serif;padding:20px;max-width:1200px;margin:0 auto}
table{border-collapse:collapse;width:100%;font-size:13px;margin-bottom:12px}
th{${th}}td{${td}}a{color:#d4785a}</style></head><body>
<h1>Concrete Disciples Reconciliation — ${TODAY}</h1>`

  html += h2('Final Counts Per State')
  html += `<table><tr><th>State</th><th>Listings</th><th>Before (CD spots)</th><th>After (CD spots)</th><th>MISSING after</th><th>EXTRA after</th></tr>`
  for (const st of ['FL','CA','TX']) {
    const b = beforeCounts[st]||{}, a = afterCounts[st]||{}
    html += `<tr><td>${st}</td><td>${b.listings||0}</td><td>${b.cdSpots||0}</td><td>${a.cdSpots||0}</td>`
    html += `<td>${(missingAfter||[]).filter(m=>m.state===st).length}</td>`
    html += `<td>${(extraAfter||[]).filter(m=>m.state===st).length}</td></tr>`
  }
  html += `</table>`
  html += `<p><strong>Verification: ${zeroMissing ? '✓ 0 MISSING' : '⚠ still MISSING'} · ${zeroExtra ? '✓ 0 EXTRA' : '⚠ still EXTRA'}</strong></p>`

  html += h2(`Restored (${restored.length})`)
  if (!restored.length) { html += '<p>None</p>' } else {
    html += `<table><tr><th>Title</th><th>State</th><th>Source</th><th>Status</th></tr>`
    for (const r of restored)
      html += `<tr><td>${spotLink(r.spot?.slug, r.spot?.title||r.listing?.name)}</td><td>${r.state}</td><td>${htmlEsc(r.source)}</td><td>${htmlEsc(r.status)}</td></tr>`
    html += `</table>`
  }

  html += h2(`Created (${created.length})`)
  if (!created.length) { html += '<p>None</p>' } else {
    html += `<table><tr><th>Title</th><th>State</th><th>City</th><th>Status</th></tr>`
    for (const r of created)
      html += `<tr><td>${spotLink(r.spot?.slug, r.spot?.title||r.listing?.name)}</td><td>${r.state}</td><td>${htmlEsc(r.listing?.city)}</td><td>${htmlEsc(r.status)}</td></tr>`
    html += `</table>`
  }

  html += h2(`Deleted Extra Copies (${deleted.length})`)
  if (!deleted.length) { html += '<p>None</p>' } else {
    html += `<table><tr><th>Title</th><th>ID</th><th>State</th><th>Kept</th><th>Reason</th></tr>`
    for (const d of deleted)
      html += `<tr><td>${htmlEsc(d.spot?.title)}</td><td style="font-size:11px">${htmlEsc(d.spot?.id)}</td><td>${d.state}</td><td>${spotLink(d.kept?.slug, d.kept?.title)}</td><td>${htmlEsc(d.reason)}</td></tr>`
    html += `</table>`
  }

  html += h2(`Addresses Reformatted (${addressesFixed.length})`)
  if (!addressesFixed.length) { html += '<p>None</p>' } else {
    html += `<table><tr><th>Title</th><th>Old Address</th><th>New Address</th></tr>`
    for (const a of addressesFixed)
      html += `<tr><td>${spotLink(a.spot?.slug, a.spot?.title)}</td><td>${htmlEsc(a.oldAddress)}</td><td>${htmlEsc(a.newAddress)}</td></tr>`
    html += `</table>`
  }

  html += h2(`Orphans to Check (${orphans.length})`)
  if (!orphans.length) { html += '<p>None</p>' } else {
    html += `<table><tr><th>Title</th><th>Slug</th><th>Address</th><th>Lat</th><th>Lng</th></tr>`
    for (const o of orphans)
      html += `<tr><td>${spotLink(o.spot?.slug, o.spot?.title)}</td><td>${htmlEsc(o.spot?.slug)}</td><td>${htmlEsc(o.spot?.address)}</td><td>${o.spot?.latitude||''}</td><td>${o.spot?.longitude||''}</td></tr>`
    html += `</table>`
  }

  html += h2('Generic Name Pairs')
  if (!genericNamePairs.length) { html += '<p>No generic-name duplicates found — all in separate locations.</p>' } else {
    html += `<table><tr><th>Name</th><th>Count</th><th>Result</th><th>Spots</th></tr>`
    for (const gp of genericNamePairs) {
      const links = gp.spots.map(s => `${spotLink(s.slug, s.title)} (${s.address||s.id})`).join('<br>')
      html += `<tr><td>${htmlEsc(gp.name)}</td><td>${gp.spots.length}</td><td>${htmlEsc(gp.issue||'different locations — OK')}</td><td>${links}</td></tr>`
    }
    html += `</table>`
  }

  html += `</body></html>`
  return html
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  // Phase 1: Load listings
  console.log('\n=== Phase 1: Load source listings ===')
  const byState = loadListings()

  // Phase 2: Load DB + user
  console.log('\n=== Phase 2: Load database ===')
  const [allSpots, importUserId] = await Promise.all([loadAllSkateparks(), getImportUserId()])
  const cdSpots = allSpots.filter(s => isCdImport(s, importUserId))
  console.log(`  CD-imported spots: ${cdSpots.length}`)

  const beforeCounts = {}
  for (const st of ['FL','CA','TX']) {
    const stCd  = cdSpots.filter(s => getSpotState(s) === st)
    beforeCounts[st] = { cdSpots: stCd.length, listings: (byState[st]||[]).length }
    console.log(`  ${st}: ${stCd.length} CD spots, ${(byState[st]||[]).length} listings`)
  }

  // Phase 3: Classify
  console.log('\n=== Phase 3: Classify listings ===')
  const { ok, missing, extraCopies } = classifyListings(byState, allSpots, importUserId)
  const orphans = findOrphans(cdSpots, byState)
  console.log(`  OK=${ok.length} MISSING=${missing.length} EXTRA=${extraCopies.length} ORPHANS=${orphans.length}`)
  for (const st of ['FL','CA','TX']) {
    console.log(`  ${st}: ${missing.filter(m=>m.state===st).length} MISSING, ${extraCopies.filter(e=>e.state===st).length} EXTRA, ${orphans.filter(o=>getSpotState(o.spot)===st).length} ORPHANS`)
  }

  // Load old dedup backup for restoration
  let oldBackup = []
  try { oldBackup = JSON.parse(readFileSync(BACKUP_OLD, 'utf8')) } catch {}
  console.log(`  Old backup: ${oldBackup.length} spots`)

  // Phase 4: Fix extra copies
  console.log('\n=== Phase 4: Fix extra copies ===')
  const extraIds = extraCopies.flatMap(e => e.spots.map(s => s.id))
  const activityCounts = extraIds.length ? await getActivityCounts(extraIds) : new Map()
  const deletedLog = []
  const folders = loadFolders()

  for (const { listing, spots, state } of extraCopies) {
    const kept = chooseKeep(spots, importUserId, activityCounts)
    console.log(`  EXTRA "${listing.name}" (${state}): ${spots.length} matches → keep "${kept.title}"`)
    for (const spot of spots) {
      if (spot.id === kept.id) continue
      if (!isCdImport(spot, importUserId)) { console.log(`    skip non-CD: ${spot.title}`); continue }
      const act = activityCounts.get(spot.id) || {}
      const total = (act.reviews||0)+(act.saves||0)+(act.reports||0)+(act.trickListSpots||0)
      if (total > 0) { console.log(`    skip active (${total}): ${spot.title}`); continue }

      console.log(`    delete: ${spot.title} (${spot.id})`)
      await deleteSpot(spot, `extra-copy, kept=${kept.id}`)
      deletedLog.push({ spot, kept, state, reason: `extra copy, kept ${kept.slug||kept.id}` })

      // Drive folder: move photos if any, then remove
      const spotFolders = Object.entries(folders).filter(([,ids]) => Array.isArray(ids) && ids.includes(spot.id))
      for (const [addedPath, ids] of spotFolders) {
        const parkFolder = addedPath.replace(/\/_added$/, '')
        const photos = getPhotosInFolder(parkFolder)
        if (photos.length > 0) {
          const keptFolders = Object.entries(folders).filter(([,ids]) => Array.isArray(ids) && ids.includes(kept.id))
          if (keptFolders.length > 0 && !DRY_RUN) {
            const keptAdded = keptFolders[0][0]
            for (const photo of photos) {
              try { renameSync(photo, `${keptAdded}/${photo.split('/').pop()}`) } catch {}
            }
          }
          console.log(`    moved ${photos.length} photos to kept folder`)
        }
        if (isFolderEmpty(parkFolder)) {
          if (!DRY_RUN) try { rmSync(parkFolder, { recursive: true, force: true }) } catch {}
          delete folders[addedPath]
          console.log(`    removed folder: ${parkFolder.split('/').pop()}`)
        }
      }
    }
  }

  // Save reconcile backup
  if (reconcileBackupList.length && !DRY_RUN) {
    writeFileSync(BACKUP_NEW, JSON.stringify(reconcileBackupList, null, 2))
    console.log(`  Backup: ${BACKUP_NEW}`)
  }

  // Phase 5: Fix missing
  console.log('\n=== Phase 5: Fix missing spots ===')
  const restoredLog = [], createdLog = []

  for (const { listing, state } of missing) {
    console.log(`  MISSING: "${listing.name}" (${listing.city}, ${state})`)

    const backupMatch = oldBackup.find(bs => {
      if (!bs.latitude || !bs.longitude) return false
      const dist = haversineMeters(listing.lat, listing.lng, bs.latitude, bs.longitude)
      if (dist <= 300) return true
      return normalizeForMatch(bs.title).length >= 5 && normalizeForMatch(bs.title) === normalizeForMatch(listing.name)
    })

    if (backupMatch) {
      console.log(`    in backup: "${backupMatch.title}"`)
      const result = await restoreFromBackup(backupMatch, importUserId)
      restoredLog.push({ listing, spot: result.spot, state, source: 'backup', status: result.status })

      if (result.status === 'restored' || result.status === 'dry-run') {
        const city = listing.city || backupMatch.address?.split(',')[0]?.trim() || 'Unknown'
        const fRes = createDriveFolder(state, city, result.spot.title, result.spot.slug)
        if (fRes) { folders[fRes.addedPath] = [result.spot.id]; console.log(`    folder: ${fRes.parkFolder.split('/').pop()}`) }
      } else {
        console.log(`    status: ${result.status}`)
      }
    } else {
      console.log(`    not in backup — creating new`)
      const result = await createNewSpot(listing, importUserId)
      createdLog.push({ listing, spot: result.spot, state, status: result.status })

      if (result.status === 'created' || result.status === 'dry-run') {
        const fRes = createDriveFolder(state, listing.city || 'Unknown', result.spot.title, result.spot.slug)
        if (fRes) { folders[fRes.addedPath] = [result.spot.id]; console.log(`    folder: ${fRes.parkFolder.split('/').pop()}`) }
      }
    }
  }

  saveFolders(folders)
  console.log(`  Restored: ${restoredLog.length}  Created: ${createdLog.length}`)

  // Phase 6: Fix addresses
  console.log('\n=== Phase 6: Fix addresses ===')
  const spotsAfterFix = await loadAllSkateparks()
  const cdAfterFix = spotsAfterFix.filter(s => isCdImport(s, importUserId))
  const addressesFixed = []

  for (const spot of cdAfterFix) {
    const state = getSpotState(spot)
    if (!state || !byState[state]) continue
    if (addressHasFullStateName(spot.address, state)) continue
    const result = await fixSpotAddress(spot, state)
    if (result.updated) {
      addressesFixed.push({ spot, oldAddress: result.oldAddress, newAddress: result.newAddress })
      if (addressesFixed.length % 20 === 0) console.log(`    ${addressesFixed.length} addresses fixed so far...`)
    }
  }
  console.log(`  Fixed ${addressesFixed.length} addresses`)

  // Phase 7: Verify
  console.log('\n=== Phase 7: Verify ===')
  const spotsAfterAll = await loadAllSkateparks()
  const { ok: okAfter, missing: missingAfter, extraCopies: extraAfter } = classifyListings(byState, spotsAfterAll, importUserId)
  console.log(`  OK=${okAfter.length} MISSING=${missingAfter.length} EXTRA=${extraAfter.length}`)
  for (const st of ['FL','CA','TX']) {
    const stCd = spotsAfterAll.filter(s => isCdImport(s, importUserId) && getSpotState(s) === st)
    console.log(`  ${st}: ${stCd.length} CD spots, ${missingAfter.filter(m=>m.state===st).length} still MISSING`)
  }
  if (missingAfter.length) for (const m of missingAfter) console.log(`    still MISSING: ${m.state} "${m.listing.name}" (${m.listing.city})`)
  if (extraAfter.length)   for (const e of extraAfter)   console.log(`    still EXTRA: ${e.state} "${e.listing.name}"`)

  const afterCounts = {}
  for (const st of ['FL','CA','TX']) {
    afterCounts[st] = { cdSpots: spotsAfterAll.filter(s => isCdImport(s, importUserId) && getSpotState(s) === st).length }
  }

  // Phase 8: Generic name pairs
  console.log('\n=== Phase 8: Generic name pairs ===')
  const genericNamePairs = []
  for (const gName of GENERIC_NAMES) {
    const matching = spotsAfterAll.filter(s => normalizeForMatch(s.title) === gName || normalizeForMatch(s.title).includes(gName))
    if (matching.length > 1) {
      let issue = null
      for (let i = 0; i < matching.length && !issue; i++) {
        for (let j = i+1; j < matching.length && !issue; j++) {
          const a = matching[i], b = matching[j]
          if (a.latitude && b.latitude) {
            const dist = haversineMeters(a.latitude, a.longitude, b.latitude, b.longitude)
            if (dist <= 1000) issue = `SAME LOCATION! (${Math.round(dist)}m apart)`
          }
        }
      }
      genericNamePairs.push({ name: gName, spots: matching, issue })
      console.log(`  ${gName}: ${matching.length} spots${issue ? ' — ' + issue : ' — OK'}`)
    } else {
      console.log(`  ${gName}: ${matching.length} spot — no pair`)
    }
  }

  // Phase 9: Build HTML report
  console.log('\n=== Phase 9: Build HTML report ===')
  const finalOrphans = findOrphans(spotsAfterAll.filter(s => isCdImport(s, importUserId)), byState)
  const html = buildHtml({ restored: restoredLog, created: createdLog, deleted: deletedLog,
    addressesFixed, orphans: finalOrphans, genericNamePairs, beforeCounts, afterCounts,
    zeroMissing: missingAfter.length === 0, zeroExtra: extraAfter.length === 0,
    missingAfter, extraAfter })
  writeFileSync(REPORT_FILE, html)
  console.log(`  Report: ${REPORT_FILE}`)

  console.log('\n=== COMPLETE ===')
  console.log(`Restored: ${restoredLog.length} | Created: ${createdLog.length} | Deleted: ${deletedLog.length}`)
  console.log(`Addresses fixed: ${addressesFixed.length}`)
  console.log(`Orphans: ${finalOrphans.length}`)
  console.log(`Verify: ${missingAfter.length === 0 ? '✓ 0 MISSING' : missingAfter.length + ' MISSING'} | ${extraAfter.length === 0 ? '✓ 0 EXTRA' : extraAfter.length + ' EXTRA'}`)
}

main().catch(err => { console.error('Fatal:', err); process.exit(1) })
