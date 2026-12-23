import { readStorage, removeStorage, withTimeout, writeStorage } from '../compat.js'
import { client, unwrap } from './client.js'

const deviceKey = 'ha-invite-browser'
const visitKey = 'ha-invite-visit'
const setupKey = 'ha-invite-setup'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const ttl = 24 * 60 * 60 * 1000

export function deviceId() {
  let id = readStorage('local', deviceKey)
  if (!uuid.test(id || '')) {
    id = crypto.randomUUID()
    writeStorage('local', deviceKey, id)
  }
  return id
}

function savedVisit() {
  let saved
  try {
    saved = JSON.parse(readStorage('session', visitKey))
  } catch {
    return null
  }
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
  const raw = readStorage('session', setupKey)
  const parsed = normalizeCode(raw)
  return parsed ? parsed.value : null
}

export function saveSetupInvite(code) {
  const parsed = normalizeCode(code)
  if (!parsed) return false
  writeStorage('session', setupKey, parsed.value)
  return true
}

export async function checkInviteCode(code) {
  const parsed = normalizeCode(code)
  if (!parsed) return 'invalid'
  try {
    const rpc = parsed.short ? 'referral_code_visit' : 'referral_visit'
    const data = unwrap(await withTimeout(4000, signal =>
      client.rpc(rpc, { p_code: parsed.value }).abortSignal(signal)
    ))
    return data?.ticket ? 'ok' : 'invalid'
  } catch {
    return 'unavailable'
  }
}

export async function captureInvite(code) {
  try {
    const visit = savedVisit()
    if (visit && !visit.expired) return 'saved'
    if (!code) return visit ? 'expired' : undefined
    const parsed = normalizeCode(code)
    if (!parsed) return 'invalid'
    const rpc = parsed.short ? 'referral_code_visit' : 'referral_visit'
    const data = unwrap(await withTimeout(4000, signal =>
      client.rpc(rpc, { p_code: parsed.value }).abortSignal(signal)
    ))
    if (!data?.ticket) return 'invalid'
    writeStorage('session', visitKey, JSON.stringify({ ticket: data.ticket, at: Date.now() }))
    return 'saved'
  } catch {
    return code ? 'unavailable' : undefined
  }
}

export async function bindInvite() {
  try {
    const visit = savedVisit()
    if (visit) {
      if (visit.expired) {
        removeStorage('session', visitKey)
        return 'expired'
      }
      const data = unwrap(await withTimeout(3500, signal =>
        client.rpc('referral_bind', {
          p_ticket: visit.ticket, p_device: deviceId()
        }).abortSignal(signal)
      ))
      if (!['bound', 'ineligible', 'expired'].includes(data?.status)) return false
      removeStorage('session', visitKey)
      return data.status
    }
    const setupCode = savedSetupCode()
    if (!setupCode) return 'none'
    const data = unwrap(await withTimeout(3500, signal =>
      client.rpc('referral_bind_setup', {
        p_code: setupCode, p_device: deviceId()
      }).abortSignal(signal)
    ))
    if (!['bound', 'ineligible', 'expired'].includes(data?.status)) return false
    removeStorage('session', setupKey)
    return data.status
  } catch {
    return false
  }
}
