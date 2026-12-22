// Server only. Never forward upstream errors, credentials or account data to a buyer.
export function provider(key, request = fetch) {
  if (!key?.trim()) throw Error('not_configured')
  async function call(path, body, id) {
    const headers = { 'X-Api-Key': key.trim(), Accept: 'application/json' }
    if (body) headers['Content-Type'] = 'application/json'
    if (id) headers['Idempotency-Key'] = id
    const response = await request('https://ziokatzhub.online/api/v1' + path, {
      method: body ? 'POST' : 'GET',
      headers,
      redirect: 'error',
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(9000)
    })
    const result = await response.json()
    // Only an explicit rejection is safe to retry. Never infer failure from a timeout.
    if (
      body &&
      response.status < 500 &&
      result?.success === false &&
      ['INSUFFICIENT_BALANCE', 'INSUFFICIENT_FUNDS'].includes(result.code)
    )
      throw new InsufficientCredit()
    if (!response.ok || !result || result.success === false || result.ok === false)
      throw Error('upstream_error')
    return result.data ?? result
  }
  async function callAuth(path, body) {
    let response
    try {
      response = await request('https://ziokatzhub.online/api/v1' + path, {
        method: 'POST',
        headers: { 'X-Api-Key': key.trim(), Accept: 'application/json', 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000)
      })
    } catch (err) {
      const timedOut = err?.name === 'TimeoutError' || err?.code === 23
      const detail = timedOut ? 'timeout_60s' : 'network_' + String(err?.name ?? 'err').slice(0, 24).replace(/[^A-Za-z0-9_]/g, '')
      console.error('zio_auth', path, detail)
      throw new GoldAuthError('auth_unavailable', detail)
    }
    const result = await response.json().catch(() => null)
    if (!response.ok || !result || result.success === false || result.ok === false) {
      const mapped = mapAuthError(path, response.status, result?.code)
      if (mapped === 'auth_unavailable') {
        const safeCode = String(result?.code ?? '').slice(0, 40).replace(/[^A-Z0-9_]/gi, '')
        const detail = `http_${response.status}${safeCode ? '_' + safeCode : ''}`
        console.error('zio_auth', path, response.status, safeCode || 'UNKNOWN')
        throw new GoldAuthError(mapped, detail)
      }
      throw new GoldAuthError(mapped)
    }
    return result.data ?? result
  }
  return {
    dnsKeys: () => call('/dns/keys'),
    account: () => call('/me'),
    products: () => call('/shop/products'),
    shopBuy: (productId, customerInput) =>
      call('/shop/buy', { productId, quantity: 1, customerInput, voucherCode: '' }),
    goldPackages: () => call('/gold/packages'),
    goldLogin: (email, password) => {
      if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
          typeof password !== 'string' || !password || password.length > 256)
        throw new GoldAuthError('invalid_credentials')
      return callAuth('/gold/login', { email, password })
    },
    goldSendOtp: (sessionToken, phone) => {
      if (typeof sessionToken !== 'string' || !/^lkt_[!-~]{1,2044}$/.test(sessionToken) ||
          typeof phone !== 'string' || !/^\+?\d{8,15}$/.test(phone))
        throw new GoldAuthError('invalid_phone')
      return callAuth('/gold/verify-phone', { sessionToken, action: 'send', phone })
    },
    goldVerifyOtp: (sessionToken, phone, code) => {
      if (typeof sessionToken !== 'string' || !/^lkt_[!-~]{1,2044}$/.test(sessionToken) ||
          typeof phone !== 'string' || !/^\+?\d{8,15}$/.test(phone) ||
          typeof code !== 'string' || !/^\d{4,10}$/.test(code))
        throw new GoldAuthError('invalid_otp')
      return callAuth('/gold/verify-phone', { sessionToken, action: 'verify', phone, code })
    },
    goldBuy: (accountToken, months, id) => {
      if (typeof accountToken !== 'string' || !/^acc_[!-~]+$/.test(accountToken) ||
          ![1,2,3,6,12].includes(months) || !id) throw Error('invalid_gold_order')
      return call('/gold/buy', { accountToken, months }, id)
    },
    goldJob: (jobId) => call('/gold/jobs/' + encodeURIComponent(jobId)),
    dnsPackages: (app) => call('/dns/packages?app=' + encodeURIComponent(app)),
    dnsBuy: (app, packageId, name) => call('/dns/buy', { app, packageId, name })
  }
}

export class GoldAuthError extends Error {
  constructor(code, detail) {
    super(code)
    this.code = code
    if (detail) this.detail = detail
  }
}

function mapAuthError(path, status, code) {
  const key = String(code ?? '').toUpperCase()
  if (status === 429 || key.includes('RATE_LIMIT') || key.includes('TOO_MANY')) return 'rate_limited'
  if (key.includes('SESSION') && (key.includes('EXPIRE') || key.includes('INVALID'))) return 'auth_expired'
  if (path === '/gold/login') {
    if (status === 401 || status === 400 || key.includes('CREDENTIAL') || key.includes('PASSWORD') || key.includes('USER_NOT_FOUND'))
      return 'invalid_credentials'
  }
  if (path === '/gold/verify-phone') {
    if (status === 401 || key.includes('UNAUTHORIZED')) return 'auth_expired'
    if (key.includes('OTP') || key.includes('CODE')) return 'invalid_otp'
    if (key.includes('PHONE')) return 'invalid_phone'
  }
  return 'auth_unavailable'
}

export function normalizePhone(raw) {
  if (typeof raw !== 'string') return null
  const cleaned = raw.trim().replace(/[\s().-]+/g, '')
  if (/^0\d{8,11}$/.test(cleaned)) return cleaned
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) return cleaned
  if (/^84\d{8,10}$/.test(cleaned)) return '+' + cleaned
  return null
}

export function maskPhone(phone) {
  if (typeof phone !== 'string' || phone.length < 6) return ''
  return phone.slice(0, 2) + '•'.repeat(Math.max(3, Math.min(6, phone.length - 5))) + phone.slice(-3)
}

function safeUsername(data, fallback) {
  const raw = data?.username ?? data?.account?.username ?? data?.user?.username ?? data?.locket?.username ?? data?.handle
  if (typeof raw === 'string') {
    const clean = raw.trim().replace(/^@/, '')
    if (/^[A-Za-z0-9_.-]{1,64}$/.test(clean)) return clean
  }
  if (typeof fallback === 'string') {
    const clean = fallback.split('@')[0].trim().replace(/^@/, '').replace(/[^A-Za-z0-9_.-]+/g, '')
    if (/^[A-Za-z0-9_.-]{1,64}$/.test(clean)) return clean
  }
  return 'locket-account'
}

function safeValidUntil(data) {
  const raw = data?.expiresAt ?? data?.validUntil ?? data?.accountTokenExpiresAt ?? data?.tokenExpiresAt
  const minTime = Date.now() + 30 * 60 * 1000
  const maxTime = Date.now() + 30 * 24 * 60 * 60 * 1000
  const parsed = typeof raw === 'string' ? Date.parse(raw) : NaN
  if (Number.isFinite(parsed) && parsed > minTime) return new Date(Math.min(parsed, maxTime)).toISOString()
  return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
}

export function parseGoldToken(data, fallbackUsername) {
  const token = data?.accountToken ?? data?.account?.accountToken ?? data?.token
  if (typeof token !== 'string' || !/^acc_[!-~]{1,2044}$/.test(token)) throw new GoldAuthError('auth_unavailable')
  return {
    accountToken: token,
    username: safeUsername(data, fallbackUsername),
    validUntil: safeValidUntil(data)
  }
}

export function parseGoldLogin(data, fallbackEmail) {
  const accountToken = data?.accountToken ?? data?.account?.accountToken ?? data?.token
  const sessionToken = data?.sessionToken ?? data?.session?.token
  const needPhone = data?.needPhoneVerify === true || (!accountToken && typeof sessionToken === 'string')
  if (!needPhone && typeof accountToken === 'string' && /^acc_[!-~]{1,2044}$/.test(accountToken)) {
    return {
      needPhoneVerify: false,
      accountToken,
      username: safeUsername(data, fallbackEmail),
      validUntil: safeValidUntil(data)
    }
  }
  if (typeof sessionToken !== 'string' || !/^lkt_[!-~]{1,2044}$/.test(sessionToken)) {
    const keys = data && typeof data === 'object'
      ? Object.keys(data).slice(0, 8).map(k => k.replace(/[^a-zA-Z0-9_]/g, '')).join(',')
      : typeof data
    throw new GoldAuthError('auth_unavailable', `shape_${keys || 'empty'}`)
  }
  const phone = normalizePhone(data?.phone ?? data?.phoneNumber ?? '')
  return {
    needPhoneVerify: true,
    sessionToken,
    username: safeUsername(data, fallbackEmail),
    ...(phone ? { phoneMasked: maskPhone(phone) } : {})
  }
}

// The browser only receives a shop-local id and the public display handle.
export async function goldAccount(db, owner) {
  const { data, error } = await db.rpc('gold_account_status', { p_owner: owner })
  if (error || !data) throw Error('account_unavailable')
  if (data.state !== 'ready' || typeof data.connectionId !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.connectionId) ||
      typeof data.username !== 'string' || !/^[a-z0-9_.-]{1,64}$/i.test(data.username))
    return { state: 'unlinked' }
  return { state: 'ready', connectionId: data.connectionId, username: data.username }
}

export function goldResult(result) {
  const job = result.job ?? result
  const status = String(job.status ?? job.state ?? '').toLowerCase()
  const id = String(job.jobId ?? job.id ?? result.jobId ?? '')
  const job_id = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : null
  const state = ['success', 'succeeded', 'completed', 'done'].includes(status)
    ? 'ready'
    : ['failed', 'error', 'refunded', 'cancelled', 'canceled'].includes(status) || !job_id
      ? 'review'
      : 'pending'
  return { state, job_id }
}

export const apps = {
  all: 'Combo All-in-One',
  '50in1': '50-in-1 Apps',
  spotify: 'Spotify Premium',
  youtube: 'YouTube Premium',
  duolingo: 'Duolingo MAX',
  soundcloud: 'SoundCloud Go+',
  picsart: 'PicsArt Gold',
  camscanner: 'CamScanner',
  wink: 'Wink VIP',
  meitu: 'Meitu VIP',
  hypic: 'Hypic VIP',
  faceu: 'FaceU'
}

export function packages(data, app) {
  if (!Object.hasOwn(apps, app) || data.app !== app || data.isCtvPricing !== false) return []
  return data.packages
    .filter((p) => /^[a-z0-9_-]{1,40}$/i.test(p.id) && validPrice(p.priceVnd))
    .map((p) => ({
      product: app,
      kind: 'dns',
      title: apps[app],
      package: p.id,
      label: p.label,
      amount: p.priceVnd
    }))
}

const validPrice = (x) => Number.isSafeInteger(x) && x >= 2000 && x <= 100000000
export function products(data) {
  return data.products
    .filter(
      (p) =>
        p.stockCount > 0 &&
        validPrice(p.priceVnd) &&
        typeof p.name === 'string' &&
        !/locket|mod\b/i.test(p.name) &&
        /^[\w-]{1,100}$/.test(String(p.id))
    )
    .map((p) => ({
      product: String(p.id),
      kind: 'shop',
      title: p.name,
      label: '1 sản phẩm',
      amount: p.priceVnd
    }))
}

export function delivery(data, kind) {
  if (kind === 'shop') {
    const items = data.order?.deliveredItems
    if (!Array.isArray(items) || !items.length || !items.every((i) => typeof i === 'string' && i.length))
      throw Error('delivery')
    return { items }
  }
  const key = data.key ?? data
  const result = {}
  for (const field of ['safariQuickInstall', 'dohUrl']) {
    const value = key.links?.[field] ?? data.links?.[field] ?? key[field] ?? data[field]
    if (typeof value !== 'string') continue
    const u = new URL(value)
    if (
      u.protocol === 'https:' &&
      ['ziokatzhub.online', 'dns.ziokatzhub.online', 'www.ziokatzhub.online'].includes(u.host) &&
      !u.username &&
      !u.password
    )
      result[field] = u.href
  }
  if (!Object.keys(result).length) throw Error('delivery')
  return result
}

export class InsufficientCredit extends Error {}

// Checkout validates the offer independently of the supplier wallet.
export async function supplierCost(api, item) {
  const catalog =
    item.kind === 'dns'
      ? await api.dnsPackages(item.product)
      : item.kind === 'gold'
        ? await api.goldPackages()
        : await api.products()
  let offer
  if (item.kind === 'dns' && catalog.app === item.product)
    offer = catalog.packages.find((p) => p.id === item.package)
  if (item.kind === 'gold' && catalog.enabled)
    offer = catalog.packages.find((p) => 'gold-' + p.months === item.product)
  if (item.kind === 'shop')
    offer = catalog.products.find((p) => String(p.id) === item.product && p.stockCount > 0)
  return validPrice(offer?.priceVnd) && offer.priceVnd <= item.amount ? offer.priceVnd : null
}

export async function canSupply(api, item) {
  return (await supplierCost(api, item)) !== null
}
