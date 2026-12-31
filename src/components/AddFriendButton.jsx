import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { isPreviewOn } from '../lib/featureFlags'

const primaryBtnStyle = { flexShrink: 0, background: '#d4785a', border: 'none', borderRadius: 6, padding: '8px 14px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5 }
const primaryBtnTextStyle = { fontSize: 11, fontWeight: 700, color: '#fff', letterSpacing: 0.5, textTransform: 'uppercase', lineHeight: 1 }

const outlineBtnStyle = { display: 'inline-flex', alignItems: 'center', gap: 5, border: '1px solid rgba(212,120,90,0.5)', borderRadius: 6, padding: '8px 14px', cursor: 'default' }
const outlineBtnTextStyle = { fontSize: 11, fontWeight: 700, color: 'var(--salmon)', letterSpacing: 0.5, textTransform: 'uppercase' }

// Copied verbatim from the existing inline error text used in
// ProfileView.jsx (auth error, delete-account error, password error).
const errorTextStyle = { fontSize: 11, color: '#e07070', fontWeight: 700 }

export default function AddFriendButton({ targetUserId, friendshipStatus, isRequester, friendshipId, onChange, labels }) {
  const [status, setStatus] = useState(friendshipStatus)
  const [requester, setRequester] = useState(isRequester)
  const [fid, setFid] = useState(friendshipId)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setStatus(friendshipStatus)
    setRequester(isRequester)
    setFid(friendshipId)
  }, [friendshipStatus, isRequester, friendshipId])

  if (status === 'blocked') return null

  const handleAdd = async () => {
    setLoading(true)
    setError('')
    const { data: { user: cu }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !cu) {
      setLoading(false)
      setError('Could not send request')
      return
    }
    const { data, error: err } = await supabase
      .from('friendships')
      .insert({ requester_id: cu.id, addressee_id: targetUserId, status: 'pending' })
      .select()
      .single()
    setLoading(false)
    if (err || !data) {
      setError('Could not send request')
      return
    }
    setStatus(data.status)
    setRequester(true)
    setFid(data.id)
    onChange?.(data.status, data)
    window.dispatchEvent(new Event('seshwars:friends-changed'))
  }

  const handleAccept = async () => {
    setLoading(true)
    setError('')
    let rowId = fid
    // search_profiles results carry friendship_status/is_requester but no
    // friendship_id — look the row up the same way the notification card
    // does (requester_id/addressee_id/status) when it wasn't passed in.
    if (!rowId) {
      const { data: { user: cu }, error: authErr } = await supabase.auth.getUser()
      if (authErr || !cu) {
        setLoading(false)
        setError('Could not accept request')
        return
      }
      const { data: row } = await supabase
        .from('friendships')
        .select('id')
        .eq('requester_id', targetUserId)
        .eq('addressee_id', cu.id)
        .eq('status', 'pending')
        .maybeSingle()
      rowId = row?.id
    }
    if (!rowId) {
      setLoading(false)
      setError('Could not accept request')
      return
    }
    const { data, error: err } = await supabase
      .from('friendships')
      .update({ status: 'accepted', responded_at: new Date().toISOString() })
      .eq('id', rowId)
      .select()
      .single()
    setLoading(false)
    if (err || !data) {
      setError('Could not accept request')
      return
    }
    setStatus(data.status)
    setFid(data.id)
    onChange?.(data.status, data)
    window.dispatchEvent(new Event('seshwars:friends-changed'))
  }

  const L = { add: labels?.add || 'ADD', pending: labels?.pending || 'REQUESTED', accept: labels?.accept || 'ACCEPT', accepted: labels?.accepted || 'FRIENDS' }

  let label, onClick, disabled, filled
  if (status === null || status === undefined) {
    label = L.add
    onClick = handleAdd
    disabled = loading
    filled = true
  } else if (status === 'pending' && requester) {
    label = L.pending
    onClick = undefined
    disabled = true
    filled = false
  } else if (status === 'pending' && !requester) {
    label = L.accept
    onClick = handleAccept
    disabled = loading
    filled = true
  } else if (status === 'accepted') {
    label = L.accepted
    onClick = undefined
    disabled = true
    filled = false
  } else {
    return null
  }

  const showPlus = filled && (status === null || status === undefined || (status === 'pending' && !requester))
  const showCheck = status === 'accepted'

  if (isPreviewOn()) {
    const ic = filled ? '#fff' : 'var(--salmon)'
    return (
      <div>
        <div
          onClick={disabled ? undefined : onClick}
          style={filled
            ? { ...primaryBtnStyle, opacity: disabled ? 0.6 : 1 }
            : outlineBtnStyle}
        >
          <svg width="13" height="13" viewBox="0 0 14 14" fill="none" style={{ flexShrink: 0 }}>
            <circle cx="7" cy="4.5" r="2.5" stroke={ic} strokeWidth="1.4" />
            <path d="M2 13c0-2.76 2.24-5 5-5s5 2.24 5 5" stroke={ic} strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <span style={filled ? primaryBtnTextStyle : outlineBtnTextStyle}>{label}</span>
          {showPlus && (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0 }}>
              <line x1="6" y1="2" x2="6" y2="10" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
              <line x1="2" y1="6" x2="10" y2="6" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
            </svg>
          )}
          {showCheck && (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0 }}>
              <path d="M2 6L5 9L10 3" stroke="var(--salmon)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </div>
        {error && <div style={errorTextStyle}>{error}</div>}
      </div>
    )
  }

  return (
    <div>
      <div
        onClick={disabled ? undefined : onClick}
        style={filled
          ? { ...primaryBtnStyle, opacity: disabled ? 0.6 : 1 }
          : outlineBtnStyle}
      >
        {showPlus && (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0 }}>
            <line x1="6" y1="2" x2="6" y2="10" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
            <line x1="2" y1="6" x2="10" y2="6" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
          </svg>
        )}
        <span style={filled ? primaryBtnTextStyle : outlineBtnTextStyle}>
          {label}
        </span>
        {showCheck && (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0 }}>
            <path d="M2 6L5 9L10 3" stroke="var(--salmon)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
      {error && <div style={errorTextStyle}>{error}</div>}
    </div>
  )
}
