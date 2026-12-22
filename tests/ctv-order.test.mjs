import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { modPlans, lookupMod } from '../supabase/functions/_shared/manhlocket.mjs'
import { verifiedSessionId } from '../supabase/functions/owner-admin/gates.mjs'
import { activateMod } from '../supabase/functions/_shared/mod-activation.mjs'

const source = readFileSync('supabase/functions/ctv-order/index.ts','utf8').replace(/^import .*$/gm, '')
const owner = crypto.randomUUID()
const session = crypto.randomUUID()
const token = 'test.' + btoa(JSON.stringify({ sub: owner, session_id: session })) + '.test'
const order = { orderCode: 75, checkoutPath: '/o/' + crypto.randomUUID() }
function setup() {
  let serve
  const state = { rpc: [], lookups: 0, result: { lookup: true }, uid: 'lookup-uid' }
  const db = {
    auth: { getUser: async jwt => ({ data: { user: jwt === token ? { id: owner, email_confirmed_at: 'today' } : null } }) },
    rpc: async (name, args) => {
      assert.equal(name, 'reserve_ctv_mod')
      assert.equal(args.p_owner, owner)
      assert.equal(args.p_session, session)
      state.rpc.push(args)
      return { data: args.p_uid ? order : state.result }
    }
  }
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Response, Deno: { env: { get: () => '' }, serve: fn => { serve = fn } },
    createClient: () => db, verifiedSessionId, modPlans, modKey: () => 'key',
    lookupMod: (handle, key) => lookupMod(handle, key, async url => {
      assert.ok(url.endsWith('/lookup'))
      state.lookups++
      return Response.json({ username: 'tester', uid: state.uid })
    })
  })
  const call = async (extra = {}, jwt = token) => {
    const body = { plan: 'month', requestId: crypto.randomUUID(), expectedOwner: owner, handle: 'tester',
      expectedAmount: 7000, uid: 'client-forgery', ...extra }
    const result = await serve(new Request('https://example.invalid', { method: 'POST', body: JSON.stringify(body),
      headers: { Origin: 'https://www.huuanh.shop', Authorization: 'Bearer ' + jwt } }))
    return result.json()
  }
  return { state, call }
}

test('CTV validates login and role before provider access, only server UID can reach purchase', async () => {
  const { call, state } = setup()
  assert.equal((await call({}, 'bad')).error, 'session_expired')
  assert.equal((await call({ expectedOwner: crypto.randomUUID() })).error, 'session_expired')
  assert.equal((await call({ promo: 'SAVE' })).error, 'invalid_order')
  assert.equal((await call({ plan: 'trial' })).error, 'invalid_order')
  assert.equal(state.rpc.length, 0)
  state.result = { error: 'forbidden' }
  assert.equal((await call()).error, 'forbidden')
  state.result = order
  assert.deepEqual(await call(), order)
  assert.equal(state.lookups, 0)
  state.result = { lookup: true }
  state.uid = ''
  assert.equal((await call()).error, 'lookup_failed')
  assert.ok(state.rpc.every(r => r.p_uid === null))
  state.uid = 'uid'
  assert.deepEqual(await call(), order)
  assert.equal(state.rpc.at(-1).p_uid, 'uid')
  assert.equal(state.rpc.at(-1).p_request, state.rpc.at(-2).p_request)
})

for (const [plan, terms] of modPlans) {
  test('Wholesale ' + plan + ' uses frozen price and existing Mod activation terms', async () => {
    const price = terms.cost + 1500
    const links = await activateMod({ plan, ctv_price: price, order_code: 75, locket_handle: 'tester', mod_uid: 'uid',
      paid_at: 'today', wallet_paid_at: 'today', amount: price, retail_list_amount: price, discount_amount: 0 },
    'mock-key', async (url, init) => {
      if (url.endsWith('/lookup')) return Response.json({ username: 'tester', uid: 'uid' })
      assert.ok(url.endsWith('/activate'))
      const term = plan === 'lifetime' ? { package: 'lifetime' } : { months: terms.months }
      assert.deepEqual(JSON.parse(init.body), { target: '@tester', note: 'Don #75', ...term })
      return Response.json({ username: 'tester', uid: 'uid', success: true, is_trial: false, ...term,
        cost_vnd: terms.cost, dns_install_url: 'https://manhlocket.click/fixture' })
    })
    assert.equal(links.dns_install_url, 'https://manhlocket.click/fixture')
  })
}
