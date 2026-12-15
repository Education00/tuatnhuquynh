import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { modPlans } from '../supabase/functions/_shared/manhlocket.mjs'
import { checkModOrder, modFunded } from '../supabase/functions/_shared/mod-activation.mjs'

const source = readFileSync('supabase/functions/create-locket-order/index.ts', 'utf8').replace(/^import .*$/gm, '')

test('each Mod plan holds a valid order at zero balance and issues a single QR on the same order once funded', async () => {
  for (const [plan, terms] of modPlans) {
    let handle, row, balance = 0, qrs = 0
    const token = crypto.randomUUID()
    const db = { from: () => ({
      select() { return this },
      eq(field, value) { this.match = row?.[field] === value; return this },
      maybeSingle() { return { data: this.match ? row : null } },
      upsert(data) {
        assert.equal(row, undefined)
        row = { ...data, order_code: 42, checkout_token: token, amount: terms.price }
        return {}
      },
      update(change) { Object.assign(row, change); return this }
    }) }
    const payos = { paymentRequests: { create(data) {
      qrs++
      return { ...data, paymentLinkId: 'link', qrCode: 'qr' }
    } } }
    const send = async url => {
      if (url.endsWith('/me')) return Response.json({balance})
      assert.ok(url.endsWith('/lookup'))
      return Response.json({ uid: 'UID', username: '@tester' })
    }
    vm.runInNewContext(stripTypeScriptTypes(source), {
      Response, Deno: {serve: fn => {handle = fn}}, site: 'https://example.invalid',
      clients: () => ({db,payos}), buyerId: () => null, modKey: () => 'key', modPlans,
      checkModOrder: (...args) => checkModOrder(...args,send),
      modFunded: (...args) => modFunded(...args,send), reconcile: () => 'pending'
    })
    async function call(body) {
      const res = await handle(new Request('https://edge.invalid', {method:'POST', body:JSON.stringify(body)}))
      assert.equal(res.status, 200)
      return res.json()
    }
    const start = await call({action:'begin',plan,handle:'tester',expectedAmount:terms.price,requestId:crypto.randomUUID()})
    assert.equal(start.checkoutPath, '/o/' + token)
    const resolve = () => call({action:'resolve', token})
    const held = await resolve()
    assert.equal(held.awaitingStock, true)
    assert.equal(held.transfer, undefined)
    assert.equal(qrs, 0)
    balance = terms.cost
    assert.equal((await resolve()).transfer.qr, 'qr')
    assert.equal((await resolve()).orderCode, start.orderCode)
    assert.equal(qrs, 1)
  }
})
