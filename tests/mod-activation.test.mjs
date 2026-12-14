import test from 'node:test'
import assert from 'node:assert/strict'
import { activateMod, checkModOrder, fulfillMod, trialMod } from '../supabase/functions/_shared/mod-activation.mjs'
import { historyMod, lookupMod, issueMod, modPlans } from '../supabase/functions/_shared/manhlocket.mjs'
import { paymentPlans } from '../assets/js/payment/mod-plans.js'

const order = { paid_at: '2026-12-14', plan: 'year', amount: 65000, locket_handle: 'tester',
  mod_uid: 'UID', order_code: 42 }
const profile = { success: true, uid: 'UID', username: '@tester', has_gold: false, trial_eligible: true }
const result = {
  success: true, is_trial: false, username: '@tester', uid: 'UID', cost_vnd: 59000, vip_token: 'private',
  dns_guide_url: 'https://manhlocket.click/kich-hoat?dns_token=fixture',
  dns_install_url: 'https://manhlocket.click.invalid/x'
}
const links = { dns_guide_url: result.dns_guide_url }

test('Mod checkout prices, UID and paid packages agree', async () => {
  for (const [plan, terms] of modPlans) {
    assert.equal(paymentPlans.get(plan)[1], terms.price)
    const seen = []
    const response = await activateMod({ ...order, plan, amount: terms.price }, 'key', async (url, init) => {
      seen.push([url, init])
      return Response.json(url.endsWith('/lookup') ? profile : { ...result, cost_vnd: terms.cost })
    })
    assert.deepEqual(response, links)
    assert.equal(seen.length, 2)
    const [url, init] = seen[1]
    assert.equal(url, 'https://manhlocket.click/api/v1/ctv/activate')
    assert.equal(init.headers['X-API-Key'], 'key')
    assert.equal(init.redirect, 'error')
    assert.deepEqual(JSON.parse(init.body), { target: '@tester', note: 'Don #42',
      ...(plan === 'lifetime' ? { package: 'lifetime' } : { months: {month:1,quarter:3,halfYear:6,year:12}[plan] }) })
  }
  for (const patch of [{ paid_at: null }, { amount: 5000 }, { plan: 'gold-1' }, { plan: 'trial' }])
    await assert.rejects(activateMod({ ...order, ...patch }, 'key', () => assert.fail()), /invalid_/)
  await assert.rejects(activateMod(order, 'key', async () => Response.json({ ...profile, uid: 'other' })), /target_changed/)
  for (const patch of [{ success: false }, { username: '@other' }, { is_trial: true }, { dns_guide_url: null }, {cost_vnd: 66000}])
    await assert.rejects(issueMod(profile, 'year', 'key', async () => Response.json({ ...result, ...patch })))
})

test('balance gate, sanitized lookup and history', async () => {
  for (const balance of [0, 58999, null]) {
    await assert.rejects(checkModOrder('year', 'tester', 'key', async () => Response.json({ balance })), /mod_unavailable/)
  }
  const p = await lookupMod('https://locket.cam/share/tester', 'key', async (_, init) => {
    assert.deepEqual(JSON.parse(init.body), { target: '@tester' })
    return Response.json({ ...result, ...profile })
  })
  assert.deepEqual(p, { username:'tester', uid:'UID', membership:'Free', trialEligible:true, expiresAt:null })
  const h = await historyMod('key', 50, async url => {
    assert.ok(url.endsWith('history?limit=50'))
    return Response.json({ history:[result] })
  })
  assert.equal(h[0].cost, 59000)
  assert.ok(!JSON.stringify(h).includes('private'))
  await assert.rejects(historyMod('key', 201), /invalid_limit/)
})

test('trial uses free endpoint once and receipt remains private to the guest token', async () => {
  let trial
  const db = { from: () => ({
    insert(row) { if (trial) return {error:{code:'23505'}}; trial = {...row,created_at:new Date().toISOString()}; return {} },
    update(patch) { Object.assign(trial,patch); return this },
    select() { return this },
    eq(k, value) { if (trial[k] !== value) this.hidden = true; return this },
    maybeSingle() { return { data:this.hidden ? null : trial } }
  }) }
  let calls = 0
  const send = async (url,init) => {
    if (url.endsWith('/lookup')) return Response.json(profile)
    assert.ok(url.endsWith('/trial'))
    assert.equal(JSON.parse(init.body).target, '@tester')
    calls++
    return Response.json({ ...result, is_trial:true, cost_vnd:0 })
  }
  await assert.rejects(trialMod(db, null, 'tester', 'key', send))
  const run = token => trialMod(db, token, 'tester', 'key', send)
  assert.deepEqual(await run('guest-token'), { links })
  assert.deepEqual((await run('guest-token')).links, links)
  assert.equal((await run('other-token')).error, 'trial_unavailable')
  assert.equal(calls, 1)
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
    const run = () => fulfillMod(db, 42, 'key', async url => {
      if (url.endsWith('/lookup')) return Response.json(profile)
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

test('approved active receipt recovers DNS on trial rejection without replay or guest disclosure', async () => {
  const expiresAt = new Date(Date.now() + 3600000).toISOString()
  const row = {uid:'UID', trial_token:'authorized', recovery_pending:true, expires_at:expiresAt}
  const db = {from: () => ({
    update(patch) { this.patch = patch; return this },
    select() { return this },
    eq(k,v) { if (row[k] !== v) this.hidden = true; return this },
    gt(k,v) { if (!(row[k] > v)) this.hidden = true; return this },
    maybeSingle() { return {data: this.hidden ? null : Object.assign(row,this.patch)} },
    then(resolve) { resolve(this.maybeSingle()) }
  })}
  let calls = 0
  const send = async url => {
    if (url.endsWith('/lookup')) return Response.json({...profile, trial_eligible:false,has_gold:true,
      expires_at:expiresAt, ...links})
    assert.ok(url.endsWith('/trial'))
    calls++
    return Response.json({success:false},{status:400})
  }
  const run = (token, readOnly=false) => trialMod(db,token,'tester','key',send,readOnly)
  assert.equal((await run('other')).error,'trial_active')
  assert.equal((await run('authorized',true)).error,'trial_active')
  assert.equal(calls,0)
  const recovered = await run('authorized')
  assert.equal(recovered.source,'lookup')
  assert.deepEqual(recovered.links,links)
  assert.deepEqual(await run('authorized',true),{links,expiresAt})
  assert.deepEqual(await run('other'),{error:'trial_active',expiresAt})
  assert.equal(calls,1)
})
