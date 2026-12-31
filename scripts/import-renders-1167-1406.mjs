#!/usr/bin/env node
/**
 * import-renders-1167-1406.mjs
 * Upload renders from ~/Downloads/seshwars-renders-1167-1406/
 * Folder structure: {State}/{City}/{Park Name} [{slug}]/_added/{slug}.png
 *
 * Match order:
 *   a) [slug] embedded in folder name
 *   b) exact title match against DB
 *   c) fuzzy title match (single candidate, state match required)
 * Fuzzy matches are written to render-slug-overrides.json.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import os from 'node:os'
import { execSync } from 'node:child_process'

const __dirname = dirname(fileURLToPath(import.meta.url))

function loadEnv(path) {
  try {
    return Object.fromEntries(
      readFileSync(path, 'utf8').split('\n')
        .filter(l => l.includes('=') && !l.startsWith('#'))
        .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
    )
  } catch { return {} }
}
const env = { ...loadEnv(resolve(__dirname, '../.env')), ...loadEnv(resolve(__dirname, '../.env.import.local')) }
const SUPABASE_URL = env.VITE_SUPABASE_URL
const SVC_KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SVC_KEY) { console.error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }

const admin = createClient(SUPABASE_URL, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } })

const DRY_RUN = process.argv.includes('--dry-run')
const RENDERS_DIR = join(os.homedir(), 'Downloads/seshwars-renders-1167-1406')
const SYNCED_PATH = resolve(__dirname, 'import-output/renders-synced.json')
const OVERRIDES_PATH = resolve(__dirname, 'import-output/render-slug-overrides.json')
const REPORT_DIR = join(os.homedir(), 'Desktop/grok-renders')
const REPORT_PATH = join(REPORT_DIR, 'import-report-1167-1406.csv')

// State abbreviation → full name map (for fuzzy state matching)
const STATE_NAME_MAP = {
  Alabama:'AL',Alaska:'AK',Arizona:'AZ',Arkansas:'AR',California:'CA',Colorado:'CO',
  Connecticut:'CT',Delaware:'DE','District of Columbia':'DC',Florida:'FL',Georgia:'GA',
  Hawaii:'HI',Idaho:'ID',Illinois:'IL',Indiana:'IN',Iowa:'IA',Kansas:'KS',Kentucky:'KY',
  Louisiana:'LA',Maine:'ME',Maryland:'MD',Massachusetts:'MA',Michigan:'MI',Minnesota:'MN',
  Mississippi:'MS',Missouri:'MO',Montana:'MT',Nebraska:'NE',Nevada:'NV',
  'New Hampshire':'NH','New Jersey':'NJ','New Mexico':'NM','New York':'NY',
  'North Carolina':'NC','North Dakota':'ND',Ohio:'OH',Oklahoma:'OK',Oregon:'OR',
  Pennsylvania:'PA','Rhode Island':'RI','South Carolina':'SC','South Dakota':'SD',
  Tennessee:'TN',Texas:'TX',Utah:'UT',Vermont:'VT',Virginia:'VA',Washington:'WA',
  'West Virginia':'WV',Wisconsin:'WI',Wyoming:'WY',
}

function folderStateToAbbrev(folderState) {
  const s = folderState.trim()
  // Try exact match
  if (STATE_NAME_MAP[s]) return STATE_NAME_MAP[s]
  // Try case-insensitive
  const lower = s.toLowerCase()
  for (const [name, abbrev] of Object.entries(STATE_NAME_MAP)) {
    if (name.toLowerCase() === lower) return abbrev
  }
  return null
}

function collectFiles() {
  const result = []
  const raw = execSync(`find "${RENDERS_DIR}" -type f -name "*.png"`, { encoding: 'utf8' })
  const files = raw.trim().split('\n').filter(Boolean)
  for (const filePath of files) {
    const slugMatch = filePath.match(/\[([^\]]+)\]\/_added\/[^/]+\.png$/)
    const rel = filePath.replace(RENDERS_DIR + '/', '')
    const parts = rel.split('/')
    const state = parts[0]
    const city = parts[1] || ''
    const folderName = parts[2] || ''
    const titleMatch = folderName.match(/^(.+)\s+\[[^\]]+\]$/)
    const parkTitle = titleMatch ? titleMatch[1] : folderName.replace(/\s*\[[^\]]+\]$/, '').trim()

    if (slugMatch) {
      result.push({ filePath, slug: slugMatch[1], state, city, parkTitle, matchMethod: 'slug' })
    } else {
      // No embedded slug — will need title matching
      result.push({ filePath, slug: null, state, city, parkTitle, matchMethod: null })
    }
  }
  return result
}

function loadSynced() {
  if (!existsSync(SYNCED_PATH)) return { entries: [], slugs: new Set() }
  const data = JSON.parse(readFileSync(SYNCED_PATH, 'utf8'))
  return { entries: data, slugs: new Set(data.map(e => e.slug)) }
}

function loadOverrides() {
  if (!existsSync(OVERRIDES_PATH)) return {}
  try { return JSON.parse(readFileSync(OVERRIDES_PATH, 'utf8')) } catch { return {} }
}

async function compressImage(buf) {
  return sharp(buf).resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer()
}

async function uploadPhoto(buf) {
  const p = `spots/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
  const { error } = await admin.storage.from('spot-photos').upload(p, buf, { contentType: 'image/jpeg' })
  if (error) throw new Error(`Upload failed: ${error.message}`)
  return admin.storage.from('spot-photos').getPublicUrl(p).data.publicUrl
}

function csvEscape(val) {
  const s = String(val ?? '')
  if (s.includes(',') || s.includes('"') || s.includes('\n')) return '"' + s.replace(/"/g, '""') + '"'
  return s
}

// Normalize title for fuzzy matching
function fuzzyNorm(title) {
  return title.toLowerCase()
    .replace(/\b(the|park|memorial|community|diy|skatepark|pumptrack)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim()
}

async function loadAllSpotsForFuzzy() {
  // Load all skateparks for title matching (only used if any file lacks a slug)
  const spots = []
  let page = 0
  while (true) {
    const { data, error } = await admin.from('spots')
      .select('id,title,slug,address')
      .ilike('type', 'skatepark')
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(`Load page ${page}: ${error.message}`)
    if (!data?.length) break
    spots.push(...data)
    if (data.length < 1000) break
    page++
  }
  return spots
}

async function main() {
  console.log(`DRY RUN: ${DRY_RUN ? 'YES' : 'NO'}\n`)

  const files = collectFiles()
  console.log(`Found ${files.length} render files`)

  const { entries: syncedEntries, slugs: syncedSlugs } = loadSynced()
  console.log(`Already synced: ${syncedSlugs.size} slugs total`)

  const overrides = loadOverrides()
  const newOverrides = { ...overrides }

  // Check if any files need title matching
  const needsTitleMatch = files.filter(f => !f.slug)
  let allSpots = null
  let titleIndex = null // normalized title → [{slug, state}]
  if (needsTitleMatch.length > 0) {
    console.log(`\n${needsTitleMatch.length} files need title matching — loading all skateparks...`)
    allSpots = await loadAllSpotsForFuzzy()
    titleIndex = new Map()
    for (const s of allSpots) {
      const key = fuzzyNorm(s.title)
      if (!titleIndex.has(key)) titleIndex.set(key, [])
      titleIndex.get(key).push(s)
    }
  }

  // Assign slugs to all files
  const resolved = []  // { filePath, slug, state, city, parkTitle, matchMethod, ambiguous, candidates }
  for (const f of files) {
    if (f.slug) {
      // Check overrides for already-known mappings
      resolved.push({ ...f })
      continue
    }

    // Check overrides first
    const overrideSlug = overrides[f.parkTitle]
    if (overrideSlug) {
      resolved.push({ ...f, slug: overrideSlug, matchMethod: 'override' })
      continue
    }

    if (!titleIndex) { resolved.push({ ...f, ambiguous: false, candidates: [] }); continue }

    const folderStateAbbrev = folderStateToAbbrev(f.state)

    // b) Exact title match
    const exactKey = fuzzyNorm(f.parkTitle) // using fuzzy norm for consistency
    const exactMatches = titleIndex.get(exactKey) || []

    // c) Fuzzy match — also check with just the normalized title
    const candidates = exactMatches.length > 0 ? exactMatches : (titleIndex.get(fuzzyNorm(f.parkTitle)) || [])

    // Filter by state
    const stateFiltered = folderStateAbbrev
      ? candidates.filter(s => {
          if (!s.address) return false
          return s.address.includes(folderStateAbbrev)
        })
      : candidates

    if (stateFiltered.length === 1) {
      const match = stateFiltered[0]
      resolved.push({ ...f, slug: match.slug, matchMethod: 'fuzzy' })
      newOverrides[f.parkTitle] = match.slug
      console.log(`  FUZZY: "${f.parkTitle}" → ${match.slug}`)
    } else if (stateFiltered.length === 0 && candidates.length === 1) {
      // State mismatch but only one candidate — still ambiguous
      resolved.push({ ...f, slug: null, matchMethod: null, ambiguous: true, candidates: candidates.slice(0, 2) })
    } else {
      resolved.push({
        ...f, slug: null, matchMethod: null, ambiguous: stateFiltered.length > 1,
        candidates: (stateFiltered.length > 0 ? stateFiltered : candidates).slice(0, 2)
      })
    }
  }

  // Save updated overrides if any fuzzy matches were added
  if (Object.keys(newOverrides).length > Object.keys(overrides).length) {
    writeFileSync(OVERRIDES_PATH, JSON.stringify(newOverrides, null, 2) + '\n')
    console.log(`\nUpdated render-slug-overrides.json (+${Object.keys(newOverrides).length - Object.keys(overrides).length} entries)`)
  }

  // Deduplicate — keep larger file for same slug
  const bySlug = new Map()
  const noSlug = []
  for (const f of resolved) {
    if (!f.slug) { noSlug.push(f); continue }
    if (!bySlug.has(f.slug)) {
      bySlug.set(f.slug, f)
    } else {
      const { statSync } = await import('node:fs')
      const existing = bySlug.get(f.slug)
      const sizeA = statSync(existing.filePath).size
      const sizeB = statSync(f.filePath).size
      if (sizeB > sizeA) {
        console.log(`  DUPLICATE: keeping larger file for ${f.slug}`)
        bySlug.set(f.slug, f)
      } else {
        console.log(`  DUPLICATE: keeping existing larger file for ${f.slug}`)
      }
    }
  }

  console.log(`\nUnique slugs resolved: ${bySlug.size}`)
  if (noSlug.length > 0) console.log(`No slug / unmatched: ${noSlug.length}`)

  const alreadySynced = [...bySlug.keys()].filter(s => syncedSlugs.has(s))
  const toProcess = [...bySlug.entries()].filter(([s]) => !syncedSlugs.has(s))
  console.log(`Already synced (skip): ${alreadySynced.length}`)
  console.log(`To process: ${toProcess.length}\n`)

  const reportRows = []

  for (const slug of alreadySynced) {
    const f = bySlug.get(slug)
    reportRows.push({ status: 'skipped', slug, parkTitle: f.parkTitle, state: f.state, city: f.city, reason: 'already-synced', photoUrl: '', candidates: '' })
  }
  for (const f of noSlug) {
    const cands = (f.candidates || []).map(c => `${c.slug} (${c.title})`).join(' | ')
    reportRows.push({ status: 'unmatched', slug: '', parkTitle: f.parkTitle, state: f.state, city: f.city, reason: f.ambiguous ? 'ambiguous' : 'no-match', photoUrl: '', candidates: cands })
  }

  const newEntries = []
  let uploadedCount = 0
  let skippedHasPhotos = 0
  let skippedNotFound = 0
  let errorCount = 0

  for (const [slug, { filePath, parkTitle, state, city, matchMethod }] of toProcess) {
    process.stdout.write(`[${state}/${city}] ${parkTitle} (${slug})\n`)

    if (DRY_RUN) {
      console.log('  DRY RUN: skip')
      continue
    }

    const { data: spot, error: spotErr } = await admin.from('spots').select('id,photos').eq('slug', slug).single()
    if (spotErr || !spot) {
      console.log(`  SKIP: spot not found in DB (${spotErr?.message})`)
      skippedNotFound++
      syncedSlugs.add(slug)
      reportRows.push({ status: 'skipped', slug, parkTitle, state, city, reason: `spot-not-found: ${spotErr?.message ?? 'no row'}`, photoUrl: '', candidates: '' })
      continue
    }

    const existing = spot.photos || []
    if (existing.length > 0) {
      console.log(`  SKIP: spot already has ${existing.length} photo(s)`)
      skippedHasPhotos++
      syncedSlugs.add(slug)
      newEntries.push({ slug, spotId: spot.id, file: filePath.replace(os.homedir() + '/', '~/'), date: new Date().toISOString().slice(0, 10), photoUrl: existing[0], parkTitle, note: 'skipped-already-had-photos' })
      reportRows.push({ status: 'skipped', slug, parkTitle, state, city, reason: `already-had-${existing.length}-photos`, photoUrl: existing[0], candidates: '' })
      continue
    }

    let photoUrl
    try {
      const rawBuf = readFileSync(filePath)
      const compressed = await compressImage(rawBuf)
      photoUrl = await uploadPhoto(compressed)
      console.log(`  Uploaded: ${photoUrl}`)
    } catch (uploadErr) {
      console.error(`  ERROR uploading: ${uploadErr.message}`)
      errorCount++
      reportRows.push({ status: 'error', slug, parkTitle, state, city, reason: `upload-error: ${uploadErr.message}`, photoUrl: '', candidates: '' })
      continue
    }

    const { error: updateErr } = await admin.from('spots').update({ photos: [photoUrl] }).eq('id', spot.id)
    if (updateErr) {
      console.error(`  ERROR updating spot: ${updateErr.message}`)
      errorCount++
      reportRows.push({ status: 'error', slug, parkTitle, state, city, reason: `update-error: ${updateErr.message}`, photoUrl, candidates: '' })
      continue
    }

    // Confirm save
    const { data: verify, error: verifyErr } = await admin.from('spots').select('photos').eq('id', spot.id).single()
    if (verifyErr || !verify?.photos?.includes(photoUrl)) {
      console.error(`  ERROR: save not confirmed`)
      errorCount++
      reportRows.push({ status: 'error', slug, parkTitle, state, city, reason: 'save-not-confirmed', photoUrl, candidates: '' })
      continue
    }

    newEntries.push({ slug, spotId: spot.id, file: filePath.replace(os.homedir() + '/', '~/'), date: new Date().toISOString().slice(0, 10), photoUrl, parkTitle, matchMethod })
    syncedSlugs.add(slug)
    uploadedCount++
    reportRows.push({ status: 'uploaded', slug, parkTitle, state, city, reason: '', photoUrl, candidates: '' })
    console.log(`  ✓ Confirmed`)

    await new Promise(r => setTimeout(r, 200))
  }

  if (newEntries.length > 0) {
    const updated = [...syncedEntries, ...newEntries]
    writeFileSync(SYNCED_PATH, JSON.stringify(updated, null, 2) + '\n')
    console.log(`\n✓ Wrote ${newEntries.length} new entries to renders-synced.json (total: ${updated.length})`)
  }

  mkdirSync(REPORT_DIR, { recursive: true })
  const header = 'status,slug,parkTitle,state,city,reason,photoUrl,candidates'
  const csvRows = reportRows.map(r =>
    [r.status, r.slug, r.parkTitle, r.state, r.city, r.reason, r.photoUrl, r.candidates].map(csvEscape).join(',')
  )
  writeFileSync(REPORT_PATH, header + '\n' + csvRows.join('\n') + '\n')
  console.log(`✓ Report: ${REPORT_PATH}`)

  console.log('\n=== SUMMARY ===')
  console.log(`Total files found: ${files.length}`)
  console.log(`Unique slugs resolved: ${bySlug.size}`)
  console.log(`Unmatched (no slug): ${noSlug.length}`)
  console.log(`Already synced (skipped): ${alreadySynced.length}`)
  console.log(`Uploaded: ${uploadedCount}`)
  console.log(`Skipped (already had photos): ${skippedHasPhotos}`)
  console.log(`Skipped (spot not found): ${skippedNotFound}`)
  console.log(`Errors: ${errorCount}`)

  if (noSlug.length > 0) {
    console.log('\n=== UNMATCHED ===')
    for (const f of noSlug) {
      const cands = (f.candidates || []).map(c => `${c.slug} (${c.title})`).join(', ')
      console.log(`  [${f.state}] ${f.parkTitle} — ${cands || 'no candidates'}`)
    }
  }
}

main().catch(err => { console.error('FATAL:', err.message); process.exit(1) })
