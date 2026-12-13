export function ownerAllowed(user) {
  return Boolean(
    user?.email_confirmed_at &&
      user?.app_metadata?.role === 'admin' &&
      user.app_metadata.owner_console === true
  )
}

// Only use after getUser has verified this exact token with Auth.
export function verifiedSessionId(token, subject) {
  try {
    const raw = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const claims = JSON.parse(atob(raw.padEnd(Math.ceil(raw.length / 4) * 4, '=')))
    const id = claims.session_id
    if (claims.sub !== subject || typeof id !== 'string') return null
    return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? id : null
  } catch {
    return null
  }
}
