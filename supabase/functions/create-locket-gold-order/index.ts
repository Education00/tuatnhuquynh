import { goldBase } from '../_shared/retail-prices.mjs'
import { goldAccount, canSupply, provider as zio } from '../ziokatz/provider.mjs'
import { buyerId, clients } from '../_shared/clients.ts'
import { reconcile } from '../_shared/reconcile.ts'
import { fulfillGoldByCode } from '../ziokatz/orders.mjs'
import { checkout } from './checkout-core.mjs'

const store = 'https://www.huuanh.shop'
const allowed = new Set([store, 'https://huuanh.shop', 'https://payment.huuanh.shop'])
const columns =
  'request_id,checkout_token,order_code,plan,amount,list_amount,discount_amount,promo_requested,closed_at,expires_at,paid_at,wallet_paid_at,qr_claim_at,payment_link_id,qr,transfer_details'
const row = (o: any) =>
  o && {
    token: o.checkout_token,
    plan: o.plan,
    amount: o.amount,
    code: Number(o.order_code),
    baseAmount: o.list_amount,
    discountAmount: o.discount_amount,
    promo: o.promo_requested ?? null,
    expiresAt: Date.parse(o.closed_at || o.expires_at),
    paidAt: o.paid_at ?? o.wallet_paid_at,
    walletPaid: Boolean(o.wallet_paid_at),
    claimedAt: o.qr_claim_at,
    payment: o.payment_link_id ? { id: o.payment_link_id, qr: o.qr, transfer: o.transfer_details } : null
  }
Deno.serve(async (req) => {
  const origin = req.headers.get('Origin')
  if (!origin || !allowed.has(origin)) return new Response(null, { status: 403 })
  const headers = {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-account-token',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    'Cache-Control': 'no-store'
  }
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers })
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  try {
    const args = await req.json().catch(() => null)
    const c = clients()
    if (!c) return reply({ error: 'unconfigured' }, 503)
    const { db, payos } = c
    const starting = args?.action === 'begin'
    if (starting && !req.headers.get('X-Account-Token')) return reply({ error: 'session_expired' }, 401)
    const [owner, { data: control, error: configError }] = await Promise.all([
      starting ? buyerId(req, db) : null,
      db.from('gold_qr_checkout_control')
        .select('enabled,wallet_enabled,discounts_enabled')
        .eq('singleton', true)
        .single()
    ])
    if (starting && !owner) return reply({ error: 'session_expired' }, 401)
    if (configError || !control) throw new Error('control')
    if (starting) {
      if (!args.connectionId || Object.keys(args).some(k =>
        !['action','plan','promo','expectedAmount','requestId','connectionId'].includes(k)))
        return reply({ error: 'account_changed' }, 409)
      const account = await goldAccount(db, owner)
      if (account.state !== 'ready' || args.connectionId !== account.connectionId)
        return reply({ error: 'account_changed' }, 409)
    }
    if (args?.action === 'availability') {
      const batch = await db.rpc('fulfillment_batch_flag', { p_provider: 'gold' })
      return reply({
        enabled: control.enabled === true,
        walletEnabled: control.enabled === true && control.wallet_enabled === true,
        discountsEnabled: control.discounts_enabled === true,
        firstMonthOnly: !batch.error && batch.data === true
      })
    }
    const table = () => db.from('gold_qr_orders')
    const find = async (token: string) => {
      const { data, error } = await table().select(columns).eq('checkout_token', token).maybeSingle()
      if (error) throw error
      return row(data)
    }
    const orders = {
      async reserve({ requestId, plan, promo, expectedAmount }: any) {
        const quote = await db.rpc('gold_price_quote', {p_plan:plan, p_coupon:promo})
        if (quote.error) throw Error('quote_unavailable')
        if (quote.data?.error) return {error:quote.data.error}
        if (quote.data.amount !== expectedAmount) return {error:'price_changed'}
        const batch = plan !== 'gold-1' ? await db.rpc('fulfillment_batch_flag', { p_provider: 'gold' }) : { data: false, error: null }
        const batchGold = !batch.error && batch.data === true
        const api = zio(Deno.env.get('ZIOKATZ_API_KEY'))
        const retail = zio(Deno.env.get('ZIOKATZ_RETAIL_API_KEY'))
        const [available, prices, me] = await Promise.all([
          canSupply(api,{kind:'gold', product: batchGold ? 'gold-1' : plan, amount:quote.data.baseAmount}),
          retail.goldPackages(), retail.account()
        ])
        if (!available || me.account?.pricingTier !== 'member' || !prices.enabled ||
            !prices.packages.some((p:any) => 'gold-'+p.months===plan && p.priceVnd===goldBase[plan as keyof typeof goldBase]))
          return {error:'gold_not_open'}
        const { data, error } = await db.rpc('reserve_account_gold_order', {
          p_connection: args.connectionId,
          p_owner: owner,
          p_request: requestId,
          p_plan: plan,
          p_coupon: promo,
          p_expected_amount: expectedAmount
        })
        if (error || !data) throw new Error('not_reserved')
        return data.error ? { error: data.error } : { order: row(data.order) }
      },
      async quote({ plan, promo }: any) {
        const { data, error } = await db.rpc('gold_price_quote', { p_plan: plan, p_coupon: promo })
        if (error || !data) throw new Error('quote_unavailable')
        return data
      },
      async byToken(token: string) {
        const order = await find(token)
        if (order?.claimedAt && !order.payment && !order.paidAt) {
          await reconcile(c, 'gold_qr_orders', order.code)
          const latest = await find(token)
          if (latest?.claimedAt && !latest.payment && !latest.paidAt && latest.expiresAt > Date.now()) {
            throw new Error('qr_in_progress')
          }
          return latest
        }
        return order
      },
      async close(order: any, id: string) {
        const saved = await table()
          .update({ closed_at: new Date().toISOString() })
          .eq('checkout_token', order.token)
          .eq('payment_link_id', id)
          .is('closed_at', null)
          .is('paid_at', null)
        if (saved.error) throw saved.error
      },
      async ensurePayment(
        order: any,
        make: (x: any) => Promise<{ id: string; qr: string; transfer?: Record<string, string> } | null>
      ) {
        const { data, error } = await table()
          .update({ qr_claim_at: new Date().toISOString() })
          .eq('checkout_token', order.token)
          .is('qr_claim_at', null)
          .is('payment_link_id', null)
          .is('wallet_paid_at', null)
          .gt('expires_at', new Date().toISOString())
          .select(columns)
          .maybeSingle()
        if (error) throw error
        if (!data) {
          const latest = await find(order.token)
          if (latest?.payment) return latest.payment
          throw new Error('qr_in_progress_or_unavailable')
        }
        const result = await make(row(data))
        if (!result) return null
        const saved = await table()
          .update({ payment_link_id: result.id, qr: result.qr, transfer_details: result.transfer ?? null })
          .eq('checkout_token', order.token)
          .eq('qr_claim_at', data.qr_claim_at)
          .is('payment_link_id', null)
          .select('checkout_token')
          .single()
        if (saved.error || !saved.data) throw new Error('qr_not_recorded')
        return result
      },
      async markPaid(order: any, id: string) {
        const r = await table()
          .update({ paid_at: new Date().toISOString() })
          .eq('checkout_token', order.token)
          .eq('payment_link_id', id)
          .eq('amount', order.amount)
          .is('paid_at', null)
          .select('checkout_token')
          .maybeSingle()
        if (r.error || (!r.data && !(await find(order.token))?.paidAt)) throw new Error('not_settled')
      }
    }
    const provider = {
      create(o: any) {
        return payos.paymentRequests.create({
          ...o,
          returnUrl: store + '/#pricing',
          cancelUrl: store + '/#pricing'
        })
      },
      get(id: string) {
        return payos.paymentRequests.get(id)
      }
    }
    const result = await checkout({ orders, provider, enabled: control.enabled === true })(args)
    if (result.status === 200) {
      const code = /^\d+$/.test(String(result.data?.orderCode ?? '')) ? Number(result.data.orderCode) : null
      const paidNow = (args?.action === 'begin' && result.data?.amount === 0) ||
        (args?.action === 'confirm_qr' && result.data?.state === 'paid')
      if (paidNow && code !== null) {
        const zioKey = Deno.env.get('ZIOKATZ_API_KEY')?.trim()
        if (zioKey) await fulfillGoldByCode(db, zio(zioKey), code).catch(() => null)
      }
    }
    // Only a token-verified paid receipt can read this projection. Polling
    // never sends a new purchase, including after a CTV balance top-up.
    if (result.status === 200 && result.data.state === 'paid') {
      const { data: progress } = await db.from('zio_orders')
        .select('state,paid_at,granted_months').eq('kind', 'gold').eq('order_code', result.data.orderCode).maybeSingle()
      if (progress) return reply({ ...result.data, activation: progress.state,
        ...(progress.granted_months ? { grantedMonths: progress.granted_months } : {}),
        elapsed: Math.max(0, Math.floor((Date.now() - Date.parse(progress.paid_at)) / 1000)) })
    }
    if (result.data.state === 'choose') {
      const batch = await db.rpc('fulfillment_batch_flag', { p_provider: 'gold' })
      return reply({
        ...result.data,
        walletEnabled: control.enabled === true && control.wallet_enabled === true,
        firstMonthOnly: !batch.error && batch.data === true
      }, result.status)
    }
    return reply(result.data, result.status)
  } catch (e) {
    if (e instanceof Error && e.message === 'session_expired') return reply({ error: 'session_expired' }, 401)
    return reply({ error: 'payment_unavailable' }, 503)
  }
})
