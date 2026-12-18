import { clients } from '../_shared/clients.ts'
import { checkoutUrl } from '../_shared/payment-state.mjs'
import { apps, canSupply, packages, products, provider } from './provider.mjs'
import { receipt, refresh, startGold } from './orders.mjs'

const stores = ['https://www.huuanh.shop', 'https://huuanh.shop']
const retail = () => provider(Deno.env.get('ZIOKATZ_RETAIL_API_KEY'))
const supplier = () => provider(Deno.env.get('ZIOKATZ_API_KEY'))
const cache = new Map<string, { time: number; items: any[] }>()

async function catalog(code: string, fresh = false) {
  if (code !== 'shop' && !Object.hasOwn(apps, code)) throw Error('invalid_product')
  const saved = cache.get(code)
  if (!fresh && saved && Date.now() - saved.time < 60000) return saved.items
  const api = retail()
  let items
  if (code === 'shop') {
    const { account } = await api.account()
    if (account.isCtv !== false || account.pricingTier !== 'member') throw Error('pricing')
    items = products(await api.products())
  } else items = packages(await api.dnsPackages(code), code)
  cache.set(code, { time: Date.now(), items })
  return items
}

Deno.serve(async (req) => {
  const job_key = req.headers.get('X-Reconcile-Key')
  if (req.method === 'POST' && job_key?.length === 64) {
    const c = clients()
    if (!c) return new Response(null, { status: 503 })
    const { data, error } = await c.db.rpc('zio_due', { job_key })
    if (error) return new Response(null, { status: 503 })
    const results = await Promise.allSettled(data.map((row: any) => refresh(c.db, c.payos, supplier(), row)))
    return new Response(null, { status: results.some((r) => r.status === 'rejected') ? 503 : 204 })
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
    if (body.action === 'catalog') return reply({ items: await catalog(body.app) })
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
      if (!Number.isSafeInteger(body.code)) return reply({}, 400)
      const { data, error } = await rows().eq('kind', 'gold').eq('order_code', body.code).maybeSingle()
      if (error) throw error
      if (data) return reply(receipt(await refresh(db, payos, supplier(), data)))
      if (!body.referralLink) {
        const q = await db
          .from('gold_qr_orders')
          .select('zio_eligible,paid_at,wallet_paid_at')
          .eq('order_code', body.code)
          .eq('user_id', owner)
          .maybeSingle()
        return reply({
          state: q.data?.zio_eligible && (q.data.paid_at || q.data.wallet_paid_at) ? 'new' : 'manual'
        })
      }
      return reply(receipt(await startGold(db, supplier(), owner, body)))
    }
    if (body.action === 'refresh') {
      const { data, error } = await rows().eq('id', body.id).single()
      if (error || !data) return reply({}, 404)
      return reply(receipt(await refresh(db, payos, supplier(), data)))
    }
    if (
      body.action !== 'begin' ||
      !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(body.id)
    )
      return reply({}, 400)
    const api = supplier()
    const { count, error: limitError } = await db
      .from('zio_orders')
      .select('id', { head: true, count: 'exact' })
      .eq('user_id', owner)
      .gt('created_at', new Date(Date.now() - 60000).toISOString())
    if (limitError || count == null || count >= 5) return reply({}, 429)
    const items = await catalog(body.app, true)
    const item = items.find((p) => p.product === body.product && p.package === body.package)
    if (!item || item.amount !== body.amount) return reply({ error: 'price_changed' }, 409)
    const input = String(body.customerInput ?? '').trim()
    if (input.length > 500) return reply({}, 400)
    if (!(await canSupply(api, item))) return reply({ error: 'not_available' }, 422)
    const { data: order, error: reserve } = await db
      .from('zio_orders')
      .insert({
        id: body.id,
        user_id: owner,
        kind: item.kind,
        product: item.product,
        package: item.package,
        title: item.title + ' · ' + item.label,
        amount: item.amount,
        customer_input: item.kind === 'shop' ? input : null,
        state: 'unpaid'
      })
      .select()
      .single()
    if (reserve) return reply({}, 409)
    const redirect = origin + '/?zio=' + order.id + '#additional-products'
    const link = await payos.paymentRequests.create({
      orderCode: order.order_code,
      amount: item.amount,
      description: 'HA' + order.order_code,
      returnUrl: redirect,
      cancelUrl: redirect,
      expiredAt: Math.floor(Date.now() / 1000) + 900
    })
    if (link.amount !== item.amount || link.orderCode !== order.order_code || !link.paymentLinkId)
      throw Error('payment')
    const saved = await db
      .from('zio_orders')
      .update({ payment_link_id: link.paymentLinkId })
      .eq('id', order.id)
      .eq('user_id', owner)
      .select('id')
      .single()
    if (saved.error) throw saved.error
    return reply({ url: checkoutUrl(link.paymentLinkId) })
  } catch (e) {
    return reply(
      { error: e instanceof Error && e.message === 'invalid_link' ? 'invalid_link' : 'unavailable' },
      503
    )
  }
})
