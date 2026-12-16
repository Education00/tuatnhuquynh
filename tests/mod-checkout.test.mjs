import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { modPlans } from '../supabase/functions/_shared/manhlocket.mjs'
import { checkModOrder, fulfillMod } from '../supabase/functions/_shared/mod-activation.mjs'

const source = readFileSync('supabase/functions/create-locket-order/index.ts', 'utf8').replace(/^import .*$/gm, '')

test('all five plans issue one QR before checking funds and send paid unfunded orders to support', async () => {
  for (const [plan, terms] of modPlans) for (const promo of [null, 'SAVE10']) {
    const amount = promo ? terms.price * 0.9 : terms.price
    let handle, row, checks = 0, qrs = 0
    const token = crypto.randomUUID()
    const db = { rpc(name, data) {
      assert.equal(name, 'reserve_mod_order')
      assert.equal(row, undefined)
      assert.equal(data.p_wallet, false)
      row = { mod_state: 'queued', mod_uid: data.p_uid, request_id: data.p_request, plan: data.p_plan,
        locket_handle: data.p_handle, user_id: data.p_owner, order_code: 42, checkout_token: token, amount,
        coupon_code: data.p_coupon, discount_amount: terms.price - amount,
        expires_at: promo ? new Date(Date.now()+900000).toISOString() : null }
      return { data: { order: row } }
    }, from: () => ({
      select() { return this },
      match: true,
      eq(field, value) { this.match &&= row?.[field] === value; return this },
      is(field) { this.match &&= row?.[field] == null; return this },
      gt(field,value) { this.match &&= row?.[field] > value; return this },
      not(field) { this.match &&= row?.[field] != null; return this },
      maybeSingle() {
        if (this.match && this.change) Object.assign(row, this.change)
        return { data: this.match ? {...row} : null }
      },
      then(resolve) { resolve(this.maybeSingle()) },
      update(change) { this.change = change; return this }
    }) }
    const payos = { paymentRequests: { create(data) {
      assert.equal(data.amount, amount)
      assert.equal(Boolean(row.qr_claim_at), Boolean(promo))
      qrs++
      return { ...data, paymentLinkId: 'link', qrCode: 'qr' }
    } } }
    const send = async url => {
      if (url.endsWith('/me')) {
        checks++
        assert.ok(row.paid_at)
        return Response.json({balance: 0})
      }
      assert.ok(url.endsWith('/lookup'))
      return Response.json({ uid: 'UID', username: '@tester' })
    }
    vm.runInNewContext(stripTypeScriptTypes(source), {
      Response, Deno: {serve: fn => {handle = fn}}, site: 'https://example.invalid',
      clients: () => ({db,payos}), buyerId: () => 'verified-owner', modKey: () => 'key', modPlans,
      checkModOrder: (...args) => checkModOrder(...args,send),
      fulfillMod: (db,code) => fulfillMod(db, code, 'key', send), reconcile: () => 'pending'
    })
    async function call(body) {
      const res = await handle(new Request('https://edge.invalid', {method:'POST', body:JSON.stringify(body)}))
      assert.equal(res.status, 200)
      return res.json()
    }
    const start = await call({action:'begin',plan,handle:'tester',promo,expectedAmount:amount,requestId:crypto.randomUUID()})
    assert.equal(start.checkoutPath, '/o/' + token)
    const resolve = () => call({action:'resolve', token})
    assert.equal((await resolve()).transfer.qr, 'qr')
    assert.equal((await resolve()).orderCode, start.orderCode)
    assert.equal(qrs, 1)
    assert.equal(checks, 0)
    row.paid_at = new Date().toISOString()
    for (let i = 0; i < 2; i++) {
      const receipt = await call({action:'read', token})
      assert.equal(receipt.paid, true)
      assert.equal(receipt.activation, 'review')
      assert.equal(receipt.links, undefined)
      assert.equal(receipt.transfer, undefined)
    }
    assert.equal(checks, 1)
    assert.equal(qrs, 1)
  }
})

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
