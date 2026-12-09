import { useState, useRef, useEffect, useCallback } from 'react'

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN

// Accepts "39.7392, -104.9903", "39.7392,-104.9903", and "39.7392 -104.9903"
// (optional whitespace around a comma, or bare whitespace with no comma) —
// anchored so a normal address/place search ("123 Main St, Denver") can
// never accidentally match.
const COORD_RE = /^\s*(-?\d+(?:\.\d+)?)\s*(?:,\s*|\s+)(-?\d+(?:\.\d+)?)\s*$/

function formatCoords(lat, lng) {
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`
}

function newSessionToken() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export async function reverseGeocode(lng, lat) {
  try {
    const res = await fetch(
      `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?access_token=${MAPBOX_TOKEN}&limit=1`
    )
    const data = await res.json()
    return data.features?.[0]?.place_name || ''
  } catch {
    return ''
  }
}

// Search Box suggest — returns business names, parks, schools, skateparks,
// and addresses ranked by proximity. Each result has the shape the existing
// suggestion-row rendering expects (id, text, place_name) plus mapbox_id so
// selectSuggestion can call retrieve to get coordinates.
async function suggestSearchBox(query, sessionToken, proximity, signal) {
  const params = new URLSearchParams({
    q: query,
    access_token: MAPBOX_TOKEN,
    session_token: sessionToken,
    types: 'poi,address,place,street',
    country: 'US',
    language: 'en',
    limit: '8',
  })
  if (proximity?.longitude != null && proximity?.latitude != null) {
    params.set('proximity', `${proximity.longitude},${proximity.latitude}`)
  }
  const res = await fetch(`https://api.mapbox.com/search/searchbox/v1/suggest?${params}`, { signal })
  if (!res.ok) throw new Error(`suggest ${res.status}`)
  const data = await res.json()
  return (data.suggestions || []).map(s => ({
    id: s.mapbox_id,
    mapbox_id: s.mapbox_id,
    text: s.name,
    place_name: s.full_address || s.place_formatted || s.name,
  }))
}

// Search Box retrieve — called on selection to get the coordinates for a
// Search Box suggestion (coordinates are not included in suggest responses).
async function retrieveSearchBox(mapboxId, sessionToken) {
  const params = new URLSearchParams({
    access_token: MAPBOX_TOKEN,
    session_token: sessionToken,
  })
  const res = await fetch(
    `https://api.mapbox.com/search/searchbox/v1/retrieve/${encodeURIComponent(mapboxId)}?${params}`
  )
  if (!res.ok) throw new Error(`retrieve ${res.status}`)
  const data = await res.json()
  return data.features?.[0] || null
}

// Fallback: Mapbox Geocoding v5, used if the Search Box request fails so the
// form still works while offline or if the Search Box quota is exceeded.
async function suggestFallback(query, signal) {
  const res = await fetch(
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?access_token=${MAPBOX_TOKEN}&limit=5`,
    { signal }
  )
  if (!res.ok) throw new Error(`geocoding ${res.status}`)
  const data = await res.json()
  return (data.features || []).map(f => ({
    id: f.id,
    text: f.text,
    place_name: f.place_name,
    geometry: f.geometry,
  }))
}

// CORE RULE (shared by AddSpot and SpotDetail's Edit Spot location section):
// the pin is the single source of truth for the address. Typing only ever
// drives the search query and moves status to 'unconfirmed' (or 'empty') —
// addressText is set to a resolved value ONLY by applyConfirmed, which is
// only reached via a suggestion pick, a valid typed coordinate pair, a pin
// drag, or a map tap. It is therefore impossible to save text that didn't
// come from the current pin position: callers must check status === 'confirmed'
// before submitting.
// onConfirm(lat, lng, source), source one of 'suggestion' | 'coordinates' |
// 'pin'. proximityRef: React ref whose .current is {longitude, latitude} or
// null — used to bias Search Box results toward the user's location or the
// current map center.
export function useAddressConfirmation(onConfirm, proximityRef) {
  const [addressText, setAddressText] = useState('')
  const [latitude, setLatitude] = useState(null)
  const [longitude, setLongitude] = useState(null)
  const [status, setStatus] = useState('empty') // 'empty' | 'unconfirmed' | 'confirmed'
  const [geoResults, setGeoResults] = useState([])
  const [showDropdown, setShowDropdown] = useState(false)
  const [rangeError, setRangeError] = useState('')

  const skipSearchRef = useRef(false)
  const onConfirmRef = useRef(onConfirm)
  onConfirmRef.current = onConfirm
  const sessionTokenRef = useRef(newSessionToken())
  const abortControllerRef = useRef(null)

  const applyConfirmed = useCallback((lat, lng, address, source) => {
    skipSearchRef.current = true
    abortControllerRef.current?.abort()
    setLatitude(lat)
    setLongitude(lng)
    setAddressText(address)
    setStatus('confirmed')
    setRangeError('')
    setGeoResults([])
    setShowDropdown(false)
    sessionTokenRef.current = newSessionToken()
    onConfirmRef.current?.(lat, lng, source)
  }, [])

  // Shared by pin drag, map tap, and a valid typed coordinate pair. Falls
  // back to the coordinates themselves (formatted) on reverse-geocode
  // failure, still CONFIRMED — a spot in a parking lot with no street
  // address must still be savable.
  const confirmFromPin = useCallback(async (lat, lng, source) => {
    const address = await reverseGeocode(lng, lat)
    applyConfirmed(lat, lng, address || formatCoords(lat, lng), source)
  }, [applyConfirmed])

  // For Search Box results: calls retrieve to get coordinates, then confirms.
  // For fallback geocoding results: coordinates are already on the feature.
  const selectSuggestion = useCallback(async (feature) => {
    if (feature.mapbox_id) {
      try {
        const retrieved = await retrieveSearchBox(feature.mapbox_id, sessionTokenRef.current)
        if (retrieved) {
          const [lng, lat] = retrieved.geometry.coordinates
          applyConfirmed(lat, lng, retrieved.properties?.full_address || feature.place_name, 'suggestion')
        }
      } catch (err) {
        console.error('[useAddressConfirmation] retrieve failed:', err)
      }
    } else {
      const [lng, lat] = feature.geometry.coordinates
      applyConfirmed(lat, lng, feature.place_name, 'suggestion')
    }
  }, [applyConfirmed])

  // Pin drag and map tap are handled identically: move the pin immediately,
  // discard whatever text was there before, then reverse geocode.
  const handlePinMove = useCallback((lat, lng) => {
    skipSearchRef.current = true
    setLatitude(lat)
    setLongitude(lng)
    setAddressText('')
    setRangeError('')
    setStatus('unconfirmed')
    confirmFromPin(lat, lng, 'pin')
  }, [confirmFromPin])

  // Typing always clears any existing pin and returns to UNCONFIRMED/EMPTY —
  // editing after CONFIRMED must never leave the old pin paired with new
  // text (rule D), and UNCONFIRMED is defined as "no pin set" (rule A).
  const handleTextChange = useCallback((value) => {
    setAddressText(value)
    setRangeError('')
    setLatitude(null)
    setLongitude(null)
    setStatus(value.trim() ? 'unconfirmed' : 'empty')
  }, [])

  useEffect(() => {
    if (skipSearchRef.current) { skipSearchRef.current = false; return }
    const trimmed = addressText.trim()
    if (!trimmed) { setGeoResults([]); setShowDropdown(false); return }

    const coordMatch = trimmed.match(COORD_RE)
    if (coordMatch) {
      setGeoResults([])
      setShowDropdown(false)
      const lat = parseFloat(coordMatch[1])
      const lng = parseFloat(coordMatch[2])
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        setRangeError('Latitude must be between -90 and 90, longitude between -180 and 180.')
        return
      }
      setRangeError('')
      confirmFromPin(lat, lng, 'coordinates')
      return
    }

    // Only search once the user has typed at least 3 characters.
    if (trimmed.length < 3) { setGeoResults([]); setShowDropdown(false); return }

    setRangeError('')
    const controller = new AbortController()
    abortControllerRef.current = controller

    const timerId = setTimeout(async () => {
      try {
        // proximityRef.current is always the latest value at call time (ref,
        // not state) — no need to include proximityRef in the dep array.
        const proximity = proximityRef?.current
        const results = await suggestSearchBox(trimmed, sessionTokenRef.current, proximity, controller.signal)
        setGeoResults(results)
        setShowDropdown(results.length > 0)
      } catch (err) {
        if (err.name === 'AbortError') return
        console.error('[useAddressConfirmation] Search Box suggest failed, trying geocoding fallback:', err)
        try {
          const results = await suggestFallback(trimmed, controller.signal)
          setGeoResults(results)
          setShowDropdown(results.length > 0)
        } catch (fallbackErr) {
          if (fallbackErr.name === 'AbortError') return
          console.error('[useAddressConfirmation] Geocoding fallback also failed:', fallbackErr)
          setGeoResults([])
          setShowDropdown(false)
        }
      }
    }, 250)

    return () => {
      clearTimeout(timerId)
      controller.abort()
    }
    // proximityRef is a stable React ref — intentionally omitted from deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressText, confirmFromPin])

  // For restoring a saved draft (AddSpot) or an existing spot's address
  // (Edit Spot) without going through the typing/confirm flow. `confirmed`
  // must be explicitly true — anything restored as merely "had some text"
  // comes back as UNCONFIRMED, consistent with the core rule.
  const hydrate = useCallback(({ address, latitude: lat, longitude: lng, confirmed }) => {
    skipSearchRef.current = true
    setAddressText(address || '')
    setLatitude(lat ?? null)
    setLongitude(lng ?? null)
    setRangeError('')
    setStatus(confirmed && lat != null && lng != null ? 'confirmed' : (address ? 'unconfirmed' : 'empty'))
  }, [])

  return {
    addressText, latitude, longitude, status, geoResults, showDropdown, rangeError,
    handleTextChange, selectSuggestion, handlePinMove, hydrate,
  }
}
