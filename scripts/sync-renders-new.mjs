#!/usr/bin/env node
/**
 * sync-renders-new.mjs
 * Upload new renders from ~/Downloads/seshwars-renders-new/ to Supabase.
 *
 * Usage:
 *   node scripts/sync-renders-new.mjs [--dry-run]
 *
 * - Reads all PNGs from ~/Downloads/seshwars-renders-new/
 * - Matches file names to spots in all-parks-recent-first.csv (via park title normalization)
 * - Skips slugs already in scripts/import-output/renders-synced.json
 * - For duplicate renders of the same spot, picks the first alphabetically
 * - Compresses to JPEG (1200px max, q75), uploads to spot-photos bucket
 * - Prepends new URL as spot's cover photo (index 0)
 * - Appends results to renders-synced.json
 */

import { readFileSync, writeFileSync, readdirSync, existsSync, renameSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import os from 'node:os'

const __dirname = dirname(fileURLToPath(import.meta.url))

// ── Env ──────────────────────────────────────────────────────────────────────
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
const RENDERS_DIR = join(os.homedir(), 'Downloads/seshwars-renders-new')
const CSV_PATH = join(os.homedir(), 'Desktop/grok-renders/all-parks-recent-first.csv')
const SYNCED_PATH = resolve(__dirname, 'import-output/renders-synced.json')

// ── Suffixes/prefixes to strip from render file names ────────────────────────
// Sorted by length descending at runtime so longer patterns match first
const SUFFIXES_RAW = [
  'Architectural 3D Rendering', 'Architectural 3D Visualization', 'Architectural 3D Study',
  'Architectural Blueprint Rendering', 'Architectural Blueprint Render', 'Architectural Blueprint',
  'Architectural Sketch Render', 'Architectural Sketch Visualization',
  'Architectural Visualization', 'Architectural Rendering', 'Architectural Render', 'Architectural Study',
  'in Architectural Linework', 'Architectural Linework',
  '3D Architectural Study', '3D Blueprint Rendering', '3D Visualization', '3D Blueprint', '3D Study',
  'Blueprint Rendering', 'Blueprint Render', 'Blueprint Visualization',
  'Pristine 3D Rendering', 'Pristine 3D Visualization', 'Pristine 3D with Sketched Surroundings',
  'Pristine 3D', 'Pristine Architectural Rendering',
  'Photoreal Blueprint Render', 'Photoreal Blueprint', 'Photoreal 3D Blueprint',
  'Photorealistic Blueprint Render', 'Photorealistic Blueprint',
  'Photorealism Meets Blueprint Surroundings', 'Photorealism Meets Blueprint',
  'Realistic Blueprint Render', 'Realistic Blueprint Rendering',
  'Realistic 3D Blueprint', 'Realism Meets Blueprint Surroundings', 'Realism Meets Blueprint',
  'Blueprint and Reality',
  'Photoreal Obstacles, Blueprint Surroundings', 'Photoreal Core, Blueprint Surroundings',
  'Photoreal Blueprint Surroundings', 'Photoreal ramps, sketched surroundings',
  'Realistic Render, Blueprint Surroundings', 'Realistic Ramps, Blueprint Landscape',
  'Real Obstacles, Blueprint Surroundings',
  'with architectural sketch surroundings', 'with Blueprint Surroundings',
  'with Sketch Surroundings', 'with Sketched Surroundings', 'with sketch surroundings',
  '3D with Sketch Surroundings', '3D with Sketched Surroundings',
  'in blueprint and realism', 'in Photorealistic Blueprint Style',
  'in Blueprint Landscape', 'in Blueprint Surroundings', 'in Clean 3D', 'in 3D',
  ', Blueprint Surroundings', 'Blueprint Surroundings',
  ', Pristine 3D Study', ', pristine 3D study',
  ', Realism Meets Blueprint', ', Realistic 3D Blueprint', ', Photoreal Blueprint Surroundings',
  ', architectural 3D study', ', Oxford architectural render',
  ', Ohio 3D Visualization', ', Clean 3D Architectural Render',
  'Architectural 3D Render',
  'blueprint and realism', 'blueprint study', 'blueprint visualization',
  'Sketch Render', 'Sketch Visualization', 'Sketch',
  'Visualization', 'Rendering', 'Render', 'Study', 'Blueprint',
]
// Sort by descending length so longer patterns always win
const SUFFIXES = [...SUFFIXES_RAW].sort((a, b) => b.length - a.length)

const PREFIXES = ['Pristine ', 'Photoreal ', 'Photorealistic ', 'Realistic ', 'Clean 3D ']

function normalizeName(name) {
  return name.toLowerCase()
    .replace(/'/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function extractParkName(filename) {
  // Remove extension
  let name = filename.replace(/\.png$/i, '')
  // Remove trailing (1), (2) etc
  name = name.replace(/\s*\(\d+\)$/, '')
  // If colon present, take only before colon
  const colonIdx = name.indexOf(':')
  if (colonIdx !== -1) name = name.slice(0, colonIdx)
  // Strip prefixes
  for (const p of PREFIXES) {
    if (name.toLowerCase().startsWith(p.toLowerCase())) {
      name = name.slice(p.length)
      break
    }
  }
  // Strip suffixes (sorted longest-first to avoid partial matches)
  for (const s of SUFFIXES) {
    const lc = name.toLowerCase()
    const sfx = s.toLowerCase()
    if (lc.endsWith(sfx)) {
      name = name.slice(0, name.length - s.length).trimEnd()
      // Strip a trailing comma left by ", Suffix" patterns
      name = name.replace(/,\s*$/, '').trimEnd()
      break
    }
    // Also try with comma before suffix
    if (lc.endsWith(', ' + sfx)) {
      name = name.slice(0, name.length - s.length - 2).trimEnd()
      break
    }
  }
  // Strip trailing ", City" or ", City, State" (e.g. "Interskate Skatepark, Zanesville")
  // Only strip if the part after comma looks like a location (title case word(s), not a descriptor)
  name = name.replace(/,\s+[A-Z][a-zA-Z\s]+(?:,\s*[A-Z]{2})?$/, '').trimEnd()
  return name.trim()
}

// ── Load CSV → title map ──────────────────────────────────────────────────────
function loadCsv() {
  const lines = readFileSync(CSV_PATH, 'utf8').split('\n').filter(Boolean)
  const header = lines[0].split(',')
  const titleIdx = header.indexOf('park_title')
  const linkIdx = header.indexOf('sesh_wars_link')
  const orderIdx = header.indexOf('order')

  const byTitle = new Map()   // normalized title → {slug, order, park_title}
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i])
    if (!cols[titleIdx] || !cols[linkIdx]) continue
    const park_title = cols[titleIdx].trim()
    const slug = cols[linkIdx].trim().replace(/.*\/spots\//, '')
    const order = parseInt(cols[orderIdx], 10)
    const key = normalizeName(park_title)
    if (!byTitle.has(key)) byTitle.set(key, { slug, order, park_title })
  }
  return byTitle
}

function parseCsvRow(line) {
  const cols = []
  let cur = '', inQ = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"' && !inQ) { inQ = true; continue }
    if (c === '"' && inQ) {
      if (line[i + 1] === '"') { cur += '"'; i++ } else inQ = false
      continue
    }
    if (c === ',' && !inQ) { cols.push(cur); cur = '' } else cur += c
  }
  cols.push(cur)
  return cols
}

// ── Load already-synced slugs ─────────────────────────────────────────────────
function loadSynced() {
  if (!existsSync(SYNCED_PATH)) return { entries: [], slugs: new Set() }
  const data = JSON.parse(readFileSync(SYNCED_PATH, 'utf8'))
  const slugs = new Set(data.map(e => e.slug))
  return { entries: data, slugs }
}

// ── Upload helpers ────────────────────────────────────────────────────────────
async function compressImage(buf) {
  return sharp(buf).resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer()
}

async function uploadPhoto(buf) {
  const p = `spots/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
  const { error } = await admin.storage.from('spot-photos').upload(p, buf, { contentType: 'image/jpeg' })
  if (error) throw new Error(`Upload failed: ${error.message}`)
  return admin.storage.from('spot-photos').getPublicUrl(p).data.publicUrl
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`DRY RUN: ${DRY_RUN ? 'YES' : 'NO'}\n`)

  const csvMap = loadCsv()
  console.log(`CSV loaded: ${csvMap.size} park titles`)

  const { entries: syncedEntries, slugs: syncedSlugs } = loadSynced()
  console.log(`Already synced: ${syncedSlugs.size} slugs`)

  // List all PNGs in renders dir
  const files = readdirSync(RENDERS_DIR).filter(f => f.toLowerCase().endsWith('.png')).sort()
  console.log(`\nRender files found: ${files.length}`)

  // Match each file to a park
  const matched = new Map()   // slug → {file, entry, park_title, order}
  const unmatched = []
  const generic = []

  for (const file of files) {
    const parkName = extractParkName(file)
    const key = normalizeName(parkName)

    // Skip generic renders with no specific park name
    if (key.includes('skatepark with') || key === 'pristine architectural skatepark' ||
        key.startsWith('realistic skatepark') || key.startsWith('photoreal skatepark') ||
        key.startsWith('photorealistic skatepark') || key.startsWith('realistic skatepark')) {
      generic.push({ file, parkName })
      continue
    }

    const entry = csvMap.get(key)
    if (!entry) {
      // Try fuzzy: strip "skatepark" / "pumptrack" suffix and re-match
      const stripped = key.replace(/\s+(skatepark|skateplaza|pumptrack|skate zone|skateplex)$/, '').trim()
      const fuzzyEntry = csvMap.get(stripped + ' skatepark') ||
                         csvMap.get(stripped + ' skateplaza') ||
                         csvMap.get(stripped + ' pumptrack') ||
                         csvMap.get(stripped + ' skate zone') ||
                         csvMap.get(stripped)
      if (fuzzyEntry) {
        matched.set(fuzzyEntry.slug, { file, entry: fuzzyEntry, park_title: fuzzyEntry.park_title, order: fuzzyEntry.order })
      } else {
        unmatched.push({ file, parkName })
      }
      continue
    }

    // For duplicate renders of the same park, keep first alphabetically (already sorted)
    if (!matched.has(entry.slug)) {
      matched.set(entry.slug, { file, entry, park_title: entry.park_title, order: entry.order })
    }
  }

  console.log(`\nMatched: ${matched.size}`)
  console.log(`Unmatched: ${unmatched.length}`)
  console.log(`Generic (skipped): ${generic.length}`)

  // Filter out already-synced
  const toUpload = [...matched.entries()].filter(([slug]) => !syncedSlugs.has(slug))
  const alreadyDone = [...matched.entries()].filter(([slug]) => syncedSlugs.has(slug))
  console.log(`\nAlready synced (skip): ${alreadyDone.length}`)
  console.log(`To upload: ${toUpload.length}`)

  if (unmatched.length > 0) {
    console.log('\n=== UNMATCHED FILES ===')
    for (const { file, parkName } of unmatched) {
      console.log(`  [?] ${parkName}  ← ${file}`)
    }
  }

  if (toUpload.length === 0) {
    console.log('\nNothing to upload.')
    return
  }

  // Sort by order (CSV row order = newest parks first)
  toUpload.sort((a, b) => a[1].order - b[1].order)

  const newEntries = []

  for (const [slug, { file, park_title, order }] of toUpload) {
    process.stdout.write(`\n[${order}] ${park_title} (${slug})\n  → ${file}\n`)

    if (DRY_RUN) {
      console.log('  DRY RUN: skip upload')
      continue
    }

    // Look up spotId
    const { data: spot, error: spotErr } = await admin.from('spots').select('id,photos').eq('slug', slug).single()
    if (spotErr || !spot) {
      console.log(`  SKIP: spot not found (${spotErr?.message})`)
      continue
    }

    const existing = spot.photos || []
    if (existing.length > 0) {
      console.log(`  SKIP: spot already has ${existing.length} photo(s)`)
      syncedSlugs.add(slug)
      continue
    }

    // Compress and upload
    const rawBuf = readFileSync(join(RENDERS_DIR, file))
    const compressed = await compressImage(rawBuf)
    const photoUrl = await uploadPhoto(compressed)
    console.log(`  Uploaded: ${photoUrl}`)

    // Update spot photos (render becomes cover = index 0)
    const { error: updateErr } = await admin.from('spots').update({ photos: [photoUrl] }).eq('id', spot.id)
    if (updateErr) {
      console.error(`  ERROR updating spot: ${updateErr.message}`)
      continue
    }

    const relFile = `seshwars-renders-new/${file}`
    newEntries.push({ slug, spotId: spot.id, file: relFile, date: new Date().toISOString().slice(0, 10), photoUrl, parkTitle: park_title })
    syncedSlugs.add(slug)
    console.log(`  ✓ Done`)

    // Small delay to avoid rate limits
    await new Promise(r => setTimeout(r, 200))
  }

  // Persist new entries
  if (newEntries.length > 0) {
    const updated = [...syncedEntries, ...newEntries]
    writeFileSync(SYNCED_PATH, JSON.stringify(updated, null, 2) + '\n')
    console.log(`\n✓ Wrote ${newEntries.length} new entries to renders-synced.json (total: ${updated.length})`)
  }

  // Summary
  console.log('\n=== SUMMARY ===')
  console.log(`Uploaded: ${newEntries.length}`)
  console.log(`Skipped (already synced): ${alreadyDone.length}`)
  console.log(`Unmatched: ${unmatched.length}`)
  console.log(`Generic: ${generic.length}`)

  if (unmatched.length > 0) {
    console.log('\nUnmatched files (need manual review):')
    for (const { file, parkName } of unmatched) console.log(`  ${parkName}  ← ${file}`)
  }
}

main().catch(err => { console.error('FATAL:', err.message); process.exit(1) })
