// Returns inline styles to apply a stored cover_crop to any <img> element.
// Null crop = natural object-fit:cover behaviour (no transform, no shift).
export function coverCropStyle(coverCrop) {
  if (!coverCrop) return { objectFit: 'cover' }
  const { x = 50, y = 50, zoom = 1 } = coverCrop
  const style = { objectFit: 'cover', objectPosition: `${x}% ${y}%` }
  if (zoom !== 1) {
    style.transform = `scale(${zoom})`
    style.transformOrigin = `${x}% ${y}%`
  }
  return style
}
