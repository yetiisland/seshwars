import { Capacitor } from '@capacitor/core'
import { supabase } from './supabase'
import { isPreviewOn } from './featureFlags'

// Registers the device push token with Supabase after a successful login.
// No-op in browser/web environments (Capacitor native only).
// Only runs when isPreviewOn() is true.
export async function registerPushToken(userId) {
  if (!isPreviewOn()) return
  if (!userId) return
  if (!Capacitor.isNativePlatform()) return

  let PushNotifications
  try {
    const mod = await import('@capacitor/push-notifications')
    PushNotifications = mod.PushNotifications
  } catch {
    return
  }

  const { receive: permStatus } = await PushNotifications.checkPermissions()
  let finalStatus = permStatus
  if (permStatus === 'prompt' || permStatus === 'prompt-with-rationale') {
    const { receive } = await PushNotifications.requestPermissions()
    finalStatus = receive
  }
  if (finalStatus !== 'granted') return

  await PushNotifications.register()

  PushNotifications.addListener('registration', async ({ value: token }) => {
    const platform = Capacitor.getPlatform()
    const { data, error } = await supabase
      .from('device_tokens')
      .upsert({ user_id: userId, token, platform }, { onConflict: 'user_id,token' })
      .select()
      .single()
    if (error || !data) {
      if (error?.code !== '42P01' && !error?.message?.includes('does not exist')) {
        console.error('[pushTokens] upsert failed:', error)
      }
    }
  })

  PushNotifications.addListener('registrationError', (err) => {
    console.error('[pushTokens] registration error:', err)
  })
}
