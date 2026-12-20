#!/usr/bin/env node
/**
 * Part 3c: Geocode skateparks with no recognizable US state in address.
 * - Uses Mapbox reverse geocoding on existing coordinates
 * - If clearly US: rewrites address in Drop a Spot format
 * - If outside US: lists in output, no change
 *
 * Usage:
 *   node scripts/fix-skatepark-addresses.mjs [--dry-run] [--apply]
 */

import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function loadEnvFile(fp) {
  try {
    return Object.fromEntries(
      readFileSync(fp, 'utf8').split('\n')
        .filter(l => l.includes('=') && !l.startsWith('#'))
        .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
    )
  } catch { return {} }
}

const env = { ...loadEnvFile(path.resolve(__dirname, '../.env')), ...loadEnvFile(path.resolve(__dirname, '../.env.import.local')) }
const admin = createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})
const MAPBOX_TOKEN = env.VITE_MAPBOX_TOKEN
const DRY_RUN = !process.argv.includes('--apply')
const OUTPUT_DIR = path.join(__dirname, 'import-output')

const US_STATES = new Set(['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC'])
const STATE_NAMES = 'Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,Florida,Georgia,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming'.split(',')

function hasUSState(addr) {
  if (!addr) return false
  const matches = (addr.match(/\b[A-Z]{2}\b/g) || [])
  if (matches.some(m => US_STATES.has(m))) return true
  for (const name of STATE_NAMES) { if (addr.includes(name)) return true }
  return false
}

async function reverseGeocode(lat, lng) {
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?access_token=${MAPBOX_TOKEN}&types=address,place&country=us,ca,gb,is`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Mapbox ${res.status}`)
  const data = await res.json()
  return data.features || []
}

function formatUSAddress(feature) {
  // Build "Street Number Street Name, City, State ZIP" from Mapbox feature
  const ctx = {}
  for (const c of feature.context || []) {
    if (c.id.startsWith('place.')) ctx.city = c.text
    if (c.id.startsWith('region.')) ctx.state = c.short_code?.replace('US-', '') || c.text
    if (c.id.startsWith('postcode.')) ctx.zip = c.text
  }
  const street = feature.text || ''
  const streetNum = feature.address || ''
  const streetFull = streetNum ? `${streetNum} ${street}` : street
  const parts = [streetFull, ctx.city, ctx.state ? (ctx.zip ? `${ctx.state} ${ctx.zip}` : ctx.state) : null].filter(Boolean)
  return parts.join(', ')
}

// ── Load all skateparks ───────────────────────────────────────────────────
let all = []
let offset = 0
while (true) {
  const { data } = await admin.from('spots').select('id,slug,title,address,latitude,longitude').eq('type', 'Skatepark').range(offset, offset + 999)
  if (!data?.length) break
  all.push(...data)
  if (data.length < 1000) break
  offset += 1000
}

const noState = all.filter(s => !hasUSState(s.address))
console.log(`Total skateparks: ${all.length}`)
console.log(`Without recognizable US state: ${noState.length}`)

// ── Geocode each ─────────────────────────────────────────────────────────
const usChanges = []
const nonUs = []

for (const spot of noState) {
  if (!spot.latitude || !spot.longitude) {
    nonUs.push({ ...spot, reason: 'no_coordinates' })
    continue
  }
  console.log(`\nGeocoding: ${spot.title} (${spot.slug})`)
  console.log(`  Coordinates: ${spot.latitude}, ${spot.longitude}`)
  console.log(`  Current address: ${spot.address || '(empty)'}`)

  let features
  try {
    features = await reverseGeocode(spot.latitude, spot.longitude)
  } catch (err) {
    console.log(`  ERROR: ${err.message}`)
    nonUs.push({ ...spot, reason: `geocode_error: ${err.message}` })
    continue
  }

  if (!features.length) {
    console.log('  No results')
    nonUs.push({ ...spot, reason: 'no_geocode_result' })
    continue
  }

  const feature = features[0]
  const country = feature.context?.find(c => c.id.startsWith('country.'))
  const countryCode = country?.short_code?.toUpperCase()

  if (countryCode !== 'US') {
    console.log(`  Outside US: ${feature.place_name}`)
    nonUs.push({ ...spot, country: countryCode, geocodedPlace: feature.place_name })
    continue
  }

  const newAddr = formatUSAddress(feature)
  console.log(`  New address: ${newAddr}`)
  usChanges.push({ id: spot.id, slug: spot.slug, title: spot.title, before: spot.address, after: newAddr })
}

console.log(`\nUS address changes: ${usChanges.length}`)
console.log(`Non-US or skipped: ${nonUs.length}`)
if (nonUs.length) {
  console.log('\nNon-US / skipped:')
  for (const s of nonUs) console.log(`  ${s.title}: ${s.reason || s.country || ''} — ${s.address || s.geocodedPlace || ''}`)
}

if (usChanges.length === 0 && nonUs.length > 0) {
  console.log('\nNothing to update.')
  process.exit(0)
}

if (DRY_RUN) {
  console.log('\n[DRY RUN] Pass --apply to write changes.')
  process.exit(0)
}

// ── Backup ────────────────────────────────────────────────────────────────
const dateStr = new Date().toISOString().slice(0, 10)
const backupPath = path.join(OUTPUT_DIR, `cleanup-backup-${dateStr}-addresses.json`)
writeFileSync(backupPath, JSON.stringify({
  date: new Date().toISOString(),
  script: 'fix-skatepark-addresses.mjs',
  count: usChanges.length,
  rows: usChanges.map(c => ({ id: c.id, slug: c.slug, address: c.before })),
  nonUs,
}, null, 2))
console.log(`\nBackup written to ${backupPath}`)

// ── Apply ─────────────────────────────────────────────────────────────────
let updated = 0, failed = 0
for (const c of usChanges) {
  const { data, error } = await admin.from('spots').update({ address: c.after }).eq('id', c.id).select('id,address').single()
  if (error || !data) {
    console.error(`  FAILED [${c.slug}]:`, error?.message)
    failed++
  } else {
    console.log(`  OK [${c.slug}] → ${c.after}`)
    updated++
  }
}

console.log(`\nDone. Updated: ${updated}, Failed: ${failed}`)
console.log(`Non-US spots to review: ${nonUs.length}`)
