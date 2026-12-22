import { modKey, modPlans, providerKey } from '../_shared/manhlocket.mjs'
import { checkModOrder, fulfillMod, trialMod } from '../_shared/mod-activation.mjs'
import { reconcile } from '../_shared/reconcile.ts'
import { buyerId, clients, shopDatabase } from '../_shared/clients.ts'
const production = 'https://www.huuanh.shop'
const allowed = new Set([production, 'https://huuanh.shop', 'https://payment.huuanh.shop'])
Deno.serve(async (req) => {
  const origin = req.headers.get('Origin')
  if (!origin || !allowed.has(origin)) return new Response(null, { status: 403 })
  const headers = {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-account-token',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store'
  }
  function reply(body: unknown, status = 200) {
    return Response.json(body, { status, headers })
  }
  if (req.method === 'OPTIONS') return new Response(null, { headers, status: 204 })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const body = await req.json().catch(() => null)
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  const action = body?.action ?? 'create'
  const byToken = action === 'read' || action === 'resolve'
  const trial = action === 'trial' || action === 'trial_receipt'
  const wallet = action === 'wallet'
  if (action === 'catalog') {
    const db = shopDatabase()
    try {
      const plans = await Promise.all([...modPlans.keys()].map(async plan => {
        const { data, error } = await db.rpc('mod_price_quote', { p_plan: plan, p_coupon: null, p_owner: null })
        if (error || !data || data.error) throw Error('price_unavailable')
        return { plan, baseAmount: data.baseAmount ?? data.amount + data.discountAmount, amount: data.amount, discountAmount: data.discountAmount }
      }))
      return reply({ plans })
    } catch {
      return reply({ error: 'price_unavailable' }, 503)
    }
  }
  const quote = action === 'quote'
  const creating = wallet || action === 'begin' || action === 'create'
  const promo = typeof body?.promo === 'string' ? body.promo.trim().toUpperCase() || null : null
  if ((creating || quote) && body?.promo != null &&
    (typeof body.promo !== 'string' || (promo && !/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(promo))))
    return reply({ error: 'invalid_promo' }, 400)
  if (!trial && !['wallet', 'quote', 'begin', 'read', 'resolve', 'create', 'status'].includes(action))
    return reply({ error: 'invalid_action' }, 400)
  if (quote) {
    if (!modPlans.has(body.plan)) return reply({ error: 'invalid_plan' }, 400)
  } else if (byToken) {
    if (typeof body.token !== 'string' || !uuid.test(body.token))
      return reply({ error: 'invalid_token' }, 400)
  } else {
    if (!trial && (!modPlans.has(body?.plan) || typeof body?.requestId !== 'string' || !uuid.test(body.requestId)))
      return reply({ error: 'invalid_order' }, 400)
    if (typeof body.handle !== 'string' || !/^[a-z0-9_.-]{1,64}$/i.test(body.handle))
      return reply({ error: 'invalid_handle' }, 400)
  }
  try {
    if (quote) {
      const db = shopDatabase()
      const owner = await buyerId(req, db)
      const { data, error } = await db.rpc('mod_price_quote', {
        p_plan: body.plan, p_coupon: promo, p_owner: owner
      })
      if (error || !data) throw error
      return reply(data, data.error ? 409 : 200)
    }
    if (trial) {
      if (typeof body.trialToken !== 'string' || !uuid.test(body.trialToken))
        return reply({ error: 'invalid_trial_token' }, 400)
      const db = shopDatabase()
      const account = await buyerId(req, db)
      if (!account) return reply({ error: 'session_expired' }, 401)
      const result = await trialMod(db, body.trialToken, body.handle, providerKey(), fetch, action === 'trial_receipt', account)
      return reply(result, 'error' in result ? 409 : 200)
    }
    const c = clients()
    if (!c) return reply({ error: 'payments_unconfigured' }, 503)
    const owner = creating ? await buyerId(req, c.db) : null
    if (creating && (!owner || (wallet && owner !== body.expectedOwner))) return reply({ error: 'session_expired' }, 401)
    const table = c.db.from('locket_orders')
    if (creating && (!Number.isSafeInteger(body.expectedAmount) || (body.expectedAmount < 2000 && (body.expectedAmount !== 0 || action !== 'begin')) ||
        body.expectedAmount > 100000000))
      return reply({ error: 'price_changed' }, 409)
    const find = () =>
      c.db.from('locket_orders')
        .select('*')
        .eq(byToken ? 'checkout_token' : 'request_id', byToken ? body.token : body.requestId)
        .maybeSingle()
    let { data: o, error } = await find()
    if (error) throw error
    if (creating && !o) {
      const profile = await checkModOrder(body.plan, body.handle, modKey())
      const reserved = await c.db.rpc('reserve_mod_order', {
        p_request: body.requestId, p_plan: body.plan, p_handle: body.handle, p_uid: profile.uid,
        p_owner: owner, p_coupon: promo, p_expected: body.expectedAmount, p_wallet: wallet
      })
      if (reserved.error || !reserved.data) throw reserved.error
      if (reserved.data.error) return reply({ error: reserved.data.error }, 409)
      o = reserved.data.order
    }
    if (error) throw error
    if (!o) return reply({ error: 'order_not_found' }, 404)
    if (!byToken && (o.plan !== body.plan || o.locket_handle !== body.handle))
      return reply({ error: 'order_conflict' }, 409)
    if (creating && (o.user_id !== owner || Boolean(o.wallet_paid_at) !== wallet ||
        (o.promo_requested ?? o.coupon_code ?? null) !== promo || (o.mod_state && o.amount !== body.expectedAmount))) return reply({ error: 'order_conflict' }, 409)
    if (o.amount === 0 && (!o.paid_at || (!o.coupon_code && o.plan_discount_percent !== 100) || o.wallet_paid_at || o.payment_link_id))
      return reply({ error: 'order_conflict' }, 409)
    if (wallet || action === 'begin') return reply({ orderCode: o.order_code, checkoutPath: '/o/' + o.checkout_token })
    const summary = { orderCode: o.order_code, amount: o.amount, plan: o.plan, handle: o.locket_handle,
      method: o.amount === 0 ? 'free' : o.wallet_paid_at ? 'wallet' : 'qr', discountAmount: o.discount_amount ?? 0 }
    async function paidReceipt() {
      const paid = { ...summary, paid: true }
      if (!byToken || !o.mod_state) return reply(paid)
      if (o.mod_state === 'queued') {
        await fulfillMod(c!.db, o.order_code)
        const current = await find()
        if (!current.data) return reply({ ...paid, activation: 'review' })
        o = current.data
      }
      const stalled = o.mod_state === 'sending' && Date.now() - Date.parse(o.mod_started_at) > 60000
      return reply({
        ...paid,
        activation: stalled ? 'review' : o.mod_state,
        links: o.mod_state === 'ready' ? o.mod_links : undefined
      })
    }
    // checked_at is only a scheduler timestamp. It cannot distinguish a partial transfer
    // from an unpaid order, so never return a QR from that timestamp alone.
    if (!o.paid_at && o.payment_link_id && !o.closed_at) {
      const state = await reconcile(c, 'locket_orders', o.order_code)
      if (state === 'review') return reply({ ...summary, review: true })
      const current = await find()
      if (current.error || !current.data) throw new Error('order_unavailable')
      o = current.data
    }
    if (o.paid_at) return await paidReceipt()
    if (o.closed_at || (o.expires_at && Date.parse(o.expires_at) <= Date.now())) return reply({ ...summary, expired: true })
    if (o.checkout_url && !o.transfer_details?.qr)
      return reply({ ...summary, checkoutUrl: o.checkout_url, expiresAt: o.expires_at })
    if (action === 'read' || action === 'status' || o.transfer_details)
      return reply({ ...summary, transfer: o.transfer_details, expiresAt: o.expires_at, paid: false })
    let url = o.checkout_url
    let transfer, expiresAt
    if (!url) {
      if (o.mod_state === 'queued') {
        const profile = await checkModOrder(o.plan, o.locket_handle, modKey())
        if (profile.uid !== o.mod_uid) return reply({ error: 'invalid_profile' }, 409)
      }
      // A coupon reservation cannot be extended by reopening the checkout URL.
      const expires = o.coupon_code ? Math.floor(Date.parse(o.expires_at) / 1000) : Math.floor(Date.now() / 1000) + 900
      if (o.coupon_code && expires <= Date.now() / 1000) return reply({ ...summary, expired: true })
      const claimAt = new Date().toISOString()
      let claimQuery = c.db.from('locket_orders').update({ qr_claim_at: claimAt })
        .eq('order_code', o.order_code).is('qr_claim_at', null).is('paid_at', null)
        .is('payment_link_id', null).is('closed_at', null)
      claimQuery = o.expires_at ? claimQuery.gt('expires_at', claimAt) : claimQuery.is('expires_at', null)
      const claim = await claimQuery.select('order_code').maybeSingle()
      if (claim.error) throw claim.error
      if (!claim.data) {
        const state = await reconcile(c, 'locket_orders', o.order_code)
        if (state === 'paid') return await paidReceipt()
        if (state === 'closed') return reply({ ...summary, expired: true })
        if (state === 'pending') {
          const saved = await find()
          if (saved.data?.transfer_details?.qr)
            return reply({ ...summary, transfer: saved.data.transfer_details, expiresAt: saved.data.expires_at, paid: false })
          if (saved.data?.checkout_url) return reply({ ...summary, checkoutUrl: saved.data.checkout_url })
        }
        return reply({ ...summary, review: true })
      }
      let link
      try {
        link = await c.payos.paymentRequests.create({
          orderCode: o.order_code,
          amount: o.amount,
          description: o.transfer_number
            ? 'gopgaonuoianh ' + String(o.transfer_number).padStart(6, '0')
            : 'LK' + o.order_code.toString(36).toUpperCase(),
          returnUrl: origin,
          cancelUrl: origin,
          expiredAt: expires
        })
      } catch (issue) {
        const state = await reconcile(c, 'locket_orders', o.order_code)
        if (state === 'paid') return await paidReceipt()
        if (state === 'review') return reply({ ...summary, review: true })
        if (state === 'closed') return reply({ ...summary, expired: true })
        if (state === 'pending') {
          const saved = await find()
          if (saved.data?.checkout_url) return reply({ ...summary, checkoutUrl: saved.data.checkout_url })
        }
        throw issue
      }
      if (link.orderCode !== o.order_code || link.amount !== o.amount || !link.paymentLinkId || !link.qrCode)
        throw new Error('payment_mismatch')
      transfer = {
        qr: link.qrCode,
        account: link.accountNumber,
        name: link.accountName,
        bin: link.bin,
        description: link.description
      }
      expiresAt = new Date(expires * 1000).toISOString()
      const saved = await table
        .update({
          payment_link_id: link.paymentLinkId,
          checkout_url: link.checkoutUrl,
          transfer_details: transfer,
          expires_at: expiresAt
        })
        .eq('order_code', o.order_code).is('paid_at', null).is('payment_link_id', null).eq('qr_claim_at', claimAt)
        .select('order_code').maybeSingle()
      if (saved.error) throw saved.error
      if (!saved.data) {
        // payOS may confirm and the webhook may even finish a refund before
        // our create response arrives. Do not show another QR for a paid order.
        const current = await find()
        if (current.error || !current.data) throw new Error('order_unavailable')
        o = current.data
        if (o.paid_at) return await paidReceipt()
        if (o.transfer_details?.qr)
          return reply({ ...summary, transfer: o.transfer_details, expiresAt: o.expires_at, paid: false })
        if (o.checkout_url) return reply({ ...summary, checkoutUrl: o.checkout_url, expiresAt: o.expires_at })
        throw new Error('order_unavailable')
      }
      url = link.checkoutUrl
    }
    return reply({ ...summary, transfer, expiresAt })
  } catch (e) {
    if (e instanceof Error && ['mod_unavailable','provider_error','not_configured','invalid_profile'].includes(e.message))
      return reply({ error: 'mod_unavailable' }, 503)
    if (e instanceof Error && e.message === 'session_expired') return reply({ error: 'session_expired' }, 401)
    return reply(
      { error: 'payment_unavailable', code: String((e as { code?: string })?.code ?? '').slice(0, 12) },
      503
    )
  }
})
