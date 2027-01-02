#!/usr/bin/env node
/**
 * import-renders-2027-01-02.mjs
 * Upload renders from ~/Downloads/seshwars-renders-2042-2196/
 * Folder structure: {State}/{City}/{Park Name} [{slug}]/_added/{slug}.png
 * Matching order: slug → exact title → fuzzy title (state-scoped, single match only)
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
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
const RENDERS_DIR = join(os.homedir(), 'Downloads/seshwars-renders-2042-2196')
const SYNCED_PATH = resolve(__dirname, 'import-output/renders-synced.json')
const OVERRIDES_PATH = resolve(__dirname, 'import-output/render-slug-overrides.json')
const REPORT_DIR = join(os.homedir(), 'Desktop/grok-renders')
const REPORT_PATH = join(REPORT_DIR, 'import-report-2027-01-02.csv')

function loadOverrides() {
  try { return JSON.parse(readFileSync(OVERRIDES_PATH, 'utf8')) } catch { return {} }
}

function saveOverrides(obj) {
  writeFileSync(OVERRIDES_PATH, JSON.stringify(obj, null, 2) + '\n')
}

function normalizeTitle(t) {
  return t
    .toLowerCase()
    .replace(/\b(the|park|memorial|community|diy|skatepark|pumptrack)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
}

function collectFiles() {
  const result = []
  const raw = execSync(`find "${RENDERS_DIR}" -type f -name "*.png"`, { encoding: 'utf8' })
  const files = raw.trim().split('\n').filter(Boolean)
  for (const filePath of files) {
    const slugMatch = filePath.match(/\[([^\]]+)\]\/_added\/[^/]+\.png$/)
    if (!slugMatch) {
      console.warn(`WARN: cannot extract slug from: ${filePath}`)
      continue
    }
    const slug = slugMatch[1]
    const rel = filePath.replace(RENDERS_DIR + '/', '')
    const parts = rel.split('/')
    const state = parts[0]
    const city = parts[1]
    const folderName = parts[2]
    const titleMatch = folderName.match(/^(.+)\s+\[[^\]]+\]$/)
    const parkTitle = titleMatch ? titleMatch[1] : folderName
    // skip obviously generic folder names with no real park name
    if (!parkTitle || parkTitle.trim().length < 3) {
      console.warn(`WARN: generic/no park name: ${filePath}`)
      continue
    }
    result.push({ filePath, slug, state, city, parkTitle })
  }
  return result
}

function loadSynced() {
  if (!existsSync(SYNCED_PATH)) return { entries: [], slugs: new Set() }
  const data = JSON.parse(readFileSync(SYNCED_PATH, 'utf8'))
  const slugs = new Set(data.map(e => e.slug))
  return { entries: data, slugs }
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

// Cache spots by state for fuzzy matching (avoids repeated full-table scans)
const spotsByStateCache = new Map()
async function getSpotsInState(stateName) {
  if (spotsByStateCache.has(stateName)) return spotsByStateCache.get(stateName)
  const { data, error } = await admin
    .from('spots')
    .select('id, slug, title, photos, address')
    .ilike('address', `%${stateName}%`)
  if (error) { console.warn(`  WARN: could not fetch spots for state ${stateName}: ${error.message}`); return [] }
  spotsByStateCache.set(stateName, data || [])
  return data || []
}

async function resolveSpot(slug, parkTitle, state, overrides) {
  // 0. check overrides
  const overrideSlug = overrides[slug]
  const lookupSlug = overrideSlug || slug

  // 1. slug match
  const { data: bySlug, error: slugErr } = await admin.from('spots').select('id,slug,title,photos').eq('slug', lookupSlug).single()
  if (!slugErr && bySlug) return { spot: bySlug, matchType: overrideSlug ? 'override' : 'slug' }

  // 2. exact title match
  const { data: byTitle } = await admin.from('spots').select('id,slug,title,photos,address').eq('title', parkTitle)
  const exactInState = (byTitle || []).filter(s => s.address && s.address.toLowerCase().includes(state.toLowerCase()))
  if (exactInState.length === 1) return { spot: exactInState[0], matchType: 'exact-title' }
  if (exactInState.length > 1) {
    return { spot: null, matchType: 'ambiguous-exact', candidates: exactInState.slice(0, 2).map(s => ({ slug: s.slug, title: s.title })) }
  }

  // 3. fuzzy title match (state-scoped)
  const stateSpots = await getSpotsInState(state)
  const normTarget = normalizeTitle(parkTitle)
  if (!normTarget) return { spot: null, matchType: 'generic' }
  const candidates = stateSpots.filter(s => normalizeTitle(s.title) === normTarget)
  if (candidates.length === 1) return { spot: candidates[0], matchType: 'fuzzy-title' }
  if (candidates.length > 1) {
    return { spot: null, matchType: 'ambiguous-fuzzy', candidates: candidates.slice(0, 2).map(s => ({ slug: s.slug, title: s.title })) }
  }

  return { spot: null, matchType: 'not-found' }
}

async function main() {
  console.log(`DRY RUN: ${DRY_RUN ? 'YES' : 'NO'}\n`)

  const files = collectFiles()
  console.log(`Found ${files.length} render files`)

  const overrides = loadOverrides()
  const { entries: syncedEntries, slugs: syncedSlugs } = loadSynced()
  console.log(`Already synced: ${syncedSlugs.size} slugs total`)

  // Deduplicate — keep larger file for same slug
  const bySlug = new Map()
  for (const f of files) {
    if (!bySlug.has(f.slug)) {
      bySlug.set(f.slug, f)
    } else {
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
  console.log(`\nUnique slugs: ${bySlug.size}`)

  const alreadySynced = [...bySlug.keys()].filter(s => syncedSlugs.has(s))
  const toProcess = [...bySlug.entries()].filter(([s]) => !syncedSlugs.has(s))
  console.log(`Already synced (skip): ${alreadySynced.length}`)
  console.log(`To process: ${toProcess.length}\n`)

  const reportRows = []

  for (const slug of alreadySynced) {
    const { parkTitle, state, city } = bySlug.get(slug)
    reportRows.push({ status: 'skipped', slug, parkTitle, state, city, reason: 'already-synced', photoUrl: '' })
  }

  const newEntries = []
  let uploadedCount = 0
  let skippedHasPhotos = 0
  let skippedNotFound = 0
  let skippedGeneric = 0
  let skippedAmbiguous = 0
  let errorCount = 0
  const newFuzzyOverrides = {}

  for (const [slug, { filePath, parkTitle, state, city }] of toProcess) {
    process.stdout.write(`[${state}/${city}] ${parkTitle} (${slug})\n`)

    if (DRY_RUN) {
      console.log('  DRY RUN: skip')
      continue
    }

    const { spot, matchType, candidates } = await resolveSpot(slug, parkTitle, state, overrides)

    if (matchType === 'generic') {
      console.log(`  SKIP: generic name, no normalized tokens`)
      skippedGeneric++
      reportRows.push({ status: 'skipped', slug, parkTitle, state, city, reason: 'generic', photoUrl: '' })
      continue
    }

    if (matchType === 'not-found') {
      console.log(`  SKIP: no match found in DB`)
      skippedNotFound++
      syncedSlugs.add(slug)
      reportRows.push({ status: 'skipped', slug, parkTitle, state, city, reason: 'spot-not-found', photoUrl: '' })
      continue
    }

    if (matchType === 'ambiguous-exact' || matchType === 'ambiguous-fuzzy') {
      const cStr = (candidates || []).map(c => `${c.title} [${c.slug}]`).join(' | ')
      console.log(`  SKIP: ambiguous (${matchType}) — ${cStr}`)
      skippedAmbiguous++
      reportRows.push({ status: 'skipped', slug, parkTitle, state, city, reason: `${matchType}: ${cStr}`, photoUrl: '' })
      continue
    }

    // Record fuzzy match in overrides for reproducibility
    if (matchType === 'fuzzy-title' && spot.slug !== slug) {
      newFuzzyOverrides[slug] = spot.slug
      console.log(`  FUZZY MATCH: ${slug} → ${spot.slug} (${spot.title})`)
    }
    if (matchType === 'exact-title' && spot.slug !== slug) {
      console.log(`  EXACT TITLE MATCH: ${slug} → ${spot.slug} (${spot.title})`)
    }

    // Re-check photos right before upload
    const { data: freshSpot, error: freshErr } = await admin.from('spots').select('id,photos').eq('id', spot.id).single()
    if (freshErr || !freshSpot) {
      console.log(`  SKIP: could not re-fetch spot (${freshErr?.message})`)
      skippedNotFound++
      reportRows.push({ status: 'skipped', slug, parkTitle, state, city, reason: `re-fetch-failed: ${freshErr?.message}`, photoUrl: '' })
      continue
    }

    const existing = freshSpot.photos || []
    if (existing.length > 0) {
      console.log(`  SKIP: spot already has ${existing.length} photo(s)`)
      skippedHasPhotos++
      syncedSlugs.add(slug)
      newEntries.push({ slug, spotId: spot.id, file: filePath.replace(os.homedir() + '/', '~/'), date: new Date().toISOString().slice(0, 10), photoUrl: existing[0], parkTitle, note: 'skipped-already-had-photos' })
      reportRows.push({ status: 'skipped', slug, parkTitle, state, city, reason: `already-had-${existing.length}-photos`, photoUrl: existing[0] })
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
      reportRows.push({ status: 'error', slug, parkTitle, state, city, reason: `upload-error: ${uploadErr.message}`, photoUrl: '' })
      continue
    }

    const { error: updateErr } = await admin.from('spots').update({ photos: [photoUrl] }).eq('id', spot.id)
    if (updateErr) {
      console.error(`  ERROR updating spot: ${updateErr.message}`)
      errorCount++
      reportRows.push({ status: 'error', slug, parkTitle, state, city, reason: `update-error: ${updateErr.message}`, photoUrl })
      continue
    }

    const { data: verify, error: verifyErr } = await admin.from('spots').select('photos').eq('id', spot.id).single()
    if (verifyErr || !verify?.photos?.includes(photoUrl)) {
      console.error(`  ERROR: save not confirmed`)
      errorCount++
      reportRows.push({ status: 'error', slug, parkTitle, state, city, reason: 'save-not-confirmed', photoUrl })
      continue
    }

    newEntries.push({ slug, spotId: spot.id, file: filePath.replace(os.homedir() + '/', '~/'), date: new Date().toISOString().slice(0, 10), photoUrl, parkTitle, matchType })
    syncedSlugs.add(slug)
    uploadedCount++
    reportRows.push({ status: 'uploaded', slug, parkTitle, state, city, reason: matchType, photoUrl })
    console.log(`  Confirmed`)

    await new Promise(r => setTimeout(r, 200))
  }

  // Save new fuzzy overrides
  if (Object.keys(newFuzzyOverrides).length > 0) {
    const updated = { ...overrides, ...newFuzzyOverrides }
    saveOverrides(updated)
    console.log(`\n Wrote ${Object.keys(newFuzzyOverrides).length} new fuzzy overrides to render-slug-overrides.json`)
  }

  if (newEntries.length > 0) {
    const updated = [...syncedEntries, ...newEntries]
    writeFileSync(SYNCED_PATH, JSON.stringify(updated, null, 2) + '\n')
    console.log(`\n Wrote ${newEntries.length} new entries to renders-synced.json (total: ${updated.length})`)
  }

  mkdirSync(REPORT_DIR, { recursive: true })
  const header = 'status,slug,parkTitle,state,city,reason,photoUrl'
  const csvRows = reportRows.map(r =>
    [r.status, r.slug, r.parkTitle, r.state, r.city, r.reason, r.photoUrl].map(csvEscape).join(',')
  )
  writeFileSync(REPORT_PATH, header + '\n' + csvRows.join('\n') + '\n')
  console.log(` Report: ${REPORT_PATH}`)

  console.log('\n=== SUMMARY ===')
  console.log(`Total files found: ${files.length}`)
  console.log(`Unique slugs: ${bySlug.size}`)
  console.log(`Already synced (skipped): ${alreadySynced.length}`)
  console.log(`Uploaded: ${uploadedCount}`)
  console.log(`Skipped (already had photos): ${skippedHasPhotos}`)
  console.log(`Skipped (spot not found): ${skippedNotFound}`)
  console.log(`Skipped (generic name): ${skippedGeneric}`)
  console.log(`Skipped (ambiguous match): ${skippedAmbiguous}`)
  console.log(`Errors: ${errorCount}`)
}

main().catch(err => { console.error('FATAL:', err.message); process.exit(1) })
