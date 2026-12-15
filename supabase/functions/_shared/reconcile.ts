import type { Clients } from './clients.ts'
import { paymentState, checkoutUrl } from './payment-state.mjs'

export const paymentTables = ['locket_orders', 'wallet_topups', 'gold_qr_orders'] as const
export type PaymentTable = (typeof paymentTables)[number]

export async function reconcile(c: Clients, table: PaymentTable, code: number) {
  const db = c.db.from(table)
  const { data: row, error } = await db.select('*').eq('order_code', code).maybeSingle()
  if (error || !row) throw new Error('order_unavailable')
  if (row.paid_at || row.wallet_paid_at) return 'paid'
  const now = new Date().toISOString()
  // Never release a claim on timeout, only on a definite "link not found".
  let link
  try {
    link = await c.payos.paymentRequests.get(row.payment_link_id || code)
  } catch (cause) {
    const detail = (cause as { desc?: string })?.desc ?? ''
    if (row.payment_link_id || !/^(Mã thanh toán không tồn tại|Payment link not found)[.!]?$/i.test(detail))
      throw cause
    if ((table === 'gold_qr_orders' || table === 'locket_orders') && row.qr_claim_at && Date.now() - Date.parse(row.qr_claim_at) > 60_000) {
      const cleared = await db
        .update({ qr_claim_at: null, checked_at: now })
        .eq('order_code', code)
        .eq('qr_claim_at', row.qr_claim_at)
        .is('payment_link_id', null)
        .is('paid_at', null)
      if (cleared.error) throw cleared.error
      return 'missing'
    }
    return 'unavailable'
  }
  const state = paymentState(row, link)
  const change: Record<string, unknown> = { checked_at: now }
  if (!row.payment_link_id) {
    change.payment_link_id = link.id
    if (table !== 'gold_qr_orders') change.checkout_url = checkoutUrl(link.id)
  }
  if (state === 'paid') change.paid_at = now
  if (state === 'closed') {
    change.closed_at = row.closed_at || now
    if (!row.expires_at || row.expires_at > now) change.expires_at = now
  }
  let update = db.update(change).eq('order_code', code).eq('amount', link.amount).is('paid_at', null)
  if (table === 'gold_qr_orders') update = update.is('wallet_paid_at', null).not('qr_claim_at', 'is', null)
  update = row.payment_link_id ? update.eq('payment_link_id', link.id) : update.is('payment_link_id', null)
  const saved = await update
  if (saved.error) throw saved.error
  return state
}
