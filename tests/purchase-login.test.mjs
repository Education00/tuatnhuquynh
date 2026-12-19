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

test('Gold checkout refuses missing, sample and off-domain links before reserving', async () => {
  const { referral } = await import('../supabase/functions/ziokatz/provider.mjs')
  const source = readFileSync('supabase/functions/create-locket-gold-order/index.ts','utf8').replace(/^import .*$/gm,'')
  let serve, calls = 0
  const db = {from:()=>db,select:()=>db,eq:()=>db,single:()=>({data:{enabled:true}})}
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { serve: fn => { serve = fn }, env: { get: () => 'true' } }, Response, referral,
    clients: () => ({db}), buyerId: () => 'test-owner',
    checkout: () => () => { calls++; return {status:200,data:{}} }
  })
  for (const referralLink of [null,'@minhanh.demo','https://locket.camera.evil.invalid/referrals/a','https://locket.camera/referrals/demo']) {
    const res = await serve(new Request('https://edge.invalid', {
      method:'POST', headers:{Origin:'https://huuanh.shop','X-Account-Token':'mock'},
      body:JSON.stringify({action:'begin',referralLink})
    }))
    assert.equal(res.status, referralLink === 'https://locket.camera/referrals/demo' ? 200 : 400)
  }
  assert.equal(calls,1)
})

test('an invitation cannot reserve a Gold order while supplier support is unconfirmed', async () => {
  const { referral } = await import('../supabase/functions/ziokatz/provider.mjs')
  const source = readFileSync('supabase/functions/create-locket-gold-order/index.ts','utf8').replace(/^import .*$/gm,'')
  let serve
  const db = { from:()=>db,select:()=>db,eq:()=>db,single:()=>({ data:{ enabled:true } }) }
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { serve: fn => { serve = fn }, env: { get: () => undefined } }, Response, referral,
    clients: () => ({ db }), buyerId: () => 'owner', checkout: () => assert.fail('must not reserve')
  })
  const request = action => serve(new Request('https://edge.invalid', {
    method:'POST',headers:{Origin:'https://huuanh.shop','X-Account-Token':'mock'},
    body:JSON.stringify({ action, referralLink: 'https://locket.camera/referrals/fixture' })
  }))
  const status = await (await request('availability')).json()
  assert.equal(status.enabled, true)
  assert.equal(status.referralEnabled, false)
  const result = await request('begin')
  assert.equal(result.status, 503)
  assert.equal((await result.json()).error, 'gold_not_open')
})
