import { client, unwrap } from './client.js'

const deviceKey = 'ha-invite-browser'
const visitKey = 'ha-invite-visit'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const ttl = 24 * 60 * 60 * 1000

// A random first-party browser ID is a secondary signal, never proof of identity.
export function deviceId() {
  let id = localStorage.getItem(deviceKey)
  if (!uuid.test(id || '')) {
    id = crypto.randomUUID()
    localStorage.setItem(deviceKey, id)
  }
  return id
}

function savedVisit() {
  const saved = JSON.parse(sessionStorage.getItem(visitKey))
  if (saved?.ticket && Date.now() - saved.at < ttl) return saved
  if (saved) sessionStorage.removeItem(visitKey)
  return null
}

// Get server time before signup. A link opened after account creation cannot backdate a visit.
export async function captureInvite(code) {
  if (!uuid.test(code || '')) return
  try {
    if (savedVisit()) return true
    const data = unwrap(await client.rpc('referral_visit', { p_code: code }).abortSignal(AbortSignal.timeout(4000)))
    if (data?.ticket) {
      sessionStorage.setItem(visitKey, JSON.stringify({ ticket: data.ticket, at: Date.now() }))
      return true
    }
  } catch {
    // A referral service failure must never prevent authentication or purchasing.
  }
  return false
}

export async function bindInvite() {
  try {
    const visit = savedVisit()
    if (!visit) return true
    const data = unwrap(await client.rpc('referral_bind', {
      p_ticket: visit.ticket, p_device: deviceId()
    }).abortSignal(AbortSignal.timeout(3500)))
    if (!['bound', 'ineligible', 'expired'].includes(data?.status)) return false
    sessionStorage.removeItem(visitKey)
    return true
  } catch {
    // Retry on the next account visit while the signed ticket is valid.
    return false
  }
}
