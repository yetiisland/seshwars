#!/usr/bin/env node
/**
 * gen-no-photo-csv.mjs
 * Generate ~/Desktop/grok-renders/no-photo-skateparks.csv
 * Columns: row,title,city,state,slug,address,latitude,longitude,
 *          google_maps_link,visibility,moderation_status,
 *          previously_marked_no_photos,drive_folder
 * Sort: state asc → city asc → title asc
 * Rows renumbered from 1.
 */

import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const __dirname = dirname(fileURLToPath(import.meta.url))

function loadEnvFile(path) {
  try {
    return Object.fromEntries(
      readFileSync(path, 'utf8').split('\n')
        .filter(l => l.includes('=') && !l.startsWith('#'))
        .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
    )
  } catch { return {} }
}
const env = { ...loadEnvFile(resolve(__dirname, '../.env')), ...loadEnvFile(resolve(__dirname, '../.env.import.local')) }
const SUPABASE_URL = env.VITE_SUPABASE_URL
const SVC_KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SVC_KEY) { console.error('Missing env vars'); process.exit(1) }

const admin = createClient(SUPABASE_URL, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } })

const STATE_MAP = {
  'Alabama':'AL','Alaska':'AK','Arizona':'AZ','Arkansas':'AR',
  'California':'CA','Colorado':'CO','Connecticut':'CT','Delaware':'DE',
  'District of Columbia':'DC','Florida':'FL','Georgia':'GA','Hawaii':'HI',
  'Idaho':'ID','Illinois':'IL','Indiana':'IN','Iowa':'IA','Kansas':'KS',
  'Kentucky':'KY','Louisiana':'LA','Maine':'ME','Maryland':'MD',
  'Massachusetts':'MA','Michigan':'MI','Minnesota':'MN','Mississippi':'MS',
  'Missouri':'MO','Montana':'MT','Nebraska':'NE','Nevada':'NV',
  'New Hampshire':'NH','New Jersey':'NJ','New Mexico':'NM','New York':'NY',
  'North Carolina':'NC','North Dakota':'ND','Ohio':'OH','Oklahoma':'OK',
  'Oregon':'OR','Pennsylvania':'PA','Rhode Island':'RI','South Carolina':'SC',
  'South Dakota':'SD','Tennessee':'TN','Texas':'TX','Utah':'UT',
  'Vermont':'VT','Virginia':'VA','Washington':'WA','West Virginia':'WV',
  'Wisconsin':'WI','Wyoming':'WY',
}
const STATE_ABBREVS = new Set(Object.values(STATE_MAP))

function parseAddress(address) {
  if (!address) return { city: '', state: '' }
  const parts = address.split(', ').map(p => p.trim()).filter(Boolean)
  if (parts[parts.length - 1] === 'United States') parts.pop()
  if (!parts.length) return { city: '', state: '' }
  const lastPart = parts[parts.length - 1]
  let stateCode = null
  for (const [stateName, abbrev] of Object.entries(STATE_MAP)) {
    if (lastPart === stateName || lastPart.startsWith(stateName + ' ')) { stateCode = abbrev; break }
  }
  if (!stateCode) {
    const m = lastPart.match(/^([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/)
    if (m && STATE_ABBREVS.has(m[1])) stateCode = m[1]
  }
  const city = parts.length >= 2 ? parts[parts.length - 2] : ''
  return { city, state: stateCode || '' }
}

function csvEscape(val) {
  const s = String(val ?? '')
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"'
  }
  return s
}

function buildDriveFolderMap() {
  const map = new Map()
  const f = resolve(__dirname, 'import-output/park-photo-folders.json')
  if (!existsSync(f)) return map
  try {
    const data = JSON.parse(readFileSync(f, 'utf8'))
    for (const [path, spotId] of Object.entries(data)) map.set(spotId, path)
  } catch {}
  return map
}

// Load previously-marked slugs from old CSV (if exists)
function loadPreviousNoPhotos() {
  const marked = new Set()
  const oldPath = `${process.env.HOME}/Desktop/grok-renders/_old/no-photo-skateparks-2026-12-22.csv`
  if (!existsSync(oldPath)) return marked
  try {
    const lines = readFileSync(oldPath, 'utf8').split('\n').filter(Boolean)
    // header: row,title,city,state,slug,...
    for (let i = 1; i < lines.length; i++) {
      // find slug (5th column, index 4)
      const cols = []
      let cur = '', inQ = false
      for (const c of lines[i]) {
        if (c === '"' && !inQ) { inQ = true; continue }
        if (c === '"' && inQ) { inQ = false; continue }
        if (c === ',' && !inQ) { cols.push(cur); cur = '' } else cur += c
      }
      cols.push(cur)
      if (cols[4]) marked.add(cols[4].trim())
    }
  } catch {}
  return marked
}

async function main() {
  console.log('Loading skateparks with no photos...')
  const spots = []
  let page = 0
  while (true) {
    const { data, error } = await admin.from('spots')
      .select('id,title,slug,address,latitude,longitude,photos,visibility,moderation_status')
      .ilike('type', 'skatepark')
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(`Load page ${page}: ${error.message}`)
    if (!data?.length) break
    spots.push(...data)
    if (data.length < 1000) break
    page++
  }
  console.log(`Total skateparks: ${spots.length}`)

  const noPhotos = spots.filter(s => !s.photos || s.photos.length === 0)
  console.log(`No photos: ${noPhotos.length}`)

  const driveMap = buildDriveFolderMap()
  const previouslyMarked = loadPreviousNoPhotos()
  console.log(`Previously marked (old CSV): ${previouslyMarked.size}`)

  // Sort: state → city → title
  noPhotos.sort((a, b) => {
    const { city: ca, state: sa } = parseAddress(a.address)
    const { city: cb, state: sb } = parseAddress(b.address)
    if (sa !== sb) return (sa || 'ZZ').localeCompare(sb || 'ZZ')
    if (ca !== cb) return ca.localeCompare(cb)
    return a.title.localeCompare(b.title)
  })

  const header = 'row,title,city,state,slug,address,latitude,longitude,google_maps_link,visibility,moderation_status,previously_marked_no_photos,drive_folder'

  const rows = noPhotos.map((spot, i) => {
    const { city, state } = parseAddress(spot.address)
    const lat = spot.latitude ?? ''
    const lng = spot.longitude ?? ''
    const mapsLink = (lat && lng) ? `https://www.google.com/maps?q=${lat},${lng}` : ''
    const driveFolder = driveMap.get(spot.id) || ''
    const prevMarked = previouslyMarked.has(spot.slug) ? 'yes' : 'no'
    return [
      i + 1,
      spot.title,
      city,
      state,
      spot.slug,
      spot.address || '',
      lat,
      lng,
      mapsLink,
      spot.visibility || 'public',
      spot.moderation_status || '',
      prevMarked,
      driveFolder,
    ].map(csvEscape).join(',')
  })

  const outPath = `${process.env.HOME}/Desktop/grok-renders/no-photo-skateparks.csv`
  writeFileSync(outPath, header + '\n' + rows.join('\n') + '\n')
  console.log(`\nWrote: ${outPath} (${rows.length} rows)`)

  // Print first row
  if (rows.length > 0) {
    const first = noPhotos[0]
    const { city, state } = parseAddress(first.address)
    console.log(`\nRow 1: ${first.title} | ${city} | ${state} | ${first.slug}`)
  }

  // State breakdown
  const stateCounts = {}
  for (const s of noPhotos) {
    const { state } = parseAddress(s.address)
    const k = state || '(unknown)'
    stateCounts[k] = (stateCounts[k] || 0) + 1
  }
  console.log('\nTop states:')
  Object.entries(stateCounts).sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([s, c]) => console.log(`  ${s}: ${c}`))
}

main().catch(err => { console.error('FATAL:', err.message, err.stack); process.exit(1) })
