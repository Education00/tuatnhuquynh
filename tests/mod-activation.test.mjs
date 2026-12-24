import test from 'node:test'
import assert from 'node:assert/strict'
import { activateMod, checkModOrder, fulfillMod, modFunded, recoverPaidMod, trialMod } from '../supabase/functions/_shared/mod-activation.mjs'
import { trialHandles, historyMod, lookupMod, issueMod, modPlans } from '../supabase/functions/_shared/manhlocket.mjs'
import { paymentPlans } from '../assets/js/payment/mod-plans.js'

const order = { paid_at: '2026-12-14', plan: 'year', amount: 65000, locket_handle: 'tester',
  mod_uid: 'UID', order_code: 42, user_id: 'buyer' }
const profile = { success: true, uid: 'UID', username: '@tester', has_gold: false, trial_eligible: true }
const result = {
  success: true, is_trial: false, username: '@tester', uid: 'UID', cost_vnd: 59000, vip_token: 'private',
  dns_guide_url: 'https://manhlocket.click/kich-hoat?dns_token=fixture',
  dns_install_url: 'https://manhlocket.click.invalid/x'
}
const links = { dns_guide_url: result.dns_guide_url }

test('paid monthly Mod accepts the quoted or discounted provider charge and requires a valid paid receipt', async () => {
  const receipt = { ...result }
  delete receipt.cost_vnd
  const issue = charge => issueMod(profile, 'month', 'key', async () => Response.json({ ...receipt, ...charge }))
  for (const charge of [{ cost_vnd: 6000 }, { cost_vnd: 5000 }, { amount_vnd: 5000 }])
    assert.deepEqual(await issue(charge), links)
  for (const charge of [
    {}, { cost_vnd: 0 }, { amount_vnd: 0 }, { cost_vnd: -1 }, { cost_vnd: 5000.5 },
    { cost_vnd: 6001 }, { cost_vnd: 1 }, { amount_vnd: 7000 }, { amount_vnd: 'unknown' }, { cost_vnd: 5000, amount_vnd: 6000 },
    { cost_vnd: 5000, is_trial: true }, { amount_vnd: 5000, uid: 'another' },
    { cost_vnd: 5000, months: 3 }, { cost_vnd: 5000, is_lifetime: true }
  ]) await assert.rejects(issue(charge))
})

function paidRecovery(mod_state = 'review') {
  const started = Date.now() - 120000
  const expires = new Date(started + 30 * 86400000).toISOString()
  const paid = {
    ...order, plan: 'month', amount: 8500, discount_amount: 1500, plan_discount_percent: 15,
    paid_at: new Date(started - 1000).toISOString(), mod_started_at: new Date(started).toISOString(),
    mod_state, mod_links: null
  }
  const row = {
    note: 'Don #' + paid.order_code, uid: paid.mod_uid, username: paid.locket_handle, months: 1,
    amount_vnd: 5000, is_trial: false, is_lifetime: false,
    activated_at: new Date(started + 59000).toISOString(), expires_at: expires, vip_token: 'history-secret'
  }
  const active = {
    ...profile, has_gold: true, expires_at: expires, ...links, vip_token: 'lookup-secret',
    dns_install_url: 'https://manhlocket.click.invalid/private'
  }
  const calls = []
  const run = (history, lookup = active) => recoverPaidMod(paid, 'key', async (url, init) => {
    const path = url.replace('https://manhlocket.click/api/v1/ctv/', '')
    calls.push(init.method + ' ' + path)
    assert.equal(init.headers['X-API-Key'], 'key')
    if (path === 'history?limit=50') return Response.json({ history })
    assert.equal(path, 'lookup')
    assert.deepEqual(JSON.parse(init.body), { target: '@tester' })
    return Response.json(lookup)
  })
  return { started, paid, row, active, calls, run }
}

test('unpaid, unclaimed and already delivered Mod orders cannot request receipt recovery', async () => {
  const { paid } = paidRecovery()
  for (const patch of [
    { paid_at: null }, { amount: 8000 }, { mod_state: 'queued' }, { mod_state: 'ready' },
    { mod_started_at: null }, { mod_links: links }, { mod_state: 'refunded' }
  ]) {
    let calls = 0
    await assert.rejects(recoverPaidMod({ ...paid, ...patch }, 'key', async () => { calls++ }), /invalid_/)
    assert.equal(calls, 0)
  }
})

test('paid Mod recovery verifies one activation and returns only the matching DNS links without buying again', async () => {
  for (const [state, amount_vnd] of [['review', 5000], ['sending', 6000]]) {
    const { row, calls, run } = paidRecovery(state)
    const history = [{ ...row, note: 'Don #420' }, { ...row, amount_vnd }]
    assert.deepEqual(await run(history), links)
    assert.deepEqual(calls, ['GET history?limit=50', 'POST lookup'])
  }
})

test('paid Mod recovery refuses ambiguous or mismatched history before requesting any private links', async () => {
  const { started, row, calls, run } = paidRecovery()
  const patches = [
    { note: 'Don #420' }, { uid: 'another' }, { username: 'another' }, { months: 3 },
    { is_lifetime: true }, { is_trial: true }, { status: 'failed' }, { success: false },
    { amount_vnd: 0 }, { amount_vnd: 6001 }, { amount_vnd: null }, { cost_vnd: 5500 },
    { expires_at: new Date(started).toISOString() },
    { activated_at: 'invalid' }, { activated_at: new Date(started - 61000).toISOString() },
    { activated_at: new Date(started + 61000).toISOString() }
  ]
  for (const history of [[], [row, { ...row }], ...patches.map(patch => [{ ...row, ...patch }])]) {
    calls.length = 0
    await assert.rejects(run(history))
    assert.deepEqual(calls, ['GET history?limit=50'])
  }
})

test('paid Mod recovery refuses a different account, inactive membership or mismatched expiry after lookup', async () => {
  const { row, active, calls, run } = paidRecovery()
  for (const patch of [
    { uid: 'another' }, { username: 'another' }, { has_gold: false }, { expires_at: null },
    { expires_at: new Date(Date.parse(row.expires_at) + 3600000).toISOString() },
    { expires_at: new Date(Date.parse(row.expires_at) - 3600000).toISOString() },
    { dns_guide_url: null }
  ]) {
    calls.length = 0
    await assert.rejects(run([row], { ...active, ...patch }))
    assert.deepEqual(calls, ['GET history?limit=50', 'POST lookup'])
  }
})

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

test('all plans only look up the buyer before payment and check the exact CTV cost at fulfillment', async () => {
  for (const [plan, terms] of modPlans) {
    const account = await checkModOrder(plan, 'tester', 'key', async url => {
      assert.ok(url.endsWith('/lookup'))
      return Response.json(profile)
    })
    assert.equal(account.uid, profile.uid)
    for (const balance of [0, terms.cost - 1, terms.cost]) {
      assert.equal(await modFunded(plan, 'key', async url => {
        assert.ok(url.endsWith('/me'))
        return Response.json({ balance })
      }), balance >= terms.cost)
    }
  }
  await assert.rejects(modFunded('year', 'key', async () => Response.json({ balance: null })), /mod_unavailable/)
  await assert.rejects(checkModOrder('trial', 'tester', 'key'), /mod_unavailable/)
  await assert.rejects(checkModOrder('month', 'tester', null), /mod_unavailable/)
})

test('sanitized lookup and history', async () => {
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
  const activated_at = '2026-12-19T10:32:06Z'
  const ledger = await historyMod('key', 50, async () => Response.json({history:[{amount_vnd:5000,activated_at}]}))
  assert.equal(ledger[0].created, activated_at)
  assert.equal(ledger[0].cost, 5000)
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
  assert.equal(trial.locket_handle,'tester')
  assert.deepEqual((await run('guest-token')).links, links)
  assert.equal((await run('other-token')).error, 'trial_unavailable')
  assert.equal(calls, 1)
})

function activeTrial(overrides = {}, paid = [], provider = {}) {
  const expiresAt = new Date(Date.now() + 3600000).toISOString()
  const row = {
    uid: profile.uid, trial_token: 'original', receipt_account_id: 'buyer', owner_id: null,
    recovery_pending: false, created_at: new Date().toISOString(), expires_at: expiresAt,
    links, ...overrides
  }
  const db = { from(table) {
    if (table === 'locket_orders') {
      let rows = [...paid]
      return {
        select() { return this },
        eq(k, v) { rows = rows.filter(o => o[k] === v); return this },
        not(k, op, v) { assert.equal(op,'is'); rows = rows.filter(o => o[k] !== v); return this },
        order(k, opts) { assert.equal(opts.ascending, false); return this },
        limit(n) { assert.equal(n, 1); return this },
        maybeSingle() { return { data: rows[0] ?? null } }
      }
    }
    assert.equal(table, 'mod_trials')
    const filters = []
    return {
      select() { return this },
      update(patch) { this.patch = patch; return this },
      eq(k, v) { filters.push(() => row[k] === v); return this },
      is(k, v) { return this.eq(k, v) },
      gt(k, v) { filters.push(() => row[k] > v); return this },
      maybeSingle() {
        if (!filters.every(match => match())) return { data: null }
        Object.assign(row, this.patch)
        return { data: { ...row } }
      },
      then(resolve) { resolve(this.maybeSingle()) }
    }
  } }
  const calls = []
  const send = async url => {
    calls.push(url.split('/').pop())
    assert.ok(url.endsWith('/lookup'))
    return Response.json({ ...profile, has_gold: true, trial_eligible: false, expires_at: expiresAt, ...links, ...provider })
  }
  const read = (token, account, readOnly = true) => trialMod(db, token, 'tester', 'key', send, readOnly, account)
  return { row, read, calls }
}

test('active paid Mod owner restores only the delivered DNS without another activation or a guest token', async () => {
  const install = 'https://manhlocket.click/u/test/locketgold.mobileconfig'
  const paid = { ...order, user_id: 'owner', mod_state: 'ready',
    mod_links: { dns_install_url: install, vip_token: 'private', dns_guide_url: 'https://example.invalid/' } }
  const { read, calls, row } = activeTrial({}, [paid])
  for (const readOnly of [true, false]) {
    assert.deepEqual(await read('fresh', 'owner', readOnly), {
      links: { dns_install_url: install }, plan: 'year', orderCode: 42,
      expiresAt: row.expires_at, accountReceipt: true
    })
  }
  assert.deepEqual(calls, ['lookup', 'lookup'])
  assert.equal(row.receipt_account_id, 'buyer')
  assert.deepEqual((await read('original', null)).links, links)
  for (const account of [null, 'stranger']) assert.equal((await read('fresh', account)).error, 'trial_active')
  for (const patch of [
    { mod_uid: 'other' }, { paid_at: null }, { mod_state: 'queued' }, { mod_state: 'review' }, { mod_state: 'refunded' },
    { plan: 'gold-1' }, { mod_links: null }, { mod_links: result.dns_install_url },
    { mod_links: { dns_install_url: result.dns_install_url } }
  ]) {
    assert.equal((await activeTrial({}, [{...paid, ...patch}]).read('fresh','owner')).error, 'trial_active')
  }
  const renewed = activeTrial({}, [{ ...paid, user_id: 'other', order_code: 43 }, paid])
  assert.equal((await renewed.read('fresh', 'owner')).error, 'trial_active')
  for (const provider of [{ has_gold: false }, { expires_at: '2020-01-01T00:00:00Z' }]) {
    assert.equal((await activeTrial({}, [paid], provider).read('fresh', 'owner')).error, 'trial_unavailable')
  }
})

test('an active receipt follows the verified buyer across browsers without replacing the guest token', async () => {
  const { read, row, calls } = activeTrial()
  for (const readOnly of [true, false]) {
    assert.deepEqual((await read('fresh', 'buyer', readOnly)).links, links)
    assert.equal((await read('fresh', 'stranger', readOnly)).links, undefined)
    assert.equal((await read('fresh', null, readOnly)).links, undefined)
  }
  assert.deepEqual((await read('original', null)).links, links)
  assert.deepEqual((await read('original', 'stranger')).links, links)
  assert.equal(row.receipt_account_id, 'buyer')
  assert.equal(row.trial_token, 'original')
  assert.ok(calls.every(call => call === 'lookup'))

  const legacy = activeTrial({ trial_token: null, receipt_account_id: null, owner_id: 'buyer' })
  assert.deepEqual((await legacy.read('fresh', 'buyer')).links, links)
  assert.equal((await legacy.read('fresh', 'stranger')).links, undefined)
  assert.equal((await legacy.read('fresh', null)).links, undefined)
})

test('a guessed username cannot claim an unbound receipt or retrieve a different UID', async () => {
  const guest = activeTrial({ receipt_account_id: null })
  assert.equal((await guest.read('fresh', 'stranger', false)).links, undefined)
  assert.equal(guest.row.receipt_account_id, null)
  assert.deepEqual((await guest.read('original', null)).links, links)
  assert.equal(guest.row.receipt_account_id, null)
  assert.deepEqual((await guest.read('original', 'buyer')).links, links)
  assert.equal(guest.row.receipt_account_id, 'buyer')
  assert.equal((await guest.read('fresh', 'buyer')).accountReceipt, true)
  assert.equal((await guest.read('fresh', 'stranger')).links, undefined)
  const changed = activeTrial({ uid: 'another-uid' })
  assert.equal((await changed.read('original', 'buyer')).links, undefined)
})

test('a matching receipt can recover missing links by lookup alone within its own expiry', async () => {
  const { read, row, calls } = activeTrial({ links: null })
  assert.equal((await read('fresh', 'stranger')).links, undefined)
  assert.equal(row.links, null)
  assert.deepEqual((await read('original', null)).links, links)
  assert.deepEqual(row.links, links)
  assert.ok(calls.every(call => call === 'lookup'))
  for (const saved of [links, null]) {
    const expired = activeTrial({ links: saved, expires_at: new Date(Date.now() - 60000).toISOString() })
    assert.equal((await expired.read('original', 'buyer')).links, undefined)
    assert.deepEqual(expired.row.links, saved)
  }
})

function modOrderDb(row, firstMonthOnly = false) {
  return { credits: [], rpc(name, params) {
    if (name === 'fulfillment_batch_flag') {
      assert.deepEqual(params, { p_provider: 'mod' })
      return { data: firstMonthOnly, error: null }
    }
    assert.equal(name, 'refund_unfunded_mod')
    const rejected = params.p_rejected_at != null
    assert.deepEqual(params, { p_code: row.order_code, ...(rejected && { p_rejected_at: row.mod_started_at }) })
    const eligible = rejected
      ? row.mod_state === 'sending' && row.mod_started_at === params.p_rejected_at
      : row.mod_state === 'queued' && !row.mod_started_at
    if (eligible && row.paid_at && row.user_id && row.amount > 0 &&
        !row.mod_links && (row.wallet_paid_at || row.payment_link_id)) {
      this.credits.push(row.amount)
      row.mod_state = 'refunded'
    }
    return { data: row.mod_state === 'refunded', error: null }
  }, from(table) {
    assert.equal(table, 'locket_orders')
    const filters = []
    return {
      update(change) { this.change = change; return this },
      eq(k, v) { filters.push(() => row[k] === v); return this },
      is(k, v) { filters.push(() => (row[k] ?? null) === v); return this },
      not(k, op, v) { assert.equal(op, 'is'); filters.push(() => (row[k] ?? null) !== v); return this },
      select(columns) { this.columns = columns.split(',').map(k => k.trim()); return this },
      maybeSingle() {
        if (!filters.every(f => f())) return { data: null }
        if (this.change) Object.assign(row, this.change)
        return { data: this.columns ? Object.fromEntries(this.columns.map(k => [k, row[k]])) : null }
      },
      then(resolve) { resolve(this.maybeSingle()) }
    }
  } }
}

test('monthly wallet orders costing 9,000 after 10% off need 5,000 CTV credit and activate only once', async () => {
  const dns = { ...links, dns_install_url: 'https://manhlocket.click/install/fixture' }
  for (const balance of [4999, 5000, 5999]) {
    const row = {
      ...order, plan: 'month', amount: 9000, retail_list_amount: 10000,
      plan_discount_percent: 10, discount_amount: 1000, coupon_code: null,
      wallet_paid_at: order.paid_at, mod_state: 'queued', mod_links: null
    }
    const db = modOrderDb(row)
    const calls = []
    const run = () => fulfillMod(db, row.order_code, 'key', async (url, init) => {
      calls.push(init.method + ' ' + url.split('/').pop())
      if (url.endsWith('/me')) return Response.json({ balance_vnd: balance })
      if (url.endsWith('/lookup')) return Response.json(profile)
      return Response.json({ ...result, months: 1, cost_vnd: 5000, ...dns })
    })
    await Promise.all([run(), run(), run()])
    const count = calls.length
    await run()
    assert.equal(calls.length, count)
    const funded = balance >= 5000
    assert.equal(calls[0], 'GET me')
    assert.deepEqual(calls.filter(path => path !== 'GET me'), funded ? ['POST lookup', 'POST activate'] : [])
    assert.equal(row.mod_state, funded ? 'ready' : 'refunded')
    assert.deepEqual(db.credits, funded ? [] : [9000])
    assert.deepEqual(row.mod_links, funded ? dns : null)
    assert.equal(row.amount, 9000)
  }
})

test('12-month wallet and QR receipts accept 45,000 CTV and do not bill or activate twice', async () => {
  const dns = { ...links, dns_install_url: 'https://manhlocket.click/install/fixture' }
  for (const wallet of [true, false]) for (const balance of [44999, 45000, 58500]) {
    const row = { ...order, amount: 58500, retail_list_amount: 65000, discount_amount: 6500,
      plan_discount_percent: 10, wallet_paid_at: wallet ? order.paid_at : null,
      payment_link_id: wallet ? null : 'qr', mod_state: 'queued', mod_links: null }
    const db = modOrderDb(row)
    const calls = []
    const run = () => fulfillMod(db, row.order_code, 'key', async (url, init) => {
      calls.push(url.split('/').pop())
      if (url.endsWith('/me')) return Response.json({ balance_vnd: balance })
      if (url.endsWith('/lookup')) return Response.json(profile)
      assert.deepEqual(JSON.parse(init.body), { target: '@tester', months: 12, note: 'Don #42' })
      const { cost_vnd, ...receipt } = result
      return Response.json({ ...receipt, ...dns, months: 12, is_lifetime: false,
        ...(wallet ? { cost_vnd: 45000 } : { amount_vnd: '45000' }) })
    })
    await Promise.all([run(), run(), run()])
    const count = calls.length
    await run()
    assert.equal(calls.length, count)
    const funded = balance >= 45000
    assert.equal(calls[0], 'me')
    assert.deepEqual(calls.filter(path => path !== 'me'), funded ? ['lookup', 'activate'] : [])
    assert.equal(row.mod_state, funded ? 'ready' : 'refunded')
    assert.deepEqual(db.credits, funded ? [] : [58500])
    assert.deepEqual(row.mod_links, funded ? dns : null)
    assert.equal(row.amount, 58500)
  }
})

test('a stale CTV balance cannot activate a refunded order or refund an activated order', async () => {
  for (const funded of [false, true]) {
    const row = { ...order, payment_link_id: 'qr', mod_state: 'queued' }
    const db = modOrderDb(row)
    const pending = Promise.withResolvers()
    const started = Promise.withResolvers()
    let activations = 0
    const run = balance => fulfillMod(db, 42, 'key', async url => {
      if (url.endsWith('/me')) {
        started.resolve()
        return Response.json({ balance: await balance })
      }
      if (url.endsWith('/lookup')) return Response.json(profile)
      activations++
      return Response.json(result)
    })
    const stale = run(pending.promise)
    await started.promise
    await run(funded ? 45000 : 0)
    pending.resolve(funded ? 0 : 45000)
    await stale
    assert.equal(activations, funded ? 1 : 0)
    assert.equal(row.mod_state, funded ? 'ready' : 'refunded')
    assert.deepEqual(db.credits, funded ? [] : [order.amount])
  }
})

test('only an unambiguous activation rejection for insufficient CTV credit can refund a claimed order', async () => {
  const rejection = { success: false, code: 'INSUFFICIENT_BALANCE' }
  for (const wallet of [false, true]) for (const [status, response, refund] of [
    ...[200, 400, 402, 409, 422].map(status => [status, rejection, true]),
    [402, { success: false, code: 'INSUFFICIENT_FUNDS', data: null }, true],
    [503, rejection, false],
    [400, { ...rejection, ...links }, false],
    [400, { ...rejection, message: links }, false],
    [402, { ...rejection, data: { ...links } }, false],
    [409, { ...rejection, success: true }, false],
    [400, { success: false, message: 'Insufficient balance' }, false],
    [200, { success: false, code: 'UNKNOWN' }, false]
  ]) {
    const row = { ...order, mod_state: 'queued',
      wallet_paid_at: wallet ? order.paid_at : null, payment_link_id: wallet ? null : 'qr' }
    const db = modOrderDb(row)
    const calls = []
    const run = () => fulfillMod(db, 42, 'key', async url => {
      const path = url.split('/').pop()
      calls.push(path)
      if (path === 'me') return Response.json({ balance: 45000 })
      if (path === 'lookup') return Response.json(profile)
      if (path === 'history?limit=50') return Response.json({ history: [] })
      assert.equal(path, 'activate')
      return Response.json(response, { status })
    })
    await run()
    const count = calls.length
    await run()
    assert.equal(calls.length, count)
    assert.deepEqual(calls.filter(path => path !== 'history?limit=50'), ['me', 'lookup', 'activate'])
    assert.equal(row.mod_state, refund ? 'refunded' : 'review', status + ' ' + JSON.stringify(response))
    assert.deepEqual(db.credits, refund ? [order.amount] : [])
    assert.ok(!row.mod_links)
  }
})

test('a lost refund response after an explicit rejection retries only the wallet credit', async () => {
  for (const committed of [false, true]) {
    const row = { ...order, mod_state: 'queued', payment_link_id: 'qr' }
    const db = modOrderDb(row)
    const credit = db.rpc.bind(db)
    let attempts = 0
    db.rpc = (name, ...args) => {
      if (name === 'fulfillment_batch_flag') return credit(name, ...args)
      if (++attempts === 1) {
        if (committed) credit(name, ...args)
        throw Error('network')
      }
      return credit(name, ...args)
    }
    const calls = []
    await fulfillMod(db, 42, 'key', async url => {
      calls.push(url.split('/').pop())
      if (url.endsWith('/me')) return Response.json({ balance: 45000 })
      if (url.endsWith('/lookup')) return Response.json(profile)
      return Response.json({ success: false, code: 'INSUFFICIENT_BALANCE' }, { status: 402 })
    })
    assert.equal(attempts, 2)
    assert.equal(row.mod_state, 'refunded')
    assert.deepEqual(db.credits, [order.amount])
    assert.deepEqual(calls, ['me', 'lookup', 'activate'])
  }
})

test('unpaid and previously processed orders never enter the refund flow', async () => {
  for (const patch of [
    { paid_at: null }, { mod_started_at: order.paid_at },
    ...['sending', 'ready', 'review', 'refunded'].map(mod_state => ({ mod_state }))
  ]) {
    const row = { ...order, payment_link_id: 'qr', mod_state: 'queued', ...patch }
    const db = modOrderDb(row)
    const calls = []
    await fulfillMod(db, 42, 'key', async url => {
      calls.push(url)
      return Response.json({ balance: 0 })
    })
    assert.deepEqual(calls, [])
    assert.equal(row.mod_state, patch.mod_state ?? 'queued')
    assert.deepEqual(db.credits, [])
  }
})

test('a free order or order with no verified owner cannot be converted to wallet balance', async () => {
  for (const patch of [
    { amount: 0, coupon_code: 'FREE', discount_amount: 65000 },
    { payment_link_id: 'qr', user_id: null }
  ]) {
    const row = { ...order, mod_state: 'queued', ...patch }
    const db = modOrderDb(row)
    await fulfillMod(db, 42, 'key', async () => Response.json({ balance: 0 }))
    assert.equal(row.mod_state, 'review')
    assert.deepEqual(db.credits, [])
  }
})

test('an unknown CTV balance cannot issue wallet credit or start activation', async () => {
  for (const response of [
    () => Response.json({ balance: null }),
    () => Response.json({ success: false, balance: 0 }),
    () => Response.json({ balance: 0 }, { status: 503 }),
    () => { throw Error('timeout') }
  ]) {
    const row = { ...order, mod_state: 'queued', wallet_paid_at: order.paid_at }
    const db = modOrderDb(row)
    const calls = []
    await fulfillMod(db, 42, 'key', async url => {
      calls.push(url.split('/').pop())
      return response()
    })
    assert.deepEqual(calls, ['me'])
    assert.equal(row.mod_state, 'review')
    assert.deepEqual(db.credits, [])
  }
})

test('a failed wallet credit leaves the paid order retryable without activating', async () => {
  const row = { ...order, mod_state: 'queued', payment_link_id: 'qr' }
  const db = modOrderDb(row)
  const calls = []
  const run = client => fulfillMod(client, 42, 'key', async url => {
    calls.push(url.split('/').pop())
    return Response.json({ balance: 0 })
  })
  await assert.rejects(run({
    ...db,
    rpc: (name, args) => name === 'fulfillment_batch_flag' ? db.rpc(name, args) : ({ error: Error('credit_unavailable') })
  }), /credit_unavailable/)
  assert.equal(row.mod_state, 'queued')
  assert.deepEqual(db.credits, [])
  await run(db)
  await run(db)
  assert.deepEqual(calls, ['me', 'me'])
  assert.equal(row.mod_state, 'refunded')
  assert.deepEqual(db.credits, [order.amount])
})

test('annual recovery accepts current and historical CTV receipts for the exact term and identity', async () => {
  const { paid, row, run, calls } = paidRecovery()
  Object.assign(paid, { plan: 'year', amount: 58500, discount_amount: 6500, plan_discount_percent: 10 })
  for (const amount_vnd of [45000, 59000]) {
    calls.length = 0
    assert.deepEqual(await run([{ ...row, months: 12, amount_vnd }]), links)
    assert.deepEqual(calls, ['GET history?limit=50', 'POST lookup'])
  }
  for (const patch of [{ amount_vnd: 44999 }, { amount_vnd: 58500 }, { months: 1 }, { uid: 'other' }])
    await assert.rejects(run([{ ...row, months: 12, amount_vnd: 45000, ...patch }]), /history_mismatch/)
})

test('Concurrent receipt, webhook and scheduler claim once even on lost response', async () => {
  for (const lost of [false, true]) {
    const row = { ...order, order_code: 42, payment_link_id: 'qr', mod_state: 'queued' }
    const db = modOrderDb(row)
    const actions = []
    const run = () => fulfillMod(db, 42, 'key', async (url, init) => {
      if (url.endsWith('/me')) return Response.json({balance: 59000})
      if (url.endsWith('/lookup')) return Response.json(profile)
      actions.push(init.method + ' ' + url.split('/').pop())
      if (url.endsWith('/history?limit=50')) return Response.json({ history: [] })
      if (lost) throw Error('timeout')
      return Response.json(result)
    })
    await Promise.all([run(), run(), run()])
    await run()
    assert.deepEqual(actions, lost ? ['POST activate', 'GET history?limit=50'] : ['POST activate'])
    assert.deepEqual(db.credits, [])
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

test('discounted Mod activations require a coupon or a matching plan discount and exact settled price', async () => {
  const paid = {...order, amount:58500, discount_amount:6500, coupon_code:'SAVE10'}
  const send = async url => Response.json(url.endsWith('/lookup') ? profile : result)
  assert.deepEqual(await activateMod(paid,'key',send),links)
  assert.deepEqual(await activateMod({...paid, amount:0, discount_amount:65000},'key',send),links)
  assert.deepEqual(await activateMod({...paid,coupon_code:null,plan_discount_percent:10},'key',send),links)
  assert.deepEqual(await activateMod({...paid,coupon_code:null,plan_discount_percent:100,amount:0,discount_amount:65000},'key',send),links)
  for (const patch of [{coupon_code:null,plan_discount_percent:15},{plan_discount_percent:10},{coupon_code:null}, {discount_amount:1}, {amount:0,discount_amount:64999},
    {amount:1,discount_amount:64999}, {amount:0,discount_amount:65000,coupon_code:null}])
    await assert.rejects(activateMod({...paid,...patch},'key',()=>assert.fail()), /invalid_plan/)
})

test('discounts are checked against the immutable retail snapshot, with legacy fallback only if absent', async () => {
  const paid = { ...order, retail_list_amount: 75000, amount: 67500, discount_amount: 7500 }
  const send = async url => Response.json(url.endsWith('/lookup') ? profile : result)
  for (const fields of [
    { plan_discount_percent: 10 }, { coupon_code: 'SAVE10' },
    { plan_discount_percent: 100, discount_amount: 75000, amount: 0 },
    { retail_list_amount: 2500, plan_discount_percent: 50, discount_amount: 500, amount: 2000 },
    { retail_list_amount: 74999, plan_discount_percent: 10, discount_amount: 7499, amount: 67500 },
    { retail_list_amount: null, discount_amount: 0, amount: 65000 }
  ]) assert.deepEqual(await activateMod({ ...paid, ...fields }, 'key', send), links)
  for (const fields of [
    { amount: 65000, discount_amount: 0 }, { plan_discount_percent: 15 },
    { retail_list_amount: null, coupon_code: 'SAVE10' },
    { retail_list_amount: '75000', coupon_code: 'SAVE10' },
    { retail_list_amount: 0, amount: 0, discount_amount: 0 },
    { retail_list_amount: 100000001, amount: 100000001, discount_amount: 0 },
    { plan: 'unknown', coupon_code: 'SAVE10' }
  ]) await assert.rejects(activateMod({ ...paid, ...fields }, 'key', () => assert.fail()), /invalid_plan/)
})

test('legacy trials match only verified provider IDs and unambiguous trial handles', async () => {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('UID'))
  const order_code = 'TR-' + Buffer.from(hash).toString('hex').slice(0,12).toUpperCase()
  const rows = [{...result, cost_vnd:0, is_trial:true}, {...result, username:'@wrong'},
    {...result, uid:'other', cost_vnd:0, is_trial:true}]
  const send = async () => Response.json({history:rows})
  assert.deepEqual(await trialHandles('key',[{order_code}],send),{[order_code]:'tester'})
  rows.push({...rows[0],username:'renamed'})
  assert.deepEqual(await trialHandles('key',[{order_code}],send),{})
})

test('3/6-month and lifetime plans recover a lost response once, even with no lifetime expiry', async () => {
  for (const [plan, months, cost, amount, discount, rate] of [
    ['quarter',3,15000,22500,2500,10], ['halfYear',6,30000,40500,4500,10], ['lifetime',null,55000,84150,14850,15],
    ['lifetime',null,55000,63750,11250,15]
  ]) {
    const lifetime = plan === 'lifetime'
    const row = { ...order, plan, amount, discount_amount: discount, plan_discount_percent: rate,
      retail_list_amount: amount + discount, mod_state: 'queued', mod_links: null }
    const db = modOrderDb(row)
    const expires_at = lifetime ? null : new Date(Date.now()+months*30*86400000).toISOString()
    const receipt = { ...profile, ...links, is_trial:false, is_lifetime:lifetime, expires_at,
      months, amount_vnd:cost, note:'Don #42', cert_url:'broken', has_gold:true }
    const calls = []
    const send = async (url, init) => {
      const path = url.split('/').pop()
      calls.push(path)
      if (path === 'me') return Response.json({balance_vnd:cost})
      if (path === 'lookup') return Response.json(calls.includes('activate') ? receipt : profile)
      if (path === 'activate') throw Error('lost_response')
      if (path === 'history?limit=50')
        return Response.json({history:[{...receipt, activated_at:row.mod_started_at}]})
      assert.fail('unexpected request')
    }
    await fulfillMod(db, 42, 'key', send)
    await fulfillMod(db, 42, 'key', send)
    assert.deepEqual(calls, ['me','lookup','activate','history?limit=50','lookup'])
    assert.equal(row.mod_state,'ready')
    assert.deepEqual(row.mod_links, links)
  }
})

test('lifetime recovery requires a unique matching lifetime activation, active owner and no newer subscription', async () => {
  const { paid, row, active, run } = paidRecovery()
  Object.assign(paid, {plan:'lifetime', amount:84150, discount_amount:14850, plan_discount_percent:15})
  Object.assign(row, {is_lifetime:true, months:null, expires_at:null, amount_vnd:55000})
  Object.assign(active, {is_lifetime:true, expires_at:null})
  assert.deepEqual(await run([row]), links)
  assert.deepEqual(await run([row], {...active, is_lifetime:undefined}), links)
  for (const patch of [
    {uid:'foreign'}, {username:'different'}, {amount_vnd:45000}, {is_trial:true}, {is_lifetime:false},
    {is_lifetime:undefined}, {note:'Don #420'}, {status:'failed'}, {activated_at:null}
  ]) await assert.rejects(run([{...row,...patch}]))
  for (const patch of [
    {uid:'foreign'}, {username:'different'}, {is_lifetime:false}, {has_gold:false},
    {expires_at:new Date(Date.now()+86400000).toISOString()}, {dns_guide_url:null}
  ]) await assert.rejects(run([row], {...active,...patch}))
  await assert.rejects(run([row,row]), /ambiguous_history/)
  await assert.rejects(run([row,{...row,note:'Don #43',activated_at:new Date().toISOString()}]), /history_mismatch/)
})

test('no-expiry Gold only restores a stored lifetime receipt for the latest verified buyer, never a trial', async () => {
  const purchase = { ...order, user_id:'owner', plan:'lifetime',mod_state:'ready',mod_links:links }
  for (const is_lifetime of [true, undefined]) {
    const provider = { expires_at:null, is_lifetime }
    const { read, calls } = activeTrial({}, [purchase], provider)
    for (const readOnly of [true,false]) {
      assert.deepEqual(await read('fresh','owner',readOnly), {
        links, plan:'lifetime', orderCode:42, expiresAt:null, accountReceipt:true
      })
      assert.equal((await read('fresh','stranger',readOnly)).links, undefined)
      assert.equal((await read('original',null,readOnly)).links, undefined)
    }
    assert.ok(calls.every(path => path === 'lookup'))
    for (const patch of [{plan:'month'},{user_id:'other'},{mod_state:'review'},{paid_at:null},{mod_uid:'other'}]) {
      const denied = activeTrial({}, [{...purchase,...patch}], provider)
      assert.equal((await denied.read('fresh','owner')).links, undefined)
    }
  }
  const inactive = activeTrial({}, [purchase], {expires_at:null,is_lifetime:false})
  assert.equal((await inactive.read('fresh','owner')).links, undefined)
})

test('a valid DNS survives an empty certificate or an envelope success flag, but mismatched receipts fail', async () => {
  const data = { ...profile, is_trial:false, is_lifetime:true, amount_vnd:55000, success:undefined, ...links, cert_url:'' }
  const run = patch => issueMod(profile, 'lifetime', 'key', async () => Response.json({
    success:true, data:{...data,...patch}
  }))
  assert.deepEqual(await run({}), links)
  for (const patch of [{uid:'other'}, {success:false}, {is_lifetime:false}, {amount_vnd:15000}, {dns_guide_url:'broken'}])
    await assert.rejects(run(patch))
})

test('Mod batch-1 mode activates 1 month for year and lifetime, recovers, and restores receipts', async () => {
  const dns = { ...links, dns_install_url: 'https://manhlocket.click/install/batch1' }
  const expires_at = new Date(Date.now() + 30 * 86400000).toISOString()
  for (const [plan, amount, list] of [['year', 65000, 65000], ['lifetime', 75000, 75000]]) {
    for (const balance of [4999, 5000]) {
      const row = {
        ...order, plan, amount, retail_list_amount: list, discount_amount: 0,
        plan_discount_percent: null, coupon_code: null, wallet_paid_at: order.paid_at,
        mod_state: 'queued', mod_links: null
      }
      const db = modOrderDb(row, true)
      const calls = []
      await fulfillMod(db, row.order_code, 'key', async (url, init) => {
        const path = url.split('/').pop()
        calls.push(path)
        if (path === 'me') return Response.json({ balance_vnd: balance })
        if (path === 'lookup') return Response.json(profile)
        assert.deepEqual(JSON.parse(init.body), { target: '@tester', months: 1, note: 'Don #42' })
        return Response.json({ ...result, ...dns, months: 1, is_lifetime: false, cost_vnd: 5000, expires_at })
      })
      const funded = balance >= 5000
      assert.equal(row.mod_state, funded ? 'ready' : 'refunded')
      assert.equal(row.granted_months, funded ? 1 : undefined)
      assert.deepEqual(db.credits, funded ? [] : [amount])
      assert.deepEqual(row.mod_links, funded ? dns : null)
      assert.deepEqual(calls, funded ? ['me', 'lookup', 'activate'] : ['me'])
    }
    const lostRow = {
      ...order, plan, amount, retail_list_amount: list, discount_amount: 0,
      plan_discount_percent: null, coupon_code: null, payment_link_id: 'qr',
      mod_state: 'queued', mod_links: null
    }
    const lostDb = modOrderDb(lostRow, true)
    const lostReceipt = { ...profile, ...dns, is_trial: false, is_lifetime: false, expires_at,
      months: 1, amount_vnd: 5000, note: 'Don #42', has_gold: true }
    let lostCalls = 0
    await fulfillMod(lostDb, lostRow.order_code, 'key', async (url) => {
      const path = url.split('/').pop()
      lostCalls++
      if (path === 'me') return Response.json({ balance_vnd: 5000 })
      if (path === 'lookup') return Response.json(lostCalls > 2 ? lostReceipt : profile)
      if (path === 'activate') throw Error('lost_response')
      return Response.json({ history: [{ ...lostReceipt, activated_at: lostRow.mod_started_at }] })
    })
    assert.equal(lostRow.mod_state, 'ready')
    assert.equal(lostRow.granted_months, 1)
    assert.deepEqual(lostRow.mod_links, dns)

    const purchase = { ...order, user_id: 'owner', plan, mod_state: 'ready', mod_links: links, granted_months: 1 }
    const { read } = activeTrial({}, [purchase], { expires_at, is_lifetime: false })
    assert.deepEqual(await read('fresh', 'owner', true), {
      links, plan, orderCode: 42, expiresAt: expires_at, accountReceipt: true, grantedMonths: 1
    })
  }
  const failRow = { ...order, plan: 'year', mod_state: 'queued', payment_link_id: 'qr' }
  const failDb = modOrderDb(failRow, true)
  failDb.rpc = async (name) => name === 'fulfillment_batch_flag' ? { data: null, error: Error('db_down') } : { data: false }
  await fulfillMod(failDb, failRow.order_code, 'key', async () => assert.fail('must not call provider'))
  assert.equal(failRow.mod_state, 'review')
})
