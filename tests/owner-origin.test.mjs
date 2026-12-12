// Use the real handler and gates with an in-memory Auth/RPC adapter, never a live project.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { ownerAllowed, recentMfa } from '../supabase/functions/owner-admin/gates.mjs'

test('owner-admin binds CORS to each request and checks the verified actor', async () => {
  let handle, actor
  const calls = []
  const source = readFileSync('supabase/functions/owner-admin/index.ts', 'utf8').replace(/^import .*;$/gm, '')
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Response,
    recentMfa,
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
        return { data: { capabilities: { write: args.p_stepup } } }
      }
    })
  })
  const admin = 'https://adminhuuanh.huuanh.shop'
  const www = 'https://www.huuanh.shop'
  const invoke = (origin, method = 'POST', auth = true) =>
    handle(
      new Request('https://edge.invalid/', {
        method,
        headers: { Origin: origin, ...(auth ? { Authorization: 'Bearer fixture' } : {}) },
        body: JSON.stringify({ action: 'admin_snapshot', p_stepup: true, p_actor: 'other' })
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
    'https://payment.huuanh.shop'
  ]) {
    const res = await invoke(origin)
    assert.equal(res.status, 404)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null)
  }
  for (const meta of [{}, { role: 'admin' }, { owner_console: true }]) {
    actor = { id: 'member', email_confirmed_at: 'yes', app_metadata: meta }
    assert.equal((await invoke(admin)).status, 404)
  }
  assert.equal(calls.length, 0)
  actor = { id: 'owner', email_confirmed_at: 'yes', app_metadata: { role: 'admin', owner_console: true } }
  for (const origin of [www, admin]) {
    const res = await invoke(origin)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin)
    assert.equal((await res.json()).capabilities.write, false)
    assert.equal(calls.at(-1).p_actor, 'owner')
  }
})
