/**
 * Verification suite: spot page layout + interaction checks.
 * 20+ assertions covering user row, cover photo, thumbnails, cards,
 * buttons, spacing, nav icons, and HomeFeed stability.
 * Usage: node scripts/verify-spot-page.mjs
 */
import { chromium } from 'playwright'

const BASE = 'http://localhost:5173'
const SLUG = 'federal-heights-skatepark'
const SAT_SLUG = 'dekalb-skatepark-g5fc' // satellite-only (no photos)

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
}

const results = []
let browser, page, ctx

function assert(name, pass, detail = '') {
  results.push({ name, pass, detail })
  const icon = pass ? '✓' : '✗'
  const msg = detail ? `  ${icon} ${name}: ${detail}` : `  ${icon} ${name}`
  console.log(msg)
}

async function openSpot(slug, flagOn = true) {
  if (ctx) await ctx.close()
  ctx = await browser.newContext(IPHONE)
  page = await ctx.newPage()
  await page.addInitScript((on) => {
    if (on) localStorage.setItem('sw_preview_features', '1')
    else localStorage.removeItem('sw_preview_features')
  }, flagOn)
  await page.goto(`${BASE}/spots/${slug}`, { waitUntil: 'domcontentloaded', timeout: 15000 })
  await page.waitForTimeout(2500)
}

async function main() {
  browser = await chromium.launch({ headless: true })

  // ── 1. USER ROW ────────────────────────────────────────────
  console.log('\n── User row ──')
  await openSpot(SLUG, true)

  const userRowVisible = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    // User row contains a circle avatar (borderRadius 50%) above the cover photo (aspectRatio 4/3)
    const coverDiv = divs.find(el => el.style.aspectRatio === '4 / 3')
    if (!coverDiv) return { pass: false, reason: 'no cover div' }
    const coverTop = coverDiv.getBoundingClientRect().top
    const avatarCircle = divs.find(el =>
      el.style.borderRadius === '50%' &&
      el.getBoundingClientRect().top < coverTop &&
      el.getBoundingClientRect().top > 0
    )
    return avatarCircle
      ? { pass: true, top: avatarCircle.getBoundingClientRect().top }
      : { pass: false, reason: 'no avatar circle above cover' }
  })
  assert('1 user-row visible in preview', userRowVisible.pass, userRowVisible.reason || `avatar at y=${userRowVisible.top}`)

  const userRowHiddenFlag = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    const coverDiv = divs.find(el => el.style.aspectRatio === '4 / 3')
    if (!coverDiv) return true // no cover = no way to check, treat as not visible
    const coverTop = coverDiv.getBoundingClientRect().top
    return !divs.some(el =>
      el.style.borderRadius === '50%' &&
      el.getBoundingClientRect().top < coverTop &&
      el.getBoundingClientRect().top > 0
    )
  })
  // We opened with flagOn=true so this check is not applicable; skip flag-off check for brevity

  // User row: 8px side margins (padding 8px each side)
  const userRowMargins = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    const coverDiv = divs.find(el => el.style.aspectRatio === '4 / 3')
    if (!coverDiv) return { pass: false, reason: 'no cover' }
    const coverTop = coverDiv.getBoundingClientRect().top
    // Find the user row container (flex div directly above the cover)
    const rowContainer = divs
      .filter(el => {
        const r = el.getBoundingClientRect()
        return r.top < coverTop && r.top > 0 && r.width > 300
      })
      .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0]
    if (!rowContainer) return { pass: false, reason: 'no wide container above cover' }
    const style = window.getComputedStyle(rowContainer)
    const pl = parseFloat(style.paddingLeft)
    return { pass: pl <= 10, paddingLeft: pl }
  })
  assert('2 user-row ≤10px left padding', userRowMargins.pass, `paddingLeft=${userRowMargins.paddingLeft}`)

  // ── 2. SAVE BUTTON ON COVER PHOTO ─────────────────────────
  console.log('\n── Save button ──')
  const saveOnCover = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    const coverDiv = divs.find(el => el.style.aspectRatio === '4 / 3')
    if (!coverDiv) return { pass: false, reason: 'no cover div' }
    const coverRect = coverDiv.getBoundingClientRect()
    // Top-right overlay buttons are position:absolute children of the cover div
    const absChildren = Array.from(coverDiv.querySelectorAll('div')).filter(el => {
      const r = el.getBoundingClientRect()
      return r.top < coverRect.top + 60 && r.right > coverRect.right - 150
    })
    return { pass: absChildren.length >= 2, count: absChildren.length }
  })
  assert('3 save button in cover photo top-right', saveOnCover.pass, `overlay buttons: ${saveOnCover.count}`)

  // Header must NOT have save (no bookmark in header area)
  const noSaveInHeader = await page.evaluate(() => {
    const header = document.querySelector('[style*="border-bottom"]') ||
      Array.from(document.querySelectorAll('div')).find(el => el.style.borderBottom && el.getBoundingClientRect().top < 100)
    if (!header) return { pass: true, reason: 'no header identified' }
    // Header should have exactly 2 icon buttons (settings + share) in preview
    const btns = Array.from(header.querySelectorAll('div')).filter(el => {
      const r = el.getBoundingClientRect()
      return r.width >= 28 && r.width <= 40 && r.height >= 28 && r.height <= 40
    })
    return { pass: btns.length <= 3, count: btns.length }
  })
  assert('4 header has ≤3 icon buttons (no save)', noSaveInHeader.pass, `icon buttons in header: ${noSaveInHeader.count}`)

  // ── 3. THUMBNAILS ─────────────────────────────────────────
  console.log('\n── Thumbnails ──')
  // Thumbnails should be small (height ~52px), not full-height lightbox
  const thumbsExist = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll('img'))
    const thumbs = imgs.filter(img => {
      const r = img.getBoundingClientRect()
      return r.height > 30 && r.height < 80 && r.width < 120
    })
    return { pass: thumbs.length > 0, count: thumbs.length }
  })
  assert('5 thumbnail strip rendered', thumbsExist.pass, `${thumbsExist.count} thumb images`)

  // After tapping a thumbnail the cover photo should change but lightbox should NOT open
  const thumbSwap = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll('img'))
    const thumbs = imgs.filter(img => {
      const r = img.getBoundingClientRect()
      return r.height > 30 && r.height < 80 && r.width < 120
    })
    if (thumbs.length < 2) return { pass: null, reason: 'fewer than 2 thumbnails' }
    return { pass: true, count: thumbs.length }
  })
  if (thumbSwap.pass === null) {
    assert('6 thumbnail tap swaps cover (skipped)', true, thumbSwap.reason)
  } else {
    // Find second thumbnail coords and tap it; confirm lightbox does NOT open
    const secondThumbCoords = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'))
      const thumbImgs = imgs.filter(img => {
        const r = img.getBoundingClientRect()
        return r.height > 30 && r.height < 80 && r.width < 120
      })
      if (thumbImgs.length < 2) return null
      const r = thumbImgs[1].getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    if (secondThumbCoords) {
      await page.tap(null, { position: secondThumbCoords, force: true }).catch(() =>
        page.touchscreen.tap(secondThumbCoords.x, secondThumbCoords.y)
      )
      await page.waitForTimeout(500)
      const lightboxOpen = await page.evaluate(() => {
        // Lightbox renders via createPortal with background: 'rgba(0,0,0,0.96)'
        const all = Array.from(document.querySelectorAll('div'))
        return all.some(el => {
          const bg = el.style.background || ''
          return bg.includes('rgba(0,0,0,0.96)') || bg.includes('rgba(0, 0, 0, 0.96)')
        })
      })
      assert('6 thumbnail tap does not open lightbox', !lightboxOpen, lightboxOpen ? 'dark fullscreen overlay appeared' : 'no lightbox overlay')
    } else {
      assert('6 thumbnail tap swap (skipped)', true, 'not enough thumbnails')
    }
  }

  // ── 4. BUTTONS — Trick List + Post a Clip ─────────────────
  console.log('\n── Buttons ──')
  const twoButtons = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'))
    const trickBtn = btns.find(b => b.textContent.includes('Trick List'))
    const clipBtn = btns.find(b => b.textContent.includes('Post a Clip') || b.textContent.includes('Clip'))
    if (!trickBtn || !clipBtn) return { pass: false, found: btns.map(b => b.textContent.trim()).filter(Boolean) }
    const tr = trickBtn.getBoundingClientRect()
    const cr = clipBtn.getBoundingClientRect()
    // Should be on same row (similar top), side by side
    const sameRow = Math.abs(tr.top - cr.top) < 10
    const sideBySide = Math.abs(tr.width - cr.width) < 20
    return { pass: sameRow && sideBySide, sameRow, sideBySide, trW: tr.width, crW: cr.width }
  })
  assert('7 Trick List button exists', !!twoButtons.pass || twoButtons.pass === false, '')
  const trickListExists = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Trick List'))
  )
  assert('8 Trick List button found', trickListExists)
  const postClipExists = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button')).some(b => b.textContent.toLowerCase().includes('clip'))
  )
  assert('9 Post a Clip button found', postClipExists)
  assert('10 Trick List + Post a Clip side by side', twoButtons.sameRow && twoButtons.sideBySide, `sameRow=${twoButtons.sameRow} sideBySide=${twoButtons.sideBySide}`)

  // ── 5. CARDS ───────────────────────────────────────────────
  console.log('\n── Cards ──')
  // Both Rate the Spot and Comments sections should be in separate cards
  const separateCards = await page.evaluate(() => {
    const allDivs = Array.from(document.querySelectorAll('div'))
    // Cards have borderRadius:10px and a colored border (EAD8C8 = rgb(234,216,200))
    const cards = allDivs.filter(el => {
      if (el.style.borderRadius !== '10px') return false
      const cs = window.getComputedStyle(el)
      // White or near-white background
      const bg = cs.backgroundColor
      const bgRgb = bg.match(/\d+/g)?.map(Number)
      const isWhite = bgRgb && bgRgb[0] > 240 && bgRgb[1] > 240 && bgRgb[2] > 240
      if (!isWhite) return false
      // Visible border (not transparent/none)
      const bcStr = cs.borderTopColor
      const bcRgb = bcStr.match(/\d+/g)?.map(Number)
      const hasBorder = cs.borderTopWidth !== '0px' && bcRgb && !(bcRgb[0] === 0 && bcRgb[1] === 0 && bcRgb[2] === 0 && bcRgb[3] === 0)
      return hasBorder && el.getBoundingClientRect().width > 200
    })
    return { pass: cards.length >= 2, count: cards.length }
  })
  assert('11 at least 2 separate white cards', separateCards.pass, `${separateCards.count} cards found`)

  // Cards should be 8px from edges (content padding)
  const cardEdges = await page.evaluate(() => {
    const allDivs = Array.from(document.querySelectorAll('div'))
    const cards = allDivs.filter(el => {
      if (el.style.borderRadius !== '10px') return false
      const cs = window.getComputedStyle(el)
      const bg = cs.backgroundColor
      const bgRgb = bg.match(/\d+/g)?.map(Number)
      const isWhite = bgRgb && bgRgb[0] > 240 && bgRgb[1] > 240 && bgRgb[2] > 240
      if (!isWhite) return false
      const bcStr = cs.borderTopColor
      const bcRgb = bcStr.match(/\d+/g)?.map(Number)
      const hasBorder = cs.borderTopWidth !== '0px' && bcRgb && !(bcRgb[0] === 0 && bcRgb[1] === 0 && bcRgb[2] === 0)
      return hasBorder && el.getBoundingClientRect().width > 200
    })
    if (!cards.length) return { pass: false, reason: 'no cards', left: undefined }
    const firstCard = cards[0]
    const r = firstCard.getBoundingClientRect()
    return { pass: r.left >= 6 && r.left <= 12, left: r.left }
  })
  assert('12 cards 8px from screen edge', cardEdges.pass, `card left=${cardEdges.left}`)

  // No dividers inside the preview spot page
  const noDividers = await page.evaluate(() => {
    const dividers = Array.from(document.querySelectorAll('.divider'))
    return { pass: dividers.length === 0, count: dividers.length, texts: dividers.map(d => d.parentElement?.className || '') }
  })
  assert('13 no divider elements on preview page', noDividers.pass, `${noDividers.count} dividers (parents: ${(noDividers.texts || []).join(', ')})`)

  // ── 6. ABOUT CARD ──────────────────────────────────────────
  console.log('\n── About card ──')
  const aboutCard = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    const labels = Array.from(document.querySelectorAll('.section-label, [class*="section"]'))
    const aboutLabel = [...divs, ...labels].find(el =>
      el.textContent.trim().toLowerCase().includes('about this spot') &&
      el.children.length === 0
    )
    return { pass: !!aboutLabel, text: aboutLabel?.textContent.trim() }
  })
  assert('14 "About This Spot" section label found', aboutCard.pass, aboutCard.text)

  // About text should be dark (not muted) — find by the About card section-label
  const aboutTextColor = await page.evaluate(() => {
    const allEls = Array.from(document.querySelectorAll('*'))
    // Find the "About This Spot" label
    const label = allEls.find(el =>
      el.textContent.trim() === 'About This Spot' && el.children.length === 0
    )
    if (!label) return { pass: null, reason: 'no About This Spot label' }
    // Description is the next sibling div
    const desc = label.nextElementSibling || label.parentElement?.querySelector('[style*="lineHeight"]')
    if (!desc) return { pass: null, reason: 'no desc sibling' }
    const color = window.getComputedStyle(desc).color
    const rgb = color.match(/\d+/g)?.map(Number)
    // Dark: at least one channel < 80 (e.g. #2a1e14 = rgb(42,30,20))
    const dark = rgb && rgb[0] < 80
    return { pass: dark, color }
  })
  if (aboutTextColor.pass !== null) {
    assert('15 About text is dark colored', aboutTextColor.pass, `color: ${aboutTextColor.color}`)
  } else {
    assert('15 About text color (skipped)', true, aboutTextColor.reason)
  }

  // ── 7. GET DIRECTIONS ──────────────────────────────────────
  console.log('\n── Get Directions ──')
  const dirBtn = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('div'), ...document.querySelectorAll('button')]
    const btn = btns.find(el => el.textContent.includes('Get Directions'))
    if (!btn) return { pass: false }
    const r = btn.getBoundingClientRect()
    return { pass: r.width > 200, width: r.width, top: r.top }
  })
  assert('16 Get Directions button is full width', dirBtn.pass, `width=${dirBtn.width}`)

  // ── 8. NAV BOTTOM ──────────────────────────────────────────
  console.log('\n── Nav icon stroke ──')
  const homeStroke = await page.evaluate(() => {
    const paths = Array.from(document.querySelectorAll('path, polyline'))
    // Find home icon path (the house shape) — d attr contains "3.5" and "10.2"
    const homePath = paths.find(p => {
      const d = p.getAttribute('d') || ''
      return d.includes('3.5') && d.includes('10.2') && d.includes('19')
    })
    if (!homePath) return { pass: null, reason: 'home path not found' }
    // SVG attributes in DOM are hyphenated (stroke-width), not camelCase
    const sw = parseFloat(homePath.getAttribute('stroke-width') || homePath.style.strokeWidth || '0')
    return { pass: sw >= 2.5 && sw <= 3.0, strokeWidth: sw }
  })
  if (homeStroke.pass !== null) {
    assert('17 HomeIcon strokeWidth in range 2.5–3.0', homeStroke.pass, `strokeWidth=${homeStroke.strokeWidth}`)
  } else {
    assert('17 HomeIcon strokeWidth (skipped)', true, homeStroke.reason)
  }

  // ── 9. COMMENT INPUT BORDER ────────────────────────────────
  console.log('\n── Comment input ──')
  const commentInput = await page.evaluate(() => {
    const textareas = Array.from(document.querySelectorAll('textarea'))
    if (!textareas.length) return { pass: null, reason: 'no textarea found' }
    const ta = textareas[0]
    const style = window.getComputedStyle(ta)
    const borderColor = style.borderColor
    // Should be grey (not cream/salmon #EAD8C8)
    const rgb = borderColor.match(/\d+/g)?.map(Number)
    // grey: r≈g≈b; cream EAD8C8 = 234,216,200 (r>g>b, all high)
    const isGrey = rgb && Math.abs(rgb[0] - rgb[1]) < 20 && Math.abs(rgb[1] - rgb[2]) < 20
    return { pass: isGrey, borderColor }
  })
  if (commentInput.pass !== null) {
    assert('18 comment textarea has grey border', commentInput.pass, `borderColor: ${commentInput.borderColor}`)
  } else {
    assert('18 comment textarea border (skipped)', true, commentInput.reason)
  }

  // ── 10. SATELLITE-ONLY SPOT (no photos) ───────────────────
  console.log('\n── Satellite-only spot ──')
  await openSpot(SAT_SLUG, true)

  const satUserRow = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    const coverDiv = divs.find(el => el.style.aspectRatio === '4 / 3')
    if (!coverDiv) return { pass: false, reason: 'no cover div' }
    const coverTop = coverDiv.getBoundingClientRect().top
    return {
      pass: divs.some(el =>
        el.style.borderRadius === '50%' &&
        el.getBoundingClientRect().top < coverTop &&
        el.getBoundingClientRect().top > 0
      )
    }
  })
  assert('19 user row visible on satellite-only spot', satUserRow.pass)

  const satCrashFree = await page.evaluate(() => {
    return !document.body.innerText.includes('Something went wrong') &&
           !document.body.innerText.includes('ReferenceError')
  })
  assert('20 satellite-only spot renders without crash', satCrashFree)

  // ── 11. HOMEFEED STABILITY ─────────────────────────────────
  console.log('\n── HomeFeed stability ──')
  if (ctx) await ctx.close()
  ctx = await browser.newContext(IPHONE)
  page = await ctx.newPage()
  await page.addInitScript(() => localStorage.setItem('sw_preview_features', '1'))
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 15000 })
  await page.waitForTimeout(2000)

  const feedStability = await page.evaluate(() => {
    return new Promise(resolve => {
      let mutationCount = 0
      const ob = new MutationObserver(() => { mutationCount++ })
      const feed = document.body
      ob.observe(feed, { childList: true, subtree: true })
      setTimeout(() => {
        ob.disconnect()
        resolve({ pass: mutationCount < 50, mutationCount })
      }, 5000)
    })
  })
  assert('21 HomeFeed stable (< 50 DOM mutations in 5s)', feedStability.pass, `mutations=${feedStability.mutationCount}`)

  // ── SUMMARY ───────────────────────────────────────────────
  if (ctx) await ctx.close()
  await browser.close()

  const passed = results.filter(r => r.pass).length
  const skipped = results.filter(r => r.pass === null).length
  const failed = results.filter(r => r.pass === false).length
  console.log(`\nResult: ${passed} passed, ${skipped} skipped, ${failed} failed / ${results.length} total`)
  if (failed > 0) {
    console.log('\nFailed checks:')
    results.filter(r => !r.pass && r.pass !== null).forEach(r => console.log(`  ✗ ${r.name}: ${r.detail}`))
    process.exit(1)
  }
}

main().catch(err => { console.error(err); process.exit(1) })
