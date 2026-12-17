/**
 * Shared skatepark title normalization.
 * Used by all import scripts and the normalize-skatepark-titles bulk updater.
 */

/**
 * Decode HTML entities, strip hyphens/dashes, collapse spaces, Title Case.
 * This is the base clean-up for raw scraped strings.
 */
function titleCaseWord(w) {
  const idx = w.search(/[a-zA-Z]/)
  if (idx === -1) return w.toLowerCase()
  return w.slice(0, idx) + w[idx].toUpperCase() + w.slice(idx + 1).toLowerCase()
}

export function normalizeTitle(raw) {
  return raw
    .replace(/&#8211;|&#x2013;|&ndash;/gi, ' ')
    .replace(/&#8212;|&#x2014;|&mdash;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s*[-–—]\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(titleCaseWord)
    .join(' ')
}

/**
 * Apply 8-rule normalization to produce a title ending in "Skatepark".
 * Input should already be reasonably clean (no HTML entities, Title Cased is fine).
 *
 * Rules applied in order:
 *  1. Replace / & + with space; remove hyphens/dashes
 *  2. Strip trailing pump track / bike park phrases
 *  3. Replace skate-variant phrases with "Skatepark"
 *  4. If "Skatepark" appears not at end → move it to end
 *  5. If ends in bare "Park" (not "Skatepark") → replace with "Skatepark"
 *  6. If still doesn't end in "Skatepark" → append " Skatepark"
 *  7. If "Skatepark" appears more than once → keep only the last
 *  8. Collapse extra spaces, then Title Case
 */
export function skateparkTitle(title) {
  let t = title

  // Rule 1: separators → space
  t = t
    .replace(/[/&+]/g, ' ')
    .replace(/\s*[-–—]\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()

  // Rule 2: strip trailing bike/pump track phrases (after & was replaced with space)
  t = t.replace(/\s+(and\s+)?bike\s+pump\s+track\s*$/i, '')
  t = t.replace(/\s+bike\s+pump\s+track\s*$/i, '')
  t = t.replace(/\s+pump\s+track\s*$/i, '')
  t = t.replace(/\s+(and\s+)?bike\s+park\s*$/i, '')
  t = t.replace(/\s{2,}/g, ' ').trim()

  // Rule 3: skate-variant phrases → "Skatepark"
  t = t.replace(/\bskateboard\s+park\b/gi, 'Skatepark')
  t = t.replace(/\bskate\s+park\b/gi, 'Skatepark')
  t = t.replace(/\bskate\s+plaza\b/gi, 'Skatepark')
  t = t.replace(/\bskate\s+court\b/gi, 'Skatepark')
  t = t.replace(/\bskate\s+spot\b/gi, 'Skatepark')
  t = t.replace(/\bskate\s+area\b/gi, 'Skatepark')
  t = t.replace(/\bskate\s+bowl\b/gi, 'Skatepark')

  // Rule 4: "Skatepark" present but not at end → remove and re-append
  if (/\bskatepark\b/i.test(t) && !/\bskatepark\s*$/i.test(t)) {
    t = t.replace(/\bskatepark\b/gi, '').replace(/\s{2,}/g, ' ').trim()
    t = t + ' Skatepark'
  }

  // Rule 5: ends in bare "Park" (not "Skatepark") → replace with "Skatepark"
  t = t.replace(/\bpark\s*$/i, 'Skatepark')

  // Rule 6: doesn't end in "Skatepark" → append
  if (!/\bskatepark\s*$/i.test(t)) {
    t = t + ' Skatepark'
  }

  // Rule 7: more than one "Skatepark" → keep only last
  const count = (t.match(/\bskatepark\b/gi) || []).length
  if (count > 1) {
    t = t.replace(/\bskatepark\b/gi, '').replace(/\s{2,}/g, ' ').trim()
    t = t + ' Skatepark'
  }

  // Rule 8: collapse spaces + Title Case
  return t
    .replace(/\s{2,}/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(titleCaseWord)
    .join(' ')
}

/**
 * Produce a final Skatepark title from a raw scraped name + city fallback.
 * Decodes entities, then applies all 8 skateparkTitle rules.
 * Falls back to "{City} Skatepark" when the meaningful core is too short.
 */
export function titleForSpot(rawName, city) {
  const decoded = normalizeTitle(rawName)
  const core = decoded.toLowerCase()
    .replace(/\bskate\s+park\b/g, '').replace(/\bskatepark\b/g, '')
    .replace(/\bpark\b/g, '').replace(/\bthe\b/g, '').replace(/\bsk8\b/g, '')
    .replace(/[^a-z0-9]/g, '').trim()
  if (!core || core.length < 2) return skateparkTitle(`${city} Skatepark`)
  return skateparkTitle(decoded)
}
