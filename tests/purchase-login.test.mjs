import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { modPlans } from '../supabase/functions/_shared/manhlocket.mjs'

for (const name of ['create-locket-order', 'create-locket-gold-order']) {
  test(name + ' refuses guest purchases before reservation or payment', async () => {
    const source = readFileSync('supabase/functions/' + name + '/index.ts', 'utf8').replace(/^import .*$/gm, '')
    const mod = name === 'create-locket-order'
    let serve
    vm.runInNewContext(stripTypeScriptTypes(source), {
      Deno: { serve: handler => { serve = handler } }, Response, modPlans,
      site: 'https://example.invalid', clients: () => ({db:{}}), buyerId: () => null
    })
    for (const action of (mod ? ['begin', 'create', 'wallet', undefined] : ['begin'])) {
      for (const [expectedAmount, promo] of [[10000, null], [0, 'FREE100']]) {
        const res = await serve(new Request('https://edge.invalid', {
          method: 'POST', headers: {Origin:'https://www.huuanh.shop'},
          body: JSON.stringify({action, expectedAmount, promo, plan:mod ? 'month' : 'gold-1',
            handle:'test', requestId:crypto.randomUUID(), expectedOwner:crypto.randomUUID()})
        }))
        assert.equal(res.status, 401)
        assert.equal((await res.json()).error, 'session_expired')
      }
    }
  })
}

test('Gold overlaps control and buyer reads but gates reservation on both', async () => {
  const source = readFileSync('supabase/functions/create-locket-gold-order/index.ts', 'utf8').replace(/^import .*$/gm, '')
  const auth = Promise.withResolvers()
  const control = Promise.withResolvers()
  const calls = []
  let serve
  const db = {
    from: () => db, select: () => db, eq: () => db,
    single() { calls.push('control'); return control.promise }
  }
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { serve: fn => { serve = fn } }, Response,
    clients: () => ({ db }),
    buyerId() { calls.push('auth'); return auth.promise },
    checkout: () => () => { calls.push('checkout'); return { status: 200, data: {} } }
  })
  const headers = { Origin: 'https://www.huuanh.shop', 'X-Account-Token': 'fixture' }
  const url = 'https://edge.invalid'
  const preflight = await serve(new Request(url, { method: 'OPTIONS', headers }))
  assert.equal(preflight.headers.get('Access-Control-Max-Age'), '600')
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), headers.Origin)
  const response = serve(new Request(url, { method: 'POST', headers, body: '{"action":"begin"}' }))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['auth', 'control'])
  control.resolve({ data: { enabled: true } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.includes('checkout'), false)
  auth.resolve(null)
  assert.equal((await response).status, 401)
  assert.equal(calls.includes('checkout'), false)
})

test('Gold checkout only accepts a confirmed connection owned by the authenticated buyer', async () => {
  const { goldAccount } = await import('../supabase/functions/ziokatz/provider.mjs')
  const source = readFileSync('supabase/functions/create-locket-gold-order/index.ts','utf8').replace(/^import .*$/gm,'')
  const connectionId = crypto.randomUUID()
  let serve, calls = 0, state = 'unlinked'
  const db = {from:()=>db,select:()=>db,eq:()=>db,single:()=>({data:{enabled:true}}),
    rpc: async (name, args) => {
      assert.equal(name, 'gold_account_status')
      assert.equal(args.p_owner, 'test-owner')
      return {data:{state,username:'fixture',connectionId}}
    }}
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { serve: fn => { serve = fn } }, Response, goldAccount,
    clients: () => ({db}), buyerId: () => 'test-owner',
    checkout: () => () => { calls++; return {status:200,data:{}} }
  })
  const begin = fields => serve(new Request('https://edge.invalid', {
    method:'POST', headers:{Origin:'https://huuanh.shop','X-Account-Token':'mock'},
    body:JSON.stringify({action:'begin', ...fields})
  }))
  assert.equal((await begin({connectionId})).status,409)
  state = 'ready'
  for (const fields of [{}, {connectionId:crypto.randomUUID()}, {connectionId,accountToken:'acc_fake'},
    {connectionId,referralLink:'https://locket.camera/referrals/test'}]) {
    assert.equal((await begin(fields)).status,409)
  }
  assert.equal(calls,0)
  assert.equal((await begin({connectionId})).status,200)
  assert.equal(calls,1)
})
