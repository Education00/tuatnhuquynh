const origin = 'https://manhlocket.click'

export function modKey() {
  if (Deno.env.get('LOCKET_MOD_AUTO_ACTIVATE') !== 'true') return
  const key = Deno.env.get('LOCKET_MOD_PROVIDER_API_KEY')?.trim()
  if (key && /^[!-~]{1,1024}$/.test(key)) return key
}

export async function activateMod(order, key, send = fetch) {
  const target = '@' + order.locket_handle
  if (!order.paid_at || !order.locket_handle || !/^@[a-zA-Z0-9._-]{1,64}$/.test(target))
    throw Error('invalid_order')
  const body = { target }
  if (order.plan === 'year') body.months = 12
  else if (order.plan === 'lifetime') body.package = 'lifetime'
  else throw Error('invalid_plan')
  const response = await send(origin + '/api/v1/ctv/activate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) throw Error('provider_error')
  const data = await response.json()
  if (data?.success !== true || data.is_trial !== false ||
      data.username?.toLowerCase() !== target.toLowerCase()) throw Error('unexpected_activation')
  const links = {}
  for (const field of ['dns_guide_url', 'dns_install_url']) {
    if (typeof data[field] !== 'string') continue
    const url = new URL(data[field])
    if (url.origin === origin && !url.username && !url.password) links[field] = url.href
  }
  if (!Object.keys(links).length) throw Error('missing_links')
  return links
}

// Only the winner of the conditional UPDATE can spend provider credit.
// An interrupted POST may already have succeeded. Never replay it automatically.
export async function fulfillMod(db, code, key = modKey(), send = fetch) {
  if (!key) return
  const orders = () => db.from('locket_orders')
  const claim = await orders().update({ mod_state: 'sending', mod_started_at: new Date().toISOString() })
    .eq('order_code', code).eq('mod_state', 'queued').not('paid_at', 'is', null)
    .select('plan,locket_handle,paid_at').maybeSingle()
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
