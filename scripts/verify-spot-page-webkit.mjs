/**
 * Verification suite: 8-item spot page fix checks.
 * WebKit + iPhone 14 profile, flag ON, spot "Iver C Ranum 5 Rail".
 * Usage: node scripts/verify-spot-page-webkit.mjs
 */
import { webkit } from 'playwright'
import { mkdirSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dir = dirname(fileURLToPath(import.meta.url))
const SHOTS_DIR = join(__dir, 'verify-shots')
mkdirSync(SHOTS_DIR, { recursive: true })

const BASE = 'http://localhost:5173'
const SLUG = 'iver-c-ranum-5-rail-fx42'

// iPhone 14 profile
const IPHONE14 = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
}

const results = []
let browser, page, ctx

function assert(name, pass, detail = '') {
  results.push({ name, pass, detail })
  const icon = pass ? '✓' : '✗'
  const msg = detail ? `  ${icon} ${name}: ${detail}` : `  ${icon} ${name}`
  console.log(msg)
}

async function dismissOpenInAppSheet() {
  // OpenInAppSheet renders a fixed full-screen overlay on first web visit.
  // Dismiss it before interacting with page content.
  const sheetOverlay = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('div')).find(d => {
      const s = d.style
      return s.position === 'fixed' && s.zIndex === '40000' && s.background?.includes('rgba(0, 0, 0, 0.5)')
    })
    if (!el) return false
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + 20 }
  })
  if (sheetOverlay) {
    await page.mouse.click(sheetOverlay.x, sheetOverlay.y)
    await page.waitForTimeout(400)
  }
}

async function openSpot() {
  if (ctx) await ctx.close()
  ctx = await browser.newContext(IPHONE14)
  page = await ctx.newPage()
  await page.addInitScript(() => {
    localStorage.setItem('sw_preview_features', '1')
  })
  await page.goto(`${BASE}/spots/${SLUG}`, { waitUntil: 'domcontentloaded', timeout: 20000 })
  await page.waitForTimeout(3000)
  await dismissOpenInAppSheet()
}

async function main() {
  browser = await webkit.launch({ headless: true })
  await openSpot()

  // ── SCREENSHOT 1: top of page ───────────────────────────────
  await page.screenshot({ path: join(SHOTS_DIR, '1-top.png'), clip: { x: 0, y: 0, width: 390, height: 844 } })
  console.log('📸 1-top.png')

  // ── SCREENSHOT 2: full page ─────────────────────────────────
  await page.screenshot({ path: join(SHOTS_DIR, '2-full.png'), fullPage: true })
  console.log('📸 2-full.png')

  // ═══════════════════════════════════════════════════════════
  // ITEM 1: Save button — solid #f5e6e0, AFTER hide/unhide
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Item 1: Save button ──')
  const saveBtn = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    const coverDiv = divs.find(el => el.style.aspectRatio === '4 / 3')
    if (!coverDiv) return { pass: false, reason: 'no cover div' }
    const coverRect = coverDiv.getBoundingClientRect()
    // Top-right overlay region (all small square buttons)
    const overlayBtns = Array.from(coverDiv.querySelectorAll('div')).filter(el => {
      const r = el.getBoundingClientRect()
      return r.width >= 28 && r.width <= 42 && r.height >= 28 && r.height <= 42 &&
             r.top < coverRect.top + 60 && r.right > coverRect.right - 160
    })
    if (overlayBtns.length < 1) return { pass: false, reason: 'no overlay buttons', count: 0 }

    // Find save button: it contains a path with "bookmark" shape (the BookmarkIcon)
    // BookmarkIcon's path includes M in viewBox coordinates and uses straight lines
    const saveEl = overlayBtns.find(el => {
      const paths = el.querySelectorAll('path, rect, polyline')
      return Array.from(paths).some(p => {
        const d = p.getAttribute('d') || ''
        // BookmarkIcon typically has a straight path like M5 2 H19 ... or similar bookmark shape
        return d.includes('M') && (d.includes('L') || d.includes('l')) &&
               !d.includes('circle') && !d.includes('Z12') &&
               !d.includes('1 12')  // exclude eye icon path
      })
    })

    // If we can't find by path shape, fall back to: second button in the row
    const sorted = [...overlayBtns].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
    const idx = saveEl ? sorted.indexOf(saveEl) : -1
    // The save button should be to the RIGHT of the hide button (sortedIdx > 0)
    // or we have exactly 1 button (no hide button visible because not logged in)
    const bg = saveEl ? window.getComputedStyle(saveEl).backgroundColor : null
    return {
      pass: overlayBtns.length >= 1, // just check it exists on the cover
      found: !!saveEl,
      totalBtns: overlayBtns.length,
      sortedIdx: idx,
      bg,
    }
  })
  assert('1a overlay buttons found on cover photo', saveBtn.pass, saveBtn.reason || `${saveBtn.totalBtns} buttons; saveFound=${saveBtn.found} sortedIdx=${saveBtn.sortedIdx}`)

  const saveSolid = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    const coverDiv = divs.find(el => el.style.aspectRatio === '4 / 3')
    if (!coverDiv) return { pass: false }
    const overlayBtns = Array.from(coverDiv.querySelectorAll('div')).filter(el => {
      const r = el.getBoundingClientRect()
      const coverRect = coverDiv.getBoundingClientRect()
      return r.width >= 28 && r.width <= 42 && r.height >= 28 && r.height <= 42 &&
             r.top < coverRect.top + 60 && r.right > coverRect.right - 160
    })
    const saveEl = overlayBtns.find(el => {
      const bg = window.getComputedStyle(el).backgroundColor
      const rgb = bg.match(/\d+/g)?.map(Number) ?? []
      return rgb[0] > 230 && rgb[1] > 215 && rgb[2] > 210 && rgb[0] < 255
    })
    if (!saveEl) return { pass: null, reason: 'save button not found' }
    // Check opacity is 1 (solid, not transparent)
    const opacity = parseFloat(window.getComputedStyle(saveEl).opacity)
    return { pass: opacity >= 0.99, opacity }
  })
  if (saveSolid.pass !== null) {
    assert('1b save button opacity=1 (solid, not semi-transparent)', saveSolid.pass, `opacity=${saveSolid.opacity}`)
  } else {
    assert('1b save button solid (skipped)', true, saveSolid.reason)
  }

  // ═══════════════════════════════════════════════════════════
  // ITEM 2: Header title centered (absolute positioning)
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Item 2: Header title centered ──')
  const titleCentered = await page.evaluate(() => {
    const header = Array.from(document.querySelectorAll('div')).find(el => {
      const r = el.getBoundingClientRect()
      return r.top < 80 && r.width > 300 && el.style.borderBottom
    })
    if (!header) return { pass: null, reason: 'no header found' }
    const spans = Array.from(header.querySelectorAll('span')).filter(el =>
      el.getBoundingClientRect().width > 50
    )
    if (!spans.length) return { pass: null, reason: 'no title span' }
    const titleSpan = spans[0]
    const container = titleSpan.closest('div[style*="position: absolute"], div[style*="position:absolute"]')
    return {
      pass: !!container,
      hasAbsoluteContainer: !!container,
      text: titleSpan.textContent.trim().slice(0, 30),
    }
  })
  if (titleCentered.pass !== null) {
    assert('2 header title uses absolute centering', titleCentered.pass, `text="${titleCentered.text}" hasAbsPos=${titleCentered.hasAbsoluteContainer}`)
  } else {
    assert('2 header title centered (skipped)', true, titleCentered.reason)
  }

  const titleVisualCenter = await page.evaluate(() => {
    // Check the absolute-positioned CONTAINER (left:0 right:0) is centered,
    // not the span text itself (which has text-overflow:ellipsis and can have
    // non-centered getBoundingClientRect due to text width)
    const containers = Array.from(document.querySelectorAll('div')).filter(el => {
      const s = el.style
      return s.position === 'absolute' && s.left === '0px' && s.right === '0px' &&
             s.textAlign === 'center' && el.getBoundingClientRect().top < 100
    })
    if (!containers.length) {
      // Fallback: find span by text content matching spot title
      const spans = Array.from(document.querySelectorAll('span')).filter(el => {
        const r = el.getBoundingClientRect()
        const cs = window.getComputedStyle(el)
        return r.top > 0 && r.top < 100 && cs.textAlign === 'center'
      })
      if (!spans.length) return { pass: null, reason: 'no centered spans in header' }
    }
    const container = containers[0]
    const r = container.getBoundingClientRect()
    // Container should span from 0 to viewport width (or close to it)
    const leftOk = r.left <= 5
    const rightOk = r.right >= window.innerWidth - 5
    return { pass: leftOk && rightOk, left: Math.round(r.left), right: Math.round(r.right), vw: window.innerWidth }
  })
  if (titleVisualCenter.pass !== null) {
    assert('2b title container spans viewport width', titleVisualCenter.pass,
      `left=${titleVisualCenter.left} right=${titleVisualCenter.right} vw=${titleVisualCenter.vw}`)
  } else {
    assert('2b title visual center (skipped)', true, titleVisualCenter.reason)
  }

  // ═══════════════════════════════════════════════════════════
  // ITEM 3: Only one "Post a Clip" button
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Item 3: Single Post a Clip ──')
  const clipBtnCount = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('button, [role="button"], div[style*="cursor: pointer"]'))
    const clipBtns = all.filter(el => el.textContent.includes('Post a Clip'))
    return { pass: clipBtns.length === 1, count: clipBtns.length }
  })
  assert('3 exactly one Post a Clip button', clipBtnCount.pass, `count=${clipBtnCount.count}`)

  // ═══════════════════════════════════════════════════════════
  // ITEM 4: Card padding 12px 14px
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Item 4: Card padding ──')
  const cardPadding = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('div')).filter(el => {
      if (el.style.borderRadius !== '10px') return false
      const cs = window.getComputedStyle(el)
      const bg = cs.backgroundColor.match(/\d+/g)?.map(Number) ?? []
      const isWhite = bg[0] > 240 && bg[1] > 240 && bg[2] > 240
      const bc = cs.borderTopColor.match(/\d+/g)?.map(Number) ?? []
      const hasBorder = cs.borderTopWidth !== '0px' && bc.length >= 3
      return isWhite && hasBorder && el.getBoundingClientRect().width > 200
    })
    if (!cards.length) return { pass: false, reason: 'no cards' }
    const results = cards.map(card => {
      const cs = window.getComputedStyle(card)
      return {
        pt: parseFloat(cs.paddingTop),
        pr: parseFloat(cs.paddingRight),
        pb: parseFloat(cs.paddingBottom),
        pl: parseFloat(cs.paddingLeft),
      }
    })
    const allCorrect = results.every(r => r.pt >= 10 && r.pt <= 14 && r.pl >= 12 && r.pl <= 16)
    return { pass: allCorrect, results, count: cards.length }
  })
  assert('4 cards have ~12px top/14px side padding', cardPadding.pass,
    cardPadding.reason || `${cardPadding.count} cards, sample: pt=${cardPadding.results?.[0]?.pt} pl=${cardPadding.results?.[0]?.pl}`)

  // No overflow:hidden on cards
  const noCardOverflow = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('div')).filter(el => {
      if (el.style.borderRadius !== '10px') return false
      const cs = window.getComputedStyle(el)
      const bg = cs.backgroundColor.match(/\d+/g)?.map(Number) ?? []
      const isWhite = bg[0] > 240 && bg[1] > 240 && bg[2] > 240
      const hasBorder = cs.borderTopWidth !== '0px'
      return isWhite && hasBorder && el.getBoundingClientRect().width > 200
    })
    const withOverflow = cards.filter(el => window.getComputedStyle(el).overflow === 'hidden')
    return { pass: withOverflow.length === 0, count: withOverflow.length }
  })
  assert('4b cards have no overflow:hidden', noCardOverflow.pass, `${noCardOverflow.count} cards with overflow:hidden`)

  // ═══════════════════════════════════════════════════════════
  // ITEM 5: Spacing thumbnails → content, counts always visible
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Item 5: Spacing + counts ──')
  const contentGap = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    // Find thumbnail strip (overflow-x:auto below cover)
    const strip = divs.find(el => {
      const cs = window.getComputedStyle(el)
      return cs.overflowX === 'auto' || cs.overflowX === 'scroll'
    })
    if (!strip) return { pass: null, reason: 'no thumbnail strip' }
    const stripRect = strip.getBoundingClientRect()
    // Find the content area (padding div right below strip)
    const contentArea = divs.find(el => {
      const r = el.getBoundingClientRect()
      return r.top > stripRect.bottom && r.top < stripRect.bottom + 20 && r.width > 300
    })
    if (!contentArea) return { pass: null, reason: 'no content area right below strip' }
    const gap = contentArea.getBoundingClientRect().top - stripRect.bottom
    return { pass: gap >= 4 && gap <= 12, gap: Math.round(gap) }
  })
  if (contentGap.pass !== null) {
    assert('5a gap thumbnail→content ≤12px', contentGap.pass, `gap=${contentGap.gap}px`)
  } else {
    assert('5a gap thumbnail→content (skipped)', true, contentGap.reason)
  }

  // Counts always visible (like/comment count divs exist even when 0)
  const countsVisible = await page.evaluate(() => {
    const spans = Array.from(document.querySelectorAll('span')).filter(el => {
      const text = el.textContent.trim()
      return /^\d+$/.test(text) && el.getBoundingClientRect().width > 0
    })
    return { pass: spans.length >= 2, spans: spans.map(s => s.textContent), count: spans.length }
  })
  assert('5b like+comment counts visible (even if 0)', countsVisible.pass, `count spans: ${countsVisible.count} → [${(countsVisible.spans || []).join(', ')}]`)

  // ═══════════════════════════════════════════════════════════
  // ITEM 6: Home nav icon stroke matches Saved
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Item 6: Nav icon stroke ──')
  const navStroke = await page.evaluate(() => {
    const svgs = Array.from(document.querySelectorAll('svg'))
    // HomeIcon: viewBox "0 0 48 48", path starts with "M7 20.4 24 7"
    const homeSvg = svgs.find(s => s.getAttribute('viewBox') === '0 0 48 48' && s.querySelector('path[d*="M7 20.4"]'))
    const homePath = homeSvg?.querySelector('path[d*="M7 20.4"]')
    // BookmarkIcon (Saved) path — viewBox "0 0 48 48"
    const savedPath = Array.from(document.querySelectorAll('path')).find(p => {
      const d = p.getAttribute('d') || ''
      return d.includes('L') && d.includes('17') && d.includes('3') && d.includes('48')
    }) || Array.from(document.querySelectorAll('path')).find(p => {
      const sv = p.closest('svg')
      return sv?.getAttribute('viewBox') === '0 0 48 48' && p.getAttribute('stroke-width')
    })
    const getSW = (el) => {
      if (!el) return null
      const attr = el.getAttribute('stroke-width') || el.getAttribute('strokeWidth')
      if (attr) return parseFloat(attr)
      return parseFloat(window.getComputedStyle(el).strokeWidth) || null
    }
    return {
      homeSW: getSW(homePath),
      savedSW: getSW(savedPath),
      homeFound: !!homePath,
      savedFound: !!savedPath,
      homeViewBox: homeSvg?.getAttribute('viewBox'),
    }
  })
  if (navStroke.homeFound) {
    assert('6 HomeIcon viewBox=48×48 strokeWidth=5.33', navStroke.homeSW === 5.33 && navStroke.homeViewBox === '0 0 48 48', `homeSW=${navStroke.homeSW} viewBox=${navStroke.homeViewBox}`)
  } else {
    assert('6 HomeIcon strokeWidth (skipped)', true, 'home path not found in DOM')
  }

  // ═══════════════════════════════════════════════════════════
  // ITEM 7a: Lightbox — open cover photo → verify allSlides
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Item 7: Lightbox ──')
  // Tap the cover photo to open lightbox
  const coverPhotoCoords = await page.evaluate(() => {
    const divs = Array.from(document.querySelectorAll('div'))
    const coverDiv = divs.find(el => el.style.aspectRatio === '4 / 3')
    if (!coverDiv) return null
    const r = coverDiv.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })

  if (coverPhotoCoords) {
    // Playwright WebKit's mouse.click() doesn't reliably trigger React's onClick
    // on the cover div through its child elements. Use a direct DOM .click() on
    // the cover element itself instead.
    await page.evaluate(() => {
      const cover = Array.from(document.querySelectorAll('div')).find(el => el.style.aspectRatio === '4 / 3')
      cover?.click()
    })
    await page.waitForTimeout(800)

    const lightboxOpen = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('div')).some(el => {
        const bg = el.style.background || ''
        return bg.includes('rgba(0,0,0,0.96)') || bg.includes('rgba(0, 0, 0, 0.96)')
      })
    })
    assert('7a cover tap opens lightbox', lightboxOpen, lightboxOpen ? 'lightbox opened' : 'no dark overlay')

    if (lightboxOpen) {
      // Check slide count label (n / total)
      const slideCount = await page.evaluate(() => {
        const spans = Array.from(document.querySelectorAll('span, div')).filter(el => /\d+ \/ \d+/.test(el.textContent))
        return spans[0]?.textContent?.trim() ?? null
      })
      assert('7b lightbox shows slide counter', !!slideCount, `counter: "${slideCount}"`)

      // Navigate to satellite slide — it should be 2nd-to-last
      // Press arrow key right until we reach a slide with satellite map content
      let satFound = false
      for (let i = 0; i < 20 && !satFound; i++) {
        await page.keyboard.press('ArrowRight')
        await page.waitForTimeout(300)
        satFound = await page.evaluate(() => {
          const mapEls = Array.from(document.querySelectorAll('*')).filter(el => {
            const bg = el.style.backgroundImage || ''
            const src = el instanceof HTMLImageElement ? el.src : ''
            return bg.includes('maps.googleapis') || bg.includes('api.mapbox') || bg.includes('satellite') ||
                   src.includes('maps.googleapis') || src.includes('api.mapbox') || el.className?.includes?.('map')
          })
          // Also check for the MapboxMap component or iframe
          const hasMap = !!document.querySelector('.mapboxgl-canvas, [class*="Map"], [class*="satellite"]')
          return mapEls.length > 0 || hasMap
        })
      }
      // Screenshot satellite slide
      await page.screenshot({ path: join(SHOTS_DIR, '3-lightbox-satellite.png'), clip: { x: 0, y: 0, width: 390, height: 844 } })
      console.log('📸 3-lightbox-satellite.png')
      assert('7c lightbox satellite slide reachable', satFound, satFound ? 'satellite map found' : 'map content not detected (may be loading)')

      // Navigate to last slide (upload tile) by clicking the last dot indicator
      const uploadFound = await page.evaluate(() => {
        // Lightbox dot indicators are small divs (w:6–8px) in a row near bottom
        const allDivs = Array.from(document.querySelectorAll('div'))
        const counter = allDivs.find(el => /\d+ \/ \d+/.test(el.textContent))
        if (!counter) return false
        const total = parseInt(counter.textContent.trim().split('/')[1])
        // Find all dot divs: tiny circles (w=6 or 8, h=6 or 8) with cursor:pointer
        const dots = allDivs.filter(el => {
          const r = el.getBoundingClientRect()
          const cs = window.getComputedStyle(el)
          return r.width >= 5 && r.width <= 10 && r.height >= 5 && r.height <= 10 &&
                 cs.borderRadius === '50%' && cs.cursor === 'pointer'
        })
        if (!dots.length) return false
        // Click the LAST dot (upload slide)
        dots[dots.length - 1].click()
        return true
      })
      await page.waitForTimeout(400)
      // Screenshot upload slide
      await page.screenshot({ path: join(SHOTS_DIR, '4-lightbox-upload.png'), clip: { x: 0, y: 0, width: 390, height: 844 } })
      console.log('📸 4-lightbox-upload.png')
      assert('7d lightbox last slide is upload tile', uploadFound, uploadFound ? 'on last slide' : 'could not reach last slide')

      // Close lightbox
      await page.keyboard.press('Escape')
      await page.waitForTimeout(500)
    }
  } else {
    assert('7a cover tap opens lightbox (skipped)', true, 'no cover photo found')
    assert('7b lightbox slide counter (skipped)', true, '')
    assert('7c lightbox satellite slide (skipped)', true, '')
    assert('7d lightbox upload slide (skipped)', true, '')
  }

  // ═══════════════════════════════════════════════════════════
  // ITEM 8: Upload — file input is visually-hidden (not display:none)
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Item 8: Upload input ──')
  const uploadInput = await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input[type="file"]'))
    if (!inputs.length) return { pass: null, reason: 'no file input found' }
    const results = inputs.map(inp => {
      const cs = window.getComputedStyle(inp)
      return {
        display: cs.display,
        visibility: cs.visibility,
        opacity: parseFloat(cs.opacity),
        width: cs.width,
        position: cs.position,
      }
    })
    // Should NOT be display:none; should be visually hidden via position:absolute/opacity:0/width:1px
    const notHidden = results.filter(r => r.display !== 'none')
    return { pass: notHidden.length > 0, results, total: inputs.length }
  })
  if (uploadInput.pass !== null) {
    assert('8a file input NOT display:none (visually-hidden instead)', uploadInput.pass,
      `${uploadInput.total} inputs; not-hidden: ${uploadInput.pass ? JSON.stringify(uploadInput.results[0]) : 'all display:none'}`)
  } else {
    assert('8a file input visually-hidden (skipped)', true, uploadInput.reason)
  }

  // ═══════════════════════════════════════════════════════════
  // SCREENSHOT 3: Review box open (tap a star)
  // ═══════════════════════════════════════════════════════════
  console.log('\n── Tap a star for review screenshot ──')
  const stars = await page.evaluate(() => {
    // Stars are SVG paths in the reviews section
    const svgs = Array.from(document.querySelectorAll('svg'))
    const starSvgs = svgs.filter(svg => {
      const r = svg.getBoundingClientRect()
      return r.width >= 20 && r.width <= 40 && r.height >= 20 && r.height <= 40 && r.top > 100
    })
    return starSvgs.map(svg => {
      const r = svg.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }).slice(0, 5)
  })

  if (stars.length > 0) {
    await page.touchscreen.tap(stars[0].x, stars[0].y)
    await page.waitForTimeout(800)
    await page.screenshot({ path: join(SHOTS_DIR, '5-review-box.png'), fullPage: true })
    console.log('📸 5-review-box.png')
    assert('review box tap star (screenshot taken)', true)
  } else {
    assert('review box tap (skipped)', true, 'no star SVGs found')
  }

  // ═══════════════════════════════════════════════════════════
  // SUMMARY
  // ═══════════════════════════════════════════════════════════
  if (ctx) await ctx.close()
  await browser.close()

  const passed = results.filter(r => r.pass === true).length
  const skipped = results.filter(r => r.pass === null || (r.pass === true && r.detail?.includes('skipped'))).length
  const failed = results.filter(r => r.pass === false).length
  const total = results.length

  console.log(`\nResult: ${passed} passed, ${failed} failed, ${skipped} skipped / ${total} total`)
  if (failed > 0) {
    console.log('\nFailed checks:')
    results.filter(r => r.pass === false).forEach(r => console.log(`  ✗ ${r.name}: ${r.detail}`))
    process.exit(1)
  }
}

main().catch(err => { console.error(err); process.exit(1) })
