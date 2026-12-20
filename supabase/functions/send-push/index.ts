import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Environment variables to configure in Supabase dashboard before deploying:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   FCM_SERVER_KEY            — Firebase Cloud Messaging server key (for Android + iOS via FCM)
//   APNS_KEY_P8               — APNs auth key (.p8 file contents, base64 or raw PEM)
//   APNS_KEY_ID               — 10-char key ID from Apple Developer portal
//   APNS_TEAM_ID              — 10-char Apple Team ID
//   APNS_BUNDLE_ID            — com.yourteam.seshwars
//
// Called by Supabase database webhooks or other edge functions.
// Payload: { user_id: string, title: string, body: string, data?: Record<string,string> }

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const FCM_SERVER_KEY = Deno.env.get('FCM_SERVER_KEY')
const APNS_KEY_P8 = Deno.env.get('APNS_KEY_P8')
const APNS_KEY_ID = Deno.env.get('APNS_KEY_ID')
const APNS_TEAM_ID = Deno.env.get('APNS_TEAM_ID')
const APNS_BUNDLE_ID = Deno.env.get('APNS_BUNDLE_ID')

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function sendFcm(token: string, title: string, body: string, data: Record<string, string>) {
  if (!FCM_SERVER_KEY) return
  const res = await fetch('https://fcm.googleapis.com/fcm/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `key=${FCM_SERVER_KEY}`,
    },
    body: JSON.stringify({
      to: token,
      notification: { title, body },
      data,
    }),
  })
  if (!res.ok) {
    const text = await res.text()
    console.error('[send-push] FCM error:', res.status, text)
  }
}

// APNs HTTP/2 via JWT auth (stateless — no persistent connection)
async function sendApns(token: string, title: string, body: string, data: Record<string, string>) {
  if (!APNS_KEY_P8 || !APNS_KEY_ID || !APNS_TEAM_ID || !APNS_BUNDLE_ID) return

  const issuedAt = Math.floor(Date.now() / 1000)
  const header = btoa(JSON.stringify({ alg: 'ES256', kid: APNS_KEY_ID }))
  const payload = btoa(JSON.stringify({ iss: APNS_TEAM_ID, iat: issuedAt }))
  const toSign = `${header}.${payload}`

  // Import the P8 key
  const keyPem = atob(APNS_KEY_P8)
  const keyDer = pemToDer(keyPem)
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyDer,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  )
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    cryptoKey,
    new TextEncoder().encode(toSign)
  )
  const sig = btoa(String.fromCharCode(...new Uint8Array(sigBuf)))
  const jwt = `${toSign}.${sig}`

  const apnsPayload = {
    aps: { alert: { title, body }, badge: 1, sound: 'default' },
    ...data,
  }

  const url = `https://api.push.apple.com/3/device/${token}`
  const res = await fetch(url, {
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
    console.error('[send-push] APNs error:', res.status, text)
  }
}

function pemToDer(pem: string): ArrayBuffer {
  const lines = pem.split('\n').filter(l => !l.startsWith('-----'))
  const b64 = lines.join('')
  const bin = atob(b64)
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  return buf.buffer
}

async function cleanupStaleToken(userId: string, token: string) {
  await admin.from('device_tokens').delete().eq('user_id', userId).eq('token', token)
}

serve(async (req) => {
  try {
    const { user_id, title, body, data = {} } = await req.json() as {
      user_id: string
      title: string
      body: string
      data?: Record<string, string>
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

    let sent = 0
    for (const { token, platform } of tokens) {
      if (platform === 'ios') {
        await sendApns(token, title, body, data)
        sent++
      } else if (platform === 'android') {
        await sendFcm(token, title, body, data)
        sent++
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
