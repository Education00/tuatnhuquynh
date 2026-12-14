import test from 'node:test'
import assert from 'node:assert/strict'
import { activateMod, fulfillMod } from '../supabase/functions/_shared/mod-activation.mjs'

const order = { paid_at: '2026-12-14', plan: 'year', locket_handle: 'tester' }
const result = {
  success: true, is_trial: false, username: '@tester', vip_token: 'private',
  dns_guide_url: 'https://manhlocket.click/kich-hoat?dns_token=fixture',
  dns_install_url: 'https://manhlocket.click.invalid/x'
}

test('Mod maps paid plans and only returns trusted DNS links', async () => {
  for (const [plan, fields] of [['year', { months: 12 }], ['lifetime', { package: 'lifetime' }]]) {
    const links = await activateMod({ ...order, plan }, 'fixture', async (url, init) => {
      assert.equal(url, 'https://manhlocket.click/api/v1/ctv/activate')
      assert.equal(init.headers['X-API-Key'], 'fixture')
      assert.equal(init.redirect, 'error')
      assert.deepEqual(JSON.parse(init.body), { target: '@tester', ...fields })
      return Response.json(result)
    })
    assert.deepEqual(links, { dns_guide_url: result.dns_guide_url })
  }
  for (const patch of [{ paid_at: null }, { plan: 'gold-1' }, { plan: 'trial' }])
    await assert.rejects(activateMod({ ...order, ...patch }, 'fixture', () => assert.fail()), /invalid_/)
  for (const patch of [{ success: false }, { username: '@other' }, { is_trial: true }, { dns_guide_url: null }])
    await assert.rejects(activateMod(order, 'fixture', async () => Response.json({ ...result, ...patch })))
})

test('Concurrent receipt, webhook and scheduler claim once even on lost response', async () => {
  for (const lost of [false, true]) {
    const row = { ...order, order_code: 42, mod_state: 'queued' }
    const db = { from(table) {
      assert.equal(table, 'locket_orders')
      const filters = []
      return {
        update(change) { this.change = change; return this },
        eq(k, v) { filters.push(() => row[k] === v); return this },
        not(k, op, v) { filters.push(() => row[k] !== v); return this },
        select() { return this },
        maybeSingle() {
          return { data: filters.every(f => f()) ? Object.assign(row, this.change) : null }
        },
        then(resolve) { resolve(this.maybeSingle()) }
      }
    } }
    let calls = 0
    const run = () => fulfillMod(db, 42, 'fixture', async () => {
      calls++
      if (lost) throw Error('timeout')
      return Response.json(result)
    })
    await Promise.all([run(), run(), run()])
    await run()
    assert.equal(calls, 1)
    assert.equal(row.mod_state, lost ? 'review' : 'ready')
  }
})
