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
  return {
    dnsKeys: () => call('/dns/keys'),
    account: () => call('/me'),
    products: () => call('/shop/products'),
    shopBuy: (productId, customerInput) =>
      call('/shop/buy', { productId, quantity: 1, customerInput, voucherCode: '' }),
    goldPackages: () => call('/gold/packages'),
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
