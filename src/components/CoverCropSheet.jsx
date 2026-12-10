import { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { LAYERS } from '../lib/layers'
import { coverCropStyle } from '../lib/coverCrop'

const DEFAULT_CROP = { x: 50, y: 50, zoom: 1 }

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)) }

export default function CoverCropSheet({ photoUrl, initialCrop, onSave, onClose }) {
  const [crop, setCrop] = useState(() => ({ ...DEFAULT_CROP, ...(initialCrop || {}) }))
  const cropRef = useRef(crop)
  cropRef.current = crop

  const gestureRef = useRef(null)
  const frameContainerRef = useRef(null)

  const applyDelta = useCallback((dx, dy, dz) => {
    setCrop(prev => {
      const { x, y, zoom } = prev
      const newZoom = clamp(zoom * dz, 1, 3)
      const container = frameContainerRef.current
      const w = container?.offsetWidth || 300
      const h = container?.offsetHeight || 169
      const newX = clamp(x - (dx / w) * 100, 0, 100)
      const newY = clamp(y - (dy / h) * 100, 0, 100)
      return { x: newX, y: newY, zoom: newZoom }
    })
  }, [])

  const onPointerDown = useCallback((e) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const g = gestureRef.current
    if (!g) {
      gestureRef.current = { p1: { id: e.pointerId, x: e.clientX, y: e.clientY } }
    } else if (!g.p2) {
      g.p2 = { id: e.pointerId, x: e.clientX, y: e.clientY }
    }
  }, [])

  const onPointerMove = useCallback((e) => {
    const g = gestureRef.current
    if (!g) return
    if (g.p2) {
      const isP1 = e.pointerId === g.p1.id
      const moving = isP1 ? g.p1 : g.p2
      const other = isP1 ? g.p2 : g.p1
      const prevDist = Math.hypot(moving.x - other.x, moving.y - other.y)
      moving.x = e.clientX
      moving.y = e.clientY
      const newDist = Math.hypot(moving.x - other.x, moving.y - other.y)
      applyDelta(0, 0, newDist / Math.max(1, prevDist))
    } else {
      const dx = e.clientX - g.p1.x
      const dy = e.clientY - g.p1.y
      g.p1.x = e.clientX
      g.p1.y = e.clientY
      applyDelta(dx, dy, 1)
    }
  }, [applyDelta])

  const onPointerUp = useCallback((e) => {
    const g = gestureRef.current
    if (!g) return
    if (g.p2 && (e.pointerId === g.p1.id || e.pointerId === g.p2.id)) {
      const remaining = e.pointerId === g.p1.id ? g.p2 : g.p1
      gestureRef.current = { p1: { ...remaining } }
    } else {
      gestureRef.current = null
    }
  }, [])

  const handleZoomSlider = useCallback((e) => {
    setCrop(prev => ({ ...prev, zoom: parseFloat(e.target.value) }))
  }, [])

  const handleSave = useCallback(() => {
    const { x, y, zoom } = cropRef.current
    onSave({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, zoom: Math.round(zoom * 100) / 100 })
  }, [onSave])

  const handleReset = useCallback(() => {
    setCrop(DEFAULT_CROP)
  }, [])

  const frameStyle = coverCropStyle(crop)

  return createPortal(
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{ zIndex: LAYERS.SHEET + 10 }}
    >
      <div
        className="modal-sheet"
        onClick={e => e.stopPropagation()}
        style={{ overflowY: 'auto', maxHeight: 'calc(100vh - 32px)', padding: '16px 16px 32px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ width: 36, height: 4, background: '#E0D3C8', borderRadius: 2, margin: '0 auto' }} />
        </div>
        <div style={{ fontSize: 15, fontWeight: 700, color: '#2d1f10', marginBottom: 14, textAlign: 'center', letterSpacing: 0.3 }}>
          ADJUST COVER PHOTO
        </div>

        {/* 16:9 card preview — the single editable frame */}
        <div style={{ marginBottom: 0 }}>
          <div style={{ fontSize: 11, color: '#9a8878', marginBottom: 6, letterSpacing: 0.5, textTransform: 'uppercase', fontWeight: 600 }}>Card Preview</div>
          <div
            ref={frameContainerRef}
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '16/9',
              borderRadius: 8,
              overflow: 'hidden',
              background: '#1a1210',
              touchAction: 'none',
              cursor: 'grab',
              userSelect: 'none',
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            {photoUrl && (
              <img
                src={photoUrl}
                alt=""
                draggable={false}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  pointerEvents: 'none',
                  ...frameStyle,
                }}
              />
            )}
          </div>
        </div>

        {/* Zoom slider */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, marginBottom: 20 }}>
          <span style={{ fontSize: 11, color: '#9a8878', minWidth: 24 }}>1×</span>
          <input
            type="range"
            min="1"
            max="3"
            step="0.01"
            value={crop.zoom}
            onChange={handleZoomSlider}
            style={{ flex: 1, accentColor: '#d4785a', cursor: 'pointer' }}
          />
          <span style={{ fontSize: 11, color: '#9a8878', minWidth: 24, textAlign: 'right' }}>3×</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button className="btn-salmon" onClick={handleSave}>SAVE</button>
          <button
            type="button"
            onClick={handleReset}
            style={{
              width: '100%',
              padding: 13,
              borderRadius: 6,
              background: 'transparent',
              border: '1.5px solid #d4785a',
              fontSize: 12,
              fontWeight: 700,
              color: '#d4785a',
              cursor: 'pointer',
              fontFamily: 'Barlow, sans-serif',
              textTransform: 'uppercase',
              letterSpacing: 1,
            }}
          >
            RESET
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
