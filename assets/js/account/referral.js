import { client, unwrap } from './client.js'

const deviceKey = 'ha-invite-browser'
const visitKey = 'ha-invite-visit'
const setupKey = 'ha-invite-setup'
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

function normalizeCode(raw) {
  if (typeof raw !== 'string') return null
  const code = raw.trim()
  if (/^[a-f0-9]{10}$/i.test(code)) return { short: true, value: code.toUpperCase() }
  if (uuid.test(code)) return { short: false, value: code }
  return null
}

function savedSetupCode() {
  const raw = sessionStorage.getItem(setupKey)
  const parsed = normalizeCode(raw)
  return parsed ? parsed.value : null
}

export function saveSetupInvite(code) {
  const parsed = normalizeCode(code)
  if (!parsed) return false
  sessionStorage.setItem(setupKey, parsed.value)
  return true
}

export async function checkInviteCode(code) {
  const parsed = normalizeCode(code)
  if (!parsed) return 'invalid'
  try {
    const rpc = parsed.short ? 'referral_code_visit' : 'referral_visit'
    const data = unwrap(await client.rpc(rpc, { p_code: parsed.value })
      .abortSignal(AbortSignal.timeout(4000)))
    return data?.ticket ? 'ok' : 'invalid'
  } catch {
    return 'unavailable'
  }
}

// Get server time before signup. A link opened after account creation cannot backdate a visit.
export async function captureInvite(code) {
  try {
    const visit = savedVisit()
    if (visit && !visit.expired) return 'saved'
    if (!code) return visit ? 'expired' : undefined
    const parsed = normalizeCode(code)
    if (!parsed) return 'invalid'
    const rpc = parsed.short ? 'referral_code_visit' : 'referral_visit'
    const data = unwrap(await client.rpc(rpc, { p_code: parsed.value })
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
    if (visit) {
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
    }
    const setupCode = savedSetupCode()
    if (!setupCode) return 'none'
    const data = unwrap(await client.rpc('referral_bind_setup', {
      p_code: setupCode, p_device: deviceId()
    }).abortSignal(AbortSignal.timeout(3500)))
    if (!['bound', 'ineligible', 'expired'].includes(data?.status)) return false
    sessionStorage.removeItem(setupKey)
    return data.status
  } catch {
    // Retry on the next account visit while the ticket or pending code is valid.
    return false
  }
}
