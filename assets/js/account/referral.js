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
  if (!saved?.ticket) return null
  return { ticket: saved.ticket, expired: Date.now() - saved.at >= ttl }
}

// Get server time before signup. A link opened after account creation cannot backdate a visit.
export async function captureInvite(code) {
  try {
    const visit = savedVisit()
    if (visit && !visit.expired) return 'saved'
    if (!code) return visit ? 'expired' : undefined
    const short = /^[a-f0-9]{10}$/i.test(code)
    if (!short && !uuid.test(code)) return 'invalid'
    const rpc = short ? 'referral_code_visit' : 'referral_visit'
    const data = unwrap(await client.rpc(rpc, { p_code: short ? code.toUpperCase() : code })
      .abortSignal(AbortSignal.timeout(4000)))
    if (!data?.ticket) return 'invalid'
    sessionStorage.setItem(visitKey, JSON.stringify({ ticket: data.ticket, at: Date.now() }))
    return 'saved'
  } catch {
    return code ? 'unavailable' : undefined
  }
}

// A falsy result means retry later. All other outcomes allow the invite dashboard to load.
export async function bindInvite() {
  try {
    const visit = savedVisit()
    if (!visit) return 'none'
    if (visit.expired) {
      sessionStorage.removeItem(visitKey)
      return 'expired'
    }
    const data = unwrap(await client.rpc('referral_bind', {
      p_ticket: visit.ticket, p_device: deviceId()
    }).abortSignal(AbortSignal.timeout(3500)))
    if (!['bound', 'ineligible', 'expired'].includes(data?.status)) return false
    sessionStorage.removeItem(visitKey)
    return data.status
  } catch {
    // Retry on the next account visit while the signed ticket is valid.
    return false
  }
}
