import { shopRequest } from '../shop-api.js?v=compat1'

export async function goldOrderApi(payload) {
  const response = await shopRequest('/functions/v1/create-locket-gold-order', payload)
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const known = [
      'session_expired',
      'invalid_promo',
      'account_changed',
      'price_changed',
      'order_conflict',
      'rate_limit',
      'gold_not_open'
    ]
    const error = new Error('gold_order_unavailable')
    error.code = known.includes(data?.error) ? data.error : 'unavailable'
    throw error
  }
  return data
}
