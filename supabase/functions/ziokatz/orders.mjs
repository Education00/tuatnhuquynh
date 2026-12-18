import { delivery, goldResult, referral } from './provider.mjs'
import { paymentState } from '../_shared/payment-state.mjs'

export async function startGold(db, api, owner, body) {
  const link = referral(body.referralLink)
  if (!link) throw Error('invalid_link')
  const { data: gold, error } = await db
    .from('gold_qr_orders')
    .select('request_id,plan,amount,paid_at,wallet_paid_at,order_code')
    .eq('user_id', owner)
    .eq('order_code', body.code)
    .eq('zio_eligible', true)
    .maybeSingle()
  if (error || !gold || !(gold.paid_at || gold.wallet_paid_at) || !/^gold-(1|2|3|6|12)$/.test(gold.plan))
    throw Error('not_available')
  const months = Number(gold.plan.slice(5))
  const prices = await api.goldPackages()
  if (!prices.enabled || !prices.packages.some((p) => p.months === months)) throw Error('not_available')
  // The unique gold_id allows a single submission even across devices.
  const { data, error: conflict } = await db
    .from('zio_orders')
    .insert({
      gold_id: gold.request_id,
      user_id: owner,
      kind: 'gold',
      product: gold.plan,
      order_code: gold.order_code,
      title: 'Locket Gold · ' + months + ' tháng',
      amount: gold.amount,
      state: 'sending',
      paid_at: gold.paid_at || gold.wallet_paid_at
    })
    .select()
    .single()
  if (conflict) throw Error('check_history')
  let update
  try {
    update = goldResult(await api.goldBuy(link, months, data.id))
  } catch {
    update = { state: 'review' }
  }
  return change(db, data, update)
}

async function change(db, row, values) {
  const { data, error } = await db
    .from('zio_orders')
    .update(values)
    .eq('id', row.id)
    .eq('state', row.state)
    .select()
    .maybeSingle()
  if (error || !data) throw Error('check_history')
  return data
}

export async function refresh(db, payos, api, row) {
  if (row.kind === 'gold' && row.state === 'pending' && row.job_id) {
    const job = await api.goldJob(row.job_id)
    const result = goldResult({ jobId: row.job_id, ...job })
    if (result.job_id && result.job_id !== row.job_id) throw Error('job_mismatch')
    return change(db, row, { state: result.state })
  }
  if (row.state !== 'unpaid' || !row.payment_link_id || !['dns', 'shop'].includes(row.kind)) return row
  const status = paymentState(row, await payos.paymentRequests.get(row.payment_link_id))
  if (status === 'closed') return change(db, row, { state: 'closed' })
  if (status !== 'paid') return row
  // Atomically claim before any non-idempotent supplier request. Never repeat an ambiguous POST.
  const claimed = await change(db, row, { state: 'sending', paid_at: new Date().toISOString() })
  let values
  try {
    const result =
      row.kind === 'dns'
        ? await api.dnsBuy(row.product, row.package, 'HA' + row.order_code)
        : await api.shopBuy(row.product, row.customer_input || '')
    values = { state: 'ready', delivery: delivery(result, row.kind) }
  } catch {
    values = { state: 'review' }
  }
  return change(db, claimed, values)
}

export function receipt(row) {
  const { id, order_code, title, amount, state, kind, delivery } = row
  return { id, order_code, title, amount, state, kind, delivery: state === 'ready' ? delivery : null }
}
