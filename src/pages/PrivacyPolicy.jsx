import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { LAYERS } from '../lib/layers'

export default function PrivacyPolicy({ onClose }) {
  useEffect(() => {
    const prev = document.title
    document.title = 'Privacy Policy — Sesh Wars'
    return () => { document.title = prev }
  }, [])

  return createPortal(
    <div className="desktop-page-root" style={{ position: 'fixed', inset: 0, background: '#FDF8F0', zIndex: LAYERS.CONFIRM, display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '14px 16px 14px', paddingTop: 'calc(env(safe-area-inset-top) + 16px)',
        background: '#FDF8F0', borderBottom: '1px solid #E8DDD0', flexShrink: 0,
      }}>
        <div
          onClick={onClose}
          style={{ width: 36, height: 36, borderRadius: 6, background: '#d4785a', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M8 2L4 6L8 10" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div style={{ fontSize: 13, fontWeight: 900, color: 'var(--text-primary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>
          Privacy Policy
        </div>
        <div style={{ width: 36 }} />
      </div>

      {/* Scrollable content */}
      <div className="scroll-area" style={{ padding: '24px 20px', paddingBottom: 'calc(env(safe-area-inset-bottom) + 60px)' }}>
        <div style={{ maxWidth: 480, margin: '0 auto' }}>
          <div style={{ fontSize: 18, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
            Sesh Wars
          </div>
          <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 1.5, marginBottom: 4 }}>
            Privacy Policy
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 24 }}>
            Effective December 2026
          </div>

          <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.7, marginBottom: 20 }}>
            This Privacy Policy describes what data Sesh Wars collects, how it is used, and your choices regarding your information.
          </div>

          {[
            {
              n: '1',
              title: 'WHAT WE COLLECT',
              body: null,
              bullets: [
                'Full name (first and last)',
                'Email address',
                'Username',
                'Precise device location: only when you add a spot or use nearby features. We do not track your location in the background.',
                'User-uploaded content: photos and clip links you post to the app',
                'A unique user ID to identify your account',
              ],
            },
            {
              n: '2',
              title: 'SIGN-IN WITH APPLE & GOOGLE',
              body: 'You may create or log in to your Sesh Wars account using Apple Sign-In or Google Sign-In. When you do, Apple or Google authenticates you and shares a name and email address with us. We store only what is necessary to operate your account. We do not receive your Apple or Google password. Your use of these sign-in services is also subject to Apple\'s and Google\'s own privacy policies.',
            },
            {
              n: '3',
              title: 'HOW WE USE YOUR DATA',
              body: null,
              bullets: [
                'Solely to operate Sesh Wars: creating your account, displaying spots on the map, and showing your content.',
                'We do not use your data for advertising.',
                'We do not use analytics platforms that track your behavior.',
                'We do not sell, share, or trade your personal data.',
                'We do not perform cross-app or cross-site tracking.',
              ],
            },
            {
              n: '4',
              title: 'THIRD-PARTY SERVICES',
              body: 'The following services receive only the data necessary to perform their function:',
              bullets: [
                'Apple Sign-In: account authentication via Apple ID (apple.com)',
                'Google Sign-In: account authentication via Google (google.com)',
                'Supabase: database and user authentication (supabase.com)',
                'Mapbox: map rendering and geocoding (mapbox.com)',
                'Cloudinary: photo and media hosting (cloudinary.com)',
                'Sightengine: automated content moderation for uploaded images (sightengine.com)',
              ],
            },
            {
              n: '5',
              title: 'ACCOUNT DELETION',
              body: 'You can delete your account at any time using the Delete Account option on your profile page. Deleting your account removes your personal data from our systems. Spots you added, comments you posted, ratings you left, and reports you submitted may remain visible attributed to "Anonymous."',
              link: { text: 'Full account deletion instructions →', href: '/delete-account' },
            },
            {
              n: '6',
              title: 'CHILDREN',
              body: 'Sesh Wars is not intended for children under 13. We do not knowingly collect information from children under 13.',
            },
            {
              n: '7',
              title: 'CHANGES',
              body: 'We may update this Privacy Policy. Continued use of the app means you accept the updated policy.',
            },
            {
              n: '8',
              title: 'CONTACT',
              body: 'Contact taylor@yetiisland.studio regarding any questions about our Privacy Policy.',
            },
          ].map(section => (
            <div key={section.n} style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 11, fontWeight: 900, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>
                {section.n}. {section.title}
              </div>
              {section.body && (
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.7, marginBottom: section.bullets ? 6 : 0 }}>
                  {section.body}
                </div>
              )}
              {section.bullets && (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {section.bullets.map((b, i) => (
                    <li key={i} style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.7, marginBottom: 4 }}>{b}</li>
                  ))}
                </ul>
              )}
              {section.link && (
                <a
                  href={section.link.href}
                  style={{ display: 'inline-block', marginTop: 6, fontSize: 12, fontWeight: 700, color: '#d4785a', textDecoration: 'underline' }}
                >
                  {section.link.text}
                </a>
              )}
            </div>
          ))}

          <div style={{ marginTop: 32, paddingTop: 16, borderTop: '1px solid #E8DDD0', fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            <span>Also see our </span>
            <a href="/terms" style={{ color: '#d4785a', fontWeight: 700, textDecoration: 'underline' }}>Terms of Service</a>
            <span>.</span>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
