#!/usr/bin/env node
/**
 * import-renders-2026-12-29.mjs
 * Upload renders from ~/Downloads/seshwars-renders-2026-12-29/
 * Folder structure: {State}/{City}/{Park Name} [{slug}]/_added/{slug}.png
 * Slug is embedded directly in folder name — no fuzzy matching needed.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import os from 'node:os'
import { execSync } from 'node:child_process'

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
const RENDERS_DIR = join(os.homedir(), 'Downloads/seshwars-renders-2026-12-29')
const SYNCED_PATH = resolve(__dirname, 'import-output/renders-synced.json')

// ── Collect all PNG files and extract slugs ──────────────────────────────────
function collectFiles() {
  const result = []
  // find command to get all PNGs
  const raw = execSync(`find "${RENDERS_DIR}" -type f -name "*.png"`, { encoding: 'utf8' })
  const files = raw.trim().split('\n').filter(Boolean)
  for (const filePath of files) {
    // Extract slug from folder name: "Park Name [slug]/_added/slug.png"
    const slugMatch = filePath.match(/\[([^\]]+)\]\/_added\/[^/]+\.png$/)
    if (!slugMatch) {
      console.warn(`WARN: cannot extract slug from: ${filePath}`)
      continue
    }
    const slug = slugMatch[1]
    // Extract state from path (first folder under RENDERS_DIR)
    const rel = filePath.replace(RENDERS_DIR + '/', '')
    const parts = rel.split('/')
    const state = parts[0]
    const city = parts[1]
    // Extract park title from folder name
    const folderName = parts[2]
    const titleMatch = folderName.match(/^(.+)\s+\[[^\]]+\]$/)
    const parkTitle = titleMatch ? titleMatch[1] : folderName
    result.push({ filePath, slug, state, city, parkTitle })
  }
  return result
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

  const files = collectFiles()
  console.log(`Found ${files.length} render files`)

  const { entries: syncedEntries, slugs: syncedSlugs } = loadSynced()
  console.log(`Already synced: ${syncedSlugs.size} slugs total`)

  // Check for duplicates (two files mapping to same slug — pick larger)
  const bySlug = new Map()
  for (const f of files) {
    if (!bySlug.has(f.slug)) {
      bySlug.set(f.slug, f)
    } else {
      // Keep larger file
      const existing = bySlug.get(f.slug)
      const { size: sizeA } = await import('node:fs').then(m => ({ size: m.statSync(existing.filePath).size }))
      const { size: sizeB } = await import('node:fs').then(m => ({ size: m.statSync(f.filePath).size }))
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

  const newEntries = []
  let uploadedCount = 0
  let skippedHasPhotos = 0
  let skippedNotFound = 0

  for (const [slug, { filePath, parkTitle, state, city }] of toProcess) {
    process.stdout.write(`[${state}/${city}] ${parkTitle} (${slug})\n`)

    if (DRY_RUN) {
      console.log('  DRY RUN: skip')
      continue
    }

    // Re-check if spot exists and has 0 photos (re-check right before each upload)
    const { data: spot, error: spotErr } = await admin.from('spots').select('id,photos').eq('slug', slug).single()
    if (spotErr || !spot) {
      console.log(`  SKIP: spot not found in DB (${spotErr?.message})`)
      skippedNotFound++
      syncedSlugs.add(slug) // mark so we don't retry
      continue
    }

    const existing = spot.photos || []
    if (existing.length > 0) {
      console.log(`  SKIP: spot already has ${existing.length} photo(s)`)
      skippedHasPhotos++
      syncedSlugs.add(slug)
      newEntries.push({ slug, spotId: spot.id, file: filePath.replace(os.homedir() + '/', '~/'), date: new Date().toISOString().slice(0, 10), photoUrl: existing[0], parkTitle, note: 'skipped-already-had-photos' })
      continue
    }

    // Compress and upload
    const rawBuf = readFileSync(filePath)
    const compressed = await compressImage(rawBuf)
    const photoUrl = await uploadPhoto(compressed)
    console.log(`  Uploaded: ${photoUrl}`)

    // Update spot — render becomes cover (index 0)
    const { error: updateErr } = await admin.from('spots').update({ photos: [photoUrl] }).eq('id', spot.id)
    if (updateErr) {
      console.error(`  ERROR updating spot: ${updateErr.message}`)
      continue
    }

    newEntries.push({ slug, spotId: spot.id, file: filePath.replace(os.homedir() + '/', '~/'), date: new Date().toISOString().slice(0, 10), photoUrl, parkTitle })
    syncedSlugs.add(slug)
    uploadedCount++
    console.log(`  ✓ Done`)

    // Small delay
    await new Promise(r => setTimeout(r, 200))
  }

  // Persist
  if (newEntries.length > 0) {
    const updated = [...syncedEntries, ...newEntries]
    writeFileSync(SYNCED_PATH, JSON.stringify(updated, null, 2) + '\n')
    console.log(`\n✓ Wrote ${newEntries.length} new entries to renders-synced.json (total: ${updated.length})`)
  }

  console.log('\n=== SUMMARY ===')
  console.log(`Total files found: ${files.length}`)
  console.log(`Unique slugs: ${bySlug.size}`)
  console.log(`Already synced (skipped): ${alreadySynced.length}`)
  console.log(`Uploaded: ${uploadedCount}`)
  console.log(`Skipped (already had photos): ${skippedHasPhotos}`)
  console.log(`Skipped (spot not found): ${skippedNotFound}`)
}

main().catch(err => { console.error('FATAL:', err.message); process.exit(1) })
