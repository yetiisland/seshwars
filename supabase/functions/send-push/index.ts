import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Environment variables (configure in Supabase dashboard before deploying):
//   SUPABASE_URL                — set automatically by Supabase
//   SUPABASE_SERVICE_ROLE_KEY   — set automatically by Supabase
//   FCM_SERVICE_ACCOUNT_JSON    — Firebase service account JSON (for Android FCM HTTP v1)
//   APNS_PRIVATE_KEY            — APNs auth key (.p8 contents, raw PEM, NOT base64)
//   APNS_KEY_ID                 — 10-char key ID from Apple Developer portal
//   APNS_TEAM_ID                — 10-char Apple Team ID
//   APNS_BUNDLE_ID              — com.seshwars.app
//   APNS_PRODUCTION             — 'true' for production, 'false' for sandbox
//
// Called by: Supabase database trigger via pg_net, or directly.
// Payload: {
//   user_id: string,
//   title: string,
//   body: string,
//   data?: Record<string,string>,
//   image_url?: string,   // cover photo URL for notification thumbnail
// }

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const FCM_SERVICE_ACCOUNT_JSON = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON')
const APNS_PRIVATE_KEY = Deno.env.get('APNS_PRIVATE_KEY')
const APNS_KEY_ID = Deno.env.get('APNS_KEY_ID')
const APNS_TEAM_ID = Deno.env.get('APNS_TEAM_ID')
const APNS_BUNDLE_ID = Deno.env.get('APNS_BUNDLE_ID')
const APNS_PRODUCTION = Deno.env.get('APNS_PRODUCTION') !== 'false'

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

// ── Helpers ───────────────────────────────────────────────────────────────────

function pemToDer(pem: string): ArrayBuffer {
  const lines = pem.split('\n').filter(l => !l.startsWith('-----'))
  const b64 = lines.join('')
  const bin = atob(b64)
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  return buf.buffer
}

function base64url(input: ArrayBuffer | string): string {
  let b64: string
  if (typeof input === 'string') {
    b64 = btoa(input)
  } else {
    b64 = btoa(String.fromCharCode(...new Uint8Array(input)))
  }
  return b64.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

// ── FCM HTTP v1 ───────────────────────────────────────────────────────────────

let _fcmAccessToken: string | null = null
let _fcmTokenExpiry = 0

async function getFcmAccessToken(serviceAccount: Record<string, string>): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (_fcmAccessToken && now < _fcmTokenExpiry - 60) return _fcmAccessToken

  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64url(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }))
  const toSign = `${header}.${claims}`

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(serviceAccount.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(toSign))
  const jwt = `${toSign}.${base64url(sig)}`

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  })
  if (!res.ok) throw new Error(`OAuth token exchange failed: ${res.status} ${await res.text()}`)
  const { access_token, expires_in } = await res.json()
  _fcmAccessToken = access_token
  _fcmTokenExpiry = now + (expires_in ?? 3600)
  return access_token
}

async function sendFcm(
  token: string,
  title: string,
  body: string,
  data: Record<string, string>,
  imageUrl?: string,
): Promise<'ok' | 'stale' | 'error'> {
  if (!FCM_SERVICE_ACCOUNT_JSON) return 'error'
  try {
    const sa = JSON.parse(FCM_SERVICE_ACCOUNT_JSON)
    const accessToken = await getFcmAccessToken(sa)
    const message: Record<string, unknown> = {
      token,
      notification: { title, body, ...(imageUrl ? { image: imageUrl } : {}) },
      data,
      android: {
        notification: {
          channel_id: 'seshwars',
          icon: 'ic_stat_seshwars',
          color: '#d4785a',
          ...(imageUrl ? { image: imageUrl } : {}),
        },
      },
    }
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ message }),
      },
    )
    if (!res.ok) {
      const text = await res.text()
      if (
        text.includes('UNREGISTERED') ||
        text.includes('NOT_FOUND') ||
        res.status === 404
      ) return 'stale'
      console.error('[send-push] FCM v1 error:', res.status, text)
      return 'error'
    }
    return 'ok'
  } catch (err) {
    console.error('[send-push] FCM v1 threw:', err)
    return 'error'
  }
}

// ── APNs HTTP/2 via JWT auth ──────────────────────────────────────────────────

async function sendApns(
  token: string,
  title: string,
  body: string,
  data: Record<string, string>,
  imageUrl?: string,
): Promise<'ok' | 'stale' | 'error'> {
  if (!APNS_PRIVATE_KEY || !APNS_KEY_ID || !APNS_TEAM_ID || !APNS_BUNDLE_ID) return 'error'

  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: APNS_KEY_ID }))
  const claims = base64url(JSON.stringify({ iss: APNS_TEAM_ID, iat: now }))
  const toSign = `${header}.${claims}`

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(APNS_PRIVATE_KEY),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(toSign))
  const jwt = `${toSign}.${base64url(sig)}`

  const apnsPayload: Record<string, unknown> = {
    aps: {
      alert: { title, body },
      badge: 1,
      sound: 'default',
      ...(imageUrl ? { 'mutable-content': 1 } : {}),
    },
    ...data,
    ...(imageUrl ? { imageUrl } : {}),
  }

  const host = APNS_PRODUCTION
    ? 'api.push.apple.com'
    : 'api.sandbox.push.apple.com'

  try {
    const res = await fetch(`https://${host}/3/device/${token}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${jwt}`,
        'apns-topic': APNS_BUNDLE_ID,
        'apns-push-type': 'alert',
      },
      body: JSON.stringify(apnsPayload),
    })
    if (!res.ok) {
      const text = await res.text()
      if (text.includes('BadDeviceToken') || text.includes('Unregistered') || res.status === 410) {
        return 'stale'
      }
      console.error('[send-push] APNs error:', res.status, text)
      return 'error'
    }
    return 'ok'
  } catch (err) {
    console.error('[send-push] APNs threw:', err)
    return 'error'
  }
}

// ── Stale token cleanup ───────────────────────────────────────────────────────

async function removeStaleToken(userId: string, token: string) {
  const { error } = await admin.from('device_tokens').delete()
    .eq('user_id', userId).eq('token', token)
  if (error) console.error('[send-push] stale token removal failed:', error)
}

// ── Main handler ──────────────────────────────────────────────────────────────

serve(async (req) => {
  try {
    const { user_id, title, body, data = {}, image_url } = await req.json() as {
      user_id: string
      title: string
      body: string
      data?: Record<string, string>
      image_url?: string
    }

    if (!user_id || !title || !body) {
      return new Response('Missing user_id, title, or body', { status: 400 })
    }

    const { data: tokens, error } = await admin
      .from('device_tokens')
      .select('token, platform')
      .eq('user_id', user_id)

    if (error) {
      console.error('[send-push] token fetch error:', error)
      return new Response('Error fetching tokens', { status: 500 })
    }

    if (!tokens?.length) {
      return new Response(JSON.stringify({ sent: 0 }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    // Stringify all data values for FCM/APNs compatibility
    const safeData: Record<string, string> = {}
    for (const [k, v] of Object.entries(data)) safeData[k] = String(v)

    let sent = 0
    for (const { token, platform } of tokens) {
      let result: 'ok' | 'stale' | 'error' = 'error'
      if (platform === 'ios') {
        result = await sendApns(token, title, body, safeData, image_url)
        if (result !== 'error') sent++
      } else if (platform === 'android') {
        result = await sendFcm(token, title, body, safeData, image_url)
        if (result !== 'error') sent++
      }
      if (result === 'stale') {
        await removeStaleToken(user_id, token)
      }
    }

    return new Response(JSON.stringify({ sent }), {
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('[send-push] unexpected error:', err)
    return new Response('Internal error', { status: 500 })
  }
})
