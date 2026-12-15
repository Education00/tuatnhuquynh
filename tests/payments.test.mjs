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
