import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'

test('wallet allows only the storefront, never accepts an unverified user', async () => {
  let handle
  const source = readFileSync('supabase/functions/customer-wallet/index.ts', 'utf8').replace(/^import .*$/gm, '')
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Response, Deno: { serve: fn => { handle = fn } },
    clients: () => ({ db: { auth: { getUser: async () => ({ data: { user: null } }) } } })
  })
  for (const host of ['', 'www', 'account', 'adminhuuanh', 'payment', 'unknown']) {
    const origin = host ? 'https://' + host + '.huuanh.shop' : 'https://huuanh.shop'
    const allowed = !host || host === 'www'
    for (const method of ['OPTIONS', 'POST']) {
      const result = await handle(new Request('https://edge.invalid', {
        method, headers: { Origin: origin, Authorization: 'Bearer fixture' }
      }))
      assert.equal(result.status, allowed ? (method === 'OPTIONS' ? 200 : 401) : 403)
      assert.equal(result.headers.get('Access-Control-Allow-Origin'), allowed ? origin : null)
      assert.equal(result.headers.get('Vary'), 'Origin')
    }
  }
})

test('customer sessions stay on the storefront without a cross-origin frame', async () => {
  const { storeSession, customerStorageKey } = await import('../assets/js/account/store-session.js')
  const original = { location: globalThis.location, localStorage: globalThis.localStorage }
  try {
    globalThis.localStorage = { getItem: key => key === customerStorageKey ? 'session' : null }
    for (const origin of ['https://payment.huuanh.shop', 'https://account.huuanh.shop', 'https://adminhuuanh.huuanh.shop']) {
      globalThis.location = { origin }
      assert.deepEqual(await storeSession(true), { signedIn: false })
    }
    for (const origin of ['https://www.huuanh.shop', 'https://huuanh.shop']) {
      globalThis.location = { origin }
      assert.deepEqual(await storeSession(), { signedIn: true })
    }
  } finally {
    Object.assign(globalThis, original)
  }
})

test('both payOS top-up outcomes return to the main wallet page', async () => {
  let handle, payment
  const source = readFileSync('supabase/functions/customer-wallet/index.ts', 'utf8').replace(/^import .*$/gm, '')
  const row = { order_code: 12345, amount: 10000, expires_at: '2030-01-01T00:00:00Z' }
  const query = {
    updated: false,
    select() { return this }, update(change) { this.updated = true; this.change = change; return this },
    eq() { return this }, is() { return this },
    maybeSingle: async function () { return { data: this.updated ? this.change : null } },
    single: async () => ({ data: row })
  }
  const db = { auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
    from: () => query, rpc: () => query }
  const payos = { paymentRequests: { create: async data => {
    payment = data
    return { ...data, paymentLinkId: 'fixture', checkoutUrl: 'https://example.invalid/' }
  } } }
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Response, Deno: { serve: fn => { handle = fn } }, clients: () => ({ db, payos })
  })
  const response = await handle(new Request('https://edge.invalid', {
    method: 'POST', headers: { Origin: 'https://www.huuanh.shop', Authorization: 'Bearer fixture' },
    body: JSON.stringify({ action: 'create', amount: row.amount })
  }))
  assert.equal(response.status, 200)
  assert.equal(payment.returnUrl, 'https://www.huuanh.shop/tai-khoan/?walletOrder=12345')
  assert.equal(payment.cancelUrl, payment.returnUrl)
})
