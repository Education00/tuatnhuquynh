import { accountMod, issueMod, lookupMod, modKey, modPlans } from './manhlocket.mjs'

export async function checkModOrder(plan, handle, key, send = fetch) {
  const terms = modPlans.get(plan)
  if (!terms || !key) throw Error('mod_unavailable')
  const { balance } = await accountMod(key, send)
  if (balance == null || balance < terms.cost) throw Error('mod_unavailable')
  return lookupMod(handle, key, send)
}

export async function activateMod(order, key, send = fetch) {
  if (!order.paid_at || !order.mod_uid || !/^[a-zA-Z0-9._-]{1,64}$/.test(order.locket_handle ?? ''))
    throw Error('invalid_order')
  const plan = modPlans.get(order.plan)
  if (!plan || order.amount !== plan.price) throw Error('invalid_plan')
  const profile = await lookupMod(order.locket_handle, key, send)
  if (profile.uid !== order.mod_uid) throw Error('target_changed')
  return issueMod(profile, order.plan, key, send, 'Don #' + order.order_code)
}

// Only the winner of the conditional UPDATE can spend provider credit.
// An interrupted POST may already have succeeded. Never replay it automatically.
export async function fulfillMod(db, code, key = modKey(), send = fetch) {
  if (!key) return
  const orders = () => db.from('locket_orders')
  const claim = await orders().update({ mod_state: 'sending', mod_started_at: new Date().toISOString() })
    .eq('order_code', code).eq('mod_state', 'queued').not('paid_at', 'is', null)
    .select('plan,locket_handle,paid_at,mod_uid,amount,order_code').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return
  let links = null
  try {
    links = await activateMod(claim.data, key, send)
  } catch {
    // Owner checks CTV history before any manual intervention.
  }
  const saved = await orders().update({ mod_state: links ? 'ready' : 'review', mod_links: links })
    .eq('order_code', code).eq('mod_state', 'sending')
  if (saved.error) throw saved.error
}

export async function trialMod(db, trialToken, handle, key, send = fetch) {
  if (!trialToken || !key) throw Error('not_configured')
  const profile = await lookupMod(handle, key, send)
  const trials = () => db.from('mod_trials')
  const existing = async () => {
    const { data, error } = await trials().select('links,created_at')
      .eq('uid', profile.uid).eq('trial_token', trialToken).maybeSingle()
    if (error) throw error
    if (data?.links && Date.now() - Date.parse(data.created_at) < 3 * 86400000)
      return { links: data.links }
    return { error: 'trial_unavailable' }
  }
  if (profile.trialEligible !== true) return existing()
  const claim = await trials().insert({ uid: profile.uid, trial_token: trialToken })
  if (claim.error?.code === '23505') return existing()
  if (claim.error) throw claim.error
  const links = await issueMod(profile, 'trial', key, send, 'Thu 3 ngay')
  const saved = await trials().update({ links }).eq('uid', profile.uid).eq('trial_token', trialToken)
  if (saved.error) throw saved.error
  return { links }
}
