import { purchasePlan } from './purchase.js?v=triallogin1'
import { isStorefront } from './store-session.js'

// Both storefront hosts serve accounts. Old bookmarks may
// carry an order or a view, never forward auth codes or arbitrary redirects.
const account = 'https://www.huuanh.shop'
const params = new URLSearchParams(location.search)
function destination() {
  const url = new URL('/tai-khoan/', account)
  const plan = purchasePlan(params.get('purchase'))
  if (plan) url.searchParams.set('purchase', plan)
  if (/^[a-f0-9-]{36}$/i.test(params.get('ref') || '')) url.searchParams.set('ref', params.get('ref'))
  if (params.get('mode') === 'signup') url.searchParams.set('mode', 'signup')
  if (['wallet', 'orders', 'invite'].includes(params.get('view'))) url.searchParams.set('view', params.get('view'))
  if (/^\d+$/.test(params.get('walletOrder'))) url.searchParams.set('walletOrder', params.get('walletOrder'))
  if (['#wallet', '#orders'].includes(location.hash)) url.hash = location.hash
  if (/^#goldWallet=[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(location.hash))
    url.hash = location.hash
  return url
}

if (isStorefront()) {
  import('./auth.js?v=refhidden1')
} else {
  location.replace(destination())
}
