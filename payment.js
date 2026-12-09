const paymentPlans = new Map([
  ['trial', ['Locket Mod dùng thử', 'Miễn phí', 'Thời hạn 3 ngày']],
  ['year', ['Locket Mod 1 Năm', '5.000đ', 'Thời hạn 365 ngày']],
  ['lifetime', ['Locket Mod Vĩnh Viễn', '10.000đ', 'Dùng trọn đời']]
])
const chosenPlan = new URLSearchParams(location.search).get('plan')
const backToPlans = document.querySelector('#back-to-plans')
const onPaymentDomain = location.hostname === 'payment.huuanh.shop'
const liveStore = onPaymentDomain || ['huuanh.shop','www.huuanh.shop'].includes(location.hostname)
const storeOrigin = liveStore ? 'https://www.huuanh.shop' : location.origin
const paymentOrigin = liveStore ? 'https://payment.huuanh.shop' : location.origin
backToPlans.href = new URL('/#pricing',storeOrigin).href
if (paymentPlans.has(chosenPlan)) {
  const [title, price, duration] = paymentPlans.get(chosenPlan)
  document.querySelector('#order-name').textContent = title
  document.querySelector('#order-duration').textContent = duration
  document.querySelector('#order-price').textContent = price
  document.querySelector('#order-summary').hidden = false
  const params = new URLSearchParams(location.hash.slice(1))
  const handle = params.get('handle') || ''
  if (/^[a-z0-9_.-]{1,64}$/i.test(handle)) lastLookupHandle = handle
  let reference = params.get('request')
  const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  if (onPaymentDomain && !reference && lastLookupHandle && chosenPlan !== 'trial') {
    const legacyKey = 'locket-checkout:'+chosenPlan+':'+price+':'+handle.toLowerCase()
    reference = sessionStorage.getItem(legacyKey)
    if (validId.test(reference)) {
      params.set('request',reference)
      history.replaceState(null,'','#'+params.toString())
      sessionStorage.removeItem(legacyKey)
    }
  }
  const showQr = location.origin === paymentOrigin && chosenPlan !== 'trial' &&
    lastLookupHandle && validId.test(reference)
  if (onPaymentDomain && !showQr) {
    const review = new URL('/payment.html', storeOrigin)
    review.searchParams.set('plan',chosenPlan)
    if (lastLookupHandle) review.hash = new URLSearchParams({handle})
    location.replace(review.href)
  } else {
    openCheckout(chosenPlan,title,price,duration,backToPlans,showQr ? reference : null)
  }
} else {
  const list = document.createElement('ul')
  for (const [id, [title, price]] of paymentPlans) {
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = new URL('/payment.html?plan='+id,storeOrigin).href
    link.textContent = title+' · '+price
    item.append(link)
    list.append(item)
  }
  document.querySelector('#checkout-content').append(list)
}
