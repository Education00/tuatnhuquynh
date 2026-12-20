import { shopRequest } from '../shop-api.js?v=triallogin1'

export const paymentOrigin = ['www.huuanh.shop', 'huuanh.shop'].includes(location.hostname)
  ? 'https://payment.huuanh.shop' : location.origin
export const checkoutTokenPattern =
  /^\/o\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/?$/i

export async function orderApi(payload) {
  const response = await shopRequest('/functions/v1/create-locket-order', payload)
  const data = await response.json()
  if (!response.ok) {
    const error = new Error('checkout')
    error.status = response.status
    error.code = data.error
    error.expiresAt = data.expiresAt
    error.providerCode = data.code
    error.retryNew = data.retryNew === true
    throw error
  }
  return data
}

export function trialSession(handle, direct, resumedReceipt) {
  const params = new URLSearchParams(direct ? location.hash.slice(1) : '')
  const receipt = params.get('receipt') || resumedReceipt
  const validToken = value => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value ?? '')
  if (params.has('receipt')) {
    params.delete('receipt')
    history.replaceState(null, '', location.pathname + location.search + '#' + params)
  }
  const storageKey = 'mod-trial:' + handle.toLowerCase()
  const deviceKey = storageKey + ':receipt'
  function savedReceipt() {
    try {
      const stored = JSON.parse(localStorage.getItem(deviceKey))
      if (validToken(stored?.token) && stored.until > Date.now()) return stored.token
      if (stored) localStorage.removeItem(deviceKey)
    } catch { /* Storage is optional. */ }
    return null
  }
  let trialToken = validToken(receipt) ? receipt : savedReceipt()
  let restoring = Boolean(trialToken)
  try {
    const previous = sessionStorage.getItem(storageKey)
    if (!trialToken && validToken(previous)) {
      trialToken = previous
      restoring = sessionStorage.getItem(storageKey + ':issued') === previous ||
        Number(sessionStorage.getItem(storageKey + ':until')) > Date.now()
    }
  } catch { /* Storage is optional. */ }
  trialToken ??= crypto.randomUUID()
  function remember(expiresAt) {
    // Only persist a verified receipt, never the DNS URL. The server rechecks it on every visit.
    const limit = Date.now() + 3 * 86400000
    const until = Math.min(Date.parse(expiresAt) || limit, limit)
    try {
      localStorage.setItem(deviceKey, JSON.stringify({ token: trialToken, until }))
    } catch { /* The current tab can still keep its receipt. */ }
    try {
      sessionStorage.setItem(storageKey, trialToken)
      sessionStorage.removeItem(storageKey + ':issued')
      sessionStorage.setItem(storageKey + ':until', String(until))
    } catch { /* Storage is optional. */ }
  }
  return {
    restoring,
    receipt: restoring ? trialToken : undefined,
    watch(signal, restore) {
      window.addEventListener('storage', event => {
        if (event.key !== deviceKey) return
        const current = savedReceipt()
        if (current && current !== trialToken) restore()
      }, {signal})
    },
    read() {
      return orderApi({ action: 'trial_receipt', handle, trialToken })
    },
    receiptUrl() {
      const url = new URL('/payment.html?plan=trial', location.origin)
      url.hash = new URLSearchParams({ handle, receipt: trialToken })
      return url.href
    },
    async submit(readOnly = restoring) {
      if (!readOnly) {
        try { sessionStorage.setItem(storageKey, trialToken) } catch { /* Storage is optional. */ }
      }
      const result = await orderApi({ action: readOnly ? 'trial_receipt' : 'trial', handle, trialToken })
      if (!result.accountReceipt) remember(result.expiresAt)
      return result
    }
  }
}
