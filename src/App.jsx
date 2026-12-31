import { useState, useEffect, useMemo, useCallback, useRef, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useLocation, useMatch } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { loadProfile, clearProfile, useProfileStore } from './lib/profileStore'
import { isAdminUser } from './lib/admin'
import AuthScreen from './pages/AuthScreen'
import { useSpots, useSavedSpots, useHiddenSpots } from './hooks/useSpots'
import { useGeolocation, haversineDistance } from './hooks/useGeolocation'
import { useNotifications } from './hooks/useNotifications'
import { useFriendIds } from './hooks/useFriendIds'
import { canSeeInFeeds } from './lib/spotVisibility'
import useKeyboardOpen from './hooks/useKeyboardOpen'
import TabBar from './components/TabBar'
import Logo from './components/Logo'
import { PlusIcon } from './components/Icons'
import { getNavTabs } from './lib/navTabs'
import { fetchLocationSuggestions, toSearchLocationEntry } from './lib/locationSearch'
import { openLocationSettings } from './lib/locationSettings'
import SaveToListModal from './components/SaveToListModal'
import ListView from './pages/ListView'
import MapView from './pages/MapView'
import SavedView from './pages/SavedView'
import ProfileView from './pages/ProfileView'
import AddSpot from './pages/AddSpot'
import SearchPage from './pages/SearchPage'
import SpotOverlay from './pages/SpotOverlay'
import InitialsAvatar from './components/InitialsAvatar'
import FriendActivityFeed from './components/FriendActivityFeed'
import HomeFeed from './pages/HomeFeed'
import { LAYERS } from './lib/layers'
import { isPreviewOn } from './lib/featureFlags'
import { registerPushToken } from './lib/pushTokens'

// Module-level auth cache — survives App unmount/remount so there's no loading flash
// when navigating back from a spot page.
let _cachedUser = null
let _authReady = false
// Module-level filter/sort cache — survives App unmount on spot navigation
let _cachedFilters = ['All']
let _cachedDistance = null
let _cachedSortMode = null
const SEARCH_RADIUS_MILES = 100 / 1.60934

function normalizeTab(t) {
  if (t === 'list' || t === 'map') return 'spots'
  if (t === 'spots' || t === 'saved' || t === 'home' || t === 'profile') return t
  return 'spots'
}

// Shared by the email-confirm redirect and fresh-email-signup auth-state-
// change paths: both need "does a profile row exist yet, and if not, create
// one from the signup metadata" — the signup path additionally covers the
// case where AuthScreen's own upsert (same table, same metadata) failed,
// since the component unmounts the moment the session fires, before any
// error it hit could ever have been shown. No UI is open here either way —
// logging is the only available surface.
async function ensureProfileFromSignupMeta(u) {
  const { data: profile } = await supabase.from('profiles').select('id').eq('id', u.id).maybeSingle()
  if (profile) return
  const meta = u.user_metadata || {}
  if (!meta.username) return
  try {
    const { data, error } = await supabase.from('profiles').upsert({
      id: u.id,
      username: meta.username,
      first_name: meta.first_name || '',
      last_name: meta.last_name || null,
    }, { onConflict: 'id' }).select()
    if (error || !data || data.length === 0) console.error('[App] signup profile upsert fallback failed:', error)
  } catch (err) {
    console.error('[App] signup profile upsert fallback threw:', err)
  }
}

const IS_STANDALONE = window.navigator.standalone === true ||
  window.matchMedia('(display-mode: standalone)').matches

function SafeAreaTop() {
  // In standalone PWA mode the status bar sits above the content — only need
  // to fill env(safe-area-inset-top) so the background colour shows through.
  // In browser mode the browser renders its own chrome above the page so this
  // component isn't needed (content already starts below the address bar).
  if (IS_STANDALONE) {
    return (
      <div style={{
        position: 'absolute', top: 0, left: 0, right: 0,
        height: 'env(safe-area-inset-top)',
        background: '#FDF8F0', zIndex: LAYERS.PAGE_CONTENT, pointerEvents: 'none', flexShrink: 0,
      }} />
    )
  }
  return null
}

function AuthPromptModal({ onClose, onGoProfile }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-handle" />
        <div style={{ padding: '0 20px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>Save Spots</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            Create an account to save spots and sync them across devices.
          </div>
        </div>
        <div style={{ padding: '8px 16px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button className="btn-salmon" onClick={onGoProfile}>Create Account / Sign In</button>
        </div>
        <div className="modal-cancel" onClick={onClose}>Not now</div>
      </div>
    </div>
  )
}

// One-time popup shown only when location permission is denied — copied
// verbatim from AuthPromptModal's shape (modal-overlay/modal-sheet/handle,
// centered title+body, single salmon CTA, modal-cancel dismiss row).
function LocationPermissionPopup({ onTurnOn, onDismiss }) {
  return (
    <div className="modal-overlay" onClick={onDismiss}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-handle" />
        <div style={{ padding: '0 20px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>Turn On Location</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            Location gives you the best experience: nearby spots, accurate distances, and skaters near you.
          </div>
        </div>
        <div style={{ padding: '8px 16px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button className="btn-salmon" onClick={onTurnOn}>Turn On Location</button>
        </div>
        <div className="modal-cancel" onClick={onDismiss}>Not now</div>
      </div>
    </div>
  )
}

function SearchBtn({ onClick }) {
  return (
    <div onClick={onClick} style={{ width: 34, height: 34, borderRadius: 6, background: '#FDF8F0', border: '1.5px solid #d4785a', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}>
      <svg width="15" height="15" viewBox="0 0 14 14" fill="none">
        <circle cx="6" cy="6" r="4" stroke="#d4785a" strokeWidth="1.3" />
        <line x1="9.5" y1="9.5" x2="13" y2="13" stroke="#d4785a" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    </div>
  )
}

function DesktopSearchBar({ spots, searchLocation, onSelect, onClear }) {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const timer = useRef(null)
  const skipRef = useRef(false)
  const wrapperRef = useRef(null)

  useEffect(() => {
    skipRef.current = true
    setQuery(searchLocation ? searchLocation.name : '')
    setSuggestions([])
    setOpen(false)
  }, [searchLocation])

  useEffect(() => {
    if (skipRef.current) { skipRef.current = false; return }
    clearTimeout(timer.current)
    if (!query.trim()) { setSuggestions([]); setLoading(false); setOpen(false); return }
    setLoading(true)
    setOpen(true)
    timer.current = setTimeout(async () => {
      try {
        setSuggestions(await fetchLocationSuggestions(query, spots))
      } catch { setSuggestions([]) }
      setLoading(false)
    }, 300)
    return () => clearTimeout(timer.current)
  }, [query, spots])

  useEffect(() => {
    const handler = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleSelect = (item) => {
    skipRef.current = true
    setQuery(item.name)
    setOpen(false)
    setSuggestions([])
    onSelect(toSearchLocationEntry(item))
  }

  const handleClear = () => {
    skipRef.current = true
    setQuery('')
    setOpen(false)
    setSuggestions([])
    onClear()
  }

  return (
    <div ref={wrapperRef} style={{ position: 'relative', maxWidth: 400, width: '100%' }}>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <div style={{ position: 'absolute', left: 10, pointerEvents: 'none', display: 'flex' }}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="6" cy="6" r="4" stroke="#d4785a" strokeWidth="1.3" />
            <line x1="9.5" y1="9.5" x2="13" y2="13" stroke="#d4785a" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
        </div>
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          onFocus={() => { if (suggestions.length > 0) setOpen(true) }}
          placeholder="Search by city or area..."
          style={{
            width: '100%', background: '#FFFFFF', border: '1px solid #C8CAD4',
            borderRadius: 6, padding: '7px 30px 7px 28px',
            fontSize: 12, color: 'var(--text-primary)', fontFamily: 'Barlow, sans-serif',
            outline: 'none',
          }}
        />
        {query && (
          <div onClick={handleClear} style={{ position: 'absolute', right: 8, cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="7" fill="#C8CAD4" />
              <line x1="5" y1="5" x2="11" y2="11" stroke="#6a6c7a" strokeWidth="1.3" strokeLinecap="round" />
              <line x1="11" y1="5" x2="5" y2="11" stroke="#6a6c7a" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </div>
        )}
      </div>
      {open && (suggestions.length > 0 || loading) && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0,
          background: '#FFFFFF', border: '1px solid #EAD8C8', borderRadius: 8,
          boxShadow: '0 8px 24px rgba(0,0,0,0.12)', zIndex: LAYERS.PAGE_CONTENT, overflow: 'hidden',
        }}>
          {loading && (
            <div style={{ padding: '10px 14px', fontSize: 11, color: 'var(--text-muted)', fontWeight: 700 }}>Searching…</div>
          )}
          {suggestions.map((item, i) => (
            <div
              key={item.id || i}
              onClick={() => handleSelect(item)}
              style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '9px 14px', cursor: 'pointer',
                borderTop: i > 0 ? '1px solid #ECEDF2' : 'none',
                background: 'transparent',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = '#FDF8F0' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
            >
              <svg width="12" height="16" viewBox="0 0 20 24" fill="none">
                <path d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z" fill={i === 0 ? '#d4785a' : 'none'} stroke="#d4785a" strokeWidth="1.8" />
                <circle cx="10" cy="10" r="4" fill={i === 0 ? '#fff' : 'none'} stroke={i === 0 ? 'none' : '#d4785a'} strokeWidth="1.8" />
              </svg>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>{item.name}</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.stateName || item.placeName?.split(', ').slice(1).join(', ')}
                </div>
              </div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#d4785a', flexShrink: 0 }}>
                {(item.spotCount ?? 0)} spot{item.spotCount !== 1 ? 's' : ''}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const normalizeType = (t) => (t === 'Park' ? 'Skatepark' : t)
const _FILTER_TYPES = new Set(['Street', 'DIY', 'Skatepark', 'Skate Shop'])
const _FILTER_BUSTS = new Set(['No Bust', 'Medium Bust', 'Bust', 'Weekends Only', 'Weekdays Only'])
const _FILTER_LIGHTS = new Set(['Lights', 'No Lights'])
function matchesFilters(s, filters) {
  if (filters.includes('All') || filters.length === 0) return true
  const selTypes = filters.filter(f => _FILTER_TYPES.has(f))
  const selBusts = filters.filter(f => _FILTER_BUSTS.has(f))
  const selLights = filters.filter(f => _FILTER_LIGHTS.has(f))
  const selFeats = filters.filter(f => !_FILTER_TYPES.has(f) && !_FILTER_BUSTS.has(f) && !_FILTER_LIGHTS.has(f) && f !== 'All')
  if (selTypes.length > 0 && !selTypes.some(t => normalizeType(s.type) === normalizeType(t))) return false
  if (selFeats.length > 0 && !selFeats.some(f => (s.features || []).map(x => x.toLowerCase()).includes(f.toLowerCase()))) return false
  if (selBusts.length > 0 && !selBusts.includes(s.bust_rating)) return false
  if (selLights.length > 0 && !selLights.includes(s.lighting)) return false
  return true
}

export default function App() {
  const navigate = useNavigate()
  const location = useLocation()
  // /spot/:slug and /spots/:slug are no longer their own Route — main.jsx
  // falls them through to this same catch-all App route (see main.jsx),
  // so opening a spot never unmounts App, its kept-alive ListView/MapView,
  // or any already-loaded data. The spot overlay renders on top instead.
  const spotsMatch = useMatch('/spots/:slug')
  const spotMatchSingular = useMatch('/spot/:slug')
  const spotMatch = spotsMatch || spotMatchSingular
  const spotSlug = spotMatch?.params?.slug
  // Captured once per App mount — lets the overlay's back button tell "this
  // spot route was the very first thing this tab ever loaded" (a cold
  // direct/shared link — Back should land on '/', there's no in-app history
  // to pop) apart from "the user navigated here from elsewhere in the app"
  // (Back should pop real history, landing exactly back where they were).
  const initialPathnameRef = useRef(location.pathname)

  // Mark that the user has been on a real in-app (non-spot) route so
  // OpenInAppSheet knows to skip itself — only once we're sure this isn't a
  // cold direct link that happened to land straight on a spot, which should
  // still see that prompt, exactly as it did when spot pages were a fully
  // separate, un-mounted-App route.
  useEffect(() => {
    if (!spotMatch) sessionStorage.setItem('seshwars:appMounted', '1')
  }, [spotMatch])

  const handleSpotBack = () => {
    if (location.pathname === initialPathnameRef.current) navigate('/')
    else navigate(-1)
  }

  const [tab, setTab] = useState(() => normalizeTab(sessionStorage.getItem('activeTab') || 'spots'))
  // Bumped on every bottom-nav tap (any tab, including re-tapping the one
  // already active) — ProfileView watches this to close every full-screen
  // page opened from it (Spots Added, Hidden Spots, Trick List, Friends,
  // Settings and its sub-pages, Notifications, Edit Profile), the same
  // root-level close the spot overlay already gets below. This TabBar
  // (rendered once here) is the app's only bottom nav — those full-screen
  // pages used to render their own duplicate TabBar to close themselves
  // on a tap, back when each one needed its own; now that this signal
  // closes them at the root, those duplicates were removed. SavedView
  // also watches it, to close an open saved list back to the main list
  // page on any tab tap, including re-tapping Saved itself.
  const [tabTapSignal, setTabTapSignal] = useState(0)
  const [spotsView, setSpotsView] = useState(() => sessionStorage.getItem('spotsView') || 'list')
  const [openListId, setOpenListId] = useState(null)
  // trick_list_invite notification tap — see handleTrickListClick below.
  const [openTrickListId, setOpenTrickListId] = useState(null)
  // "Add Friends" from the saved-list share sheet (no friends to share
  // with yet, or wants to add more) — see handleGoToFriends below.
  const [openFriends, setOpenFriends] = useState(false)
  // Shared by both the desktop and mobile spots-view toggle pills below —
  // only one of the two is ever mounted at a time (isDesktop branch).
  const spotsToggleTrackRef = useRef(null)
  const spotsToggleThumbRef = useRef(null)
  const spotsToggleSegmentRefs = useRef({})
  const positionSpotsToggleThumb = () => {
    const track = spotsToggleTrackRef.current
    const thumb = spotsToggleThumbRef.current
    const activeEl = spotsToggleSegmentRefs.current[spotsView]
    if (!track || !thumb || !activeEl) return
    const trackRect = track.getBoundingClientRect()
    const elRect = activeEl.getBoundingClientRect()
    thumb.style.width = `${elRect.width}px`
    thumb.style.transform = `translateX(${elRect.left - trackRect.left}px)`
  }
  useLayoutEffect(() => {
    positionSpotsToggleThumb()
  })
  useEffect(() => {
    window.addEventListener('resize', positionSpotsToggleThumb)
    return () => window.removeEventListener('resize', positionSpotsToggleThumb)
  }, [spotsView])
  // Flip true on first map visit and never back — prevents Mapbox loading for list-only users
  const [mapEverOpened, setMapEverOpened] = useState(() => sessionStorage.getItem('spotsView') === 'map')
  const [user, setUser] = useState(_cachedUser)
  const [authLoaded, setAuthLoaded] = useState(_authReady)
  const profile = useProfileStore()
  const profileAvatar = profile?.avatar_url || null
  const profileInitials = profile?.initials || ''
  const [showAdd, setShowAdd] = useState(false)
  const [showAuthPrompt, setShowAuthPrompt] = useState(false)
  const [showAuth, setShowAuth] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [searchLocation, setSearchLocation] = useState(null)
  const [isDesktop, setIsDesktop] = useState(window.innerWidth >= 769)
  const [toast, setToast] = useState(null)
  const toastTimer = useRef(null)

  const [filters, setFilters] = useState(_cachedFilters)
  const [distanceRadius, setDistanceRadius] = useState(_cachedDistance)
  const [sortMode, setSortMode] = useState(_cachedSortMode)
  const { spots, loading, refetch } = useSpots()
  const { saved } = useSavedSpots(user?.id)
  const { hiddenIds, hideSpot, unhideSpot } = useHiddenSpots(user?.id)
  const { friendIds } = useFriendIds(user?.id)
  const [hideTarget, setHideTarget] = useState(null)
  const [showHideConfirm, setShowHideConfirm] = useState(false)
  const [hideConfirmClosing, setHideConfirmClosing] = useState(false)
  const [saveModalSpot, setSaveModalSpot] = useState(null)
  const [spotSheetPad, setSpotSheetPad] = useState(0)
  const { location: userLocation, permissionState: locationPermission, requestLocation, requestNativePermission } = useGeolocation()
  const { isOpen: isKeyboardOpen } = useKeyboardOpen()
  // Map is the one place that needs location to do its core job (centering
  // on you); opening it is the "explicit action" that requests location
  // when permission is still in the 'prompt' state. On web this directly
  // triggers the browser's own prompt. On native, requestLocation never
  // shows the OS prompt itself (see useGeolocation.js) — the branded
  // pre-prompt sheet below is what actually triggers it there. Also
  // covers the case where spotsView was restored to 'map' from a previous
  // session on mount.
  useEffect(() => {
    if (spotsView === 'map') requestLocation()
  }, [spotsView, requestLocation])

  // One-time "location gives the best experience" popup — only when
  // permission is actually denied (never for 'granted'/'prompt'/
  // 'unsupported'), and only until the user dismisses it once, ever
  // (localStorage, not per-session — a plain UI preference, not account
  // data, so no Supabase write per docs/supabase-writes.md).
  const [showLocationPopup, setShowLocationPopup] = useState(false)
  useEffect(() => {
    if (locationPermission !== 'denied') return
    try {
      if (localStorage.getItem('seshwars_location_popup_dismissed') === '1') return
    } catch { /* localStorage unavailable — just show it */ }
    setShowLocationPopup(true)
  }, [locationPermission])
  const dismissLocationPopup = () => {
    setShowLocationPopup(false)
    try { localStorage.setItem('seshwars_location_popup_dismissed', '1') } catch { /* best-effort */ }
  }
  const handleTurnOnLocation = () => {
    if (!openLocationSettings()) showToast('Re-enable location for this app in your browser or device settings.')
  }

  // On native, ask for the real OS location permission once, as soon as
  // the app opens, if it's still in the 'prompt' state — no branded sheet
  // first. requestNativePermission is undefined on web, so this is a
  // no-op there.
  const nativeLocationPromptedRef = useRef(false)
  useEffect(() => {
    if (!requestNativePermission) return
    if (locationPermission !== 'prompt') return
    if (nativeLocationPromptedRef.current) return
    nativeLocationPromptedRef.current = true
    requestNativePermission()
  }, [locationPermission, requestNativePermission])
  const isAdmin = isAdminUser(user)
  const { notifications, unreadCount, loading: notifLoading, hasMore: notifHasMore, fetchNotifications, markRead, markAllRead } = useNotifications(user?.id)

  const showToast = (msg) => {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3500)
  }

  useEffect(() => {
    const handler = () => setIsDesktop(window.innerWidth >= 769)
    window.addEventListener('resize', handler)
    return () => window.removeEventListener('resize', handler)
  }, [])

  const spotsWithDistance = useMemo(() => {
    const baseSpots = spots.map(s => {
      if (!s.latitude || !s.longitude) return s
      if (searchLocation) {
        const dist = haversineDistance(searchLocation.latitude, searchLocation.longitude, s.latitude, s.longitude)
        return { ...s, distance: parseFloat(dist.toFixed(1)) }
      }
      if (!userLocation) return s
      const dist = haversineDistance(userLocation.latitude, userLocation.longitude, s.latitude, s.longitude)
      return { ...s, distance: parseFloat(dist.toFixed(1)) }
    })
    if (searchLocation) {
      if (searchLocation.isRegion) {
        const lower = searchLocation.name.toLowerCase()
        return baseSpots.filter(s => s.address && s.address.toLowerCase().includes(lower))
      }
      return baseSpots
        .filter(s => s.latitude && s.longitude && s.distance <= SEARCH_RADIUS_MILES)
        .sort((a, b) => a.distance - b.distance)
    }
    if (userLocation) {
      return [...baseSpots].sort((a, b) => {
        if (a.distance == null && b.distance == null) return 0
        if (a.distance == null) return 1
        if (b.distance == null) return -1
        return a.distance - b.distance
      })
    }
    return baseSpots
  }, [spots, userLocation, searchLocation])

  const visibleSpots = useMemo(() => {
    return spotsWithDistance.filter(s => {
      if (hiddenIds.has(s.id)) return false
      if (isAdmin) return true
      const status = s.moderation_status
      const passesModeration = !status || status === 'approved' ||
        (status === 'pending' && user?.id && s.added_by === user.id)
      if (!passesModeration) return false
      // Public spots, the owner's own spots, and (for Unlisted & Friends)
      // the owner's accepted friends appear in list/map/search — private
      // stays link-only. isAdmin is already handled above, but
      // canSeeInFeeds takes it too so this stays the one shared check
      // every surface uses, not a duplicated inline rule.
      return canSeeInFeeds(s, user?.id, friendIds, isAdmin)
    })
  }, [spotsWithDistance, isAdmin, user, hiddenIds, friendIds])

  const filteredByDistance = useMemo(() => {
    if (!distanceRadius || (!userLocation && !searchLocation)) return visibleSpots
    return visibleSpots.filter(s => s.distance != null && s.distance <= distanceRadius)
  }, [visibleSpots, distanceRadius, userLocation, searchLocation])

  const hasLocation = !!(userLocation || searchLocation)


  useEffect(() => {
    let mounted = true
    // Supabase re-validates the session (and fires this same SIGNED_IN
    // event, with a freshly-deserialized session/user object) every time
    // the tab regains visibility, not just on an actual token refresh —
    // see GoTrueClient's _onVisibilityChanged -> _recoverAndRefresh. Setting
    // state with a brand-new object every time, even though the user's id
    // is unchanged, gave every downstream consumer of `user` a new prop
    // reference on every tab return — harmless by itself, but exactly the
    // kind of change effects/memos keyed on the raw `user` object (instead
    // of user.id) can mistake for an actual identity change. Keeping the
    // existing object when the id matches makes setUser a true no-op
    // (React bails out via Object.is) so nothing downstream re-renders or
    // reruns just because the tab was switched away and back.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!mounted) return
      const u = session?.user ?? null
      setUser(prev => {
        const next = prev?.id === u?.id ? prev : u
        _cachedUser = next
        return next
      })
      _authReady = true
      setAuthLoaded(true)
      if (u) loadProfile(u)
      else clearProfile()
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!mounted) return
      if (event === 'PASSWORD_RECOVERY') {
        navigate('/reset-password')
        return
      }
      const u = session?.user ?? null
      setUser(prev => {
        const next = prev?.id === u?.id ? prev : u
        _cachedUser = next
        return next
      })
      _authReady = true
      setAuthLoaded(true)
      if (event === 'SIGNED_IN' && session?.user) {
        const u = session.user
        const provider = u.app_metadata?.provider

        const isConfirmRedirect = window.location.hash.includes('access_token') && window.location.hash.includes('type=signup')
        const isNewSignup = sessionStorage.getItem('seshwars:newSignup') === '1'

        if (isConfirmRedirect) {
          window.history.replaceState(null, '', window.location.pathname + '#/')
          showToast('Email confirmed. Welcome to Seshwars! 🤙')
          await ensureProfileFromSignupMeta(u)
        } else if (isNewSignup) {
          sessionStorage.removeItem('seshwars:newSignup')
          setTab('spots')
          sessionStorage.setItem('activeTab', 'spots')
          // AuthScreen's own upsert normally already created the profile —
          // this only runs the same fallback as the confirm-redirect path
          // above when a profile row still doesn't exist, i.e. that upsert
          // silently failed.
          await ensureProfileFromSignupMeta(u)
        } else if (provider && provider !== 'email') {
          const { data: profile } = await supabase.from('profiles').select('id').eq('id', u.id).maybeSingle()
          if (!profile) {
            const meta = u.user_metadata || {}
            const fullName = (meta.full_name || meta.name || '').trim()
            const parts = fullName.split(' ')
            const firstName = meta.given_name || parts[0] || ''
            const lastName = meta.family_name || parts.slice(1).join(' ') || ''
            const base = firstName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'skater'
            const uname = base + '_' + Math.floor(Math.random() * 9000 + 1000)
            // Same as above — no UI open here, logging is the only surface.
            try {
              const { data, error } = await supabase.from('profiles').insert({ id: u.id, username: uname, first_name: firstName, last_name: lastName || null }).select()
              if (error || !data || data.length === 0) console.error('[App] OAuth profile insert failed:', error)
            } catch (err) {
              console.error('[App] OAuth profile insert threw:', err)
            }
          }
        }
      }
      if (event === 'SIGNED_IN' && u) { loadProfile(u); registerPushToken(u.id) }
      if (event === 'SIGNED_OUT') { _cachedUser = null; clearProfile() }
    })
    return () => { mounted = false; subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    if (user && showAuth) setShowAuth(false)
  }, [user, showAuth])

  useEffect(() => {
    const handler = () => refetch()
    window.addEventListener('seshwars:spots-changed', handler)
    return () => window.removeEventListener('seshwars:spots-changed', handler)
  }, [refetch])

  // Push notification: foreground toast + tap deep link
  useEffect(() => {
    const onReceived = (e) => {
      const { title, body } = e.detail || {}
      if (title || body) showToast(body || title)
    }
    const onOpenSpot = (e) => {
      const { slug } = e.detail || {}
      if (slug) navigateRef.current(`/spots/${slug}`)
    }
    const onOpenNotifications = () => {
      handleTabChange('profile')
    }
    window.addEventListener('seshwars:push-received', onReceived)
    window.addEventListener('seshwars:open-spot', onOpenSpot)
    window.addEventListener('seshwars:open-notifications', onOpenNotifications)
    return () => {
      window.removeEventListener('seshwars:push-received', onReceived)
      window.removeEventListener('seshwars:open-spot', onOpenSpot)
      window.removeEventListener('seshwars:open-notifications', onOpenNotifications)
    }
  }, [])

  const handleFiltersChange = useCallback((f) => { _cachedFilters = f; setFilters(f) }, [])
  const handleDistanceChange = useCallback((d) => { _cachedDistance = d; setDistanceRadius(d) }, [])
  const handleSortModeChange = useCallback((m) => { _cachedSortMode = m; setSortMode(m) }, [])

  const openSearch = useCallback(() => setShowSearch(s => !s), [])
  const closeSearch = () => setShowSearch(false)
  // Always land on the Spots tab after a search — searching from Saved/Profile
  // previously left the user stranded there while results loaded into the
  // (unseen) Spots view. handleTabChange('spots') also closes search and is a
  // no-op if already on Spots, and leaves spotsView (list/map) untouched.
  const handleSelectLocation = (entry) => { setSearchLocation(entry); handleTabChange('spots') }
  const handleClearSearch = useCallback(() => setSearchLocation(null), [])
  // useCallback here isn't about these functions' own cost — it's so that
  // ListView/MapView/SpotCard (wrapped in React.memo) can actually skip
  // re-rendering when App re-renders for unrelated reasons: a prop that's a
  // new function identity every render defeats memo regardless of how
  // cheap the function itself is.
  const handleSavePress = useCallback((spot) => { if (!user) { setShowAuth(true); return } setSaveModalSpot(spot) }, [user])
  const handleAddSuccess = () => { setShowAdd(false); refetch() }
  const openAdd = useCallback(() => { if (!user) { setShowAuth(true); return } setShowAdd(true); closeSearch() }, [user])

  const handleHidePress = useCallback((spot) => {
    if (!user) { setShowAuth(true); return }
    setHideTarget(spot)
    setShowHideConfirm(true)
  }, [user])

  const closeHideConfirm = () => {
    setHideConfirmClosing(true)
    setTimeout(() => { setHideConfirmClosing(false); setShowHideConfirm(false); setHideTarget(null) }, 180)
  }

  const confirmHide = async () => {
    if (!hideTarget || !user) return
    const { error } = await hideSpot(hideTarget.id)
    if (error) {
      console.error('hide spot failed:', error)
      alert('Could not hide this spot: ' + error.message)
      return
    }
    closeHideConfirm()
  }

  // tab/spotsView read via refs (kept current below, each render) instead of
  // as useCallback deps — this callback flows down to every SpotCard's
  // onClick, and including them as deps would mint a new function identity
  // on every tab switch, breaking SpotCard's React.memo for the whole grid
  // at once (500+ forced re-renders) exactly when switching tabs.
  const tabRef = useRef(tab)
  const spotsViewRef = useRef(spotsView)
  // navigate() from react-router can mint a new identity across some
  // navigations — reading it via a ref (rather than as a dep) keeps this
  // callback's own identity permanently stable too; calling a slightly
  // "stale" navigate is safe since it dispatches to the router singleton,
  // unlike a stale closure over actual component state.
  const navigateRef = useRef(navigate)
  useEffect(() => {
    tabRef.current = tab
    spotsViewRef.current = spotsView
    navigateRef.current = navigate
  }, [tab, spotsView, navigate])
  const handleSpotClick = useCallback((spot, extra = {}) => {
    const id = spot.slug || spot.id
    sessionStorage.setItem('activeTab', tabRef.current)
    sessionStorage.setItem('spotsView', spotsViewRef.current)
    navigateRef.current(`/spots/${id}`, { state: { spot, prevTab: tabRef.current, ...extra } })
  }, [])

  // list_invite notification tap — opens the Saved tab with that list's
  // collection pre-opened, same in-app destination a member or owner
  // would reach from the Saved tab's own list browser.
  const handleListClick = (listId) => {
    setTab('saved')
    sessionStorage.setItem('activeTab', 'saved')
    setOpenListId(listId)
  }

  // trick_list_invite notification tap — opens the Profile tab with that
  // trick list pre-opened, same in-app destination the Trick Lists
  // overview would reach it from.
  const handleTrickListClick = (trickListId) => {
    setTab('profile')
    sessionStorage.setItem('activeTab', 'profile')
    setOpenTrickListId(trickListId)
  }

  // "Add Friends" from the saved-list share sheet — same in-app
  // destination the Friends stat card on Profile would reach.
  const handleGoToFriends = () => {
    setTab('profile')
    sessionStorage.setItem('activeTab', 'profile')
    setOpenFriends(true)
  }

  const handleTabChange = (t) => {
    const normalized = normalizeTab(t)
    if (!user && (normalized === 'saved' || normalized === 'profile')) {
      setShowAuth(true)
      return
    }
    setTab(normalized)
    sessionStorage.setItem('activeTab', normalized)
    closeSearch()
    // Tapping a tab while the spot overlay is open exits it, revealing the
    // tab content underneath — already mounted/intact, so this is just a
    // URL change, not a reload.
    if (spotMatch) navigate('/')
    // Every tab tap (including re-tapping the one already active) closes
    // any full-screen page ProfileView has open and any saved list
    // SavedView has open, returning each to its own root — see the
    // signal's own declaration.
    setTabTapSignal(n => n + 1)
  }

  const handleSpotsViewChange = (v) => {
    setSpotsView(v)
    sessionStorage.setItem('spotsView', v)
    if (v === 'map') setMapEverOpened(true)
  }

  const goToProfile = () => {
    setShowAuthPrompt(false)
    setSaveModalSpot(null)
    closeSearch()
    if (!user) { setShowAuth(true); return }
    setTab('profile')
  }

  if (!authLoaded) return <div className="loading" />

  const effectiveTab = user ? tab : (tab === 'saved' || tab === 'profile' ? 'spots' : tab)
  const isMapActive = effectiveTab === 'spots' && spotsView === 'map'
  // Single SearchPage instance, handed to whichever mobile page is active via
  // the searchOverlay prop so it renders in that page's own normal document
  // flow (below its Navbar) instead of as a page-covering absolute overlay —
  // see the comment in SearchPage.jsx for why the overlay approach was unreliable.
  const searchOverlay = showSearch ? <SearchPage spots={spots} onSelect={handleSelectLocation} onClose={closeSearch} /> : null

  const hideConfirmModal = (showHideConfirm || hideConfirmClosing) ? createPortal(
    // Confirmation dialog — same tier regardless of where it was opened
    // from (a list card or an open spot's own hide button).
    <div className="modal-overlay" onClick={closeHideConfirm} style={{ zIndex: LAYERS.CONFIRM }}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()} style={hideConfirmClosing ? { animation: 'slideOutDown 0.18s ease-in forwards' } : undefined}>
        <div className="modal-handle" />
        <div style={{ padding: '4px 16px 12px', fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
          Hide This Spot?
        </div>
        <div style={{ padding: '0 16px 16px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          This spot won't show up in your feed anymore. You can unhide it anytime from your profile.
        </div>
        <div style={{ padding: '0 16px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button onClick={confirmHide} style={{ width: '100%', padding: 13, borderRadius: 6, background: '#d4785a', border: 'none', color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>
            Hide Spot
          </button>
          <button onClick={closeHideConfirm} style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  ) : null

  // Single return — AddSpot is in a portal outside the isDesktop branch so its
  // React instance (and all form state) survives when the viewport crosses 769 px.
  return (
    <>
      {isDesktop ? (
        <>
          {/* Fixed top nav */}
          <div className="desktop-top-nav">
            <div className="desktop-nav-inner">
              <div className="desktop-nav-left">
                <Logo />
              </div>
              <div className="desktop-nav-center">
                <DesktopSearchBar spots={spots} searchLocation={searchLocation} onSelect={handleSelectLocation} onClear={handleClearSearch} />
              </div>
              <div className="desktop-nav-right">
                <button className="btn-drop-spot" onClick={openAdd}>
                  <PlusIcon color="#fff" />
                  <span>DROP A SPOT</span>
                </button>
              </div>
            </div>
          </div>

          {/* Content area — map is full-width exception; everything else constrained to 1200px */}
          <div className={`desktop-content${isMapActive ? '' : ' desktop-content-constrained'}`}>
            <div style={{ display: effectiveTab === 'spots' && spotsView === 'list' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <ListView
                isActive={effectiveTab === 'spots' && spotsView === 'list'}
                spots={filteredByDistance}
                loading={loading}
                saved={saved}
                onSavePress={handleSavePress}
                onSpotClick={handleSpotClick}
                onAddSpot={openAdd}
                onSearch={openSearch}
                searchLocation={searchLocation}
                onClearSearch={handleClearSearch}
                showNav={false}
                filters={filters}
                onFiltersChange={handleFiltersChange}
                distance={distanceRadius}
                onDistanceChange={handleDistanceChange}
                onHidePress={handleHidePress}
                sortMode={sortMode}
                onSortModeChange={handleSortModeChange}
                locationPermission={locationPermission}
              />
            </div>
            {mapEverOpened && (
              <div style={{ display: isMapActive ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column' }}>
                <MapView
                  isActive={isMapActive}
                  spots={filteredByDistance}
                  saved={saved}
                  onSavePress={handleSavePress}
                  onSpotClick={handleSpotClick}
                  onAddSpot={openAdd}
                  userLocation={userLocation}
                  searchLocation={searchLocation}
                  onClearSearch={handleClearSearch}
                  showNav={false}
                  filters={filters}
                  onFiltersChange={handleFiltersChange}
                  distance={distanceRadius}
                  onDistanceChange={handleDistanceChange}
                  sortMode={sortMode}
                  onSortModeChange={handleSortModeChange}
                  onHidePress={handleHidePress}
                />
              </div>
            )}
            {/* Kept mounted (hidden) like ListView/MapView above — see the
                mobile branch's SavedView for why. */}
            <div className="desktop-page-root" style={{ width: '100%', display: effectiveTab === 'saved' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <SavedView
                isActive={effectiveTab === 'saved'}
                spots={visibleSpots}
                saved={saved}
                onSavePress={handleSavePress}
                onSpotClick={handleSpotClick}
                onAddSpot={openAdd}
                onSearch={openSearch}
                showNav={false}
                user={user}
                openListId={openListId}
                onOpenListIdHandled={() => setOpenListId(null)}
                onGoToFriends={handleGoToFriends}
                closeSubpagesSignal={tabTapSignal}
              />
            </div>
            {/* Kept mounted (hidden) like ListView/MapView/SavedView above —
                see the mobile branch's ProfileView for why. */}
            <div className="desktop-page-root" style={{ width: '100%', display: effectiveTab === 'profile' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <ProfileView
                isActive={effectiveTab === 'profile'}
                user={user}
                spots={spots}
                onAddSpot={openAdd}
                onSearch={openSearch}
                showNav={false}
                userLocation={userLocation}
                locationPermission={locationPermission}
                requestLocation={requestLocation}
                saved={saved}
                onSavePress={handleSavePress}
                onSpotClick={handleSpotClick}
                onListClick={handleListClick}
                notifications={notifications}
                unreadCount={unreadCount}
                notifLoading={notifLoading}
                notifHasMore={notifHasMore}
                onFetchNotifications={fetchNotifications}
                onMarkNotificationRead={markRead}
                onMarkAllNotificationsRead={markAllRead}
                closeSubpagesSignal={tabTapSignal}
                hiddenIds={hiddenIds}
                onUnhideSpot={unhideSpot}
                openTrickListId={openTrickListId}
                onOpenTrickListIdHandled={() => setOpenTrickListId(null)}
                onTrickListClick={handleTrickListClick}
                openFriends={openFriends}
                onOpenFriendsHandled={() => setOpenFriends(false)}
              />
            </div>
            {isPreviewOn() && (
              <div className="desktop-page-root" style={{ width: '100%', display: effectiveTab === 'home' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <HomeFeed
                  isActive={effectiveTab === 'home'}
                  user={user}
                  friendIds={friendIds}
                  userLocation={userLocation}
                  onSpotClick={handleSpotClick}
                  onSearch={openSearch}
                  onAddSpot={openAdd}
                  onGoProfile={goToProfile}
                  onSpotsTab={() => handleTabChange('spots')}
                />
              </div>
            )}
          </div>

          {/* Spots view toggle pill for desktop */}
          {effectiveTab === 'spots' && (
            <div style={{ position: 'fixed', bottom: 'var(--desktop-nav-clearance)', left: '50%', transform: 'translateX(-50%)', zIndex: LAYERS.FLOATING_CONTROL }}>
              <div ref={spotsToggleTrackRef} style={{ position: 'relative', display: 'flex', background: '#d4785a', borderRadius: 50, padding: '4px 5px', gap: 3, boxShadow: '0 3px 14px rgba(0,0,0,0.28)' }}>
                <div ref={spotsToggleThumbRef} style={{ position: 'absolute', top: 4, bottom: 4, left: 0, borderRadius: 50, background: '#fff', transition: 'transform 340ms cubic-bezier(.32,.9,.36,1)', zIndex: LAYERS.FLOATING_CONTROL }} />
                <div ref={el => { spotsToggleSegmentRefs.current.list = el }} onClick={() => handleSpotsViewChange('list')} style={{ position: 'relative', zIndex: LAYERS.FLOATING_CONTROL + 1, padding: '6px 18px', borderRadius: 50, color: spotsView === 'list' ? '#d4785a' : 'rgba(255,255,255,0.9)', fontSize: 11, fontWeight: 700, letterSpacing: 0.5, cursor: 'pointer', userSelect: 'none' }}>LIST</div>
                <div ref={el => { spotsToggleSegmentRefs.current.map = el }} onClick={() => handleSpotsViewChange('map')} style={{ position: 'relative', zIndex: LAYERS.FLOATING_CONTROL + 1, padding: '6px 18px', borderRadius: 50, color: spotsView === 'map' ? '#d4785a' : 'rgba(255,255,255,0.9)', fontSize: 11, fontWeight: 700, letterSpacing: 0.5, cursor: 'pointer', userSelect: 'none' }}>MAP</div>
              </div>
            </div>
          )}

          {/* Floating bottom nav pill */}
          <div className="desktop-float-nav">
              {getNavTabs().map(({ id, label, Icon }) => (
                <div
                  key={id}
                  className={`tab-item ${effectiveTab === id ? 'active' : ''}`}
                  onClick={() => handleTabChange(id)}
                  style={{ flex: 1 }}
                >
                  {id === 'profile' ? (
                    <div style={{ position: 'relative', flexShrink: 0 }}>
                      <InitialsAvatar
                        avatarUrl={profileAvatar}
                        initials={profileInitials}
                        size={33}
                        bg="#d4785a"
                        ring={tab === 'profile' ? '0 0 0 2.5px #fff' : '0 0 0 2.5px rgba(255,255,255,0.3)'}
                      />
                      {unreadCount > 0 && (
                        <div style={{ position: 'absolute', top: -4, right: -4, minWidth: 16, height: 16, borderRadius: 8, background: '#d4785a', border: '2px solid #FDF8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px' }}>
                          <span style={{ fontSize: 8, fontWeight: 900, color: '#fff', lineHeight: 1 }}>{unreadCount > 99 ? '99+' : String(unreadCount)}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <Icon color="#ffffff" size={36} filled={tab === id} />
                  )}
                  <span className="tab-label">{label}</span>
                </div>
              ))}
            </div>
        </>
      ) : (
        <>
          <SafeAreaTop />
          {!showAdd && (
            <>
              <div style={{ display: effectiveTab === 'spots' && spotsView === 'list' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <ListView
                  isActive={effectiveTab === 'spots' && spotsView === 'list'}
                  spots={filteredByDistance}
                  loading={loading}
                  saved={saved}
                  onSavePress={handleSavePress}
                  onSpotClick={handleSpotClick}
                  onAddSpot={openAdd}
                  onSearch={openSearch}
                  searchOverlay={searchOverlay}
                  searchLocation={searchLocation}
                  onClearSearch={handleClearSearch}
                  filters={filters}
                  onFiltersChange={handleFiltersChange}
                  distance={distanceRadius}
                  onDistanceChange={handleDistanceChange}
                  onHidePress={handleHidePress}
                  sortMode={sortMode}
                  onSortModeChange={handleSortModeChange}
                  locationPermission={locationPermission}
                />
              </div>
              {/* [FLAG] Friend activity feed — only mounted when flag is on */}
              {isPreviewOn() && user && (
                <div style={{ display: effectiveTab === 'spots' && spotsView === 'friends' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                  <FriendActivityFeed
                    isActive={effectiveTab === 'spots' && spotsView === 'friends'}
                    user={user}
                    friendIds={friendIds}
                    onSpotClick={handleSpotClick}
                  />
                </div>
              )}
              {/* Kept mounted (hidden via display:none) like ListView/MapView
                  above, instead of conditionally rendered — unmounting and
                  remounting the whole Saved tab on every switch (teardown +
                  rebuild of its DOM, listeners, fetches) measured as real
                  cost on a real account's data, independent of any React
                  render-count/memoization concern. */}
              <div style={{ display: effectiveTab === 'saved' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <SavedView
                  isActive={effectiveTab === 'saved'}
                  spots={visibleSpots}
                  saved={saved}
                  onSavePress={handleSavePress}
                  onSpotClick={handleSpotClick}
                  onAddSpot={openAdd}
                  onSearch={openSearch}
                  searchOverlay={searchOverlay}
                  user={user}
                  openListId={openListId}
                  onOpenListIdHandled={() => setOpenListId(null)}
                  onGoToFriends={handleGoToFriends}
                  closeSubpagesSignal={tabTapSignal}
                />
              </div>
              {/* Kept mounted (hidden) like ListView/MapView/SavedView
                  above — unmounting and remounting Profile on every tab
                  switch discards and rebuilds its DOM/listeners for no
                  reason; its own fetches are cached and isActive-gated
                  (see ProfileView.jsx) so staying mounted does no
                  background work while hidden. */}
              <div style={{ display: effectiveTab === 'profile' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <ProfileView
                  isActive={effectiveTab === 'profile'}
                  user={user}
                  spots={spots}
                  onAddSpot={openAdd}
                  onSearch={openSearch}
                  searchOverlay={searchOverlay}
                  userLocation={userLocation}
                  locationPermission={locationPermission}
                  requestLocation={requestLocation}
                  saved={saved}
                  onSavePress={handleSavePress}
                  onSpotClick={handleSpotClick}
                  onListClick={handleListClick}
                  notifications={notifications}
                  unreadCount={unreadCount}
                  notifLoading={notifLoading}
                  notifHasMore={notifHasMore}
                  onFetchNotifications={fetchNotifications}
                  onMarkNotificationRead={markRead}
                  onMarkAllNotificationsRead={markAllRead}
                  closeSubpagesSignal={tabTapSignal}
                  hiddenIds={hiddenIds}
                  onUnhideSpot={unhideSpot}
                  openTrickListId={openTrickListId}
                  onOpenTrickListIdHandled={() => setOpenTrickListId(null)}
                  onTrickListClick={handleTrickListClick}
                  openFriends={openFriends}
                  onOpenFriendsHandled={() => setOpenFriends(false)}
                />
              </div>
              <div style={{ display: effectiveTab === 'home' ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <HomeFeed
                  isActive={effectiveTab === 'home'}
                  user={user}
                  friendIds={friendIds}
                  userLocation={userLocation}
                  onSpotClick={handleSpotClick}
                  onSearch={openSearch}
                  onAddSpot={openAdd}
                  onGoProfile={goToProfile}
                  onSpotsTab={() => handleTabChange('spots')}
                />
              </div>
            </>
          )}

          {/* MapView keep-alive — outside !showAdd so AddSpot never unmounts it */}
          {mapEverOpened && (
            <div style={{
              position: 'fixed',
              inset: 0,
              display: isMapActive && !showAdd ? 'flex' : 'none',
              flexDirection: 'column',
              zIndex: LAYERS.PAGE_CONTENT + 2,
            }}>
              <MapView
                isActive={isMapActive && !showAdd}
                spots={filteredByDistance}
                saved={saved}
                onSavePress={handleSavePress}
                onSpotClick={handleSpotClick}
                onAddSpot={openAdd}
                userLocation={userLocation}
                searchLocation={searchLocation}
                onClearSearch={handleClearSearch}
                onSearch={openSearch}
                searchOverlay={searchOverlay}
                filters={filters}
                onFiltersChange={handleFiltersChange}
                distance={distanceRadius}
                onDistanceChange={handleDistanceChange}
                sortMode={sortMode}
                onSortModeChange={handleSortModeChange}
                onHidePress={handleHidePress}
              />
            </div>
          )}

          {/* Spots view toggle pill — above tab bar, only when on spots tab */}
          {effectiveTab === 'spots' && !showAdd && (
            <div style={{ position: 'absolute', bottom: 'calc(max(env(safe-area-inset-bottom), 24px) + 84px)', left: 0, right: 0, display: 'flex', justifyContent: 'center', zIndex: LAYERS.FLOATING_CONTROL, pointerEvents: 'none' }}>
              <div ref={spotsToggleTrackRef} style={{ position: 'relative', display: 'flex', background: '#d4785a', borderRadius: 50, padding: '4px 5px', gap: 3, boxShadow: '0 3px 14px rgba(0,0,0,0.28)', pointerEvents: 'all' }}>
                <div ref={spotsToggleThumbRef} style={{ position: 'absolute', top: 4, bottom: 4, left: 0, borderRadius: 50, background: '#fff', transition: 'transform 340ms cubic-bezier(.32,.9,.36,1)', zIndex: LAYERS.FLOATING_CONTROL }} />
                <div ref={el => { spotsToggleSegmentRefs.current.list = el }} onClick={() => handleSpotsViewChange('list')} style={{ position: 'relative', zIndex: LAYERS.FLOATING_CONTROL + 1, padding: '6px 18px', borderRadius: 50, color: spotsView === 'list' ? '#d4785a' : 'rgba(255,255,255,0.9)', fontSize: 11, fontWeight: 700, letterSpacing: 0.5, cursor: 'pointer', userSelect: 'none' }}>LIST</div>
                <div ref={el => { spotsToggleSegmentRefs.current.map = el }} onClick={() => handleSpotsViewChange('map')} style={{ position: 'relative', zIndex: LAYERS.FLOATING_CONTROL + 1, padding: '6px 18px', borderRadius: 50, color: spotsView === 'map' ? '#d4785a' : 'rgba(255,255,255,0.9)', fontSize: 11, fontWeight: 700, letterSpacing: 0.5, cursor: 'pointer', userSelect: 'none' }}>MAP</div>
              </div>
            </div>
          )}

          {/* .tab-bar's own CSS class is already LAYERS.BOTTOM_NAV, above the
              spot overlay unconditionally — same as the old standalone
              SpotPage.jsx, which rendered its own TabBar. Faded out (opacity
              + transform only, so its own position:fixed is untouched) while
              the on-screen keyboard is open, so it never sits on top of it. */}
          <TabBar
              active={effectiveTab}
              onChange={handleTabChange}
              user={user}
              profileAvatar={profileAvatar}
              profileInitials={profileInitials}
              notificationCount={unreadCount}
              style={{
                opacity: isKeyboardOpen ? 0 : 1,
                transform: isKeyboardOpen ? 'translateY(100%)' : 'translateY(0)',
                transition: 'opacity 150ms, transform 150ms',
                pointerEvents: isKeyboardOpen ? 'none' : 'auto',
              }}
            />

          {toast && createPortal(
            <div style={{ position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 16px)', left: 16, right: 16, zIndex: LAYERS.TOAST, background: '#2a1e14', color: '#fff', padding: '12px 16px', borderRadius: 10, fontSize: 12, fontWeight: 700, textAlign: 'center', fontFamily: 'Barlow, sans-serif', boxShadow: '0 4px 16px rgba(0,0,0,0.3)', letterSpacing: 0.3 }}>
              {toast}
            </div>,
            document.body
          )}

          {showAuthPrompt && createPortal(<AuthPromptModal onClose={() => setShowAuthPrompt(false)} onGoProfile={goToProfile} />, document.body)}
          {showLocationPopup && createPortal(
            <LocationPermissionPopup
              onTurnOn={() => { dismissLocationPopup(); handleTurnOnLocation() }}
              onDismiss={dismissLocationPopup}
            />,
            document.body
          )}
        </>
      )}

      {/* Spot overlay — renders on top of whichever tab is showing underneath
          instead of replacing App (see main.jsx: /spot/:slug and /spots/:slug
          both fall through to this same route, so App, its kept-alive
          ListView/MapView, and all already-loaded data stay mounted the
          entire time). A full-screen takeover, same as the old standalone
          SpotPage route looked, just layered instead of swapped.
          LAYERS.SPOT_OVERLAY sits above every full-screen page (Spots
          Added/Hidden Spots/Trick List/Friends/Settings and its sub-pages/
          Notifications, all LAYERS.FULL_SCREEN_PAGE) so opening a spot
          from any of them covers it instead of opening invisibly
          underneath. The bottom nav, every sheet/popup, and every
          confirmation dialog sit above this same tier unconditionally —
          see src/lib/layers.js. */}
      {spotMatch && (
        <div style={{ position: 'fixed', inset: 0, zIndex: LAYERS.SPOT_OVERLAY, background: '#FDF8F0' }}>
          <SpotOverlay
            slug={spotSlug}
            user={user}
            saved={saved}
            hiddenIds={hiddenIds}
            unhideSpot={unhideSpot}
            onBack={handleSpotBack}
            onGoProfile={() => { goToProfile(); if (user) navigate('/') }}
            onGoAuth={() => setShowAuth(true)}
            onSavePress={handleSavePress}
            sheetPad={spotSheetPad}
            onSheetPad={setSpotSheetPad}
            userLocation={userLocation}
          />
        </div>
      )}

      {/* AddSpot — single portal instance outside the isDesktop branch; React identity
          is preserved when the viewport crosses the mobile/desktop threshold.
          LAYERS.SHEET, same tier Edit Spot already uses — above
          LAYERS.BOTTOM_NAV so the desktop floating nav (and the mobile tab
          bar) can never cover it; both are also hidden outright while this
          is open (see showAdd checks on each). */}
      {showAdd && createPortal(
        <div
          style={isDesktop
            ? { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: LAYERS.SHEET, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 16px', overflowY: 'auto' }
            : { position: 'fixed', inset: 0, zIndex: LAYERS.SHEET }
          }
          onClick={isDesktop ? () => setShowAdd(false) : undefined}
        >
          <div
            style={isDesktop
              ? { background: '#FDF8F0', borderRadius: 12, overflow: 'hidden', width: '100%', maxWidth: 'var(--desktop-content-max-width)', maxHeight: 'calc(100dvh - 48px)', display: 'flex', flexDirection: 'column', position: 'relative' }
              : { height: '100%', background: '#FDF8F0', display: 'flex', flexDirection: 'column' }
            }
            onClick={isDesktop ? e => e.stopPropagation() : undefined}
          >
            <AddSpot onClose={() => setShowAdd(false)} onSuccess={handleAddSuccess} user={user} onGoProfile={goToProfile} userLocation={userLocation} locationPermission={locationPermission} />
          </div>
        </div>,
        document.body
      )}

      {/* SaveToListModal/hideConfirmModal are reachable from an open spot
          (its own save/hide buttons) as well as from list cards elsewhere —
          the shared LAYERS.SHEET/LAYERS.CONFIRM tiers already sit above the
          spot overlay unconditionally, so no per-instance override is
          needed either way. */}
      {saveModalSpot && (
        <SaveToListModal
          spot={saveModalSpot}
          user={user}
          onClose={() => setSaveModalSpot(null)}
        />
      )}

      {hideConfirmModal}

      {/* Always above everything — the sign-in takeover should never be
          reachable-but-hidden behind any other page or the spot overlay. */}
      {showAuth && <AuthScreen onClose={() => setShowAuth(false)} />}
    </>
  )
}
