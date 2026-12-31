import { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import InitialsAvatar from './InitialsAvatar'
import { LAYERS } from '../lib/layers'
import { isPreviewOn } from '../lib/featureFlags'

function relativeTime(ts) {
  const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000)
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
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

function StarRow({ value, onChange, size = 28 }) {
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      {[1, 2, 3, 4, 5].map(s => (
        <div key={s} onClick={onChange ? () => onChange(s) : undefined} style={{ cursor: onChange ? 'pointer' : 'default', padding: '2px 0' }}>
          <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            {s <= value
              ? <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" fill="#d4785a" />
              : <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" fill="none" stroke="#C8CAD4" strokeWidth="1.5" strokeLinejoin="round" />
            }
          </svg>
        </div>
      ))}
    </div>
  )
}

function StarMini({ rating }) {
  return (
    <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
      {[1, 2, 3, 4, 5].map(s => (
        <svg key={s} width="12" height="12" viewBox="0 0 24 24" fill="none">
          {s <= Math.round(rating)
            ? <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" fill="#d4785a" />
            : <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" fill="none" stroke="#C8CAD4" strokeWidth="1.5" strokeLinejoin="round" />
          }
        </svg>
      ))}
    </div>
  )
}

export default function ReviewsSection({ spotId, user, sectionRef, onStatsChange, noDivider }) {
  const [reviews, setReviews] = useState([])
  const [myRating, setMyRating] = useState(0)
  const [myComment, setMyComment] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [myReviewId, setMyReviewId] = useState(null)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deleteModalClosing, setDeleteModalClosing] = useState(false)
  const [pendingDeleteId, setPendingDeleteId] = useState(null)
  const [deleteError, setDeleteError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [localAvg, setLocalAvg] = useState(null)
  const [localCount, setLocalCount] = useState(0)
  const [showEditSheet, setShowEditSheet] = useState(false)
  const [editSheetClosing, setEditSheetClosing] = useState(false)
  const [editSheetRating, setEditSheetRating] = useState(0)
  const [editSheetComment, setEditSheetComment] = useState('')

  const closeDeleteModal = () => {
    setDeleteModalClosing(true)
    setDeleteError('')
    setTimeout(() => { setDeleteModalClosing(false); setShowDeleteModal(false); setPendingDeleteId(null) }, 180)
  }

  const closeEditSheet = () => {
    setEditSheetClosing(true)
    setTimeout(() => { setEditSheetClosing(false); setShowEditSheet(false) }, 180)
  }

  const handleEditSheetSave = async () => {
    if (!editSheetRating || submitting) return
    const { data: { user: cu }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !cu) return
    setSubmitting(true)
    setSubmitError('')
    const profileMap = await fetchProfiles([cu.id])
    const { data, error } = await supabase
      .from('spot_reviews')
      .upsert({ spot_id: spotId, user_id: cu.id, rating: editSheetRating, comment: editSheetComment.trim() || null }, { onConflict: 'spot_id,user_id' })
      .select().single()
    setSubmitting(false)
    if (!error && data) {
      const withProfile = { ...data, profile: profileMap[cu.id] || null }
      setMyReviewId(data.id)
      setMyRating(data.rating)
      setMyComment(data.comment || '')
      const all = [withProfile, ...reviews.filter(r => r.user_id !== cu.id)]
      setReviews(all)
      const avg = all.reduce((a, r) => a + r.rating, 0) / all.length
      const rounded = parseFloat(avg.toFixed(1))
      setLocalAvg(rounded)
      setLocalCount(all.length)
      onStatsChange?.(rounded, all.length)
      closeEditSheet()
    } else {
      setSubmitError('Could not save your rating. Try again.')
    }
  }

  const loadReviews = useCallback(async () => {
    const { data } = await supabase
      .from('spot_reviews')
      .select('*')
      .eq('spot_id', spotId)
      .order('created_at', { ascending: false })
    if (!data) return
    const profileMap = await fetchProfiles(data.map(r => r.user_id))
    const withProfiles = data.map(r => ({ ...r, profile: profileMap[r.user_id] || null }))
    setReviews(withProfiles)

    if (user?.id) {
      const own = withProfiles.find(r => r.user_id === user.id)
      if (own) { setMyReviewId(own.id); setMyRating(own.rating); setMyComment(own.comment || '') }
      else { setMyReviewId(null) }
    }

    if (data.length > 0) {
      const avg = data.reduce((a, r) => a + r.rating, 0) / data.length
      const rounded = parseFloat(avg.toFixed(1))
      setLocalAvg(rounded)
      setLocalCount(data.length)
      onStatsChange?.(rounded, data.length)
    } else {
      setLocalAvg(null)
      setLocalCount(0)
      onStatsChange?.(null, 0)
    }
  }, [spotId, user?.id, onStatsChange])

  useEffect(() => { loadReviews() }, [loadReviews])

  const handleSubmit = async () => {
    if (!myRating || submitting) return
    const { data: { user: cu }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !cu) return
    setSubmitting(true)
    setSubmitError('')
    const profileMap = await fetchProfiles([cu.id])
    const { data, error } = await supabase
      .from('spot_reviews')
      .upsert({ spot_id: spotId, user_id: cu.id, rating: myRating, comment: myComment.trim() || null }, { onConflict: 'spot_id,user_id' })
      .select().single()
    setSubmitting(false)
    if (!error && data) {
      const withProfile = { ...data, profile: profileMap[cu.id] || null }
      setMyReviewId(data.id)
      setMyComment('')
      const all = [withProfile, ...reviews.filter(r => r.user_id !== cu.id)]
      setReviews(all)
      const avg = all.reduce((a, r) => a + r.rating, 0) / all.length
      const rounded = parseFloat(avg.toFixed(1))
      setLocalAvg(rounded)
      setLocalCount(all.length)
      onStatsChange?.(rounded, all.length)
    } else {
      console.error('[ReviewsSection] handleSubmit upsert failed:', error)
      setSubmitError('Could not save your rating. Try again.')
    }
  }

  const handleDelete = async () => {
    if (!pendingDeleteId) return
    const deleteId = pendingDeleteId
    closeDeleteModal()
    const { data, error } = await supabase.from('spot_reviews').delete().eq('id', deleteId).select()
    if (error || !data || data.length === 0) {
      console.error('[ReviewsSection] handleDelete failed:', error)
      setDeleteError('Could not delete this rating. Try again.')
      return
    }
    setDeleteError('')
    const next = reviews.filter(r => r.id !== deleteId)
    setReviews(next)
    if (myReviewId === deleteId) { setMyReviewId(null); setMyRating(0) }
    if (next.length > 0) {
      const avg = next.reduce((a, r) => a + r.rating, 0) / next.length
      const rounded = parseFloat(avg.toFixed(1))
      setLocalAvg(rounded)
      setLocalCount(next.length)
      onStatsChange?.(rounded, next.length)
    } else {
      setLocalAvg(null)
      setLocalCount(0)
      onStatsChange?.(null, 0)
    }
  }

  return (
    <div ref={sectionRef}>
      {!noDivider && <div className="divider" />}
      <div className="section-label">Rate The Spot</div>

      {isPreviewOn() && user && myReviewId ? (
        <div style={{ marginBottom: 16 }}>
          <StarRow value={myRating} onChange={null} size={28} />
        </div>
      ) : user ? (
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <StarRow value={myRating} onChange={setMyRating} size={28} />
            {localAvg != null && localCount > 0 && !isPreviewOn() && (
              <div style={{ flexShrink: 0, background: '#fff', border: '1px solid #EAD8C8', borderRadius: 6, padding: '5px 8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
                    <path d="M12 2L14.5 9.5H22.5L16.1 13.9L18.5 21.5L12 17.2L5.5 21.5L7.9 13.9L1.5 9.5H9.5Z" fill="#d4785a" />
                  </svg>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)' }}>{localAvg.toFixed(1)}</span>
                </div>
                <div style={{ fontSize: 9, color: 'var(--text-dim)', fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', lineHeight: 1.3, marginTop: 2 }}>{localCount} {localCount === 1 ? 'rating' : 'ratings'}</div>
              </div>
            )}
          </div>
          {myRating > 0 && (
            <textarea
              value={myComment}
              onChange={e => setMyComment(e.target.value)}
              placeholder="Add a written review (optional)…"
              rows={2}
              style={{
                width: '100%', resize: 'none', border: isPreviewOn() ? '1px solid #EAD8C8' : '1px solid #C8CAD4', borderRadius: 6,
                padding: '8px 10px', fontSize: 16, fontFamily: 'Barlow, sans-serif',
                color: 'var(--text-primary)', background: '#FFFFFF', outline: 'none',
                lineHeight: 1.5, boxSizing: 'border-box', marginBottom: 10,
              }}
            />
          )}
          {myRating > 0 && (
            <button
              onClick={handleSubmit}
              disabled={submitting}
              style={{ width: '100%', padding: '10px', borderRadius: 6, background: '#d4785a', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700, fontFamily: 'Barlow, sans-serif', letterSpacing: 1, textTransform: 'uppercase', transition: 'background 0.15s' }}
            >
              {submitting ? 'Saving…' : myReviewId ? 'Update Rating' : 'Post Rating'}
            </button>
          )}
          {submitError && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700, marginTop: 8 }}>{submitError}</div>}
        </div>
      ) : null}

      {deleteError && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700, marginBottom: 10 }}>{deleteError}</div>}

      {reviews.length === 0 ? null : (
        <div className="hide-scroll" style={{ display: 'flex', gap: 10, overflowX: 'auto', padding: '0 0 12px', margin: '0 -14px', paddingLeft: 14, paddingRight: 14 }}>
          {reviews.map(review => {
            const name = review.profile?.username || review.profile?.first_name || 'Anonymous'
            const isOwn = user?.id === review.user_id
            return (
              <div key={review.id} style={{ flexShrink: 0, background: '#fff', border: '1px solid #EAD8C8', borderRadius: 10, padding: '10px 12px', display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 160, maxWidth: 220 }}>
                <InitialsAvatar profile={review.profile} size={36} ring="0 0 0 1px #EAD8C8" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <StarMini rating={review.rating} />
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#2a1e14', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'Barlow, sans-serif' }}>@{name}</div>
                  <div style={{ fontSize: 9, color: '#b0a090', marginTop: 2, fontWeight: 600 }}>{relativeTime(review.created_at)}</div>
                  {review.comment && (
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 5, lineHeight: 1.4, overflowWrap: 'break-word' }}>{review.comment}</div>
                  )}
                </div>
                {isOwn && (isPreviewOn() ? (
                  <div
                    onClick={() => { setEditSheetRating(review.rating); setEditSheetComment(review.comment || ''); setShowEditSheet(true) }}
                    style={{ cursor: 'pointer', flexShrink: 0, alignSelf: 'flex-start', padding: '1px 2px' }}
                  >
                    <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
                      <path d="M9.5 2L12 4.5L5 11.5H2.5V9L9.5 2Z" stroke="#C8CAD4" strokeWidth="1.3" strokeLinejoin="round" />
                    </svg>
                  </div>
                ) : (
                  <span onClick={() => { setDeleteError(''); setPendingDeleteId(review.id); setShowDeleteModal(true) }} style={{ fontSize: 13, color: '#C8CAD4', fontWeight: 700, cursor: 'pointer', flexShrink: 0, alignSelf: 'flex-start' }}>
                    ×
                  </span>
                ))}
              </div>
            )
          })}
        </div>
      )}

      {(showEditSheet || editSheetClosing) && createPortal(
        <div className="modal-overlay" onClick={closeEditSheet} style={{ zIndex: LAYERS.CONFIRM }}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()} style={editSheetClosing ? { animation: 'slideOutDown 0.18s ease-in forwards' } : undefined}>
            <div className="modal-handle" />
            <div style={{ padding: '4px 16px 10px', fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Edit Rating</div>
            <div style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <StarRow value={editSheetRating} onChange={setEditSheetRating} size={28} />
              <textarea
                value={editSheetComment}
                onChange={e => setEditSheetComment(e.target.value)}
                placeholder="Add a written review (optional)…"
                rows={2}
                style={{
                  width: '100%', resize: 'none', border: '1px solid #EAD8C8', borderRadius: 6,
                  padding: '8px 10px', fontSize: 16, fontFamily: 'Barlow, sans-serif',
                  color: 'var(--text-primary)', background: '#FFFFFF', outline: 'none',
                  lineHeight: 1.5, boxSizing: 'border-box',
                }}
              />
              {submitError && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700 }}>{submitError}</div>}
              <button
                onClick={handleEditSheetSave}
                disabled={!editSheetRating || submitting}
                style={{ width: '100%', padding: 13, borderRadius: 6, background: editSheetRating ? '#d4785a' : '#C8CAD4', border: 'none', color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: editSheetRating ? 'pointer' : 'default', fontFamily: 'Barlow, sans-serif' }}
              >
                {submitting ? 'Saving…' : 'Save'}
              </button>
              <button onClick={closeEditSheet} style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>Cancel</button>
              <button
                onClick={() => { closeEditSheet(); setDeleteError(''); setPendingDeleteId(myReviewId); setShowDeleteModal(true) }}
                style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}
              >
                Delete Rating
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {(showDeleteModal || deleteModalClosing) && createPortal(
        <div className="modal-overlay" onClick={closeDeleteModal} style={{ zIndex: LAYERS.CONFIRM }}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()} style={deleteModalClosing ? { animation: 'slideOutDown 0.18s ease-in forwards' } : undefined}>
            <div className="modal-handle" />
            <div style={{ padding: '4px 16px 10px', fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Delete Rating</div>
            <div style={{ padding: '0 16px 16px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>Remove your rating? This cannot be undone.</div>
            <div style={{ padding: '0 16px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button onClick={handleDelete} style={{ width: '100%', padding: 13, borderRadius: 6, background: '#d4785a', border: 'none', color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>Delete</button>
              <button onClick={closeDeleteModal} style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>Cancel</button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
