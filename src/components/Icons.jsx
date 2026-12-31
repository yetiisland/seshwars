import { useId } from 'react'

export function MapFoldedIcon({ color = '#ffffff', size = 22, filled = false }) {
  if (filled) {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
        <path d="M4 10L16 6L32 10L44 6V38L32 42L16 38L4 42V10Z" fill={color} />
        <line x1="16" y1="6" x2="16" y2="38" stroke={filled ? '#d4785a' : color} strokeWidth="2.5" />
        <line x1="32" y1="10" x2="32" y2="42" stroke={filled ? '#d4785a' : color} strokeWidth="2.5" />
      </svg>
    )
  }
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <path d="M4 10L16 6L32 10L44 6V38L32 42L16 38L4 42V10Z" stroke={color} strokeWidth="3" strokeLinejoin="round" fill="none" />
      <line x1="16" y1="6" x2="16" y2="38" stroke={color} strokeWidth="2.5" />
      <line x1="32" y1="10" x2="32" y2="42" stroke={color} strokeWidth="2.5" />
    </svg>
  )
}

export function EyeIcon({ color = '#333', size = 17, filled = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <path d="M1 10C1 10 4 4 10 4C16 4 19 10 19 10C19 10 16 16 10 16C4 16 1 10 1 10Z"
        stroke={color} strokeWidth="1.5" strokeLinejoin="round"
        fill={filled ? color : 'none'} fillOpacity={filled ? 0.15 : 0} />
      <circle cx="10" cy="10" r="3"
        stroke={color} strokeWidth="1.5"
        fill={filled ? color : 'none'} />
    </svg>
  )
}

// Solid-filled hidden-spot eye. No solid-filled variant of this shape (the
// one actually used by the hide/Hidden-Spots icons — distinct from the
// EyeIcon geometry above, which nothing currently renders) existed in
// Icons.jsx, so this is a new component rather than an edit to an existing
// one. Pupil is a negative-space cutout (same fillRule="evenodd" punched-hole
// technique MapPinIcon's filled variant already uses); when slashed, a
// second diagonal cutout is punched through too, deliberately stopped short
// of the eye's right side so the filled shape stays one connected region
// instead of splitting into two disconnected pieces.
export function HiddenEyeIcon({ color = '#d4785a', size = 18, slashed = true }) {
  const eyePath = 'M1 12C1 12 5 4 12 4C19 4 23 12 23 12C23 12 19 20 12 20C5 20 1 12 1 12Z'
  const pupilPath = 'M12 15A3 3 0 1 0 12 9A3 3 0 1 0 12 15Z'
  const slashPath = 'M2.3 5.84L3.7 4.16L15.7 14.16L14.3 15.84Z'
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path fillRule="evenodd" d={`${eyePath} ${pupilPath}${slashed ? ' ' + slashPath : ''}`} fill={color} />
    </svg>
  )
}

export function ListIcon({ color = '#ffffff', size = 22, filled = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      {filled ? (
        <>
          {/* Thinner than the original 10-tall bars, each recentered on its
              original row (centers 12/26/40) to match MapPinIcon's visual weight */}
          <rect x="4" y="9" width="40" height="6" rx="2" fill={color} />
          <rect x="4" y="23" width="40" height="6" rx="2" fill={color} />
          <rect x="4" y="37" width="40" height="6" rx="2" fill={color} />
        </>
      ) : (
        <>
          {/* Inset by strokeWidth/2 so stroke sits fully inside the original rect bounds */}
          <rect x="5.5" y="8.5" width="37" height="7" rx="1.5" stroke={color} strokeWidth="3" fill="none" />
          <rect x="5.5" y="22.5" width="37" height="7" rx="1.5" stroke={color} strokeWidth="3" fill="none" />
          <rect x="5.5" y="36.5" width="37" height="7" rx="1.5" stroke={color} strokeWidth="3" fill="none" />
        </>
      )}
    </svg>
  )
}

// Trick list icon: ListIcon's own three-bar geometry (same 48x48 viewBox,
// same row centers 12/26/40, same strokeWidth 3 for the unfilled bars),
// with each bar shortened and shifted right to make room for a small
// checkmark to its left — reuses SquareToggle's existing checkmark stroke
// recipe (round cap/join) at the bars' own strokeWidth (3) for a consistent
// weight with the rest of this glyph.
export function TrickListIcon({ color = '#ffffff', size = 22, filled = false }) {
  const checks = [12, 26, 40]
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      {checks.map(cy => (
        <path key={cy} d={`M5 ${cy}L8 ${cy + 3}L15 ${cy - 8}`} stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ))}
      {filled ? (
        <>
          <rect x="20" y="9" width="24" height="6" rx="2" fill={color} />
          <rect x="20" y="23" width="24" height="6" rx="2" fill={color} />
          <rect x="20" y="37" width="24" height="6" rx="2" fill={color} />
        </>
      ) : (
        <>
          <rect x="21.5" y="8.5" width="21" height="7" rx="1.5" stroke={color} strokeWidth="3" fill="none" />
          <rect x="21.5" y="22.5" width="21" height="7" rx="1.5" stroke={color} strokeWidth="3" fill="none" />
          <rect x="21.5" y="36.5" width="21" height="7" rx="1.5" stroke={color} strokeWidth="3" fill="none" />
        </>
      )}
    </svg>
  )
}

export function MapPinIcon({ color = '#ffffff', size = 22, filled = false }) {
  const clipId = useId()
  if (filled) {
    return (
      // viewBox padded 1.5px on all sides to prevent edge clipping
      // fillRule="evenodd" punches the inner circle as transparent negative space
      <svg width={size * 0.83} height={size} viewBox="-1.5 -1.5 23 27" fill="none">
        <path
          fillRule="evenodd"
          d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z M14 10A4 4 0 1 0 6 10A4 4 0 1 0 14 10Z"
          fill={color}
        />
      </svg>
    )
  }
  return (
    // viewBox padded 1.5px on all sides; clipPath clips stroke to inside the pin shape
    <svg width={size * 0.83} height={size} viewBox="-1.5 -1.5 23 27" fill="none">
      <defs>
        <clipPath id={clipId}>
          <path d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z" />
        </clipPath>
      </defs>
      <path d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z" stroke={color} strokeWidth="3" fill="none" clipPath={`url(#${clipId})`} />
      <circle cx="10" cy="10" r="3.25" stroke={color} strokeWidth="1.5" fill="none" />
    </svg>
  )
}

export function BookmarkIcon({ color = '#6a6c7a', size = 22, filled = false }) {
  const path = 'M8,4 H40 V46 L24,34 L8,46 Z'
  // clipPath id must be unique per instance — a shared hardcoded id collides
  // across the many BookmarkIcon instances mounted at once (nav tabs, list
  // card save buttons, peek card, etc.), and since SVG id references resolve
  // document-globally, unmounting one instance mid-transition could leave
  // another instance's clip-path pointing at a removed node, rendering its
  // raw unclipped strokeWidth="7" path (much thicker than intended).
  const clipId = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      {filled ? (
        <path d={path} fill={color} />
      ) : (
        <>
          <defs>
            <clipPath id={clipId}>
              <path d={path} />
            </clipPath>
          </defs>
          {/* 5.33 = MapPinIcon's main-stroke width (3) scaled by this icon's
              48-unit viewBox against MapPinIcon's 27-unit one (both render
              at height=size), so the two nav icons read as the same stroke
              weight despite their very different viewBox scales. */}
          <path d={path} stroke={color} strokeWidth="5.33" strokeLinejoin="round" fill="none" clipPath={`url(#${clipId})`} />
        </>
      )}
    </svg>
  )
}

export function StarIcon({ color = '#6a6c7a', size = 22, filled = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      {filled ? (
        <path
          d="M24 6L28.5 19.5H42L31.5 27L34.5 40.5L24 33L13.5 40.5L16.5 27L6 19.5H19.5L24 6Z"
          fill={color} stroke={color} strokeWidth="1.5" strokeLinejoin="round"
        />
      ) : (
        <path
          d="M24 6L28.5 19.5H42L31.5 27L34.5 40.5L24 33L13.5 40.5L16.5 27L6 19.5H19.5L24 6Z"
          stroke={color} strokeWidth="3" strokeLinejoin="round" fill="none"
        />
      )}
    </svg>
  )
}

export function StarFilledIcon({ color = '#FFFFFF' }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path
        d="M8 2L9.5 6.5H14L10.5 9L11.5 13.5L8 11L4.5 13.5L5.5 9L2 6.5H6.5L8 2Z"
        fill={color} stroke={color} strokeWidth="0.5" strokeLinejoin="round"
      />
    </svg>
  )
}

// Single closed path: head circle merged with shoulder silhouette
const PROFILE_PATH = 'M24 6C29 6 33 10 33 15C33 20 29 24 24 24C32 25 42 34 44 44L4 44C6 34 16 25 24 24C19 24 15 20 15 15C15 10 19 6 24 6Z'

export function ProfileIcon({ color = '#ffffff', size = 22, filled = false }) {
  const clipId = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      {filled ? (
        <path d={PROFILE_PATH} fill={color} />
      ) : (
        <>
          <defs>
            <clipPath id={clipId}>
              <path d={PROFILE_PATH} />
            </clipPath>
          </defs>
          <path d={PROFILE_PATH} stroke={color} strokeWidth="5" fill="none" strokeLinejoin="round" clipPath={`url(#${clipId})`} />
        </>
      )}
    </svg>
  )
}

// Filled person silhouette (reuses PROFILE_PATH, shrunk into the top-left of a
// wider viewBox) plus a small plus badge in the bottom-right — same compositing
// idea as the circle+pin+white-dot "Sign In" icon in AddSpot.jsx.
export function PersonPlusIcon({ color = '#d4785a', size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 52 52" fill="none">
      <g transform="translate(-1.12,-2.68) scale(0.78)">
        <path d={PROFILE_PATH} fill={color} />
      </g>
      <circle cx="40" cy="40" r="12" fill={color} />
      <line x1="40" y1="34" x2="40" y2="46" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="34" y1="40" x2="46" y2="40" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

// Solid two-person "friends" icon — two PROFILE_PATH silhouettes offset and
// scaled (same compositing approach as PersonPlusIcon above), front person
// drawn last so their silhouette reads clearly against the back one. Used
// for every "Share With Friends" option, replacing the single-person
// ProfileIcon that previously stood in for it there.
export function FriendsIcon({ color = '#d4785a', size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <g transform="translate(-3,-2) scale(0.62)">
        <path d={PROFILE_PATH} fill={color} />
      </g>
      <g transform="translate(13,8) scale(0.72)">
        <path d={PROFILE_PATH} fill={color} />
      </g>
    </svg>
  )
}

// Shared icon container (shared icon spec): rounded box, radius 6, salmon
// stroke, transparent fill, salmon icon inside. Used for the add-person
// icon and every standalone plus/X next to a username, across every
// feature that follows this spec. Border width/pattern copied verbatim
// from the "Create New List" plus-icon box in SaveToListModal.jsx.
export function IconBox({ onClick, size = 34, children, ...rest }) {
  return (
    <div
      {...rest}
      onClick={onClick}
      style={{ width: size, height: size, borderRadius: 6, border: '1.5px solid #d4785a', background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: onClick ? 'pointer' : 'default', flexShrink: 0 }}
    >
      {children}
    </div>
  )
}

export function SearchIcon({ color = '#d4785a', size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none">
      <circle cx="6" cy="6" r="4" stroke={color} strokeWidth="1.2" />
      <line x1="9.5" y1="9.5" x2="13" y2="13" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

export function ArrowIcon({ color = '#f5ede0', size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="none">
      <path d="M2 6h8M6.5 2.5L10 6l-3.5 3.5" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function BackIcon({ color = '#fff' }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
      <path d="M8 2L4 6L8 10" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function ShareIcon({ color = '#6a6c7a' }) {
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
      <path d="M7 1V9" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
      <path d="M4 4L7 1L10 4" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 8V12C2 12.6 2.4 13 3 13H11C11.6 13 12 12.6 12 12V8" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

// Verbatim copy of the gear glyph already inline in ProfileView.jsx's own
// Settings button (~line 745-748), extracted so other screens (the
// individual trick list page) can reuse the same icon.
export function SettingsIcon({ color = '#d4785a', size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="3" stroke={color} strokeWidth="1.8" />
      <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1.08-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// New glyph (door + outward arrow) — no existing "leave/exit" icon in this
// file to reuse. Same simple-line-icon weight (~1.4 stroke) as ShareIcon/
// PencilIcon above.
export function LeaveIcon({ color = '#d4785a', size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none">
      <path d="M6 1H2.5C2.22 1 2 1.22 2 1.5V12.5C2 12.78 2.22 13 2.5 13H6" stroke={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.5 4.5L12 7L8.5 9.5" stroke={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <line x1="11.7" y1="7" x2="5" y2="7" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

export function CloseIcon({ color = '#fff' }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
      <line x1="2" y1="2" x2="10" y2="10" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
      <line x1="10" y1="2" x2="2" y2="10" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

export function PlusIcon({ color = '#fff' }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <line x1="8" y1="3" x2="8" y2="13" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      <line x1="3" y1="8" x2="13" y2="8" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

export function LocationIcon({ color = '#6a6c7a' }) {
  return (
    <svg width="20" height="22" viewBox="-1.5 -1.5 23 27" fill="none">
      <path
        d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z"
        stroke={color} strokeWidth="1.4" fill="none"
      />
      <circle cx="10" cy="10" r="4" stroke={color} strokeWidth="1.4" fill="none" />
    </svg>
  )
}

export function PencilIcon({ color = '#6a6c7a' }) {
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
      <path d="M9.5 2L12 4.5L5 11.5H2.5V9L9.5 2Z" stroke={color} strokeWidth="1.4" strokeLinejoin="round" fill="none" />
      <path d="M8 3.5L10.5 6" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

export function SolidPin({ color = '#d4785a', size = 32 }) {
  return (
    <svg width={size * 0.83} height={size} viewBox="0 0 20 24" fill="none">
      <path
        d="M10 0C4.5 0 0 4.5 0 10C0 13.5 2 16.5 10 24C18 16.5 20 13.5 20 10C20 4.5 15.5 0 10 0Z"
        fill={color}
      />
      <circle cx="10" cy="10" r="4" fill="#fff" />
    </svg>
  )
}

export function MultiSpotIcon({ color = '#3d6830', holeColor = '#DFEEDF' }) {
  return (
    <svg width="15" height="13" viewBox="0 0 30 26">
      <path d="M10 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7z" fill={color} opacity="0.65" />
      <path d="M19 4a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7z" fill={color} />
      <circle cx="19" cy="11" r="2.6" fill={holeColor} />
    </svg>
  )
}

export function CropIcon({ color = '#d4785a', size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 1.5V18H15"/>
      <path d="M21.5 18H22.5"/>
      <path d="M1.5 6H2.5"/>
      <path d="M9 6H18V22.5"/>
    </svg>
  )
}

export function SunIcon({ color = '#c8a020' }) {
  return (
    <svg width="13" height="13" viewBox="0 0 26 26">
      <circle cx="13" cy="13" r="5" fill={color} />
      <path d="M13 1.5v3M13 21.5v3M1.5 13h3M21.5 13h3M4.9 4.9l2.1 2.1M19 19l2.1 2.1M4.9 21.1L7 19M19 7l2.1-2.1" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

export function HomeIcon({ color = '#ffffff', size = 22, filled = false }) {
  const clipId = useId()
  // House path bounds: x=[3.5,20.5], y=[3.5,20.5]. ViewBox "2 2 20 20"
  // fits tightly with 1.5px padding — same padding as MapPinIcon uses.
  // strokeWidth 2.61 gives the same visual px weight as MapPinIcon's
  // strokeWidth 3 at its scale: 2.61*(29.88/20) ≈ 3*(29.88/23) ≈ 3.9px.
  const housePath = "M3.5 10.2 12 3.5l8.5 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-4.2v-5.6a1 1 0 0 0-1-1h-3.6a1 1 0 0 0-1 1v5.6H5A1.5 1.5 0 0 1 3.5 19z"
  return (
    <svg width={size * 0.83} height={size} viewBox="2 2 20 20" fill="none">
      {filled ? (
        <path d={housePath} fill={color} />
      ) : (
        <>
          <defs>
            <clipPath id={clipId}>
              <path d={housePath} />
            </clipPath>
          </defs>
          <path
            d={housePath}
            stroke={color}
            strokeWidth="2.61"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            clipPath={`url(#${clipId})`}
          />
        </>
      )}
    </svg>
  )
}

export function CalendarIcon({ color = '#ffffff', size = 22, filled = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      {filled ? (
        <>
          <rect x="4" y="10" width="40" height="34" rx="4" fill={color} />
          <rect x="4" y="10" width="40" height="12" rx="4" fill={color} opacity="0.7" />
          <rect x="15" y="4" width="4" height="12" rx="2" fill={color} />
          <rect x="29" y="4" width="4" height="12" rx="2" fill={color} />
        </>
      ) : (
        <>
          <rect x="4" y="10" width="40" height="34" rx="4" stroke={color} strokeWidth="3" fill="none" />
          <line x1="4" y1="22" x2="44" y2="22" stroke={color} strokeWidth="2.5" />
          <rect x="15" y="4" width="4" height="12" rx="2" stroke={color} strokeWidth="2.5" fill="none" />
          <rect x="29" y="4" width="4" height="12" rx="2" stroke={color} strokeWidth="2.5" fill="none" />
        </>
      )}
    </svg>
  )
}
