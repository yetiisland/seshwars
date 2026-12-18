#!/usr/bin/env node
/**
 * Generate scripts/import-output/cd-all-states.html from all per-state progress files.
 * Run after all state imports are complete.
 *
 * Usage:
 *   node scripts/generate-cd-all-states.mjs [--open]
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execSync } from 'node:child_process'

// State processing order (spec: NY, OR, WA, then HI, AK, then rest W→E by center lng)
const STATE_ORDER = [
  'NY','OR','WA',
  'HI','AK',
  'NV','ID','AZ','UT','MT','WY','NM','CO',
  'ND','SD','NE','KS','OK',
  'MN','IA','AR','MO','LA',
  'WI','MS','IL','AL','IN','TN','KY','MI',
  'GA','OH','SC','WV','NC','VA','DC','PA',
  'MD','DE','NJ','CT','VT','MA','NH','RI','ME',
]

const OUTPUT_DIR = 'scripts/import-output'
const HTML_FILE  = `${OUTPUT_DIR}/cd-all-states.html`

function htmlEsc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const h = (label) =>
  `<h2 style="background:#d4785a;color:#fff;font-weight:bold;padding:10px 16px;margin:28px 0 8px;border-radius:4px;">${htmlEsc(label)}</h2>`

function loadState(code) {
  const file = `${OUTPUT_DIR}/cd-${code.toLowerCase()}.json`
  if (!existsSync(file)) return null
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

const args   = process.argv.slice(2)
const doOpen = args.includes('--open')

// ── Totals table ──────────────────────────────────────────────────────────────
let totalAdded = 0
let totalListings = 0
const stateRows = []
const allFlagged  = []
const allCityLevel = []

for (const code of STATE_ORDER) {
  const data = loadState(code)
  if (!data) {
    stateRows.push({ code, listings: '—', added: '—', dups: '—', cityLevel: '—', flagged: '—', reconcile: '—', note: 'not started' })
    continue
  }

  const added       = data.parks?.filter(p => p.action === 'added') || []
  const dups        = data.parks?.filter(p => p.action === 'skipped-dup') || []
  const cityLevel   = data.parks?.filter(p => p.skip_reason === 'city-level') || []
  const flagged     = added.filter(p => p.flag_spot)
  const listings    = data.parks?.length || 0
  const reconcile   = data.reconcile_issues?.length || 0

  totalAdded    += added.length
  totalListings += listings

  stateRows.push({
    code,
    listings,
    added:     added.length,
    dups:      dups.length,
    cityLevel: cityLevel.length,
    flagged:   flagged.length,
    reconcile,
    note: data.scrape_complete ? (data.reconcile_complete ? 'complete' : 'import done') : 'in progress',
  })

  for (const p of flagged)   allFlagged.push({ ...p, stateCode: code })
  for (const p of cityLevel) allCityLevel.push({ ...p, stateCode: code })
}

// ── Build HTML ────────────────────────────────────────────────────────────────
const tableRows = stateRows.map(r => `
  <tr>
    <td><strong>${htmlEsc(r.code)}</strong></td>
    <td>${htmlEsc(String(r.listings))}</td>
    <td>${htmlEsc(String(r.added))}</td>
    <td>${htmlEsc(String(r.dups))}</td>
    <td>${htmlEsc(String(r.cityLevel))}</td>
    <td>${htmlEsc(String(r.flagged))}</td>
    <td>${htmlEsc(String(r.reconcile))}</td>
    <td style="color:${r.note==='complete'?'#27ae60':'#e67e22'}">${htmlEsc(r.note)}</td>
  </tr>`).join('')

const flaggedRows = allFlagged.map(p => `
  <tr>
    <td>${htmlEsc(p.stateCode)}</td>
    <td><a href="https://www.seshwars.com/spots/${htmlEsc(p.spot_slug||'')}" target="_blank">${htmlEsc(p.title||p.name||'')}</a></td>
    <td><a href="https://www.seshwars.com/spots/${htmlEsc(p.flag_spot?.slug||'')}" target="_blank">${htmlEsc(p.flag_spot?.title||'')}</a></td>
    <td>${p.flag_spot?.dist ?? ''}m</td>
    <td><a href="${htmlEsc(p.url||'')}" target="_blank">${htmlEsc(p.url||'')}</a></td>
  </tr>`).join('') || '<tr><td colspan="5" style="color:#aaa;font-style:italic">None</td></tr>'

const cityRows = allCityLevel.map(p => `
  <tr>
    <td>${htmlEsc(p.stateCode)}</td>
    <td><a href="${htmlEsc(p.url||'')}" target="_blank">${htmlEsc(p.name||p.url||'')}</a></td>
    <td>${htmlEsc(p.city||'')}</td>
  </tr>`).join('') || '<tr><td colspan="3" style="color:#aaa;font-style:italic">None</td></tr>'

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Concrete Disciples — All States Import</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 1200px; margin: 24px auto; padding: 0 16px; }
  h1 { font-size: 1.5em; color: #d4785a; }
  .meta { color: #555; font-size: .9em; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: .9em; }
  th { text-align: left; border-bottom: 2px solid #ddd; padding: 6px 10px; background: #faf8f5; }
  td { padding: 6px 10px; border-bottom: 1px solid #eee; }
  tr:hover td { background: #fff8f6; }
  a { color: #d4785a; text-decoration: none; }
  a:hover { text-decoration: underline; }
</style>
</head>
<body>
<h1>Concrete Disciples — All States Import</h1>
<div class="meta">Generated ${new Date().toISOString().slice(0,16).replace('T',' ')} · ${totalAdded} parks added across ${STATE_ORDER.length} states</div>

${h('Per-State Totals')}
<table>
  <thead><tr><th>State</th><th>Listings</th><th>Added</th><th>Dups Skipped</th><th>City-Level Skipped</th><th>Flagged</th><th>Reconcile Issues</th><th>Status</th></tr></thead>
  <tbody>${tableRows}</tbody>
  <tfoot><tr style="font-weight:bold"><td>TOTAL</td><td>${totalListings}</td><td>${totalAdded}</td><td></td><td></td><td></td><td></td><td></td></tr></tfoot>
</table>

${h('Flagged as Possible Duplicates')}
<table>
  <thead><tr><th>State</th><th>New Spot</th><th>Nearby Existing</th><th>Distance</th><th>CD Listing</th></tr></thead>
  <tbody>${flaggedRows}</tbody>
</table>

${h('Skipped for City-Level Location')}
<table>
  <thead><tr><th>State</th><th>Listing</th><th>City</th></tr></thead>
  <tbody>${cityRows}</tbody>
</table>
</body>
</html>`

writeFileSync(HTML_FILE, html)
console.log(`Written: ${HTML_FILE}`)
console.log(`Total added: ${totalAdded} across ${STATE_ORDER.length} states`)

if (doOpen) execSync(`open "${HTML_FILE}"`)
