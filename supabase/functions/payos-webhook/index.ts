import { fulfillMod } from '../_shared/mod-activation.mjs'
import { fulfillGoldByCode } from '../ziokatz/orders.mjs'
import { provider as zio } from '../ziokatz/provider.mjs'
import { clients } from '../_shared/clients.ts'
import { paymentTables, reconcile } from '../_shared/reconcile.ts'
import { verifiedWebhook } from '../_shared/payment-state.mjs'

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const c = clients()
  if (!c) return new Response(null, { status: 503 })
  let data
  try {
    data = await c.payos.webhooks.verify(await req.json())
  } catch {
    return new Response(null, { status: 400 })
  }
  if (data.code !== '00' || data.currency !== 'VND') return Response.json({ ok: true })
  try {
    for (const table of paymentTables) {
      const orders = c.db.from(table)
      const { data: row, error } = await orders
        .select('order_code,amount,payment_link_id,paid_at')
        .eq('order_code', data.orderCode)
        .maybeSingle()
      if (error) throw error
      if (!row) continue
      if (row.paid_at) break
      if (verifiedWebhook(row, data)) {
        const saved = await orders
          .update({ paid_at: new Date().toISOString() })
          .eq('order_code', data.orderCode)
          .eq('payment_link_id', data.paymentLinkId)
          .eq('amount', data.amount)
          .is('paid_at', null)
        if (saved.error) throw saved.error
      } else {
        await reconcile(c, table, row.order_code)
      }
      if (table === 'locket_orders') await fulfillMod(c.db, row.order_code)
      if (table === 'gold_qr_orders') {
        const zioKey = Deno.env.get('ZIOKATZ_API_KEY')?.trim()
        if (zioKey) await fulfillGoldByCode(c.db, zio(zioKey), row.order_code).catch(() => null)
      }
      break
    }
    return Response.json({ ok: true })
  } catch {
    return new Response(null, { status: 503 })
  }
})
