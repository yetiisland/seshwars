import { isPreviewOn } from '../lib/featureFlags'

export default function EventsView({ isActive }) {
  if (!isPreviewOn()) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, background: '#FDF8F0', alignItems: 'center', justifyContent: 'center', padding: '0 24px', textAlign: 'center', gap: 12 }}>
      <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
        <rect x="4" y="10" width="40" height="34" rx="4" stroke="#d4785a" strokeWidth="2.5" fill="none" />
        <line x1="4" y1="22" x2="44" y2="22" stroke="#d4785a" strokeWidth="2" />
        <rect x="15" y="4" width="4" height="12" rx="2" stroke="#d4785a" strokeWidth="2" fill="none" />
        <rect x="29" y="4" width="4" height="12" rx="2" stroke="#d4785a" strokeWidth="2" fill="none" />
      </svg>
      <div style={{ fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', letterSpacing: 0.3, textTransform: 'uppercase' }}>Events Coming Soon</div>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6, maxWidth: 260 }}>Demos, contests, and local skate nights will show up here.</div>
    </div>
  )
}
