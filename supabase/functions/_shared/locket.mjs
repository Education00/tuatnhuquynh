const base = 'https://locket.mxh1s.vn/api/v1/'
const orders = 'locket/orders'
const target = 'locket_uid plan_code voucher_code'
const routes = new Map(Object.entries({
  health: ['GET', 'health'], balance: ['GET', 'balance'], me: ['GET', 'me'],
  settings: ['PUT', 'developer/settings', 'allowed_ips callback_url'],
  reset: ['POST', 'token/reset'],
  plans: ['GET', 'locket/plans'], lookup: ['GET', 'locket/lookup', 'q', 'q'],
  voucher: ['POST', 'locket/voucher/check', 'plan_code voucher_code', 'plan_code voucher_code'],
  create: ['POST', orders, target + ' note request_id', 'locket_uid plan_code'],
  list: ['GET', orders, 'page limit status q sort'],
  renew: ['POST', orders + '/:orderCode/renew', 'plan_code voucher_code note'],
  order: ['GET', orders + '/:orderCode'],
  status: ['GET', 'locket/status/:uid'],
  profile: ['GET', orders + '/:orderCode/profile'],
  install: ['GET', orders + '/:orderCode/install'],
  mobileconfig: ['GET', orders + '/:orderCode/mobileconfig'],
  free: ['GET', 'locket/free-profile'],
  invoice: ['POST', 'locket/invoices', target + ' bank_id', 'locket_uid plan_code'],
  invoiceDetail: ['GET', 'locket/invoices/:invoiceCode'],
  banks: ['GET', 'getbanks'], deposits: ['GET', 'history/deposit']
}))

// Settings and key rotation are only available to trusted server code.
export async function ownerLocket(payload, key, send = fetch) {
  if (['settings', 'reset'].includes(payload.operation)) throw Error('restricted')
  return callLocket(payload, key, send)
}

export async function callLocket({ operation, fields = {}, requestId }, key, send = fetch) {
  const route = routes.get(operation)
  if (!route || !fields || typeof fields !== 'object' || Array.isArray(fields)) throw Error('invalid')
  const [method, template, allowed = '', required = ''] = route
  const params = new URLSearchParams()
  const path = template.replace(/:(\w+)/, (_, name) => {
    const value = fields[name]
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw Error('invalid')
    return value
  })
  for (const [name, value] of Object.entries(fields)) {
    if (template.split('/').includes(':' + name)) continue
    if (!name || !allowed.split(' ').includes(name) || typeof value !== 'string' || value.length > 1024)
      throw Error('invalid')
    if (value.trim() || operation === 'settings') params.set(name, value.trim())
  }
  if (required && required.split(' ').some(name => !params.has(name))) throw Error('invalid')
  const url = new URL(path, base)
  if (['install', 'mobileconfig', 'free'].includes(operation)) return { link: url.href }
  const headers = new Headers({ Accept: 'application/json' })
  if (operation !== 'health') {
    if (key?.trim()) headers.set('X-API-Key', key.trim())
    else if (!['plans', 'lookup'].includes(operation)) return { issue: 'missing_key' }
  }
  if (['create', 'renew'].includes(operation)) {
    if (typeof requestId !== 'string' || !/^[\w-]{8,128}$/.test(requestId)) throw Error('invalid')
    headers.set('Idempotency-Key', requestId)
    if (operation === 'create') params.set('request_id', requestId)
  }
  let body
  if (method === 'GET') url.search = params.toString()
  else if (allowed) {
    headers.set('Content-Type', 'application/json')
    body = JSON.stringify(Object.fromEntries(params))
  }
  try {
    const response = await send(url, { method, headers, body, redirect: 'error',
      cache: 'no-store', signal: AbortSignal.timeout(12000) })
    if (!response.ok) return { issue: 'provider', status: response.status }
    const result = await response.json()
    if (result?.status !== 'success') return { issue: 'unexpected' }
    if (operation === 'reset') return result
    const clean = JSON.stringify(result.data ?? result.message ?? null, (name, value) =>
      /api_?key|partner_?key|secret|token|password/i.test(name) || (key && typeof value === 'string' && value.includes(key))
        ? undefined : value)
    return { result: JSON.parse(clean ?? 'null') }
  } catch {
    return { issue: 'unknown' }
  }
}

export async function verifyLocketWebhook(raw, signature, partnerKey) {
  if (!partnerKey || !/^sha256=[a-f0-9]{64}$/.test(signature ?? '')) return false
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(partnerKey),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const bytes = Uint8Array.from(signature.slice(7).match(/../g), hex => parseInt(hex, 16))
  return crypto.subtle.verify('HMAC', key, bytes, typeof raw === 'string' ? encoder.encode(raw) : raw)
}
