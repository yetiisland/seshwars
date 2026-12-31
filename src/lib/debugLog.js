import { supabase } from './supabase'

const SESSION_ID = Math.random().toString(36).slice(2)

export async function dbg(event, detail = {}) {
  try {
    const { data: { user } } = await supabase.auth.getUser()
    await supabase.from('client_debug_logs').insert({
      user_id: user?.id ?? null,
      session_id: SESSION_ID,
      event,
      detail,
      user_agent: navigator.userAgent,
    })
  } catch {
    // never throw, never block UI
  }
}
