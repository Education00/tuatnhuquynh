import { accountMod, InsufficientModCredit, issueMod, lookupMod, modKey, modPlans, paidModLinks, recoverMod } from './manhlocket.mjs'

// Reserving an unpaid order requires a valid package, provider and Locket UID.
export async function checkModOrder(plan, handle, key, send = fetch) {
  if (!modPlans.has(plan) || !key) throw Error('mod_unavailable')
  return lookupMod(handle, key, send)
}

export async function modFunded(plan, key, send = fetch) {
  const terms = modPlans.get(plan)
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
  // The database freezes the retail price at reservation. Only orders from
  // before price overrides use the original list price.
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
  return issueMod(profile, order.plan, key, send, 'Don #' + order.order_code)
}

// Only the winner of the conditional UPDATE can spend provider credit.
// An interrupted POST may already have succeeded. Never replay it automatically.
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

  // The live balance matters only after payment. A missing reading does not
  // prove insufficient credit. A failed refund transaction leaves the row queued.
  const funded = await modFunded(pending.data.plan, key, send).catch(() => null)
  if (!funded) {
    if (funded === false && await refund()) return
    const review = await queued(orders().update({ mod_state: 'review' }))
    if (review.error) throw review.error
    return
  }

  const claim = await queued(orders().update({ mod_state: 'sending', mod_started_at: new Date().toISOString() }))
    .select('plan,locket_handle,paid_at,mod_uid,amount,retail_list_amount,discount_amount,coupon_code,plan_discount_percent,order_code,mod_state,mod_started_at').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return
  let links = null
  try {
    links = await activateMod(claim.data, key, send)
  } catch (error) {
    if (error instanceof InsufficientModCredit) {
      // Reconciliation cannot redispatch a sending order. Retry only the
      // idempotent wallet credit if its first response was lost.
      const credit = () => refund(claim.data.mod_started_at)
      if (await credit().catch(credit)) return
    } else {
      // Never refund on a timeout or send a second activation. The original
      // call may have succeeded and only its DNS receipt was lost.
      links = await recoverPaidMod(claim.data, key, send).catch(() => null)
    }
  }
  const saved = await orders().update({ mod_state: links ? 'ready' : 'review', mod_links: links })
    .eq('order_code', code).eq('mod_state', 'sending').eq('mod_started_at', claim.data.mod_started_at)
  if (saved.error) throw saved.error
}

// Reuse only a delivered receipt. The current UID comes from the provider,
// and an older buyer must not receive a later buyer's DNS after a renewal.
async function activePaidReceipt(db, profile, accountId) {
  const { data: order, error } = await db.from('locket_orders')
    .select('user_id,plan,order_code,mod_links')
    .eq('mod_uid', profile.uid).eq('mod_state', 'ready').not('paid_at', 'is', null)
    .order('mod_started_at', { ascending: false, nullsFirst: false })
    .order('order_code', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  if (!order || order.user_id !== accountId || !modPlans.has(order.plan)) return null
  // Missing expiry alone cannot turn a time-limited receipt into lifetime access.
  if ((profile.lifetime === true || !profile.expiresAt) && order.plan !== 'lifetime') return null
  if (order.plan === 'lifetime' && profile.lifetime === false) return null
  const links = {}
  for (const field of ['dns_install_url', 'dns_guide_url']) {
    const url = order.mod_links?.[field]
    if (typeof url === 'string' && url.startsWith('https://manhlocket.click/')) links[field] = url
  }
  if (!links.dns_install_url && !links.dns_guide_url) return null
  return { links, plan: order.plan, orderCode: order.order_code, expiresAt: profile.expiresAt, accountReceipt: true }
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
  // Never issue a trial or substitute a prior trial receipt for perpetual Gold.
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

    // If the first response was lost, restore from a matching active profile.
    // Never replay /trial or fetch a later paid package with an older receipt.
    let links = data.links
    if (!links) {
      if (!active || Date.parse(profile.expiresAt) > end + 60000) return denied
      links = await recoverMod(profile, key, send, end + 60000)
      const saved = await trials().update({ links, expires_at: profile.expiresAt, locket_handle: profile.username })
        .eq('uid', profile.uid).is('links', null)
      if (saved.error) throw saved.error
    }

    // A verified receipt may be linked once. Neither a handle nor a newly
    // generated token can take ownership, even in two concurrent browsers.
    if (hasToken && accountId && !data.receipt_account_id) {
      const bound = await trials().update({ receipt_account_id: accountId })
        .eq('uid', profile.uid).eq('trial_token', trialToken).is('receipt_account_id', null)
      if (bound.error) throw bound.error
    }
    const expiresAt = !data.links ? profile.expiresAt : data.expires_at ?? new Date(end).toISOString()
    // Do not turn an account-only lookup into a persistent guest credential.
    return { links, expiresAt, ...(!hasToken && { accountReceipt: true }) }
  }
  if (readOnly) return existing()
  const save = async links => {
    const saved = await trials().update({ links, locket_handle: profile.username }).eq('uid', profile.uid).eq('trial_token', trialToken)
    if (saved.error) throw saved.error
  }
  if (active && profile.trialEligible === false) {
    // A username alone cannot authorize retrieval of a private DNS configuration.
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
