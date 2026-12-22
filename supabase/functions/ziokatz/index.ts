import { clients, shopDatabase } from '../_shared/clients.ts'
import { checkoutUrl } from '../_shared/payment-state.mjs'
import { goldAccount, canSupply, provider } from './provider.mjs'
import { priceMap, retailCatalog, retailKey } from '../_shared/retail-prices.mjs'
import { receipt, refresh, startGold } from './orders.mjs'

const stores = ['https://www.huuanh.shop', 'https://huuanh.shop']
const supplier = () => provider(Deno.env.get('ZIOKATZ_API_KEY'))
async function catalog(db: any, code: string, fresh = false) {
  const items = await retailCatalog(code, Deno.env.get('ZIOKATZ_RETAIL_API_KEY'), fresh)
  const overrides = await priceMap(db, items.map(retailKey))
  return items.map(item => ({ ...item, amount: overrides.get(retailKey(item))?.amount ?? item.amount }))
}

Deno.serve(async (req) => {
  const job_key = req.headers.get('X-Reconcile-Key')
  if (req.method === 'POST' && job_key?.length === 64) {
    try {
      const c = clients()
      if (!c) return new Response(null, { status: 503 })
      const { data, error } = await c.db.rpc('zio_due', { job_key })
      if (error) return new Response(null, { status: error.code === '42501' ? 403 : 503 })
      if (!Array.isArray(data)) return new Response(null, { status: 403 })
      const results = await Promise.allSettled(data.map((row: any) => refresh(c.db, c.payos, supplier(), row)))
      return new Response(null, { status: results.some((r) => r.status === 'rejected') ? 503 : 204 })
    } catch {
      return new Response(null, { status: 503 })
    }
  }
  const origin = req.headers.get('Origin') || ''
  const headers = {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  }
  const reply = (data: unknown, status = 200) => Response.json(data, { headers, status })
  if (!stores.includes(origin)) return new Response(null, { status: 403 })
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  if (req.method !== 'POST') return reply({}, 405)
  try {
    const body = await req.json()
    if (body.action === 'catalog') return reply({ items: await catalog(shopDatabase(), body.app) })
    const token = req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1]
    if (!token) return reply({}, 401)
    const c = clients()
    if (!c) return reply({}, 503)
    const { db, payos } = c
    const {
      data: { user },
      error
    } = await db.auth.getUser(token)
    if (error || !user?.email_confirmed_at) return reply({}, 401)
    const owner = user.id
    if (body.action === 'gold_account') {
      if (Object.keys(body).length !== 1) return reply({}, 400)
      return reply(await goldAccount(db, owner))
    }
    const rows = () => db.from('zio_orders').select('*').eq('user_id', owner)
    if (body.action === 'history') {
      const { data, error } = await rows()
        .neq('kind', 'gold')
        .order('created_at', { ascending: false })
        .limit(100)
      if (error) throw error
      return reply({ items: data.map(receipt) })
    }
    if (body.action === 'gold') {
      if (!Number.isSafeInteger(body.code) ||
          Object.keys(body).some(k => !['action', 'code', 'connectionId'].includes(k))) return reply({}, 400)
      const { data, error } = await rows().eq('kind', 'gold').eq('order_code', body.code).maybeSingle()
      if (error) throw error
      if (data) return reply(receipt(await refresh(db, payos, supplier(), data)))
      const q = await db
        .from('gold_qr_orders')
        .select('zio_eligible,paid_at,wallet_paid_at,gold_connection_id')
        .eq('order_code', body.code)
        .eq('user_id', owner)
        .maybeSingle()
      if (q.error) throw q.error
      if (!q.data?.zio_eligible || !(q.data.paid_at || q.data.wallet_paid_at) || !q.data.gold_connection_id)
        return reply({ state: 'manual' })
      const account = await goldAccount(db, owner)
      if (account.state !== 'ready' || account.connectionId !== q.data.gold_connection_id)
        return reply({ state: 'unlinked' })
      if (!Object.hasOwn(body, 'connectionId')) return reply({ ...account, state: 'new' })
      if (body.connectionId !== account.connectionId) return reply({ state: 'unlinked' })
      return reply(receipt(await startGold(db, supplier(), owner, body)))
    }
    if (body.action === 'refresh') {
      const { data, error } = await rows().eq('id', body.id).single()
      if (error || !data) return reply({}, 404)
      return reply(receipt(await refresh(db, payos, supplier(), data)))
    }
    const begin = body.action === 'begin'
    if (!begin && body.action !== 'quote') return reply({}, 400)
    if (begin && !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(body.id))
      return reply({}, 400)
    const method = body.method ?? 'qr'
    const promo = String(body.promo ?? '').trim().toUpperCase()
    if (!['wallet','qr','free'].includes(method) || promo.length > 32 || !Number.isSafeInteger(body.amount))
      return reply({}, 400)
    if (begin && (body.owner != null || method !== 'qr' || promo) && body.owner !== owner)
      return reply({ error: 'account_changed' }, 409)
    const input = String(body.customerInput ?? '').trim()
    if (input.length > 500) return reply({}, 400)
    const items = await catalog(db, body.app, begin)
    const item = items.find((p: { product: string; package?: string }) => p.product === body.product && p.package === body.package)
    if (!item || item.amount !== (body.listAmount ?? body.amount)) return reply({ error: 'price_changed' }, 409)
    const params = {
      p_owner: owner, p_kind: item.kind, p_product: item.product, p_list: item.amount, p_coupon: promo
    }
    if (!begin) {
      const { data, error } = await db.rpc('zio_quote', params)
      if (error || !data) throw Error('quote')
      return reply(data, data.error ? 422 : 200)
    }
    const api = supplier()
    if (!(await canSupply(api, item))) return reply({ error: 'not_available' }, 422)
    const { data, error: reserve } = await db.rpc('reserve_zio_order', {
      ...params,
      p_id: body.id,
      p_package: item.package ?? null,
      p_title: item.title + ' · ' + item.label,
      p_input: item.kind === 'shop' ? input : null,
      p_method: method,
      p_amount: body.amount
    })
    if (reserve || !data) throw Error('reserve')
    if (data.error) return reply(data, data.error === 'rate_limit' ? 429 : 409)
    const order = data.order
    if (order.state !== 'unpaid') {
      // A committed debit is final even when the upstream delivery is delayed.
      const result = data.created ? await refresh(db, payos, api, order).catch(() => order) : order
      return reply({ receipt: receipt(result) })
    }
    if (!data.created) {
      if (!order.payment_link_id) return reply({ error: 'conflict' }, 409)
      return reply({ url: checkoutUrl(order.payment_link_id) })
    }
    const redirect = origin + '/?zio=' + order.id + '#additional-products'
    let paymentLinkId: string
    try {
      const link = await payos.paymentRequests.create({
        orderCode: order.order_code,
        amount: order.amount,
        description: 'HA' + order.order_code,
        returnUrl: redirect,
        cancelUrl: redirect,
        expiredAt: Math.floor(Date.now() / 1000) + 900
      })
      if (link.amount !== order.amount || link.orderCode !== order.order_code || !link.paymentLinkId)
        throw Error('payment')
      paymentLinkId = link.paymentLinkId
    } catch {
      const existing = await payos.paymentRequests.get(order.order_code)
      if (existing.orderCode !== order.order_code || existing.amount !== order.amount || !existing.id ||
          existing.status !== 'PENDING') throw Error('payment')
      paymentLinkId = existing.id
    }
    const saved = await db
      .from('zio_orders')
      .update({ payment_link_id: paymentLinkId })
      .eq('id', order.id)
      .eq('user_id', owner)
      .eq('state', 'unpaid')
      .is('payment_link_id', null)
      .is('paid_at', null)
      .select('payment_link_id')
      .maybeSingle()
    if (saved.error) throw saved.error
    if (!saved.data) {
      const current = await db
        .from('zio_orders')
        .select('payment_link_id,state')
        .eq('id', order.id)
        .eq('user_id', owner)
        .maybeSingle()
      if (current.error) throw current.error
      if (!current.data || current.data.state !== 'unpaid' || !current.data.payment_link_id)
        return reply({ error: 'conflict' }, 409)
      return reply({ url: checkoutUrl(current.data.payment_link_id) })
    }
    return reply({ url: checkoutUrl(paymentLinkId) })
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
})
