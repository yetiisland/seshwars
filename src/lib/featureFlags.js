const KEY = 'sw_preview_features'

export function isPreviewOn() {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

export function setPreviewOn(on) {
  try {
    if (on) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {}
}
