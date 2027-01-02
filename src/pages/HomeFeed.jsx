import { useState, useEffect, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { transformImageUrl } from '../utils/imageUrl'
import { haversineDistance } from '../hooks/useGeolocation'
import AddFriendButton from '../components/AddFriendButton'
import InitialsAvatar from '../components/InitialsAvatar'
import Navbar from '../components/Navbar'
import { buildStaticMapUrl } from '../lib/staticMap'
import { LAYERS } from '../lib/layers'

const RADII = [25, 50, 100, 250, null]
const TARGET = 20
const PAGE_SIZE = 15

let cachedSpotCount = null

// Spot-list title style: 'Barlow' 13px 700 no-letter-spacing — HomeFeed titles match family/weight/spacing at +2px
const TITLE_STYLE = {
  fontSize: 15, fontWeight: 700, color: '#2a1f18', lineHeight: 1.2,
  fontFamily: "'Barlow', sans-serif", letterSpacing: 'normal',
}

function relativeTime(ts) {
  const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000)
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`
  if (diff < 2592000) return `${Math.floor(diff / 604800)}w ago`
  return `${Math.floor(diff / 2592000)}mo ago`
}

const US_STATES = ['Alabama','Alaska','Arizona','Arkansas','California','Colorado','Connecticut','Delaware','Florida','Georgia','Hawaii','Idaho','Illinois','Indiana','Iowa','Kansas','Kentucky','Louisiana','Maine','Maryland','Massachusetts','Michigan','Minnesota','Mississippi','Missouri','Montana','Nebraska','Nevada','New Hampshire','New Jersey','New Mexico','New York','North Carolina','North Dakota','Ohio','Oklahoma','Oregon','Pennsylvania','Rhode Island','South Carolina','South Dakota','Tennessee','Texas','Utah','Vermont','Virginia','Washington','West Virginia','Wisconsin','Wyoming','District of Columbia']

function formatCityState(address) {
  if (!address) return null
  const parts = address.split(',').map(p => p.trim()).filter(p => p && !/^united states$/i.test(p))
  for (let i = parts.length - 1; i >= 0; i--) {
    const seg = parts[i]
    const state = US_STATES.find(s => seg === s || seg.startsWith(s + ' '))
    if (state) {
      if (i > 0) return `${parts[i - 1]}, ${state}`
      return state
    }
  }
  if (parts.length >= 2) {
    const state = parts[parts.length - 1].replace(/\s+\d{5}(-\d{4})?$/, '').trim()
    const city = parts[parts.length - 2]
    return state ? `${city}, ${state}` : city
  }
  return parts[0] || null
}

// Clip URL helpers
function extractYouTubeId(url) {
  const m = url?.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/)
  return m?.[1] || null
}
function extractVimeoId(url) {
  const m = url?.match(/vimeo\.com\/(?:video\/)?(\d+)/)
  return m?.[1] || null
}
function extractInstagramId(url) {
  const m = url?.match(/instagram\.com\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/)
  return m?.[1] || null
}
function isImageUrl(url) {
  if (!url) return false
  if (url.includes('/image/upload/')) return true
  return /\.(jpg|jpeg|png|gif|webp|heic)(\?|$)/i.test(url)
}
function getClipEmbedUrl(clip) {
  if (clip.type !== 'link' && !clip.url) return null
  const ytId = extractYouTubeId(clip.url)
  if (ytId) return `https://www.youtube.com/embed/${ytId}?autoplay=1&playsinline=1`
  const vimeoId = extractVimeoId(clip.url)
  if (vimeoId) return `https://player.vimeo.com/video/${vimeoId}?autoplay=1`
  const igId = extractInstagramId(clip.url)
  if (igId) return `https://www.instagram.com/p/${igId}/embed/`
  return null
}
function getClipThumbnail(clip) {
  if (clip.thumbnail_url) return clip.thumbnail_url
  if (isImageUrl(clip.url)) return clip.url
  const ytId = extractYouTubeId(clip.url)
  if (ytId) return `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`
  return null
}

// ── OdometerWheel ──────────────────────────────────────────────────────────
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
    <div style={{ width: 50, height: cellH, borderRadius: 10, overflow: 'hidden', background: '#FDF8F0', boxShadow: 'inset 0 6px 8px -4px rgba(0,0,0,.35), inset 0 -6px 8px -4px rgba(0,0,0,.35)', position: 'relative', flexShrink: 0 }}>
      <div style={{ position: 'absolute', top: 'calc(50% - 1px)', left: 0, right: 0, height: 2, background: 'rgba(34,28,24,.18)', zIndex: 1, pointerEvents: 'none' }} />
      <div ref={colRef} style={{ willChange: 'transform' }}>
        {cells.map((d, i) => (
          <div key={i} style={{ height: cellH, width: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 800, fontSize: 56, color: '#221c18', fontVariantNumeric: 'tabular-nums', userSelect: 'none', lineHeight: 1 }}>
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
          if (c < '0' || c > '9') return (
            <span key={i} style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 800, fontSize: 44, color: '#FDF8F0', lineHeight: `${72}px`, userSelect: 'none' }}>{c}</span>
          )
          const d = digitI++
          return <OdometerWheel key={i} digit={parseInt(c)} duration={durationFor(d)} animationKey={animationKey} />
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

// ── Shared SVGs ─────────────────────────────────────────────────────────────
function PinIcon({ size = 12 }) {
  return (
    <svg width={size} height={Math.round(size * 14 / 12)} viewBox="0 0 12 14" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d="M6 1C3.79 1 2 2.79 2 5c0 3 4 8 4 8s4-5 4-8c0-2.21-1.79-4-4-4z" fill="#d4785a" />
      <circle cx="6" cy="5" r="1.5" fill="#FDF8F0" />
    </svg>
  )
}

function StarRow({ rating, size = 15 }) {
  return (
    <div style={{ display: 'flex', gap: 2 }} aria-label={`${rating} out of 5 stars`}>
      {[1,2,3,4,5].map(n => (
        <svg key={n} width={size} height={size} viewBox="0 0 24 24" fill={n <= rating ? '#d4785a' : '#E8D9CB'}>
          <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" />
        </svg>
      ))}
    </div>
  )
}

// ── Minimal clip lightbox ───────────────────────────────────────────────────
function FeedClipViewer({ clip, onClose }) {
  const embedUrl = getClipEmbedUrl(clip)
  const isImg = isImageUrl(clip.url)
  const thumb = getClipThumbnail(clip)

  return createPortal(
    <div
      style={{ position: 'fixed', inset: 0, zIndex: LAYERS.SHEET, background: 'rgba(0,0,0,0.97)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ position: 'absolute', top: 'calc(env(safe-area-inset-top, 0px) + 14px)', right: 16, width: 36, height: 36, borderRadius: '50%', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: 1 }}
        onClickCapture={onClose}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><line x1="3" y1="3" x2="13" y2="13" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /><line x1="13" y1="3" x2="3" y2="13" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /></svg>
      </div>
      <div style={{ width: '100%', maxWidth: 560, padding: '0 12px', boxSizing: 'border-box' }} onClick={e => e.stopPropagation()}>
        {isImg ? (
          <img src={clip.url} alt="" style={{ maxWidth: '100%', maxHeight: '70vh', borderRadius: 8, display: 'block', objectFit: 'contain', margin: '0 auto' }} />
        ) : embedUrl ? (
          <iframe src={embedUrl} style={{ width: '100%', aspectRatio: '16/9', border: 'none', borderRadius: 8, display: 'block', maxHeight: '60vh' }} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
        ) : clip.url && !extractYouTubeId(clip.url) && !extractVimeoId(clip.url) && !extractInstagramId(clip.url) ? (
          <video autoPlay playsInline preload="metadata" style={{ width: '100%', maxHeight: '65vh', borderRadius: 8, display: 'block' }}>
            <source src={clip.url} type="video/mp4" />
          </video>
        ) : thumb ? (
          <img src={thumb} alt="" style={{ maxWidth: '100%', maxHeight: '60vh', borderRadius: 8, display: 'block', margin: '0 auto' }} />
        ) : null}
        {clip.clipTitle && (
          <div style={{ marginTop: 12, fontSize: 15, fontWeight: 700, color: '#fff', textAlign: 'center' }}>{clip.clipTitle}</div>
        )}
      </div>
    </div>,
    document.body
  )
}

// ── Data fetching ───────────────────────────────────────────────────────────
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
  const { data } = await supabase.from('spot_comments').select('spot_id').in('spot_id', spotIds).is('clip_id', null)
  const result = {}
  for (const id of spotIds) result[id] = 0
  for (const row of (data || [])) { if (result[row.spot_id] !== undefined) result[row.spot_id]++ }
  return result
}

async function fetchClipCounts(clipIds, userId) {
  if (!clipIds.length) return {}
  const result = {}
  for (const id of clipIds) result[id] = { likes: 0, comments: 0, likedByMe: false }
  const [likeRes, commentRes] = await Promise.all([
    supabase.from('clip_likes').select('clip_id, user_id').in('clip_id', clipIds),
    supabase.from('spot_comments').select('clip_id').in('clip_id', clipIds).not('clip_id', 'is', null),
  ])
  for (const row of (likeRes.data || [])) {
    if (result[row.clip_id]) {
      result[row.clip_id].likes++
      if (row.user_id === userId) result[row.clip_id].likedByMe = true
    }
  }
  for (const row of (commentRes.data || [])) {
    if (row.clip_id && result[row.clip_id]) result[row.clip_id].comments++
  }
  return result
}

async function loadActivities({ friendIds, userLocation, radiusIndex, offset, limit }) {
  const radius = RADII[radiusIndex]
  const baseSpotFilter = supabase.from('spots').select('id,slug,title,type,photos,cover_crop,latitude,longitude,address,created_at,added_by')
    .eq('visibility', 'public').eq('moderation_status', 'approved')

  const [spotsRes, reviewsRes, photosRes, clipsRes, commentsRes] = await Promise.all([
    baseSpotFilter.order('created_at', { ascending: false }).range(offset, offset + limit * 2),
    supabase.from('spot_reviews').select('id,spot_id,user_id,rating,comment,created_at,spots!inner(id,slug,title,photos,cover_crop,latitude,longitude,address,added_by,visibility,moderation_status)').eq('spots.visibility', 'public').eq('spots.moderation_status', 'approved').order('created_at', { ascending: false }).range(offset, offset + limit * 2),
    supabase.from('spot_community_photos').select('id,spot_id,user_id,photo_url,created_at,spots!inner(id,slug,title,photos,cover_crop,latitude,longitude,address,added_by,visibility,moderation_status)').eq('spots.visibility', 'public').eq('spots.moderation_status', 'approved').eq('moderation_status', 'approved').order('created_at', { ascending: false }).range(offset, offset + limit * 2),
    supabase.from('spot_clips').select('id,spot_id,user_id,thumbnail_url,url,title,created_at,spots!inner(id,slug,title,photos,cover_crop,latitude,longitude,address,added_by,visibility,moderation_status)').eq('spots.visibility', 'public').eq('spots.moderation_status', 'approved').or('moderation_status.eq.approved,moderation_status.is.null').order('created_at', { ascending: false }).range(offset, offset + limit * 2),
    supabase.from('spot_comments').select('id,spot_id,user_id,text,created_at,spots!inner(id,slug,title,photos,cover_crop,latitude,longitude,address,added_by,visibility,moderation_status)').eq('spots.visibility', 'public').eq('spots.moderation_status', 'approved').is('clip_id', null).order('created_at', { ascending: false }).range(offset, offset + limit * 2),
  ])

  const rawItems = []

  for (const s of (spotsRes.data || [])) {
    rawItems.push({ type: 'spot', id: `spot-${s.id}`, userId: s.added_by, spot: s, createdAt: s.created_at, action: 'added a spot' })
  }
  for (const r of (reviewsRes.data || [])) {
    const sp = r.spots
    if (!sp) continue
    rawItems.push({ type: 'review', id: `review-${r.id}`, userId: r.user_id, spot: sp, createdAt: r.created_at, action: 'rated a spot', rating: r.rating, comment: r.comment || null })
  }
  for (const p of (photosRes.data || [])) {
    const sp = p.spots
    if (!sp) continue
    rawItems.push({ type: 'photo', id: `photo-${p.id}`, userId: p.user_id, spot: sp, createdAt: p.created_at, action: 'added a photo', photo: p.photo_url })
  }
  for (const c of (clipsRes.data || [])) {
    const sp = c.spots
    if (!sp) continue
    rawItems.push({ type: 'clip', id: `clip-${c.id}`, clipId: c.id, clipTitle: c.title || null, clipUrl: c.url, clipThumb: c.thumbnail_url, userId: c.user_id, spot: sp, createdAt: c.created_at, action: 'posted a clip' })
  }
  for (const c of (commentsRes.data || [])) {
    const sp = c.spots
    if (!sp) continue
    rawItems.push({ type: 'comment', id: `comment-${c.id}`, userId: c.user_id, spot: sp, createdAt: c.created_at, action: 'commented', comment: c.text })
  }

  // Group photos by user+spot within this batch
  const photoItems = rawItems.filter(i => i.type === 'photo')
  const otherItems = rawItems.filter(i => i.type !== 'photo')
  const photoGroups = new Map()
  for (const item of photoItems) {
    const key = `${item.userId}-${item.spot.id}`
    if (!photoGroups.has(key)) {
      photoGroups.set(key, { ...item, photos: [item.photo], id: `photo-${item.userId}-${item.spot.id}` })
    } else {
      const g = photoGroups.get(key)
      if (item.photo) g.photos.push(item.photo)
      if (new Date(item.createdAt) > new Date(g.createdAt)) g.createdAt = item.createdAt
    }
  }
  const groupedPhotos = [...photoGroups.values()].map(g => ({
    ...g,
    action: g.photos.length === 1 ? 'added a photo' : `added ${g.photos.length} photos`,
  }))

  const items = [...otherItems, ...groupedPhotos].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))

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

// ── Full-size card (spot / clip / photos / fallback) ────────────────────────
function FullCard({ item, profile, friendship, spotLikes, commentCounts, clipCounts, user, onSpotClick, onGoProfile, onClipOpen, handleFeedLike, setFriendships }) {
  const sp = item.spot
  const cityState = formatCityState(sp?.address)
  const isSelf = user?.id === item.userId
  const isClip = item.type === 'clip'
  const isPhoto = item.type === 'photo'

  const spotPhotos = sp?.photos || []
  const photoCount = spotPhotos.length
  const satelliteUrl = photoCount === 0 && sp?.latitude && sp?.longitude
    ? buildStaticMapUrl(sp.longitude, sp.latitude, 400, 200)
    : null

  const clipThumb = isClip ? (item.clipThumb || getClipThumbnail({ url: item.clipUrl, thumbnail_url: item.clipThumb })) : null
  const clipCnt = isClip ? (clipCounts[item.clipId] || { likes: 0, comments: 0 }) : null

  return (
    <div style={{ background: '#fff', border: '1px solid #EFE3D6', borderRadius: 20, overflow: 'hidden', marginBottom: 16 }}>
      {/* Top row */}
      <div style={{ padding: '10px 10px 10px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ cursor: item.userId ? 'pointer' : 'default', flexShrink: 0 }}
          onClick={() => item.userId && onGoProfile?.({ id: item.userId, username: profile?.username, avatar_url: profile?.avatar_url })}>
          <InitialsAvatar avatarUrl={profile?.avatar_url} initials={(profile?.first_name || profile?.username || '?')[0]?.toUpperCase()} size={34} bg="#d4785a" />
        </div>
        <div style={{ flex: 1, minWidth: 0, cursor: item.userId ? 'pointer' : 'default' }}
          onClick={() => item.userId && onGoProfile?.({ id: item.userId, username: profile?.username, avatar_url: profile?.avatar_url })}>
          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.2 }}>
            @{profile?.username || profile?.first_name || 'someone'}
          </div>
          <div style={{ fontSize: 12.5, color: '#6f6259' }}>
            {item.action} · {relativeTime(item.createdAt)}
          </div>
        </div>
        {/* Follow button: spot and clip only, not photos */}
        {!isPhoto && !isSelf && item.userId && user && (
          <div onClick={e => e.stopPropagation()} style={{ flexShrink: 0, height: 36, display: 'flex', alignItems: 'center' }}>
            <AddFriendButton
              targetUserId={item.userId}
              friendshipStatus={friendship?.status ?? null}
              isRequester={friendship?.isRequester ?? false}
              friendshipId={friendship?.friendshipId ?? null}
              onChange={(status, row) => setFriendships(prev => ({
                ...prev,
                [item.userId]: { status, friendshipId: row?.id ?? prev[item.userId]?.friendshipId, isRequester: row ? row.requester_id === user.id : prev[item.userId]?.isRequester },
              }))}
              labels={{ add: 'Follow', accept: 'Follow Back', pending: 'Requested', accepted: 'Friends' }}
            />
          </div>
        )}
      </div>

      {/* Media area */}
      {isClip ? (
        /* 2b: Clip thumbnail 220px */
        <div
          onClick={() => onClipOpen?.(item)}
          style={{ width: '100%', height: 220, background: '#1d1815', position: 'relative', cursor: 'pointer', overflow: 'hidden' }}
        >
          {clipThumb && <img src={transformImageUrl(clipThumb, 700)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
          {/* Play button */}
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ width: 60, height: 60, borderRadius: '50%', background: '#d4785a', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 14px rgba(0,0,0,.35)' }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" style={{ marginLeft: 3 }}>
                <path d="M6 4.5L19 12L6 19.5V4.5Z" fill="#FDF8F0" />
              </svg>
            </div>
          </div>
        </div>
      ) : isPhoto ? (
        /* 2c: Photos grid */
        <div onClick={() => sp && onSpotClick?.(sp)} style={{ cursor: sp ? 'pointer' : 'default', padding: '0 12px' }}>
          {item.photos.length === 1 ? (
            <div style={{ borderRadius: 12, overflow: 'hidden', height: 160 }}>
              <img src={transformImageUrl(item.photos[0], 700)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            </div>
          ) : item.photos.length === 2 ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 3 }}>
              {item.photos.map((url, i) => (
                <div key={i} style={{ aspectRatio: '1', overflow: 'hidden', borderRadius: i === 0 ? '12px 4px 4px 12px' : '4px 12px 12px 4px' }}>
                  <img src={transformImageUrl(url, 400)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 3 }}>
              {item.photos.slice(0, 3).map((url, i) => (
                <div key={i} style={{ aspectRatio: '1', overflow: 'hidden', position: 'relative', borderRadius: i === 0 ? '12px 4px 4px 12px' : i === 2 ? '4px 12px 12px 4px' : 4 }}>
                  <img src={transformImageUrl(url, 300)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  {i === 2 && item.photos.length > 3 && (
                    <div style={{ position: 'absolute', inset: 0, background: 'rgba(34,28,24,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <span style={{ color: '#FDF8F0', fontSize: 20, fontWeight: 800 }}>+{item.photos.length - 3}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* 2a: Spot photo area 200px */
        <div onClick={() => sp && onSpotClick?.(sp)} style={{ width: '100%', height: 200, overflow: 'hidden', cursor: sp ? 'pointer' : 'default', background: '#E8DDD0', position: 'relative' }}>
          {photoCount === 0 && satelliteUrl && <img src={satelliteUrl} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
          {photoCount >= 1 && <img src={transformImageUrl(spotPhotos[0], 700)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
          {photoCount >= 2 && (
            <div style={{ position: 'absolute', bottom: 10, right: 10, width: 72, height: 72, borderRadius: 12, overflow: 'hidden', border: '2px solid #fff', boxShadow: '0 3px 10px rgba(0,0,0,.3)' }}>
              <img src={transformImageUrl(spotPhotos[1], 160)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              <div style={{ position: 'absolute', inset: 0, background: 'rgba(34,28,24,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <span style={{ color: '#FDF8F0', fontSize: 20, fontWeight: 800, lineHeight: 1 }}>+{photoCount - 1}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom row */}
      {isClip ? (
        <div style={{ padding: '12px 14px 14px', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Clip title */}
            <div style={{ ...TITLE_STYLE, cursor: 'pointer' }} onClick={() => onClipOpen?.(item)}>
              {item.clipTitle || 'Clip'}
            </div>
            {/* Spot line */}
            <div
              onClick={() => sp && onSpotClick?.(sp)}
              style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4, cursor: sp ? 'pointer' : 'default', overflow: 'hidden' }}
            >
              <PinIcon size={14} />
              <span style={{ fontSize: 14, fontWeight: 600, color: '#6f6259', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sp?.title}{cityState ? ` · ${cityState}` : ''}
              </span>
            </div>
          </div>
          {/* Clip like + comment counts */}
          <div style={{ display: 'flex', gap: 8, flexShrink: 0, alignItems: 'flex-start', paddingTop: 2 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '10px', margin: '-10px' }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" stroke="#d4785a" strokeWidth="1.6" strokeLinejoin="round" />
              </svg>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', minWidth: 14 }}>{clipCnt?.likes ?? 0}</span>
            </div>
            <div
              onClick={() => sp && onSpotClick?.(sp)}
              style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', padding: '10px', margin: '-10px' }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" stroke="#3D4454" strokeWidth="1.6" strokeLinejoin="round" />
              </svg>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', minWidth: 14 }}>{clipCnt?.comments ?? 0}</span>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ padding: '12px 14px 14px', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0, cursor: sp ? 'pointer' : 'default' }} onClick={() => sp && onSpotClick?.(sp)}>
            <div style={TITLE_STYLE}>{sp?.title}</div>
            {cityState && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                <PinIcon size={14} />
                <span style={{ fontSize: 14, fontWeight: 600, color: '#6f6259' }}>{cityState}</span>
              </div>
            )}
          </div>
          {/* Like + comment (spot-level, not for photo type) */}
          {!isPhoto && (
            <div style={{ display: 'flex', gap: 8, flexShrink: 0, alignItems: 'flex-start', paddingTop: 2 }}>
              <button type="button" onClick={(e) => sp && handleFeedLike(e, sp.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', padding: '10px', margin: '-10px', cursor: 'pointer', touchAction: 'manipulation' }}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill={spotLikes[sp?.id]?.likedByMe ? '#d4785a' : 'none'}>
                  <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" stroke="#d4785a" strokeWidth="1.6" strokeLinejoin="round" />
                </svg>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', minWidth: 14 }}>{spotLikes[sp?.id]?.count ?? 0}</span>
              </button>
              <div onClick={(e) => { e.stopPropagation(); sp && onSpotClick?.(sp, { scrollToComments: true }) }}
                style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', padding: '10px', margin: '-10px' }}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                  <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" stroke="#3D4454" strokeWidth="1.6" strokeLinejoin="round" />
                </svg>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', minWidth: 14 }}>{commentCounts[sp?.id] ?? 0}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Compact card (review / comment) ────────────────────────────────────────
function CompactCard({ item, profile, onSpotClick }) {
  const sp = item.spot
  const cityState = formatCityState(sp?.address)
  const isReview = item.type === 'review'

  const spotPhoto = sp?.photos?.[0]
  const satelliteUrl = !spotPhoto && sp?.latitude && sp?.longitude
    ? buildStaticMapUrl(sp.longitude, sp.latitude, 200, 200)
    : null
  const photoSrc = spotPhoto ? transformImageUrl(spotPhoto, 200) : satelliteUrl

  const pillIcon = isReview ? (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="#a9532f">
      <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" />
    </svg>
  ) : (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#a9532f" strokeWidth="2" strokeLinejoin="round">
      <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
    </svg>
  )
  const pillLabel = isReview ? 'Rated a Spot' : 'Commented'

  return (
    <div
      onClick={() => sp && onSpotClick?.(sp)}
      style={{ background: '#fff', border: '1px solid #EFE3D6', borderRadius: 20, padding: 12, display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16, cursor: sp ? 'pointer' : 'default' }}
    >
      {/* Row 1: pill + time */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#FBEDE4', borderRadius: 999, padding: '4px 10px 4px 8px' }}>
          {pillIcon}
          <span style={{ fontSize: 11, fontWeight: 700, color: '#a9532f', letterSpacing: '0.16em', textTransform: 'uppercase' }}>{pillLabel}</span>
        </div>
        <span style={{ fontSize: 12.5, color: '#6f6259', flexShrink: 0 }}>{relativeTime(item.createdAt)}</span>
      </div>

      {/* Row 2: left col + spot photo */}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* User line */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <InitialsAvatar avatarUrl={profile?.avatar_url} initials={(profile?.first_name || profile?.username || '?')[0]?.toUpperCase()} size={28} bg="#d4785a" />
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              @{profile?.username || profile?.first_name || 'someone'}
            </span>
            {isReview && item.rating && (
              <div style={{ flexShrink: 0, marginLeft: 2 }}><StarRow rating={item.rating} size={15} /></div>
            )}
          </div>
          {/* Review text or comment text */}
          {isReview && item.comment ? (
            <div style={{ fontSize: 15, lineHeight: 1.35, color: '#3d3029', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {item.comment}
            </div>
          ) : !isReview && item.comment ? (
            <div style={{ fontSize: 15, lineHeight: 1.35, color: '#3d3029', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              &ldquo;{item.comment}&rdquo;
            </div>
          ) : null}
          {/* Title + city/state */}
          <div>
            <div style={TITLE_STYLE}>{sp?.title}</div>
            {cityState && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 3 }}>
                <PinIcon size={13} />
                <span style={{ fontSize: 13, fontWeight: 600, color: '#6f6259' }}>{cityState}</span>
              </div>
            )}
          </div>
        </div>
        {/* Spot photo 88x88 */}
        {photoSrc && (
          <div style={{ width: 88, height: 88, borderRadius: 14, overflow: 'hidden', flexShrink: 0, background: '#E8DDD0' }}>
            <img src={photoSrc} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          </div>
        )}
      </div>
    </div>
  )
}

// ── Main component ──────────────────────────────────────────────────────────
export default function HomeFeed({ isActive, user, friendIds, userLocation, onSpotClick, onSearch, onAddSpot, onGoProfile, onSpotsTab }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [profiles, setProfiles] = useState({})
  const [friendships, setFriendships] = useState({})
  const [spotLikes, setSpotLikes] = useState({})
  const [commentCounts, setCommentCounts] = useState({})
  const [clipCounts, setClipCounts] = useState({})
  const [spotCount, setSpotCount] = useState(cachedSpotCount)
  const [animationKey, setAnimationKey] = useState(0)
  const [clipViewer, setClipViewer] = useState(null)
  const offsetRef = useRef(0)
  const radiusIndexRef = useRef(0)
  const userLocationRef = useRef(userLocation)
  const itemsRef = useRef([])
  useEffect(() => { userLocationRef.current = userLocation }, [userLocation])
  useEffect(() => { itemsRef.current = items }, [items])

  useEffect(() => {
    if (cachedSpotCount !== null) { setSpotCount(cachedSpotCount); return }
    supabase.rpc('spot_total_count')
      .then(({ data, error }) => {
        if (error) {
          supabase.from('spots').select('*', { count: 'exact', head: true })
            .eq('visibility', 'public').eq('moderation_status', 'approved')
            .then(({ count }) => { cachedSpotCount = count ?? 0; setSpotCount(cachedSpotCount) })
          return
        }
        cachedSpotCount = data ?? 0
        setSpotCount(cachedSpotCount)
      })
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
    const clipIds = [...new Set(allItems.filter(i => i.type === 'clip').map(i => i.clipId).filter(Boolean))]

    const [profileMap, friendshipMap, likesMap, commentMap, clipCountMap] = await Promise.all([
      fetchProfiles(userIds),
      user ? fetchFriendships(user.id, userIds.filter(id => id !== user.id)) : Promise.resolve({}),
      fetchSpotLikes(spotIds, user?.id),
      fetchCommentCounts(spotIds),
      fetchClipCounts(clipIds, user?.id),
    ])

    if (reset) {
      setItems(allItems)
      setProfiles(profileMap)
      setFriendships(friendshipMap)
      setSpotLikes(likesMap)
      setCommentCounts(commentMap)
      setClipCounts(clipCountMap)
    } else {
      setItems(prev => {
        const merged = [...prev, ...allItems.filter(b => !prev.some(a => a.id === b.id))]
        return merged
      })
      setProfiles(prev => ({ ...prev, ...profileMap }))
      setFriendships(prev => ({ ...prev, ...friendshipMap }))
      setSpotLikes(prev => ({ ...prev, ...likesMap }))
      setCommentCounts(prev => ({ ...prev, ...commentMap }))
      setClipCounts(prev => ({ ...prev, ...clipCountMap }))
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

  const isCompact = (item) => item.type === 'review' || item.type === 'comment'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#FDF8F0', overflow: 'hidden' }}>
      <Navbar onAddSpot={onAddSpot} onSearch={onSearch} />
      <div className="scroll-area" style={{ padding: 0 }}>

        {/* Counter card */}
        <SpotCounterCard count={spotCount ?? 0} animationKey={animationKey} />

        {/* Two buttons */}
        <div style={{ padding: '12px 16px 0', display: 'flex', gap: 8 }}>
          <button type="button" onClick={() => onSpotsTab?.()} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '8px 10px', borderRadius: 4, background: '#d4785a', border: 'none', color: '#fff', fontFamily: "'Barlow', sans-serif", fontSize: 11, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', cursor: 'pointer', touchAction: 'manipulation' }}>
            <svg width="11" height="13" viewBox="0 0 12 14" fill="none" aria-hidden="true">
              <path d="M6 1C3.79 1 2 2.79 2 5c0 3 4 8 4 8s4-5 4-8c0-2.21-1.79-4-4-4z" fill="#fff" />
              <circle cx="6" cy="5" r="1.5" fill="#d4785a" />
            </svg>
            Find Skate Spots
          </button>
          <button type="button" onClick={() => onAddSpot?.()} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '8px 10px', borderRadius: 4, background: 'transparent', border: '2px solid #d4785a', color: '#d4785a', fontFamily: "'Barlow', sans-serif", fontSize: 11, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', cursor: 'pointer', touchAction: 'manipulation' }}>
            <svg width="11" height="11" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M7 1v12M1 7h12" stroke="#d4785a" strokeWidth="2" strokeLinecap="round" />
            </svg>
            Drop a Spot
          </button>
        </div>

        {/* Feed */}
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
            <><SkeletonCard /><SkeletonCard /><SkeletonCard /></>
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
                const friendship = friendships[item.userId] ?? null

                if (isCompact(item)) {
                  return <CompactCard key={item.id} item={item} profile={profile} onSpotClick={onSpotClick} />
                }

                return (
                  <FullCard
                    key={item.id}
                    item={item}
                    profile={profile}
                    friendship={friendship}
                    spotLikes={spotLikes}
                    commentCounts={commentCounts}
                    clipCounts={clipCounts}
                    user={user}
                    onSpotClick={onSpotClick}
                    onGoProfile={onGoProfile}
                    onClipOpen={(clipItem) => setClipViewer(clipItem)}
                    handleFeedLike={handleFeedLike}
                    setFriendships={setFriendships}
                  />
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

      {clipViewer && (
        <FeedClipViewer
          clip={{ thumbnail_url: clipViewer.clipThumb, url: clipViewer.clipUrl, title: clipViewer.clipTitle, type: clipViewer.clipUrl && !extractYouTubeId(clipViewer.clipUrl) && !extractVimeoId(clipViewer.clipUrl) && !extractInstagramId(clipViewer.clipUrl) ? 'upload' : 'link', clipTitle: clipViewer.clipTitle }}
          onClose={() => setClipViewer(null)}
        />
      )}
    </div>
  )
}
