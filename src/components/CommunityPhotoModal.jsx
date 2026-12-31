import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { compressImage } from '../utils/compressImage'
import { checkPhotosSafe } from '../utils/moderation'
import { LAYERS } from '../lib/layers'
import { dbg } from '../lib/debugLog'

const MAX_BYTES = 25 * 1024 * 1024
const MAX_PHOTOS = 10

export default function CommunityPhotoModal({ spot, user, isAdmin, onAdded, onClose, initialFiles }) {
  const [selectedFiles, setSelectedFiles] = useState(() =>
    initialFiles ? Array.from(initialFiles).slice(0, MAX_PHOTOS) : []
  )
  const [previews, setPreviews] = useState(() =>
    initialFiles ? Array.from(initialFiles).slice(0, MAX_PHOTOS).map(f => URL.createObjectURL(f)) : []
  )
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState(() =>
    initialFiles && initialFiles.length > MAX_PHOTOS
      ? `Only the first ${MAX_PHOTOS} photos were selected.`
      : ''
  )

  useEffect(() => {
    dbg('community_photo_modal_open', { count: selectedFiles.length, spotId: spot.id })
    return () => { previews.forEach(u => { try { URL.revokeObjectURL(u) } catch {} }) }
  }, [])

  const handleRemove = (idx) => {
    try { URL.revokeObjectURL(previews[idx]) } catch {}
    setSelectedFiles(prev => prev.filter((_, i) => i !== idx))
    setPreviews(prev => prev.filter((_, i) => i !== idx))
    dbg('photo_removed', { idx })
  }

  const handleUpload = async () => {
    if (!selectedFiles.length) return
    setUploading(true)
    setError('')
    dbg('upload_start', { count: selectedFiles.length, spotId: spot.id })

    const addedUrls = []
    for (let idx = 0; idx < selectedFiles.length; idx++) {
      const file = selectedFiles[idx]
      setProgress(`Uploading ${idx + 1} of ${selectedFiles.length}…`)
      dbg(`upload_${idx + 1}_start`, { name: file.name, sizeKB: (file.size / 1024).toFixed(0), type: file.type })

      if (file.size > MAX_BYTES) {
        setError(`${file.name} is too large. Max 25 MB.`)
        dbg(`upload_${idx + 1}_too_large`)
        continue
      }

      let compressed
      try {
        dbg(`upload_${idx + 1}_compressing`)
        compressed = await compressImage(file, 1200)
        dbg(`upload_${idx + 1}_compressed`, { sizeKB: (compressed.size / 1024).toFixed(0) })
      } catch (err) {
        setError(err.message || `${file.name} could not be processed.`)
        dbg(`upload_${idx + 1}_compress_error`, { err: err.message })
        continue
      }

      const path = `spots/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
      dbg(`upload_${idx + 1}_storage_start`)
      const { error: upErr } = await supabase.storage
        .from('spot-photos')
        .upload(path, compressed, { contentType: 'image/jpeg' })
      if (upErr) {
        setError('Upload failed. Try again.')
        dbg(`upload_${idx + 1}_storage_error`, { err: upErr.message })
        continue
      }
      dbg(`upload_${idx + 1}_storage_ok`)

      const { data: { publicUrl } } = supabase.storage.from('spot-photos').getPublicUrl(path)

      dbg(`upload_${idx + 1}_mod_check`)
      const { safe } = await checkPhotosSafe([publicUrl])
      if (!safe) {
        await supabase.storage.from('spot-photos').remove([path])
        setError('That photo was flagged and could not be added.')
        dbg(`upload_${idx + 1}_mod_flagged`)
        continue
      }
      dbg(`upload_${idx + 1}_mod_ok`)

      const { data, error: dbErr } = await supabase
        .from('spot_community_photos')
        .insert({ spot_id: spot.id, user_id: user.id, photo_url: publicUrl, moderation_status: 'approved' })
        .select()
        .single()
      if (dbErr || !data) {
        console.error('[CommunityPhotoModal] insert failed:', dbErr)
        await supabase.storage.from('spot-photos').remove([path])
        setError('Could not save your photo. Try again.')
        dbg(`upload_${idx + 1}_db_error`, { err: dbErr?.message })
        continue
      }
      dbg(`upload_${idx + 1}_done`, { id: data.id })
      addedUrls.push(publicUrl)
    }

    if (addedUrls.length > 0 && spot.added_by && spot.added_by !== user.id) {
      supabase.from('notifications').insert({
        recipient_id: spot.added_by,
        actor_id: user.id,
        spot_id: spot.id,
        type: 'community_photo',
      }).then(({ error: nErr }) => {
        if (nErr) console.warn('[CommunityPhotoModal] notification failed:', nErr.message)
      })
    }

    setUploading(false)
    setProgress('')
    dbg('upload_finished', { added: addedUrls.length, of: selectedFiles.length })
    if (addedUrls.length > 0) onAdded(addedUrls)
  }

  return createPortal(
    <div
      style={{ position: 'fixed', inset: 0, zIndex: LAYERS.FULL_SCREEN_PAGE + 10, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-end' }}
      onClick={(e) => { if (e.target === e.currentTarget && !uploading) onClose() }}
    >
      <div style={{ width: '100%', background: '#FDF8F0', borderRadius: '14px 14px 0 0', padding: '20px 20px calc(env(safe-area-inset-bottom) + 28px)', maxWidth: 480, margin: '0 auto' }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: '#D0C4B8', margin: '0 auto 18px' }} />
        <div style={{ fontSize: 15, fontWeight: 900, color: 'var(--text-primary)', letterSpacing: '1px', textTransform: 'uppercase', textAlign: 'center', marginBottom: 6 }}>Add Photos</div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center', marginBottom: 20 }}>
          Share your photos of {spot.title} with the community. Up to {MAX_PHOTOS} photos.
        </div>

        {error && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700, textAlign: 'center', marginBottom: 12 }}>{error}</div>}
        {uploading && progress && <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700, textAlign: 'center', marginBottom: 12 }}>{progress}</div>}

        {previews.length > 0 && (
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', marginBottom: 16, padding: '8px 2px' }}>
            {previews.map((src, i) => (
              <div key={i} style={{ position: 'relative', flexShrink: 0 }}>
                <img src={src} alt="" style={{ height: 72, width: 72, objectFit: 'cover', borderRadius: 6, display: 'block' }} />
                {!uploading && (
                  <button
                    type="button"
                    onClick={() => handleRemove(i)}
                    style={{ position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: '50%', background: '#3D4454', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}
                  >
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                      <path d="M2 2l6 6M8 2l-6 6" stroke="#FDF8F0" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {selectedFiles.length > 0 && (
          <button
            type="button"
            className="btn-salmon"
            disabled={uploading}
            onClick={handleUpload}
            style={{ width: '100%', display: 'block', textAlign: 'center', opacity: uploading ? 0.6 : 1, marginBottom: 10 }}
          >
            {uploading ? (progress || 'Uploading…') : `Upload ${selectedFiles.length} Photo${selectedFiles.length > 1 ? 's' : ''}`}
          </button>
        )}

        <button
          type="button"
          onClick={onClose}
          disabled={uploading}
          style={{ width: '100%', background: 'transparent', border: 'none', fontSize: 12, color: 'var(--text-muted)', fontWeight: 700, cursor: uploading ? 'default' : 'pointer', padding: '8px 0', opacity: uploading ? 0.5 : 1 }}
        >
          Cancel
        </button>
      </div>
    </div>,
    document.body
  )
}
