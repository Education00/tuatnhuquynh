import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paymentState, verifiedWebhook } from '../supabase/functions/_shared/payment-state.mjs'
import { checkout } from '../supabase/functions/create-locket-gold-order/checkout-core.mjs'
import { ownerAllowed, verifiedSessionId } from '../supabase/functions/owner-admin/gates.mjs'

const row = { order_code: 45, amount: 9000, payment_link_id: 'link' }
const link = { id: 'link', orderCode: 45, amount: 9000, status: 'PAID', amountPaid: 9000, amountRemaining: 0 }
const token = 'dd38d240-647b-4649-bd62-065d6aa509ed'

test('verified webhook must match currency, result, local reference and full amount', () => {
  const data = { orderCode: 45, amount: 9000, currency: 'VND', code: '00', paymentLinkId: 'link' }
  assert.equal(verifiedWebhook(row, data), true)
  for (const patch of [
    { code: '01' },
    { currency: 'USD' },
    { orderCode: 46 },
    { amount: 1 },
    { paymentLinkId: 'other' }
  ]) {
    assert.equal(verifiedWebhook(row, { ...data, ...patch }), false)
  }
})

test('partial receipts cannot close or settle an order', () => {
  assert.equal(paymentState(row, link), 'paid')
  for (const patch of [{ id: 'other' }, { amount: 100 }, { orderCode: 46 }]) {
    assert.throws(() => paymentState(row, { ...link, ...patch }))
  }
  assert.equal(paymentState(row, { ...link, amountPaid: 4000 }), 'review')
  assert.equal(paymentState(row, { ...link, status: 'EXPIRED', amountPaid: 1000 }), 'review')
  assert.equal(paymentState(row, { ...link, status: 'CANCELLED', amountPaid: 0 }), 'closed')
})

test('lost QR response recovers via payOS, repeated reads settle exactly once', async () => {
  let settlements = 0
  const order = {
    code: 45,
    token,
    amount: 9000,
    plan: 'gold-1',
    baseAmount: 10000,
    discountAmount: 1000,
    expiresAt: Date.now() + 60000,
    payment: { id: 'link', qr: null }
  }
  const orders = {
    byToken: async () => order,
    markPaid: async () => {
      settlements++
      order.paidAt = Date.now()
    }
  }
  const provider = { get: async () => ({ ...link, status: 'PENDING', amountPaid: 0 }) }
  const read = checkout({ orders, provider, enabled: true })
  const hosted = await read({ action: 'confirm_qr', token })
  assert.equal(hosted.data.state, 'hosted')
  assert.equal(hosted.data.checkoutUrl, 'https://pay.payos.vn/web/link')
  provider.get = async () => link
  for (let i = 0; i < 2; i++) assert.equal((await read({ action: 'read', token })).data.state, 'paid')
  assert.equal(settlements, 1)
})

test('admin role and session are checked separately', () => {
  const user = { email_confirmed_at: '2026-01-01', app_metadata: { role: 'admin', owner_console: true } }
  assert.equal(ownerAllowed(user), true)
  assert.equal(ownerAllowed({ ...user, app_metadata: { role: 'admin' } }), false)
  const session = '10000000-0000-4000-8000-000000000001'
  const encode = (claims) => '.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.'
  const verified = encode({ sub: 'owner', session_id: session, aal: 'aal1' })
  assert.equal(verifiedSessionId(verified, 'owner'), session)
  assert.equal(verifiedSessionId(verified, 'someone'), null)
  assert.equal(verifiedSessionId(encode({ sub: 'owner' }), 'owner'), null)
  assert.equal(verifiedSessionId('invalid', 'owner'), null)
})

test('zero Gold checkout requires a settled full discount and never invokes payOS', async () => {
  const order = {code:45, token, amount:0, baseAmount:10000, discountAmount:10000,
    paidAt:Date.now(), promo:'FREE100', plan:'gold-1'}
  const orders = { reserve: async () => ({order}), byToken: async () => order }
  const handle = checkout({orders, enabled:true})
  const start = await handle({action:'begin',plan:order.plan,requestId:crypto.randomUUID(),promo:'FREE100',expectedAmount:0})
  assert.equal(start.data.checkoutPath,'/gold-payment.html#'+token)
  for (const action of ['read','confirm_qr']) {
    const response = await handle({action,token})
    assert.equal(response.data.state,'paid')
    assert.equal(response.data.method,'free')
  }
  order.paidAt=null
  assert.equal((await handle({action:'read',token})).status,409)
})

test('customer-wallet restricts gold_quote to the order owner and guards top-up link updates', async () => {
  const { readFileSync } = await import('node:fs')
  const { stripTypeScriptTypes } = await import('node:module')
  const vm = await import('node:vm')
  const { checkoutUrl } = await import('../supabase/functions/_shared/payment-state.mjs')
  const source = readFileSync('supabase/functions/customer-wallet/index.ts', 'utf8').replace(/^import .*$/gm, '')
  const owner = '11111111-1111-4111-8111-111111111111'
  const other = '22222222-2222-4222-8222-222222222222'
  let order = { user_id: other, order_code: 77, plan: 'gold-2', amount: 20000, expires_at: '2099-01-01T00:00:00Z' }
  let topupRow = { order_code: 88, amount: 50000, expires_at: '2099-01-01T00:00:00Z', checkout_url: null }
  let savedTopup = { checkout_url: 'https://pay.payos.vn/web/winner', paid_at: null }
  let updateMatched = false
  let serve
  const chain = (table) => {
    const q = {
      isUpdate: false,
      select() { return q },
      eq() { return q },
      is() { return q },
      update() { q.isUpdate = true; return q },
      single() { return { data: { enabled: true, wallet_enabled: true }, error: null } },
      maybeSingle() {
        if (table === 'gold_qr_orders') return { data: order, error: null }
        if (table === 'gold_wallet_restrictions') return { data: null, error: null }
        if (table === 'wallet_topups') return { data: q.isUpdate ? (updateMatched ? savedTopup : null) : savedTopup, error: null }
        return { data: null, error: null }
      }
    }
    return q
  }
  const fulfilled = []
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: owner, email_confirmed_at: '2026-01-01' } }, error: null }) },
    from: chain,
    rpc: (name) => name === 'my_wallet_balance_for_service'
      ? { data: 50000, error: null }
      : name === 'pay_gold_from_wallet'
        ? { data: { state: 'paid', code: 77, amount: 20000 }, error: null }
        : { single: () => ({ data: topupRow, error: null }) }
  }
  const payos = {
    paymentRequests: {
      create: async () => { throw new Error('race') },
      get: async () => ({ id: 'late-link', orderCode: 88, amount: 50000, status: 'PENDING' })
    }
  }
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { serve: fn => { serve = fn }, env: { get: (k) => k === 'ZIOKATZ_API_KEY' ? 'zio-key' : undefined } },
    Response, checkoutUrl, reconcile: async () => 'pending',
    zio: (k) => ({ key: k }),
    fulfillGoldByCode: async (_db, api, code) => { fulfilled.push({ key: api.key, code }) },
    clients: () => ({ db, payos })
  })
  const call = (body) => serve(new Request('https://edge.invalid', {
    method: 'POST', headers: { Origin: 'https://www.huuanh.shop', Authorization: 'Bearer tok' },
    body: JSON.stringify(body)
  }))
  assert.deepEqual(await (await call({ action: 'gold_quote', token })).json(), { state: 'unavailable' })
  order = { ...order, user_id: null }
  assert.deepEqual(await (await call({ action: 'gold_quote', token })).json(), { state: 'unavailable' })
  order = { ...order, user_id: owner }
  assert.equal((await (await call({ action: 'gold_quote', token })).json()).state, 'ready')
  assert.deepEqual(await (await call({ action: 'gold_pay', token })).json(), { state: 'paid', code: 77, amount: 20000 })
  assert.deepEqual(fulfilled, [{ key: 'zio-key', code: 77 }])
  assert.deepEqual(await (await call({ action: 'create', amount: 50000 })).json(), { url: savedTopup.checkout_url })
  savedTopup = { checkout_url: 'https://pay.payos.vn/web/winner', paid_at: '2026-01-01' }
  assert.equal((await call({ action: 'create', amount: 50000 })).status, 409)
  updateMatched = true
  assert.deepEqual(await (await call({ action: 'create', amount: 50000 })).json(), { url: 'https://pay.payos.vn/web/late-link' })
})

test('ziokatz cron rejects invalid keys with 403 and catches unexpected errors', async () => {
  const { readFileSync } = await import('node:fs')
  const { stripTypeScriptTypes } = await import('node:module')
  const vm = await import('node:vm')
  const { checkoutUrl } = await import('../supabase/functions/_shared/payment-state.mjs')
  const source = readFileSync('supabase/functions/ziokatz/index.ts', 'utf8').replace(/^import .*$/gm, '')
  let rpcResult = { data: null, error: { code: '42501' } }
  let serve
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { serve: fn => { serve = fn }, env: { get: () => 'key' } }, Response, checkoutUrl,
    clients: () => ({ db: { rpc: async () => rpcResult }, payos: {} }),
    provider: () => ({}), refresh: async () => ({}), shopDatabase: () => ({})
  })
  const cron = () => serve(new Request('https://edge.invalid', {
    method: 'POST', headers: { 'X-Reconcile-Key': 'a'.repeat(64) }
  }))
  assert.equal((await cron()).status, 403)
  rpcResult = { data: null, error: null }
  assert.equal((await cron()).status, 403)
  rpcResult = { data: null, error: { code: 'XX000' } }
  assert.equal((await cron()).status, 503)
  rpcResult = { data: [], error: null }
  assert.equal((await cron()).status, 204)
})
