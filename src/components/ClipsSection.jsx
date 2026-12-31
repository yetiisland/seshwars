import { useState, useEffect, useCallback, useRef, forwardRef, useImperativeHandle } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { checkImageModeration } from '../utils/moderation'
import InitialsAvatar from './InitialsAvatar'
import AddedByCard from './AddedByCard'
import AddFriendButton from './AddFriendButton'
import CommentsSection from './CommentsSection'
import { LAYERS } from '../lib/layers'
import { isPreviewOn } from '../lib/featureFlags'

function relativeTime(ts) {
  const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000)
  if (diff < 3600) return `${Math.floor(Math.max(diff / 60, 1))}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`
  if (diff < 2592000) return `${Math.floor(diff / 604800)}w ago`
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

async function fetchProfiles(userIds) {
  const unique = [...new Set(userIds.filter(Boolean))]
  if (!unique.length) return {}
  const { data } = await supabase.from('profiles').select('id, username, avatar_url, first_name').in('id', unique)
  return Object.fromEntries((data || []).map(p => [p.id, p]))
}

function extractYouTubeId(url) {
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/)
  return m?.[1] || null
}

function extractVimeoId(url) {
  const m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/)
  return m?.[1] || null
}

function extractInstagramId(url) {
  const m = url.match(/instagram\.com\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/)
  return m?.[1] || null
}

function isImageUrl(url) {
  if (!url) return false
  if (url.includes('/image/upload/')) return true
  return /\.(jpg|jpeg|png|gif|webp|heic)(\?|$)/i.test(url)
}

function getEmbedUrl(clip) {
  if (clip.type !== 'link') return null
  const ytId = extractYouTubeId(clip.url)
  if (ytId) return `https://www.youtube.com/embed/${ytId}?autoplay=1&playsinline=1`
  const vimeoId = extractVimeoId(clip.url)
  if (vimeoId) return `https://player.vimeo.com/video/${vimeoId}?autoplay=1`
  const igId = extractInstagramId(clip.url)
  if (igId) return `https://www.instagram.com/p/${igId}/embed/`
  return null
}

function getThumbnail(clip) {
  if (clip.thumbnail_url) return clip.thumbnail_url
  if (isImageUrl(clip.url)) return clip.url
  if (clip.type === 'link') {
    const ytId = extractYouTubeId(clip.url)
    if (ytId) return `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`
  }
  return null
}

const ClipsSection = forwardRef(function ClipsSection({ spotId, user, onGoProfile, isAdmin = false, noDivider = false, noUploadButton = false }, ref) {
  const [clips, setClips] = useState([])
  const [showModal, setShowModal] = useState(false)
  const [modalClosing, setModalClosing] = useState(false)
  const [activeClip, setActiveClip] = useState(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [uploadMode, setUploadMode] = useState(null)
  const [linkUrl, setLinkUrl] = useState('')
  const [linkTitle, setLinkTitle] = useState('')
  const [selectedPhotoFile, setSelectedPhotoFile] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadError, setUploadError] = useState('')
  const [showClipDeleteModal, setShowClipDeleteModal] = useState(false)
  const [clipDeleteModalClosing, setClipDeleteModalClosing] = useState(false)
  const [clipDeleteError, setClipDeleteError] = useState('')
  const [clipModError, setClipModError] = useState('')
  const [signInPrompt, setSignInPrompt] = useState(false)
  const [videoError, setVideoError] = useState(false)
  const [videoPlaying, setVideoPlaying] = useState(false)
  const [showVideoOverlay, setShowVideoOverlay] = useState(true)
  const [posterFriendship, setPosterFriendship] = useState(null)
  const [clipLikeCount, setClipLikeCount] = useState(0)
  const [clipLikedByMe, setClipLikedByMe] = useState(false)
  const [clipLikesAvailable, setClipLikesAvailable] = useState(false)
  const [showCommentSheet, setShowCommentSheet] = useState(false)
  const [clipCommentCount, setClipCommentCount] = useState(0)
  const [clipCountsMap, setClipCountsMap] = useState({})
  const photoFileRef = useRef(null)
  const lbTouchStartY = useRef(null)
  const lbTouchStartX = useRef(null)
  const videoRef = useRef(null)
  const overlayTimerRef = useRef(null)

  const loadClips = useCallback(async () => {
    let query = supabase.from('spot_clips').select('*').eq('spot_id', spotId)
    if (!isAdmin) {
      query = query.or('moderation_status.eq.approved,moderation_status.is.null')
    }
    const { data } = await query.order('created_at', { ascending: false })
    if (!data) return
    const profileMap = await fetchProfiles(data.map(c => c.user_id))
    setClips(data.map(c => ({ ...c, profile: profileMap[c.user_id] || null })))

    if (isPreviewOn() && data.length > 0) {
      const clipIds = data.map(c => c.id)
      const countsMap = {}
      const { data: commentRows } = await supabase.from('spot_comments').select('clip_id').in('clip_id', clipIds)
      for (const row of (commentRows || [])) {
        if (!countsMap[row.clip_id]) countsMap[row.clip_id] = { likes: 0, comments: 0 }
        countsMap[row.clip_id].comments++
      }
      const { data: likeRows, error: likeErr } = await supabase.from('clip_likes').select('clip_id').in('clip_id', clipIds)
      if (!likeErr) {
        for (const row of (likeRows || [])) {
          if (!countsMap[row.clip_id]) countsMap[row.clip_id] = { likes: 0, comments: 0 }
          countsMap[row.clip_id].likes++
        }
      }
      setClipCountsMap(countsMap)
    }
  }, [spotId, isAdmin])

  useEffect(() => { loadClips() }, [loadClips])

  useEffect(() => {
    if (!activeClip || activeClip.type === 'link') return
    setVideoPlaying(false)
    setShowVideoOverlay(true)
    setVideoError(false)
    clearTimeout(overlayTimerRef.current)
  }, [activeClip])

  // ── Friendship status for the clip's poster (for AddedByCard) — same
  // query/shape as SpotDetail.jsx's own publisher friendship effect. ──
  useEffect(() => {
    setPosterFriendship(null)
    const posterId = activeClip?.user_id
    if (!user?.id || !posterId || posterId === user.id) return
    supabase
      .from('friendships')
      .select('id, status, requester_id')
      .or(`and(requester_id.eq.${user.id},addressee_id.eq.${posterId}),and(requester_id.eq.${posterId},addressee_id.eq.${user.id})`)
      .maybeSingle()
      .then(({ data }) => {
        setPosterFriendship({
          status: data?.status ?? null,
          isRequester: data ? data.requester_id === user.id : false,
          friendshipId: data?.id ?? null,
        })
      })
  }, [activeClip?.user_id, user?.id])

  useEffect(() => {
    if (!activeClip) { setClipLikeCount(0); setClipLikedByMe(false); return }
    let cancelled = false
    async function loadClipLikes() {
      const { data, error } = await supabase.from('clip_likes').select('user_id').eq('clip_id', activeClip.id)
      if (cancelled) return
      if (error) {
        if (error.code === '42P01' || error.message?.includes('does not exist')) setClipLikesAvailable(false)
        return
      }
      setClipLikesAvailable(true)
      setClipLikeCount(data?.length ?? 0)
      if (user) setClipLikedByMe(data?.some(r => r.user_id === user.id) ?? false)
      else setClipLikedByMe(false)
    }
    loadClipLikes()
    return () => { cancelled = true }
  }, [activeClip?.id, user?.id])

  const handleClipLike = async () => {
    if (!user) { onGoProfile?.(); return }
    if (!clipLikesAvailable || !activeClip) return
    const wasLiked = clipLikedByMe
    setClipLikedByMe(!wasLiked)
    setClipLikeCount(c => wasLiked ? Math.max(0, c - 1) : c + 1)
    if (!wasLiked) {
      const { error } = await supabase.from('clip_likes').insert({ clip_id: activeClip.id, user_id: user.id })
      if (error) { setClipLikedByMe(wasLiked); setClipLikeCount(c => wasLiked ? c + 1 : Math.max(0, c - 1)) }
    } else {
      const { error } = await supabase.from('clip_likes').delete().eq('clip_id', activeClip.id).eq('user_id', user.id)
      if (error) { setClipLikedByMe(wasLiked); setClipLikeCount(c => wasLiked ? Math.max(0, c - 1) : c + 1) }
    }
  }

  const scheduleOverlayHide = () => {
    clearTimeout(overlayTimerRef.current)
    overlayTimerRef.current = setTimeout(() => setShowVideoOverlay(false), 500)
  }

  const handleVideoTap = (e) => {
    e.stopPropagation()
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      video.play().then(() => { setVideoPlaying(true); scheduleOverlayHide() }).catch(() => {})
    } else {
      setShowVideoOverlay(true)
      scheduleOverlayHide()
    }
  }

  const handleVideoPlay = () => { setVideoPlaying(true); scheduleOverlayHide() }
  const handleVideoPause = () => { setVideoPlaying(false); setShowVideoOverlay(true); clearTimeout(overlayTimerRef.current) }
  const handleVideoEnded = () => { setVideoPlaying(false); setShowVideoOverlay(true); clearTimeout(overlayTimerRef.current) }

  const handlePhotoUpload = async () => {
    if (!selectedPhotoFile || uploading) return
    setUploading(true); setUploadProgress(0); setUploadError('')
    const { data: { user: cu }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !cu) { setUploadError('Sign in required.'); setUploading(false); return }
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME
    const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET
    const formData = new FormData()
    formData.append('file', selectedPhotoFile)
    formData.append('upload_preset', uploadPreset)
    const xhr = new XMLHttpRequest()
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setUploadProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`)
    xhr.onload = async () => {
      let data
      try { data = JSON.parse(xhr.responseText) } catch { setUploadError('Upload failed'); setUploading(false); return }
      if (xhr.status !== 200 || data.error) { setUploadError(data.error?.message || 'Upload failed'); setUploading(false); return }
      const thumbnailUrl = data.secure_url
      const modResult = await checkImageModeration(thumbnailUrl)
      if (modResult.autoReject) { setUploadError('Content flagged.'); setUploading(false); return }
      const clip_mod_status = modResult.safe ? 'approved' : 'pending'
      const { data: clip, error: insertErr } = await supabase
        .from('spot_clips')
        .insert({ spot_id: spotId, user_id: cu.id, type: 'upload', url: data.secure_url, thumbnail_url: thumbnailUrl, moderation_status: clip_mod_status })
        .select().single()
      if (insertErr || !clip) {
        console.error('[ClipsSection] handlePhotoUpload insert failed:', insertErr)
        setUploadError(insertErr?.message || 'Could not post this clip. Try again.')
        setUploading(false)
        return
      }
      setUploading(false)
      setSelectedPhotoFile(null)
      closeModal()
      // Same pattern as AddSpot.jsx's mergeSpotIntoCache: a verified write
      // updates local state immediately regardless of moderation status —
      // the poster sees their own clip right away either way; loadClips'
      // own query is what actually hides a pending clip from other users.
      const profileMap = await fetchProfiles([cu.id])
      setClips(prev => [{ ...clip, profile: profileMap[cu.id] || null }, ...prev])
    }
    xhr.onerror = () => { setUploadError('Network error.'); setUploading(false) }
    xhr.send(formData)
  }

  const handleLinkSubmit = async () => {
    const url = linkUrl.trim()
    if (!url || uploading) return
    setUploading(true); setUploadError('')
    const { data: { user: cu }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !cu) { setUploadError('Sign in required.'); setUploading(false); return }

    let thumbnailUrl = null
    const ytId = extractYouTubeId(url)
    const vimeoId = extractVimeoId(url)
    const igId = extractInstagramId(url)
    if (ytId) thumbnailUrl = `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`
    else if (vimeoId) {
      try {
        const res = await fetch(`https://vimeo.com/api/v2/video/${vimeoId}.json`)
        thumbnailUrl = (await res.json())?.[0]?.thumbnail_large || null
      } catch {}
    }
    // Instagram links: thumbnail_url stays null; placeholder renders client-side
    let clip_mod_status = 'approved'
    if (thumbnailUrl) {
      const modResult = await checkImageModeration(thumbnailUrl)
      if (modResult.autoReject) {
        setUploadError('This content was detected as explicit or harmful and cannot be uploaded.')
        setUploading(false)
        return
      }
      clip_mod_status = modResult.safe ? 'approved' : 'pending'
    }

    const { data: clip, error: insertErr } = await supabase
      .from('spot_clips')
      .insert({ spot_id: spotId, user_id: cu.id, type: 'link', url, thumbnail_url: thumbnailUrl, title: linkTitle.trim() || null, moderation_status: clip_mod_status })
      .select().single()

    if (insertErr || !clip) {
      console.error('[ClipsSection] handleLinkSubmit insert failed:', insertErr)
      setUploadError(insertErr?.message || 'Could not post this clip. Try again.')
      setUploading(false)
      return
    }
    setUploading(false)
    closeModal()
    // Same pattern as AddSpot.jsx's mergeSpotIntoCache: a verified write
    // updates local state immediately regardless of moderation status —
    // the poster sees their own clip right away either way; loadClips'
    // own query is what actually hides a pending clip from other users.
    const profileMap = await fetchProfiles([cu.id])
    setClips(prev => [{ ...clip, profile: profileMap[cu.id] || null }, ...prev])
  }

  const closeClipDeleteModal = () => {
    setClipDeleteModalClosing(true)
    setClipDeleteError('')
    setTimeout(() => { setClipDeleteModalClosing(false); setShowClipDeleteModal(false) }, 180)
  }

  const handleDeleteClip = async () => {
    closeClipDeleteModal()
    const { data, error } = await supabase.from('spot_clips').delete().eq('id', activeClip.id).select()
    if (error || !data || data.length === 0) {
      console.error('[ClipsSection] handleDeleteClip failed:', error)
      setClipDeleteError('Could not delete this clip. Try again.')
      return
    }
    setClipDeleteError('')
    const newClips = clips.filter(c => c.id !== activeClip.id)
    setClips(newClips)
    if (newClips.length === 0) {
      closeLightbox()
    } else {
      const newI = Math.min(activeIndex, newClips.length - 1)
      setActiveClip(newClips[newI])
      setActiveIndex(newI)
    }
  }

  const closeModal = () => {
    setModalClosing(true)
    setTimeout(() => {
      setModalClosing(false)
      setShowModal(false); setUploadMode(null); setSelectedPhotoFile(null)
      setLinkUrl(''); setLinkTitle(''); setUploadError(''); setUploading(false); setUploadProgress(0)
      if (photoFileRef.current) photoFileRef.current.value = ''
    }, 180)
  }

  const closeLightbox = () => {
    clearTimeout(overlayTimerRef.current)
    setActiveClip(null); setActiveIndex(0); setVideoError(false)
    setVideoPlaying(false); setShowVideoOverlay(true)
  }

  const goToClip = (index) => {
    if (clips.length === 0) return
    const i = ((index % clips.length) + clips.length) % clips.length
    clearTimeout(overlayTimerRef.current)
    setActiveClip(clips[i])
    setActiveIndex(i)
    setVideoError(false)
    setVideoPlaying(false)
    setShowVideoOverlay(true)
  }

  useImperativeHandle(ref, () => ({
    openUpload: () => {
      if (!user) { onGoProfile ? onGoProfile() : setSignInPrompt(true); return }
      setSignInPrompt(false)
      setShowModal(true)
    },
  }))

  return (
    <div>
      {!noDivider && <div className="divider" />}

      {clips.length === 0 ? null : (
        <div style={{ position: 'relative', margin: '0 -14px 12px' }}>
          <div style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 36, background: 'linear-gradient(to right, transparent, #FDF8F0)', zIndex: LAYERS.PAGE_CONTENT + 2, pointerEvents: 'none' }} />
          <div className="hide-scroll" style={{ display: 'flex', gap: 10, overflowX: 'auto', padding: '0 14px 4px' }}>
            {clips.map(clip => {
              const thumb = getThumbnail(clip)
              const uname = clip.profile?.username || clip.profile?.first_name || 'Anonymous'
              const preview = isPreviewOn()
              const counts = preview ? (clipCountsMap[clip.id] || { likes: 0, comments: 0 }) : null
              const W = preview ? 187 : 140
              const H = preview ? 133 : 100
              return (
                <div key={clip.id} style={{ flexShrink: 0, width: W, display: 'flex', flexDirection: 'column', ...(preview ? { background: '#fff', border: '1px solid #EAD8C8', borderRadius: 10, padding: 8, boxSizing: 'border-box' } : {}) }}>
                  <div
                    onClick={() => { const i = clips.indexOf(clip); setActiveClip(clip); setActiveIndex(i); setVideoError(false) }}
                    style={{ width: '100%', height: H, borderRadius: preview ? 6 : 8, overflow: 'hidden', background: (!thumb && extractInstagramId(clip.url)) ? 'linear-gradient(135deg, #833ab4 0%, #fd1d1d 50%, #fcb045 100%)' : '#2a352a', position: 'relative', cursor: 'pointer' }}
                  >
                    {thumb && <img src={thumb} alt="" width={W} height={H} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
                    {!thumb && extractInstagramId(clip.url) && (
                      <iframe
                        src={getEmbedUrl(clip)}
                        loading="lazy"
                        tabIndex={-1}
                        style={{
                          position: 'absolute', top: '50%', left: '50%',
                          width: 400, height: 480, border: 'none',
                          transform: 'translate(-50%, -50%) scale(0.35)',
                          pointerEvents: 'none',
                        }}
                      />
                    )}
                    {(thumb || !extractInstagramId(clip.url)) && <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to bottom, transparent 35%, rgba(0,0,0,0.5) 100%)' }} />}
                    {isAdmin && clip.moderation_status === 'pending' && (
                      <div style={{ position: 'absolute', top: 5, left: 5, background: 'rgba(255,175,0,0.9)', borderRadius: 4, padding: '2px 5px', fontSize: 8, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#2a1e14', zIndex: LAYERS.PAGE_CONTENT + 3 }}>PENDING</div>
                    )}
                    {!isImageUrl(clip.url) && !extractInstagramId(clip.url) && (
                      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(255,255,255,0.22)', border: '2px solid rgba(255,255,255,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <svg width="11" height="13" viewBox="0 0 11 13" fill="none"><path d="M1.5 1L9.5 6.5L1.5 12V1Z" fill="white" /></svg>
                        </div>
                      </div>
                    )}
                  </div>
                  {preview ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 2px 2px' }}>
                      {clip.title && <div style={{ flex: 1, fontSize: 10, fontWeight: 700, color: '#2a1e14', fontFamily: 'Barlow, sans-serif', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{clip.title}</div>}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        {(counts.likes > 0) && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="#d4785a"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" /></svg>
                            <span style={{ fontSize: 9, fontWeight: 700, color: '#2a1e14', fontFamily: 'Barlow, sans-serif', fontVariantNumeric: 'tabular-nums' }}>{counts.likes}</span>
                          </div>
                        )}
                        {(counts.comments > 0) && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" stroke="#3D4454" strokeWidth="1.8" strokeLinejoin="round" /></svg>
                            <span style={{ fontSize: 9, fontWeight: 700, color: '#2a1e14', fontFamily: 'Barlow, sans-serif', fontVariantNumeric: 'tabular-nums' }}>{counts.comments}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    clip.title && <div style={{ fontSize: 10, fontWeight: 700, color: '#2a1e14', fontFamily: 'Barlow, sans-serif', padding: '6px 2px 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{clip.title}</div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, padding: preview ? '4px 2px 0' : '6px 2px 2px' }}>
                    <InitialsAvatar profile={clip.profile} size={20} ring="0 0 0 1px #EAD8C8" />
                    <span style={{ fontSize: 10, fontWeight: 700, color: '#2a1e14', fontFamily: 'Barlow, sans-serif', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>@{uname}</span>
                    <span style={{ fontSize: 9, color: '#b0a090', fontWeight: 600, fontFamily: 'Barlow, sans-serif', flexShrink: 0 }}>{relativeTime(clip.created_at)}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {!noUploadButton && (
        <>
          {/* Upload button */}
          <div
            onClick={() => { if (!user) { onGoProfile ? onGoProfile() : setSignInPrompt(true); return } setSignInPrompt(false); setShowModal(true) }}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, border: '1.5px solid #d4785a', borderRadius: 6, padding: 11, cursor: 'pointer', marginBottom: signInPrompt ? 6 : 20 }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M8 2V11M8 2L4.5 5.5M8 2L11.5 5.5" stroke="#d4785a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M2 14H14" stroke="#d4785a" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#d4785a', letterSpacing: 1, textTransform: 'uppercase', fontFamily: 'Barlow, sans-serif' }}>Post a Clip</span>
          </div>
          {signInPrompt && <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700, textAlign: 'center', marginBottom: 20 }}>Sign in to upload clips.</div>}
        </>
      )}

      {/* Upload Modal */}
      {(showModal || modalClosing) && createPortal(
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()} style={modalClosing ? { animation: 'slideOutDown 0.18s ease-in forwards' } : undefined}>
            <div className="modal-handle" />
            <div className="modal-title" style={{ padding: '0 16px' }}>Post a Clip</div>
            <div style={{ padding: '0 16px 28px' }}>
              {/* YouTube */}
              {(() => {
                const active = uploadMode === 'youtube'
                const ic = active ? '#fff' : '#d4785a'
                return (
                  <>
                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1.5px solid #d4785a', borderRadius: 8, padding: '12px 14px', cursor: 'pointer', marginBottom: 10, background: active ? '#d4785a' : 'transparent' }}
                      onClick={() => { if (!uploading) setUploadMode(active ? null : 'youtube') }}
                    >
                      <svg width="20" height="14" viewBox="0 0 20 14" fill="none">
                        <rect x="0.75" y="0.75" width="18.5" height="12.5" rx="3.25" stroke={ic} strokeWidth="1.5" />
                        <path d="M8 4L13.5 7L8 10V4Z" fill={ic} />
                      </svg>
                      <span style={{ fontSize: 13, fontWeight: 700, color: ic, fontFamily: 'Barlow, sans-serif' }}>YouTube</span>
                    </div>
                    {active && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
                        <input className="form-input" placeholder="https://youtube.com/watch?v=…" value={linkUrl} onChange={e => setLinkUrl(e.target.value)} autoFocus style={{ fontSize: 16 }} />
                        <input className="form-input" placeholder="Add a title (optional)" value={linkTitle} onChange={e => setLinkTitle(e.target.value)} style={{ fontSize: 16 }} />
                        {linkUrl.trim() && (
                          <button onClick={handleLinkSubmit} disabled={uploading} style={{ width: '100%', padding: 9, borderRadius: 6, background: '#d4785a', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700, fontFamily: 'Barlow, sans-serif', letterSpacing: 0.5, opacity: uploading ? 0.6 : 1 }}>
                            {uploading ? 'Adding…' : 'Add Clip'}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )
              })()}

              {/* Instagram */}
              {(() => {
                const active = uploadMode === 'instagram'
                const ic = active ? '#fff' : '#d4785a'
                return (
                  <>
                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1.5px solid #d4785a', borderRadius: 8, padding: '12px 14px', cursor: 'pointer', marginBottom: 10, background: active ? '#d4785a' : 'transparent' }}
                      onClick={() => { if (!uploading) setUploadMode(active ? null : 'instagram') }}
                    >
                      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                        <rect x="1" y="1" width="16" height="16" rx="5" stroke={ic} strokeWidth="1.5" fill="none" />
                        <circle cx="9" cy="9" r="4" stroke={ic} strokeWidth="1.5" fill="none" />
                        <circle cx="13.5" cy="4.5" r="1" fill={ic} />
                      </svg>
                      <span style={{ fontSize: 13, fontWeight: 700, color: ic, fontFamily: 'Barlow, sans-serif' }}>Instagram</span>
                    </div>
                    {active && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
                        <input className="form-input" placeholder="https://instagram.com/p/…" value={linkUrl} onChange={e => setLinkUrl(e.target.value)} autoFocus style={{ fontSize: 16 }} />
                        <input className="form-input" placeholder="Add a title (optional)" value={linkTitle} onChange={e => setLinkTitle(e.target.value)} style={{ fontSize: 16 }} />
                        {linkUrl.trim() && (
                          <button onClick={handleLinkSubmit} disabled={uploading} style={{ width: '100%', padding: 9, borderRadius: 6, background: '#d4785a', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700, fontFamily: 'Barlow, sans-serif', letterSpacing: 0.5, opacity: uploading ? 0.6 : 1 }}>
                            {uploading ? 'Adding…' : 'Add Clip'}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )
              })()}

              {/* Upload Photo */}
              {(() => {
                const active = !!selectedPhotoFile
                const ic = active ? '#fff' : '#d4785a'
                return (
                  <div
                    style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1.5px solid #d4785a', borderRadius: 8, padding: '12px 14px', cursor: 'pointer', marginBottom: 10, background: active ? '#d4785a' : 'transparent' }}
                    onClick={() => { if (!uploading) photoFileRef.current?.click() }}
                  >
                    <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                      <rect x="1" y="4" width="16" height="12" rx="2" stroke={ic} strokeWidth="1.5" />
                      <circle cx="9" cy="10" r="3" stroke={ic} strokeWidth="1.5" />
                      <path d="M6 4V3a1 1 0 011-1h4a1 1 0 011 1v1" stroke={ic} strokeWidth="1.5" strokeLinejoin="round" />
                    </svg>
                    <span style={{ fontSize: 13, fontWeight: 700, color: ic, fontFamily: 'Barlow, sans-serif' }}>Upload Photo</span>
                  </div>
                )
              })()}
              <input ref={photoFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) { setSelectedPhotoFile(f); setUploadError('') } }} />
              {selectedPhotoFile && (
                <div style={{ margin: '4px 0 8px', padding: '10px 12px', background: '#F5EEE6', borderRadius: 6 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 3 }}>{selectedPhotoFile.name}</div>
                  {uploading ? (
                    <div>
                      <div style={{ height: 4, borderRadius: 2, background: '#E8DDD0', overflow: 'hidden', marginBottom: 5 }}>
                        <div style={{ height: '100%', width: `${uploadProgress}%`, background: '#d4785a', borderRadius: 2, transition: 'width 0.35s' }} />
                      </div>
                      <div style={{ fontSize: 10, color: '#d4785a', fontWeight: 700 }}>Uploading… {uploadProgress}%</div>
                    </div>
                  ) : (
                    <button onClick={handlePhotoUpload} style={{ width: '100%', padding: 9, borderRadius: 6, background: '#d4785a', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700, fontFamily: 'Barlow, sans-serif', letterSpacing: 0.5 }}>Upload Photo</button>
                  )}
                </div>
              )}

              {uploadError && <div style={{ fontSize: 11, color: '#c0453a', fontWeight: 700, marginTop: 8 }}>{uploadError}</div>}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Video Lightbox ─────────────────────────────── */}
      {activeClip && createPortal(
        <div
          style={{ position: 'fixed', inset: 0, zIndex: LAYERS.SHEET, background: 'rgba(0,0,0,0.97)', display: 'flex', flexDirection: 'column' }}
          onClick={closeLightbox}
          onTouchStart={e => {
            lbTouchStartY.current = e.touches[0].clientY
            lbTouchStartX.current = e.touches[0].clientX
          }}
          onTouchEnd={e => {
            if (lbTouchStartY.current === null) return
            const deltaY = e.changedTouches[0].clientY - lbTouchStartY.current
            const deltaX = e.changedTouches[0].clientX - lbTouchStartX.current
            lbTouchStartY.current = null
            lbTouchStartX.current = null
            if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 40) {
              deltaX < 0 ? goToClip(activeIndex + 1) : goToClip(activeIndex - 1)
            } else if (deltaY > 80 && Math.abs(deltaY) > Math.abs(deltaX)) {
              closeLightbox()
            }
          }}
        >
          {/* Top bar: poster user row + close button */}
          <div
            style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 10px)', padding: 'calc(env(safe-area-inset-top, 0px) + 10px) 16px 10px', display: 'flex', alignItems: 'center', gap: 10 }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              {/* Avatar */}
              <div style={{ width: 36, height: 36, borderRadius: '50%', overflow: 'hidden', background: '#3D4454', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {activeClip.profile?.avatar_url
                  ? <img src={activeClip.profile.avatar_url} alt="" width="36" height="36" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <span style={{ fontSize: 14, fontWeight: 700, color: '#d4785a' }}>{(activeClip.profile?.first_name || activeClip.profile?.username || '?')[0].toUpperCase()}</span>
                }
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{ fontSize: 13, fontWeight: 700, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: activeClip.user_id ? 'pointer' : 'default' }}
                  onClick={() => activeClip.user_id && onGoProfile?.({ id: activeClip.user_id, username: activeClip.profile?.username, avatar_url: activeClip.profile?.avatar_url })}
                >
                  @{activeClip.profile?.username || activeClip.profile?.first_name || 'anonymous'}
                </div>
                <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)' }}>{relativeTime(activeClip.created_at)}</div>
              </div>
              {/* Friend button (hide on own clips) */}
              {user && user.id !== activeClip.user_id && activeClip.user_id && (
                <AddFriendButton
                  targetUserId={activeClip.user_id}
                  friendshipStatus={posterFriendship?.status ?? null}
                  isRequester={posterFriendship?.isRequester ?? false}
                  friendshipId={posterFriendship?.friendshipId ?? null}
                  onChange={(status, row) => setPosterFriendship(prev => ({
                    ...prev,
                    status,
                    friendshipId: row?.id ?? prev?.friendshipId,
                    isRequester: row ? row.requester_id === user.id : prev?.isRequester,
                  }))}
                  labels={{ add: 'Follow', accept: 'Follow Back', pending: 'Requested', accepted: 'Friends' }}
                />
              )}
            </div>
            {/* Close button */}
            <div
              onClick={closeLightbox}
              style={{ width: 36, height: 36, borderRadius: '50%', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <line x1="3" y1="3" x2="13" y2="13" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
                <line x1="13" y1="3" x2="3" y2="13" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </div>
          </div>

          {/* Delete button for own clips */}
          {user?.id === activeClip.user_id && (
            <div
              onClick={e => { e.stopPropagation(); setClipDeleteError(''); setShowClipDeleteModal(true) }}
              style={{ position: 'absolute', top: 'calc(env(safe-area-inset-top, 0px) + 10px)', right: 60, width: 36, height: 36, borderRadius: '50%', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: LAYERS.PAGE_CONTENT + 10 }}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M3 5H13M6 5V3H10V5M5 5V13H11V5H5Z" stroke="white" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </div>
          )}

          {/* Clip content — fills remaining space */}
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' }} onClick={e => e.stopPropagation()}>
            {/* Prev/next arrows */}
            {activeIndex > 0 && (
              <div
                onClick={e => { e.stopPropagation(); goToClip(activeIndex - 1) }}
                style={{ position: 'absolute', top: '50%', left: 10, transform: 'translateY(-50%)', width: 40, height: 40, borderRadius: '50%', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: 10 }}
              >
                <svg width="10" height="18" viewBox="0 0 10 18" fill="none"><path d="M9 1L1 9L9 17" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </div>
            )}
            {activeIndex < clips.length - 1 && (
              <div
                onClick={e => { e.stopPropagation(); goToClip(activeIndex + 1) }}
                style={{ position: 'absolute', top: '50%', right: 10, transform: 'translateY(-50%)', width: 40, height: 40, borderRadius: '50%', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: 10 }}
              >
                <svg width="10" height="18" viewBox="0 0 10 18" fill="none"><path d="M1 1L9 9L1 17" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </div>
            )}

            <div style={{ width: '100%', maxWidth: 560, padding: '0 10px', boxSizing: 'border-box' }}>
              {(() => {
                if (isImageUrl(activeClip.url)) {
                  return <img src={activeClip.url} alt="" width="1200" height="900" loading="lazy" decoding="async" style={{ maxWidth: '100%', maxHeight: '55vh', borderRadius: 8, display: 'block', objectFit: 'contain' }} />
                }
                const embedUrl = getEmbedUrl(activeClip)
                if (embedUrl) {
                  const isIg = extractInstagramId(activeClip.url) !== null
                  return (
                    <iframe
                      src={embedUrl}
                      style={{ width: isIg ? 'min(100%, 400px)' : '100%', aspectRatio: isIg ? '4/5' : '16/9', border: 'none', borderRadius: 8, display: 'block', margin: '0 auto', maxHeight: '55vh' }}
                      allow="autoplay; fullscreen; picture-in-picture"
                      allowFullScreen
                    />
                  )
                }
                return videoError ? (
                  <div style={{ width: '100%', aspectRatio: '16/9', background: '#1a1a1a', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', fontWeight: 700 }}>Video failed to load</span>
                  </div>
                ) : (
                  <div style={{ position: 'relative', width: '100%' }} onClick={handleVideoTap}>
                    <video
                      ref={videoRef}
                      key={activeClip.url}
                      autoPlay
                      playsInline
                      webkit-playsinline="true"
                      preload="metadata"
                      style={{ width: '100%', maxHeight: '55vh', borderRadius: 8, display: 'block', background: '#000' }}
                      onError={() => setVideoError(true)}
                      onPlay={handleVideoPlay}
                      onPause={handleVideoPause}
                      onEnded={handleVideoEnded}
                    >
                      <source src={activeClip.url} type="video/mp4" />
                    </video>
                    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: showVideoOverlay ? 1 : 0, transition: 'opacity 0.2s', pointerEvents: 'none', borderRadius: 8 }}>
                      <div style={{ width: 52, height: 52, borderRadius: '50%', background: 'rgba(0,0,0,0.45)', border: '2px solid rgba(255,255,255,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {videoPlaying ? (
                          <svg width="18" height="18" viewBox="0 0 18 18" fill="none"><rect x="3" y="2" width="4" height="14" rx="1.5" fill="white" /><rect x="11" y="2" width="4" height="14" rx="1.5" fill="white" /></svg>
                        ) : (
                          <svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M5 2.5L15.5 9L5 15.5V2.5Z" fill="white" /></svg>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })()}
            </div>
          </div>

          {/* Dot indicators */}
          {clips.length > 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', gap: 5, paddingBottom: 10 }} onClick={e => e.stopPropagation()}>
              {clips.map((_, i) => (
                <div
                  key={i}
                  onClick={() => goToClip(i)}
                  style={{ width: i === activeIndex ? 7 : 5, height: i === activeIndex ? 7 : 5, borderRadius: '50%', background: i === activeIndex ? '#d4785a' : 'rgba(255,255,255,0.4)', cursor: 'pointer', transition: 'all 0.15s' }}
                />
              ))}
            </div>
          )}

          {/* Admin moderation banner */}
          {isAdmin && activeClip.moderation_status === 'pending' && (
            <div
              style={{ margin: '0 16px 8px', background: 'rgba(255,175,0,0.93)', borderRadius: 8, padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#2a1e14' }}>Pending Review</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <div
                    onClick={async () => {
                      setClipModError('')
                      const { data, error } = await supabase.from('spot_clips').update({ moderation_status: 'approved' }).eq('id', activeClip.id).select()
                      if (error || !data || data.length === 0) { setClipModError('Could not approve. Try again.'); return }
                      setClips(prev => prev.map(c => c.id === activeClip.id ? { ...c, moderation_status: 'approved' } : c))
                      setActiveClip(prev => ({ ...prev, moderation_status: 'approved' }))
                    }}
                    style={{ padding: '5px 11px', borderRadius: 4, background: 'rgba(40,180,80,0.9)', cursor: 'pointer', fontSize: 9, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#fff' }}
                  >APPROVE</div>
                  <div
                    onClick={async () => {
                      setClipModError('')
                      const { data, error } = await supabase.from('spot_clips').update({ moderation_status: 'rejected' }).eq('id', activeClip.id).select()
                      if (error || !data || data.length === 0) { setClipModError('Could not reject. Try again.'); return }
                      setClips(prev => prev.filter(c => c.id !== activeClip.id))
                      closeLightbox()
                    }}
                    style={{ padding: '5px 11px', borderRadius: 4, background: 'rgba(192,69,58,0.9)', cursor: 'pointer', fontSize: 9, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#fff' }}
                  >REJECT</div>
                </div>
              </div>
              {clipModError && <div style={{ fontSize: 10, color: '#e07070', fontWeight: 700, textAlign: 'right' }}>{clipModError}</div>}
            </div>
          )}

          {/* Bottom: title (left) + heart + comment (right) on same row */}
          <div
            style={{ padding: '8px 20px', paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)', display: 'flex', flexDirection: 'column', gap: 4 }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {activeClip.title && <div style={{ flex: 1, fontSize: 15, fontWeight: 700, color: '#fff', lineHeight: 1.3 }}>{activeClip.title}</div>}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                {/* Heart */}
                {clipLikesAvailable && (
                  <div onClick={handleClipLike} style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill={clipLikedByMe ? '#d4785a' : 'none'}>
                      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" stroke="#d4785a" strokeWidth="1.6" />
                    </svg>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#fff', fontVariantNumeric: 'tabular-nums' }}>{clipLikeCount > 0 ? clipLikeCount : ''}</span>
                  </div>
                )}
                {/* Comment bubble */}
                <div
                  onClick={() => setShowCommentSheet(true)}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                    <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" stroke="rgba(255,255,255,0.7)" strokeWidth="1.6" strokeLinejoin="round" />
                  </svg>
                  {clipCommentCount > 0 && <span style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>{clipCommentCount}</span>}
                </div>
              </div>
            </div>
            {clipDeleteError && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700 }}>{clipDeleteError}</div>}
          </div>

          {/* Comment sheet — slides up over the lightbox */}
          {showCommentSheet && (
            <div
              style={{ position: 'absolute', inset: 0, zIndex: LAYERS.CONFIRM, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}
              onClick={() => setShowCommentSheet(false)}
            >
              <div
                style={{ background: '#FDF8F0', borderRadius: '16px 16px 0 0', maxHeight: '75vh', overflowY: 'auto', padding: '8px 16px 0' }}
                onClick={e => e.stopPropagation()}
              >
                <div style={{ width: 36, height: 4, borderRadius: 2, background: '#d4c4b8', margin: '0 auto 12px' }} />
                <CommentsSection
                  spotId={activeClip.spot_id || ''}
                  clipId={activeClip.id}
                  user={user}
                  onGoProfile={onGoProfile}
                  onCountChange={setClipCommentCount}
                />
              </div>
            </div>
          )}
        </div>,
        document.body
      )}

      {/* Clip delete confirm modal */}
      {(showClipDeleteModal || clipDeleteModalClosing) && createPortal(
        <div className="modal-overlay" onClick={closeClipDeleteModal} style={{ zIndex: LAYERS.CONFIRM }}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()} style={clipDeleteModalClosing ? { animation: 'slideOutDown 0.18s ease-in forwards' } : undefined}>
            <div className="modal-handle" />
            <div style={{ padding: '4px 16px 10px', fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Delete Clip</div>
            <div style={{ padding: '0 16px 16px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>Delete this clip? This cannot be undone.</div>
            <div style={{ padding: '0 16px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button onClick={handleDeleteClip} style={{ width: '100%', padding: 13, borderRadius: 6, background: '#d4785a', border: 'none', color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>Delete</button>
              <button onClick={closeClipDeleteModal} style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>Cancel</button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
})

export default ClipsSection
