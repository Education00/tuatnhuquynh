import { paymentState, checkoutUrl } from '../_shared/payment-state.mjs'

const catalog = Object.freeze({
  'gold-1': { months: 1, amount: 10000 },
  'gold-2': { months: 2, amount: 20000 },
  'gold-3': { months: 3, amount: 30000 },
  'gold-6': { months: 6, amount: 50000 },
  'gold-12': { months: 12, amount: 90000 }
})
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
const support = 'https://zalo.me/0369587039'
const validPlan = (p) => typeof p === 'string' && Object.hasOwn(catalog, p)
const body = (status, data) => ({ status, data })
const fail = (status, error) => body(status, { error })

export function checkout({ orders, provider, enabled = false, now = Date.now }) {
  const summary = (o) => ({
    orderCode: String(o.code),
    plan: o.plan,
    baseAmount: o.baseAmount,
    discountAmount: o.discountAmount,
    amount: o.amount,
    months: catalog[o.plan].months
  })
  const receipt = (o) =>
    body(200, { ...summary(o), state: 'paid', method: o.amount === 0 ? 'free' : o.walletPaid ? 'wallet' : 'qr', support })
  const validOrder = (o) =>
    o &&
    validPlan(o.plan) &&
    (catalog[o.plan].amount === o.baseAmount || ({ 'gold-3': 25000, 'gold-12': 85000 })[o.plan] === o.baseAmount && o.baseAmount != null) &&
    Number.isSafeInteger(o.amount) &&
    Number.isSafeInteger(o.discountAmount) &&
    (o.amount >= 2000 || (o.amount === 0 && o.paidAt && !o.payment && !o.walletPaid)) &&
    o.discountAmount >= 0 &&
    o.amount === o.baseAmount - o.discountAmount &&
    Number.isSafeInteger(o.code) &&
    o.code > 0 &&
    uuid.test(o.token)
  return async function handle(a) {
    if (!a || !['begin', 'quote', 'catalog', 'read', 'confirm_qr'].includes(a.action))
      return fail(400, 'invalid_action')
    if (!enabled && a.action !== 'read') return fail(503, 'gold_not_open')
    try {
      if (a.action === 'catalog') {
        const plans = await Promise.all(
          Object.keys(catalog).map((plan) => orders.quote({ plan, promo: null }))
        )
        if (plans.some((q) => !q || q.error)) throw Error('quote_unavailable')
        return body(200, { plans })
      }
      if (a.action === 'begin' || a.action === 'quote') {
        if (!validPlan(a.plan) || (a.promo != null && (typeof a.promo !== 'string' || a.promo.length > 40)))
          return fail(400, 'invalid_order')
        const promo = a.promo?.trim().toUpperCase() || null
        if (a.action === 'quote') {
          const q = await orders.quote({ plan: a.plan, promo })
          if (q?.error === 'invalid_promo' || q?.error === 'invalid_plan') return fail(400, q.error)
          if (!q || q.error || q.plan !== a.plan) throw new Error('quote_unavailable')
          return body(200, q)
        }
        if (
          typeof a.requestId !== 'string' ||
          !uuid.test(a.requestId) ||
          (a.expectedAmount != null &&
            (!Number.isSafeInteger(a.expectedAmount) || (a.expectedAmount !== 0 && a.expectedAmount < 2000) || a.expectedAmount > 90000))
        )
          return fail(400, 'invalid_order')
        const res = await orders.reserve({
          requestId: a.requestId,
          plan: a.plan,
          promo,
          expectedAmount: a.expectedAmount ?? null
        })
        if (res?.error) {
          const statuses = {
            invalid_promo: 400,
            invalid_plan: 400,
            price_changed: 409,
            order_conflict: 409,
            rate_limit: 429,
            gold_not_open: 503
          }
          if (Object.hasOwn(statuses, res.error)) return fail(statuses[res.error], res.error)
          throw new Error('not_reserved')
        }
        const o = res?.order
        if (!validOrder(o) || o.plan !== a.plan || o.promo !== promo) return fail(409, 'order_conflict')
        return body(200, { ...summary(o), checkoutPath: '/gold-payment.html#' + o.token })
      }
      if (typeof a.token !== 'string' || !uuid.test(a.token)) return fail(400, 'invalid_token')
      const o = await orders.byToken(a.token)
      if (!o) return fail(404, 'order_not_found')
      if (!validOrder(o) || o.token !== a.token) return fail(409, 'order_conflict')
      if (o.paidAt) return receipt(o)
      if (!o.payment && o.expiresAt <= now()) return body(200, { ...summary(o), state: 'expired' })
      if (!o.payment && a.action === 'read') return body(200, { ...summary(o), state: 'choose' })
      const payment =
        o.payment ??
        (await orders.ensurePayment(o, async (locked) => {
          if (locked.expiresAt <= now()) return null
          const q = await provider.create({
            orderCode: locked.code,
            amount: locked.amount,
            description: 'G' + locked.code.toString(36).toUpperCase(),
            expiredAt: Math.floor(locked.expiresAt / 1000)
          })
          if (
            q.orderCode !== locked.code ||
            q.amount !== locked.amount ||
            typeof q.paymentLinkId !== 'string' ||
            !q.paymentLinkId ||
            typeof q.qrCode !== 'string' ||
            !q.qrCode
          )
            throw new Error('payment_mismatch')
          const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
          const bin = str(q.bin, 12),
            account = str(q.accountNumber, 36),
            name = str(q.accountName, 100),
            description = str(q.description, 100)
          return { id: q.paymentLinkId, qr: q.qrCode, transfer: { bin, account, name, description } }
        }))
      if (!payment) return body(200, { ...summary(o), state: 'expired' })
      const s = await provider.get(payment.id)
      const state = paymentState({ order_code: o.code, amount: o.amount, payment_link_id: payment.id }, s)
      if (state === 'paid') {
        await orders.markPaid(o, payment.id)
        return receipt(o)
      }
      if (state === 'review') return body(200, { ...summary(o), state: 'review' })
      if (state === 'closed') await orders.close(o, payment.id)
      if (o.expiresAt <= now() || state === 'closed') return body(200, { ...summary(o), state: 'expired' })
      if (!payment.qr) {
        return body(200, {
          ...summary(o),
          state: 'hosted',
          checkoutUrl: checkoutUrl(payment.id),
          expiresAt: o.expiresAt
        })
      }
      return body(200, {
        ...summary(o),
        state: 'pending',
        qr: payment.qr,
        transfer: payment.transfer ?? null,
        expiresAt: o.expiresAt
      })
    } catch {
      return fail(503, 'payment_unavailable')
    }
  }
}
