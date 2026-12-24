import { delivery, goldResult, supplierCost, InsufficientCredit } from './provider.mjs'
import { paymentState } from '../_shared/payment-state.mjs'

function overdue(row) {
  return Date.now() >= Date.parse(row.paid_at || row.wallet_paid_at) + 120000
}

// The trigger credits exactly the original payment and clears the queue payload.
// A free order closes without adding wallet funds.
function stopped(row, reason) {
  // Waiting rows cannot be claimed by the scheduler or a receipt refresh.
  // Postgres enforces the deadline even when this worker's clock differs.
  if (reason === 'insufficient') return { state: 'waiting', customer_input: null }
  return { state: row.amount === 0 ? 'closed' : 'refunded', customer_input: null, gold_stop_reason: reason }
}

function stopZio(row, reason) {
  return { state: row.amount === 0 ? 'closed' : 'refunded', customer_input: null, zio_stop_reason: reason }
}

function goldOutcome(row, result) {
  if (result.state !== 'failed') return result
  return { ...stopped(row, 'failed'), job_id: result.job_id }
}

export async function startGold(db, api, owner, body) {
  const { data: gold, error } = await db
    .from('gold_qr_orders')
    .select('request_id,plan,amount,list_amount,paid_at,wallet_paid_at,order_code,gold_connection_id')
    .eq('user_id', owner)
    .eq('order_code', body.code)
    .eq('zio_eligible', true)
    .maybeSingle()
  if (error || !gold || overdue(gold) || !gold.gold_connection_id || gold.gold_connection_id !== body.connectionId ||
      !(gold.paid_at || gold.wallet_paid_at) || !/^gold-(1|2|3|6|12)$/.test(gold.plan))
    throw Error('not_available')
  const months = Number(gold.plan.slice(5))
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
      state: 'queued',
      customer_input: gold.gold_connection_id,
      gold_list_amount: gold.list_amount,
      paid_at: gold.paid_at || gold.wallet_paid_at
    })
    .select()
    .single()
  if (conflict) throw Error('check_history')
  return fulfill(db, api, data)
}

export async function fulfillGoldByCode(db, api, orderCode) {
  if (!Number.isSafeInteger(orderCode)) return null
  const { data, error } = await db
    .from('zio_orders')
    .select('*')
    .eq('kind', 'gold')
    .eq('order_code', orderCode)
    .eq('state', 'queued')
    .maybeSingle()
  if (error || !data) return null
  return fulfill(db, api, data)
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
    return change(db, row, goldOutcome(row, result))
  }
  if (row.state === 'queued') return fulfill(db, api, row)
  if (row.state !== 'unpaid' || !row.payment_link_id || !['dns', 'shop'].includes(row.kind)) return row
  const status = paymentState(row, await payos.paymentRequests.get(row.payment_link_id))
  if (status === 'closed') return change(db, row, { state: 'closed' })
  if (status !== 'paid') return row
  const paid = await change(db, row, { state: 'queued', paid_at: new Date().toISOString() })
  return fulfill(db, api, paid)
}

export async function existingDnsDelivery(api, row) {
  if (row.kind !== 'dns' || !row.paid_at || !Number.isSafeInteger(row.order_code)) throw Error('order')
  const { keys } = await api.dnsKeys()
  const matches = keys.filter(k => k.name === 'HA' + row.order_code)
  const key = matches[0]
  if (matches.length !== 1 || key.status !== 'active' || key.packageId !== row.package ||
      !Array.isArray(key.targetApps) || key.targetApps.length !== 1 ||
      String(key.targetApps[0]).toLowerCase() !== row.product) throw Error('dns_mismatch')
  return delivery({ key }, 'dns')
}

async function presetDelivery(db, row) {
  if (row.kind !== 'dns' || typeof db?.rpc !== 'function') return null
  const { data, error } = await db.rpc('zio_preset_delivery', { p_kind: row.kind, p_product: row.product })
  if (error || !data) return null
  try {
    return delivery(data, 'dns')
  } catch {
    return null
  }
}

async function goldFirstMonthOnly(db) {
  if (typeof db?.rpc !== 'function') return false
  const { data, error } = await db.rpc('fulfillment_batch_flag', { p_provider: 'gold' })
  if (error) throw Error('batch_config_unavailable')
  return data === true
}

async function fulfill(db, api, row) {
  if (!row.paid_at || row.state !== 'queued') return row
  const gold = row.kind === 'gold'
  if (gold && overdue(row)) return change(db, row, stopped(row, 'timeout'))
  let firstMonthOnly = false
  let insufficient = false
  try {
    if (gold && row.product !== 'gold-1') firstMonthOnly = await goldFirstMonthOnly(db)
    const costProduct = gold && firstMonthOnly ? 'gold-1' : row.product
    const [profile, cost] = await Promise.all([
      api.account(),
      supplierCost(api, { ...row, product: costProduct, amount: row.gold_list_amount ?? row.list_amount ?? row.amount })
    ])
    const credit = profile.account?.balanceVnd
    if (cost == null || !Number.isSafeInteger(credit) || credit < cost) {
      if (cost == null) console.warn('zio_queue: offer_unavailable')
      else if (!Number.isSafeInteger(credit)) console.warn('zio_queue: invalid_balance')
      else if (gold) return change(db, row, stopped(row, 'insufficient'))
      else {
        console.warn('zio_queue: insufficient_credit')
        insufficient = true
      }
      if (!insufficient) return row
    }
  } catch {
    console.warn('zio_queue: supplier_read_failed')
    return row // Read-only preflight failed. The scheduler can safely check again.
  }
  if (insufficient) {
    const preset = row.kind === 'dns' ? await presetDelivery(db, row) : null
    if (!preset) return change(db, row, stopZio(row, 'insufficient'))
    const claimed = await change(db, row, { state: 'sending' })
    if (claimed.state !== 'sending') return claimed
    return change(db, claimed, { state: 'ready', delivery: preset })
  }
  if (gold && overdue(row)) return change(db, row, stopped(row, 'timeout'))
  const claimValues = gold ? { state: 'sending', granted_months: firstMonthOnly ? 1 : null } : { state: 'sending' }
  const claimed = await change(db, row, claimValues)
  if (claimed.state !== 'sending') return claimed
  let values
  let submitted = false
  try {
    if (row.kind === 'gold') {
      const { data: accountToken, error } = await db.rpc('gold_fulfillment_token', { p_order: claimed.id })
      if (error || typeof accountToken !== 'string' || !/^acc_[!-~]+$/.test(accountToken))
        throw Error('connection_unavailable')
      if (overdue(claimed)) return change(db, claimed, stopped(claimed, 'timeout'))
      submitted = true
      const issueMonths = firstMonthOnly ? 1 : Number(claimed.product.slice(5))
      const result = await api.goldBuy(accountToken, issueMonths, claimed.id)
      values = goldOutcome(claimed, goldResult(result))
    } else {
      const result =
        row.kind === 'dns'
          ? await api.dnsBuy(row.product, row.package, 'HA' + row.order_code)
          : await api.shopBuy(row.product, row.customer_input || '')
      values = { state: 'ready', delivery: delivery(result, row.kind) }
    }
  } catch (error) {
    if (gold && error instanceof InsufficientCredit) values = stopped(claimed, 'insufficient')
    else if (gold && !submitted) values = stopped(claimed, 'unlinked')
    else if (error instanceof InsufficientCredit) {
      console.warn('zio_queue: credit_rejected')
      const preset = row.kind === 'dns' ? await presetDelivery(db, claimed) : null
      values = preset ? { state: 'ready', delivery: preset } : stopZio(claimed, 'insufficient')
    } else values = { state: 'review' }
    if (row.kind === 'dns' && values.state === 'review') {
      const recovered = await existingDnsDelivery(api, row).catch(() => null)
      if (recovered) values = { state: 'ready', delivery: recovered }
    }
  }
  if (row.kind === 'gold' && values.state !== 'queued') values.customer_input = null
  return change(db, claimed, values)
}

export function receipt(row) {
  const { id, order_code, title, amount, state, kind, delivery } = row
  return { id, order_code, title, amount, state, kind,
    ...(kind === 'gold' && { overdue: overdue(row) }),
    method: row.payment_method ?? (kind === 'gold' ? undefined : 'qr'),
    discountAmount: row.discount_amount ?? 0,
    delivery: state === 'ready' ? delivery : null }
}
