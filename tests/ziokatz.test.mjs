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
test('no order on insufficient balance, unknown cost or negative margin', async () => {
  const item = { kind: 'dns', product: 'wink', package: '1month', amount: 6000 }
  for (const [balanceVnd, priceVnd, ok] of [
    [5000, 6000, false],
    [9000, 10000, false],
    [8000, null, false],
    [6000, 6000, true]
  ]) {
    const api = {
      account: async () => ({ account: { balanceVnd } }),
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
