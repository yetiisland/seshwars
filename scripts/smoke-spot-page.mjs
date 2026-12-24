/**
 * Smoke test: spot page renders without crashes or unexpected errors.
 * Tests 3 real spots × 2 flag states = 6 runs.
 * Usage: node scripts/smoke-spot-page.mjs
 */
import { chromium } from 'playwright'

const BASE = 'http://localhost:5173'

const SPOTS = [
  { slug: 'federal-heights-skatepark', label: 'with photos' },
  { slug: 'dekalb-skatepark-g5fc',     label: 'satellite-only' },
  { slug: 'hyundai-bump-banks',        label: 'with clips' },
]

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
}

// JS-level crash patterns that always indicate a real bug
const CRASH_PATTERNS = [
  /ReferenceError/i,
  /TypeError/i,
  /Cannot access .* before initialization/i,
  /is not defined/i,
  /Cannot read propert/i,
  /Cannot set propert/i,
  /Uncaught/i,
]

// Patterns that are benign in a headless test context
const BENIGN_PATTERNS = [
  /watchPosition/i,
  /Geolocation/i,
  /favicon/i,
  /Failed to load resource/i,  // browser-auto-logged HTTP errors; we capture these via response events
  /mapbox/i,
  /analytics/i,
  /gtag/i,
]

function isCrash(msg) {
  return CRASH_PATTERNS.some(re => re.test(msg)) && !BENIGN_PATTERNS.some(re => re.test(msg))
}

// URL patterns for 4xx that we know are handled gracefully by the app
const HANDLED_4XX = [
  /spot_comments/,  // clip_id column missing (migration 005 pending) — CommentsSection falls back
  /clip_likes/,     // clip_likes table missing (migration 005 pending) — ClipsSection silently skips
  /spot_likes/,     // spot_likes table missing (migration 002 pending) — SpotDetail silently skips
]

function isHandled4xx(url) {
  return HANDLED_4XX.some(re => re.test(url))
}

async function runTest(browser, spot, flagOn) {
  const ctx = await browser.newContext(IPHONE)
  const page = await ctx.newPage()

  const jsErrors = []
  const unhandled4xx = []
  const all4xx = []

  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text()
      if (isCrash(text)) jsErrors.push(text)
    }
  })
  page.on('pageerror', err => {
    jsErrors.push(`PAGEERROR: ${err.message}`)
  })
  page.on('response', async resp => {
    const status = resp.status()
    if (status >= 400 && status < 600) {
      const url = resp.url()
      if (url.includes('tiles.mapbox') || url.includes('favicon') || url.includes('analytics')) return
      let body = ''
      try { body = (await resp.text()).slice(0, 300) } catch {}
      const entry = { status, url: url.replace(/^https?:\/\/[^/]+/, ''), body }
      all4xx.push(entry)
      if (!isHandled4xx(url)) unhandled4xx.push(entry)
    }
  })

  await page.addInitScript((flagOn) => {
    if (flagOn) localStorage.setItem('sw_preview_features', '1')
    else localStorage.removeItem('sw_preview_features')
  }, flagOn)

  await page.goto(`${BASE}/spots/${spot.slug}`, { waitUntil: 'domcontentloaded', timeout: 15000 })
  await page.waitForTimeout(3000)

  // Check for React error boundary text
  const crashText = await page.evaluate(() => {
    const body = document.body?.innerText || ''
    return (
      body.includes('Something went wrong') ||
      body.includes('Cannot access') ||
      body.includes('ReferenceError') ||
      body.includes('is not a function')
    ) ? (body.slice(0, 300)) : null
  })

  // Check key sections rendered (title, hero area)
  const titleVisible = await page.evaluate(() => {
    const els = document.querySelectorAll('div')
    for (const el of els) {
      const s = el.style
      if (s.fontWeight === '700' && el.textContent.trim().length > 3) return true
    }
    return false
  })

  // [FLAG] When preview is on: verify user row appears above the cover photo
  let userRowAboveCover = null
  if (flagOn) {
    userRowAboveCover = await page.evaluate(() => {
      // User row: first div with borderRadius '50%' (the avatar circle) inside the scroll area
      // Cover photo: the 4:3 aspect-ratio div
      const allDivs = Array.from(document.querySelectorAll('div'))
      const coverDiv = allDivs.find(el => el.style.aspectRatio === '4 / 3' && el.style.position !== 'absolute')
      if (!coverDiv) return { skip: true, reason: 'no cover div found' }
      const coverRect = coverDiv.getBoundingClientRect()
      // User row: a sibling/ancestor above the cover with an avatar circle
      const avatarCircle = allDivs.find(el => el.style.borderRadius === '50%' && el.getBoundingClientRect().top < coverRect.top)
      if (!avatarCircle) return { pass: false, reason: 'no avatar circle found above cover photo' }
      return { pass: true }
    })
  }

  await ctx.close()

  const pass = jsErrors.length === 0 && unhandled4xx.length === 0 && !crashText &&
    (userRowAboveCover === null || userRowAboveCover.skip || userRowAboveCover.pass)

  return { spot: spot.slug, label: spot.label, flagOn, jsErrors, unhandled4xx, all4xx, crashText, titleVisible, userRowAboveCover, pass }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  const results = []

  for (const spot of SPOTS) {
    for (const flagOn of [false, true]) {
      process.stdout.write(`  ${spot.slug} flag=${flagOn ? 'ON ' : 'OFF'}  `)
      const result = await runTest(browser, spot, flagOn)
      results.push(result)
      console.log(result.pass ? 'PASS' : 'FAIL')
      if (result.jsErrors.length) result.jsErrors.forEach(e => console.log(`    JS ERROR: ${e}`))
      if (result.unhandled4xx.length) result.unhandled4xx.forEach(r => console.log(`    HTTP ${r.status}: ${r.url}\n      ${r.body}`))
      if (result.crashText) console.log(`    PAGE CRASH TEXT: ${result.crashText}`)
      if (result.userRowAboveCover && !result.userRowAboveCover.skip && !result.userRowAboveCover.pass) console.log(`    USER ROW CHECK: ${result.userRowAboveCover.reason}`)
      if (result.all4xx.length) {
        const handled = result.all4xx.filter(r => isHandled4xx(r.url))
        if (handled.length) console.log(`    (${handled.length} handled 4xx: ${[...new Set(handled.map(r => r.url.split('?')[0]))].join(', ')})`)
      }
    }
  }

  await browser.close()

  const passed = results.filter(r => r.pass).length
  const total = results.length
  console.log(`\nResult: ${passed}/${total} passed`)
  if (passed < total) process.exit(1)
}

main().catch(err => { console.error(err); process.exit(1) })
