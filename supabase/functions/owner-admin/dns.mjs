// Called only after owner role, origin and active session have been verified.
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const hosts = new Set(['dns.ziokatzhub.online', 'ziokatzhub.online', 'www.ziokatzhub.online'])
function safeLink(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && hosts.has(url.host) && !url.username && !url.password) return url.href
  } catch { /* Ignore malformed vendor data. */ }
  return null
}

export async function adminDns(db, action, payload) {
  const invalid = { error: 'invalid_request' }
  const paidOrders = fields => db.from('zio_orders').select(fields).eq('kind', 'dns').not('paid_at', 'is', null)
  if (action === 'admin_dns_links') {
    const { id, userId } = payload
    if (typeof id !== 'string' || typeof userId !== 'string' || !uuid.test(id) || !uuid.test(userId) ||
        Object.keys(payload).length !== 2) return invalid
    const { data, error } = await paidOrders('delivery').eq('id', id).eq('user_id', userId)
      .eq('state', 'ready').maybeSingle()
    if (error) throw error
    return {
      safari: safeLink(data?.delivery?.safariQuickInstall),
      doh: safeLink(data?.delivery?.dohUrl)
    }
  }
  const { page = 0, userId, code } = payload
  if (action !== 'admin_dns_orders' || Object.keys(payload).some(k => !['page','userId','code'].includes(k)) ||
      !Number.isSafeInteger(page) || page < 0 || page > 100000 ||
      (userId !== undefined && (typeof userId !== 'string' || !uuid.test(userId))) ||
      (code !== undefined && (!Number.isSafeInteger(code) || code < 1))) return invalid
  let query = paidOrders('id,user_id,order_code,title,amount,paid_at,state')
  if (userId) query = query.eq('user_id', userId)
  if (code) query = query.eq('order_code', code)
  const { data, error } = await query.order('paid_at', { ascending: false })
    .order('id', { ascending: false }).range(page * 20, page * 20 + 20)
  if (error) throw error
  const orders = data.slice(0, 20)
  if (orders.length && !userId) {
    const ids = [...new Set(orders.map(o => o.user_id))]
    const accounts = await db.from('customer_accounts').select('user_id,username').in('user_id', ids)
    if (accounts.error) throw accounts.error
    const names = new Map(accounts.data.map(a => [a.user_id, a.username]))
    for (const order of orders) order.username = names.get(order.user_id)
  }
  return { orders, more: data.length > 20 }
}
