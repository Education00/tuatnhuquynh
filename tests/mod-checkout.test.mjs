import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { modPlans } from '../supabase/functions/_shared/manhlocket.mjs'
import { checkModOrder, fulfillMod } from '../supabase/functions/_shared/mod-activation.mjs'

const source = readFileSync('supabase/functions/create-locket-order/index.ts', 'utf8').replace(/^import .*$/gm, '')

// Provider tariffs and customer totals are independent expectations.
const tiers = {
  month:    { cost: 5000,  discount: 10, total: 9000,  term: { months: 1 } },
  quarter:  { cost: 15000, discount: 10, total: 22500, term: { months: 3 } },
  halfYear: { cost: 30000, discount: 10, total: 40500, term: { months: 6 } },
  year:     { cost: 45000, discount: 10, total: 58500, term: { months: 12 } },
  lifetime: { cost: 55000, discount: 15, total: 84150, term: { package: 'lifetime' } }
}

function checkout(plan, promo = null, { wallet = false, planDiscount = 0 } = {}) {
  const { price } = modPlans.get(plan)
  const amount = price - Math.floor(price * (promo ? 10 : planDiscount) / 100)
  const token = crypto.randomUUID()
  const owner = crypto.randomUUID()
  const request = { action: wallet ? 'wallet' : 'begin', plan, handle: 'tester', promo, expectedAmount: amount,
    expectedOwner: owner, requestId: crypto.randomUUID() }
  const state = { balance: 0, checks: 0, qrs: 0, debits: 0, activations: 0, row: undefined }
  let handle
  const db = { rpc(name, data) {
    assert.equal(name, 'reserve_mod_order')
    assert.equal(state.row, undefined)
    assert.equal(data.p_wallet, wallet)
    assert.equal(data.p_expected, amount)
    if (wallet) state.debits++
    state.row = { mod_state: 'queued', mod_uid: data.p_uid, request_id: data.p_request, plan: data.p_plan,
      locket_handle: data.p_handle, user_id: data.p_owner, order_code: 42, checkout_token: token, amount,
      coupon_code: data.p_coupon, discount_amount: price - amount, plan_discount_percent: planDiscount || null,
      retail_list_amount: price, expires_at: promo ? new Date(Date.now()+900000).toISOString() : null,
      ...(wallet ? { paid_at: 'today', wallet_paid_at: 'today' } : {}) }
    return { data: { order: state.row } }
  }, from: () => ({
    select() { return this },
    match: true,
    eq(field, value) { this.match &&= state.row?.[field] === value; return this },
    is(field) { this.match &&= state.row?.[field] == null; return this },
    gt(field,value) { this.match &&= state.row?.[field] > value; return this },
    not(field) { this.match &&= state.row?.[field] != null; return this },
    maybeSingle() {
      if (this.match && this.change) Object.assign(state.row, this.change)
      return { data: this.match ? {...state.row} : null }
    },
    then(resolve) { resolve(this.maybeSingle()) },
    update(change) { this.change = change; return this }
  }) }
  const payos = { paymentRequests: { create(data) {
    assert.equal(data.amount, amount)
    assert.equal(Boolean(state.row.qr_claim_at), Boolean(promo))
    state.qrs++
    return { ...data, paymentLinkId: 'link', qrCode: 'qr' }
  } } }
  const send = async (url, init) => {
    if (url.endsWith('/me')) {
      state.checks++
      if (plan === 'month') assert.ok(state.row.paid_at)
      return Response.json({balance: state.balance})
    }
    if (url.endsWith('/activate')) {
      state.activations++
      assert.ok(state.row.paid_at)
      const { term, cost } = tiers[plan]
      assert.deepEqual(JSON.parse(init.body), { target: '@tester', note: 'Don #42', ...term })
      return Response.json({ success: true, uid: 'UID', username: '@tester', is_trial: false,
        is_lifetime: plan === 'lifetime', months: term.months ?? null, cost_vnd: cost,
        dns_install_url: 'https://manhlocket.click/' + plan + '-fixture' })
    }
    assert.ok(url.endsWith('/lookup'))
    return Response.json({ uid: 'UID', username: '@tester' })
  }
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Error, Response, Deno: {serve: fn => {handle = fn}}, site: 'https://example.invalid',
    clients: () => ({db,payos}), buyerId: () => owner, modKey: () => 'key', modPlans,
    checkModOrder: (...args) => checkModOrder(...args,send),
    fulfillMod: (db,code) => fulfillMod(db, code, 'key', send), reconcile: () => 'pending'
  })
  async function call(body, expectedStatus = 200) {
    const res = await handle(new Request('https://edge.invalid', {method:'POST', body:JSON.stringify(body)}))
    assert.equal(res.status, expectedStatus)
    return res.json()
  }
  return { state, token, start: status => call(request, status),
    resolve: status => call({action:'resolve',token}, status), read: () => call({action:'read',token}) }
}

test('all plans reuse a single QR and recheck funds after payment before activation', async () => {
  for (const plan of modPlans.keys()) for (const promo of [null, 'SAVE10']) {
    const { state, token, start, resolve, read } = checkout(plan, promo)
    const preflight = plan !== 'month'
    if (preflight) state.balance = tiers[plan].cost
    const order = await start()
    assert.equal(order.checkoutPath, '/o/' + token)
    assert.equal((await resolve()).transfer.qr, 'qr')
    assert.equal((await resolve()).orderCode, order.orderCode)
    assert.equal(state.qrs, 1)
    assert.equal(state.checks, preflight ? 2 : 0)
    state.balance = 0
    state.row.paid_at = new Date().toISOString()
    for (let i = 0; i < 2; i++) {
      const receipt = await read()
      assert.equal(receipt.paid, true)
      assert.equal(receipt.activation, 'review')
      assert.equal(receipt.links, undefined)
      assert.equal(receipt.transfer, undefined)
    }
    assert.equal(state.checks, preflight ? 3 : 1)
    assert.equal(state.qrs, 1)
    assert.equal(state.activations, 0)
  }
})

for (const [plan, { cost, discount, total }] of Object.entries(tiers)) for (const wallet of [true, false]) {
  test(`${plan} Mod at ${cost} CTV credit using ${wallet ? 'wallet' : 'QR'}`, async () => {
    const { state, token, start, resolve, read } = checkout(plan, null, { wallet, planDiscount: discount })
    const blocked = plan === 'month' ? [] : [cost - 1, null]
    for (const balance of blocked) {
      state.balance = balance
      assert.equal((await start(503)).error, 'mod_unavailable')
      assert.equal(state.row, undefined)
      assert.equal(state.debits, 0)
      assert.equal(state.qrs, 0)
    }
    state.balance = cost
    assert.equal((await start()).checkoutPath, '/o/' + token)
    assert.equal(state.row.amount, total)
    if (!wallet) {
      // Credit could be spent between reserving the order and opening the QR.
      for (const balance of blocked) {
        state.balance = balance
        assert.equal((await resolve(503)).error, 'mod_unavailable')
        assert.equal(state.qrs, 0)
      }
      state.balance = cost
      assert.equal((await resolve()).transfer.qr, 'qr')
      state.row.paid_at = new Date().toISOString()
    }
    assert.equal(state.activations, 0)
    assert.equal((await read()).activation, 'ready')
    const checks = state.checks
    state.balance = 0
    assert.equal((await start()).checkoutPath, '/o/' + token)
    const receipt = await read()
    assert.equal(receipt.paid, true)
    assert.equal(receipt.activation, 'ready')
    assert.equal(receipt.amount, total)
    assert.equal(receipt.links.dns_install_url, 'https://manhlocket.click/' + plan + '-fixture')
    assert.equal(state.checks, checks)
    assert.equal(state.activations, 1)
    assert.equal(state.debits, wallet ? 1 : 0)
    assert.equal(state.qrs, wallet ? 0 : 1)
  })
}

test('wallet needs the verified buyer, reuses the paid order and never issues a QR', async () => {
  const token = crypto.randomUUID()
  const owner = crypto.randomUUID()
  let handle, row, auth = null, debits = 0
  const db = {
    from: () => ({
      select() { return this },
      eq() { return this },
      maybeSingle() { return { data: row } }
    }),
    rpc(name, args) {
      assert.equal(args.p_owner, owner)
      assert.equal(args.p_coupon, 'SAVE10')
      if (name === 'mod_price_quote') return {data:{amount:9000, discountAmount:1000, owner}}
      assert.equal(name, 'reserve_mod_order')
      assert.equal(args.p_expected, 9000)
      assert.equal(args.p_wallet, true)
      debits++
      row = { plan:'month',locket_handle:'tester',user_id:owner,paid_at:'today',wallet_paid_at:'today',
        coupon_code:'SAVE10',discount_amount:1000,amount:9000,order_code:42,checkout_token:token,mod_state:'ready' }
      return {data:{order:row}}
    }
  }
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Response, Deno: {serve: fn => {handle = fn}}, site: 'https://example.invalid',
    clients: () => ({db}), shopDatabase: () => db, buyerId: () => auth, modKey: () => 'key', modPlans,
    checkModOrder: () => ({uid:'UID'})
  })
  async function call(body) {
    return (await handle(new Request('https://edge.invalid', {method:'POST',body:JSON.stringify(body)}))).json()
  }
  const body = { action:'wallet', requestId:crypto.randomUUID(), expectedAmount:9000,
    plan:'month',handle:'tester',expectedOwner:owner,promo:'save10' }
  assert.equal((await call(body)).error,'session_expired')
  auth = owner
  assert.equal((await call({...body,expectedOwner:crypto.randomUUID()})).error,'session_expired')
  assert.equal((await call({...body,action:'quote'})).amount,9000)
  for (let i=0;i<2;i++) assert.equal((await call(body)).checkoutPath,'/o/'+token)
  assert.equal((await call({...body,action:'begin'})).error,'order_conflict')
  assert.equal((await call({action:'resolve',token})).method,'wallet')
  assert.equal(debits,1)
})
