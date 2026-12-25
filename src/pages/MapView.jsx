import { useState, useCallback, useEffect, useRef, useMemo, memo } from 'react'
import Map, { Marker, NavigationControl, Source, Layer } from 'react-map-gl'
import Navbar from '../components/Navbar'
import FiltersModal from '../components/FiltersModal'
import SpotCard from '../components/SpotCard'
import { SHOP_STYLE } from '../lib/spotFields'
import { LAYERS } from '../lib/layers'
import { PIN_ANCHOR } from '../lib/pinConfig'
import SatelliteToggle from '../components/SatelliteToggle'
import { supabase } from '../lib/supabase'
import { isPreviewOn } from '../lib/featureFlags'

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN
const FALLBACK = { longitude: -104.9903, latitude: 39.7392, zoom: 13 }

// Module-level — persists map center/zoom across unmount/remount (back navigation)
let _savedViewState = null
const STYLE_CUSTOM = 'mapbox://styles/mapbox/streets-v12'
const STYLE_LIGHT = 'mapbox://styles/mapbox/streets-v12'
const STYLE_SAT = 'mapbox://styles/mapbox/satellite-streets-v12'

const normalizeType = (t) => (t === 'Park' ? 'Skatepark' : t)

const CLOSED_REPORTS = new Set(['No Longer Skateable', 'Spot Destroyed', "Spot Doesn't Exist", 'No Longer Exists', 'Skate Stopped'])

export function getSpotPinColors(spot) {
  const report = spot.most_recent_report
  const active = report && report !== 'Skateable Again' ? report : null
  if (CLOSED_REPORTS.has(active)) return { fill: '#C8CAD4', stroke: '#6a6c7a' }
  if (active) return { fill: '#f5c518', stroke: '#000000' }
  const type = spot.type === 'Park' ? 'Skatepark' : spot.type
  if (type === 'Skate Shop') return { fill: SHOP_STYLE.bg, stroke: '#FFFFFF' }
  if (type === 'Skatepark') return { fill: '#FFFFFF', stroke: '#d4785a' }
  return { fill: '#d4785a', stroke: '#FFFFFF' }
}

// Pixel-identical rasterized version of the unselected SpotPin SVG below,
// registered once per unique (fill,stroke) combo as a Mapbox GL icon image
// so hundreds of spots can render as a single native symbol layer instead
// of one React <Marker> DOM node each (see MapView's pinVariants/
// ensurePinIcons). Selected/highlighted pins scale up via data-driven
// icon-size on the same layer — no separate Marker needed.
const PIN_VIEWBOX_W = 20
const PIN_VIEWBOX_H = 24
const PIN_DISPLAY_H = 28 // matches SpotPin's unselected `size`
const PIN_SHARPNESS = 3 // retina-sharp raster at normal map zoom
const PIN_PATH = 'M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z'
// Padding (viewBox units, same scale as PIN_VIEWBOX_W/H) around the pin's
// own path so its 1.5px stroke and drop shadow (blur 6, offset-y 2) never
// get cut off at the canvas edge — the path itself already runs edge to
// edge of the old, unpadded canvas. Bottom gets extra since the shadow is
// offset downward; the layer's icon-offset below shifts the anchor back
// up by exactly this much so the pin still points at its true coordinate.
const PIN_PAD_X = 8
const PIN_PAD_TOP = 8
const PIN_PAD_BOTTOM = 10
// "Icon pixels" (Mapbox's logical, post-pixelRatio unit) per viewBox unit —
// PIN_SHARPNESS cancels out against the matching pixelRatio passed to
// map.addImage, leaving just the display-to-viewBox scale.
const PIN_LOGICAL_SCALE = PIN_DISPLAY_H / PIN_VIEWBOX_H
// Selected pin is 36 px tall; unselected is 28 px. icon-offset scales by
// icon-size automatically, so the tip stays at the coordinate at both sizes.
const PIN_SELECTED_SCALE = 36 / 28

function pinVariantId(fill, stroke) {
  return `pin_${fill.replace('#', '')}_${stroke.replace('#', '')}`
}

function makePinIconData(fill, stroke) {
  const scale = PIN_LOGICAL_SCALE * PIN_SHARPNESS
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((PIN_VIEWBOX_W + PIN_PAD_X * 2) * scale)
  canvas.height = Math.round((PIN_VIEWBOX_H + PIN_PAD_TOP + PIN_PAD_BOTTOM) * scale)
  const ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)
  ctx.translate(PIN_PAD_X, PIN_PAD_TOP)
  const body = new Path2D(PIN_PATH)
  ctx.shadowColor = 'rgba(0,0,0,0.45)'
  ctx.shadowBlur = 6
  ctx.shadowOffsetY = 2
  ctx.fillStyle = fill
  ctx.fill(body)
  ctx.shadowColor = 'transparent' // avoid doubling the shadow on the stroke/dot pass
  ctx.lineWidth = 1.5
  ctx.strokeStyle = stroke
  ctx.stroke(body)
  ctx.fillStyle = stroke
  ctx.beginPath()
  ctx.arc(10, 10, 4, 0, Math.PI * 2)
  ctx.fill()
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

export function SpotPin({ fill, stroke, selected = false }) {
  const size = selected ? 36 : 28
  const strokeW = selected ? 2.5 : 1.5
  const shadow = selected
    ? 'drop-shadow(0 0 8px rgba(0,0,0,0.55)) drop-shadow(0 2px 6px rgba(0,0,0,0.45))'
    : 'drop-shadow(0 2px 6px rgba(0,0,0,0.45))'
  return (
    <svg width={size * 0.83} height={size} viewBox="0 0 20 24" fill="none" style={{ filter: shadow, display: 'block', overflow: 'visible' }}>
      <path d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z" fill={fill} stroke={stroke} strokeWidth={strokeW} />
      <circle cx="10" cy="10" r="4" fill={stroke} />
    </svg>
  )
}

function UserLocationDot({ heading }) {
  const hasHeading = heading !== null && heading !== undefined && !isNaN(heading)
  return (
    <div style={{ position: 'relative', width: 20, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="user-loc-pulse" style={{ position: 'absolute', width: 36, height: 36, borderRadius: '50%', background: 'rgba(61,186,110,0.15)', border: '1.5px solid rgba(61,186,110,0.35)', pointerEvents: 'none' }} />
      {hasHeading && (
        <svg width="48" height="48" viewBox="0 0 48 48" style={{ position: 'absolute', transform: `rotate(${heading}deg)`, transition: 'transform 0.4s ease', pointerEvents: 'none' }}>
          <path d="M24 24 L19 4 L24 9 L29 4 Z" fill="rgba(61,186,110,0.55)" />
        </svg>
      )}
      <div style={{ width: 16, height: 16, borderRadius: '50%', background: '#3dba6e', border: '2.5px solid #fff', boxShadow: '0 1px 6px rgba(0,0,0,0.35)', position: 'relative', zIndex: LAYERS.PAGE_CONTENT + 2, flexShrink: 0 }} />
    </div>
  )
}

const clusterCircleLayer = {
  id: 'clusters',
  type: 'circle',
  source: 'spots',
  filter: ['has', 'point_count'],
  paint: {
    'circle-color': '#d4785a',
    'circle-radius': ['step', ['get', 'point_count'], 18, 10, 22, 50, 26],
    'circle-stroke-width': 2.5,
    'circle-stroke-color': '#ffffff',
  },
}

const clusterCountLayer = {
  id: 'cluster-count',
  type: 'symbol',
  source: 'spots',
  filter: ['has', 'point_count'],
  layout: {
    'text-field': '{point_count_abbreviated}',
    'text-font': ['DIN Offc Pro Medium', 'Arial Unicode MS Bold'],
    'text-size': 13,
    // The bubble itself (clusterCircleLayer, a circle layer) can never be
    // collision-hidden — only this text label can, since it's a symbol
    // layer. Force it to always render so a cluster never shows an empty
    // bubble with no count.
    'text-allow-overlap': true,
    'text-ignore-placement': true,
  },
  paint: { 'text-color': '#ffffff' },
}

// All unclustered spots render on this single symbol layer.
// Selected/highlighted pins scale up via data-driven icon-size; because
// icon-offset also scales with icon-size, the tip stays exactly at the
// coordinate at every scale — no Marker race condition, no duplicate pin.
function spotPinsLayer(selectedId, highlightedId) {
  let iconSize = 1
  if (selectedId != null && highlightedId != null) {
    iconSize = ['case',
      ['==', ['get', 'id'], selectedId], PIN_SELECTED_SCALE,
      ['==', ['get', 'id'], highlightedId], PIN_SELECTED_SCALE,
      1,
    ]
  } else if (selectedId != null) {
    iconSize = ['case', ['==', ['get', 'id'], selectedId], PIN_SELECTED_SCALE, 1]
  } else if (highlightedId != null) {
    iconSize = ['case', ['==', ['get', 'id'], highlightedId], PIN_SELECTED_SCALE, 1]
  }
  return {
    id: 'spot-pins',
    type: 'symbol',
    source: 'spots',
    filter: ['!', ['has', 'point_count']],
    layout: {
      'icon-image': ['get', 'pinVariant'],
      'icon-size': iconSize,
      'icon-anchor': PIN_ANCHOR,
      // The canvas has PIN_PAD_BOTTOM units of padding below the pin tip.
      // Positive y shifts the icon downward in screen space, moving the
      // padded bottom edge down so the tip lands on the coordinate.
      // icon-offset scales with icon-size, so the tip stays at the
      // coordinate at both unselected (1×) and selected (PIN_SELECTED_SCALE×).
      'icon-offset': [0, PIN_PAD_BOTTOM * PIN_LOGICAL_SCALE],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  }
}

function MapView({ spots, saved, onSavePress, onSpotClick, onAddSpot, userLocation, showNav = true, showFilterChips = true, showSatelliteToggle = true, showPeekCard = true, externalFilters, filters: propFilters, onFiltersChange, distance: propDistance, onDistanceChange, sortMode, onSortModeChange, searchLocation, onClearSearch, highlightedSpotId, onSearch, searchOverlay, fitOnMount = false, onHidePress, isActive = true }) {
  const [localFilters, setLocalFilters] = useState(['All'])
  const [selected, setSelected] = useState(null)
  const [viewState, setViewState] = useState(_savedViewState ?? FALLBACK)
  const [satellite, setSatellite] = useState(false)
  const [baseStyle, setBaseStyle] = useState(STYLE_CUSTOM)
  const [mapReady, setMapReady] = useState(false)
  const [fitDone, setFitDone] = useState(false)
  const [isDesktop, setIsDesktop] = useState(window.innerWidth >= 769)
  // Skip auto-centering on userLocation if we already have a saved position
  const initializedRef = useRef(!!_savedViewState)
  const mapRef = useRef()
  const regionFitRef = useRef(null)
  const peekCardRef = useRef(null)
  const mobilePeekPadding = useRef(280)

  // [FLAG] Bbox loading — accumulates spots as map pans/zooms
  const bboxCacheRef = useRef({}) // spotId -> spot
  const [bboxGeneration, setBboxGeneration] = useState(0)
  const bboxDebounceRef = useRef(null)

  useEffect(() => {
    const handler = () => setIsDesktop(window.innerWidth >= 769)
    window.addEventListener('resize', handler)
    return () => window.removeEventListener('resize', handler)
  }, [])

  useEffect(() => {
    if (userLocation && !initializedRef.current) {
      initializedRef.current = true
      setViewState(v => ({ ...v, longitude: userLocation.longitude, latitude: userLocation.latitude }))
    }
  }, [userLocation])

  // When the map becomes visible after display:none, the canvas has 0x0 dimensions.
  // resize() tells Mapbox to re-measure the container and repaint correctly.
  useEffect(() => {
    if (!isActive) return
    const t = setTimeout(() => { mapRef.current?.getMap()?.resize() }, 0)
    return () => clearTimeout(t)
  }, [isActive])

  // Track peek card height to dynamically adjust map padding so the selected
  // pin always sits the same visual distance above the card top regardless of
  // how tall the card is (description vs no-description spots differ ~40px).
  useEffect(() => {
    if (!selected || isDesktop) return
    const el = peekCardRef.current
    if (!el) return
    const updatePadding = () => {
      const wrapperH = el.offsetHeight
      const canvasH = mapRef.current?.getMap()?.getContainer()?.offsetHeight || 688
      // Derived from: pinY = (canvasH - P) / 2, cardTop = canvasH - wrapperH,
      // desiredGap G = 116 → P = -canvasH + 222 + 2*wrapperH + 2*G
      const P = Math.max(wrapperH + 80, Math.round(-canvasH + 222 + 2 * wrapperH + 232))
      if (Math.abs(P - mobilePeekPadding.current) > 2) {
        mobilePeekPadding.current = P
        mapRef.current?.getMap()?.easeTo({ padding: { top: 60, bottom: P, left: 0, right: 0 }, duration: 200 })
      }
    }
    updatePadding()
    const observer = new ResizeObserver(updatePadding)
    observer.observe(el)
    return () => observer.disconnect()
  }, [selected, isDesktop])

  // The location chip appearing/disappearing can change the map container's
  // rendered size. Mapbox caches container dimensions and won't notice on
  // its own, so force a re-measure whenever chip visibility changes.
  const hasLocationChip = showFilterChips && !!searchLocation
  useEffect(() => {
    mapRef.current?.getMap()?.resize()
  }, [hasLocationChip])

  useEffect(() => {
    if (!searchLocation) return
    if (searchLocation.isRegion) return // handled by fitBounds effect below
    setViewState(v => ({ ...v, longitude: searchLocation.longitude, latitude: searchLocation.latitude, zoom: 10 }))
  }, [searchLocation])

  useEffect(() => {
    if (!searchLocation?.isRegion) return
    // Only auto-fit once per unique region name. Manual zoom/pan after that is permanent.
    if (regionFitRef.current === searchLocation.name) return
    regionFitRef.current = searchLocation.name
    // A new region search must never be re-centered from a stale saved
    // camera — discard it now so an unmount/remount racing the fit below
    // can't restore the pre-search view instead of the region.
    _savedViewState = null

    let cancelled = false
    let timeoutId
    let attempts = 0

    function applyFit() {
      if (cancelled) return
      const map = mapRef.current?.getMap()
      // On mobile, search runs through a full-screen overlay that unmounts
      // the <Map> entirely (searchOverlay replaces it in MapView's JSX), so
      // every mobile region search remounts a brand-new mapboxgl.Map and
      // mapRef.current briefly doesn't exist yet. The container can also be
      // 0x0 for a beat right after mount, before the overlay has fully
      // closed and layout has settled. Retry on a short timeout (not rAF —
      // rAF callbacks don't reliably fire in this runtime) until both are
      // ready, instead of fitting against a zero-size container or falling
      // straight to the no-map fallback.
      const containerReady = map && map.getContainer().clientWidth > 0 && map.getContainer().clientHeight > 0
      if (!containerReady && attempts < 20) {
        attempts++
        timeoutId = setTimeout(applyFit, 50)
        return
      }
      // Fit to the geocoder's own region bbox — the actual state/province/
      // country boundary — and nothing else. No spot coordinates, no rendered
      // or clustered map features, no results cap: the number of spots in the
      // region has zero effect on this. Only fall back to centering on the
      // result's own coordinates when a region result has no bbox at all
      // (uncommon, but some place types don't carry one).
      if (searchLocation.bbox) {
        const bounds = [[searchLocation.bbox[0], searchLocation.bbox[1]], [searchLocation.bbox[2], searchLocation.bbox[3]]]
        if (map) {
          // No peek card is open during a region search, so top/left/right
          // padding is a plain 40. Bottom stays larger — measured live via
          // getBoundingClientRect, the LIST/MAP toggle pill sits ~162.5px
          // above the viewport bottom on desktop (a comparable ~141-151px on
          // mobile) regardless of the peek card, and it's an overlay that
          // doesn't shrink the map's own container. A flat 40 bottom was
          // verified (via map.project on the fitted bbox) to place a tall
          // region's southern edge behind that toggle/nav chrome — e.g.
          // Florida's south tip landed under the bottom nav bar entirely.
          // Resize first (the location chip above may have just changed the
          // container's rendered size, or this may be a freshly remounted
          // mobile map that has never been measured) — resize()
          // re-measures synchronously, so fitBounds right after it already
          // sees the current container. This deliberately does NOT wait for
          // mapReady: fitBounds only needs a measured transform, not a
          // fully loaded style — verified live, fitBounds moves the camera
          // correctly even while map.loaded() is still false. mapReady
          // requires the entire base style + all its tiles to finish
          // loading, which on a freshly remounted mobile map can take a
          // long time (or stall) and would block the fit the whole while.
          // (Deferring fitBounds to requestAnimationFrame was tried and
          // dropped: rAF callbacks don't reliably fire here, which made the
          // fit silently never happen on some searches.)
          map.resize()
          map.fitBounds(bounds, { padding: { top: 40, bottom: 170, left: 40, right: 40 }, duration: 600 })
        } else {
          setViewState(v => ({ ...v, longitude: (bounds[0][0] + bounds[1][0]) / 2, latitude: (bounds[0][1] + bounds[1][1]) / 2, zoom: 6 }))
        }
      } else {
        setViewState(v => ({ ...v, longitude: searchLocation.longitude, latitude: searchLocation.latitude, zoom: 10 }))
      }
    }

    applyFit()
    return () => { cancelled = true; clearTimeout(timeoutId) }
  }, [searchLocation?.isRegion, searchLocation?.name])

  useEffect(() => {
    // Clear the fitted-region guard whenever searchLocation changes so a new
    // search always triggers an auto-fit, even if the name happens to repeat.
    if (!searchLocation) regionFitRef.current = null
  }, [searchLocation])

  useEffect(() => {
    if (!fitOnMount || fitDone || !mapReady) return
    const coords = spots.filter(s => s.latitude && s.longitude)
    if (coords.length === 0) return
    if (coords.length === 1) {
      setViewState(v => ({ ...v, longitude: coords[0].longitude, latitude: coords[0].latitude, zoom: 14 }))
      setFitDone(true)
      return
    }
    const lngs = coords.map(s => s.longitude)
    const lats = coords.map(s => s.latitude)
    const bounds = [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]]
    const map = mapRef.current?.getMap()
    if (map) {
      map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 })
    } else {
      setViewState(v => ({ ...v, longitude: (bounds[0][0] + bounds[1][0]) / 2, latitude: (bounds[0][1] + bounds[1][1]) / 2, zoom: 11 }))
    }
    setFitDone(true)
  }, [fitOnMount, fitDone, mapReady, spots])

  const activeFilters = propFilters ?? externalFilters ?? localFilters
  const handleFiltersChange = (next) => {
    setLocalFilters(next)
    onFiltersChange?.(next)
  }
  const handleDistanceChange = (d) => { onDistanceChange?.(d) }

  // [FLAG] Merge bbox-loaded spots with the globally loaded set.
  // bbox cache only has public+approved spots; the global `spots` prop may
  // include the user's own private/unlisted spots — global takes precedence.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const effectiveSpots = useMemo(() => {
    if (!isPreviewOn()) return spots
    const m = {}
    for (const s of spots) m[s.id] = s
    for (const s of Object.values(bboxCacheRef.current)) {
      if (!m[s.id]) m[s.id] = s
    }
    return Object.values(m)
  }, [spots, bboxGeneration])

  const filtered = effectiveSpots.filter(s => {
    if (activeFilters.includes('All') || activeFilters.length === 0) return true
    const _TYPES = new Set(['Street', 'DIY', 'Skatepark', 'Skate Shop'])
    const _BUSTS = new Set(['No Bust', 'Medium Bust', 'Bust', 'Weekends Only', 'Weekdays Only'])
    const _LIGHTING = new Set(['Lights', 'No Lights'])
    const selTypes = activeFilters.filter(f => _TYPES.has(f))
    const selBusts = activeFilters.filter(f => _BUSTS.has(f))
    const selLighting = activeFilters.filter(f => _LIGHTING.has(f))
    const selFeats = activeFilters.filter(f => !_TYPES.has(f) && !_BUSTS.has(f) && !_LIGHTING.has(f) && f !== 'All')
    if (selTypes.length > 0 && !selTypes.some(t => normalizeType(s.type) === normalizeType(t))) return false
    if (selFeats.length > 0 && !selFeats.some(f => (s.features || []).map(x => x.toLowerCase()).includes(f.toLowerCase()))) return false
    if (selBusts.length > 0 && !selBusts.includes(s.bust_rating)) return false
    if (selLighting.length > 0 && !selLighting.includes(s.lighting)) return false
    return true
  })

  // `selected` is local UI state pointing at a spot for the peek card — it has
  // no automatic link to the pins actually on the map. If the selected spot
  // drops out of `filtered` (hidden, filtered out by type/feature/bust/
  // lighting, moderation change, etc.) this closes the peek card immediately
  // instead of leaving it stuck showing a spot whose pin is already gone.
  // Reads off `filtered`, which is itself derived from the shared `spots`
  // prop plus the shared filter state — no separate refetch.
  useEffect(() => {
    if (selected && !filtered.some(s => s.id === selected.id)) {
      setSelected(null)
    }
  }, [filtered, selected])

  // Plain objects, not `Map` (react-map-gl's default export shadows the
  // global Map constructor in this file's scope).
  const spotsById = useMemo(() => {
    const m = {}
    for (const s of filtered) m[String(s.id)] = s
    return m
  }, [filtered])

  // One Mapbox icon image per unique (fill,stroke) combo actually in use —
  // typically ~5 (default/skatepark/shop/reported/closed), never one per spot.
  const pinVariants = useMemo(() => {
    const m = {}
    for (const s of filtered) {
      const { fill, stroke } = getSpotPinColors(s)
      const id = pinVariantId(fill, stroke)
      if (!m[id]) m[id] = { fill, stroke }
    }
    return m
  }, [filtered])

  const geojson = useMemo(() => ({
    type: 'FeatureCollection',
    features: filtered
      .filter(s => s.latitude && s.longitude)
      .map(s => {
        const { fill, stroke } = getSpotPinColors(s)
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [s.longitude, s.latitude] },
          properties: { id: String(s.id), saved: saved.has(s.id) ? 1 : 0, pinVariant: pinVariantId(fill, stroke) },
        }
      }),
  }), [filtered, saved])

  // Registers any pin icon variant not already on the current style — called
  // after load and after every idle (idle also fires post style-reload, e.g.
  // the satellite toggle, which wipes all custom images and needs them back).
  const ensurePinIcons = useCallback((map) => {
    for (const id of Object.keys(pinVariants)) {
      if (!map.hasImage(id)) {
        const { fill, stroke } = pinVariants[id]
        // makePinIconData rasterizes at PIN_SHARPNESS× for a retina-sharp
        // image, but without a matching pixelRatio here Mapbox treats the
        // raw canvas pixel dimensions as the icon's logical display size —
        // rendering it PIN_SHARPNESS× (3×) too large instead of scaling it
        // back down to the intended display size.
        map.addImage(id, makePinIconData(fill, stroke), { pixelRatio: PIN_SHARPNESS })
      }
    }
  }, [pinVariants])

  const updateUnclusteredIds = useCallback(() => {
    if (!mapRef.current) return
    const map = mapRef.current.getMap()
    if (!map.isStyleLoaded()) return
    // Hide POI / transit labels — keep place names and road labels only
    const style = map.getStyle()
    if (style) {
      style.layers.forEach(layer => {
        const sl = layer['source-layer']
        if (sl === 'poi_label' || sl === 'transit_stop_label') {
          try { map.setLayoutProperty(layer.id, 'visibility', 'none') } catch {}
        }
      })
    }
    ensurePinIcons(map)
    setMapReady(true)
  }, [ensurePinIcons])

  // Covers a variant appearing after the initial load (e.g. spots data
  // changes, revealing a new report-status color) without waiting for the
  // next idle event.
  useEffect(() => {
    const map = mapRef.current?.getMap()
    if (map && map.isStyleLoaded()) ensurePinIcons(map)
  }, [ensurePinIcons])

  // Mapbox GL JS v3+ defaults to the 'globe' projection and auto-switches
  // between globe/mercator by zoom level — force mercator permanently. The
  // constructor's projection option only sets the initial value; a style's
  // own projection (or any later setStyle/style reload — satellite toggle,
  // the onError fallback below) can override it, so re-apply on every
  // 'style.load' too. Attached inside onLoad (not a ref-polling effect) so
  // there's no race with when mapRef.current becomes available.
  const fetchBboxSpots = useCallback(async () => {
    if (!isPreviewOn()) return
    const map = mapRef.current?.getMap()
    if (!map) return
    const bounds = map.getBounds()
    const t0 = performance.now()
    const { data, error } = await supabase.rpc('spots_in_bbox', {
      lat_min: bounds.getSouth(),
      lat_max: bounds.getNorth(),
      lng_min: bounds.getWest(),
      lng_max: bounds.getEast(),
    })
    if (error) {
      if (error.code !== '42P01' && !error.message?.includes('does not exist')) {
        console.error('[bbox] RPC error:', error)
      }
      return
    }
    if (!data?.length) return
    let added = 0
    for (const s of data) {
      if (!bboxCacheRef.current[s.id]) { bboxCacheRef.current[s.id] = s; added++ }
    }
    if (import.meta.env.DEV) {
      const ms = Math.round(performance.now() - t0)
      const kb = Math.round(JSON.stringify(data).length / 1024 * 10) / 10
      console.log(`[bbox] ${data.length} spots in ${ms}ms · ${kb}KB · ${added} new in view`)
    }
    if (added > 0) setBboxGeneration(g => g + 1)
  }, [])

  const handleMapMoveEnd = useCallback(() => {
    clearTimeout(bboxDebounceRef.current)
    bboxDebounceRef.current = setTimeout(fetchBboxSpots, 500)
  }, [fetchBboxSpots])

  const handleMapLoad = useCallback((e) => {
    const map = e.target
    map.setProjection('mercator')
    map.on('style.load', () => map.setProjection('mercator'))
    updateUnclusteredIds()
    // Initial bbox load when map first becomes ready
    if (isPreviewOn()) setTimeout(fetchBboxSpots, 100)
  }, [updateUnclusteredIds, fetchBboxSpots])

  const handlePinClick = useCallback((spot) => {
    if (!showPeekCard) {
      onSpotClick(spot)
      setViewState(v => ({ ...v, longitude: spot.longitude, latitude: spot.latitude, zoom: 15 }))
      return
    }
    if (selected?.id === spot.id) { setSelected(null); return }
    setSelected(spot)
    const map = mapRef.current?.getMap()
    if (map) {
      map.flyTo({
        center: [spot.longitude, spot.latitude],
        zoom: Math.max(mapRef.current?.getMap().getZoom() || 14, 14),
        padding: { top: 60, bottom: isDesktop ? 336 : mobilePeekPadding.current, left: 0, right: 0 },
        duration: 400,
        essential: true,
      })
    } else {
      setViewState(v => ({ ...v, longitude: spot.longitude, latitude: spot.latitude, zoom: 15 }))
    }
  }, [selected, showPeekCard, onSpotClick])

  const handleMapClick = useCallback((e) => {
    if (e.features?.length > 0) {
      const feature = e.features[0]
      if (feature.properties?.cluster_id != null) {
        const map = mapRef.current.getMap()
        // getClusterExpansionZoom is callback-based, not Promise-based — calling
        // .then() on it throws (it returns `this`), which silently killed every
        // cluster click.
        map.getSource('spots').getClusterExpansionZoom(feature.properties.cluster_id, (err, zoom) => {
          if (err) return
          map.easeTo({
            center: [feature.geometry.coordinates[0], feature.geometry.coordinates[1]],
            zoom,
            duration: 500,
          })
        })
        return
      }
      if (feature.properties?.id != null) {
        const spot = spotsById[String(feature.properties.id)]
        if (spot) { handlePinClick(spot); return }
      }
    }
    setSelected(null)
  }, [spotsById, handlePinClick])

  const handleClusterMouseEnter = useCallback(() => {
    const map = mapRef.current?.getMap()
    if (map) map.getCanvas().style.cursor = 'pointer'
  }, [])

  const handleClusterMouseLeave = useCallback(() => {
    const map = mapRef.current?.getMap()
    if (map) map.getCanvas().style.cursor = ''
  }, [])

  const mapStyle = satellite ? STYLE_SAT : baseStyle

  const selectedPinId    = selected?.id    != null ? String(selected.id)      : null
  const highlightedPinId = highlightedSpotId != null ? String(highlightedSpotId) : null
  const spotPinsLayerSpec = spotPinsLayer(selectedPinId, highlightedPinId)

  const btnStyle = (active) => ({
    display: 'flex', alignItems: 'center', gap: 5,
    background: active ? '#d4785a' : '#FDF8F0',
    border: '1.5px solid #d4785a', borderRadius: 6,
    padding: '5px 10px', cursor: 'pointer',
    fontSize: 10, fontWeight: 700, letterSpacing: 0.5,
    color: active ? '#fff' : '#d4785a', textTransform: 'uppercase',
    fontFamily: 'Barlow, sans-serif',
  })

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', position: 'relative', paddingBottom: isDesktop ? 0 : 'calc(max(env(safe-area-inset-bottom), 24px) + 72px)' }}>
      {showNav && <Navbar onAddSpot={onAddSpot} onSearch={onSearch} />}

      {searchOverlay || (
      <div style={{ flex: 1, position: 'relative' }}>
        <Map
          ref={mapRef}
          {...viewState}
          onMove={e => { _savedViewState = e.viewState; setViewState(e.viewState) }}
          onMoveEnd={handleMapMoveEnd}
          onClick={handleMapClick}
          onMouseEnter={handleClusterMouseEnter}
          onMouseLeave={handleClusterMouseLeave}
          onIdle={updateUnclusteredIds}
          onLoad={handleMapLoad}
          projection="mercator"
          mapStyle={mapStyle}
          mapboxAccessToken={MAPBOX_TOKEN}
          style={{ width: '100%', height: '100%' }}
          interactiveLayerIds={['clusters', 'spot-pins']}
          onError={() => { if (!satellite) setBaseStyle(STYLE_LIGHT) }}
          minZoom={2}
        >
          <Source id="spots" type="geojson" data={geojson} cluster={true} clusterMaxZoom={9} clusterRadius={50}>
            <Layer {...clusterCircleLayer} />
            <Layer {...clusterCountLayer} />
            <Layer {...spotPinsLayerSpec} />
          </Source>

          {userLocation && (
            <Marker longitude={userLocation.longitude} latitude={userLocation.latitude} anchor="center">
              <UserLocationDot heading={userLocation.heading} />
            </Marker>
          )}

        </Map>

        {/* Filters row — top */}
        {showFilterChips && (
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: LAYERS.FLOATING_CONTROL }}>
            <FiltersModal active={activeFilters} onChange={handleFiltersChange} distance={propDistance} onDistanceChange={handleDistanceChange} sortMode={sortMode} onSortModeChange={onSortModeChange} searchLocation={searchLocation} onClearSearch={onClearSearch} />
          </div>
        )}

        {/* Eye/satellite toggle — bottom-right (within container on desktop) */}
        {showSatelliteToggle && (
          <SatelliteToggle active={satellite} onClick={() => setSatellite(s => !s)} />
        )}

        {/* Peek card — desktop: compact floating, mobile: full-width */}
        {showPeekCard && selected && (
          isDesktop ? (
            <div className="desktop-peek-card" style={{ position: 'fixed', bottom: 'var(--desktop-peek-card-bottom)', left: '50%', transform: 'translateX(-50%)', width: '100%', maxWidth: 480, padding: '0 12px', zIndex: LAYERS.PAGE_CONTENT + 100 }}>
              <SpotCard
                spot={selected}
                saved={saved.has(selected.id)}
                onSavePress={onSavePress}
                onClick={onSpotClick}
                onHidePress={onHidePress}
                priority
              />
            </div>
          ) : (
            <div ref={peekCardRef} className="mobile-peek-card" style={{ position: 'absolute', bottom: 60, left: 0, right: 0, padding: '0 12px 8px', zIndex: LAYERS.PAGE_CONTENT + 10 }}>
              <div style={{ width: 32, height: 3, background: '#C8CAD4', borderRadius: 2, margin: '8px auto 10px' }} />
              <SpotCard
                spot={selected}
                saved={saved.has(selected.id)}
                onSavePress={onSavePress}
                onClick={onSpotClick}
                onHidePress={onHidePress}
                priority
              />
            </div>
          )
        )}
      </div>
      )}
    </div>
  )
}

export default memo(MapView)
