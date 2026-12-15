import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { LAYERS } from '../lib/layers'

export default function TermsOfService({ onClose }) {
  useEffect(() => {
    const prev = document.title
    document.title = 'Terms of Service — Sesh Wars'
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
          Terms of Service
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
            Terms of Service
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
            Effective December 2026
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 24 }}>
            Yeti Island Studio LLC · Colorado, USA
          </div>

          <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.7, marginBottom: 20 }}>
            Welcome to Sesh Wars. By creating an account or using this app, you agree to these Terms of Service. If you do not agree, do not use the app.
          </div>

          {[
            {
              n: '1',
              title: 'ACCEPTANCE OF TERMS',
              body: 'These Terms constitute a binding agreement between you and Yeti Island Studio LLC ("we," "us," or "Sesh Wars"). By accessing or using the Sesh Wars app, you confirm that you have read, understood, and agree to be bound by these Terms and our Privacy Policy.',
            },
            {
              n: '2',
              title: 'ELIGIBILITY',
              body: 'You must be at least 13 years old to use Sesh Wars. By using the app, you represent that you meet this requirement. If you are under 18, you represent that a parent or guardian has reviewed and agreed to these Terms on your behalf.',
            },
            {
              n: '3',
              title: 'USER ACCOUNTS',
              body: null,
              bullets: [
                'You are responsible for maintaining the confidentiality of your account credentials.',
                'You are responsible for all activity that occurs under your account.',
                'You may not create accounts for others or use another person\'s account without permission.',
                'You may delete your account at any time from your profile settings.',
              ],
            },
            {
              n: '4',
              title: 'ASSUMPTION OF RISK',
              body: 'Skateboarding is inherently dangerous and can result in serious injury or death. You skate entirely at your own risk. Sesh Wars does not inspect, supervise, endorse, or guarantee the safety, condition, or legality of any spot listed in the app.',
            },
            {
              n: '5',
              title: 'SPOT LISTINGS ARE INFORMATIONAL ONLY',
              body: 'Spots are submitted by users. A spot appearing in this app is NOT permission to skate there. Many spots may be on private property or in areas where skateboarding is restricted or prohibited. You are solely responsible for determining whether you have the legal right to skate any location, and for obeying all laws, posted signs, and instructions from property owners, security, or law enforcement.',
            },
            {
              n: '6',
              title: 'PROHIBITED CONDUCT',
              body: 'You agree not to:',
              bullets: [
                'Post false, misleading, or malicious content',
                'Harass, threaten, or harm other users',
                'Upload content that infringes on third-party intellectual property rights',
                'Use the app to facilitate illegal activity',
                'Attempt to gain unauthorized access to any part of the app or its infrastructure',
                'Scrape, crawl, or systematically extract data from the app',
                'Impersonate another person or entity',
              ],
            },
            {
              n: '7',
              title: 'NO LIABILITY',
              body: 'To the fullest extent permitted by law, Sesh Wars and Yeti Island Studio LLC are not liable for any injury, death, property damage, citation, fine, arrest, trespassing claim, or other loss arising from your use of the app or from skating any spot. You agree that you, not Sesh Wars, are responsible for your own actions.',
            },
            {
              n: '8',
              title: 'USER CONTENT',
              body: 'Spots, photos, comments, trick lists, and other content are submitted by users. You retain ownership of content you post. By posting content, you grant Sesh Wars a non-exclusive, royalty-free license to display that content within the app. You are responsible for content you post and must have the rights to post it. Do not post illegal, infringing, or harmful content.',
            },
            {
              n: '9',
              title: 'INTELLECTUAL PROPERTY',
              body: 'The Sesh Wars name, logo, app design, and all original content created by Yeti Island Studio LLC are protected by intellectual property laws. You may not reproduce or distribute them without our written permission.',
            },
            {
              n: '10',
              title: 'THIRD-PARTY SERVICES',
              body: 'Sesh Wars integrates the following third-party services. Your use of these services is subject to their own terms and privacy policies:',
              bullets: [
                'Apple Sign-In: account authentication via Apple ID (apple.com)',
                'Google Sign-In: account authentication via Google (google.com)',
                'Supabase: database and authentication infrastructure (supabase.com)',
                'Mapbox: map rendering and geocoding (mapbox.com)',
                'Cloudinary: photo and media hosting (cloudinary.com)',
                'Sightengine: automated content moderation for uploaded images (sightengine.com)',
              ],
            },
            {
              n: '11',
              title: 'RESPECT PROPERTY',
              body: 'You agree not to intentionally damage property, and to leave respectfully if asked by an owner, security, or law enforcement. Spots may be removed at the request of property owners or authorities.',
            },
            {
              n: '12',
              title: 'INDEMNIFICATION',
              body: 'You agree to indemnify and hold harmless Sesh Wars and Yeti Island Studio LLC from any claims, damages, or expenses (including attorneys\' fees) arising from your use of the app, your conduct, or your violation of these Terms.',
            },
            {
              n: '13',
              title: 'GOVERNING LAW',
              body: 'These Terms are governed by the laws of the State of Colorado, USA, without regard to its conflict-of-law provisions. Any disputes shall be resolved in courts located in Colorado.',
            },
            {
              n: '14',
              title: 'PRIVACY',
              body: null,
              link: { text: 'Read our Privacy Policy →', href: '/privacy' },
            },
            {
              n: '15',
              title: 'CONTENT REMOVAL',
              body: 'We may remove any spot or content at our discretion, including at the request of property owners or authorities.',
            },
            {
              n: '16',
              title: 'CHANGES',
              body: 'We may update these Terms at any time. Continued use means you accept the updated Terms.',
            },
            {
              n: '17',
              title: 'CONTACT',
              body: 'Questions about these Terms? Contact taylor@yetiisland.studio.',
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
            <a href="/privacy" style={{ color: '#d4785a', fontWeight: 700, textDecoration: 'underline' }}>Privacy Policy</a>
            <span>.</span>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
