import { accountMod, effectiveModPlan, InsufficientModCredit, issueMod, lookupMod, modKey, modPlans, paidModLinks, recoverMod } from './manhlocket.mjs'

async function modFirstMonthOnly(db) {
  if (typeof db?.rpc !== 'function') return false
  const { data, error } = await db.rpc('fulfillment_batch_flag', { p_provider: 'mod' })
  if (error) return null
  return data === true
}

export async function checkModOrder(plan, handle, key, send = fetch) {
  if (!modPlans.has(plan) || !key) throw Error('mod_unavailable')
  return lookupMod(handle, key, send)
}

export async function modFunded(plan, key, send = fetch, firstMonthOnly = false) {
  const terms = modPlans.get(effectiveModPlan(plan, firstMonthOnly))
  if (!terms || !key) throw Error('mod_unavailable')
  const { balance } = await accountMod(key, send)
  if (balance == null) throw Error('mod_unavailable')
  return balance >= terms.cost
}

function validatePaidMod(order) {
  if (!order.paid_at || !order.mod_uid || !/^[a-zA-Z0-9._-]{1,64}$/.test(order.locket_handle ?? ''))
    throw Error('invalid_order')
  const plan = modPlans.get(order.plan)
  if (!plan) throw Error('invalid_plan')
  const price = order.retail_list_amount ?? plan.price
  if (!Number.isSafeInteger(price) || price < 2000 || price > 100000000) throw Error('invalid_plan')
  const discount = order.discount_amount ?? 0
  const rate = order.plan_discount_percent
  if (rate != null && (order.coupon_code || !Number.isInteger(rate) || rate < 1 || rate > 100 ||
      discount !== (rate === 100 ? price : Math.min(price - 2000, Math.floor(price * rate / 100)))))
    throw Error('invalid_plan')
  if (!Number.isSafeInteger(discount) || discount < 0 ||
      Boolean(order.coupon_code || rate) !== (discount > 0) ||
      (order.amount !== 0 && order.amount < 2000) || order.amount !== price - discount) throw Error('invalid_plan')
}

export async function recoverPaidMod(order, key, send = fetch) {
  validatePaidMod(order)
  if (!['sending', 'review'].includes(order.mod_state) || order.mod_links) throw Error('invalid_order')
  return paidModLinks(order, key, send)
}

export async function activateMod(order, key, send = fetch) {
  validatePaidMod(order)
  const profile = await lookupMod(order.locket_handle, key, send)
  if (profile.uid !== order.mod_uid) throw Error('target_changed')
  return issueMod(profile, order.plan, key, send, 'Don #' + order.order_code, { firstMonthOnly: order.granted_months === 1 })
}

export async function fulfillMod(db, code, key = modKey(), send = fetch) {
  if (!key) return
  const orders = () => db.from('locket_orders')
  const queued = query => query.eq('order_code', code).eq('mod_state', 'queued')
    .not('paid_at', 'is', null).is('mod_started_at', null)
  const pending = await queued(orders().select('plan,amount,user_id')).maybeSingle()
  if (pending.error) throw pending.error
  if (!pending.data) return

  async function refund(rejectedAt = null) {
    if (!(pending.data.amount > 0) || !pending.data.user_id) return false
    const result = await db.rpc('refund_unfunded_mod', {
      p_code: code, ...(rejectedAt && { p_rejected_at: rejectedAt })
    })
    if (result.error) throw result.error
    return result.data === true
  }

  const firstMonthOnly = pending.data.plan !== 'month' ? await modFirstMonthOnly(db) : false
  if (firstMonthOnly === null) {
    const review = await queued(orders().update({ mod_state: 'review' }))
    if (review.error) throw review.error
    return
  }

  const funded = await modFunded(pending.data.plan, key, send, firstMonthOnly).catch(() => null)
  if (!funded) {
    if (funded === false && await refund()) return
    const review = await queued(orders().update({ mod_state: 'review' }))
    if (review.error) throw review.error
    return
  }

  const claim = await queued(orders().update({
    mod_state: 'sending',
    mod_started_at: new Date().toISOString(),
    granted_months: firstMonthOnly ? 1 : null
  }))
    .select('plan,locket_handle,paid_at,mod_uid,amount,retail_list_amount,discount_amount,coupon_code,plan_discount_percent,order_code,mod_state,mod_started_at,granted_months').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return
  let links = null
  try {
    links = await activateMod(claim.data, key, send)
  } catch (error) {
    if (error instanceof InsufficientModCredit) {
      const credit = () => refund(claim.data.mod_started_at)
      if (await credit().catch(credit)) return
    } else {
      links = await recoverPaidMod(claim.data, key, send).catch(() => null)
    }
  }
  const saved = await orders().update({ mod_state: links ? 'ready' : 'review', mod_links: links })
    .eq('order_code', code).eq('mod_state', 'sending').eq('mod_started_at', claim.data.mod_started_at)
  if (saved.error) throw saved.error
}

async function activePaidReceipt(db, profile, accountId) {
  const { data: order, error } = await db.from('locket_orders')
    .select('user_id,plan,order_code,mod_links,granted_months')
    .eq('mod_uid', profile.uid).eq('mod_state', 'ready').not('paid_at', 'is', null)
    .order('mod_started_at', { ascending: false, nullsFirst: false })
    .order('order_code', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  if (!order || order.user_id !== accountId || !modPlans.has(order.plan)) return null
  const batchOne = order.granted_months === 1 && order.plan !== 'month'
  if (!batchOne && (profile.lifetime === true || !profile.expiresAt) && order.plan !== 'lifetime') return null
  if (!batchOne && order.plan === 'lifetime' && profile.lifetime === false) return null
  const links = {}
  for (const field of ['dns_install_url', 'dns_guide_url']) {
    const url = order.mod_links?.[field]
    if (typeof url === 'string' && url.startsWith('https://manhlocket.click/')) links[field] = url
  }
  if (!links.dns_install_url && !links.dns_guide_url) return null
  return {
    links, plan: order.plan, orderCode: order.order_code, expiresAt: profile.expiresAt, accountReceipt: true,
    ...(batchOne ? { grantedMonths: 1 } : {})
  }
}

/** @param {string | null} [accountId] Verified by Supabase Auth, never from the request body. */
export async function trialMod(db, trialToken, handle, key, send = fetch, readOnly = false, accountId = null) {
  if (!trialToken || !key) throw Error('not_configured')
  const profile = await lookupMod(handle, key, send)
  const trials = () => db.from('mod_trials')
  const active = profile.membership === 'Gold' && Date.parse(profile.expiresAt) > Date.now()
  const noExpiry = profile.membership === 'Gold' && profile.expiresAt == null
  if ((active || noExpiry) && accountId) {
    const paid = await activePaidReceipt(db, profile, accountId)
    if (paid) return paid
  }
  if (noExpiry || (profile.membership === 'Gold' && profile.lifetime === true))
    return { error: 'trial_active', expiresAt: profile.expiresAt }
  const existing = async () => {
    const denied = active ? { error: 'trial_active', expiresAt: profile.expiresAt } : { error: 'trial_unavailable' }
    const { data, error } = await trials()
      .select('trial_token,owner_id,receipt_account_id,links,created_at,expires_at,recovery_pending')
      .eq('uid', profile.uid).maybeSingle()
    if (error) throw error
    if (!data || data.recovery_pending) return denied
    const hasToken = data.trial_token === trialToken
    const hasAccount = accountId && (data.owner_id === accountId || data.receipt_account_id === accountId)
    if (!hasToken && !hasAccount) return denied
    const end = data.expires_at ? Date.parse(data.expires_at) : Date.parse(data.created_at) + 3 * 86400000
    if (!(end > Date.now())) return denied

    let links = data.links
    if (!links) {
      if (!active || Date.parse(profile.expiresAt) > end + 60000) return denied
      links = await recoverMod(profile, key, send, end + 60000)
      const saved = await trials().update({ links, expires_at: profile.expiresAt, locket_handle: profile.username })
        .eq('uid', profile.uid).is('links', null)
      if (saved.error) throw saved.error
    }

    if (hasToken && accountId && !data.receipt_account_id) {
      const bound = await trials().update({ receipt_account_id: accountId })
        .eq('uid', profile.uid).eq('trial_token', trialToken).is('receipt_account_id', null)
      if (bound.error) throw bound.error
    }
    const expiresAt = !data.links ? profile.expiresAt : data.expires_at ?? new Date(end).toISOString()
    return { links, expiresAt, ...(!hasToken && { accountReceipt: true }) }
  }
  if (readOnly) return existing()
  const save = async links => {
    const saved = await trials().update({ links, locket_handle: profile.username }).eq('uid', profile.uid).eq('trial_token', trialToken)
    if (saved.error) throw saved.error
  }
  if (active && profile.trialEligible === false) {
    const receipt = await trials().update({ recovery_pending: false })
      .eq('uid', profile.uid).eq('trial_token', trialToken).eq('recovery_pending', true)
      .gt('expires_at', new Date().toISOString()).select('uid').maybeSingle()
    if (receipt.error) throw receipt.error
    if (!receipt.data) return existing()
    let links, source = 'trial', issue
    try {
      links = await issueMod(profile, 'trial', key, send, 'Thu 3 ngay')
    } catch (error) {
      source = 'lookup'
      issue = /^(trial_rejected_\d{3}(_with_links)?|unexpected_activation|missing_links)$/.test(error?.message)
        ? error.message : 'unconfirmed'
      try {
        links = await recoverMod(profile, key, send)
      } catch {
        return { error: 'trial_active', expiresAt: profile.expiresAt, issue }
      }
    }
    await save(links)
    return { links, expiresAt: profile.expiresAt, source, issue }
  }
  if (active || profile.trialEligible !== true) return existing()
  const claim = await trials().insert({ uid: profile.uid, locket_handle: profile.username, trial_token: trialToken, receipt_account_id: accountId })
  if (claim.error?.code === '23505') return existing()
  if (claim.error) throw claim.error
  const links = await issueMod(profile, 'trial', key, send, 'Thu 3 ngay')
  await save(links)
  return { links }
}
