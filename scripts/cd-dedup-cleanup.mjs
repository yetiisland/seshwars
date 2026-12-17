#!/usr/bin/env node
/**
 * cd-dedup-cleanup.mjs
 *
 * Find and remove duplicate spots created by the Concrete Disciples import scripts.
 * Only spots added by taylorselgas@gmail.com (CD import user) are candidates for deletion.
 *
 * Usage:
 *   node scripts/cd-dedup-cleanup.mjs [--dry-run]
 *
 * Credentials: .env → VITE_SUPABASE_URL
 *              .env.import.local → SUPABASE_SERVICE_ROLE_KEY
 *
 * Backup:   scripts/import-output/cd-duplicates-backup-<date>.json
 * Report:   scripts/import-output/cd-duplicates-cleanup.html
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, renameSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { join, dirname } from 'node:path'

// ── Env ───────────────────────────────────────────────────────────────────────
function loadEnvFile(path) {
  try {
    return Object.fromEntries(
      readFileSync(path, 'utf8')
        .split('\n')
        .filter(l => l.includes('=') && !l.startsWith('#'))
        .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
    )
  } catch { return {} }
}
const env = { ...loadEnvFile('.env'), ...loadEnvFile('.env.import.local') }
const SUPABASE_URL     = env.VITE_SUPABASE_URL
const SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing env vars — check .env and .env.import.local')
  process.exit(1)
}

const DRY_RUN = process.argv.includes('--dry-run')
if (DRY_RUN) console.log('DRY RUN — no deletes will occur\n')

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
})

const OUTPUT_DIR   = 'scripts/import-output'
const TODAY        = new Date().toISOString().slice(0, 10)
const BACKUP_FILE  = `${OUTPUT_DIR}/cd-duplicates-backup-${TODAY}.json`
const REPORT_FILE  = `${OUTPUT_DIR}/cd-duplicates-cleanup.html`
const FOLDERS_FILE = `${OUTPUT_DIR}/park-photo-folders.json`
const DRIVE_BASE   = '/Users/taylorselgas/Library/CloudStorage/GoogleDrive-taylor@yetiisland.studio/My Drive/Sesh Wars Park Photos'

mkdirSync(OUTPUT_DIR, { recursive: true })

// ── Utilities ─────────────────────────────────────────────────────────────────
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R    = 6371000
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLon = (lon2 - lon1) * Math.PI / 180
  const a    = Math.sin(dLat / 2) ** 2 +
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

// Extract 2-letter US state from address string
function stateFromAddress(address) {
  if (!address) return null
  // "City, STATE zipcode, Country" or "City, ST zip"
  const m = address.match(/,\s*([A-Z]{2})\s+\d{5}/)
  if (m) return m[1]
  // Also try "City, StateName," pattern for full state names
  return null
}

// Map full state names to abbreviations (for spots with no state code in address)
const STATE_ABBR = {
  'California': 'CA', 'Florida': 'FL', 'Texas': 'TX',
  'Colorado': 'CO', 'New York': 'NY', 'Arizona': 'AZ',
  'Washington': 'WA', 'Oregon': 'OR', 'Nevada': 'NV',
  'Utah': 'UT', 'Montana': 'MT', 'Idaho': 'ID',
}

function stateFromAddressFull(address) {
  if (!address) return null
  const abbr = stateFromAddress(address)
  if (abbr) return abbr
  for (const [name, code] of Object.entries(STATE_ABBR)) {
    if (address.includes(name)) return code
  }
  return null
}

function htmlEsc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function sanitizeFolderName(name) {
  return name.replace(/[/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
}

// ── Load CD-imported spot IDs ─────────────────────────────────────────────────
function loadCdImportedIds() {
  const all = new Map() // id → { state, source, name, slug }

  function addPark(park, state, source) {
    const id = park.spot_id
    if (!id || all.has(id)) return
    all.set(id, {
      state,
      source,
      name:  park.title || park.name || '',
      slug:  park.spot_slug || park.slug || '',
    })
  }

  // Florida original
  try {
    const fl = JSON.parse(readFileSync(`${OUTPUT_DIR}/cd-florida.json`, 'utf8'))
    for (const p of fl.added || []) addPark(p, 'FL', 'cd-florida')
  } catch (e) { console.warn('cd-florida.json not readable:', e.message) }

  // FL+CA fix
  try {
    const fix = JSON.parse(readFileSync(`${OUTPUT_DIR}/cd-fl-ca-fix.json`, 'utf8'))
    for (const p of fix.parks || []) {
      if (p.action === 'added') addPark(p, p.state || 'CA', 'cd-fl-ca-fix')
    }
  } catch (e) { console.warn('cd-fl-ca-fix.json not readable:', e.message) }

  // California original
  try {
    const ca = JSON.parse(readFileSync(`${OUTPUT_DIR}/cd-california.json`, 'utf8'))
    for (const p of ca.parks || []) {
      if (p.action === 'added') addPark(p, 'CA', 'cd-california')
    }
  } catch (e) { console.warn('cd-california.json not readable:', e.message) }

  // Texas
  try {
    const tx = JSON.parse(readFileSync(`${OUTPUT_DIR}/cd-texas.json`, 'utf8'))
    for (const p of tx.parks || []) {
      if (p.action === 'added') addPark(p, 'TX', 'cd-texas')
    }
  } catch (e) { console.warn('cd-texas.json not readable:', e.message) }

  console.log(`CD-imported IDs loaded from files: ${all.size}`)
  return all
}

// ── Supabase loaders ──────────────────────────────────────────────────────────
async function loadAllSpots() {
  console.log('Loading all spots from database…')
  const spots = []
  let page = 0
  while (true) {
    const { data, error } = await admin
      .from('spots')
      .select('id, title, slug, type, address, latitude, longitude, photos, added_by, created_at, credit_url, credit_name')
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(`Load spots page ${page}: ${error.message}`)
    if (!data?.length) break
    spots.push(...data)
    if (data.length < 1000) break
    page++
  }
  console.log(`Loaded ${spots.length} total spots`)
  return spots
}

async function getImportUserId() {
  const { data: { users }, error } = await admin.auth.admin.listUsers({ perPage: 1000 })
  if (error) throw new Error(`listUsers: ${error.message}`)
  const user = users.find(u => u.email === 'taylorselgas@gmail.com')
  if (!user) throw new Error('taylorselgas@gmail.com not found')
  return user.id
}

async function getActivityCounts(spotIds) {
  // Returns Map<id, {reviews, saves, reports, trickListSpots}>
  const counts = new Map(spotIds.map(id => [id, { reviews: 0, saves: 0, reports: 0, trickListSpots: 0 }]))

  // Fetch in batches of 100
  for (let i = 0; i < spotIds.length; i += 100) {
    const batch = spotIds.slice(i, i + 100)

    const [revRes, saveRes, repRes, tlRes] = await Promise.all([
      admin.from('spot_reviews').select('spot_id').in('spot_id', batch),
      admin.from('saved_spots').select('spot_id').in('spot_id', batch),
      admin.from('spot_reports').select('spot_id').in('spot_id', batch),
      admin.from('trick_list_spots').select('spot_id').in('spot_id', batch),
    ])

    for (const r of revRes.data || []) {
      if (counts.has(r.spot_id)) counts.get(r.spot_id).reviews++
    }
    for (const r of saveRes.data || []) {
      if (counts.has(r.spot_id)) counts.get(r.spot_id).saves++
    }
    for (const r of repRes.data || []) {
      if (counts.has(r.spot_id)) counts.get(r.spot_id).reports++
    }
    for (const r of tlRes.data || []) {
      if (counts.has(r.spot_id)) counts.get(r.spot_id).trickListSpots++
    }
  }
  return counts
}

// ── Duplicate detection ───────────────────────────────────────────────────────
function findDuplicateGroups(cdSpots, allSpots) {
  // cdSpots: array of full spot rows that are CD imports
  // allSpots: all spots including non-CD

  const groups = [] // each: Set of spot ids
  const inGroup = new Map() // id → group index

  function merge(id1, id2) {
    const g1 = inGroup.get(id1)
    const g2 = inGroup.get(id2)
    if (g1 === undefined && g2 === undefined) {
      const g = new Set([id1, id2])
      groups.push(g)
      inGroup.set(id1, groups.length - 1)
      inGroup.set(id2, groups.length - 1)
    } else if (g1 === undefined) {
      groups[g2].add(id1)
      inGroup.set(id1, g2)
    } else if (g2 === undefined) {
      groups[g1].add(id2)
      inGroup.set(id2, g1)
    } else if (g1 !== g2) {
      // Merge smaller into larger
      const [keep, drop] = groups[g1].size >= groups[g2].size ? [g1, g2] : [g2, g1]
      for (const id of groups[drop]) {
        groups[keep].add(id)
        inGroup.set(id, keep)
      }
      groups[drop].clear()
    }
  }

  const allById = new Map(allSpots.map(s => [s.id, s]))

  // Build lookup for name normalization and state
  function spotState(s) {
    return stateFromAddressFull(s.address)
  }

  function streetPart(addr) {
    if (!addr) return ''
    const s = addr.split(',')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
    // Must contain a digit (house number) to be a real street address
    return /\d/.test(s) ? s : ''
  }

  // For each CD spot, check against all spots (including other CD spots)
  const cdIds = new Set(cdSpots.map(s => s.id))

  for (let i = 0; i < cdSpots.length; i++) {
    const a = cdSpots[i]
    const aNorm = normalizeForMatch(a.title)
    const aState = spotState(a)
    const aStreet = streetPart(a.address)

    for (let j = 0; j < allSpots.length; j++) {
      const b = allSpots[j]
      if (b.id === a.id) continue

      let matched = false
      let rule = null

      // Rule C: same street address (must contain house number to avoid "Florida, USA" false matches)
      if (aStreet.length > 4 && b.address) {
        const bStreet = streetPart(b.address)
        if (bStreet.length > 4 && aStreet === bStreet) {
          matched = true
          rule = 'C'
        }
      }

      // Rule A: within 300m (Skatepark only)
      if (!matched && a.latitude && a.longitude && b.latitude && b.longitude) {
        const dist = haversineMeters(a.latitude, a.longitude, b.latitude, b.longitude)
        if (dist <= 300 && b.type === 'Skatepark') {
          matched = true
          rule = 'A'
        }
      }

      // Rule B: same state + same normalized name
      if (!matched && aNorm.length >= 3) {
        const bState = spotState(b)
        if (aState && bState && aState === bState) {
          const bNorm = normalizeForMatch(b.title)
          if (bNorm.length >= 3 && bNorm === aNorm) {
            matched = true
            rule = 'B'
          }
        }
      }

      if (matched) {
        merge(a.id, b.id)
      }
    }
  }

  // Filter to groups with >= 2 members, and that contain at least 1 CD import
  const result = []
  for (const g of groups) {
    if (g.size < 2) continue
    const members = [...g].map(id => allById.get(id)).filter(Boolean)
    const hasCd = members.some(s => cdIds.has(s.id))
    if (!hasCd) continue
    result.push(members)
  }

  return result
}

// ── Which to keep ─────────────────────────────────────────────────────────────
function chooseKeep(group, cdIds, activityCounts) {
  const nonCd = group.filter(s => !cdIds.has(s.id))
  if (nonCd.length > 0) {
    // Keep all non-CD spots, delete CD copies
    return { keep: nonCd, delete: group.filter(s => cdIds.has(s.id)), reason: 'non-CD spot exists' }
  }
  // All CD — pick best: photos > activity > oldest created_at
  const sorted = [...group].sort((a, b) => {
    const aPh = (a.photos || []).length
    const bPh = (b.photos || []).length
    if (bPh !== aPh) return bPh - aPh
    const aAct = activityCounts.get(a.id) || {}
    const bAct = activityCounts.get(b.id) || {}
    const aTotal = (aAct.reviews || 0) + (aAct.saves || 0) + (aAct.reports || 0) + (aAct.trickListSpots || 0)
    const bTotal = (bAct.reviews || 0) + (bAct.saves || 0) + (bAct.reports || 0) + (bAct.trickListSpots || 0)
    if (bTotal !== aTotal) return bTotal - aTotal
    return new Date(a.created_at) - new Date(b.created_at)
  })
  return { keep: [sorted[0]], delete: sorted.slice(1), reason: 'all-CD group, oldest/best kept' }
}

// ── Drive folder helpers ──────────────────────────────────────────────────────
function findDriveFolder(state, spotSlug, foldersJson) {
  // Look for the _added key matching this slug
  for (const [addedPath, id] of Object.entries(foldersJson)) {
    if (addedPath.includes(`[${spotSlug}]`)) return dirname(addedPath)
  }
  return null
}

function getFolderPhotos(folderPath) {
  if (!folderPath || !existsSync(folderPath)) return []
  try {
    return readdirSync(folderPath, { recursive: true })
      .filter(f => !f.startsWith('_added') && /\.(jpe?g|png|gif|webp|heic)$/i.test(f))
  } catch { return [] }
}

function moveFolderPhotos(srcFolder, dstFolder) {
  if (!srcFolder || !existsSync(srcFolder)) return
  mkdirSync(dstFolder, { recursive: true })
  const files = getFolderPhotos(srcFolder)
  for (const f of files) {
    const src = join(srcFolder, f)
    const dst = join(dstFolder, f.split('/').pop())
    try { renameSync(src, dst) } catch (e) { console.warn(`  Could not move ${f}: ${e.message}`) }
  }
}

function deleteFolderIfEmpty(folderPath) {
  if (!folderPath || !existsSync(folderPath)) return
  try {
    const contents = readdirSync(folderPath, { recursive: true })
      .filter(f => !/^_added(\/|$)/.test(f))
    if (contents.length === 0) {
      execSync(`rm -rf "${folderPath}"`)
      console.log(`    Drive folder removed (empty): ${folderPath}`)
    }
  } catch (e) { console.warn(`  Could not check/delete folder: ${e.message}`) }
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  // 1. Load CD-imported IDs from files
  const cdMeta = loadCdImportedIds()
  const cdIdSet = new Set(cdMeta.keys())

  // 2. Load all spots from DB
  const allSpots = await loadAllSpots()
  const allById  = new Map(allSpots.map(s => [s.id, s]))

  // 3. Get import user ID and cross-verify
  const importUserId = await getImportUserId()
  console.log(`Import user ID: ${importUserId}`)

  // CD spots from progress files
  const cdSpotsFromFiles = allSpots.filter(s =>
    cdIdSet.has(s.id) &&
    s.added_by === importUserId &&
    s.type === 'Skatepark' &&
    !s.credit_url
  )
  console.log(`\nCD spots confirmed in DB: ${cdSpotsFromFiles.length} (of ${cdIdSet.size} in files)`)

  // Expand: also include ALL Skatepark spots by importer created >= 2026-12-16 (first FL import)
  // This catches ghost duplicates from concurrent runs (not saved to progress files)
  const CD_IMPORT_CUTOFF = '2026-12-16T00:00:00'
  const dbExpanded = allSpots.filter(s =>
    s.added_by === importUserId &&
    s.type === 'Skatepark' &&
    !s.credit_url &&
    s.created_at >= CD_IMPORT_CUTOFF
  )
  for (const s of dbExpanded) cdIdSet.add(s.id)
  console.log(`CD spots after DB cross-check expansion: ${cdIdSet.size} (added ${cdIdSet.size - cdSpotsFromFiles.length} ghost copies)`)

  const cdSpots = allSpots.filter(s => cdIdSet.has(s.id))
  console.log(`Total CD spots for dedup: ${cdSpots.length}`)

  // Report pre-December spots by importer (these are NOT CD imports per spec)
  const preDecember = allSpots.filter(s =>
    s.added_by === importUserId &&
    s.type === 'Skatepark' &&
    s.created_at < CD_IMPORT_CUTOFF
  )
  console.log(`Pre-December importer spots (untouched): ${preDecember.length}`)

  // Per-state counts before
  const byState = {}
  for (const s of cdSpots) {
    const st = stateFromAddressFull(s.address) || 'unknown'
    byState[st] = (byState[st] || 0) + 1
  }
  console.log('\nCD spots per state (before):')
  for (const [st, n] of Object.entries(byState)) console.log(`  ${st}: ${n}`)

  // 4. Find duplicate groups
  console.log('\nFinding duplicate groups…')
  const groups = findDuplicateGroups(cdSpots, allSpots)
  console.log(`Found ${groups.length} duplicate groups containing CD spots`)

  if (groups.length === 0) {
    console.log('\nNo duplicates found. Nothing to do.')
    // Write empty report
    const html = buildHtml([], [], [], byState, byState)
    writeFileSync(REPORT_FILE, html)
    console.log(`Report: ${REPORT_FILE}`)
    execSync(`open "${REPORT_FILE}"`)
    return
  }

  // 5. Get activity for all CD spots
  console.log('Checking activity counts…')
  const activityCounts = await getActivityCounts(cdSpots.map(s => s.id))

  // 6. Load folders file
  let foldersJson = {}
  try { foldersJson = JSON.parse(readFileSync(FOLDERS_FILE, 'utf8')) } catch {}

  // 7. Process each group → decide keep/delete
  const backup = []
  const deleted = []
  const keptForReview = []
  const photosMovedLog = []

  for (const group of groups) {
    const { keep, delete: toDelete, reason } = chooseKeep(group, cdIdSet, activityCounts)

    console.log(`\nGroup (${group.map(s => `"${s.title}"`).join(' / ')}):`)
    console.log(`  Keep: ${keep.map(s => `"${s.title}" [${s.slug}]`).join(', ')}`)
    console.log(`  Delete: ${toDelete.map(s => `"${s.title}" [${s.slug}]`).join(', ')}`)
    console.log(`  Reason: ${reason}`)

    for (const spot of toDelete) {
      // Safety: check activity
      const act = activityCounts.get(spot.id) || {}
      const totalAct = (act.reviews || 0) + (act.saves || 0) + (act.reports || 0) + (act.trickListSpots || 0)
      if (totalAct > 0) {
        console.log(`  ⚠ SKIP delete "${spot.title}" — has activity: ${JSON.stringify(act)}`)
        keptForReview.push({ spot, keep: keep[0], group, activity: act, reason: 'has activity' })
        continue
      }

      // Check photos: if spot has photos and kept spot has none, would need to move
      const keptSpot = keep[0]
      const spotPhotos = spot.photos || []
      const keptPhotos = keptSpot?.photos || []
      if (spotPhotos.length > 0 && keptPhotos.length === 0) {
        // Move photos to kept spot in DB
        console.log(`  Moving ${spotPhotos.length} photos from "${spot.title}" to "${keptSpot.title}"`)
        if (!DRY_RUN) {
          const newPhotos = [...keptPhotos, ...spotPhotos]
          const { data: upd, error: updErr } = await admin
            .from('spots').update({ photos: newPhotos }).eq('id', keptSpot.id).select().single()
          if (updErr || !upd) {
            console.error(`  Photo move failed: ${updErr?.message}`)
          } else {
            console.log(`  ✓ Photos moved`)
            // Update local copy
            keptSpot.photos = newPhotos
            allById.set(keptSpot.id, keptSpot)
          }
        }
      }

      // Handle Drive folders
      const spotState = stateFromAddressFull(spot.address) || 'unknown'
      const driveFolder = findDriveFolder(spotState, spot.slug, foldersJson)
      const drivePhotos = driveFolder ? getFolderPhotos(driveFolder) : []

      if (drivePhotos.length > 0 && keptSpot) {
        const keptState = stateFromAddressFull(keptSpot.address) || spotState
        const keptCity  = sanitizeFolderName((keptSpot.address?.split(',')[1]?.trim()) || 'Unknown')
        const keptTitle = sanitizeFolderName(keptSpot.title)
        const dstFolder = `${DRIVE_BASE}/${keptState}/${keptCity}/${keptTitle} [${keptSpot.slug}]`
        console.log(`  Moving Drive photos to: ${dstFolder}`)
        if (!DRY_RUN) {
          moveFolderPhotos(driveFolder, dstFolder)
          photosMovedLog.push({ from: driveFolder, to: dstFolder, files: drivePhotos })
        }
      } else if (driveFolder) {
        console.log(`  Drive folder has no photos — will remove if empty: ${driveFolder}`)
        if (!DRY_RUN) deleteFolderIfEmpty(driveFolder)
      }

      // Back up
      backup.push({ ...spot, _group_keep_id: keep.map(k => k.id).join(','), _delete_reason: reason })

      // Delete
      console.log(`  Deleting "${spot.title}" [${spot.id}]`)
      if (!DRY_RUN) {
        const { data: delData, error: delErr } = await admin
          .from('spots').delete().eq('id', spot.id).select()
        if (delErr) {
          console.error(`  Delete error: ${delErr.message}`)
          keptForReview.push({ spot, keep: keep[0], group, activity: act, reason: `delete error: ${delErr.message}` })
          continue
        }
        if (!delData || delData.length === 0) {
          console.error(`  Delete returned empty data (possibly blocked by RLS)`)
          keptForReview.push({ spot, keep: keep[0], group, activity: act, reason: 'delete returned empty (RLS?)' })
          continue
        }
        console.log(`  ✓ Deleted (confirmed id=${delData[0].id})`)
      } else {
        console.log(`  [DRY RUN] Would delete`)
      }

      deleted.push({ spot, keep: keep[0], group, reason, drivePhotos: drivePhotos.length })

      // Update folders JSON
      if (!DRY_RUN) {
        for (const [k, v] of Object.entries(foldersJson)) {
          if (k.includes(`[${spot.slug}]`)) delete foldersJson[k]
        }
      }
    }
  }

  // 8. Save backup
  if (backup.length > 0) {
    writeFileSync(BACKUP_FILE, JSON.stringify(backup, null, 2))
    console.log(`\nBackup saved: ${BACKUP_FILE} (${backup.length} rows)`)
  }

  // Update folders file
  if (!DRY_RUN && deleted.length > 0) {
    writeFileSync(FOLDERS_FILE, JSON.stringify(foldersJson, null, 2))
    console.log(`park-photo-folders.json updated`)
  }

  // 9. Summary
  console.log(`\n════ Summary ════`)
  console.log(`Groups found: ${groups.length}`)
  console.log(`Deleted: ${deleted.length}`)
  console.log(`Kept for review (activity/errors): ${keptForReview.length}`)

  // Per state after
  const remainingCdIds = new Set(cdSpots.map(s => s.id))
  for (const { spot } of deleted) remainingCdIds.delete(spot.id)
  const byStateAfter = {}
  for (const id of remainingCdIds) {
    const s = allById.get(id)
    if (!s) continue
    const st = stateFromAddressFull(s.address) || 'unknown'
    byStateAfter[st] = (byStateAfter[st] || 0) + 1
  }

  console.log('\nCD spots per state (after):')
  for (const [st, n] of Object.entries(byStateAfter)) console.log(`  ${st}: ${n}`)

  // 10. Re-check
  console.log('\nRe-checking for remaining duplicates…')
  const remainingCdSpots = cdSpots.filter(s => remainingCdIds.has(s.id))
  // Reload all spots minus deleted
  const deletedIds = new Set(deleted.map(d => d.spot.id))
  const allSpotsAfter = allSpots.filter(s => !deletedIds.has(s.id))
  const recheckGroups = findDuplicateGroups(remainingCdSpots, allSpotsAfter)
  const stillDups = recheckGroups.filter(g =>
    !keptForReview.some(kr => g.some(s => s.id === kr.spot.id))
  )
  console.log(`Re-check: ${recheckGroups.length} groups found (${keptForReview.length} review items excluded)`)
  if (stillDups.length > 0) {
    console.warn(`⚠ Still ${stillDups.length} duplicate groups after cleanup!`)
    for (const g of stillDups) {
      console.warn(`  - ${g.map(s => `"${s.title}"`).join(' / ')}`)
    }
  } else {
    console.log('✓ Zero duplicates remaining (excluding review items)')
  }

  // 11. Build HTML report
  const html = buildHtml(deleted, keptForReview, photosMovedLog, byState, byStateAfter, recheckGroups, stillDups)
  writeFileSync(REPORT_FILE, html)
  console.log(`\nReport: ${REPORT_FILE}`)
  execSync(`open "${REPORT_FILE}"`)
}

// ── HTML report ───────────────────────────────────────────────────────────────
function buildHtml(deleted, review, photosMoved, byStateBefore, byStateAfter, recheckGroups, stillDups) {
  const SALMON = '#d4785a'

  function section(title, content) {
    return `
<section style="margin:32px 0">
  <h2 style="background:${SALMON};color:#fff;font-weight:700;padding:10px 16px;margin:0;border-radius:6px 6px 0 0;font-size:15px;letter-spacing:.5px">${htmlEsc(title)}</h2>
  <div style="border:1px solid #e0d4ca;border-top:none;border-radius:0 0 6px 6px;padding:16px">${content}</div>
</section>`
  }

  function spotLink(s) {
    return `<a href="https://www.seshwars.com/spots/${htmlEsc(s?.slug || '')}" target="_blank" style="color:${SALMON}">${htmlEsc(s?.title || '(unknown)')}</a>`
  }

  // Section 1: Deleted
  let deletedHtml = ''
  if (deleted.length === 0) {
    deletedHtml = '<p style="color:#888">No spots deleted.</p>'
  } else {
    const rows = deleted.map(({ spot, keep, reason }) => {
      const st = stateFromAddressFull(spot.address) || '?'
      return `<tr>
        <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${htmlEsc(st)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${htmlEsc(spot.title)}<br><small style="color:#888">${htmlEsc(spot.slug)}</small></td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${spotLink(keep)}<br><small style="color:#888">${htmlEsc(keep?.slug || '')}</small></td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${htmlEsc(reason)}</td>
      </tr>`
    }).join('')
    deletedHtml = `<table style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr style="background:#faf5f2">
        <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">State</th>
        <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">Deleted Spot</th>
        <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">Kept Spot</th>
        <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">Reason</th>
      </tr></thead><tbody>${rows}</tbody></table>`
  }

  // Section 2: Kept for review
  let reviewHtml = ''
  if (review.length === 0) {
    reviewHtml = '<p style="color:#888">None — all duplicates were cleaned up automatically.</p>'
  } else {
    const rows = review.map(({ spot, keep, activity, reason }) => {
      const actStr = Object.entries(activity).filter(([,v]) => v > 0).map(([k,v]) => `${k}:${v}`).join(', ')
      return `<tr>
        <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${spotLink(spot)}<br><small style="color:#888">${htmlEsc(spot.slug)}</small></td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${spotLink(keep)}<br><small style="color:#888">${htmlEsc(keep?.slug || '')}</small></td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${htmlEsc(actStr || '—')}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${htmlEsc(reason)}</td>
      </tr>`
    }).join('')
    reviewHtml = `<table style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr style="background:#faf5f2">
        <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">Spot (keep?)</th>
        <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">Other copy</th>
        <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">Activity</th>
        <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">Reason skipped</th>
      </tr></thead><tbody>${rows}</tbody></table>`
  }

  // Section 3: State counts
  const allStates = [...new Set([...Object.keys(byStateBefore), ...Object.keys(byStateAfter)])]
  const countRows = allStates.map(st => {
    const before = byStateBefore[st] || 0
    const after  = byStateAfter[st] || 0
    const diff   = after - before
    return `<tr>
      <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0">${htmlEsc(st)}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0;text-align:right">${before}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0;text-align:right">${after}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #f0e8e0;text-align:right;color:${diff < 0 ? '#c0392b' : '#27ae60'}">${diff < 0 ? diff : '+' + diff}</td>
    </tr>`
  }).join('')
  const countHtml = `<table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr style="background:#faf5f2">
      <th style="padding:8px 10px;text-align:left;border-bottom:2px solid #e0d4ca">State</th>
      <th style="padding:8px 10px;text-align:right;border-bottom:2px solid #e0d4ca">Before</th>
      <th style="padding:8px 10px;text-align:right;border-bottom:2px solid #e0d4ca">After</th>
      <th style="padding:8px 10px;text-align:right;border-bottom:2px solid #e0d4ca">Δ</th>
    </tr></thead><tbody>${countRows}</tbody></table>`

  // Section 4: Re-check
  const recheckHtml = (stillDups && stillDups.length > 0)
    ? `<p style="color:#c0392b;font-weight:600">⚠ ${stillDups.length} duplicate group(s) still present:</p><ul>${stillDups.map(g => `<li>${g.map(s => htmlEsc(s.title)).join(' / ')}</li>`).join('')}</ul>`
    : `<p style="color:#27ae60;font-weight:600">✓ Zero remaining duplicates (excluding items kept for review).</p>`

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>CD Duplicate Cleanup — ${TODAY}</title>
<style>
  body { font-family: -apple-system, sans-serif; max-width: 960px; margin: 32px auto; padding: 0 20px; color: #2c2c2c; background: #fff9f6; }
  h1 { font-size: 22px; color: ${SALMON}; }
  p { margin: 8px 0; font-size: 14px; }
</style>
</head>
<body>
<h1>Concrete Disciples Duplicate Cleanup</h1>
<p>Run: ${TODAY} &nbsp;|&nbsp; Deleted: <strong>${deleted.length}</strong> &nbsp;|&nbsp; Kept for review: <strong>${review.length}</strong></p>
${section('CD Spots Per State (Before → After)', countHtml)}
${section(`Deleted (${deleted.length})`, deletedHtml)}
${section(`Kept for My Review (${review.length})`, reviewHtml)}
${section('Re-check Result', recheckHtml)}
</body>
</html>`
}

main().catch(err => {
  console.error('Fatal:', err)
  process.exit(1)
})
