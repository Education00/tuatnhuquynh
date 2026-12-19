import test from 'node:test'
import assert from 'node:assert/strict'
import {
  packages,
  apps,
  canSupply,
  provider,
  referral,
  goldResult,
  delivery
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
test('Gold sends only the referral and duration with a stable idempotency key', async () => {
  const link = 'https://locket.camera/referrals/valid'
  assert.equal(referral(link), link)
  assert.equal(referral('https://locket.camera.evil.example/referrals/abc'), null)
  const api = provider('private', async (url, opt) => {
    assert.equal(url, 'https://ziokatzhub.online/api/v1/gold/buy')
    assert.equal(opt.headers['Idempotency-Key'], 'stable')
    assert.equal(opt.headers['X-Api-Key'], 'private')
    assert.equal(opt.redirect, 'error')
    assert.deepEqual(JSON.parse(opt.body), { referralLink: link, months: 2 })
    return Response.json({ success: true, jobId: 123 })
  })
  assert.deepEqual(goldResult(await api.goldBuy(link, 2, 'stable')), { job_id: '123', state: 'pending' })
  assert.equal(goldResult({ job: { status: 'completed' } }).state, 'ready')
  assert.equal(goldResult({ job: { status: 'failed' } }).state, 'review')
})
test('unpaid Gold or an unrelated plan cannot be activated', async () => {
  for (const data of [null, { plan: 'gold-1' }, { plan: 'month', paid_at: 'now' }]) {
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
      startGold(db, {}, 'owner', { code: 123, referralLink: 'https://locket.camera/referrals/user' }),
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

test('paid DNS waits with zero credit and submits once after top-up despite concurrent checks', async () => {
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
  assert.equal((await check()).state, 'queued')
  assert.ok(db.current().paid_at)
  assert.equal((await check()).state, 'queued')
  assert.equal(calls, 0)
  credit = 9000
  await Promise.allSettled([check(), check()])
  assert.equal((await check()).state, 'ready')
  assert.equal(calls, 1)
})

test('paid discounted Gold retains its link privately until funding and then polls the same job', async () => {
  const db = storedOrder({
    plan: 'gold-1',
    request_id: 'gold-id',
    order_code: 15,
    amount: 0,
    list_amount: 10000,
    paid_at: 'today'
  })
  const link = 'https://locket.camera/referrals/abc'
  let credit = 0,
    calls = 0
  const api = {
    account: async () => ({ account: { balanceVnd: credit } }),
    goldPackages: async () => ({ enabled: true, packages: [{ months: 1, priceVnd: 10000 }] }),
    goldBuy: async (ref, months, id) => {
      calls++
      assert.deepEqual([ref, months, id], [link, 1, 'request-id'])
      return { jobId: 'job1' }
    },
    goldJob: async () => ({ status: 'completed' })
  }
  const queued = await startGold(db, api, 'owner', { code: 15, referralLink: link })
  assert.equal(queued.state, 'queued')
  assert.equal(calls, 0)
  assert.equal(receipt(queued).customer_input, undefined)
  credit = 10000
  const job = await refresh(db, null, api, queued)
  assert.equal(job.state, 'pending')
  assert.equal(job.customer_input, null)
  assert.equal((await refresh(db, null, api, job)).state, 'ready')
  assert.equal(calls, 1)
})

test('explicit insufficient credit after preflight returns to queue, ambiguous errors require review', async () => {
  for (const [code, expected] of [
    ['INSUFFICIENT_BALANCE', 'queued'],
    ['UNKNOWN', 'review']
  ]) {
    const db = storedOrder({
      id: 'order',
      state: 'queued',
      paid_at: 'now',
      kind: 'shop',
      product: 'test',
      amount: 20000
    })
    const api = provider('private', async (url) => {
      if (url.endsWith('/me')) return Response.json({ account: { balanceVnd: 20000 } })
      if (url.endsWith('/products'))
        return Response.json({ products: [{ id: 'test', priceVnd: 20000, stockCount: 1 }] })
      return Response.json({ success: false, code }, { status: 400 })
    })
    assert.equal((await refresh(db, null, api, db.current())).state, expected)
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
  const row = { kind: 'dns', state: 'queued', paid_at: 'now', product: 'spotify', package: '1month',
    amount: 25000, customer_input: 'private' }
  const api = {
    dnsPackages: async app => ({ app, packages: [{ id: '1month', priceVnd: 20000 }] }),
    account: async () => ({ account: { balanceVnd: 0 } })
  }
  const check = async reason => {
    assert.equal(await refresh(null, null, api, row), row)
    assert.deepEqual(log.mock.calls.at(-1).arguments, ['zio_queue: ' + reason])
  }
  await check('insufficient_credit')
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
