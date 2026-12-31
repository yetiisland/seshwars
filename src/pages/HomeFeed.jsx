import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { transformImageUrl } from '../utils/imageUrl'
import { haversineDistance } from '../hooks/useGeolocation'
import AddFriendButton from '../components/AddFriendButton'
import InitialsAvatar from '../components/InitialsAvatar'
import Navbar from '../components/Navbar'
import { buildStaticMapUrl } from '../lib/staticMap'

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN
const RADII = [25, 50, 100, 250, null]
const TARGET = 20
const PAGE_SIZE = 15

let cachedSpotCount = null

function relativeTime(ts) {
  const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000)
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`
  if (diff < 2592000) return `${Math.floor(diff / 604800)}w ago`
  return `${Math.floor(diff / 2592000)}mo ago`
}

function cityStateFromAddress(address) {
  if (!address) return null
  const parts = address.split(',')
  if (parts.length < 2) return null
  const city = parts[parts.length - 2]?.trim()
  const stateZip = parts[parts.length - 1]?.trim()
  const state = stateZip?.replace(/\s+\d{5}(-\d{4})?$/, '').trim()
  if (!city) return null
  return state ? `${city}, ${state}` : city
}

function OdometerWheel({ digit, duration, animationKey }) {
  const colRef = useRef()
  const cellH = 72
  const finalY = -(20 + digit) * cellH
  const cells = Array.from({ length: 30 }, (_, i) => i % 10)

  useEffect(() => {
    const col = colRef.current
    if (!col) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      col.style.transition = 'none'
      col.style.transform = `translateY(${finalY}px)`
      return
    }
    col.style.transition = 'none'
    col.style.transform = 'translateY(0px)'
    col.getBoundingClientRect()
    requestAnimationFrame(() => {
      col.style.transition = `transform ${duration}s cubic-bezier(.15,.7,.12,1)`
      col.style.transform = `translateY(${finalY}px)`
    })
  }, [animationKey, digit, duration, finalY])

  return (
    <div style={{
      width: 50, height: cellH, borderRadius: 10, overflow: 'hidden', background: '#FDF8F0',
      boxShadow: 'inset 0 6px 8px -4px rgba(0,0,0,.35), inset 0 -6px 8px -4px rgba(0,0,0,.35)',
      position: 'relative', flexShrink: 0,
    }}>
      <div style={{ position: 'absolute', top: 'calc(50% - 1px)', left: 0, right: 0, height: 2, background: 'rgba(34,28,24,.18)', zIndex: 1, pointerEvents: 'none' }} />
      <div ref={colRef} style={{ willChange: 'transform' }}>
        {cells.map((d, i) => (
          <div key={i} style={{
            height: cellH, width: 50,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: "'Barlow Condensed', sans-serif",
            fontWeight: 800, fontSize: 56, color: '#221c18',
            fontVariantNumeric: 'tabular-nums', userSelect: 'none',
            lineHeight: 1,
          }}>
            {d}
          </div>
        ))}
      </div>
    </div>
  )
}

function SpotCounterCard({ count, animationKey }) {
  const formatted = (count ?? 0).toLocaleString('en-US')
  const chars = Array.from(formatted)
  const digits = chars.filter(c => c >= '0' && c <= '9')
  const n = digits.length

  let digitI = 0
  const durationFor = (i) => n > 1 ? 1.4 + (i / (n - 1)) * 1.4 : 2.1

  return (
    <div style={{ background: '#221c18', borderRadius: 22, padding: 20, margin: '16px 16px 0' }}>
      <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.22em', color: '#e8a385', textTransform: 'uppercase', textAlign: 'center', marginBottom: 12 }}>
        Spots on the Map
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 6, alignItems: 'center' }}>
        {chars.map((c, i) => {
          if (c < '0' || c > '9') {
            return (
              <span key={i} style={{
                fontFamily: "'Barlow Condensed', sans-serif",
                fontWeight: 800, fontSize: 44, color: '#FDF8F0',
                lineHeight: `${72}px`, userSelect: 'none',
              }}>
                {c}
              </span>
            )
          }
          const d = digitI++
          return (
            <OdometerWheel
              key={i}
              digit={parseInt(c)}
              duration={durationFor(d)}
              animationKey={animationKey}
            />
          )
        })}
      </div>
    </div>
  )
}

function SkeletonCard() {
  return (
    <div style={{ background: '#fff', border: '1px solid #EFE3D6', borderRadius: 20, overflow: 'hidden', marginBottom: 16, margin: '0 16px 16px' }}>
      <div style={{ width: '100%', height: 200, background: '#E8DDD0' }} />
      <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ width: 34, height: 34, borderRadius: '50%', background: '#E8DDD0' }} />
          <div style={{ flex: 1, height: 12, borderRadius: 4, background: '#E8DDD0' }} />
        </div>
        <div style={{ height: 14, borderRadius: 4, background: '#E8DDD0', width: '60%' }} />
      </div>
    </div>
  )
}

async function fetchProfiles(userIds) {
  const unique = [...new Set(userIds.filter(Boolean))]
  if (!unique.length) return {}
  const { data } = await supabase.from('profiles').select('id, username, first_name, avatar_url').in('id', unique)
  return Object.fromEntries((data || []).map(p => [p.id, p]))
}

async function fetchFriendships(viewerUserId, targetUserIds) {
  if (!viewerUserId || !targetUserIds.length) return {}
  const unique = [...new Set(targetUserIds.filter(x => x && x !== viewerUserId))]
  if (!unique.length) return {}
  const { data } = await supabase
    .from('friendships')
    .select('id, status, requester_id, addressee_id')
    .or(unique.map(uid => `and(requester_id.eq.${viewerUserId},addressee_id.eq.${uid}),and(requester_id.eq.${uid},addressee_id.eq.${viewerUserId})`).join(','))
  if (!data) return {}
  const map = {}
  for (const f of data) {
    const other = f.requester_id === viewerUserId ? f.addressee_id : f.requester_id
    map[other] = { status: f.status, isRequester: f.requester_id === viewerUserId, friendshipId: f.id }
  }
  return map
}

async function fetchSpotLikes(spotIds, userId) {
  if (!spotIds.length) return {}
  const { data } = await supabase.from('spot_likes').select('spot_id, user_id').in('spot_id', spotIds)
  const result = {}
  for (const id of spotIds) result[id] = { count: 0, likedByMe: false }
  for (const row of (data || [])) {
    if (result[row.spot_id]) result[row.spot_id].count++
    if (row.user_id === userId) result[row.spot_id].likedByMe = true
  }
  return result
}

async function fetchCommentCounts(spotIds) {
  if (!spotIds.length) return {}
  const { data } = await supabase.from('spot_comments').select('spot_id').in('spot_id', spotIds)
  const result = {}
  for (const id of spotIds) result[id] = 0
  for (const row of (data || [])) { if (result[row.spot_id] !== undefined) result[row.spot_id]++ }
  return result
}

async function loadActivities({ friendIds, userLocation, radiusIndex, offset, limit }) {
  const radius = RADII[radiusIndex]

  const baseSpotFilter = supabase.from('spots').select('id,slug,title,type,photos,cover_crop,latitude,longitude,address,created_at,added_by')
    .eq('visibility', 'public').eq('moderation_status', 'approved')

  const [spotsRes, reviewsRes, photosRes, clipsRes] = await Promise.all([
    baseSpotFilter.order('created_at', { ascending: false }).range(offset, offset + limit * 2),
    supabase.from('spot_reviews').select('id,spot_id,user_id,rating,created_at,spots!inner(id,slug,title,photos,cover_crop,latitude,longitude,address,added_by,visibility,moderation_status)').eq('spots.visibility', 'public').eq('spots.moderation_status', 'approved').order('created_at', { ascending: false }).range(offset, offset + limit * 2),
    supabase.from('spot_community_photos').select('id,spot_id,user_id,photo_url,created_at,spots!inner(id,slug,title,photos,cover_crop,latitude,longitude,address,added_by,visibility,moderation_status)').eq('spots.visibility', 'public').eq('spots.moderation_status', 'approved').eq('moderation_status', 'approved').order('created_at', { ascending: false }).range(offset, offset + limit * 2),
    supabase.from('spot_clips').select('id,spot_id,user_id,thumbnail_url,url,created_at,spots!inner(id,slug,title,photos,cover_crop,latitude,longitude,address,added_by,visibility,moderation_status)').eq('spots.visibility', 'public').eq('spots.moderation_status', 'approved').or('moderation_status.eq.approved,moderation_status.is.null').order('created_at', { ascending: false }).range(offset, offset + limit * 2),
  ])

  const items = []

  for (const s of (spotsRes.data || [])) {
    items.push({ type: 'spot', id: `spot-${s.id}`, userId: s.added_by, spot: s, createdAt: s.created_at, action: 'added a spot' })
  }
  for (const r of (reviewsRes.data || [])) {
    const sp = r.spots
    if (!sp) continue
    items.push({ type: 'review', id: `review-${r.id}`, userId: r.user_id, spot: sp, createdAt: r.created_at, action: `rated ${r.rating} ${r.rating === 1 ? 'star' : 'stars'}`, photo: sp.photos?.[0] })
  }
  for (const p of (photosRes.data || [])) {
    const sp = p.spots
    if (!sp) continue
    items.push({ type: 'photo', id: `photo-${p.id}`, userId: p.user_id, spot: sp, createdAt: p.created_at, action: 'added a photo', photo: p.photo_url })
  }
  for (const c of (clipsRes.data || [])) {
    const sp = c.spots
    if (!sp) continue
    items.push({ type: 'clip', id: `clip-${c.id}`, userId: c.user_id, spot: sp, createdAt: c.created_at, action: 'posted a clip', photo: c.thumbnail_url || sp.photos?.[0] })
  }

  items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))

  return items.filter(item => {
    const sp = item.spot
    if (!sp) return false
    const isFriend = friendIds instanceof Set ? friendIds.has(item.userId) : friendIds?.includes?.(item.userId)
    if (isFriend) return true
    if (!userLocation || sp.latitude == null || sp.longitude == null) return radius == null
    if (radius == null) return true
    const dist = haversineDistance(userLocation.latitude, userLocation.longitude, sp.latitude, sp.longitude)
    return dist <= radius
  })
}

export default function HomeFeed({ isActive, user, friendIds, userLocation, onSpotClick, onSearch, onAddSpot, onGoProfile, onSpotsTab }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [profiles, setProfiles] = useState({})
  const [friendships, setFriendships] = useState({})
  const [spotLikes, setSpotLikes] = useState({})
  const [commentCounts, setCommentCounts] = useState({})
  const [spotCount, setSpotCount] = useState(cachedSpotCount)
  const [animationKey, setAnimationKey] = useState(0)
  const offsetRef = useRef(0)
  const radiusIndexRef = useRef(0)
  const userLocationRef = useRef(userLocation)
  const itemsRef = useRef([])
  useEffect(() => { userLocationRef.current = userLocation }, [userLocation])
  useEffect(() => { itemsRef.current = items }, [items])

  useEffect(() => {
    if (cachedSpotCount !== null) { setSpotCount(cachedSpotCount); return }
    supabase.from('spots').select('*', { count: 'exact', head: true })
      .eq('visibility', 'public').eq('moderation_status', 'approved')
      .then(({ count }) => { cachedSpotCount = count ?? 0; setSpotCount(cachedSpotCount) })
  }, [])

  const load = useCallback(async (reset = false) => {
    if (reset) { setLoading(true); offsetRef.current = 0; radiusIndexRef.current = 0 }
    else setLoadingMore(true)

    let allItems = reset ? [] : itemsRef.current
    let radiusIndex = reset ? 0 : radiusIndexRef.current
    let offset = reset ? 0 : offsetRef.current

    while (allItems.length < TARGET && radiusIndex < RADII.length) {
      const batch = await loadActivities({ friendIds: friendIds || [], userLocation: userLocationRef.current, radiusIndex, offset, limit: PAGE_SIZE })
      const deduped = batch.filter(b => !allItems.some(a => a.id === b.id))
      allItems = [...allItems, ...deduped]
      if (deduped.length < PAGE_SIZE) {
        radiusIndex++
        offset = 0
      } else {
        offset += PAGE_SIZE
        break
      }
    }

    offsetRef.current = offset
    radiusIndexRef.current = radiusIndex

    const userIds = [...new Set(allItems.map(i => i.userId).filter(Boolean))]
    const spotIds = [...new Set(allItems.map(i => i.spot?.id).filter(Boolean))]
    const [profileMap, friendshipMap, likesMap, commentMap] = await Promise.all([
      fetchProfiles(userIds),
      user ? fetchFriendships(user.id, userIds.filter(id => id !== user.id)) : Promise.resolve({}),
      fetchSpotLikes(spotIds, user?.id),
      fetchCommentCounts(spotIds),
    ])

    if (reset) {
      setItems(allItems)
      setProfiles(profileMap)
      setFriendships(friendshipMap)
      setSpotLikes(likesMap)
      setCommentCounts(commentMap)
    } else {
      setItems(prev => {
        const merged = [...prev, ...allItems.filter(b => !prev.some(a => a.id === b.id))]
        return merged
      })
      setProfiles(prev => ({ ...prev, ...profileMap }))
      setFriendships(prev => ({ ...prev, ...friendshipMap }))
      setSpotLikes(prev => ({ ...prev, ...likesMap }))
      setCommentCounts(prev => ({ ...prev, ...commentMap }))
    }

    setHasMore(radiusIndex < RADII.length || offset > 0)
    setLoading(false)
    setLoadingMore(false)
  }, [friendIds, user?.id])

  const handleFeedLike = async (e, spotId) => {
    e.stopPropagation()
    if (!user) { onGoProfile?.(); return }
    const current = spotLikes[spotId] ?? { count: 0, likedByMe: false }
    const liking = !current.likedByMe
    setSpotLikes(prev => ({ ...prev, [spotId]: { count: liking ? current.count + 1 : current.count - 1, likedByMe: liking } }))
    if (liking) {
      const { error } = await supabase.from('spot_likes').insert({ spot_id: spotId, user_id: user.id })
      if (error) setSpotLikes(prev => ({ ...prev, [spotId]: current }))
    } else {
      const { error } = await supabase.from('spot_likes').delete().eq('spot_id', spotId).eq('user_id', user.id)
      if (error) setSpotLikes(prev => ({ ...prev, [spotId]: current }))
    }
  }

  useEffect(() => {
    if (isActive) {
      load(true)
      setAnimationKey(k => k + 1)
    }
  }, [isActive, load])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#FDF8F0', overflow: 'hidden' }}>
      <Navbar onAddSpot={onAddSpot} onSearch={onSearch} />
      <div className="scroll-area" style={{ padding: 0 }}>

        {/* ── Spot counter card ── */}
        <SpotCounterCard count={spotCount ?? 0} animationKey={animationKey} />
        <div style={{ fontSize: 14, color: '#cdbfb2', textAlign: 'center', padding: '12px 16px 0', lineHeight: 1.5 }}>
          Street spots and skateparks, dropped by skaters.
        </div>

        {/* ── FIND SKATE SPOTS button ── */}
        <div style={{ padding: '16px 16px 0' }}>
          <button
            type="button"
            onClick={() => onSpotsTab?.()}
            style={{
              width: '100%', height: 56, background: '#d4785a', color: '#FDF8F0',
              border: 'none', borderRadius: 14, cursor: 'pointer',
              fontWeight: 800, fontSize: 16, letterSpacing: '0.14em', textTransform: 'uppercase',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
              touchAction: 'manipulation',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="#FDF8F0" />
              <circle cx="12" cy="9" r="2.5" fill="#d4785a" />
            </svg>
            Find Skate Spots
          </button>
        </div>

        {/* ── Feed ── */}
        <div style={{ padding: '16px 16px 0' }}>
          {!user && (
            <div style={{ background: '#FDF8F0', borderRadius: 10, padding: '12px 14px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 10, border: '1px solid #EAD8C8' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" stroke="#d4785a" strokeWidth="1.6" strokeLinecap="round" />
                <circle cx="9" cy="7" r="4" stroke="#d4785a" strokeWidth="1.6" />
                <path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" stroke="#d4785a" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)', flex: 1, lineHeight: 1.5 }}>Log in to see what your friends are skating.</span>
            </div>
          )}

          {loading ? (
            <>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </>
          ) : items.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 24px' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>Nothing yet</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                {user ? 'Add friends or explore nearby spots to see activity here.' : 'Log in and add friends to see activity here.'}
              </div>
            </div>
          ) : (
            <>
              {items.map(item => {
                const profile = profiles[item.userId]
                const sp = item.spot
                const isFriend = friendIds instanceof Set ? friendIds.has(item.userId) : friendIds?.includes?.(item.userId)
                const friendship = friendships[item.userId] ?? null
                const isSelf = user?.id === item.userId

                if (item.type === 'spot') {
                  const photos = sp?.photos || []
                  const photoCount = photos.length
                  const cityState = cityStateFromAddress(sp?.address)
                  const satelliteUrl = photoCount === 0 && sp?.latitude && sp?.longitude
                    ? buildStaticMapUrl(sp.longitude, sp.latitude, 400, 200)
                    : null

                  return (
                    <div
                      key={item.id}
                      style={{ background: '#fff', border: '1px solid #EFE3D6', borderRadius: 20, overflow: 'hidden', marginBottom: 16 }}
                    >
                      {/* Top row */}
                      <div style={{ padding: '10px 10px 10px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div
                          style={{ cursor: item.userId ? 'pointer' : 'default', flexShrink: 0 }}
                          onClick={() => item.userId && onGoProfile?.({ id: item.userId, username: profile?.username, avatar_url: profile?.avatar_url })}
                        >
                          <InitialsAvatar
                            avatarUrl={profile?.avatar_url}
                            initials={(profile?.first_name || profile?.username || '?')[0]?.toUpperCase()}
                            size={34}
                            bg="#d4785a"
                          />
                        </div>
                        <div
                          style={{ flex: 1, minWidth: 0, cursor: item.userId ? 'pointer' : 'default' }}
                          onClick={() => item.userId && onGoProfile?.({ id: item.userId, username: profile?.username, avatar_url: profile?.avatar_url })}
                        >
                          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.2 }}>
                            @{profile?.username || profile?.first_name || 'someone'}
                          </div>
                          <div style={{ fontSize: 12.5, color: '#6f6259' }}>
                            added a spot · {relativeTime(item.createdAt)}
                          </div>
                        </div>
                        {!isSelf && item.userId && user && (
                          <div onClick={e => e.stopPropagation()} style={{ flexShrink: 0, height: 36, display: 'flex', alignItems: 'center' }}>
                            <AddFriendButton
                              targetUserId={item.userId}
                              friendshipStatus={friendship?.status ?? null}
                              isRequester={friendship?.isRequester ?? false}
                              friendshipId={friendship?.friendshipId ?? null}
                              onChange={(status, row) => setFriendships(prev => ({
                                ...prev,
                                [item.userId]: {
                                  status,
                                  friendshipId: row?.id ?? prev[item.userId]?.friendshipId,
                                  isRequester: row ? row.requester_id === user.id : prev[item.userId]?.isRequester,
                                },
                              }))}
                              labels={{ add: 'Follow', accept: 'Follow Back', pending: 'Requested', accepted: 'Friends' }}
                            />
                          </div>
                        )}
                      </div>

                      {/* Photo section — 200px tall */}
                      <div
                        onClick={() => sp && onSpotClick?.(sp)}
                        style={{ width: '100%', height: 200, overflow: 'hidden', cursor: sp ? 'pointer' : 'default', background: '#E8DDD0', position: 'relative' }}
                      >
                        {photoCount === 0 && satelliteUrl && (
                          <img src={satelliteUrl} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                        )}
                        {photoCount >= 1 && (
                          <img src={transformImageUrl(photos[0], 700)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                        )}
                        {photoCount >= 2 && (
                          <div style={{ position: 'absolute', bottom: 10, right: 10, width: 72, height: 72, borderRadius: 12, overflow: 'hidden', border: '2px solid #fff', boxShadow: '0 3px 10px rgba(0,0,0,.3)', flexShrink: 0 }}>
                            <img src={transformImageUrl(photos[1], 160)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                            <div style={{ position: 'absolute', inset: 0, background: 'rgba(34,28,24,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <span style={{ color: '#FDF8F0', fontSize: 20, fontWeight: 800, lineHeight: 1 }}>+{photoCount - 1}</span>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Bottom row */}
                      <div style={{ padding: '12px 14px 14px', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                        <div
                          style={{ flex: 1, minWidth: 0, cursor: sp ? 'pointer' : 'default' }}
                          onClick={() => sp && onSpotClick?.(sp)}
                        >
                          <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1.2 }}>
                            {sp?.title}
                          </div>
                          {cityState && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                              <svg width="12" height="14" viewBox="0 0 12 14" fill="none" aria-hidden="true">
                                <path d="M6 1C3.79 1 2 2.79 2 5c0 3 4 8 4 8s4-5 4-8c0-2.21-1.79-4-4-4z" fill="#d4785a" />
                                <circle cx="6" cy="5" r="1.5" fill="#FDF8F0" />
                              </svg>
                              <span style={{ fontSize: 14, fontWeight: 600, color: '#6f6259' }}>{cityState}</span>
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexShrink: 0, alignItems: 'flex-start', paddingTop: 2 }}>
                          <button
                            type="button"
                            onClick={(e) => sp && handleFeedLike(e, sp.id)}
                            style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', padding: '10px', margin: '-10px', cursor: 'pointer', touchAction: 'manipulation' }}
                          >
                            <svg width="24" height="24" viewBox="0 0 24 24" fill={spotLikes[sp?.id]?.likedByMe ? '#d4785a' : 'none'}>
                              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" stroke="#d4785a" strokeWidth="1.6" strokeLinejoin="round" />
                            </svg>
                            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', minWidth: 14 }}>{spotLikes[sp?.id]?.count ?? 0}</span>
                          </button>
                          <div
                            onClick={(e) => { e.stopPropagation(); sp && onSpotClick?.(sp, { scrollToComments: true }) }}
                            style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', padding: '10px', margin: '-10px' }}
                          >
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                              <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" stroke="#3D4454" strokeWidth="1.6" strokeLinejoin="round" />
                            </svg>
                            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', minWidth: 14 }}>{commentCounts[sp?.id] ?? 0}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                }

                // Non-spot items (reviews, photos, clips) — existing card style
                const thumb = item.photo || sp?.photos?.[0]
                return (
                  <div
                    key={item.id}
                    style={{ background: '#fff', borderRadius: 10, overflow: 'hidden', marginBottom: 16 }}
                  >
                    <div
                      style={{ padding: '10px 12px 8px', display: 'flex', alignItems: 'center', gap: 8, cursor: item.userId ? 'pointer' : 'default' }}
                      onClick={() => item.userId && onGoProfile?.({ id: item.userId, username: profile?.username, avatar_url: profile?.avatar_url })}
                    >
                      <InitialsAvatar
                        avatarUrl={profile?.avatar_url}
                        initials={(profile?.first_name || profile?.username || '?')[0]?.toUpperCase()}
                        size={32}
                        bg="#d4785a"
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>
                          @{profile?.username || profile?.first_name || 'someone'}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}> {item.action}</span>
                        <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 6 }}>{relativeTime(item.createdAt)}</span>
                      </div>
                      {!isSelf && item.userId && user && (
                        <div onClick={e => e.stopPropagation()}>
                          <AddFriendButton
                            targetUserId={item.userId}
                            friendshipStatus={friendship?.status ?? null}
                            isRequester={friendship?.isRequester ?? false}
                            friendshipId={friendship?.friendshipId ?? null}
                            onChange={(status, row) => setFriendships(prev => ({
                              ...prev,
                              [item.userId]: {
                                status,
                                friendshipId: row?.id ?? prev[item.userId]?.friendshipId,
                                isRequester: row ? row.requester_id === user.id : prev[item.userId]?.isRequester,
                              },
                            }))}
                            labels={{ add: 'Follow', accept: 'Follow Back', pending: 'Requested', accepted: 'Friends' }}
                          />
                        </div>
                      )}
                    </div>
                    {thumb && (
                      <div
                        onClick={() => sp && onSpotClick?.(sp)}
                        style={{ width: '100%', aspectRatio: '4/3', background: '#E8DDD0', overflow: 'hidden', cursor: 'pointer' }}
                      >
                        <img src={transformImageUrl(thumb, 800)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      </div>
                    )}
                    <div style={{ padding: '8px 12px 12px', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div
                        style={{ flex: 1, minWidth: 0, cursor: sp ? 'pointer' : 'default' }}
                        onClick={() => sp && onSpotClick?.(sp)}
                      >
                        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.3 }}>{sp?.title}</div>
                        {sp?.address && (
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700, marginTop: 2 }}>
                            {cityStateFromAddress(sp.address)}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexShrink: 0, alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={(e) => sp && handleFeedLike(e, sp.id)}
                          style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', padding: 0, cursor: 'pointer', touchAction: 'manipulation' }}
                        >
                          <svg width="20" height="20" viewBox="0 0 24 24" fill={spotLikes[sp?.id]?.likedByMe ? '#d4785a' : 'none'}>
                            <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" stroke="#d4785a" strokeWidth="1.6" strokeLinejoin="round" />
                          </svg>
                          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>{spotLikes[sp?.id]?.count ?? 0}</span>
                        </button>
                        <div
                          onClick={(e) => { e.stopPropagation(); sp && onSpotClick?.(sp, { scrollToComments: true }) }}
                          style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                        >
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" stroke="#3D4454" strokeWidth="1.6" strokeLinejoin="round" />
                          </svg>
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}

              {hasMore && (
                <div
                  onClick={() => !loadingMore && load(false)}
                  style={{ textAlign: 'center', padding: '12px 0 20px', fontSize: 11, fontWeight: 700, color: '#d4785a', letterSpacing: 0.5, textTransform: 'uppercase', cursor: 'pointer', opacity: loadingMore ? 0.5 : 1 }}
                >
                  {loadingMore ? 'Loading…' : 'Load More'}
                </div>
              )}
            </>
          )}
        </div>

        <div style={{ height: 'calc(80px + env(safe-area-inset-bottom))' }} />
      </div>
    </div>
  )
}
