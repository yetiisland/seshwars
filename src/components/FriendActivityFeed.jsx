import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { transformImageUrl } from '../utils/imageUrl'
import InitialsAvatar from './InitialsAvatar'

const PAGE_SIZE = 20
const WINDOW_LIMIT = 30

function relTime(ts) {
  if (!ts) return ''
  const ms = Date.now() - new Date(ts).getTime()
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d ago`
  if (days < 30) return `${Math.floor(days / 7)}w ago`
  if (days < 365) return `${Math.floor(days / 30)}mo ago`
  return `${Math.floor(days / 365)}y ago`
}

async function batchFetchSpots(spotIds) {
  if (!spotIds.length) return {}
  const { data } = await supabase
    .from('spots')
    .select('id,slug,title,photos,type')
    .in('id', spotIds)
  const map = {}
  for (const s of data || []) map[s.id] = s
  return map
}

async function batchFetchProfiles(userIds) {
  if (!userIds.length) return {}
  const { data } = await supabase
    .from('profiles')
    .select('id,username,avatar_url,first_name')
    .in('id', userIds)
  const map = {}
  for (const p of data || []) map[p.id] = p
  return map
}

export default function FriendActivityFeed({ user, friendIds, onSpotClick, isActive }) {
  const [items, setItems] = useState([])
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const scrollRef = useRef(null)

  useEffect(() => {
    if (!isActive || !user) return
    if (loaded) return
    load()
  }, [isActive, user, friendIds])

  async function load() {
    const ids = Array.from(friendIds)
    if (!ids.length) { setLoaded(true); return }
    setLoading(true)

    const [spotsRes, reviewsRes, photosRes, clipsRes] = await Promise.allSettled([
      supabase
        .from('spots')
        .select('id,slug,title,photos,type,created_at,added_by')
        .in('added_by', ids)
        .order('created_at', { ascending: false })
        .limit(WINDOW_LIMIT),
      supabase
        .from('spot_reviews')
        .select('id,spot_id,rating,comment,created_at,user_id')
        .in('user_id', ids)
        .order('created_at', { ascending: false })
        .limit(WINDOW_LIMIT),
      supabase
        .from('spot_community_photos')
        .select('id,spot_id,photo_url,created_at,user_id')
        .in('user_id', ids)
        .eq('moderation_status', 'approved')
        .order('created_at', { ascending: false })
        .limit(WINDOW_LIMIT),
      supabase
        .from('spot_clips')
        .select('id,spot_id,thumbnail_url,url,type,created_at,user_id')
        .in('user_id', ids)
        .eq('moderation_status', 'approved')
        .order('created_at', { ascending: false })
        .limit(WINDOW_LIMIT),
    ])

    const addedSpots = spotsRes.status === 'fulfilled' && !spotsRes.value.error ? spotsRes.value.data || [] : []
    const reviews = reviewsRes.status === 'fulfilled' && !reviewsRes.value.error ? reviewsRes.value.data || [] : []
    const photos = photosRes.status === 'fulfilled' &&
      !(photosRes.value.error?.code === '42P01' || photosRes.value.error?.message?.includes('does not exist'))
      ? photosRes.value.data || []
      : []
    const clips = clipsRes.status === 'fulfilled' && !clipsRes.value.error ? clipsRes.value.data || [] : []

    // Spot info needed for reviews, photos, clips
    const secondarySpotIds = [
      ...new Set([
        ...reviews.map(r => r.spot_id),
        ...photos.map(p => p.spot_id),
        ...clips.map(c => c.spot_id),
      ])
    ]
    const spotMap = await batchFetchSpots(secondarySpotIds)

    // Build spot map for added spots too
    for (const s of addedSpots) spotMap[s.id] = s

    // Profile info
    const allUserIds = [
      ...new Set([
        ...addedSpots.map(s => s.added_by),
        ...reviews.map(r => r.user_id),
        ...photos.map(p => p.user_id),
        ...clips.map(c => c.user_id),
      ].filter(Boolean))
    ]
    const profileMap = await batchFetchProfiles(allUserIds)

    const unified = []

    for (const s of addedSpots) {
      unified.push({ key: `spot-${s.id}`, type: 'spot_added', created_at: s.created_at, userId: s.added_by, spot: spotMap[s.id] || null })
    }
    for (const r of reviews) {
      unified.push({ key: `review-${r.id}`, type: 'review', created_at: r.created_at, userId: r.user_id, spot: spotMap[r.spot_id] || null, rating: r.rating, comment: r.comment })
    }
    for (const p of photos) {
      unified.push({ key: `photo-${p.id}`, type: 'photo', created_at: p.created_at, userId: p.user_id, spot: spotMap[p.spot_id] || null, photoUrl: p.photo_url })
    }
    for (const c of clips) {
      unified.push({ key: `clip-${c.id}`, type: 'clip', created_at: c.created_at, userId: c.user_id, spot: spotMap[c.spot_id] || null, thumbnailUrl: c.thumbnail_url })
    }

    unified.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

    // Attach profiles
    for (const item of unified) {
      item.profile = profileMap[item.userId] || null
    }

    setItems(unified)
    setLoaded(true)
    setLoading(false)
  }

  if (!user) return null

  const noFriends = !loading && loaded && friendIds.size === 0

  return (
    <div className="scroll-area" ref={scrollRef} style={{ flex: 1 }}>
      <div style={{ padding: '12px 14px', paddingBottom: 'calc(80px + env(safe-area-inset-bottom))' }}>

        <div style={{ fontSize: 13, fontWeight: 900, color: 'var(--text-primary)', letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 12 }}>
          Friends Activity
        </div>

        {loading && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '40px 0' }}>
            <div style={{ width: 24, height: 24, borderRadius: '50%', border: '2.5px solid #EAD8C8', borderTopColor: '#d4785a', animation: 'spin 0.8s linear infinite' }} />
          </div>
        )}

        {noFriends && !loading && (
          <div style={{ textAlign: 'center', padding: '48px 24px', color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6 }}>
            <div style={{ fontSize: 32, marginBottom: 12 }}>🤙</div>
            <div style={{ fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>Add friends to see what they're skating</div>
            <div style={{ fontSize: 12 }}>Find friends on the Profile tab</div>
          </div>
        )}

        {!noFriends && loaded && items.length === 0 && !loading && (
          <div style={{ textAlign: 'center', padding: '48px 24px', color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6 }}>
            <div style={{ fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 6 }}>No recent activity</div>
            <div style={{ fontSize: 12 }}>Your friends haven't posted anything yet</div>
          </div>
        )}

        {items.slice(0, visibleCount).map(item => (
          <ActivityCard key={item.key} item={item} onSpotClick={onSpotClick} />
        ))}

        {items.length > visibleCount && (
          <div
            onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px 0', cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#d4785a', letterSpacing: 0.5, textTransform: 'uppercase' }}
          >
            Load more
          </div>
        )}
      </div>
    </div>
  )
}

function actionLabel(type) {
  if (type === 'spot_added') return 'added a spot'
  if (type === 'review') return 'rated a spot'
  if (type === 'photo') return 'added a photo'
  if (type === 'clip') return 'added a clip'
  return 'did something'
}

function StarRow({ rating }) {
  return (
    <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
      {[1, 2, 3, 4, 5].map(s => (
        <svg key={s} width="10" height="10" viewBox="0 0 24 24" fill={s <= rating ? '#d4785a' : '#E0D4CA'}>
          <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" />
        </svg>
      ))}
    </div>
  )
}

function ActivityCard({ item, onSpotClick }) {
  const { type, profile, spot, created_at, rating, comment, photoUrl, thumbnailUrl } = item
  if (!spot) return null

  const username = profile?.username || profile?.first_name || 'Someone'
  const thumb = type === 'photo' ? photoUrl
    : type === 'clip' ? thumbnailUrl
    : (spot.photos?.[0] || null)

  return (
    <div
      onClick={() => onSpotClick(spot)}
      style={{ background: '#FFFFFF', border: '1px solid #EAD8C8', borderRadius: 10, padding: '12px', marginBottom: 10, cursor: 'pointer' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <InitialsAvatar
          avatarUrl={profile?.avatar_url}
          initials={(profile?.username || profile?.first_name || '?')[0].toUpperCase()}
          size={30}
          bg="#EAD8C8"
          textColor="#d4785a"
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>@{username}</span>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}> {actionLabel(type)}</span>
        </div>
        <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>{relTime(created_at)}</span>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        {thumb && (
          <div style={{ width: 54, height: 54, borderRadius: 6, overflow: 'hidden', flexShrink: 0, background: '#F0E8DE' }}>
            <img src={transformImageUrl(thumb, 200)} alt="" width="54" height="54" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{spot.title}</div>
          {type === 'review' && rating != null && (
            <div style={{ marginTop: 3 }}><StarRow rating={rating} /></div>
          )}
          {type === 'review' && comment && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{comment}</div>
          )}
        </div>
      </div>
    </div>
  )
}
