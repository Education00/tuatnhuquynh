import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'

test('wallet allows only customer origins, never accepts an unverified user', async () => {
  let handle
  const source = readFileSync('supabase/functions/customer-wallet/index.ts', 'utf8').replace(/^import .*$/gm, '')
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Response, Deno: { serve: fn => { handle = fn } },
    clients: () => ({ db: { auth: { getUser: async () => ({ data: { user: null } }) } } })
  })
  for (const host of ['www', 'account', 'adminhuuanh', 'payment', 'unknown']) {
    const origin = 'https://' + host + '.huuanh.shop'
    const allowed = ['www', 'account'].includes(host)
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

test('session frame ignores unknown parents, sibling frames and non-store origins', async () => {
  let handler
  const parent = {}
  vm.runInNewContext(readFileSync('assets/js/account/session-frame.js', 'utf8'), {
    parent, window: { addEventListener: (event, fn) => { if (event === 'message') handler = fn } },
    location: { origin: 'https://account.huuanh.shop' },
    localStorage: { getItem: () => null }
  })
  const replies = []
  const ports = [{ postMessage: data => replies.push(data), close() {} }]
  const origin = 'https://www.huuanh.shop'
  for (const candidate of ['null', 'http://www.huuanh.shop', origin + '.test', 'https://adminhuuanh.huuanh.shop',
    'https://payment.huuanh.shop']) {
    await handler({ origin: candidate, source: parent, ports, data: 'checkout' })
  }
  await handler({ origin, source: {}, ports, data: 'checkout' })
  assert.equal(replies.length, 0)
  await handler({ origin, source: parent, ports, data: 'status' })
  assert.equal(replies[0].signedIn, false)
  assert.equal(replies[0].access, undefined)
})
