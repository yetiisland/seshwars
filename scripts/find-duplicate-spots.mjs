#!/usr/bin/env node
/**
 * Part 3d: Duplicate review (READ ONLY).
 * Finds spot pairs within 100m + same normalized name in same city.
 * Outputs scripts/import-output/duplicates-review.html
 *
 * Usage:
 *   node scripts/find-duplicate-spots.mjs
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
const OUTPUT_DIR = path.join(__dirname, 'import-output')

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLon = (lon2 - lon1) * Math.PI / 180
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function normalizeTitle(t) {
  return (t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function extractCity(addr) {
  if (!addr) return ''
  const parts = addr.split(',').map(s => s.trim())
  if (parts.length >= 3) return parts[parts.length - 2].toLowerCase()
  if (parts.length === 2) return parts[0].toLowerCase()
  return ''
}

// ── Load all spots ────────────────────────────────────────────────────────
let all = []
let offset = 0
while (true) {
  const { data } = await admin.from('spots').select('id,slug,title,address,latitude,longitude,type,visibility').range(offset, offset + 999)
  if (!data?.length) break
  all.push(...data)
  if (data.length < 1000) break
  offset += 1000
}
console.log(`Loaded ${all.length} spots`)

// Filter to spots with coordinates
const withCoords = all.filter(s => s.latitude != null && s.longitude != null)
console.log(`With coordinates: ${withCoords.length}`)

// ── Find duplicates ───────────────────────────────────────────────────────
const pairs = []
const seen = new Set()

// Group by normalized title first to reduce comparisons
const byTitle = new Map()
for (const spot of withCoords) {
  const key = normalizeTitle(spot.title)
  if (!byTitle.has(key)) byTitle.set(key, [])
  byTitle.get(key).push(spot)
}

// Within each title group, check for nearby pairs
for (const [normTitle, group] of byTitle) {
  if (group.length < 2) continue
  for (let i = 0; i < group.length; i++) {
    for (let j = i + 1; j < group.length; j++) {
      const a = group[i], b = group[j]
      const dist = haversineM(a.latitude, a.longitude, b.latitude, b.longitude)
      if (dist > 100) continue

      const pairKey = [a.id, b.id].sort().join(':')
      if (seen.has(pairKey)) continue
      seen.add(pairKey)

      const cityA = extractCity(a.address)
      const cityB = extractCity(b.address)

      pairs.push({
        a, b,
        distM: Math.round(dist),
        normTitle,
        sameCity: cityA === cityB || cityA === '' || cityB === '',
        cityA, cityB,
      })
    }
  }
}

// Filter: same normalized name AND within 100m (city check is bonus info)
const duplicates = pairs.sort((a, b) => a.distM - b.distM)
console.log(`Duplicate pairs found: ${duplicates.length}`)

// ── Generate HTML ─────────────────────────────────────────────────────────
const rows = duplicates.map(({ a, b, distM, normTitle, cityA, cityB }) => `
  <tr>
    <td><a href="https://www.seshwars.com/spots/${a.slug}" target="_blank">${esc(a.title)}</a><br><small>${esc(a.address || '')}</small><br><small style="color:#888">${a.type} · ${a.visibility}</small></td>
    <td><a href="https://www.seshwars.com/spots/${b.slug}" target="_blank">${esc(b.title)}</a><br><small>${esc(b.address || '')}</small><br><small style="color:#888">${b.type} · ${b.visibility}</small></td>
    <td style="text-align:center;font-weight:700">${distM}m</td>
    <td><small>${esc(cityA)} / ${esc(cityB)}</small></td>
  </tr>
`).join('')

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Duplicate Spot Review</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 1200px; margin: 20px auto; padding: 0 16px; color: #222; }
    h1 { font-size: 20px; margin-bottom: 4px; }
    p.note { color: #888; font-size: 13px; margin: 0 0 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { background: #f0e8de; padding: 8px; text-align: left; border-bottom: 2px solid #d4785a; }
    td { padding: 8px; border-bottom: 1px solid #eee; vertical-align: top; }
    tr:hover { background: #fdf8f0; }
    small { color: #888; }
    a { color: #d4785a; }
    .count { background: #d4785a; color: #fff; padding: 2px 8px; border-radius: 10px; font-size: 12px; }
  </style>
</head>
<body>
  <h1>Duplicate Spot Review <span class="count">${duplicates.length}</span></h1>
  <p class="note">READ ONLY — do not delete anything from this list. Pairs within 100m with same normalized name. Generated ${new Date().toISOString().slice(0,10)}.</p>
  <table>
    <thead>
      <tr>
        <th>Spot A</th>
        <th>Spot B</th>
        <th>Distance</th>
        <th>City A / City B</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`

const outPath = path.join(OUTPUT_DIR, 'duplicates-review.html')
writeFileSync(outPath, html)
console.log(`\nOutput: ${outPath}`)
