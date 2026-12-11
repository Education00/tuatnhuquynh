const catalog = Object.freeze({
 'gold-1': {months:1,amount:10000}, 'gold-3': {months:3,amount:25000},
 'gold-6': {months:6,amount:50000}, 'gold-12': {months:12,amount:85000}
})
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
const support = 'https://zalo.me/0369587039'
const validPlan = p => typeof p === 'string' && Object.hasOwn(catalog,p)
const body = (status, data) => ({status,data})
const fail = (status,error)=>body(status,{error})

/*
  Transport-independent staging implementation.
  Orders dependency must atomically reserve unique provider order codes and
  lock payment creation by request ID. A separate Gold namespace/configuration
  is required; the router never calls the Mod order API.
*/
export function checkout({orders, provider, enabled = false, now = Date.now}) {
  const summary = o => ({orderCode:String(o.code),plan:o.plan,amount:o.amount,months:catalog[o.plan].months})
  const receipt = o => body(200,{...summary(o),state:'paid',method:o.walletPaid?'wallet':'qr',support})
  const validOrder = o => o && validPlan(o.plan) && catalog[o.plan].amount===o.amount &&
    Number.isSafeInteger(o.code) && o.code>0 && uuid.test(o.token)
  return async function handle(a) {
    if (!a || !['begin','read','confirm_qr'].includes(a.action)) return fail(400,'invalid_action')
    if (!enabled && a.action!=='read') return fail(503,'gold_not_open')
    try {
      if (a.action==='begin') {
        if (!validPlan(a.plan)||typeof a.requestId!=='string'||!uuid.test(a.requestId))
          return fail(400,'invalid_order')
        const spec=catalog[a.plan]
        const o=await orders.reserve({requestId:a.requestId,plan:a.plan,amount:spec.amount})
        if (!validOrder(o)||o.plan!==a.plan) return fail(409,'order_conflict')
        return body(200,{...summary(o),checkoutPath:'/gold-payment.html#'+o.token})
      }
      if (typeof a.token!=='string'||!uuid.test(a.token)) return fail(400,'invalid_token')
      const o=await orders.byToken(a.token)
      if (!o) return fail(404,'order_not_found')
      if (!validOrder(o)||o.token!==a.token) return fail(409,'order_conflict')
      if (o.paidAt) return receipt(o)
      if (!o.payment && o.expiresAt<=now()) return body(200,{...summary(o),state:'expired'})
      if (!o.payment && a.action==='read') return body(200,{...summary(o),state:'choose'})
      const payment=o.payment ?? await orders.ensurePayment(o, async locked => {
        if (locked.expiresAt<=now()) return null
        const q=await provider.create({
          orderCode:locked.code,amount:locked.amount,
          description:'G'+locked.code.toString(36).toUpperCase(),
          expiredAt:Math.floor(locked.expiresAt/1000)
        })
        if (q.orderCode!==locked.code||q.amount!==locked.amount||
            typeof q.paymentLinkId!=='string'||!q.paymentLinkId||
            typeof q.qrCode!=='string'||!q.qrCode)
          throw new Error('payment_mismatch')
        const str = (v, n) => typeof v==='string' ? v.trim().slice(0,n) : ''
        const bin=str(q.bin,12),account=str(q.accountNumber,36),
          name=str(q.accountName,100),description=str(q.description,100)
        return {id:q.paymentLinkId,qr:q.qrCode,transfer:{bin,account,name,description}}
      })
      if (!payment) return body(200,{...summary(o),state:'expired'})
      const s=await provider.get(payment.id)
      if (s.id!==payment.id||s.orderCode!==o.code||s.amount!==o.amount)
        return fail(502,'payment_mismatch')
      if (s.status==='PAID' && s.amountPaid!==o.amount) return fail(502,'payment_mismatch')
      if (s.status==='PAID' && s.amountPaid===o.amount && s.amountRemaining===0) {
        await orders.markPaid(o,payment.id)
        return receipt(o)
      }
      if (s.status==='PAID' || s.amountPaid > 0)
        return body(200,{...summary(o),state:'review'})
      if (o.expiresAt<=now()||['EXPIRED','CANCELLED','FAILED'].includes(s.status))
        return body(200,{...summary(o),state:'expired'})
      if (s.status!=='PENDING') return fail(502,'payment_unavailable')
      return body(200,{...summary(o),state:'pending',qr:payment.qr,transfer:payment.transfer??null,expiresAt:o.expiresAt})
    } catch {
      return fail(503,'payment_unavailable')
    }
  }
}
