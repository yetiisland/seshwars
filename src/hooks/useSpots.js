import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { fetchAll } from '../lib/fetchAll'

// All columns needed by list/map/filter components. credit_name and
// credit_url are excluded — they're only shown in SpotDetail, which does
// its own full select('*') when it opens.
const INDEX_COLS = [
  'id', 'slug', 'title', 'type', 'photos', 'cover_crop',
  'bust_rating', 'lighting', 'features', 'description', 'is_multi_spot',
  'visibility', 'moderation_status', 'added_by',
  'latitude', 'longitude', 'address',
  'created_at',
].join(',')

const LS_SAVED_KEY = 'seshwars_saved_spots'
const STALE_MS = 30_000

// Module-level cache so spots survive an actual App unmount/remount (a hard
// page reload) — opening a spot no longer unmounts App (it renders on top
// instead, see App.jsx's spotMatch/SpotOverlay), but this still matters for
// a real refresh/reload.
let _cachedSpots = []
let _spotsReady = false
let _lastFetched = 0
let _lastFingerprint = ''

// Size (in KB) of the raw spots-table response from the most recent
// fetchSpots() — read by the ?perf=1 page-load readout (App.jsx/ListView.jsx)
// to track the initial spots payload as it grows toward "Phase 2" territory.
// Measured on spotsRes.data specifically (the wire download), not the
// merged/computed object below (avg_rating/report_count are computed
// client-side from separate review/report queries, not part of this
// download).
let _lastSpotsSizeKB = 0
export function getLastSpotsPayloadSizeKB() {
  return _lastSpotsSizeKB
}

function spotsFingerprint(arr) {
  return arr.map(s => `${s.id}:${s.created_at}:${s.report_count}`).join('|')
}

// useSpots() is called exactly once (App.jsx), but mergeSpotIntoCache/
// removeSpotFromCache are called from wherever a write happens (AddSpot,
// SpotDetail's edit/reject/delete) — plain module-variable reassignment
// there previously updated _cachedSpots but never told React about it, so
// every SpotCard kept rendering from the stale array it already had until
// something ELSE (a fresh fetchSpots() call) happened to run. This is the
// notify side of that: useSpots() subscribes its setSpots once, and every
// cache mutation below pushes the new array straight into it.
const listeners = new Set()
function notifyListeners() {
  listeners.forEach(fn => fn(_cachedSpots))
}

// Patches a single spot into the module-level cache so every mounted
// SpotCard (list, map, saved lists, profile) reflects a verified add/edit
// immediately, no reload needed. Preserves computed fields (avg_rating,
// report_count, ...) that aren't part of the raw `spots` row returned by
// an insert/update, by merging onto the existing entry rather than
// replacing it outright. A spot not yet in the cache (a brand new one,
// just inserted) is prepended instead, with those computed fields
// defaulted the same way fetchSpots() itself would for a spot with no
// reviews/reports yet.
// Other, unchanged rows keep their exact same object reference (the map
// callback's else-branch returns `s` itself), so SpotCard's React.memo
// only re-renders the one card whose props actually changed.
export function mergeSpotIntoCache(updatedSpot) {
  if (!updatedSpot?.id) return
  const idx = _cachedSpots.findIndex(s => s.id === updatedSpot.id)
  if (idx === -1) {
    _cachedSpots = [
      { avg_rating: null, rating_count: 0, report_count: 0, most_recent_report: null, most_recent_report_custom: null, ...updatedSpot },
      ..._cachedSpots,
    ]
  } else {
    _cachedSpots = _cachedSpots.map(s => (s.id === updatedSpot.id ? { ...s, ...updatedSpot } : s))
  }
  _lastFingerprint = spotsFingerprint(_cachedSpots)
  notifyListeners()
}

// Same idea as mergeSpotIntoCache, for a confirmed-successful delete: removes
// the spot from the module-level cache so every mounted SpotCard reflects
// its absence immediately, no reload needed.
export function removeSpotFromCache(spotId) {
  if (!spotId) return
  _cachedSpots = _cachedSpots.filter(s => s.id !== spotId)
  _lastFingerprint = spotsFingerprint(_cachedSpots)
  notifyListeners()
}

export function useSpots() {
  const [spots, setSpots] = useState(_cachedSpots)
  const [loading, setLoading] = useState(!_spotsReady)

  useEffect(() => {
    listeners.add(setSpots)
    return () => listeners.delete(setSpots)
  }, [])

  const fetchSpots = useCallback(async ({ force = false } = {}) => {
    // Skip if cache is fresh and not forced (prevents re-render on back navigation)
    if (!force && _spotsReady && Date.now() - _lastFetched < STALE_MS) return
    if (!_spotsReady) setLoading(true)
    _lastFetched = Date.now()
    const t0 = performance.now()
    let spotsData, reviewsData, reportsData
    try {
      ;[spotsData, reviewsData, reportsData] = await Promise.all([
        fetchAll(() => supabase.from('spots').select(INDEX_COLS).order('created_at', { ascending: false }).order('id')),
        fetchAll(() => supabase.from('spot_reviews').select('spot_id,rating').order('id')),
        fetchAll(() => supabase.from('spot_reports').select('spot_id,report_type,custom_text').order('created_at', { ascending: false }).order('id')),
      ])
    } catch (err) {
      // Paginated load failed — fall back to the original single-page load so
      // the app never shows 0 spots because of a pagination error.
      console.error('[spots] paginated load failed, falling back to single-page:', err.message)
      const [spotsRes, reviewsRes, reportsRes] = await Promise.all([
        supabase.from('spots').select('*').order('created_at', { ascending: false }),
        supabase.from('spot_reviews').select('spot_id,rating'),
        supabase.from('spot_reports').select('spot_id,report_type,custom_text').order('created_at', { ascending: false }),
      ])
      if (spotsRes.error || !spotsRes.data) {
        console.error('[spots] fallback also failed — keeping last good data:', spotsRes.error?.message)
        setLoading(false)
        return
      }
      spotsData = spotsRes.data
      reviewsData = reviewsRes.data || []
      reportsData = reportsRes.data || []
    }
    _lastSpotsSizeKB = Math.round(JSON.stringify(spotsData).length / 1024 * 10) / 10
    if (import.meta.env.DEV) {
      const ms = Math.round(performance.now() - t0)
      const pages = Math.ceil(spotsData.length / 1000)
      console.log(`[spots] ${spotsData.length} spots in ${ms}ms · ${pages} page${pages !== 1 ? 's' : ''} · ${_lastSpotsSizeKB}KB index payload`)
    }
    const rMap = {}
    for (const r of reviewsData) {
      if (!rMap[r.spot_id]) rMap[r.spot_id] = { sum: 0, count: 0 }
      rMap[r.spot_id].sum += r.rating
      rMap[r.spot_id].count++
    }
    const repMap = {}
    for (const r of reportsData) {
      if (!repMap[r.spot_id]) repMap[r.spot_id] = { count: 0, most_recent: r.report_type, most_recent_custom: r.custom_text }
      repMap[r.spot_id].count++
    }
    const merged = spotsData.map(s => {
      const r = rMap[s.id]
      const rep = repMap[s.id]
      return {
        ...s,
        avg_rating: r ? parseFloat((r.sum / r.count).toFixed(1)) : null,
        rating_count: r ? r.count : 0,
        report_count: rep?.count || 0,
        most_recent_report: rep?.most_recent || null,
        most_recent_report_custom: rep?.most_recent_custom || null,
      }
    })
    const fp = spotsFingerprint(merged)
    if (fp !== _lastFingerprint) {
      _lastFingerprint = fp
      _cachedSpots = merged
      _spotsReady = true
      setSpots(merged)
    } else {
      _spotsReady = true
    }
    setLoading(false)
  }, [])

  useEffect(() => { fetchSpots() }, [fetchSpots])

  return { spots, loading, refetch: () => fetchSpots({ force: true }) }
}

export function useSavedSpots(userId) {
  const [saved, setSaved] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(LS_SAVED_KEY) || '[]')
      return new Set(stored)
    } catch {
      return new Set()
    }
  })

  // Fetch ALL saved spot_ids for this user, regardless of list — used for icon state
  const refetchSaved = useCallback(async () => {
    if (!userId) return
    const { data, error } = await supabase
      .from('saved_spots')
      .select('spot_id')
      .eq('user_id', userId)
    if (!error && data) setSaved(new Set(data.map(d => d.spot_id)))
  }, [userId])

  useEffect(() => {
    if (userId) {
      refetchSaved()
    } else {
      try {
        const stored = JSON.parse(localStorage.getItem(LS_SAVED_KEY) || '[]')
        setSaved(new Set(stored))
      } catch {
        setSaved(new Set())
      }
    }
  }, [userId, refetchSaved])

  // This hook's single instance lives at the App root for the app's whole
  // lifetime (unlike SavedView's list cache, which only exists while that
  // tab is mounted), so there's no "next mount" to defer to — a save or
  // removal from any tab, including SaveToListModal's favorites toggle,
  // can just refetch directly and immediately.
  useEffect(() => {
    if (!userId) return
    window.addEventListener('seshwars:lists-changed', refetchSaved)
    return () => window.removeEventListener('seshwars:lists-changed', refetchSaved)
  }, [userId, refetchSaved])

  return { saved, refetchSaved }
}

export function useHiddenSpots(userId) {
  const [hiddenIds, setHiddenIds] = useState(new Set())

  const refetchHidden = useCallback(async () => {
    if (!userId) { setHiddenIds(new Set()); return }
    const { data } = await supabase.from('hidden_spots').select('spot_id').eq('user_id', userId)
    if (data) setHiddenIds(new Set(data.map(d => d.spot_id)))
  }, [userId])

  useEffect(() => { refetchHidden() }, [refetchHidden])

  // Single source of truth for hide/unhide — every caller (map peek card,
  // list card, Hidden Spots page) goes through these so hiddenIds updates
  // once and every consumer re-renders from it, no refetch/reload needed.
  // A blocked RLS write returns { data: [], error: null } and would look
  // like success if we trusted `error` alone — chain .select() and require
  // a non-empty result before touching local state.
  const hideSpot = useCallback(async (spotId) => {
    if (!userId) return { error: new Error('Not signed in') }
    const { data, error } = await supabase
      .from('hidden_spots')
      .insert({ user_id: userId, spot_id: spotId })
      .select()
    if (error) return { error }
    if (!data || data.length === 0) return { error: new Error('Hide was not applied') }
    setHiddenIds(prev => new Set(prev).add(spotId))
    return { error: null }
  }, [userId])

  const unhideSpot = useCallback(async (spotId) => {
    if (!userId) return { error: new Error('Not signed in') }
    const { data, error } = await supabase
      .from('hidden_spots')
      .delete()
      .eq('user_id', userId)
      .eq('spot_id', spotId)
      .select()
    if (error) return { error }
    if (!data || data.length === 0) return { error: new Error('Unhide was not applied') }
    setHiddenIds(prev => {
      const next = new Set(prev)
      next.delete(spotId)
      return next
    })
    return { error: null }
  }, [userId])

  return { hiddenIds, refetchHidden, hideSpot, unhideSpot }
}
