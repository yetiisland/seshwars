import { useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { LAYERS } from '../lib/layers'
import { CropIcon } from './Icons'
import { coverCropStyle } from '../lib/coverCrop'
import CoverCropSheet from './CoverCropSheet'

function DragHandle() {
  return (
    <div style={{ position: 'absolute', top: 3, left: 3, padding: 2, zIndex: LAYERS.PAGE_CONTENT + 3, cursor: 'grab', background: 'rgba(0,0,0,0.45)', borderRadius: 3 }}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
        <circle cx="3" cy="2" r="1" fill="#fff" />
        <circle cx="7" cy="2" r="1" fill="#fff" />
        <circle cx="3" cy="5" r="1" fill="#fff" />
        <circle cx="7" cy="5" r="1" fill="#fff" />
        <circle cx="3" cy="8" r="1" fill="#fff" />
        <circle cx="7" cy="8" r="1" fill="#fff" />
      </svg>
    </div>
  )
}

function XButton({ onClick }) {
  return (
    <div
      onClick={onClick}
      style={{ position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: '50%', background: '#d4785a', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: LAYERS.PAGE_CONTENT + 4 }}
    >
      <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
        <line x1="1" y1="1" x2="7" y2="7" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" />
        <line x1="7" y1="1" x2="1" y2="7" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    </div>
  )
}

// Shared by Drop a Spot and Edit Spot.
// Props:
//   photos        – string[]
//   setPhotos     – (string[] | fn) => void
//   coverCrop     – {x,y,zoom} | null — applied live to the large cover image
//   onCropChange  – (crop) => void    — called when user saves a new crop
//   onAdd         – () => void        — triggers the hidden file input
//   uploading     – bool
//   uploadingText – string (defaults to 'Uploading...')
export default function PhotosSection({
  photos,
  setPhotos,
  coverCrop,
  onCropChange,
  onAdd,
  uploading,
  uploadingText = 'Uploading...',
}) {
  const [desktopDragIdx, setDesktopDragIdx] = useState(null)
  const [touchFromIdx, setTouchFromIdx] = useState(null)
  const [dropIdx, setDropIdx] = useState(null)
  const [pendingDeleteIdx, setPendingDeleteIdx] = useState(null)
  const [deleteModalClosing, setDeleteModalClosing] = useState(false)
  const [showCropSheet, setShowCropSheet] = useState(false)

  // itemRefs[0] = cover element (for touch-drag hit-testing), itemRefs[1..n] = grid tiles
  const itemRefs = useRef([])
  const longPressTimer = useRef(null)
  const isLongPress = useRef(false)
  const cloneEl = useRef(null)
  const touchStartPos = useRef(null)
  const touchDragInfo = useRef(null)

  const closeDeleteModal = () => {
    setDeleteModalClosing(true)
    setTimeout(() => { setDeleteModalClosing(false); setPendingDeleteIdx(null) }, 180)
  }

  const confirmDeletePhoto = () => {
    if (pendingDeleteIdx === null) return
    setPhotos(prev => prev.filter((_, j) => j !== pendingDeleteIdx))
    closeDeleteModal()
  }

  const applyReorder = (from, to) => {
    if (from === to || to == null) return
    const next = [...photos]
    const [removed] = next.splice(from, 1)
    next.splice(to, 0, removed)
    setPhotos(next)
  }

  // ── Desktop HTML5 drag ────────────────────────────────────────
  const onDragStart = (i) => setDesktopDragIdx(i)
  const onDragEnd = () => { setDesktopDragIdx(null); setDropIdx(null) }
  const onDragOver = (e, i) => { e.preventDefault(); setDropIdx(i) }
  const onDrop = (e, i) => {
    e.preventDefault()
    if (desktopDragIdx !== null && desktopDragIdx !== i) applyReorder(desktopDragIdx, i)
    setDesktopDragIdx(null)
    setDropIdx(null)
  }

  // ── Touch long-press drag ─────────────────────────────────────
  const cleanupClone = () => {
    if (cloneEl.current) {
      cloneEl.current.parentNode?.removeChild(cloneEl.current)
      cloneEl.current = null
    }
  }

  const onTouchStart = (e, i) => {
    const touch = e.touches[0]
    touchStartPos.current = { x: touch.clientX, y: touch.clientY }
    isLongPress.current = false

    longPressTimer.current = setTimeout(() => {
      isLongPress.current = true
      const el = itemRefs.current[i]
      if (!el) return
      const rect = el.getBoundingClientRect()

      const clone = el.cloneNode(true)
      clone.style.cssText = `
        position: fixed;
        left: ${rect.left}px;
        top: ${rect.top}px;
        width: ${rect.width}px;
        height: ${rect.height}px;
        z-index: ${LAYERS.PAGE_CONTENT + 100};
        pointer-events: none;
        transform: scale(1.07);
        box-shadow: 0 10px 28px rgba(0,0,0,0.35);
        opacity: 0.92;
        border-radius: 4px;
        overflow: hidden;
        transition: transform 0.12s, box-shadow 0.12s;
      `
      document.body.appendChild(clone)
      cloneEl.current = clone

      touchDragInfo.current = {
        fromIdx: i,
        startX: touch.clientX,
        startY: touch.clientY,
        rectLeft: rect.left,
        rectTop: rect.top,
      }
      setTouchFromIdx(i)
      setDropIdx(i)
    }, 500)
  }

  const onTouchMove = (e) => {
    const touch = e.touches[0]

    if (!isLongPress.current) {
      if (touchStartPos.current) {
        const dx = Math.abs(touch.clientX - touchStartPos.current.x)
        const dy = Math.abs(touch.clientY - touchStartPos.current.y)
        if (dx > 8 || dy > 8) clearTimeout(longPressTimer.current)
      }
      return
    }

    e.preventDefault()
    const info = touchDragInfo.current
    if (!info || !cloneEl.current) return

    const dx = touch.clientX - info.startX
    const dy = touch.clientY - info.startY
    cloneEl.current.style.left = (info.rectLeft + dx) + 'px'
    cloneEl.current.style.top = (info.rectTop + dy) + 'px'

    // Check all refs — index 0 is the cover, 1+ are grid tiles
    for (let j = 0; j < itemRefs.current.length; j++) {
      const el = itemRefs.current[j]
      if (!el) continue
      const rect = el.getBoundingClientRect()
      if (
        touch.clientX >= rect.left && touch.clientX <= rect.right &&
        touch.clientY >= rect.top && touch.clientY <= rect.bottom
      ) {
        setDropIdx(j)
        return
      }
    }
  }

  const onTouchEnd = () => {
    clearTimeout(longPressTimer.current)
    if (isLongPress.current && touchDragInfo.current) {
      applyReorder(touchDragInfo.current.fromIdx, dropIdx ?? touchDragInfo.current.fromIdx)
    }
    cleanupClone()
    isLongPress.current = false
    touchDragInfo.current = null
    touchStartPos.current = null
    setTouchFromIdx(null)
    setDropIdx(null)
  }

  const dragFromIdx = desktopDragIdx ?? touchFromIdx

  const AddTile = (
    <div
      onClick={uploading ? undefined : onAdd}
      style={{ width: 72, height: 72, borderRadius: 4, background: '#ECEDF2', border: '1px solid #C8CAD4', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, cursor: uploading ? 'default' : 'pointer', flexShrink: 0, opacity: uploading ? 0.7 : 1 }}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="6" stroke="#6a6c7a" strokeWidth="1.2" />
        <line x1="8" y1="5" x2="8" y2="11" stroke="#6a6c7a" strokeWidth="1.2" strokeLinecap="round" />
        <line x1="5" y1="8" x2="11" y2="8" stroke="#6a6c7a" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
      <span style={{ fontSize: 9, color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase', textAlign: 'center', lineHeight: 1.2 }}>
        {uploading ? uploadingText : 'Add'}
      </span>
    </div>
  )

  // ── Empty state: preserve existing add-tile UI ────────────────
  if (photos.length === 0) {
    return (
      <div style={{ userSelect: 'none', WebkitUserSelect: 'none' }}>
        <div className="section-label">Photos</div>
        {AddTile}
      </div>
    )
  }

  const coverPhoto = photos[0]
  const morePhotos = photos.slice(1)
  const coverIsDropTarget = dropIdx === 0 && dragFromIdx !== null && dragFromIdx !== 0

  return (
    <div style={{ userSelect: 'none', WebkitUserSelect: 'none' }}>

      <div className="section-label">Cover Photo</div>

      {/* ── Large cover photo (16:9, same radius/border as tiles) ── */}
      <div style={{ position: 'relative', marginBottom: 12 }}>
        <div
          ref={el => { itemRefs.current[0] = el }}
          onDragOver={e => onDragOver(e, 0)}
          onDrop={e => onDrop(e, 0)}
          style={{
            width: '100%',
            aspectRatio: '16/9',
            borderRadius: 4,
            overflow: 'hidden',
            position: 'relative',
            border: coverIsDropTarget ? '2px solid #d4785a' : '1px solid #EAD8C8',
            transition: 'border-color 0.1s',
          }}
        >
          <img
            src={coverPhoto}
            alt="cover"
            draggable={false}
            style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none', userSelect: 'none', WebkitTouchCallout: 'none', ...coverCropStyle(coverCrop) }}
            onContextMenu={e => e.preventDefault()}
          />
          <div
            onClick={() => setShowCropSheet(true)}
            aria-label="Adjust cover photo"
            style={{ position: 'absolute', bottom: 8, right: 8, borderRadius: 6, background: '#d4785a', display: 'flex', alignItems: 'center', gap: 4, paddingTop: 5, paddingRight: 5, paddingBottom: 5, paddingLeft: 13, cursor: 'pointer', zIndex: LAYERS.PAGE_CONTENT + 3 }}
          >
            <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: '#FDF8F0', fontFamily: 'Barlow, sans-serif', lineHeight: 1 }}>CROP</span>
            <CropIcon size={16} color='#FDF8F0' />
          </div>
        </div>
        <XButton onClick={e => { e.stopPropagation(); setPendingDeleteIdx(0) }} />
      </div>

      {/* ── MORE PHOTOS grid ───────────────────────────────────── */}
      <div className="section-label">More Photos</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {morePhotos.map((url, j) => {
          const i = j + 1
          return (
            <div key={url + i} style={{ position: 'relative', flexShrink: 0, width: 72, height: 72 }}>
              <div
                ref={el => { itemRefs.current[i] = el }}
                draggable
                onDragStart={() => onDragStart(i)}
                onDragEnd={onDragEnd}
                onDragOver={e => onDragOver(e, i)}
                onDrop={e => onDrop(e, i)}
                onTouchStart={e => onTouchStart(e, i)}
                onTouchMove={onTouchMove}
                onTouchEnd={onTouchEnd}
                style={{
                  width: 72, height: 72, borderRadius: 4, overflow: 'hidden', position: 'relative',
                  border: dropIdx === i && dragFromIdx !== i ? '2px solid #d4785a' : '1px solid #EAD8C8',
                  opacity: dragFromIdx === i ? 0.35 : 1,
                  cursor: 'grab',
                  touchAction: 'none',
                  transition: 'opacity 0.15s',
                  userSelect: 'none', WebkitUserSelect: 'none',
                }}
              >
                <img src={url} alt="spot" style={{ width: '100%', height: '100%', objectFit: 'cover', userSelect: 'none', WebkitTouchCallout: 'none', pointerEvents: 'none', display: 'block' }} draggable={false} onContextMenu={e => e.preventDefault()} />
                <DragHandle />
              </div>
              <XButton onClick={e => { e.stopPropagation(); setPendingDeleteIdx(i) }} />
            </div>
          )
        })}
        {AddTile}
      </div>

      {/* Hint text */}
      {photos.length > 1 && !dragFromIdx && (
        <div style={{ fontSize: 9, color: 'var(--text-muted)', marginTop: 5, fontWeight: 700 }}>
          HOLD TO DRAG · DRAG A PHOTO ONTO THE COVER TO MAKE IT THE COVER
        </div>
      )}

      {/* ── Delete confirm modal ───────────────────────────────── */}
      {(pendingDeleteIdx !== null || deleteModalClosing) && createPortal(
        <div className="modal-overlay" onClick={closeDeleteModal} style={{ zIndex: LAYERS.CONFIRM }}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()} style={deleteModalClosing ? { animation: 'slideOutDown 0.18s ease-in forwards' } : undefined}>
            <div className="modal-handle" />
            <div style={{ padding: '4px 16px 10px', fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Remove Photo</div>
            <div style={{ padding: '0 16px 16px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>Remove this photo from the spot?</div>
            <div style={{ padding: '0 16px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button onClick={confirmDeletePhoto} style={{ width: '100%', padding: 13, borderRadius: 6, background: '#d4785a', border: 'none', color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>Remove</button>
              <button onClick={closeDeleteModal} style={{ width: '100%', padding: 13, borderRadius: 6, background: 'transparent', border: '1px solid #d4785a', color: '#d4785a', fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', cursor: 'pointer', fontFamily: 'Barlow, sans-serif' }}>Cancel</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Adjust Cover sheet ─────────────────────────────────── */}
      {showCropSheet && (
        <CoverCropSheet
          photoUrl={coverPhoto}
          initialCrop={coverCrop}
          onSave={crop => { onCropChange(crop); setShowCropSheet(false) }}
          onClose={() => setShowCropSheet(false)}
        />
      )}
    </div>
  )
}
