#!/usr/bin/env node
/**
 * Part 3b: Clean up DSL spot descriptions.
 * - Replace em/en dashes and semicolons with ". "
 * - Remove letter-hyphen-letter (compound word hyphens)
 * - Remove forbidden words
 * - Max 3 sentences; keep only allowed topics
 * - Skip manually-edited descriptions unless they contain dash/semicolon
 *
 * Usage:
 *   node scripts/cleanup-dsl-descriptions.mjs [--dry-run] [--apply]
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

const FORBIDDEN_WORDS = ['perfect', 'ideal', 'boasts', 'features', 'offers', 'nestled', 'vibe']

function hasDashOrSemicolon(text) {
  if (!text) return false
  return /[—–;]/.test(text) || /(?<![a-z0-9])-(?![a-z0-9])/i.test(text) || /[a-z]-[a-z]/i.test(text)
}

function hasForbiddenWord(text) {
  if (!text) return false
  const low = text.toLowerCase()
  return FORBIDDEN_WORDS.some(w => low.includes(w))
}

function needsClean(text) {
  return hasDashOrSemicolon(text) || hasForbiddenWord(text)
}

function cleanDescription(text) {
  if (!text) return ''
  let t = text

  // Replace em/en dashes with ". "
  t = t.replace(/\s*[—–]\s*/g, '. ')

  // Replace semicolons with ". "
  t = t.replace(/;\s*/g, '. ')

  // Remove hyphens between letters/words (run-up → run up)
  let prev = null
  while (prev !== t) { prev = t; t = t.replace(/([A-Za-z])-([A-Za-z])/g, '$1 $2') }

  // Remove sentences containing forbidden words
  const sentences = t.split(/(?<=[.!?])\s+/)
  const cleaned = sentences.filter(s => {
    const low = s.toLowerCase()
    return !FORBIDDEN_WORDS.some(w => low.includes(w))
  })

  // Rejoin and normalize
  t = cleaned.join(' ').replace(/\s+/g, ' ').trim()

  // Fix double periods from replacements
  t = t.replace(/\.{2,}/g, '.').replace(/\.\s*\./g, '.')

  // Fix sentences starting with lowercase after period
  t = t.replace(/\.\s+([a-z])/g, (m, c) => '. ' + c.toUpperCase())

  // Strip trailing period-only fragments
  t = t.replace(/\.\s*$/g, '.').replace(/^[.,\s]+/, '')

  // Max 3 sentences
  const finalSentences = t.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 3)
  t = finalSentences.join(' ').trim()

  // Ensure ends with period if non-empty
  if (t && !/[.!?]$/.test(t)) t += '.'

  return t
}

// ── Collect DSL spots ─────────────────────────────────────────────────────
const dslData = new Map() // title → { shortcode, originalDesc }
for (const shortcode of readdirSync(DSL_DIR)) {
  const decPath = path.join(DSL_DIR, shortcode, 'decision.json')
  if (!existsSync(decPath)) continue
  const dec = JSON.parse(readFileSync(decPath, 'utf8'))
  if (dec.action === 'add') {
    dslData.set(dec.title, { shortcode, originalDesc: dec.description || '' })
  }
}

const dslTitles = [...dslData.keys()]
console.log(`Found ${dslTitles.length} DSL spots`)

// ── Query Supabase ────────────────────────────────────────────────────────
const CHUNK = 50
const allSpots = []
for (let i = 0; i < dslTitles.length; i += CHUNK) {
  const chunk = dslTitles.slice(i, i + CHUNK)
  const { data, error } = await admin.from('spots').select('id,slug,title,description').in('title', chunk)
  if (error) { console.error('Query error:', error); process.exit(1) }
  if (data) allSpots.push(...data)
}
// Also query by cleaned titles (3a may have changed them)
const allTitlesFound = new Set(allSpots.map(s => s.title))
const unmatched = dslTitles.filter(t => !allTitlesFound.has(t))
console.log(`Matched ${allSpots.length} spots (${unmatched.length} unmatched — may have been title-cleaned or not imported)`)

// ── Compute changes ───────────────────────────────────────────────────────
const changes = []
const skipped = []

for (const spot of allSpots) {
  const dslEntry = dslData.get(spot.title)
  if (!dslEntry) continue

  const current = spot.description || ''
  const original = dslEntry.originalDesc || ''

  // Skip if manually edited and no dash/semicolon violation
  const isManuallyEdited = current !== original && current !== ''
  if (isManuallyEdited && !hasDashOrSemicolon(current)) {
    skipped.push({ slug: spot.slug, reason: 'manually-edited' })
    continue
  }

  // Check if the current description needs cleaning
  if (!needsClean(current)) continue

  const newDesc = cleanDescription(current)
  if (newDesc !== current) {
    changes.push({ id: spot.id, slug: spot.slug, before: current, after: newDesc })
  }
}

console.log(`\nDescription changes: ${changes.length}, skipped (manually edited): ${skipped.length}`)
for (const c of changes.slice(0, 15)) {
  console.log(`  [${c.slug}]`)
  console.log(`    before: ${c.before.slice(0, 100)}`)
  console.log(`    after:  ${c.after.slice(0, 100)}`)
}
if (changes.length > 15) console.log(`  ... and ${changes.length - 15} more`)

if (changes.length === 0) {
  console.log('\nNo changes needed.')
  process.exit(0)
}

if (DRY_RUN) {
  console.log('\n[DRY RUN] Pass --apply to write changes.')
  process.exit(0)
}

// ── Backup ────────────────────────────────────────────────────────────────
const dateStr = new Date().toISOString().slice(0, 10)
const backupPath = path.join(OUTPUT_DIR, `cleanup-backup-${dateStr}-descriptions.json`)
writeFileSync(backupPath, JSON.stringify({
  date: new Date().toISOString(),
  script: 'cleanup-dsl-descriptions.mjs',
  count: changes.length,
  rows: changes.map(c => ({ id: c.id, slug: c.slug, description: c.before })),
}, null, 2))
console.log(`\nBackup written to ${backupPath}`)

// ── Apply ─────────────────────────────────────────────────────────────────
let updated = 0, failed = 0
for (const c of changes) {
  const { data, error } = await admin
    .from('spots')
    .update({ description: c.after })
    .eq('id', c.id)
    .select('id,description')
    .single()
  if (error || !data) {
    console.error(`  FAILED [${c.slug}]:`, error?.message)
    failed++
  } else {
    updated++
    if (updated <= 10) console.log(`  OK [${c.slug}]`)
  }
}

console.log(`\nDone. Updated: ${updated}, Failed: ${failed}`)
