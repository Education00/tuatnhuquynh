const origin = 'https://manhlocket.click'
export const modPlans = new Map([
  ['month', { price: 10000, cost: 5000, previousCost: 6000, months: 1 }],
  ['quarter', { price: 25000, cost: 15000, previousCost: 18000, months: 3 }],
  ['halfYear', { price: 45000, cost: 30000, previousCost: 36000, months: 6 }],
  ['year', { price: 65000, cost: 45000, previousCost: 59000, months: 12 }],
  ['lifetime', { price: 99000, cost: 55000, previousCost: 66000, package: 'lifetime' }]
])

export function providerKey() {
  const key = Deno.env.get('LOCKET_MOD_PROVIDER_API_KEY')?.trim()
  return key && /^[!-~]{1,1024}$/.test(key) ? key : null
}

export function modKey() {
  return Deno.env.get('LOCKET_MOD_AUTO_ACTIVATE') === 'false' ? null : providerKey()
}

export function normalizeTarget(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) throw Error('invalid_handle')
  const value = raw.trim().replace(/^@/, '')
  if (/^[a-z0-9_.-]{1,64}$/i.test(value)) return '@' + value
  const match = value.match(/^(?:https:\/\/)?(?:www\.)?locket\.cam\/(?:share\/)?@?([a-z0-9_.-]{1,64})\/?(?:[?#].*)?$/i)
  if (match) return '@' + match[1]
  const invite = value.match(/^(?:https:\/\/)?locket\.page\.link\/([a-z0-9]+)(?:[?#].*)?$/i)
  if (invite) return 'https://locket.page.link/' + invite[1]
  throw Error('invalid_handle')
}

async function request(path, key, body, send) {
  if (!key) throw Error('not_configured')
  const response = await send(origin + '/api/v1/ctv/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': key, Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error', cache: 'no-store', credentials: 'omit',
    signal: AbortSignal.timeout(body && path !== 'lookup' ? 10000 : 5000)
  })
  if (!response.ok && path !== 'trial' && path !== 'activate') throw Error('provider_error')
  const json = await response.json()
  // Credit can change between /me and /activate. Only accept an explicit
  // refusal with no receipt fields. Ambiguous responses go through recovery.
  if (path === 'activate' && [200, 400, 402, 409, 422].includes(response.status) &&
      json?.success === false && ['INSUFFICIENT_BALANCE', 'INSUFFICIENT_FUNDS'].includes(json.code) &&
      json.data == null && (json.message == null || typeof json.message === 'string') &&
      Object.keys(json).every(k => ['success', 'code', 'message', 'data'].includes(k)))
    throw new InsufficientModCredit()
  if (path === 'trial' && (!response.ok || json?.success === false)) {
    const result = json?.data ?? json
    // Report only status and presence of link fields, never URLs, identifiers or credentials.
    const hasLinks = Boolean(result?.dns_install_url || result?.dns_guide_url)
    throw Error('trial_rejected_' + response.status + (hasLinks ? '_with_links' : ''))
  }
  if (!response.ok || !json || json.success === false) throw Error('provider_error')
  // An activation can carry success on the envelope or the receipt itself.
  if (path === 'activate' && json.success === true && json.data && json.data.success == null)
    return { ...json.data, success: true }
  return json.data ?? json
}

export class InsufficientModCredit extends Error {}

// Never forward raw provider JSON, credentials, or private DNS links from lookup.
export async function lookupMod(value, key, send = fetch) {
  const target = normalizeTarget(value)
  const data = await request('lookup', key, { target }, send)
  const name = data.username ?? (target.startsWith('@') ? target : null)
  if (typeof name !== 'string' || !/^@?[a-z0-9_.-]{1,64}$/i.test(name) ||
      typeof data.uid !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(data.uid)) throw Error('invalid_profile')
  const username = name.replace(/^@/, '')
  if (target.startsWith('@') && target.toLowerCase() !== '@' + username.toLowerCase()) throw Error('invalid_profile')
  return {
    username, uid: data.uid,
    ...(typeof data.is_lifetime === 'boolean' ? { lifetime: data.is_lifetime } : {}),
    membership: typeof data.has_gold === 'boolean' ? (data.has_gold ? 'Gold' : 'Free') : null,
    trialEligible: typeof data.trial_eligible === 'boolean' ? data.trial_eligible : null,
    expiresAt: typeof data.expires_at === 'string' && Number.isFinite(Date.parse(data.expires_at)) ? data.expires_at : null
  }
}

const integer = value => (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) &&
  Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null

export async function accountMod(key, send = fetch) {
  const data = await request('me', key, null, send)
  const me = data.ctv ?? data
  return {
    balance: integer(me.balance_vnd ?? me.balance ?? me.wallet_balance ?? me.wallet?.balance),
    trials: integer(me.trial_used_today ?? me.trial_used ?? me.trial?.used_today),
    limit: integer(me.trial_daily_limit ?? me.trial_limit ?? me.trial?.daily_limit)
  }
}

async function historyRows(key, limit, send) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw Error('invalid_limit')
  const data = await request('history?limit=' + limit, key, null, send)
  const rows = data.history ?? data.items ?? data.orders ?? data
  if (!Array.isArray(rows)) throw Error('invalid_history')
  return rows.slice(0, limit)
}

// Match older trials to the same display reference as owner_admin_op. Never
// send raw provider IDs, DNS links or any other receipt data to the browser.
export async function trialHandles(key, trials, send = fetch) {
  const missing = new Set(trials.filter(t => !t.locket_handle).map(t => t.order_code))
  if (!missing.size) return {}
  const handles = new Map()
  for (const row of await historyRows(key, 200, send)) {
    if (!(row.is_trial === true || (row.is_trial == null && integer(row.cost_vnd) === 0)) ||
        typeof row.uid !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(row.uid) ||
        typeof row.username !== 'string' || !/^@?[a-z0-9_.-]{1,64}$/i.test(row.username)) continue
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(row.uid))
    const ref = 'TR-' + Array.from(new Uint8Array(hash, 0, 6), b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
    if (!missing.has(ref)) continue
    const handle = row.username.replace(/^@/, '')
    if (!handles.has(ref)) handles.set(ref, handle)
    else if (handles.get(ref) !== handle) handles.set(ref, null)
  }
  return Object.fromEntries([...handles].filter(([, handle]) => handle))
}

// Some paid responses and the CTV ledger use amount_vnd instead of cost_vnd.
function charge(data) {
  const cost = integer(data.cost_vnd ?? data.amount_vnd)
  return data.amount_vnd != null && cost !== integer(data.amount_vnd) ? null : cost
}

// Keep historical tariffs recognizable when validating a receipt or recovering
// DNS, without using them as the minimum balance for new orders.
function validPaidCharge(cost, plan) {
  return cost === plan.cost || cost === plan.previousCost
}

export async function historyMod(key, limit = 50, send = fetch) {
  return (await historyRows(key, limit, send)).map(row => ({
    username: typeof row.username === 'string' && /^@?[a-z0-9_.-]{1,64}$/i.test(row.username) ? row.username : null,
    plan: typeof row.package_name === 'string' ? row.package_name.slice(0, 100) : null,
    cost: charge(row), status: typeof row.status === 'string' ? row.status.slice(0, 40) : null,
    created: typeof (row.activated_at ?? row.created_at) === 'string' ? (row.activated_at ?? row.created_at).slice(0, 40) : null
  }))
}

export async function issueMod(profile, planId, key, send = fetch, note = '') {
  const trial = planId === 'trial'
  const plan = modPlans.get(planId)
  if (!trial && !plan) throw Error('invalid_plan')
  const target = normalizeTarget(profile.username)
  const body = { target }
  if (!trial) {
    if (plan.months) body.months = plan.months
    else body.package = plan.package
  }
  if (note) body.note = note.slice(0, 120)
  const data = await request(trial ? 'trial' : 'activate', key, body, send)
  const cost = charge(data)
  if (data.success !== true || data.is_trial !== trial || typeof data.username !== 'string' ||
      normalizeTarget(data.username).toLowerCase() !== target.toLowerCase() || data.uid !== profile.uid ||
      (trial ? cost !== 0 : !validPaidCharge(cost, plan)) ||
      (!trial && data.months != null && plan.months && integer(data.months) !== plan.months) ||
      (!trial && data.is_lifetime != null && data.is_lifetime !== (plan.package === 'lifetime')))
    throw Error('unexpected_activation')
  return dnsLinks(data, key)
}

function dnsLinks(data, key) {
  const links = {}
  for (const field of ['dns_guide_url', 'dns_install_url', 'cert_url']) {
    // A malformed optional certificate must not discard a valid DNS link.
    if (typeof data[field] !== 'string' || !URL.canParse(data[field])) continue
    const url = new URL(data[field])
    if (url.origin === origin && !url.username && !url.password && !url.href.includes(key)) links[field] = url.href
  }
  if (!links.dns_guide_url && !links.dns_install_url) throw Error('missing_links')
  return links
}

// Called only after the private receipt and the active UID have both been checked.
export async function recoverMod(profile, key, send = fetch, latestEnd = Infinity) {
  const target = normalizeTarget(profile.username)
  const data = await request('lookup', key, { target }, send)
  if (data.uid !== profile.uid || data.has_gold !== true || !(Date.parse(data.expires_at) > Date.now()))
    throw Error('inactive_profile')
  if (Date.parse(data.expires_at) > latestEnd) throw Error('trial_mismatch')
  return dnsLinks(data, key)
}

// Only restore a missing receipt for the same activation. A current Gold
// subscription on its own does not identify which purchase funded it.
export async function paidModLinks(order, key, send = fetch) {
  const plan = modPlans.get(order.plan)
  const start = Date.parse(order.mod_started_at)
  if (!plan || !Number.isSafeInteger(order.order_code) || !Number.isFinite(start))
    throw Error('invalid_order')
  const lifetime = plan.package === 'lifetime'
  const history = await historyRows(key, 50, send)
  const matches = history.filter(r => r.note === 'Don #' + order.order_code)
  if (matches.length !== 1) throw Error('ambiguous_history')
  const row = matches[0]
  const target = normalizeTarget(order.locket_handle)
  const at = Date.parse(row.activated_at)
  const expires = Date.parse(row.expires_at)
  const cost = charge(row)
  // No expiry exists to disambiguate perpetual subscriptions. Require explicit
  // lifetime evidence and reject any later or ambiguous activation for that UID.
  const termMatches = lifetime
    ? row.is_lifetime === true && (row.expires_at == null || expires > Date.now()) &&
      !history.some(other => other !== row && other.uid === order.mod_uid &&
        !(Date.parse(other.activated_at) < at))
    : row.is_lifetime === false && integer(row.months) === plan.months && expires > Date.now()
  if (!termMatches || row.uid !== order.mod_uid || typeof row.username !== 'string' ||
      normalizeTarget(row.username).toLowerCase() !== target.toLowerCase() ||
      row.is_trial === true || row.success === false ||
      !validPaidCharge(cost, plan) || !Number.isFinite(at) || Math.abs(at - start) > 60000 ||
      (row.status != null && !['active','success','completed'].includes(row.status)))
    throw Error('history_mismatch')
  const data = await request('lookup', key, { target }, send)
  const sameTerm = lifetime
    ? (data.is_lifetime === true || (data.is_lifetime == null && data.expires_at === null)) &&
      (row.expires_at == null ? data.expires_at == null : Date.parse(data.expires_at) === expires)
    : data.is_lifetime !== true && Date.parse(data.expires_at) === expires
  if (!sameTerm || data.uid !== order.mod_uid || data.has_gold !== true ||
      (data.username != null && normalizeTarget(data.username).toLowerCase() !== target.toLowerCase()))
    throw Error('profile_mismatch')
  return dnsLinks(data, key)
}
