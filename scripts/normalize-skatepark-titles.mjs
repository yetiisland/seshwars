#!/usr/bin/env node
/**
 * Normalize every Skatepark spot's title so it ends in "Skatepark".
 * Also renames matching Drive folders in park-photo-folders.json.
 *
 * Usage:
 *   node scripts/normalize-skatepark-titles.mjs [--dry-run]
 */

import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { skateparkTitle } from './lib/skatepark-title.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function loadEnvFile(filePath) {
  try {
    return Object.fromEntries(
      readFileSync(filePath, 'utf8')
        .split('\n')
        .filter(l => l.includes('=') && !l.startsWith('#'))
        .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
    )
  } catch { return {} }
}

const env = {
  ...loadEnvFile(path.resolve(__dirname, '../.env')),
  ...loadEnvFile(path.resolve(__dirname, '../.env.import.local')),
}

const SUPABASE_URL = env.VITE_SUPABASE_URL
const SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
})

const OUTPUT_DIR = path.resolve(__dirname, 'import-output')
const FOLDERS_FILE = path.join(OUTPUT_DIR, 'park-photo-folders.json')
const DATE = new Date().toISOString().slice(0, 10)
const BACKUP_FILE = path.join(OUTPUT_DIR, `skatepark-titles-backup-${DATE}.json`)
const HTML_FILE = path.join(OUTPUT_DIR, 'skatepark-titles.html')

mkdirSync(OUTPUT_DIR, { recursive: true })

const args = process.argv.slice(2)
const DRY_RUN = args.includes('--dry-run')

function sanitizeFolderName(name) {
  return name.replace(/[/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
}

async function loadAllSkateparks() {
  const all = []
  let page = 0
  while (true) {
    const { data, error } = await admin
      .from('spots')
      .select('id, title, slug, type')
      .ilike('type', 'skatepark')
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(`DB load page ${page}: ${error.message}`)
    all.push(...data)
    if (data.length < 1000) break
    page++
  }
  return all
}

function loadFolders() {
  if (!existsSync(FOLDERS_FILE)) return {}
  try { return JSON.parse(readFileSync(FOLDERS_FILE, 'utf8')) } catch { return {} }
}

function idMatchesEntry(entryValue, spotId) {
  if (Array.isArray(entryValue)) return entryValue.includes(spotId)
  return entryValue === spotId
}

function renameDriveFolder(oldAddedPath, newTitle, slug, folders, spotId, dryRun) {
  const oldParent = path.dirname(oldAddedPath)
  const grandParent = path.dirname(oldParent)
  const safeTitle = sanitizeFolderName(newTitle)
  const newFolderName = `${safeTitle} [${slug}]`
  const newParent = path.join(grandParent, newFolderName)
  const newAddedPath = path.join(newParent, '_added')

  if (oldParent === newParent) return { oldAddedPath, newAddedPath: oldAddedPath, renamed: false }

  if (!dryRun) {
    if (existsSync(oldParent)) {
      renameSync(oldParent, newParent)
    } else {
      mkdirSync(newParent, { recursive: true })
      mkdirSync(newAddedPath, { recursive: true })
      console.log(`    Drive folder not found on disk, created: ${newParent}`)
    }
  }

  return { oldAddedPath, newAddedPath, renamed: true }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildHtml(changed, looksOdd, unchanged) {
  const url = (slug) => `https://seshwars.com/spots/${slug}`

  const changedRows = changed.map(r => `
    <tr>
      <td>${escapeHtml(r.oldTitle)}</td>
      <td>${escapeHtml(r.newTitle)}</td>
      <td><a href="${url(r.slug)}" target="_blank">${escapeHtml(r.slug)}</a></td>
      ${r.error ? `<td style="color:#c0392b">${escapeHtml(r.error)}</td>` : '<td style="color:#27ae60">✓</td>'}
    </tr>`).join('')

  const oddRows = looksOdd.map(r => `
    <tr>
      <td>${escapeHtml(r.title)}</td>
      <td><a href="${url(r.slug)}" target="_blank">${escapeHtml(r.slug)}</a></td>
      <td>${escapeHtml(r.reason)}</td>
    </tr>`).join('')

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Skatepark Title Normalization</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; background: #faf8f5; color: #333; }
  h1 { color: #d4785a; }
  h2 { color: #d4785a; border-bottom: 2px solid #d4785a; padding-bottom: 4px; margin-top: 2rem; }
  table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
  th { background: #d4785a; color: #fff; padding: 8px 12px; text-align: left; }
  td { padding: 6px 12px; border-bottom: 1px solid #e8e0d8; }
  tr:nth-child(even) { background: #f0ece6; }
  a { color: #d4785a; }
  .summary { background: #fff; border: 1px solid #e8e0d8; border-radius: 6px; padding: 1rem 1.5rem; margin: 1rem 0; }
  .summary p { margin: 0.3rem 0; }
</style>
</head>
<body>
<h1>Skatepark Title Normalization</h1>
<div class="summary">
  <p><strong>Date:</strong> ${new Date().toISOString().slice(0, 10)}</p>
  <p><strong>Changed:</strong> ${changed.length}</p>
  <p><strong>Unchanged:</strong> ${unchanged}</p>
  <p><strong>Looks odd:</strong> ${looksOdd.length}</p>
  ${DRY_RUN ? '<p><strong style="color:#e67e22">DRY RUN — no DB changes made</strong></p>' : ''}
</div>

<h2>Changed (${changed.length})</h2>
${changed.length > 0 ? `
<table>
  <thead><tr><th>Old Title</th><th>New Title</th><th>Slug</th><th>Status</th></tr></thead>
  <tbody>${changedRows}</tbody>
</table>` : '<p>None.</p>'}

<h2>Looks Odd (${looksOdd.length})</h2>
<p>Titles that may warrant manual review: longer than 40 chars, contain numbers, or contain "and"/"with"/"at".</p>
${looksOdd.length > 0 ? `
<table>
  <thead><tr><th>Title</th><th>Slug</th><th>Reason</th></tr></thead>
  <tbody>${oddRows}</tbody>
</table>` : '<p>None.</p>'}
</body>
</html>`
}

async function main() {
  if (DRY_RUN) console.log('DRY RUN — no changes will be made\n')

  console.log('Loading all Skatepark spots from DB...')
  const spots = await loadAllSkateparks()
  console.log(`  Loaded ${spots.length} spots`)

  const changed = []
  const looksOdd = []
  let unchangedCount = 0

  for (const spot of spots) {
    const newTitle = skateparkTitle(spot.title)
    if (newTitle !== spot.title) {
      changed.push({ id: spot.id, slug: spot.slug, oldTitle: spot.title, newTitle })
    } else {
      unchangedCount++
    }
  }

  console.log(`  ${changed.length} need updating, ${unchangedCount} already correct`)

  // Backup
  if (!DRY_RUN) {
    writeFileSync(BACKUP_FILE, JSON.stringify(
      spots.map(s => ({ id: s.id, title: s.title, slug: s.slug })),
      null, 2
    ))
    console.log(`Backup saved: ${BACKUP_FILE}`)
  }

  // Load Drive folders
  const folders = loadFolders()

  // Build reverse map: spotId → [addedPath, ...]
  const spotToFolders = {}
  for (const [addedPath, val] of Object.entries(folders)) {
    const ids = Array.isArray(val) ? val : [val]
    for (const id of ids) {
      if (!spotToFolders[id]) spotToFolders[id] = []
      spotToFolders[id].push(addedPath)
    }
  }

  // Update DB and rename folders
  const results = []
  for (const item of changed) {
    process.stdout.write(`  ${item.oldTitle} → ${item.newTitle} ... `)

    let dbOk = true
    let dbError = null

    if (!DRY_RUN) {
      const { data, error } = await admin
        .from('spots')
        .update({ title: item.newTitle })
        .eq('id', item.id)
        .select('title')
        .single()

      if (error || !data) {
        dbError = error?.message || 'no data returned'
        dbOk = false
        console.log(`FAIL: ${dbError}`)
      } else if (data.title !== item.newTitle) {
        dbError = `returned "${data.title}"`
        dbOk = false
        console.log(`MISMATCH: ${dbError}`)
      } else {
        process.stdout.write('DB ✓')
      }
    } else {
      process.stdout.write('(dry run)')
    }

    // Rename Drive folders
    const spotFolderPaths = spotToFolders[item.id] || []
    let folderRenamed = false

    for (const addedPath of spotFolderPaths) {
      const { newAddedPath, renamed } = renameDriveFolder(
        addedPath, item.newTitle, item.slug, folders, item.id, DRY_RUN
      )
      if (renamed && !DRY_RUN) {
        const val = folders[addedPath]
        delete folders[addedPath]
        folders[newAddedPath] = val
        folderRenamed = true
        process.stdout.write(' folder ✓')
      }
    }

    console.log()

    results.push({
      oldTitle: item.oldTitle,
      newTitle: item.newTitle,
      slug: item.slug,
      error: dbOk ? null : dbError,
    })
  }

  // Save updated folders JSON
  if (!DRY_RUN && changed.length > 0) {
    writeFileSync(FOLDERS_FILE, JSON.stringify(folders, null, 2))
    console.log(`park-photo-folders.json updated`)
  }

  // Build "looks odd" list from final titles
  for (const spot of spots) {
    const item = changed.find(c => c.id === spot.id)
    const finalTitle = item ? item.newTitle : spot.title
    const reasons = []
    if (finalTitle.length > 40) reasons.push('>40 chars')
    if (/\d/.test(finalTitle)) reasons.push('contains number')
    if (/\b(and|with|at)\b/i.test(finalTitle)) reasons.push('contains "and/with/at"')
    if (reasons.length > 0) {
      looksOdd.push({ title: finalTitle, slug: spot.slug, reason: reasons.join(', ') })
    }
  }

  // Build HTML
  const html = buildHtml(results, looksOdd, unchangedCount)
  writeFileSync(HTML_FILE, html)
  console.log(`\nReport: ${HTML_FILE}`)
  console.log(`Changed: ${changed.length} | Unchanged: ${unchangedCount} | Looks odd: ${looksOdd.length}`)

  if (!DRY_RUN) {
    execSync(`open "${HTML_FILE}"`)
  }
}

main().catch(err => { console.error(err); process.exit(1) })
