// Use the real handler and gates with an in-memory Auth/RPC adapter, never a live project.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { adminDns } from '../supabase/functions/owner-admin/dns.mjs'
import { checkModConnection } from '../supabase/functions/owner-admin/mod-connection.mjs'
import { ownerAllowed, verifiedSessionId } from '../supabase/functions/owner-admin/gates.mjs'

test('owner-admin binds CORS to each request and checks the verified actor', async () => {
  let handle, actor
  const calls = []
  let canWrite = true
  let connections = 0
  const check = { action: 'admin_mod_connection' }
  const preflight = { action: 'admin_mod_preflight' }
  const source = readFileSync('supabase/functions/owner-admin/index.ts', 'utf8').replace(/^import .*;$/gm, '')
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Response,
    adminDns,
    checkModConnection: (read) => checkModConnection(read, async () => {
      connections++
      return Response.json({ privateInfo: 'ignored' })
    }),
    verifiedSessionId,
    ownerAllowed,
    Deno: {
      serve: (fn) => {
        handle = fn
      },
      env: { get: () => 'fixture' }
    },
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: actor } }) },
      rpc: async (name, args) => {
        assert.equal(name, 'owner_admin_op')
        calls.push(args)
        return { data: { capabilities: { write: canWrite && args.p_session_id === session } } }
      }
    })
  })
  const admin = 'https://adminhuuanh.huuanh.shop'
  const www = 'https://www.huuanh.shop'
  const session = '10000000-0000-4000-8000-000000000001'
  const token =
    'fixture.' +
    Buffer.from(JSON.stringify({ sub: 'owner', session_id: session, aal: 'aal1' })).toString('base64url') +
    '.fixture'
  const snapshot = { action: 'admin_snapshot', p_session_id: 'other', p_actor: 'other' }
  const invoke = (origin, method = 'POST', auth = true, body = snapshot) =>
    handle(
      new Request('https://edge.invalid/', {
        method,
        headers: { Origin: origin, ...(auth ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(body)
      })
    )
  for (const origin of [admin, www]) {
    const preflight = await invoke(origin, 'OPTIONS', false)
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin)
    assert.equal(preflight.headers.get('Vary'), 'Origin')
    assert.equal((await invoke(origin, 'POST', false)).status, 404)
  }
  for (const origin of [
    admin + '.invalid',
    'null',
    'http://adminhuuanh.huuanh.shop',
    'https://account.huuanh.shop',
    'https://payment.huuanh.shop'
  ]) {
    const res = await invoke(origin)
    assert.equal(res.status, 404)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null)
  }
  for (const meta of [{}, { role: 'admin' }, { owner_console: true }]) {
    actor = { id: 'member', email_confirmed_at: 'yes', app_metadata: meta }
    assert.equal((await invoke(admin)).status, 404)
    assert.equal((await invoke(admin, 'POST', true, check)).status, 404)
  }
  assert.equal(calls.length, 0)
  actor = { id: 'owner', email_confirmed_at: 'yes', app_metadata: { role: 'admin', owner_console: true } }
  for (const origin of [www, admin]) {
    const res = await invoke(origin)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin)
    assert.equal((await res.json()).capabilities.write, true)
    assert.equal(calls.at(-1).p_session_id, session)
    assert.equal(calls.at(-1).p_actor, 'owner')
  }
  assert.equal((await invoke(admin, 'POST', false, check)).status, 404)
  assert.equal((await invoke(www, 'POST', true, check)).status, 400)
  assert.equal((await invoke(admin, 'POST', true, { ...check, url: 'https://invalid.invalid' })).status, 400)
  canWrite = false
  for (const action of ['admin_dns_orders', 'admin_dns_links']) {
    assert.equal((await invoke(admin, 'POST', false, {action})).status, 404)
    assert.equal((await invoke(www, 'POST', true, {action})).status, 400)
    assert.equal((await invoke(admin, 'POST', true, {action})).status, 404)
  }
  assert.equal((await invoke(admin, 'POST', true, check)).status, 404)
  assert.equal((await invoke(admin, 'POST', true, preflight)).status, 404)
  assert.equal((await invoke(www, 'POST', true, preflight)).status, 400)
  assert.equal((await invoke(admin, 'POST', false, preflight)).status, 404)
  assert.equal((await invoke(admin, 'POST', true, { ...preflight, handle: 'fixture' })).status, 400)
  assert.equal(connections, 0)
  canWrite = true
  const badDns = await invoke(admin, 'POST', true, {action:'admin_dns_links', id:'invalid'})
  assert.equal((await badDns.json()).error, 'invalid_request')
  assert.equal(calls.at(-1).p_action, 'admin_snapshot')
  const response = await invoke(admin, 'POST', true, check)
  assert.equal(calls.at(-1).p_action, 'admin_snapshot')
  assert.equal(calls.at(-1).p_session_id, session)
  assert.equal(connections, 1)
  assert.deepEqual(await response.json(), { connection: 'responded' })
  const result = await invoke(admin, 'POST', true, preflight)
  assert.equal(calls.at(-1).p_action, 'admin_snapshot')
  assert.equal(connections, 2)
  assert.deepEqual(await result.json(), {
    connection: 'responded', paymentConfigured: true,
    proposed: { month: 10000, quarter: 25000, halfYear: 45000, year: 65000, lifetime: 99000 }
  })
})

test('manual Mod account check uses only a server secret, with no redirects, retries or data disclosure', async () => {
  let sent = 0
  const blocked = async () => { sent++ }
  assert.equal(await checkModConnection(() => undefined, blocked), 'missing')
  assert.equal(await checkModConnection(() => '  ', blocked), 'missing')
  assert.equal(await checkModConnection(() => 'invalid\nvalue', blocked), 'invalid')
  assert.equal(sent, 0)

  const read = name => {
    assert.equal(name, 'LOCKET_MOD_PROVIDER_API_KEY')
    return 'fixture-only'
  }
  const requests = []
  for (const [code, type, expected] of [
    [200, 'application/json; charset=utf-8', 'responded'], [200, 'text/html', 'unexpected'],
    [301, 'text/html', 'unexpected'], [401, 'application/json', 'rejected'],
    [403, 'text/plain', 'rejected'], [429, 'text/plain', 'limited'], [500, 'text/html', 'unexpected']
  ]) {
    const result = await checkModConnection(read, async (url, opts) => {
      requests.push([url, opts])
      return new Response('private data', { status: code, headers: { 'Content-Type': type } })
    })
    assert.equal(result, expected)
  }
  assert.equal(requests.length, 7)
  for (const [url, opts] of requests) {
    assert.equal(url, 'https://manhlocket.click/api/v1/ctv/me')
    assert.equal(opts.method, 'GET')
    assert.equal(opts.body, undefined)
    assert.equal(opts.redirect, 'error')
    assert.equal(opts.cache, 'no-store')
    assert.equal(opts.credentials, 'omit')
    assert.deepEqual(opts.headers, { 'X-API-Key': 'fixture-only', Accept: 'application/json' })
    assert.ok(opts.signal instanceof AbortSignal)
  }
  assert.equal(await checkModConnection(read, async () => { throw Error('private data') }), 'unavailable')
})

test('DNS links require a matching paid, ready DNS order for this account', async () => {
  const id = '20000000-0000-4000-8000-000000000001'
  const userId = '30000000-0000-4000-8000-000000000001'
  const filters = {}
  const db = {
    from(table) { assert.equal(table, 'zio_orders'); return this },
    select(fields) { this.fields = fields; return this },
    eq(k,v) { filters[k] = v; return this },
    not(k,op,v) { assert.deepEqual([k,op,v], ['paid_at','is',null]); return this },
    order() { return this },
    range(start,end) {
      assert.deepEqual([start,end],[20,40])
      assert.doesNotMatch(this.fields,/delivery|customer_input/)
      return {data:[]}
    },
    maybeSingle() {
      assert.equal(this.fields,'delivery')
      assert.deepEqual(filters,{kind:'dns',id,user_id:userId,state:'ready'})
      return {data:{delivery:{safariQuickInstall:'https://dns.ziokatzhub.online/test',
        dohUrl:'https://dns.ziokatzhub.online.evil.invalid/test',items:['private']}}}
    }
  }
  assert.deepEqual(await adminDns(db,'admin_dns_links',{id,userId}),
    {safari:'https://dns.ziokatzhub.online/test',doh:null})
  assert.deepEqual(await adminDns(db,'admin_dns_orders',{userId,page:1}),{orders:[],more:false})
  for (const payload of [{userId:'bad'},{code:-1},{page:-1},{select:'delivery'}])
    assert.equal((await adminDns(db,'admin_dns_orders',payload)).error,'invalid_request')
})
