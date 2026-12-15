import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { modPlans } from '../supabase/functions/_shared/manhlocket.mjs'
import { checkModOrder, fulfillMod } from '../supabase/functions/_shared/mod-activation.mjs'

const source = readFileSync('supabase/functions/create-locket-order/index.ts', 'utf8').replace(/^import .*$/gm, '')

test('all five plans issue one QR before checking funds and send paid unfunded orders to support', async () => {
  for (const [plan, terms] of modPlans) {
    let handle, row, checks = 0, qrs = 0
    const token = crypto.randomUUID()
    const db = { from: () => ({
      select() { return this },
      match: true,
      eq(field, value) { this.match &&= row?.[field] === value; return this },
      not(field) { this.match &&= row?.[field] != null; return this },
      maybeSingle() {
        if (this.match && this.change) Object.assign(row, this.change)
        return { data: this.match ? {...row} : null }
      },
      then(resolve) { resolve(this.maybeSingle()) },
      upsert(data) {
        assert.equal(row, undefined)
        row = { ...data, order_code: 42, checkout_token: token, amount: terms.price }
        return {}
      },
      update(change) { this.change = change; return this }
    }) }
    const payos = { paymentRequests: { create(data) {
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
      clients: () => ({db,payos}), buyerId: () => null, modKey: () => 'key', modPlans,
      checkModOrder: (...args) => checkModOrder(...args,send),
      fulfillMod: (db,code) => fulfillMod(db, code, 'key', send), reconcile: () => 'pending'
    })
    async function call(body) {
      const res = await handle(new Request('https://edge.invalid', {method:'POST', body:JSON.stringify(body)}))
      assert.equal(res.status, 200)
      return res.json()
    }
    const start = await call({action:'begin',plan,handle:'tester',expectedAmount:terms.price,requestId:crypto.randomUUID()})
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
