// PKCE verifiers and unfinished OTP challenges belong to the originating tab.
// Finish them in place. Never forward a query string or an auth fragment verbatim.
const storefront = ['https://www.huuanh.shop', 'https://huuanh.shop'].includes(location.origin)
const account = 'https://account.huuanh.shop'
const params = new URLSearchParams(location.search)
const hash = new URLSearchParams(location.hash.slice(1))
const callback = ['code', 'error', 'error_description', 'access_token', 'refresh_token', 'token_hash']
  .some(key => params.has(key) || hash.has(key))
function pending() {
  try {
    const challenge = JSON.parse(sessionStorage.getItem('huuanh-account-challenge'))
    return sessionStorage.getItem('huuanh-account-reset') ||
      (challenge?.email && Date.now() - challenge.resendAt < 3600000)
  } catch { return false }
}
function destination() {
  const url = new URL('/tai-khoan/', account)
  if (params.get('mode') === 'signup') url.searchParams.set('mode', 'signup')
  if (['wallet', 'orders'].includes(params.get('view'))) url.searchParams.set('view', params.get('view'))
  if (/^\d+$/.test(params.get('walletOrder'))) url.searchParams.set('walletOrder', params.get('walletOrder'))
  if (['#wallet', '#orders'].includes(location.hash)) url.hash = location.hash
  if (/^#goldWallet=[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(location.hash))
    url.hash = location.hash
  return url
}

if (storefront && !callback && !pending()) {
  location.replace(destination())
} else {
  if (location.origin === account) {
    for (const link of document.querySelectorAll('a[href="/"]')) link.href = 'https://www.huuanh.shop/'
  }
  import('./auth.js?v=purchase1')
}
