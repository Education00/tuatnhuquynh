import test from 'node:test'
import assert from 'node:assert/strict'
import {
  packages,
  apps,
  canSupply,
  provider,
  goldAccount,
  goldResult,
  delivery,
  GoldAuthError,
  normalizePhone,
  maskPhone,
  parseGoldLogin,
  parseGoldToken
} from '../supabase/functions/ziokatz/provider.mjs'
import { startGold, refresh, receipt } from '../supabase/functions/ziokatz/orders.mjs'

test('only verified retail responses for the requested app enter the catalog', () => {
  const raw = { app: 'spotify', packages: [{ id: '1month', priceVnd: 25000 }] }
  assert.equal(Object.keys(apps).length, 12)
  for (const value of [true, null, undefined])
    assert.deepEqual(packages({ ...raw, isCtvPricing: value }, 'spotify'), [])
  raw.isCtvPricing = false
  assert.deepEqual(packages(raw, 'youtube'), [])
  assert.equal(packages(raw, 'spotify')[0].amount, 25000)
  for (const app of ['locket', 'locket-vip', 'mod', 'constructor'])
    assert.deepEqual(packages({ ...raw, app }, app), [])
})
test('checkout ignores credit but still rejects unknown costs and negative margins', async () => {
  const item = { kind: 'dns', product: 'wink', package: '1month', amount: 6000 }
  for (const [balanceVnd, priceVnd, ok] of [
    [0, 6000, true],
    [9000, 10000, false],
    [8000, null, false],
    [6000, 6000, true]
  ]) {
    const api = {
      account: async () => assert.fail('checkout must not query CTV credit'),
      dnsPackages: async () => ({ app: 'wink', packages: [{ id: '1month', priceVnd }] })
    }
    assert.equal(await canSupply(api, item), ok)
  }
})
const connectionId = 'a1234567-1234-4567-8123-0123456789ab'
test('Gold status only exposes the connection handle and local id', async () => {
  const result = { connectionId, username: 'fixture', state: 'ready' }
  const db = { rpc: async (name, args) => {
    assert.equal(name,'gold_account_status')
    assert.deepEqual(args, {p_owner:'owner'})
    return {data:{...result, accountToken:'acc_private', sessionToken:'private'}}
  }}
  assert.deepEqual(await goldAccount(db,'owner'),result)
  for (const state of ['unlinked','expired','verification_required']) {
    result.state = state
    assert.deepEqual(await goldAccount(db,'owner'),{state:'unlinked'})
  }
})

test('Gold sends only the provider-issued account token and duration with a stable idempotency key', async () => {
  const accountToken = 'acc_fixture'
  const api = provider('private', async (url, opt) => {
    assert.equal(url, 'https://ziokatzhub.online/api/v1/gold/buy')
    assert.equal(opt.headers['Idempotency-Key'], 'stable')
    assert.equal(opt.headers['X-Api-Key'], 'private')
    assert.equal(opt.redirect, 'error')
    assert.deepEqual(JSON.parse(opt.body), { accountToken, months: 2 })
    return Response.json({ success: true, jobId: 123 })
  })
  for (const value of ['https://locket.camera/referrals/test', 'lkt_secret', connectionId, 'acc_', null])
    assert.throws(() => api.goldBuy(value, 2, 'stable'), /invalid_gold_order/)
  assert.deepEqual(goldResult(await api.goldBuy(accountToken, 2, 'stable')), { job_id: '123', state: 'pending' })
  assert.equal(goldResult({ job: { status: 'completed' } }).state, 'ready')
  assert.equal(goldResult({ job: { status: 'failed' } }).state, 'failed')
})
test('unpaid Gold or an unrelated plan cannot be activated', async () => {
  for (const data of [null, { plan: 'gold-1', gold_connection_id: connectionId },
    { plan: 'month', paid_at: 'now', gold_connection_id: connectionId },
    { plan: 'gold-1', paid_at: 'now', gold_connection_id: 'other' }]) {
    const db = {
      from(table) {
        assert.equal(table, 'gold_qr_orders')
        return this
      },
      select() {
        return this
      },
      eq() {
        return this
      },
      maybeSingle() {
        return { data }
      }
    }
    await assert.rejects(
      startGold(db, {}, 'owner', { code: 123, connectionId }),
      /not_available/
    )
  }
})
test('only a single verified payment can submit a DNS purchase, even on timeout', async () => {
  const row = {
    kind: 'dns',
    product: 'youtube',
    package: '1month',
    state: 'unpaid',
    order_code: 10,
    amount: 10000,
    payment_link_id: 'abc',
    id: 'x'
  }
  let state = 'unpaid',
    calls = 0
  const db = {
    from() {
      return {
        update(values) {
          this.values = values
          return this
        },
        eq(k, v) {
          if (k === 'state') this.expected = v
          return this
        },
        select() {
          return this
        },
        maybeSingle() {
          if (state !== this.expected) return {}
          state = this.values.state
          return { data: { ...row, ...this.values } }
        }
      }
    }
  }
  const api = {
    account: async () => ({ account: { balanceVnd: 10000 } }),
    dnsPackages: async (app) => ({ app, packages: [{ id: '1month', priceVnd: 10000 }] }),
    async dnsBuy() {
      calls++
      throw Error('timeout')
    }
  }
  const link = {
    id: 'abc',
    orderCode: 10,
    amount: 10000,
    status: 'PAID',
    amountPaid: 9000,
    amountRemaining: 1000
  }
  const payos = { paymentRequests: { get: async () => link } }
  assert.equal((await refresh(db, payos, api, row)).state, 'unpaid')
  assert.equal(calls, 0)
  Object.assign(link, { amountPaid: 10000, amountRemaining: 0 })
  await Promise.allSettled([refresh(db, payos, api, row), refresh(db, payos, api, row)])
  assert.equal(state, 'review')
  assert.equal(calls, 1)
})
test('receipts omit provider data and reject unsafe install hosts', () => {
  assert.throws(() =>
    delivery({ safariQuickInstall: 'https://ziokatzhub.online.example.com/install' }, 'dns')
  )
  const url = 'https://dns.ziokatzhub.online/test'
  assert.deepEqual(delivery({ key: { dohUrl: url }, secret: 'no' }, 'dns'), { dohUrl: url })
  assert.equal(receipt({ state: 'sending', delivery: { dohUrl: url }, user_id: 'private' }).delivery, null)
  assert.equal(receipt({ state: 'ready', job_id: 'private' }).job_id, undefined)
})

function storedOrder(initial) {
  let saved = initial
  return {
    current: () => saved,
    from(table) {
      return {
        select() {
          return this
        },
        eq(k, v) {
          if (k === 'state') this.expected = v
          return this
        },
        insert(row) {
          saved = { id: 'request-id', ...row }
          return this
        },
        single() {
          return { data: saved }
        },
        update(values) {
          this.values = values
          return this
        },
        maybeSingle() {
          if (table === 'gold_qr_orders') return { data: initial }
          if (saved.state !== this.expected) return {}
          saved = { ...saved, ...this.values }
          return { data: saved }
        }
      }
    }
  }
}

test('paid DNS refunds immediately with zero credit and never submits after top-up despite concurrent checks', async () => {
  const db = storedOrder({
    id: 'order',
    state: 'unpaid',
    kind: 'dns',
    payment_link_id: 'abc',
    order_code: 12,
    amount: 10000,
    product: 'youtube',
    package: '1month'
  })
  const payos = {
    paymentRequests: {
      get: async () => ({
        id: 'abc',
        orderCode: 12,
        amount: 10000,
        status: 'PAID',
        amountPaid: 10000,
        amountRemaining: 0
      })
    }
  }
  let credit = 0,
    calls = 0
  const api = {
    account: async () => ({ account: { balanceVnd: credit } }),
    dnsPackages: async (app) => ({ app, packages: [{ id: '1month', priceVnd: 9000 }] }),
    dnsBuy: async () => {
      calls++
      return { dohUrl: 'https://dns.ziokatzhub.online/install' }
    }
  }
  const check = () => refresh(db, payos, api, db.current())
  const stopped = await check()
  assert.equal(stopped.state, 'refunded')
  assert.equal(stopped.zio_stop_reason, 'insufficient')
  assert.equal(receipt(stopped).zio_stop_reason, undefined)
  assert.ok(db.current().paid_at)
  assert.equal(calls, 0)
  credit = 9000
  await Promise.allSettled([check(), check()])
  assert.equal((await check()).state, 'refunded')
  assert.equal(calls, 0)
})

test('paid Gold resolves a server token only after claiming, then polls the same job', async () => {
  const db = storedOrder({
    plan: 'gold-1',
    request_id: 'gold-id',
    gold_connection_id: connectionId,
    order_code: 15,
    amount: 0,
    list_amount: 10000,
    paid_at: 'today'
  })
  db.rpc = async (name,args) => {
    assert.equal(name,'gold_fulfillment_token')
    assert.deepEqual(args,{p_order:'request-id'})
    assert.equal(db.current().state, 'sending')
    return { data: 'acc_fixture' }
  }
  let credit = 10000,
    calls = 0
  const api = {
    account: async () => ({ account: { balanceVnd: credit } }),
    goldPackages: async () => ({ enabled: true, packages: [{ months: 1, priceVnd: 10000 }] }),
    goldBuy: async (ref, months, id) => {
      calls++
      assert.deepEqual([ref, months, id], ['acc_fixture', 1, 'request-id'])
      return { jobId: 'job1' }
    },
    goldJob: async () => ({ status: 'completed' })
  }
  const job = await startGold(db, api, 'owner', { code: 15, connectionId })
  assert.equal(receipt(job).customer_input, undefined)
  assert.equal(job.state, 'pending')
  assert.equal(job.customer_input, null)
  assert.equal((await refresh(db, null, api, job)).state, 'ready')
  assert.equal(calls, 1)
})

test('explicit insufficient credit after preflight refunds immediately, ambiguous errors require review', async () => {
  for (const [code, expected, amount] of [
    ['INSUFFICIENT_BALANCE', 'refunded', 20000],
    ['INSUFFICIENT_BALANCE', 'closed', 0],
    ['UNKNOWN', 'review', 20000]
  ]) {
    const db = storedOrder({
      id: 'order',
      state: 'queued',
      paid_at: 'now',
      kind: 'shop',
      product: 'test',
      customer_input: 'private',
      list_amount: 20000,
      amount
    })
    const api = provider('private', async (url) => {
      if (url.endsWith('/me')) return Response.json({ account: { balanceVnd: 20000 } })
      if (url.endsWith('/products'))
        return Response.json({ products: [{ id: 'test', priceVnd: 20000, stockCount: 1 }] })
      return Response.json({ success: false, code }, { status: 400 })
    })
    const result = await refresh(db, null, api, db.current())
    assert.equal(result.state, expected)
    if (code === 'INSUFFICIENT_BALANCE') {
      assert.equal(result.zio_stop_reason, 'insufficient')
      assert.equal(result.customer_input, null)
      assert.equal(receipt(result).zio_stop_reason, undefined)
    }
  }
})

test('wallet and free orders use the retail snapshot for fulfillment, never payOS', async () => {
  for (const amount of [0, 8000]) {
    const db = storedOrder({
      id: 'order', state: 'queued', paid_at: 'today', kind: 'dns', product: 'wink',
      package: '1month', amount, list_amount: 15000, discount_amount: 15000 - amount,
      payment_method: amount ? 'wallet' : 'free'
    })
    let calls = 0
    const api = {
      account: async () => ({ account: { balanceVnd: 12000 } }),
      dnsPackages: async app => ({ app, packages: [{ id: '1month', priceVnd: 12000 }] }),
      dnsBuy: async () => {
        calls++
        return { dohUrl: 'https://dns.ziokatzhub.online/install' }
      }
    }
    const check = () => refresh(db, null, api, db.current())
    await Promise.allSettled([check(), check()])
    const summary = receipt(await check())
    assert.equal(summary.amount, amount)
    assert.equal(summary.discountAmount, 15000 - amount)
    assert.equal(summary.state, 'ready')
    assert.equal(calls, 1)
  }
})

test('queued supplier checks log only a fixed reason and never submit when blocked', async t => {
  const log = t.mock.method(console, 'warn', () => {})
  const row = { id: 'order', kind: 'dns', state: 'queued', paid_at: 'now', product: 'spotify', package: '1month',
    amount: 25000, customer_input: 'private' }
  const db = storedOrder(row)
  const api = {
    dnsPackages: async app => ({ app, packages: [{ id: '1month', priceVnd: 20000 }] }),
    account: async () => ({ account: { balanceVnd: 0 } })
  }
  const stopped = await refresh(db, null, api, db.current())
  assert.equal(stopped.state, 'refunded')
  assert.equal(stopped.zio_stop_reason, 'insufficient')
  assert.deepEqual(log.mock.calls.at(-1).arguments, ['zio_queue: insufficient_credit'])
  const check = async reason => {
    assert.equal(await refresh(null, null, api, row), row)
    assert.deepEqual(log.mock.calls.at(-1).arguments, ['zio_queue: ' + reason])
  }
  api.account = async () => ({ account: {} })
  await check('invalid_balance')
  api.dnsPackages = async () => ({ app: 'spotify', packages: [] })
  await check('offer_unavailable')
  api.account = async () => { throw Error('sensitive error') }
  await check('supplier_read_failed')
  assert.equal(log.mock.callCount(), 4)
})

test('recover one matching active DNS key after timeout without buying again', async () => {
  const row = { id: 'x', kind: 'dns', state: 'queued', paid_at: 'now', product: 'spotify',
    package: '1month', amount: 25000, order_code: 12 }
  const dohUrl = 'https://dns.ziokatzhub.online/test'
  const key = { name: 'HA12', status: 'active', packageId: '1month', targetApps: ['Spotify'], links: { dohUrl } }
  let buys = 0
  for (const keys of [[key], [key,key], [{ ...key, name: 'HA13' }], [{ ...key, status: 'expired' }]]) {
    const db = storedOrder(row)
    const api = {
      dnsPackages: async app => ({ app, packages: [{ id: '1month', priceVnd: 20000 }] }),
      account: async () => ({ account: { balanceVnd: 20000 } }),
      dnsBuy: async () => { buys++; throw Error('timeout') },
      dnsKeys: async () => ({ keys })
    }
    const result = await refresh(db, null, api, row)
    const match = keys.length === 1 && keys[0] === key
    assert.equal(result.state, match ? 'ready' : 'review')
    assert.deepEqual(receipt(result).delivery, match ? { dohUrl } : null)
    await refresh(db, null, api, result)
  }
  assert.equal(buys, 4)
})


test('revoked Gold connection never submits or falls back to the client', async () => {
  const db = storedOrder({id:'order', kind:'gold', product:'gold-1', amount:10000, paid_at:'today',
    state:'queued', customer_input:connectionId})
  db.rpc = async () => ({data:null})
  let calls = 0
  const api = {
    account:async () => ({account:{balanceVnd:10000}}),
    goldPackages:async () => ({enabled:true,packages:[{months:1,priceVnd:6000}]}),
    goldBuy:async () => { calls++ }
  }
  const response = await refresh(db,null,api,db.current())
  assert.equal(response.state,'refunded')
  assert.equal(calls,0)
  assert.equal(response.customer_input,null)
})

test('Zio Gold login and verify-phone calls match API contract and sanitize errors', async () => {
  const calls = []
  let nextResponse = Response.json({ success: true, data: { sessionToken: 'lkt_abc123', needPhoneVerify: true, username: '@locketuser' } })
  const api = provider('zio-secret', async (url, init) => {
    calls.push({ url, method: init.method, key: init.headers['X-Api-Key'], body: JSON.parse(init.body) })
    return nextResponse.clone()
  })
  const login = parseGoldLogin(await api.goldLogin('khach@gmail.com', 'matkhau'), 'khach@gmail.com')
  assert.deepEqual(calls[0], {
    url: 'https://ziokatzhub.online/api/v1/gold/login', method: 'POST', key: 'zio-secret',
    body: { email: 'khach@gmail.com', password: 'matkhau' }
  })
  assert.deepEqual(login, { needPhoneVerify: true, sessionToken: 'lkt_abc123', username: 'locketuser' })

  assert.equal(normalizePhone('0987 654-321'), '0987654321')
  assert.equal(normalizePhone('84987654321'), '+84987654321')
  assert.equal(normalizePhone('abc'), null)
  assert.equal(maskPhone('0987654321'), '09•••••321')

  nextResponse = Response.json({ success: true, data: { sent: true } })
  await api.goldSendOtp('lkt_abc123', '0987654321')
  assert.deepEqual(calls[1].body, { sessionToken: 'lkt_abc123', action: 'send', phone: '0987654321' })
  assert.equal(calls[1].url, 'https://ziokatzhub.online/api/v1/gold/verify-phone')

  nextResponse = Response.json({ success: true, data: { accountToken: 'acc_xyz789', username: 'locketuser' } })
  const verified = parseGoldToken(await api.goldVerifyOtp('lkt_abc123', '0987654321', '123456'), 'fallback')
  assert.deepEqual(calls[2].body, { sessionToken: 'lkt_abc123', action: 'verify', phone: '0987654321', code: '123456' })
  assert.equal(verified.accountToken, 'acc_xyz789')
  assert.equal(verified.username, 'locketuser')
  assert.ok(Date.parse(verified.validUntil) > Date.now() + 60 * 60 * 1000)

  const direct = parseGoldLogin({ accountToken: 'acc_direct1', needPhoneVerify: false, username: 'directuser' }, 'a@b.co')
  assert.equal(direct.needPhoneVerify, false)
  assert.equal(direct.accountToken, 'acc_direct1')

  nextResponse = Response.json({ success: false, code: 'WRONG_PASSWORD', message: 'secret detail' }, { status: 401 })
  await assert.rejects(() => api.goldLogin('khach@gmail.com', 'bad'), err => err instanceof GoldAuthError && err.code === 'invalid_credentials')

  nextResponse = Response.json({ success: false, code: 'OTP_EXPIRED', message: 'secret detail' }, { status: 400 })
  await assert.rejects(() => api.goldVerifyOtp('lkt_abc123', '0987654321', '000000'), err => err instanceof GoldAuthError && err.code === 'invalid_otp')

  nextResponse = Response.json({ success: false, code: 'TOO_MANY_REQUESTS' }, { status: 429 })
  await assert.rejects(() => api.goldSendOtp('lkt_abc123', '0987654321'), err => err instanceof GoldAuthError && err.code === 'rate_limited')
})

test('ziokatz Edge Function keeps sessionToken and accountToken out of browser responses', async () => {
  const { readFileSync } = await import('node:fs')
  const { stripTypeScriptTypes } = await import('node:module')
  const vm = await import('node:vm')
  const source = readFileSync('supabase/functions/ziokatz/index.ts', 'utf8').replace(/^import .*$/gm, '')
  const owner = '11111111-1111-4111-8111-111111111111'
  const challengeId = '22222222-2222-4222-8222-222222222222'
  let rpcCalls = []
  let cleared = 0
  let released = 0
  let verifyMode = 'ok'
  let sendMode = 'ok'
  let serve
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: owner, email_confirmed_at: '2026-01-01' } }, error: null }) },
    rpc: async (name, args) => {
      rpcCalls.push({ name, args })
      if (name === 'gold_auth_begin_login') return { data: true, error: null }
      if (name === 'gold_auth_save_challenge') {
        assert.equal(args.p_session_token, 'lkt_secret')
        return { data: { challengeId, username: 'locketuser', expiresAt: '2099-01-01T00:00:00Z' }, error: null }
      }
      if (name === 'gold_auth_claim_otp_send') return { data: { sessionToken: 'lkt_secret', username: 'locketuser' }, error: null }
      if (name === 'gold_auth_claim_otp_verify') return { data: { sessionToken: 'lkt_secret', username: 'locketuser', attemptsLeft: verifyMode === 'exhaust' ? 0 : 3 }, error: null }
      if (name === 'gold_auth_store_connection') {
        assert.equal(args.p_account_token, 'acc_vault_only')
        return { data: { state: 'ready', connectionId, username: 'locketuser' }, error: null }
      }
      if (name === 'gold_auth_clear_challenge') { cleared++; return { data: null, error: null } }
      if (name === 'gold_auth_release_send') { released++; return { data: null, error: null } }
      if (name === 'gold_account_disconnect') return { data: { state: 'unlinked' }, error: null }
      return { data: null, error: null }
    }
  }
  const fakeProvider = () => ({
    goldLogin: async () => ({ sessionToken: 'lkt_secret', needPhoneVerify: true, username: 'locketuser' }),
    goldSendOtp: async () => { if (sendMode === 'bad_phone') throw new GoldAuthError('invalid_phone'); return { sent: true } },
    goldVerifyOtp: async () => {
      if (verifyMode === 'exhaust') throw new GoldAuthError('invalid_otp')
      return { accountToken: 'acc_vault_only', username: 'locketuser' }
    }
  })
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Deno: { serve: fn => { serve = fn }, env: { get: () => 'key' } },
    Response, TextEncoder, Uint8Array, Array, crypto,
    clients: () => ({ db, payos: {} }), provider: fakeProvider,
    GoldAuthError, normalizePhone, maskPhone, parseGoldLogin, parseGoldToken,
    goldAccount: async () => ({ state: 'unlinked' }), shopDatabase: () => db
  })
  const call = (body) => serve(new Request('https://edge.invalid', {
    method: 'POST', headers: { Origin: 'https://www.huuanh.shop', Authorization: 'Bearer tok' },
    body: JSON.stringify(body)
  }))

  const loginRes = await call({ action: 'gold_login', email: 'khach@gmail.com', password: 'secret' })
  assert.equal(loginRes.status, 200)
  const loginJson = await loginRes.json()
  assert.deepEqual(loginJson, { state: 'phone', challengeId, username: 'locketuser' })
  assert.equal(JSON.stringify(loginJson).includes('lkt_secret'), false)

  sendMode = 'bad_phone'
  assert.equal((await call({ action: 'gold_send_otp', challengeId, phone: '0987654321' })).status, 400)
  assert.equal(released, 1)

  sendMode = 'ok'
  const sendJson = await (await call({ action: 'gold_send_otp', challengeId, phone: '0987654321' })).json()
  assert.deepEqual(sendJson, { state: 'otp', challengeId, phoneMasked: '09•••••321', retryAfter: 30 })

  verifyMode = 'exhaust'
  const exhaustRes = await call({ action: 'gold_verify_otp', challengeId, phone: '0987654321', code: '000000' })
  assert.equal(exhaustRes.status, 401)
  assert.deepEqual(await exhaustRes.json(), { error: 'auth_expired' })
  assert.equal(cleared, 1)

  verifyMode = 'ok'
  const verifyJson = await (await call({ action: 'gold_verify_otp', challengeId, phone: '0987654321', code: '123456' })).json()
  assert.deepEqual(verifyJson, { state: 'ready', connectionId, username: 'locketuser' })
  assert.equal(JSON.stringify(verifyJson).includes('acc_vault_only'), false)
  assert.equal(await (await call({ action: 'gold_disconnect' })).json().then(d => d.state), 'unlinked')
  assert.equal((await call({ action: 'gold_login', email: 'khach@gmail.com', password: 'secret', extra: 1 })).status, 400)
})

test('fulfillGoldByCode activates a queued Gold order once and skips missing or non-queued rows', async () => {
  const { fulfillGoldByCode } = await import('../supabase/functions/ziokatz/orders.mjs')
  const orderId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  let row = {
    id: orderId, kind: 'gold', product: 'gold-1', order_code: 80,
    amount: 0, gold_list_amount: 10000, state: 'queued', paid_at: new Date().toISOString()
  }
  const buys = []
  const db = {
    from(table) {
      assert.equal(table, 'zio_orders')
      return {
        select() { return this },
        eq(col, val) {
          if (col === 'state' && row && row.state !== val) this._miss = true
          return this
        },
        update(values) { this._values = values; return this },
        maybeSingle: async function () {
          if (this._miss || !row) return { data: null, error: null }
          if (this._values) row = { ...row, ...this._values }
          return { data: { ...row }, error: null }
        }
      }
    },
    rpc: async (name, args) => {
      assert.equal(name, 'gold_fulfillment_token')
      assert.deepEqual(args, { p_order: orderId })
      return { data: 'acc_vault_only', error: null }
    }
  }
  const api = {
    account: async () => ({ account: { balanceVnd: 50000 } }),
    goldPackages: async () => ({ enabled: true, packages: [{ months: 1, priceVnd: 10000 }] }),
    goldBuy: async (token, months, id) => {
      buys.push({ token, months, id })
      return { job: { jobId: 'job-80', status: 'pending' } }
    }
  }
  assert.equal(await fulfillGoldByCode(db, api, NaN), null)
  const done = await fulfillGoldByCode(db, api, 80)
  assert.equal(done.state, 'pending')
  assert.equal(done.job_id, 'job-80')
  assert.deepEqual(buys, [{ token: 'acc_vault_only', months: 1, id: orderId }])
  assert.equal(await fulfillGoldByCode(db, api, 80), null)
  assert.equal(buys.length, 1)
})

for (const mode of ['no-credit','declined','expired','job-failed','timeout','free']) {
  test('Gold stops without repurchasing after top-up: '+mode, async () => {
    const db = storedOrder({ id:'gold-id',kind:'gold',product:'gold-1',amount:mode==='free'?0:9000,
      gold_list_amount:10000,state:'queued',customer_input:connectionId,
      paid_at:new Date(Date.now()-(mode==='expired'?121000:0)).toISOString() })
    db.rpc = async () => ({data:'acc_test'})
    let credit = ['no-credit','free'].includes(mode)?0:15000
    let calls = 0
    const api = {
      account: async () => ({account:{balanceVnd:credit}}),
      goldPackages: async () => ({enabled:true,packages:[{months:1,priceVnd:10000}]}),
      async goldBuy() {
        calls++
        if (mode==='timeout') throw Error('no_response')
        if (mode==='declined') return provider('test', async () => Response.json({
          success:false,code:'INSUFFICIENT_BALANCE'
        },{status:402})).goldBuy('acc_test',1,'gold-id')
        return {jobId:'abc',status:'pending'}
      },
      goldJob: async () => ({jobId:'abc',status:'failed',completedAccounts:0})
    }
    const check = () => refresh(db,null,api,db.current())
    await check()
    credit=200000
    await check()
    await check()
    const final = db.current()
    const waits = ['no-credit','declined','free'].includes(mode)
    assert.equal(final.state, waits ? 'waiting' : mode==='timeout' ? 'review' : 'refunded')
    if (waits) assert.equal(final.gold_stop_reason,undefined)
    assert.equal(calls,['declined','job-failed','timeout'].includes(mode)?1:0)
    assert.equal(final.customer_input,null)
    assert.equal(receipt(final).gold_stop_reason,undefined)
  })
}

test('Gold already accepted by Zio is read-only after two minutes, without a second purchase', async () => {
  const db = storedOrder({ id:'gold-id',kind:'gold',state:'pending',job_id:'id-1',amount:8000,
    paid_at:new Date(Date.now()-121000).toISOString() })
  let status='pending', reads=0
  const api = {
    goldJob: async id => { assert.equal(id,'id-1'); reads++; return {jobId:id,status} },
    goldBuy: async () => assert.fail('must not resubmit')
  }
  const check = () => refresh(db,null,api,db.current())
  assert.equal((await check()).state,'pending')
  status='completed'
  assert.equal((await check()).state,'ready')
  assert.equal(reads,2)
  assert.equal(goldResult({status:'failed',completedAccounts:1}).state,'review')
  assert.equal(goldResult({status:'refunded',completedAccounts:0}).state,'failed')
})

test('preset DNS delivery runs only when Zio credit is insufficient and calls dnsBuy when funded', async () => {
  const preset = {
    safariQuickInstall: 'https://dns.ziokatzhub.online/p/fixture-50in1',
    dohUrl: 'https://dns.ziokatzhub.online/doh/fixture-50in1'
  }
  const fresh = {
    safariQuickInstall: 'https://dns.ziokatzhub.online/p/fresh-50in1',
    dohUrl: 'https://dns.ziokatzhub.online/doh/fresh-50in1'
  }
  const makeDb = (row) => {
    const db = storedOrder(row)
    db.rpc = async (name, args) => {
      assert.equal(name, 'zio_preset_delivery')
      assert.deepEqual(args, { p_kind: 'dns', p_product: row.product })
      return { data: row.product === '50in1' ? preset : null, error: null }
    }
    return db
  }
  // 1. Funded balance -> always buy a fresh key via API.
  const fundedDb = makeDb({
    id: 'funded-50in1', kind: 'dns', product: '50in1', package: '1month',
    order_code: 101, state: 'queued', paid_at: 'today', amount: 20000, payment_method: 'wallet'
  })
  let buys = 0
  const fundedApi = {
    account: async () => ({ account: { balanceVnd: 20000 } }),
    dnsPackages: async (app) => ({ app, packages: [{ id: '1month', priceVnd: 20000 }] }),
    dnsBuy: async (product, pkg, name) => {
      buys++
      assert.deepEqual([product, pkg, name], ['50in1', '1month', 'HA101'])
      return fresh
    }
  }
  const fundedDone = await refresh(fundedDb, null, fundedApi, fundedDb.current())
  assert.equal(fundedDone.state, 'ready')
  assert.deepEqual(fundedDone.delivery, fresh)
  assert.equal(buys, 1)

  // 2. Insufficient balance on preflight -> fall back to matching preset without calling dnsBuy.
  for (const pkg of ['1month', '3month', '6month', '1year']) {
    const lowDb = makeDb({
      id: 'low-' + pkg, kind: 'dns', product: '50in1', package: pkg,
      state: 'queued', paid_at: 'today', amount: 20000, payment_method: 'wallet'
    })
    const lowApi = {
      account: async () => ({ account: { balanceVnd: 2000 } }),
      dnsPackages: async (app) => ({ app, packages: [{ id: pkg, priceVnd: 20000 }] }),
      dnsBuy: async () => assert.fail('must not call dnsBuy when credit is below cost')
    }
    const done = await refresh(lowDb, null, lowApi, lowDb.current())
    assert.equal(done.state, 'ready')
    assert.deepEqual(done.delivery, preset)
  }

  // 3. Explicit INSUFFICIENT_BALANCE rejection after preflight -> fall back to matching preset.
  const raceDb = makeDb({
    id: 'race-50in1', kind: 'dns', product: '50in1', package: '1month',
    order_code: 102, state: 'queued', paid_at: 'today', amount: 20000, payment_method: 'wallet'
  })
  const raceApi = provider('private', async (url) => {
    if (url.endsWith('/me')) return Response.json({ account: { balanceVnd: 20000 } })
    if (url.includes('/dns/packages')) return Response.json({ app: '50in1', packages: [{ id: '1month', priceVnd: 20000 }] })
    return Response.json({ success: false, code: 'INSUFFICIENT_BALANCE' }, { status: 400 })
  })
  const raceDone = await refresh(raceDb, null, raceApi, raceDb.current())
  assert.equal(raceDone.state, 'ready')
  assert.deepEqual(raceDone.delivery, preset)

  // 4. Different product without a preset refunds immediately when credit is low.
  const allDb = makeDb({
    id: 'low-all', kind: 'dns', product: 'all', package: '1month',
    state: 'queued', paid_at: 'today', amount: 25000, payment_method: 'wallet'
  })
  const allDone = await refresh(allDb, null, {
    account: async () => ({ account: { balanceVnd: 2000 } }),
    dnsPackages: async (app) => ({ app, packages: [{ id: '1month', priceVnd: 25000 }] }),
    dnsBuy: async () => assert.fail('must not call dnsBuy for underfunded all')
  }, allDb.current())
  assert.equal(allDone.state, 'refunded')
  assert.equal(allDone.zio_stop_reason, 'insufficient')
})

test('Gold batch-1 mode checks gold-1 cost, records granted_months=1, and activates 1 month', async () => {
  for (const product of ['gold-3', 'gold-12']) {
    const row = {
      id: 'batch-' + product, kind: 'gold', product, order_code: 99,
      amount: product === 'gold-3' ? 35000 : 95000, gold_list_amount: product === 'gold-3' ? 35000 : 95000,
      state: 'queued', paid_at: new Date().toISOString(), customer_input: connectionId
    }
    const db = storedOrder(row)
    db.rpc = async (name, args) => {
      if (name === 'fulfillment_batch_flag') {
        assert.deepEqual(args, { p_provider: 'gold' })
        return { data: true, error: null }
      }
      assert.equal(name, 'gold_fulfillment_token')
      assert.equal(db.current().state, 'sending')
      assert.equal(db.current().granted_months, 1)
      return { data: 'acc_vault_only', error: null }
    }
    const buys = []
    const api = {
      account: async () => ({ account: { balanceVnd: 10000 } }),
      goldPackages: async () => ({ enabled: true, packages: [{ months: 1, priceVnd: 10000 }, { months: 3, priceVnd: 30000 }, { months: 12, priceVnd: 90000 }] }),
      goldBuy: async (token, months, id) => {
        buys.push({ token, months, id })
        return { job: { jobId: 'job-batch', status: 'pending' } }
      }
    }
    const done = await refresh(db, null, api, db.current())
    assert.equal(done.state, 'pending')
    assert.equal(done.granted_months, 1)
    assert.deepEqual(buys, [{ token: 'acc_vault_only', months: 1, id: 'batch-' + product }])
  }
  const failRow = {
    id: 'batch-err', kind: 'gold', product: 'gold-6', order_code: 100,
    amount: 55000, gold_list_amount: 55000, state: 'queued', paid_at: new Date().toISOString()
  }
  const failDb = storedOrder(failRow)
  failDb.rpc = async (name) => name === 'fulfillment_batch_flag' ? { data: null, error: Error('db_down') } : { data: null }
  const failApi = {
    account: async () => ({ account: { balanceVnd: 100000 } }),
    goldPackages: async () => ({ enabled: true, packages: [{ months: 1, priceVnd: 10000 }] }),
    goldBuy: async () => assert.fail('must not call goldBuy when batch flag fails')
  }
  assert.equal((await refresh(failDb, null, failApi, failDb.current())).state, 'queued')
})
