import { useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { compressImage } from '../utils/compressImage'
import { checkPhotosSafe } from '../utils/moderation'
import { LAYERS } from '../lib/layers'

const MAX_BYTES = 25 * 1024 * 1024
const MAX_PHOTOS = 10

export default function CommunityPhotoModal({ spot, user, onAdded, onClose }) {
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef()

  const handleFiles = async (e) => {
    let files = Array.from(e.target.files)
    if (!files.length) return
    if (files.length > MAX_PHOTOS) {
      files = files.slice(0, MAX_PHOTOS)
      setError(`Only the first ${MAX_PHOTOS} photos were selected.`)
    } else {
      setError('')
    }
    setUploading(true)

    const addedUrls = []
    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx]
      setProgress(`Uploading ${idx + 1} of ${files.length}…`)
      if (file.size > MAX_BYTES) {
        setError(`${file.name} is too large. Max 25 MB.`)
        continue
      }
      let compressed
      try {
        compressed = await compressImage(file, 1200)
      } catch (err) {
        setError(err.message || `${file.name} could not be processed.`)
        continue
      }
      const path = `spots/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
      const { error: upErr } = await supabase.storage
        .from('spot-photos')
        .upload(path, compressed, { contentType: 'image/jpeg' })
      if (upErr) {
        setError('Upload failed. Try again.')
        continue
      }
      const { data: { publicUrl } } = supabase.storage.from('spot-photos').getPublicUrl(path)

      const { safe } = await checkPhotosSafe([publicUrl])
      if (!safe) {
        await supabase.storage.from('spot-photos').remove([path])
        setError('That photo was flagged and could not be added.')
        continue
      }

      const { data, error: dbErr } = await supabase
        .from('spot_community_photos')
        .insert({ spot_id: spot.id, user_id: user.id, photo_url: publicUrl, moderation_status: 'approved' })
        .select()
        .single()
      if (dbErr || !data) {
        console.error('[CommunityPhotoModal] insert failed:', dbErr)
        await supabase.storage.from('spot-photos').remove([path])
        setError('Could not save your photo. Try again.')
        continue
      }
      addedUrls.push(publicUrl)
    }

    setUploading(false)
    setProgress('')
    if (addedUrls.length > 0) {
      onAdded(addedUrls)
    }
  }

  return createPortal(
    <div
      style={{ position: 'fixed', inset: 0, zIndex: LAYERS.FULL_SCREEN_PAGE + 10, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-end' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div style={{ width: '100%', background: '#FDF8F0', borderRadius: '14px 14px 0 0', padding: '20px 20px calc(env(safe-area-inset-bottom) + 28px)', maxWidth: 480, margin: '0 auto' }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: '#D0C4B8', margin: '0 auto 18px' }} />
        <div style={{ fontSize: 15, fontWeight: 900, color: 'var(--text-primary)', letterSpacing: '1px', textTransform: 'uppercase', textAlign: 'center', marginBottom: 6 }}>Add Photos</div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center', marginBottom: 20 }}>Share your photos of {spot.title} with the community. Up to {MAX_PHOTOS} photos.</div>

        {error && <div style={{ fontSize: 11, color: '#e07070', fontWeight: 700, textAlign: 'center', marginBottom: 12 }}>{error}</div>}
        {progress && <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700, textAlign: 'center', marginBottom: 12 }}>{progress}</div>}

        <input
          id="sw-community-photo-input"
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0, opacity: 0 }}
          onChange={handleFiles}
          disabled={uploading}
        />
        <label
          htmlFor={uploading ? undefined : 'sw-community-photo-input'}
          className="btn-salmon"
          style={{ width: '100%', display: 'block', textAlign: 'center', cursor: uploading ? 'default' : 'pointer', opacity: uploading ? 0.6 : 1 }}
        >
          {uploading ? progress || 'Uploading…' : 'Choose Photos'}
        </label>
        <button
          onClick={onClose}
          style={{ width: '100%', marginTop: 10, background: 'transparent', border: 'none', fontSize: 12, color: 'var(--text-muted)', fontWeight: 700, cursor: 'pointer', padding: '8px 0' }}
        >
          Cancel
        </button>
      </div>
    </div>,
    document.body
  )
}
