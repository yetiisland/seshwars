#!/usr/bin/env node
/**
 * Part 3a: Clean up DSL spot titles.
 * - Title Case (every word capitalized)
 * - Replace hyphens/dashes with spaces
 * - Normalize whitespace (collapse repeated spaces)
 * - Truncate at word boundary to max 40 chars
 *
 * Usage:
 *   node scripts/cleanup-dsl-titles.mjs [--dry-run] [--apply]
 *
 * Default is --dry-run. Pass --apply to write changes to Supabase.
 */

import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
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

const DRY_RUN = !process.argv.includes('--apply')
const DSL_DIR = path.join(__dirname, 'import-output', 'dsl')
const OUTPUT_DIR = path.join(__dirname, 'import-output')

// ── Title transformation ──────────────────────────────────────────────────
function toTitleCase(str) {
  return str.split(' ').map(w => w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(' ')
}

const SMALL_WORDS = new Set(['and', 'or', 'the', 'a', 'an', 'of', 'to', 'in', 'at', 'by', 'for', 'with'])

function cleanTitle(title) {
  // Replace letter-hyphen-letter (word connector hyphens), looping for chains like Save-A-Lot
  let t = title
  let prev = null
  while (prev !== t) { prev = t; t = t.replace(/([A-Za-z])-([A-Za-z])/g, '$1 $2') }
  // Replace em-dash / en-dash with space
  t = t.replace(/[—–]/g, ' ')
  // Normalize whitespace
  t = t.replace(/\s+/g, ' ').trim()
  // Capitalize every word
  t = toTitleCase(t)
  // Truncate to 40 chars at word boundary, skipping trailing small words
  if (t.length > 40) {
    const words = t.split(' ')
    let result = ''
    for (const word of words) {
      const candidate = result ? result + ' ' + word : word
      if (candidate.length > 40) break
      result = candidate
    }
    // Strip trailing small words (And, Or, To, etc.)
    while (result) {
      const last = result.split(' ').pop().toLowerCase()
      if (SMALL_WORDS.has(last) && result.includes(' ')) {
        result = result.slice(0, result.lastIndexOf(' '))
      } else {
        break
      }
    }
    t = result || t.slice(0, 40).trim()
  }
  return t
}

// ── Collect DSL titles (action=add) ──────────────────────────────────────
const dslTitleToShortcode = new Map()
for (const shortcode of readdirSync(DSL_DIR)) {
  const decPath = path.join(DSL_DIR, shortcode, 'decision.json')
  if (!existsSync(decPath)) continue
  const dec = JSON.parse(readFileSync(decPath, 'utf8'))
  if (dec.action === 'add') {
    dslTitleToShortcode.set(dec.title, shortcode)
  }
}

const dslTitles = [...dslTitleToShortcode.keys()]
console.log(`Found ${dslTitles.length} DSL spots to match`)

// ── Query Supabase in batches ─────────────────────────────────────────────
const CHUNK = 50
const allSpots = []
for (let i = 0; i < dslTitles.length; i += CHUNK) {
  const chunk = dslTitles.slice(i, i + CHUNK)
  const { data, error } = await admin.from('spots').select('id,slug,title,description').in('title', chunk)
  if (error) { console.error('Query error:', error); process.exit(1) }
  if (data) allSpots.push(...data)
}

console.log(`Matched ${allSpots.length} spots in Supabase`)

// ── Compute changes ───────────────────────────────────────────────────────
const changes = []
for (const spot of allSpots) {
  const newTitle = cleanTitle(spot.title)
  if (newTitle !== spot.title) {
    changes.push({ id: spot.id, slug: spot.slug, before: spot.title, after: newTitle })
  }
}

console.log(`\nTitle changes needed: ${changes.length}`)
for (const c of changes) {
  console.log(`  [${c.slug}]`)
  console.log(`    before: ${c.before}`)
  console.log(`    after:  ${c.after}`)
}

if (changes.length === 0) {
  console.log('No changes needed.')
  process.exit(0)
}

if (DRY_RUN) {
  console.log('\n[DRY RUN] Pass --apply to write changes.')
  process.exit(0)
}

// ── Backup ────────────────────────────────────────────────────────────────
const dateStr = new Date().toISOString().slice(0, 10)
const backupPath = path.join(OUTPUT_DIR, `cleanup-backup-${dateStr}-titles.json`)
const backupData = {
  date: new Date().toISOString(),
  script: 'cleanup-dsl-titles.mjs',
  count: changes.length,
  rows: changes.map(c => ({ id: c.id, slug: c.slug, title: c.before })),
}
writeFileSync(backupPath, JSON.stringify(backupData, null, 2))
console.log(`\nBackup written to ${backupPath}`)

// ── Apply ─────────────────────────────────────────────────────────────────
let updated = 0
let failed = 0
for (const c of changes) {
  const { data, error } = await admin
    .from('spots')
    .update({ title: c.after })
    .eq('id', c.id)
    .select('id,title')
    .single()
  if (error || !data) {
    console.error(`  FAILED [${c.slug}]:`, error?.message)
    failed++
  } else {
    console.log(`  OK [${data.title}]`)
    updated++
  }
}

console.log(`\nDone. Updated: ${updated}, Failed: ${failed}`)
