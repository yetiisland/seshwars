import { useState, useRef, useEffect, useMemo, useCallback, forwardRef, useImperativeHandle } from 'react'
import { createPortal } from 'react-dom'
import Map, { Marker, NavigationControl } from 'react-map-gl'
import { supabase } from '../lib/supabase'
import { siteOrigin } from '../lib/siteUrl'
import { ShareIcon, BookmarkIcon, PencilIcon, FriendsIcon, TrickListIcon, MultiSpotIcon, SunIcon, IconBox, SettingsIcon } from '../components/Icons'
import AddFriendButton from '../components/AddFriendButton'
import PhotosSection from '../components/PhotosSection'
import SpotFormFields from '../components/SpotFormFields'
import ClipsSection from '../components/ClipsSection'
import ReviewsSection from '../components/ReviewsSection'
import ReportSection from '../components/ReportSection'
import CommentsSection from '../components/CommentsSection'
import { SendToFriendsContent } from '../components/SendToFriendsSheet'
import AddToTrickListSheet from '../components/AddToTrickListSheet'
import { slugify } from '../utils/slugify'
import { compressImage } from '../utils/compressImage'
import { checkImageModeration } from '../utils/moderation'
import { transformImageUrl } from '../utils/imageUrl'
import TermsOfService from './TermsOfService'
import { isAdminUser } from '../lib/admin'
import { haversineDistance } from '../hooks/useGeolocation'
import AddedByCard from '../components/AddedByCard'
import SpotCreditSheet from '../components/SpotCreditSheet'
import { deriveCreditLabel, normalizeCreditUrl } from '../lib/spotCredit'
import { SPOT_FIELDS } from '../lib/spotFields'
import { mergeSpotIntoCache, removeSpotFromCache } from '../hooks/useSpots'
import { useAddressConfirmation } from '../hooks/useAddressConfirmation'
import { SpotPin, getSpotPinColors } from './MapView'
import SpotCoverImage from '../components/SpotCoverImage'
import MapAttributionButton from '../components/MapAttributionButton'
import SatelliteToggle from '../components/SatelliteToggle'
import SpotSaveErrorModal from '../components/SpotSaveErrorModal'
import useBlurOnScroll from '../hooks/useBlurOnScroll'
import { validateSpotForm, friendlySaveErrorMessage } from '../lib/spotSaveValidation'
import { LAYERS } from '../lib/layers'
import { buildStaticMapUrl, clampStaticMapDimension, STATIC_MAP_ZOOM } from '../lib/staticMap'
import { coverCropStyle } from '../lib/coverCrop'
import { PIN_ANCHOR } from '../lib/pinConfig'
import { isPreviewOn } from '../lib/featureFlags'
import CommunityPhotoModal from '../components/CommunityPhotoModal'
import { dbg } from '../lib/debugLog'

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN
const MAX_PHOTO_BYTES = 25 * 1024 * 1024
const normalizeType = (t) => (t === 'Park' ? 'Skatepark' : t)
const VISIBILITY_OPTIONS = [
  { value: 'public', label: 'Public', desc: 'Visible to everyone on the map and list' },
  { value: 'unlisted', label: 'Friends Only (Unlisted)', desc: 'Hidden from the map. Your friends and anyone with the link can see it.' },
  { value: 'private', label: 'Private', desc: 'Only you can see it' },
]
const BOTTOM_PAD = 'calc(80px + env(safe-area-inset-bottom))'

function bustBadgeStyle(rating) {
  if (rating === 'No Bust') return { background: '#4a7a3a', color: '#ffffff', border: '1px solid #3d6830' }
  if (rating === 'Bust') return { background: '#c0453a', color: '#ffffff', border: '1px solid #a83830' }
  if (rating === 'Medium Bust' || rating === 'Weekends Only' || rating === 'Weekdays Only') return { background: '#c8a020', color: '#ffffff', border: '1px solid #b08818' }
  return { background: '#3D4454', color: '#FFFFFF', border: '1px solid #2e3344' }
}

const SpotDetail = forwardRef(function SpotDetail({ spot, saved, onSavePress, onBack, onEditSuccess, onSearch, user, onGoProfile, isHidden, onUnhidePress, onHidePress, sheetPad = 0, scrollToCommentId, scrollToComments, userLocation }, ref) {
  // ── Photo / hero state ────────────────────────────────────────
  const [photoIndex, setPhotoIndex] = useState(0)
  const [dragX, setDragX] = useState(0)
  const [transitioning, setTransitioning] = useState(false)
  const [shareCopied, setShareCopied] = useState(false)
  const [showShareSheet, setShowShareSheet] = useState(false)
  const [showTrickSheet, setShowTrickSheet] = useState(false)
  const [shareSheetMode, setShareSheetMode] = useState('choice') // 'choice' | 'friends'
  const [sendToast, setSendToast] = useState('')
  const [showCreditSheet, setShowCreditSheet] = useState(false)
  const [creditError, setCreditError] = useState('')
  const touchStartX = useRef(null)
  const touchStartY = useRef(null)
  const dragging = useRef(false)

  // ── Lightbox ──────────────────────────────────────────────────
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState(0)
  const [lbDragX, setLbDragX] = useState(0)
  const [lbTransitioning, setLbTransitioning] = useState(false)
  const [lbScale, setLbScaleState] = useState(1)
  const [lbPanX, setLbPanX] = useState(0)
  const [lbPanY, setLbPanY] = useState(0)

  const lbScaleRef = useRef(1)
  const lbTouchStartX = useRef(null)
  const lbTouchStartY = useRef(null)
  const lbDragging = useRef(false)
  const lbPinchActive = useRef(false)
  const lbPinchStartDist = useRef(null)
  const lbPinchStartScale = useRef(1)
  const lbPanStartX = useRef(null)
  const lbPanStartY = useRef(null)
  const lbLastTapTime = useRef(0)
  const lbLastTapPos = useRef({ x: 0, y: 0 })

  const setLbScale = (v) => { lbScaleRef.current = v; setLbScaleState(v) }
  const resetLbZoom = () => { setLbScale(1); setLbPanX(0); setLbPanY(0) }

  // ── Publisher avatar ──────────────────────────────────────────
  // Always start empty and fill from profiles table so we show the CURRENT username/avatar,
  // not whatever snapshot was stored in added_by at creation time.
  const [publisherAvatar, setPublisherAvatar] = useState(null)
  const [publisherInitial, setPublisherInitial] = useState('')
  const [publisherUsername, setPublisherUsername] = useState('')
  const [publisherFetched, setPublisherFetched] = useState(false)
  const [publisherFriendship, setPublisherFriendship] = useState(null)

  // ── Edit state ────────────────────────────────────────────────
  const [showMapsModal, setShowMapsModal] = useState(false)
  const [showTos, setShowTos] = useState(false)
  const [showMapFullscreen, setShowMapFullscreen] = useState(false)
  const [showEditAuth, setShowEditAuth] = useState(false)
  const [editPassword, setEditPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [showEditForm, setShowEditForm] = useState(false)
  const [editForm, setEditForm] = useState(null)
  const [editPhotos, setEditPhotos] = useState([])
  const [editCoverCrop, setEditCoverCrop] = useState(null)
  const [localCoverCrop, setLocalCoverCrop] = useState(() => spot.cover_crop ?? null)
  const [editSaving, setEditSaving] = useState(false)
  const [editPhotoError, setEditPhotoError] = useState('')
  const [editSaveProblems, setEditSaveProblems] = useState([])
  const [editFieldErrors, setEditFieldErrors] = useState({})
  const editFieldRefs = useRef({})
  const editLocationSectionRef = useRef(null)
  const editAddressInputRef = useRef(null)
  const editAddressScrollDismiss = useBlurOnScroll(editAddressInputRef)
  const editSuggestionPointerRef = useRef(null)
  const [modActionError, setModActionError] = useState('')
  const [skateableAgainError, setSkateableAgainError] = useState('')
  const [editUploading, setEditUploading] = useState(false)
  const editFileRef = useRef()
  const [editMapCenter, setEditMapCenter] = useState({ longitude: -104.9903, latitude: 39.7392, zoom: 13 })
  // proximityRef is updated every render so the Search Box suggest call always
  // uses the latest position without needing to be in the hook's dep array.
  const editProximityRef = useRef(null)
  editProximityRef.current = userLocation || editMapCenter || null
  // Suggestion-select recenters via the onConfirm callback below (coordinates
  // only arrive after the Search Box retrieve call completes, not at click
  // time). Coordinate entry resolves inside the hook with the same path.
  // Pin drag/tap deliberately don't recenter.
  const editAddr = useAddressConfirmation((lat, lng, source) => {
    if (source === 'coordinates' || source === 'suggestion') setEditMapCenter({ longitude: lng, latitude: lat, zoom: 16 })
  }, editProximityRef)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [showHideModal, setShowHideModal] = useState(false)
  const [hideModalClosing, setHideModalClosing] = useState(false)
  const [hideError, setHideError] = useState('')
  const [showUnhideModal, setShowUnhideModal] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [liveReport, setLiveReport] = useState(null)
  const [fsMapSatellite, setFsMapSatellite] = useState(true)
  const [avgRating, setAvgRating] = useState(spot.avg_rating ?? null)
  const [reviewCount, setReviewCount] = useState(spot.rating_count ?? 0)
  // Stable identity — ReviewsSection's own loadReviews() depends on this
  // prop (so it can refetch if the callback itself ever changed), and an
  // inline function recreated on every SpotDetail render was making that
  // effect refire on every unrelated re-render (any state change anywhere
  // in this large component), resetting the in-progress written-review
  // textarea mid-keystroke every time.
  const handleStatsChange = useCallback((avg, count) => { setAvgRating(avg); setReviewCount(count) }, [])
  const [modStatus, setModStatus] = useState(spot.moderation_status || 'approved')
  const scrollAreaRef = useRef()

  // ── Community photos ──────────────────────────────────────────
  const [communityPhotos, setCommunityPhotos] = useState([])
  const [communityPhotosAvailable, setCommunityPhotosAvailable] = useState(false)
  const [showAddCommunityPhoto, setShowAddCommunityPhoto] = useState(false)
  const [communityPhotoToast, setCommunityPhotoToast] = useState('')
  const addPhotoButtonRef = useRef()

  // Log unhandled errors from this page
  useEffect(() => {
    const onErr = (e) => dbg('window_error', { message: e.message, source: e.filename, line: e.lineno })
    const onUnhandled = (e) => dbg('unhandled_rejection', { reason: String(e.reason) })
    window.addEventListener('error', onErr)
    window.addEventListener('unhandledrejection', onUnhandled)
    return () => {
      window.removeEventListener('error', onErr)
      window.removeEventListener('unhandledrejection', onUnhandled)
    }
  }, [])

  // ── Likes (Part 4 [FLAG]) ─────────────────────────────────────
  const [likeCount, setLikeCount] = useState(0)
  const [likedByMe, setLikedByMe] = useState(false)
  const [likesAvailable, setLikesAvailable] = useState(false)
  const [showLikeAnimation, setShowLikeAnimation] = useState(false)
  const likeOptimisticRef = useRef(false)
  const lastTapTimeRef = useRef(0)
  const commentsSectionRef = useRef(null)
  const clipsSectionRef = useRef(null)
  const [commentCount, setCommentCount] = useState(0)

  // Computed here (not read off spot.distance) so it never depends on
  // which source the spot object came from — router-state (has it,
  // computed client-side) or a fresh Supabase row (never has it, since
  // distance isn't a stored column) — same helper/formatting as every
  // SpotCard's own distance.
  const distance = useMemo(() => {
    if (!userLocation || spot.latitude == null || spot.longitude == null) return null
    return parseFloat(haversineDistance(userLocation.latitude, userLocation.longitude, spot.latitude, spot.longitude).toFixed(1))
  }, [userLocation, spot.latitude, spot.longitude])

  const ownerPhotos = spot.photos || []

  // Load approved community photos; detect if the table exists yet.
  useEffect(() => {
    let cancelled = false
    async function load() {
      const { data, error } = await supabase
        .from('spot_community_photos')
        .select('photo_url')
        .eq('spot_id', spot.id)
        .eq('moderation_status', 'approved')
        .order('created_at', { ascending: true })
      if (cancelled) return
      if (error) {
        // 42P01 = relation does not exist — table not migrated yet
        if (error.code === '42P01' || error.message?.includes('does not exist')) {
          setCommunityPhotosAvailable(false)
        }
        return
      }
      setCommunityPhotosAvailable(true)
      setCommunityPhotos(data || [])
    }
    load()
    return () => { cancelled = true }
  }, [spot.id])

  // Load like count + whether this user has liked the spot.
  useEffect(() => {
    let cancelled = false
    async function loadLikes() {
      const { data, error } = await supabase
        .from('spot_likes')
        .select('user_id')
        .eq('spot_id', spot.id)
      if (cancelled) return
      if (error) {
        if (error.code === '42P01' || error.message?.includes('does not exist')) {
          setLikesAvailable(false)
        }
        return
      }
      setLikesAvailable(true)
      setLikeCount(data?.length ?? 0)
      if (user) setLikedByMe(data?.some(r => r.user_id === user.id) ?? false)
    }
    loadLikes()
    return () => { cancelled = true }
  }, [spot.id, user?.id])

  const handleLike = useCallback(async () => {
    if (!user) { onGoProfile?.(); return }
    if (!likesAvailable) return
    const wasLiked = likedByMe
    // Optimistic update
    setLikedByMe(!wasLiked)
    setLikeCount(c => wasLiked ? Math.max(0, c - 1) : c + 1)
    if (!wasLiked) {
      const { error } = await supabase
        .from('spot_likes')
        .insert({ spot_id: spot.id, user_id: user.id })
      if (error) { setLikedByMe(wasLiked); setLikeCount(c => wasLiked ? c + 1 : Math.max(0, c - 1)) }
    } else {
      const { error } = await supabase
        .from('spot_likes')
        .delete()
        .eq('spot_id', spot.id)
        .eq('user_id', user.id)
      if (error) { setLikedByMe(wasLiked); setLikeCount(c => wasLiked ? Math.max(0, c - 1) : c + 1) }
    }
  }, [user, likesAvailable, likedByMe, spot.id, onGoProfile])

  const isAdmin = isAdminUser(user)
  const isOwner = !!user && user.id === spot.added_by
  const hasCoords = spot.latitude && spot.longitude

  const photos = useMemo(
    () => [...ownerPhotos, ...communityPhotos.map((c) => c.photo_url)],
    [ownerPhotos, communityPhotos]
  )
  const showAddTile = isPreviewOn() && communityPhotosAvailable && !!user && spot.visibility === 'public'
  const showSatSlide = isPreviewOn() && hasCoords

  // Single source of truth for every slide in the cover/thumbnail/lightbox.
  const allSlides = useMemo(() => {
    const slides = photos.map((url) => ({ type: 'photo', url }))
    if (showSatSlide) slides.push({ type: 'satellite' })
    return slides
  }, [photos, showSatSlide])

  const totalSlides = allSlides.length
  const satSlideIndex = allSlides.findIndex(s => s.type === 'satellite')

  // Keep localCoverCrop in sync with spot.cover_crop from the server.
  // A hero-crop save writes through to the cache, so this effect also
  // picks up the result of a successful save without needing a full reload.
  useEffect(() => {
    setLocalCoverCrop(spot.cover_crop ?? null)
  }, [spot.cover_crop])

  // Desktop-only affordance: Escape closes the lightbox, left/right arrow
  // keys step between photos. Mobile has no physical keyboard, so this is
  // additive and can't affect the existing swipe/dot-tap navigation there.
  useEffect(() => {
    if (!lightboxOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') { setLightboxOpen(false); resetLbZoom() }
      else if (e.key === 'ArrowLeft' && lightboxIndex > 0) { setLbTransitioning(true); setLightboxIndex(i => i - 1); resetLbZoom() }
      else if (e.key === 'ArrowRight' && lightboxIndex < allSlides.length - 1) { setLbTransitioning(true); setLightboxIndex(i => i + 1); resetLbZoom() }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightboxOpen, lightboxIndex, photos.length])

  // ── Location static image ─────────────────────────────────────
  // Measures the Location container's own rendered size (so the Static
  // Images API request — and its URL, and the browser cache entry for it —
  // exactly matches what's on screen) instead of hardcoding a width.
  const locationMapRef = useRef(null)
  const [locationImgSize, setLocationImgSize] = useState(null) // { width, height } | null
  const [locationImgLoaded, setLocationImgLoaded] = useState(false)
  const [locationImgError, setLocationImgError] = useState(false)

  useEffect(() => {
    if (!hasCoords) return
    const el = locationMapRef.current
    if (!el) return
    const measure = () => {
      const rect = el.getBoundingClientRect()
      const width = clampStaticMapDimension(rect.width)
      const height = clampStaticMapDimension(rect.height)
      if (rect.width <= 0 || rect.height <= 0) return
      setLocationImgSize(prev => (prev && prev.width === width && prev.height === height) ? prev : { width, height })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hasCoords])

  const locationStaticImgUrl = useMemo(() => {
    if (!hasCoords || !locationImgSize) return null
    return buildStaticMapUrl(spot.longitude, spot.latitude, locationImgSize.width, locationImgSize.height)
  }, [hasCoords, spot.longitude, spot.latitude, locationImgSize])

  // ── Data fetching ─────────────────────────────────────────────
  useEffect(() => {
    if (!spot.id) return

    // Publisher profile
    if (spot.added_by) {
      const query = supabase.from('profiles').select('avatar_url, first_name, username').eq('id', spot.added_by).maybeSingle()
      query.then(({ data }) => {
        if (data) {
          if (data.avatar_url) setPublisherAvatar(data.avatar_url)
          if (data.first_name) setPublisherInitial(data.first_name[0].toUpperCase())
          if (data.username) setPublisherUsername(data.username)
          else if (data.first_name) setPublisherUsername(data.first_name)
          setPublisherFetched(true)
        } else {
          if (isOwner && user?.id) {
            supabase.from('profiles').select('avatar_url, first_name, username').eq('id', user.id).maybeSingle()
              .then(({ data: d }) => {
                if (d?.avatar_url) setPublisherAvatar(d.avatar_url)
                if (d?.first_name) setPublisherInitial(d.first_name[0].toUpperCase())
                if (d?.username) setPublisherUsername(d.username)
                else if (d?.first_name) setPublisherUsername(d.first_name)
                setPublisherFetched(true)
              })
          } else {
            setPublisherFetched(true)
          }
        }
      })
    } else {
      setPublisherFetched(true)
    }
  }, [spot.id, user?.id])

  // ── Trick list sheet data — fetched as soon as the spot page loads
  // (not when the sheet opens), so AddToTrickListSheet can derive its
  // initial draft state synchronously at mount and the sheet opens at its
  // final height instead of growing mid-animation once a fetch resolves.
  // Also refetched on seshwars:tricks-changed so the next open reflects any
  // save made elsewhere (or by this sheet itself).
  const [trickSheetData, setTrickSheetData] = useState({ trickLists: [], memberListIds: new Set(), tricks: [] })
  useEffect(() => {
    let cancelled = false
    const fetchTrickSheetData = async () => {
      if (!user?.id || !spot.id) { setTrickSheetData({ trickLists: [], memberListIds: new Set(), tricks: [] }); return }
      const [listsRes, membershipRes, tricksRes] = await Promise.all([
        supabase.from('trick_lists').select('*').eq('user_id', user.id).order('created_at', { ascending: false }),
        supabase.from('trick_list_spots').select('list_id').eq('spot_id', spot.id),
        supabase.from('user_tricks').select('*').eq('user_id', user.id).eq('spot_id', spot.id),
      ])
      if (cancelled) return
      setTrickSheetData({
        trickLists: listsRes.data || [],
        memberListIds: new Set((membershipRes.data || []).map(r => r.list_id)),
        tricks: tricksRes.data || [],
      })
    }
    fetchTrickSheetData()
    window.addEventListener('seshwars:tricks-changed', fetchTrickSheetData)
    return () => { cancelled = true; window.removeEventListener('seshwars:tricks-changed', fetchTrickSheetData) }
  }, [spot.id, user?.id])

  // ── Friendship status for the publisher (for AddedByCard) ──
  useEffect(() => {
    setPublisherFriendship(null)
    if (!user?.id || !spot.added_by || spot.added_by === user.id) return
    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(spot.added_by)
    if (!isUUID) return
    // Single query covering both directions of the pair (viewer/publisher
    // could be either requester or addressee) instead of two round trips.
    supabase
      .from('friendships')
      .select('id, status, requester_id')
      .or(`and(requester_id.eq.${user.id},addressee_id.eq.${spot.added_by}),and(requester_id.eq.${spot.added_by},addressee_id.eq.${user.id})`)
      .maybeSingle()
      .then(({ data }) => {
        setPublisherFriendship({
          status: data?.status ?? null,
          isRequester: data ? data.requester_id === user.id : false,
          friendshipId: data?.id ?? null,
        })
      })
  }, [spot.id, spot.added_by, user?.id])


  // ── Scroll to comments on mount (from feed comment tap) ──────
  useEffect(() => {
    if (!scrollToComments) return
    const t = setTimeout(() => {
      commentsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 700)
    return () => clearTimeout(t)
  }, [scrollToComments])

  // ── Hero photo swipe ──────────────────────────────────────────
  const onPhotoTouchStart = (e) => {
    touchStartX.current = e.touches[0].clientX
    touchStartY.current = e.touches[0].clientY
    dragging.current = false
    setTransitioning(false)
    setDragX(0)
  }
  const onPhotoTouchMove = (e) => {
    if (touchStartX.current === null || totalSlides <= 1) return
    const dx = e.touches[0].clientX - touchStartX.current
    const dy = e.touches[0].clientY - touchStartY.current
    if (!dragging.current) {
      if (Math.abs(dx) > Math.abs(dy) + 4) dragging.current = true
      else if (Math.abs(dy) > Math.abs(dx) + 4) { touchStartX.current = null; return }
    }
    if (dragging.current) setDragX(dx)
  }
  const onPhotoTouchEnd = () => {
    if (touchStartX.current === null) return
    const THRESH = 55
    let newIdx = photoIndex
    if (dragX < -THRESH && photoIndex < totalSlides - 1) newIdx++
    else if (dragX > THRESH && photoIndex > 0) newIdx--
    const wasTap = !dragging.current && Math.abs(dragX) < 8
    const currentSlide = allSlides[photoIndex]
    if (wasTap && currentSlide) {
      const now = Date.now()
      const isDoubleTap = now - lastTapTimeRef.current < 300
      lastTapTimeRef.current = now
      if (isPreviewOn() && isDoubleTap && likesAvailable && currentSlide.type === 'photo') {
        setShowLikeAnimation(true)
        setTimeout(() => setShowLikeAnimation(false), 800)
        if (!likedByMe) handleLike()
      } else if (!isDoubleTap) {
        setLightboxIndex(photoIndex)
        resetLbZoom()
        setLightboxOpen(true)
      }
    }
    setTransitioning(true)
    setPhotoIndex(newIdx)
    setDragX(0)
    touchStartX.current = null
    dragging.current = false
  }

  // ── Document-level tap logger for Add Photos button ───────────
  useEffect(() => {
    if (!showAddTile) return
    const listener = (e) => {
      const btn = addPhotoButtonRef.current
      if (!btn) return
      const r = btn.getBoundingClientRect()
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      const tx = e.changedTouches?.[0]?.clientX ?? 0
      const ty = e.changedTouches?.[0]?.clientY ?? 0
      const dist = Math.sqrt((tx - cx) ** 2 + (ty - cy) ** 2)
      if (dist > 40) return
      const hit = document.elementFromPoint(tx, ty)
      dbg('doc_touchend_near_add_button', {
        tapX: tx, tapY: ty, btnRect: { left: r.left, top: r.top, width: r.width, height: r.height },
        hitTag: hit?.tagName, hitId: hit?.id, hitClass: hit?.className,
      })
    }
    document.addEventListener('touchend', listener, { capture: true, passive: true })
    return () => document.removeEventListener('touchend', listener, { capture: true })
  }, [showAddTile])

  // ── Lightbox touch (swipe + pinch zoom) ───────────────────────
  const onLbTouchStart = (e) => {
    const touches = Array.from(e.touches)

    if (touches.length === 2) {
      lbPinchActive.current = true
      const dx = touches[0].clientX - touches[1].clientX
      const dy = touches[0].clientY - touches[1].clientY
      lbPinchStartDist.current = Math.sqrt(dx * dx + dy * dy)
      lbPinchStartScale.current = lbScaleRef.current
      lbTouchStartX.current = null
      return
    }

    lbPinchActive.current = false
    const touch = touches[0]

    // Double-tap to reset zoom
    const now = Date.now()
    if (
      now - lbLastTapTime.current < 300 &&
      Math.abs(touch.clientX - lbLastTapPos.current.x) < 40 &&
      Math.abs(touch.clientY - lbLastTapPos.current.y) < 40
    ) {
      resetLbZoom()
      lbLastTapTime.current = 0
      return
    }
    lbLastTapTime.current = now
    lbLastTapPos.current = { x: touch.clientX, y: touch.clientY }

    if (lbScaleRef.current > 1) {
      // Pan mode
      lbPanStartX.current = touch.clientX
      lbPanStartY.current = touch.clientY
      lbTouchStartX.current = null
    } else {
      // Swipe mode
      lbTouchStartX.current = touch.clientX
      lbTouchStartY.current = touch.clientY
      lbDragging.current = false
      setLbTransitioning(false)
      setLbDragX(0)
    }
  }

  const onLbTouchMove = (e) => {
    const touches = Array.from(e.touches)

    if (lbPinchActive.current && touches.length === 2) {
      const dx = touches[0].clientX - touches[1].clientX
      const dy = touches[0].clientY - touches[1].clientY
      const dist = Math.sqrt(dx * dx + dy * dy)
      const newScale = Math.min(4, Math.max(1, lbPinchStartScale.current * (dist / lbPinchStartDist.current)))
      setLbScale(newScale)
      if (newScale <= 1) { setLbPanX(0); setLbPanY(0) }
      return
    }

    if (touches.length !== 1) return
    const touch = touches[0]

    if (lbScaleRef.current > 1 && lbPanStartX.current !== null) {
      // Pan the zoomed image (delta approach)
      const dx = touch.clientX - lbPanStartX.current
      const dy = touch.clientY - lbPanStartY.current
      lbPanStartX.current = touch.clientX
      lbPanStartY.current = touch.clientY
      setLbPanX(prev => prev + dx)
      setLbPanY(prev => prev + dy)
      return
    }

    if (lbTouchStartX.current === null) return
    const dx = touch.clientX - lbTouchStartX.current
    const dy = touch.clientY - lbTouchStartY.current
    if (!lbDragging.current) {
      if (Math.abs(dx) > Math.abs(dy) + 4) lbDragging.current = true
      else if (Math.abs(dy) > Math.abs(dx) + 4) { lbTouchStartX.current = null; return }
    }
    if (lbDragging.current && allSlides.length > 1) setLbDragX(dx)
  }

  const onLbTouchEnd = (e) => {
    lbPinchActive.current = false
    lbPinchStartDist.current = null
    lbPanStartX.current = null
    lbPanStartY.current = null

    if (lbScaleRef.current > 1) {
      lbTouchStartX.current = null
      return
    }

    if (lbTouchStartX.current === null) return
    const dy = lbTouchStartY.current - e.changedTouches[0].clientY
    if (lbDragging.current) {
      let newIdx = lightboxIndex
      if (lbDragX < -55 && lightboxIndex < allSlides.length - 1) newIdx++
      else if (lbDragX > 55 && lightboxIndex > 0) newIdx--
      setLbTransitioning(true)
      setLightboxIndex(newIdx)
      setLbDragX(0)
      resetLbZoom()
    } else if (dy > 70) {
      setLightboxOpen(false)
      resetLbZoom()
    }
    lbTouchStartX.current = null
    lbDragging.current = false
  }

  // ── Edit helpers ──────────────────────────────────────────────
  const openEditForm = () => {
    setEditForm({
      title: spot.title || '',
      type: spot.type || '',
      features: [...(spot.features || [])],
      bust_rating: spot.bust_rating || '',
      lighting: spot.lighting || '',
      is_multi_spot: spot.is_multi_spot ? 'Yes' : 'No',
      description: spot.description || '',
      visibility: spot.visibility || 'public',
      credit_name: spot.credit_name || '',
      credit_url: spot.credit_url || '',
    })
    const photos = [...(spot.photos || [])]
    // Pre-seed the ref so the photos-change effect (which resets the crop
    // when the user swaps the cover mid-edit) doesn't fire on the initial
    // population and wipe out the crop we're about to set.
    prevEditCoverRef.current = photos[0] ?? null
    setEditPhotos(photos)
    setEditCoverCrop(spot.cover_crop ?? null)
    // An existing spot's own saved address/coordinates are the current
    // confirmed state of a real record, not an in-progress pick — treat
    // them as CONFIRMED on open so editing unrelated fields doesn't force
    // the owner to re-pick a location that was never touched.
    editAddr.hydrate({
      address: spot.address || '',
      latitude: spot.latitude,
      longitude: spot.longitude,
      confirmed: !!(spot.address && spot.latitude != null && spot.longitude != null),
    })
    setEditMapCenter({
      longitude: spot.longitude || -104.9903,
      latitude: spot.latitude || 39.7392,
      zoom: spot.latitude ? 15 : 13,
    })
    setShowEditForm(true)
  }

  const handleEditAuth = () => {
    if (editPassword === 'maxeffort') {
      openEditForm()
      setShowEditAuth(false)
      setEditPassword('')
      setAuthError('')
    } else {
      setAuthError('Access denied')
    }
  }

  const handleEditClick = () => {
    if (isAdmin || isOwner) openEditForm()
    else { setDeleteError(''); setShowEditAuth(true) }
  }

  useImperativeHandle(ref, () => ({
    handleEditClick,
    triggerShare: () => { setShareSheetMode('choice'); setShowShareSheet(true) },
  }))

  const handleSelectEditSuggestion = (feature) => {
    editAddr.selectSuggestion(feature)
  }

  const handleEditPhotos = async (e) => {
    const files = Array.from(e.target.files)
    if (!files.length) return
    setEditUploading(true)
    const urls = []
    const errors = []
    for (const file of files) {
      if (file.size > MAX_PHOTO_BYTES) {
        errors.push(`${file.name} is too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Max size is 25MB.`)
        continue
      }
      let compressed
      try {
        compressed = await compressImage(file, 1200)
      } catch (err) {
        errors.push(err.message || `${file.name} could not be processed.`)
        continue
      }
      const path = `spots/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
      const { error } = await supabase.storage.from('spot-photos').upload(path, compressed, { contentType: 'image/jpeg' })
      if (!error) {
        const { data: { publicUrl } } = supabase.storage.from('spot-photos').getPublicUrl(path)
        urls.push(publicUrl)
      } else {
        errors.push(`${file.name} failed to upload.`)
      }
    }
    if (errors.length) setEditPhotoError(errors.join(' '))
    setEditPhotos(p => [...p, ...urls])
    setEditUploading(false)
  }

  // Reset edit crop when the cover photo changes in the edit form.
  const prevEditCoverRef = useRef(null)
  useEffect(() => {
    if (editPhotos[0] !== prevEditCoverRef.current) {
      prevEditCoverRef.current = editPhotos[0]
      if (prevEditCoverRef.current !== undefined) setEditCoverCrop(null)
    }
  }, [editPhotos])

  // Scrolls to the first field still carrying a problem, in the same
  // order the popup listed them (title, type, location) — the field's own
  // inline error line (set alongside editSaveProblems in handleEditSave)
  // stays visible after this; only the popup itself closes.
  const closeEditSaveProblems = () => {
    setEditSaveProblems([])
    requestAnimationFrame(() => {
      if (editFieldErrors.title) { editFieldRefs.current.title?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return }
      if (editFieldErrors.type) { editFieldRefs.current.type?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return }
      if (editFieldErrors.location) { editLocationSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
    })
  }

  const handleEditSave = async () => {
    // CORE RULE: the pin is the single source of truth for the address —
    // same A-E states as Drop a Spot, applied here too. validateSpotForm
    // checks all three required fields at once so the popup can list every
    // problem found, not just the first.
    const errors = validateSpotForm(editForm, editAddr.status)
    if (Object.keys(errors).length > 0) {
      setEditFieldErrors(errors)
      setEditSaveProblems(Object.values(errors))
      return
    }
    setEditFieldErrors({})
    setEditSaving(true)
    try {
      const originalPhotos = spot.photos || []
      const newPhotos = editPhotos.filter(url => !originalPhotos.includes(url))
      const photosChanged = editPhotos.length !== originalPhotos.length ||
        editPhotos.some((url, i) => url !== originalPhotos[i])
      let newModerationStatus = spot.moderation_status || 'approved'
      if (newPhotos.length > 0) {
        const results = await Promise.all(newPhotos.map(url => checkImageModeration(url)))
        const allSafe = results.every(r => r.safe)
        if (!allSafe) newModerationStatus = 'pending'
      }
      const currentType = editForm.type
      const payload = {
        title: editForm.title,
        slug: spot.slug || slugify(editForm.title, Math.random().toString(36).slice(2, 6)),
        type: currentType,
        description: editForm.description,
        address: editAddr.addressText,
        latitude: editAddr.latitude,
        longitude: editAddr.longitude,
        photos: editPhotos,
        cover_crop: editCoverCrop || null,
        visibility: editForm.visibility || 'public',
        is_multi_spot: editForm.is_multi_spot === 'Yes',
      }
      // is_multi_spot is excluded here — it needs the Yes/No -> boolean
      // conversion already handled above, not the generic string/array
      // assignment this loop does for every other type-scoped field.
      SPOT_FIELDS.filter(f => f.showForTypes !== null && f.key !== 'is_multi_spot').forEach(field => {
        if (field.showForTypes.includes(currentType)) {
          payload[field.key] = field.type === 'multi'
            ? (editForm[field.key] || [])
            : (editForm[field.key] || null)
        }
      })
      if (photosChanged) payload.moderation_status = newModerationStatus
      // Only ever included for an admin's own save — a non-admin's payload
      // never mentions credit_name/credit_url at all (a database trigger
      // also enforces this server-side).
      if (isAdmin) {
        const trimmedCreditUrl = (editForm.credit_url || '').trim()
        payload.credit_name = (editForm.credit_name || '').trim() || null
        payload.credit_url = trimmedCreditUrl ? normalizeCreditUrl(trimmedCreditUrl) : null
      }
      const { data, error } = await supabase.from('spots').update(payload).eq('id', spot.id).select()
      if (error) { setEditSaveProblems([friendlySaveErrorMessage(error)]); return }
      if (!data || data.length === 0) {
        setEditSaveProblems(['Update failed. You may not have permission to edit this spot.'])
        return
      }
      if (photosChanged) setModStatus(newModerationStatus)
      mergeSpotIntoCache(data[0])
      setShowEditForm(false)
      onEditSuccess?.(data[0])
    } catch (err) {
      setEditSaveProblems([err?.message || 'Could not save. Please try again.'])
    } finally {
      setEditSaving(false)
    }
  }

  const handleReported = (reportType, customText) => {
    setLiveReport({ most_recent_report: reportType, most_recent_report_custom: customText || null })
    if (scrollAreaRef.current) scrollAreaRef.current.scrollTop = 0
  }

  const handleAdminApprove = async () => {
    setModActionError('')
    const { data, error } = await supabase.from('spots').update({ moderation_status: 'approved' }).eq('id', spot.id).select()
    if (error || !data || data.length === 0) {
      console.error('[SpotDetail] handleAdminApprove failed:', error)
      setModActionError('Could not approve this spot. Try again.')
      return
    }
    setModStatus('approved')
  }

  const handleAdminReject = async () => {
    setModActionError('')
    const photoPaths = (spot.photos || []).map(url => {
      const match = url.match(/\/spot-photos\/(.+)$/)
      return match ? match[1] : null
    }).filter(Boolean)
    if (photoPaths.length > 0) {
      await supabase.storage.from('spot-photos').remove(photoPaths)
    }
    // Each of these deletes "every row matching spot_id" — most will
    // legitimately match zero rows (a spot with no reports/reviews/etc is
    // normal), so only a real `error` means failure here, not an empty
    // `data`. The final spots.delete below is different: that row is known
    // to exist (we're viewing it), so an empty result there does mean the
    // delete was blocked.
    const childTables = ['spot_clips', 'spot_comments', 'spot_reviews', 'spot_reports', 'saved_spots']
    const results = await Promise.all(
      childTables.map(table => supabase.from(table).delete().eq('spot_id', spot.id).select())
    )
    const failed = results
      .map((r, i) => ({ table: childTables[i], error: r.error }))
      .filter(r => r.error)
    if (failed.length > 0) {
      console.error('[SpotDetail] handleAdminReject: failed to clear related data:', failed)
      setModActionError(`Could not reject this spot. Failed to remove data from: ${failed.map(f => f.table).join(', ')}.`)
      return
    }
    const { data, error } = await supabase.from('spots').delete().eq('id', spot.id).select()
    if (error || !data || data.length === 0) {
      console.error('[SpotDetail] handleAdminReject: spots.delete failed:', error)
      setModActionError('Could not reject this spot. Try again.')
      return
    }
    window.dispatchEvent(new Event('seshwars:spots-changed'))
    onEditSuccess?.()
  }

  const handleDeleteSpot = async () => {
    setDeleting(true)
    setDeleteError('')
    // .select() is required here — an RLS-denied delete returns
    // { data: null, error: null } just like a real success unless we chain
    // it and check the returned rows, so this is the only way to tell a
    // silent no-op apart from an actual delete.
    const { data, error } = await supabase.from('spots').delete().eq('id', spot.id).select()
    setDeleting(false)
    if (error) { setDeleteError(error.message); return }
    if (!data || data.length === 0) {
      setDeleteError("Couldn't delete this spot. You may not have permission.")
      return
    }
    // Deleting always navigates away (onEditSuccess is called with no
    // argument below), remounting App.jsx fresh. Mutate the shared
    // module-level cache now so that remount reads the spot's absence
    // immediately — same mechanism handleEditSave already uses via
    // mergeSpotIntoCache, just the removal counterpart. No refetch needed:
    // the old seshwars:spots-changed dispatch never actually reached a
    // listener here anyway, since App.jsx (the only listener) is unmounted
    // for the entire time the user is on this route.
    removeSpotFromCache(spot.id)
    setShowDeleteConfirm(false)
    setShowEditForm(false)
    onEditSuccess?.()
  }

  const openMaps = (provider) => {
    const { latitude, longitude, title } = spot
    if (provider === 'google') window.open(`https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`, '_blank')
    else window.open(`http://maps.apple.com/?ll=${latitude},${longitude}&q=${encodeURIComponent(title)}`, '_blank')
    setShowMapsModal(false)
  }

  const handleShare = async () => {
    const shareUrl = `${siteOrigin()}/api/spot/${spot.slug || spot.id}`

    let shared = false
    if (navigator.share) {
      try {
        await navigator.share({ url: shareUrl })
        shared = true
      } catch (err) {
        // Cancelling the share sheet is normal — don't fall through to a toast.
        if (err && err.name === 'AbortError') {
          shared = true
        } else {
          console.warn('[share] navigator.share failed, falling back to clipboard:', err)
        }
      }
    }

    if (!shared) {
      try {
        await navigator.clipboard.writeText(shareUrl)
        setShareCopied(true)
        setTimeout(() => setShareCopied(false), 2500)
      } catch (err) {
        console.error('[share] clipboard failed:', err)
        window.prompt('Copy this link:', shareUrl)
      }
    }
  }

  const handleSpotSent = (message) => {
    setShowShareSheet(false)
    setSendToast(message)
    setTimeout(() => setSendToast(''), 2500)
  }

  const closeShareSheet = () => {
    setShowShareSheet(false)
    setShareSheetMode('choice')
  }

  const closeHideModal = () => {
    setHideModalClosing(true)
    setHideError('')
    setTimeout(() => { setHideModalClosing(false); setShowHideModal(false) }, 180)
  }

  const confirmHide = async () => {
    if (!user?.id) return
    setHideError('')
    const { data, error } = await supabase.from('hidden_spots').insert({ user_id: user.id, spot_id: spot.id }).select().single()
    if (error || !data) {
      console.error('[SpotDetail] confirmHide insert failed:', error)
      setHideError('Could not hide this spot. Try again.')
      return
    }
    onBack?.()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden', position: 'relative' }}>
      <div className="scroll-area" ref={scrollAreaRef}>

        {/* ── [FLAG] User row — above hero ─────────────────── */}
        {isPreviewOn() && (
          <div style={{ background: '#FDF8F0', padding: '10px 8px 6px', display: 'flex', alignItems: 'center', gap: 10 }}>
            {!spot.added_by || (publisherFetched && !publisherUsername && !publisherInitial && !publisherAvatar) ? (
              /* "Added by Sesh Wars" fallback */
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
                <div style={{ width: 36, height: 36, borderRadius: '50%', background: '#d4785a', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <span style={{ fontSize: 11, fontWeight: 900, color: '#fff', letterSpacing: 0.5 }}>SW</span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Sesh Wars</div>
                  {spot.created_at && (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {'Added ' + (() => {
                        const ms = Date.now() - new Date(spot.created_at).getTime()
                        const days = Math.floor(ms / 86400000)
                        if (days < 1) return 'today'
                        if (days < 7) return `${days}d ago`
                        if (days < 30) return `${Math.floor(days / 7)}w ago`
                        if (days < 365) return `${Math.floor(days / 30)}mo ago`
                        return `${Math.floor(days / 365)}y ago`
                      })()}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Real user row */
              <>
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, cursor: 'pointer', minWidth: 0 }}
                  onClick={() => onGoProfile?.({ id: spot.added_by, username: publisherUsername, avatar_url: publisherAvatar })}
                >
                  <div style={{ width: 36, height: 36, borderRadius: '50%', overflow: 'hidden', background: '#EAD8C8', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {publisherAvatar
                      ? <img src={publisherAvatar} alt="" width="36" height="36" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : <span style={{ fontSize: 14, fontWeight: 700, color: '#d4785a' }}>{publisherInitial}</span>
                    }
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>@{publisherUsername || '…'}</div>
                    {spot.created_at && (
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {'Added ' + (() => {
                          const ms = Date.now() - new Date(spot.created_at).getTime()
                          const days = Math.floor(ms / 86400000)
                          if (days < 1) return 'today'
                          if (days < 7) return `${days}d ago`
                          if (days < 30) return `${Math.floor(days / 7)}w ago`
                          if (days < 365) return `${Math.floor(days / 30)}mo ago`
                          return `${Math.floor(days / 365)}y ago`
                        })()}
                      </div>
                    )}
                  </div>
                </div>
                {spot.added_by !== user?.id && (
                  user ? (
                    <AddFriendButton
                      targetUserId={spot.added_by}
                      friendshipStatus={publisherFriendship?.status ?? null}
                      isRequester={publisherFriendship?.isRequester ?? false}
                      friendshipId={publisherFriendship?.friendshipId ?? null}
                      onChange={(status, row) => setPublisherFriendship(prev => ({
                        ...prev,
                        status,
                        friendshipId: row?.id ?? prev?.friendshipId,
                        isRequester: row ? row.requester_id === user.id : prev?.isRequester,
                      }))}
                      labels={{ add: 'Follow', accept: 'Follow Back', pending: 'Requested', accepted: 'Friends' }}
                    />
                  ) : (
                    <div
                      onClick={() => onGoProfile?.()}
                      style={{ flexShrink: 0, background: '#d4785a', border: 'none', borderRadius: 6, padding: '5px 12px', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                    >
                      <span style={{ fontSize: 10, fontWeight: 700, color: '#fff', letterSpacing: 0.5, textTransform: 'uppercase', lineHeight: 1 }}>Follow</span>
                    </div>
                  )
                )}
              </>
            )}
          </div>
        )}

        {/* ── Hero Photo (4:3) ───────────────────────────────── */}
        <div
          ref={locationMapRef}
          style={{ width: '100%', aspectRatio: '4 / 3', background: '#F0E8DE', position: 'relative', overflow: 'hidden', cursor: photos.length ? 'pointer' : 'default' }}
          onTouchStart={onPhotoTouchStart}
          onTouchMove={onPhotoTouchMove}
          onTouchEnd={onPhotoTouchEnd}
          onClick={() => {
            // Opening the lightbox was gated entirely behind touch handlers
            // (onPhotoTouchEnd's tap detection) with no click equivalent, so
            // desktop/mouse users could never open it. This click handler is
            // the desktop path; onPhotoTouchEnd still handles the mobile tap
            // (and swipe) gesture unchanged.
            const currentSlide = allSlides[photoIndex]
            if (currentSlide) {
              setLightboxIndex(photoIndex)
              resetLbZoom()
              setLightboxOpen(true)
            }
          }}
        >
          {allSlides.length > 0 ? (
            <>
              {allSlides.map((slide, i) => {
                const translateX = `translateX(calc(${(i - photoIndex) * 100}% + ${dragX}px))`
                const transition = transitioning ? 'transform 0.28s cubic-bezier(0.25,0.1,0.25,1)' : 'none'
                if (slide.type === 'photo') {
                  return (
                    <div key={i} style={{ position: 'absolute', inset: 0, transform: translateX, transition, willChange: 'transform' }}>
                      <img src={transformImageUrl(slide.url, 1000)} alt={spot.title} width="800" height="600" loading="eager" fetchPriority="high" decoding="async" style={{ width: '100%', height: '100%', userSelect: 'none', WebkitTouchCallout: 'none', pointerEvents: 'none', display: 'block', ...(i === 0 ? coverCropStyle(localCoverCrop) : { objectFit: 'cover' }) }} draggable={false} onContextMenu={e => e.preventDefault()} />
                    </div>
                  )
                }
                if (slide.type === 'satellite') {
                  return (
                    <div key="satellite" style={{ position: 'absolute', inset: 0, transform: translateX, transition, willChange: 'transform', background: '#ECEDF2' }}>
                      {locationStaticImgUrl && !locationImgError && (
                        <img src={locationStaticImgUrl} alt="" draggable={false} onContextMenu={e => e.preventDefault()} onLoad={() => setLocationImgLoaded(true)} onError={() => setLocationImgError(true)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', objectFit: 'cover', opacity: locationImgLoaded ? 1 : 0, transition: 'opacity 0.15s', userSelect: 'none', WebkitTouchCallout: 'none', pointerEvents: 'none' }} />
                      )}
                      {locationStaticImgUrl && !locationImgError && locationImgLoaded && (
                        <div style={{ position: 'absolute', bottom: 10, right: 12, zIndex: LAYERS.PAGE_CONTENT + 10 }}>
                          <MapAttributionButton bottom={0} right={0} />
                        </div>
                      )}
                      <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -100%)', pointerEvents: 'none' }}>
                        <SpotPin {...getSpotPinColors(spot)} />
                      </div>
                    </div>
                  )
                }
                return null
              })}
            </>
          ) : (
            <>
              <SpotCoverImage spot={spot} placeholderBg={spot.type === 'Skate Shop' ? '#2e3344' : '#F0E8DE'} chipBottom={10} chipRight={12} />
            </>
          )}

          {/* Gradient overlay */}
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to bottom, rgba(0,0,0,0.28) 0%, transparent 40%, rgba(20,28,20,0.85) 100%)', pointerEvents: 'none' }} />

          {/* Top-left: type + bust badges */}
          <div style={{ position: 'absolute', top: 10, left: 12, zIndex: LAYERS.PAGE_CONTENT + 10, display: 'flex', gap: 4, alignItems: 'center' }}>
            <div className="spot-badge">{normalizeType(spot.type)}</div>
            {spot.bust_rating && (
              <div style={{ ...bustBadgeStyle(spot.bust_rating), fontSize: 9, padding: '3px 7px', borderRadius: 6, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>
                {spot.bust_rating}
              </div>
            )}
            {spot.lighting === 'Lights' && (
              <div style={{ background: '#fff3cd', border: '1px solid #d4aa00', borderRadius: 6, padding: '3px 7px', display: 'flex', alignItems: 'center', gap: 5 }}>
                <SunIcon color="#c8a020" />
                <span style={{ fontSize: 9, fontWeight: 700, color: '#c8a020', letterSpacing: 1, textTransform: 'uppercase' }}>Lights</span>
              </div>
            )}
          </div>

          {/* Top-right: hide/unhide + save (flag ON) + share + settings gear (owner/admin only) */}
          <div style={{ position: 'absolute', top: 10, right: 12, zIndex: LAYERS.PAGE_CONTENT + 10, display: 'flex', gap: 6 }}>
            {isHidden && user ? (
              <div
                onClick={e => { e.stopPropagation(); setShowUnhideModal(true) }}
                onTouchStart={e => e.stopPropagation()}
                style={{ width: 34, height: 34, borderRadius: 6, background: '#f5e6e0', border: '1px solid #e8c0b0', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M1 12C1 12 5 4 12 4C19 4 23 12 23 12C23 12 19 20 12 20C5 20 1 12 1 12Z" stroke="#d4785a" strokeWidth="1.8" strokeLinejoin="round" />
                  <circle cx="12" cy="12" r="3" stroke="#d4785a" strokeWidth="1.8" />
                </svg>
              </div>
            ) : (
              <div
                onClick={e => { e.stopPropagation(); if (user) setShowHideModal(true); else onHidePress?.() }}
                onTouchStart={e => e.stopPropagation()}
                style={{ width: 34, height: 34, borderRadius: 6, background: '#f5e6e0', border: '1px solid #e8c0b0', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M1 12C1 12 5 4 12 4C19 4 23 12 23 12C23 12 19 20 12 20C5 20 1 12 1 12Z" stroke="#d4785a" strokeWidth="1.8" strokeLinejoin="round" />
                  <circle cx="12" cy="12" r="3" stroke="#d4785a" strokeWidth="1.8" />
                  <line x1="3" y1="3" x2="21" y2="21" stroke="#d4785a" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </div>
            )}
            {isPreviewOn() && (
              <div
                onClick={e => { e.stopPropagation(); onSavePress?.(spot) }}
                onTouchStart={e => e.stopPropagation()}
                style={{ width: 34, height: 34, borderRadius: 6, background: '#f5e6e0', border: '1px solid #e8c0b0', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <BookmarkIcon color="#d4785a" size={16} filled={saved} />
              </div>
            )}
            {isPreviewOn() && (
              <div
                onClick={e => { e.stopPropagation(); setShareSheetMode('choice'); setShowShareSheet(true) }}
                onTouchStart={e => e.stopPropagation()}
                style={{ width: 34, height: 34, borderRadius: 6, background: '#f5e6e0', border: '1px solid #e8c0b0', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <ShareIcon color="#d4785a" />
              </div>
            )}
            {!isPreviewOn() && (
              <div
                onClick={e => { e.stopPropagation(); setShareSheetMode('choice'); setShowShareSheet(true) }}
                onTouchStart={e => e.stopPropagation()}
                style={{ width: 34, height: 34, borderRadius: 6, background: '#f5e6e0', border: '1px solid #e8c0b0', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <ShareIcon color="#d4785a" />
              </div>
            )}
            {!isPreviewOn() && (isOwner || isAdmin) && (
              <div
                onClick={e => { e.stopPropagation(); handleEditClick() }}
                onTouchStart={e => e.stopPropagation()}
                style={{ width: 34, height: 34, borderRadius: 6, background: '#f5e6e0', border: '1px solid #e8c0b0', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <SettingsIcon color="#d4785a" size={16} />
              </div>
            )}
          </div>

          {/* Visibility + caution chips — bottom left, stacked */}
          {(() => {
            const hasReport = liveReport?.most_recent_report
              ? liveReport.most_recent_report !== 'Skateable Again'
              : (spot.most_recent_report && spot.most_recent_report !== 'Skateable Again')
            const hasVisibility = spot.visibility && spot.visibility !== 'public'
            if (!hasReport && !hasVisibility) return null
            return (
              <div style={{ position: 'absolute', bottom: 14, left: 12, zIndex: LAYERS.PAGE_CONTENT + 10, display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start', maxWidth: 'calc(100% - 24px)' }}>
                {hasVisibility && (
                  <div style={{ background: '#3D4454', border: '1px solid #2e3344', borderRadius: 6, padding: '4px 10px', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <svg width="8" height="10" viewBox="0 0 8 10" fill="none" style={{ flexShrink: 0 }}>
                      <rect x="1" y="4.5" width="6" height="5" rx="1" stroke="#fff" strokeWidth="1.1" />
                      <path d="M2 4.5V3a2 2 0 014 0v1.5" stroke="#fff" strokeWidth="1.1" strokeLinecap="round" />
                    </svg>
                    <span style={{ fontSize: 9, fontWeight: 700, color: '#fff', letterSpacing: 0.8, textTransform: 'uppercase' }}>{spot.visibility === 'unlisted' ? 'Friends Only (Unlisted)' : spot.visibility}</span>
                  </div>
                )}
                {hasReport && (
                  <div style={{ background: '#f5c518', borderRadius: 6, padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, minWidth: 0 }}>
                    <svg width="9" height="8" viewBox="0 0 18 16" fill="none" style={{ flexShrink: 0 }}>
                      <path d="M9 1L17 15H1L9 1Z" stroke="#000" strokeWidth="1.5" strokeLinejoin="round" fill="none" />
                      <line x1="9" y1="5.5" x2="9" y2="10" stroke="#000" strokeWidth="1.8" strokeLinecap="round" />
                      <circle cx="9" cy="12.5" r="0.9" fill="#000" />
                    </svg>
                    <span style={{ fontSize: 10, fontWeight: 700, color: '#000', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {(() => {
                        const r = liveReport?.most_recent_report ?? spot.most_recent_report
                        const rc = liveReport?.most_recent_report_custom ?? spot.most_recent_report_custom
                        return r === 'Other' ? (rc || 'Spot Reported') : r
                      })()}
                    </span>
                  </div>
                )}
              </div>
            )
          })()}
          {/* Like animation overlay — double-tap [FLAG] */}
          {showLikeAnimation && (
            <div style={{ position: 'absolute', inset: 0, zIndex: LAYERS.PAGE_CONTENT + 20, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
              <svg width="80" height="80" viewBox="0 0 24 24" fill="#d4785a" style={{ opacity: 0.9, animation: 'swLikeAnim 0.8s ease-out forwards' }}>
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
              </svg>
            </div>
          )}
          {spot.is_multi_spot && (spot.type === 'Street' || spot.type === 'DIY') && (
            <div style={{
              position: 'absolute',
              bottom: 10,
              right: 12,
              zIndex: LAYERS.PAGE_CONTENT + 10, display: 'flex', alignItems: 'center', gap: 5, background: '#DFEEDF', border: '1px solid #4E9A51', borderRadius: 6, padding: '3px 7px',
            }}>
              <MultiSpotIcon color="#3d6830" holeColor="#DFEEDF" />
              <span style={{ fontSize: 9, fontWeight: 700, color: '#3d6830', letterSpacing: 1, textTransform: 'uppercase' }}>Multi-Spot</span>
            </div>
          )}
        </div>

        {/* ── [FLAG] Thumbnail strip ────────────────────────── */}
        {isPreviewOn() && (allSlides.length > 1 || showAddTile) && (
          <div style={{ background: '#FDF8F0', paddingTop: 8, paddingBottom: 4, overflowX: 'auto', scrollbarWidth: 'none', touchAction: 'pan-x' }}>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', justifyContent: 'flex-start', padding: '0 14px', width: 'fit-content', minWidth: '100%', boxSizing: 'border-box' }}>
              {allSlides.map((slide, i) => {
                const active = i === photoIndex
                const border = active ? '2px solid #d4785a' : '2px solid transparent'
                if (slide.type === 'photo') {
                  return (
                    <div key={i} onClick={() => { setPhotoIndex(i); setTransitioning(true) }}
                      style={{ flexShrink: 0, height: 52, aspectRatio: '4 / 3', borderRadius: 6, overflow: 'hidden', cursor: 'pointer', border, boxSizing: 'border-box' }}>
                      <img src={transformImageUrl(slide.url, 200)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', userSelect: 'none', WebkitTouchCallout: 'none' }} draggable={false} />
                    </div>
                  )
                }
                if (slide.type === 'satellite') {
                  return (
                    <div key="sat-thumb" onClick={() => { setPhotoIndex(i); setTransitioning(true) }}
                      style={{ flexShrink: 0, height: 52, aspectRatio: '4 / 3', borderRadius: 6, overflow: 'hidden', cursor: 'pointer', border, boxSizing: 'border-box', background: '#ECEDF2', position: 'relative' }}>
                      {locationStaticImgUrl && !locationImgError && (
                        <img src={locationStaticImgUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      )}
                      <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -100%) scale(0.55)', pointerEvents: 'none' }}>
                        <SpotPin {...getSpotPinColors(spot)} />
                      </div>
                    </div>
                  )
                }
                return null
              })}
              {showAddTile && (
                <button
                  ref={addPhotoButtonRef}
                  type="button"
                  onTouchStart={() => dbg('add_button_touchstart')}
                  onTouchEnd={() => dbg('add_button_touchend')}
                  onPointerDown={() => dbg('add_button_pointerdown')}
                  onClick={() => { dbg('add_button_click'); dbg('sheet_open_requested'); setShowAddCommunityPhoto(true) }}
                  style={{ flexShrink: 0, height: 52, aspectRatio: '4 / 3', borderRadius: 6, border: '2px solid #d4785a', background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxSizing: 'border-box', padding: 0, touchAction: 'manipulation' }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="#d4785a" strokeWidth="2" strokeLinecap="round" width="28" height="28">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 8v8M8 12h8" />
                  </svg>
                </button>
              )}
            </div>
          </div>
        )}

        {/* ── [FLAG] Add Photos text button ─────────────────── */}
        {showAddTile && (
          <div style={{ background: '#FDF8F0', display: 'flex', justifyContent: 'flex-end', paddingRight: 14, paddingTop: 6, paddingBottom: 2 }}>
            <button
              type="button"
              onClick={() => setShowAddCommunityPhoto(true)}
              style={{ background: 'none', border: '1.5px solid #d4785a', borderRadius: 6, color: '#d4785a', fontSize: 10, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', padding: '5px 10px', cursor: 'pointer', touchAction: 'manipulation' }}
            >
              Add Photos
            </button>
          </div>
        )}

        {/* ── Content ───────────────────────────────────────── */}
        <div style={{ padding: isPreviewOn() ? '4px 8px 0' : '16px 14px 0', background: '#FDF8F0' }}>

          {/* ── [FLAG] GET DIRECTIONS bar ───────────────────── */}
          {isPreviewOn() && hasCoords && (
            <div
              onClick={() => setShowMapsModal(true)}
              style={{ width: '100%', marginBottom: 14, padding: '13px 16px', borderRadius: 8, background: '#d4785a', display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', boxSizing: 'border-box' }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, color: '#FDF8F0', letterSpacing: 1, textTransform: 'uppercase' }}>Get Directions</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {distance != null && <span style={{ fontSize: 12, fontWeight: 700, color: '#FDF8F0' }}>{distance} mi</span>}
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                  <path d="M10 1.5L18.5 10L10 18.5L1.5 10Z" stroke="#FDF8F0" strokeWidth="1.5" strokeLinejoin="round" />
                  <path d="M7.5 10H12.5M12.5 10L10 7.5M12.5 10L10 12.5" stroke="#FDF8F0" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
            </div>
          )}

          {/* Title row — flag OFF only */}
          {!isPreviewOn() && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)', flex: 1, lineHeight: 1.3, paddingRight: 8 }}>{spot.title}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                {distance != null && <span className="dist-text">{distance} mi</span>}
                <button
                  className="btn-salmon"
                  onClick={() => { if (!user) { onGoProfile?.(); return } setShowTrickSheet(true) }}
                  style={{ width: 'auto', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
                >
                  <TrickListIcon color="#fff" size={14} filled />
                  Trick List
                </button>
                <div
                  onClick={() => { setShareSheetMode('choice'); setShowShareSheet(true) }}
                  style={{ width: 34, height: 34, borderRadius: 6, border: '1.5px solid #d4785a', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                >
                  <ShareIcon color="#d4785a" />
                </div>
              </div>
            </div>
          )}

          {/* Feature chips + like/comment icons (flag ON: icons on right of same row) */}
          {(isPreviewOn() || (spot.features || []).length > 0 || (spot.lighting && spot.lighting !== 'Lights')) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', marginBottom: 8 }}>
              {[...(spot.features || []), ...(spot.lighting && spot.lighting !== 'Lights' ? [spot.lighting] : [])].map(f => <span key={f} className="tag">{f}</span>)}
              {isPreviewOn() && (
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
                  {likesAvailable && (
                    <div onClick={handleLike} style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <svg width="28" height="28" viewBox="0 0 24 24" fill={likedByMe ? '#d4785a' : 'none'}>
                        <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" stroke="#d4785a" strokeWidth="1.6" />
                      </svg>
                      <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>{likeCount}</span>
                    </div>
                  )}
                  <div
                    onClick={() => commentsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                    style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                  >
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
                      <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" stroke="#3D4454" strokeWidth="1.6" strokeLinejoin="round" />
                    </svg>
                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>{commentCount}</span>
                  </div>
                  {avgRating != null && reviewCount > 0 && (
                    <div style={{ background: '#FFFFFF', border: '1px solid #EAD8C8', borderRadius: 6, padding: '5px 8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
                          <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" fill="#d4785a" />
                        </svg>
                        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)' }}>{Number.isInteger(avgRating) ? avgRating : avgRating.toFixed(1)}</span>
                      </div>
                      <div style={{ fontSize: 9, color: 'var(--text-dim)', fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', lineHeight: 1.3, marginTop: 2 }}>Rating</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Publisher + rating row — hidden when FLAG is on (publisher is now above
              the gallery, rating moved to title row) */}
          {!isPreviewOn() && ((publisherAvatar || publisherUsername || spot.added_by === null) || (avgRating != null && reviewCount > 0)) && (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 12 }}>
              {(publisherAvatar || publisherUsername || spot.added_by === null) && (
                <AddedByCard
                  avatarUrl={publisherAvatar}
                  initials={publisherInitial}
                  username={publisherUsername}
                  isAnonymous={spot.added_by === null}
                  targetUserId={spot.added_by}
                  friendship={publisherFriendship}
                  onFriendshipChange={(status, row) => setPublisherFriendship(prev => ({
                    ...prev,
                    status,
                    friendshipId: row?.id ?? prev.friendshipId,
                    isRequester: row ? row.requester_id === user.id : prev.isRequester,
                  }))}
                />
              )}
              {avgRating != null && reviewCount > 0 && (
                <div style={{ marginLeft: 'auto', flexShrink: 0, background: '#FFFFFF', border: '1px solid #EAD8C8', borderRadius: 6, padding: '10px 12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                      <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" fill="#d4785a" />
                    </svg>
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                      {Number.isInteger(avgRating) ? avgRating : avgRating.toFixed(1)}
                    </span>
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text-dim)', fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', lineHeight: 1.3, marginTop: 4 }}>Rating</div>
                </div>
              )}
            </div>
          )}

          {/* Spot Credit — shown here only in legacy mode; under preview flag it moves inside the About card */}
          {!isPreviewOn() && spot.credit_url && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
              <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Spot Credit:</span>
              <span
                onClick={() => window.open(spot.credit_url, '_blank')}
                style={{ fontSize: 11, color: '#d4785a', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {deriveCreditLabel(spot.credit_name, spot.credit_url)}
              </span>
            </div>
          )}

          {/* Moderation banners */}
          {modStatus === 'pending' && isAdmin && (
            <div style={{ background: '#fff3cd', border: '1px solid #c8a020', borderRadius: 8, padding: '12px 14px', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                <svg width="14" height="12" viewBox="0 0 18 16" fill="none"><path d="M9 1L17 15H1L9 1Z" stroke="#c8a020" strokeWidth="1.5" strokeLinejoin="round" fill="none" /><line x1="9" y1="5.5" x2="9" y2="10" stroke="#c8a020" strokeWidth="1.8" strokeLinecap="round" /><circle cx="9" cy="12.5" r="0.9" fill="#c8a020" /></svg>
                <span style={{ fontSize: 11, fontWeight: 900, color: '#7a5c00', letterSpacing: 0.5, textTransform: 'uppercase' }}>Flagged: Pending Review</span>
              </div>
              <div style={{ fontSize: 11, color: '#7a5c00', marginBottom: 10, lineHeight: 1.5 }}>This spot was auto-flagged for possible nudity or gore and is hidden from the public feed.</div>
              {modActionError && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700, marginBottom: 10, lineHeight: 1.5 }}>{modActionError}</div>}
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={handleAdminApprove} style={{ flex: 1, padding: '8px 0', borderRadius: 6, background: '#4a7a3a', border: 'none', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer', letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: 'Barlow, sans-serif' }}>Approve</button>
                <button onClick={handleAdminReject} style={{ flex: 1, padding: '8px 0', borderRadius: 6, background: '#c0453a', border: 'none', color: '#fff', fontSize: 11, fontWeight: 700, cursor: 'pointer', letterSpacing: 0.5, textTransform: 'uppercase', fontFamily: 'Barlow, sans-serif' }}>Reject</button>
              </div>
            </div>
          )}
          {modStatus === 'rejected' && isAdmin && (
            <div style={{ background: '#fdecea', border: '1px solid #c0453a', borderRadius: 8, padding: '10px 14px', marginBottom: 14 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#c0453a' }}>⊘ Rejected: not visible to public</span>
            </div>
          )}
          {modStatus === 'pending' && !isAdmin && isOwner && (
            <div style={{ background: '#fff3cd', border: '1px solid #c8a020', borderRadius: 8, padding: '10px 14px', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
              <svg width="12" height="11" viewBox="0 0 18 16" fill="none"><path d="M9 1L17 15H1L9 1Z" stroke="#c8a020" strokeWidth="1.5" strokeLinejoin="round" fill="none" /><line x1="9" y1="5.5" x2="9" y2="10" stroke="#c8a020" strokeWidth="1.8" strokeLinecap="round" /><circle cx="9" cy="12.5" r="0.9" fill="#c8a020" /></svg>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#7a5c00' }}>Under Review: your spot is hidden until approved</span>
            </div>
          )}

          {(isOwner || isAdmin) && spot.visibility && spot.visibility !== 'public' && (
            <div style={{ background: spot.visibility === 'private' ? '#f5ece8' : '#f0ede5', border: `1px solid ${spot.visibility === 'private' ? '#ddc0b0' : '#d8cdb8'}`, borderRadius: 8, padding: '8px 12px', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 7 }}>
              {spot.visibility === 'private' ? (
                <svg width="11" height="13" viewBox="0 0 14 16" fill="none"><rect x="3" y="7" width="8" height="8" rx="1.5" stroke="#9a5838" strokeWidth="1.4"/><path d="M4.5 7V5a2.5 2.5 0 015 0v2" stroke="#9a5838" strokeWidth="1.4" strokeLinecap="round"/></svg>
              ) : (
                <svg width="13" height="10" viewBox="0 0 18 12" fill="none"><path d="M9 1C5 1 1.73 3.89 1 6c.73 2.11 4 5 8 5s7.27-2.89 8-5c-.73-2.11-4-5-8-5z" stroke="#8a7848" strokeWidth="1.4" fill="none"/><circle cx="9" cy="6" r="2.5" stroke="#8a7848" strokeWidth="1.4"/></svg>
              )}
              <span style={{ fontSize: 11, fontWeight: 700, color: spot.visibility === 'private' ? '#7a4028' : '#6a5828' }}>
                {spot.visibility === 'private' ? 'Private: only you can see this spot' : 'Only you, your friends and people with the link can see this spot.'}
              </span>
            </div>
          )}

          {!isPreviewOn() && <div className="divider" />}

          {/* About */}
          {isPreviewOn() ? (
            <div style={{ background: '#fff', border: '1px solid #EAD8C8', borderRadius: 10, padding: '12px 14px', marginBottom: 14, marginTop: 16 }}>
              <div className="section-label" style={{ marginBottom: 6 }}>About This Spot</div>
              <div style={{ fontSize: 12, color: 'var(--text-primary)', lineHeight: 1.6 }}>
                {spot.description || 'No description added.'}
              </div>
              {spot.credit_url && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                  <span style={{ fontSize: 11, color: '#000', fontWeight: 700 }}>Spot Credit:</span>
                  <span
                    onClick={() => window.open(spot.credit_url, '_blank')}
                    style={{ fontSize: 11, color: '#d4785a', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {deriveCreditLabel(spot.credit_name, spot.credit_url)}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="section-label">About this spot</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 14 }}>
                {spot.description || 'No description added.'}
              </div>
            </>
          )}

          {/* [FLAG] Trick List + Post a Clip side by side */}
          {isPreviewOn() ? (
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <button
                className="btn-salmon"
                onClick={() => { if (!user) { onGoProfile?.(); return } setShowTrickSheet(true) }}
                style={{ flex: 1, padding: '11px 12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              >
                <TrickListIcon color="#fff" size={14} filled />
                My Trick List
              </button>
              <button
                onClick={() => { if (!user) { onGoProfile?.(); return } clipsSectionRef.current?.openUpload() }}
                style={{ flex: 1, padding: '11px 12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 6, border: '1.5px solid #d4785a', background: 'transparent', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path d="M7 1V9" stroke="#d4785a" strokeWidth="1.5" strokeLinecap="round" />
                  <path d="M4 4L7 1L10 4" stroke="#d4785a" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M2 8V12C2 12.6 2.4 13 3 13H11C11.6 13 12 12.6 12 12V8" stroke="#d4785a" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
                Post a Clip
              </button>
            </div>
          ) : (
            <div style={{ marginBottom: 12 }}>
              {!hasCoords ? null : (
                <div
                  onClick={() => setShowMapsModal(true)}
                  style={{ width: '100%', padding: 13, borderRadius: 6, background: '#d4785a', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', marginBottom: 8 }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#fff', letterSpacing: 1, textTransform: 'uppercase' }}>Get Directions</span>
                </div>
              )}
            </div>
          )}
          <ClipsSection ref={clipsSectionRef} spotId={spot.id} user={user} onGoProfile={onGoProfile} isAdmin={isAdmin} noDivider={isPreviewOn()} noUploadButton={isPreviewOn()} />
          {isPreviewOn() ? (
            <>
              <div style={{ background: '#fff', border: '1px solid #EAD8C8', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
                <ReviewsSection spotId={spot.id} user={user} onStatsChange={handleStatsChange} noDivider />
              </div>
              <div ref={commentsSectionRef} style={{ background: '#fff', border: '1px solid #EAD8C8', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
                <CommentsSection spotId={spot.id} user={user} onGoProfile={onGoProfile} scrollToCommentId={scrollToCommentId} onCountChange={setCommentCount} noDivider />
              </div>
            </>
          ) : (
            <>
              <ReviewsSection spotId={spot.id} user={user} onStatsChange={handleStatsChange} />
              <div ref={commentsSectionRef}>
                <CommentsSection spotId={spot.id} user={user} onGoProfile={onGoProfile} scrollToCommentId={scrollToCommentId} onCountChange={setCommentCount} />
              </div>
            </>
          )}

          {/* ── Report section — moved to bottom ─────────── */}
          <div style={{ marginTop: 8 }}>
            <ReportSection spotId={spot.id} spot={spot} user={user} onGoProfile={onGoProfile} onReported={handleReported} />
            {(() => {
              const activeReport = liveReport?.most_recent_report ?? spot.most_recent_report
              if (!activeReport || activeReport === 'Skateable Again') return null
              return (
                <div style={{ marginBottom: 20 }}>
                  <div
                    onClick={async () => {
                      if (!user) { onGoProfile?.(); return }
                      const { data: { user: cu } } = await supabase.auth.getUser()
                      if (!cu) return
                      setSkateableAgainError('')
                      const { data, error } = await supabase.from('spot_reports').insert({ spot_id: spot.id, user_id: cu.id, report_type: 'Skateable Again', custom_text: null }).select().single()
                      if (error || !data) {
                        console.error('[SpotDetail] Report Skateable Again insert failed:', error)
                        setSkateableAgainError('Could not submit this report. Try again.')
                        return
                      }
                      handleReported('Skateable Again', null)
                    }}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, border: '1.5px solid #4a7a3a', borderRadius: 6, padding: 13, cursor: 'pointer', background: 'transparent' }}
                  >
                    <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
                      <path d="M2 7L6 11L12 3" stroke="#4a7a3a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#4a7a3a', letterSpacing: 1, textTransform: 'uppercase', fontFamily: 'Barlow, sans-serif' }}>
                      Report Skateable Again
                    </span>
                  </div>
                  {skateableAgainError && (
                    <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700, marginTop: 6 }}>{skateableAgainError}</div>
                  )}
                </div>
              )
            })()}
          </div>

          <div style={{ height: 60 }} />
          <div style={{ height: sheetPad > 0 ? `calc(${BOTTOM_PAD} + ${sheetPad}px)` : BOTTOM_PAD }} />
        </div>
      </div>


      {/* ── Fullscreen map ───────────────────────────────── */}
      {showMapFullscreen && hasCoords && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: LAYERS.SHEET, background: '#000' }}>
          <Map
            initialViewState={{ longitude: spot.longitude, latitude: spot.latitude, zoom: STATIC_MAP_ZOOM }}
            onLoad={e => {
              // Mapbox GL JS v3+ defaults to 'globe' and auto-switches by
              // zoom level — force mercator permanently, and re-apply on
              // every style reload (this map's satellite/street toggle
              // switches styles, which can otherwise revert it).
              e.target.setProjection('mercator')
              e.target.on('style.load', () => e.target.setProjection('mercator'))
            }}
            projection="mercator"
            mapStyle={fsMapSatellite ? 'mapbox://styles/mapbox/satellite-streets-v12' : 'mapbox://styles/mapbox/streets-v12'}
            mapboxAccessToken={MAPBOX_TOKEN}
            style={{ width: '100%', height: '100%' }}
            scrollZoom={true}
            touchZoomRotate={true}
          >
            <Marker longitude={spot.longitude} latitude={spot.latitude} anchor={PIN_ANCHOR}>
              <svg width="24" height="29" viewBox="0 0 20 24" fill="none" style={{ filter: 'drop-shadow(0 2px 5px rgba(0,0,0,0.5))' }}>
                <path d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z" fill="#d4785a" />
                <circle cx="10" cy="10" r="4" fill="#fff" />
              </svg>
            </Marker>
          </Map>
          <SatelliteToggle active={fsMapSatellite} onClick={() => setFsMapSatellite(s => !s)} />
          {/* X close button */}
          <div
            onClick={() => setShowMapFullscreen(false)}
            style={{ position: 'absolute', top: 'calc(env(safe-area-inset-top, 0px) + 16px)', right: 16, width: 44, height: 44, borderRadius: '50%', background: 'rgba(255,255,255,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: LAYERS.PAGE_CONTENT + 10, boxShadow: '0 2px 8px rgba(0,0,0,0.25)' }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <line x1="3" y1="3" x2="15" y2="15" stroke="#2a1e14" strokeWidth="2" strokeLinecap="round"/>
              <line x1="15" y1="3" x2="3" y2="15" stroke="#2a1e14" strokeWidth="2" strokeLinecap="round"/>
            </svg>
          </div>
        </div>,
        document.body
      )}

      {/* ── Maps modal ────────────────────────────────────── */}
      {showMapsModal && createPortal(
        <div className="modal-overlay" onClick={() => setShowMapsModal(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-title" style={{ padding: '0 16px' }}>Open with</div>
            <div className="modal-row" onClick={() => openMaps('google')}>
              <div style={{ width: 34, height: 34, borderRadius: 8, background: '#1a73e8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none"><rect width="20" height="20" rx="4" fill="#1a73e8" /><path d="M10 3C7.2 3 5 5.2 5 8C5 11.5 10 17 10 17s5-5.5 5-9c0-2.8-2.2-5-5-5z" fill="#fff" /><circle cx="10" cy="8" r="2" fill="#1a73e8" /></svg>
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Google Maps</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>maps.google.com</div>
              </div>
            </div>
            <div className="modal-row" onClick={() => openMaps('apple')}>
              <div style={{ width: 34, height: 34, borderRadius: 8, background: '#1c1c1e', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none"><rect width="20" height="20" rx="4" fill="#1c1c1e" /><path d="M10 3C7.2 3 5 5.2 5 8C5 11.5 10 17 10 17s5-5.5 5-9c0-2.8-2.2-5-5-5z" fill="#fff" /><circle cx="10" cy="8" r="2" fill="#1c1c1e" /></svg>
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Apple Maps</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>maps.apple.com</div>
              </div>
            </div>
            <div style={{ margin: '12px 16px 20px', padding: '10px 12px', background: '#F5F0EA', border: '1px solid #E8DDD0', borderRadius: 6 }}>
              <div style={{ fontSize: 10, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>Respect The Spot</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.5 }}>Help us keep spots clean, don't intentionally damage property and respectfully leave if requested by owner, security, or officer. Sesh Wars is not responsible for any illegal activities.{' '}<span onClick={() => { setShowMapsModal(false); setShowTos(true) }} style={{ color: '#d4785a', cursor: 'pointer', textDecoration: 'underline' }}>Terms of Service</span></div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Edit password modal ───────────────────────────── */}
      {showEditAuth && createPortal(
        <div className="modal-overlay" onClick={() => { setShowEditAuth(false); setEditPassword(''); setAuthError('') }}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-title" style={{ padding: '0 16px' }}>Edit Spot</div>
            <div style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input className="form-input" type="password" placeholder="Enter password to edit" value={editPassword}
                onChange={e => { setEditPassword(e.target.value); setAuthError('') }}
                onKeyDown={e => e.key === 'Enter' && handleEditAuth()} autoFocus autoComplete="off" />
              {authError && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700 }}>{authError}</div>}
              <button className="btn-salmon" onClick={handleEditAuth}>Unlock</button>
            </div>
            <div className="modal-cancel" onClick={() => { setShowEditAuth(false); setEditPassword(''); setAuthError('') }}>Cancel</div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Edit form overlay ─────────────────────────────── */}
      {showEditForm && editForm && createPortal(
        <div className="desktop-page-root" style={{ position: 'fixed', inset: 0, background: '#FDF8F0', zIndex: LAYERS.SHEET, display: 'flex', flexDirection: 'column' }}>
          <div className="scroll-area">
            <div style={{ position: 'sticky', top: 0, zIndex: LAYERS.STICKY_HEADER, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 16px 12px', paddingTop: 'calc(env(safe-area-inset-top) + 10px)', borderBottom: '1px solid #E8DDD0', background: '#FDF8F0' }}>
              <div style={{ width: 28 }} />
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Edit Spot</div>
              <div onClick={() => setShowEditForm(false)} style={{ width: 28, height: 28, borderRadius: 4, background: '#d4785a', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><line x1="2" y1="2" x2="10" y2="10" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" /><line x1="10" y1="2" x2="2" y2="10" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" /></svg>
              </div>
            </div>

            <div style={{ padding: '16px 14px' }}>
            <SpotFormFields form={editForm} setForm={setEditForm} fieldErrors={editFieldErrors} fieldRefs={editFieldRefs} />

            <div className="divider" />

            {/* Photos */}
            <div style={{ marginBottom: 14 }}>
              <PhotosSection
                photos={editPhotos}
                setPhotos={setEditPhotos}
                coverCrop={editCoverCrop}
                onCropChange={setEditCoverCrop}
                onAdd={() => editFileRef.current?.click()}
                uploading={editUploading}
              />
              <input ref={editFileRef} type="file" accept="image/*" multiple hidden onChange={handleEditPhotos} />
              {editPhotoError && <div style={{ fontSize: 11, color: '#e07070', marginTop: 6, fontWeight: 700 }}>{editPhotoError}</div>}
            </div>

            <div className="divider" />

            {/* Location */}
            <div ref={editLocationSectionRef} style={{ marginBottom: 14 }}>
              <div className="section-label">Location</div>
              {editFieldErrors.location && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700, marginBottom: 8 }}>{editFieldErrors.location}</div>}
              <div style={{ position: 'relative', marginBottom: 4 }}>
                <input
                  ref={editAddressInputRef}
                  className="form-input"
                  placeholder="Search address, place, or coordinates..."
                  value={editAddr.addressText}
                  onChange={e => editAddr.handleTextChange(e.target.value)}
                  style={editAddr.status === 'confirmed' ? { paddingRight: 36 } : undefined}
                />
                {editAddr.status === 'confirmed' && (
                  <div style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', width: 18, height: 18, pointerEvents: 'none' }}>
                    <svg width="18" height="18" viewBox="0 0 14 14" fill="none">
                      <path d="M2 7L6 11L12 3" stroke="#4a9a5a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                )}
                {editAddr.showDropdown && editAddr.geoResults.length > 0 && (
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: LAYERS.FLOATING_CONTROL, background: '#FFFFFF', border: '1px solid #C8CAD4', borderRadius: 4, marginTop: 2, overflow: 'hidden' }}>
                    <div style={{ maxHeight: '264px', overflowY: 'auto', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain', touchAction: 'pan-y' }} {...editAddressScrollDismiss}>
                      {editAddr.geoResults.map(r => (
                        <div
                          key={r.id}
                          onPointerDown={e => { e.preventDefault(); editSuggestionPointerRef.current = { x: e.clientX, y: e.clientY } }}
                          onPointerMove={e => { const p = editSuggestionPointerRef.current; if (p && !p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) p.moved = true }}
                          onPointerUp={() => { const p = editSuggestionPointerRef.current; editSuggestionPointerRef.current = null; if (p && !p.moved) handleSelectEditSuggestion(r) }}
                          style={{ padding: '9px 12px', fontSize: 11, color: 'var(--text-primary)', borderBottom: '1px solid #ECEDF2', cursor: 'pointer', lineHeight: 1.4 }}
                        >
                          <div style={{ fontWeight: 700 }}>{r.text}</div>
                          <div style={{ color: 'var(--text-secondary)', fontSize: 10 }}>{r.place_name}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              {editAddr.rangeError ? (
                <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700, marginBottom: 8 }}>{editAddr.rangeError}</div>
              ) : editAddr.status === 'unconfirmed' && !editAddr.showDropdown ? (
                <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700, marginBottom: 8 }}>Pick a location from the list below.</div>
              ) : (
                <div style={{ marginBottom: 8 }} />
              )}
              <div style={{ borderRadius: 6, overflow: 'hidden', border: '1px solid #EAD8C8', height: 280, isolation: 'isolate' }}>
                <Map
                  {...editMapCenter}
                  onMove={e => setEditMapCenter(e.viewState)}
                  onLoad={e => {
                    e.target.scrollZoom.disable()
                    // Mapbox GL JS v3+ defaults to 'globe' and auto-switches
                    // by zoom level — force mercator permanently, and
                    // re-apply on any future style reload.
                    e.target.setProjection('mercator')
                    e.target.on('style.load', () => e.target.setProjection('mercator'))
                  }}
                  projection="mercator"
                  mapStyle="mapbox://styles/mapbox/satellite-streets-v12"
                  mapboxAccessToken={MAPBOX_TOKEN}
                  style={{ width: '100%', height: '100%' }}
                  onClick={e => { const { lng, lat } = e.lngLat; editAddr.handlePinMove(lat, lng) }}
                  cursor="crosshair"
                >
                  <NavigationControl position="top-right" showCompass={false} />
                  {editAddr.latitude != null && editAddr.longitude != null && (
                    <Marker longitude={editAddr.longitude} latitude={editAddr.latitude} anchor={PIN_ANCHOR} draggable onDragEnd={e => { const { lng, lat } = e.lngLat; editAddr.handlePinMove(lat, lng) }}>
                      <svg width="20" height="24" viewBox="0 0 20 24" fill="none" style={{ filter: 'drop-shadow(0 2px 5px rgba(0,0,0,0.4))' }}>
                        <path d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z" fill="#d4785a" />
                        <circle cx="10" cy="10" r="4" fill="#fff" />
                      </svg>
                    </Marker>
                  )}
                </Map>
              </div>
              {editAddr.status === 'confirmed'
                ? <div style={{ fontSize: 10, color: 'var(--salmon)', marginTop: 5, fontWeight: 700 }}>{editAddr.latitude.toFixed(5)}, {editAddr.longitude.toFixed(5)}</div>
                : <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 5 }}>Tap the map or search to pin a location</div>
              }
            </div>

            <div className="divider" />

            {/* Visibility */}
            <div style={{ marginBottom: 14 }}>
              <div className="section-label">Visibility</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {VISIBILITY_OPTIONS.map(opt => {
                  const isActive = (editForm.visibility || 'public') === opt.value
                  return (
                    <div
                      key={opt.value}
                      onClick={() => setEditForm(p => ({ ...p, visibility: opt.value }))}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10,
                        padding: '9px 12px', borderRadius: 6, cursor: 'pointer',
                        background: isActive ? 'rgba(212,120,90,0.06)' : '#F5F0EA',
                        border: `1.5px solid ${isActive ? '#d4785a' : '#E0D5C8'}`,
                      }}
                    >
                      <div style={{
                        width: 16, height: 16, borderRadius: '50%', flexShrink: 0,
                        border: `2px solid ${isActive ? '#d4785a' : '#b0a090'}`,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: 'transparent',
                      }}>
                        {isActive && <div style={{ width: 8, height: 8, borderRadius: '50%', background: '#d4785a' }} />}
                      </div>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 700, color: isActive ? '#d4785a' : '#2a1e14' }}>{opt.label}</div>
                        <div style={{ fontSize: 10, color: '#9a8878', marginTop: 1 }}>{opt.desc}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Respect The Spot note */}
            <div style={{ background: '#F5F0EA', border: '1px solid #E8DDD0', borderRadius: 6, padding: '10px 12px', marginBottom: 12 }}>
              <div style={{ fontSize: 10, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
                Respect The Spot
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Help us keep spots clean, don't intentionally damage property and respectfully leave if requested by owner, security, or officer.
              </div>
            </div>

            {/* Spot Credit — admin only, optional. Same two fields/
                normalization as the Spot Credit edit sheet and Drop a Spot. */}
            {isAdmin && (
              <div style={{ marginBottom: 14 }}>
                <div className="section-label">Spot Credit</div>
                <input
                  className="form-input"
                  placeholder="@handle or site name"
                  value={editForm.credit_name || ''}
                  onChange={e => setEditForm(p => ({ ...p, credit_name: e.target.value }))}
                  style={{ marginBottom: 8 }}
                />
                <input
                  className="form-input"
                  placeholder="https://"
                  value={editForm.credit_url || ''}
                  onChange={e => setEditForm(p => ({ ...p, credit_url: e.target.value }))}
                />
              </div>
            )}

            <button className="btn-salmon" onClick={handleEditSave} disabled={editSaving}>{editSaving ? 'Saving...' : 'Save Changes'}</button>

            <div style={{ marginTop: 10, marginBottom: 4 }}>
              <button onClick={() => setShowDeleteConfirm(true)} style={{ width: '100%', padding: 11, borderRadius: 6, background: 'transparent', border: '1px solid rgba(212,120,90,0.45)', color: '#d4785a', fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>
                Delete Spot
              </button>
            </div>
            </div>

            <div style={{ height: sheetPad > 0 ? `calc(${BOTTOM_PAD} + ${sheetPad}px)` : BOTTOM_PAD }} />
          </div>

          {/* Delete confirm modal — inside portal so it's above edit form */}
          {showDeleteConfirm && (
            <div className="modal-overlay" onClick={() => { if (!deleting) { setShowDeleteConfirm(false); setDeleteError('') } }}>
              <div className="modal-sheet" onClick={e => e.stopPropagation()}>
                <div className="modal-handle" />
                <div className="modal-title" style={{ padding: '0 16px' }}>Delete Spot</div>
                <div style={{ padding: '0 16px 8px', fontSize: 12, color: 'var(--text-secondary)', textAlign: 'left', lineHeight: 1.6 }}>
                  Are you sure you want to delete this spot? This cannot be undone.
                </div>
                {deleteError && (
                  <div style={{ padding: '0 20px 8px', fontSize: 11, color: '#e07070', textAlign: 'center', fontWeight: 700 }}>
                    {deleteError}
                  </div>
                )}
                <div style={{ padding: '8px 16px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button onClick={handleDeleteSpot} disabled={deleting}
                    style={{ width: '100%', padding: 13, borderRadius: 6, background: '#d4785a', border: 'none', color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif', opacity: deleting ? 0.7 : 1 }}>
                    {deleting ? 'Deleting...' : 'Delete'}
                  </button>
                  <button onClick={() => { if (!deleting) { setShowDeleteConfirm(false); setDeleteError('') } }} disabled={deleting}
                    style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1.5px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}
          <SpotSaveErrorModal problems={editSaveProblems} onClose={closeEditSaveProblems} />
        </div>,
        document.body
      )}

      {/* ── Lightbox with pinch zoom ──────────────────────── */}
      {lightboxOpen && allSlides.length > 0 && createPortal(
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.96)', zIndex: LAYERS.SHEET, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', touchAction: 'none' }}
          onTouchStart={onLbTouchStart}
          onTouchMove={onLbTouchMove}
          onTouchEnd={onLbTouchEnd}
          onClick={() => { setLightboxOpen(false); resetLbZoom() }}
        >
          <div onClick={e => { e.stopPropagation(); setLightboxOpen(false); resetLbZoom() }} style={{ position: 'absolute', top: 'calc(env(safe-area-inset-top, 0px) + 16px)', right: 16, width: 44, height: 44, borderRadius: '50%', background: 'rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: LAYERS.PAGE_CONTENT + 10 }}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><line x1="2" y1="2" x2="12" y2="12" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /><line x1="12" y1="2" x2="2" y2="12" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </div>
          {allSlides.length > 1 && (
            <div style={{ position: 'absolute', top: 'calc(env(safe-area-inset-top, 0px) + 18px)', left: 0, right: 0, textAlign: 'center', fontSize: 11, color: 'rgba(255,255,255,0.55)', fontWeight: 700, letterSpacing: 1 }}>
              {lightboxIndex + 1} / {allSlides.length}
            </div>
          )}

          <div style={{ position: 'relative', width: '100%', height: '80%', overflow: 'hidden' }}>
            {allSlides.map((slide, i) => {
              const translateX = `translateX(calc(${(i - lightboxIndex) * 100}% + ${lbScale <= 1 ? lbDragX : 0}px))`
              const trans = lbTransitioning ? 'transform 0.28s cubic-bezier(0.25,0.1,0.25,1)' : 'none'
              if (slide.type === 'photo') {
                return (
                  <div key={i} style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: translateX, transition: trans, willChange: 'transform' }}>
                    <img
                      src={slide.url}
                      alt={spot.title}
                      width="1200" height="900"
                      loading="lazy" decoding="async"
                      style={{
                        maxWidth: '100%', maxHeight: '100%', objectFit: 'contain',
                        userSelect: 'none', WebkitTouchCallout: 'none', pointerEvents: 'none', display: 'block',
                        transform: i === lightboxIndex ? `scale(${lbScale}) translate(${lbPanX / lbScale}px, ${lbPanY / lbScale}px)` : undefined,
                        transformOrigin: 'center center', willChange: 'transform',
                      }}
                      draggable={false} onContextMenu={e => e.preventDefault()}
                    />
                  </div>
                )
              }
              if (slide.type === 'satellite') {
                return (
                  <div key="lb-satellite" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: translateX, transition: trans, willChange: 'transform', background: '#ECEDF2' }}>
                    {locationStaticImgUrl && !locationImgError && (
                      <img src={locationStaticImgUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', pointerEvents: 'none', userSelect: 'none' }} />
                    )}
                    <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -100%)', pointerEvents: 'none' }}>
                      <SpotPin {...getSpotPinColors(spot)} />
                    </div>
                  </div>
                )
              }
              return null
            })}
          </div>

          {allSlides.length > 1 && lbScale <= 1 && (
            <div style={{ position: 'absolute', bottom: 48, display: 'flex', gap: 6 }}>
              {allSlides.map((_, i) => (
                <div key={i} onClick={e => { e.stopPropagation(); setLbTransitioning(true); setLightboxIndex(i); resetLbZoom() }}
                  style={{ width: i === lightboxIndex ? 8 : 6, height: i === lightboxIndex ? 8 : 6, borderRadius: '50%', background: i === lightboxIndex ? '#d4785a' : 'rgba(255,255,255,0.4)', cursor: 'pointer', transition: 'all 0.15s' }} />
              ))}
            </div>
          )}

          <div style={{ position: 'absolute', bottom: 22, fontSize: 10, color: 'rgba(255,255,255,0.28)', fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>
            {lbScale > 1 ? 'Double-tap to reset · Pinch to zoom' : 'Swipe to view'}
          </div>
        </div>,
        document.body
      )}
      {showTos && <TermsOfService onClose={() => setShowTos(false)} />}
      {showUnhideModal && createPortal(
        <div className="modal-overlay" onClick={() => setShowUnhideModal(false)} style={{ zIndex: LAYERS.CONFIRM }}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div style={{ padding: '4px 16px 12px', fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Unhide This Spot?
            </div>
            <div style={{ padding: '0 16px 16px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              This spot will show back up in your feed and search results.
            </div>
            <div style={{ padding: '0 16px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                onClick={async () => {
                  setShowUnhideModal(false)
                  await onUnhidePress?.()
                }}
                style={{ width: '100%', padding: 13, borderRadius: 6, background: '#d4785a', border: 'none', color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}
              >
                Unhide Spot
              </button>
              <button
                onClick={() => setShowUnhideModal(false)}
                style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {(showHideModal || hideModalClosing) && createPortal(
        <div className="modal-overlay" onClick={closeHideModal} style={{ zIndex: LAYERS.CONFIRM }}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()} style={hideModalClosing ? { animation: 'slideOutDown 0.18s ease-in forwards' } : undefined}>
            <div className="modal-handle" />
            <div style={{ padding: '4px 16px 12px', fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Hide This Spot?
            </div>
            <div style={{ padding: '0 16px 16px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              This spot won't show up in your feed anymore. You can unhide it anytime from your profile.
            </div>
            {hideError && <div style={{ padding: '0 16px 12px', fontSize: 11, color: '#e07070', fontWeight: 700 }}>{hideError}</div>}
            <div style={{ padding: '0 16px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button onClick={confirmHide} style={{ width: '100%', padding: 13, borderRadius: 6, background: '#d4785a', border: 'none', color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>
                Hide Spot
              </button>
              <button onClick={closeHideModal} style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>
                Cancel
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {shareCopied && createPortal(
        <div style={{ position: 'fixed', bottom: 'calc(max(env(safe-area-inset-bottom), 24px) + 88px)', left: '50%', transform: 'translateX(-50%)', background: '#2a1e14', color: '#fff', padding: '8px 18px', borderRadius: 20, fontSize: 11, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', zIndex: LAYERS.TOAST, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
          Link Copied!
        </div>,
        document.body
      )}
      {/* ONE share sheet: a choice screen (Share With Friends / Share Link),
          swapped in place for the friend-picker content — never a second
          sheet animated on top of this one. */}
      {showShareSheet && createPortal(
        <div className="modal-overlay" onClick={closeShareSheet}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()} style={{ maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
            <div className="modal-handle" />
            {shareSheetMode === 'choice' ? (
              <>
                <div className="modal-title" style={{ padding: '0 20px' }}>Share</div>
                <div
                  className="modal-row"
                  onClick={() => { if (!user) { closeShareSheet(); onGoProfile?.(); return } setShareSheetMode('friends') }}
                >
                  <FriendsIcon color="#d4785a" size={16} />
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', letterSpacing: 0.5, textTransform: 'uppercase' }}>Share With Friends</span>
                </div>
                <div
                  className="modal-row"
                  onClick={() => { closeShareSheet(); handleShare() }}
                >
                  <ShareIcon color="#d4785a" />
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', letterSpacing: 0.5, textTransform: 'uppercase' }}>Share Link</span>
                </div>
              </>
            ) : (
              <SendToFriendsContent
                spot={spot}
                onBack={() => setShareSheetMode('choice')}
                onClose={closeShareSheet}
                onSent={handleSpotSent}
                onGoProfile={onGoProfile}
              />
            )}
          </div>
        </div>,
        document.body
      )}
      {sendToast && createPortal(
        <div style={{ position: 'fixed', bottom: 'calc(max(env(safe-area-inset-bottom), 24px) + 88px)', left: '50%', transform: 'translateX(-50%)', background: '#2a1e14', color: '#fff', padding: '8px 18px', borderRadius: 20, fontSize: 11, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', zIndex: LAYERS.TOAST, maxWidth: 'calc(100vw - 48px)', textAlign: 'center', pointerEvents: 'none' }}>
          {sendToast}
        </div>,
        document.body
      )}
      {showTrickSheet && (
        <AddToTrickListSheet
          spot={spot}
          user={user}
          initialData={trickSheetData}
          onClose={() => setShowTrickSheet(false)}
          onGoProfile={onGoProfile}
        />
      )}
      {showCreditSheet && (
        <SpotCreditSheet
          spot={spot}
          onClose={() => setShowCreditSheet(false)}
          onSaved={(updatedSpot) => {
            mergeSpotIntoCache(updatedSpot)
            onEditSuccess?.(updatedSpot)
          }}
          onError={(message) => {
            setCreditError(message)
            setTimeout(() => setCreditError(''), 3000)
          }}
        />
      )}
      {creditError && createPortal(
        <div style={{ position: 'fixed', bottom: 'calc(max(env(safe-area-inset-bottom), 24px) + 88px)', left: '50%', transform: 'translateX(-50%)', background: '#FFFFFF', border: '1px solid #EAD8C8', color: '#e07070', padding: '8px 18px', borderRadius: 20, fontSize: 11, fontWeight: 700, zIndex: LAYERS.TOAST, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
          {creditError}
        </div>,
        document.body
      )}
      {showAddCommunityPhoto && communityPhotosAvailable && user && (() => { dbg('sheet_rendered'); return null })()}
      {showAddCommunityPhoto && communityPhotosAvailable && user && (
        <CommunityPhotoModal
          spot={spot}
          user={user}
          isAdmin={isAdmin}
          onAdded={(urls) => {
            setCommunityPhotos(prev => [...prev, ...urls.map(photo_url => ({ photo_url }))])
            setShowAddCommunityPhoto(false)
            setCommunityPhotoToast(`${urls.length === 1 ? 'Photo' : `${urls.length} photos`} added!`)
            setTimeout(() => setCommunityPhotoToast(''), 2500)
          }}
          onClose={() => setShowAddCommunityPhoto(false)}
        />
      )}
      {communityPhotoToast ? (
        <div style={{ position: 'fixed', bottom: 'calc(100px + env(safe-area-inset-bottom))', left: '50%', transform: 'translateX(-50%)', zIndex: LAYERS.TOAST, background: '#3D4454', color: '#FDF8F0', borderRadius: 8, padding: '10px 18px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
          {communityPhotoToast}
        </div>
      ) : null}
    </div>
  )
})

export default SpotDetail
