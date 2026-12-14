import { money } from '../format.js'
import { checkoutSkeleton } from '../loading.js'
import { shopRequest } from '../shop-api.js?v=guest2'
import { openCheckout } from './mod-checkout.js?v=dns4'
import { paymentPlans } from './mod-plans.js'

const chosenPlan = new URLSearchParams(location.search).get('plan')
const backToPlans = document.querySelector('#back-to-plans')
const onPaymentDomain = location.hostname === 'payment.huuanh.shop'
const liveStore = onPaymentDomain || ['huuanh.shop', 'www.huuanh.shop'].includes(location.hostname)
const storeOrigin = liveStore ? 'https://www.huuanh.shop' : location.origin
const paymentOrigin = liveStore ? 'https://payment.huuanh.shop' : location.origin
backToPlans.href = new URL('/#pricing', storeOrigin).href

const checkoutTokenPattern =
  /^\/o\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/?$/i
const content = document.querySelector('#checkout-content')

async function orderApi(payload) {
  const response = await shopRequest('/functions/v1/create-locket-order', payload)
  const data = await response.json()
  if (!response.ok) {
    const error = new Error('checkout')
    error.status = response.status
    error.code = data.error
    error.expiresAt = data.expiresAt
    error.providerCode = data.code
    error.retryNew = data.retryNew === true
    throw error
  }
  return data
}
async function beginOrder(plan, handle, requestId) {
  const order = await orderApi({ action: 'begin', plan, handle, requestId, expectedAmount: paymentPlans.get(plan)[1] })
  if (!checkoutTokenPattern.test(order.checkoutPath)) throw new Error('invalid_checkout_path')
  return new URL(order.checkoutPath, paymentOrigin)
}
function showCheckout(plan, handle, order) {
  const [title, listPrice, duration] = paymentPlans.get(plan)
  const price = order ? money(order.amount) : listPrice ? money(listPrice) : 'Miễn phí'
  document.querySelector('#order-name').textContent = title
  document.querySelector('#order-duration').textContent = duration
  document.querySelector('#order-price').textContent = price
  document.querySelector('#order-summary').hidden = false
  openCheckout({
    plan,
    title,
    price,
    trigger: backToPlans,
    savedOrder: order,
    handle,
    beginOrder,
    orderApi,
    storeOrigin
  })
}
async function loadPaymentPage() {
  if (location.pathname.startsWith('/o/')) {
    const token = location.pathname.match(checkoutTokenPattern)?.[1]
    if (!token) {
      content.textContent = 'Liên kết thanh toán không hợp lệ.'
      return
    }
    if (location.origin !== paymentOrigin) {
      location.replace(new URL(location.pathname, paymentOrigin))
      return
    }
    content.replaceChildren(checkoutSkeleton('Đang tải đơn thanh toán', 'card'))
    const order = await orderApi({ action: 'read', token })
    content.textContent = ''
    showCheckout(order.plan, order.handle, { ...order, token })
    return
  }
  const params = new URLSearchParams(location.hash.slice(1))
  const handle = /^[a-z0-9_.-]{1,64}$/i.test(params.get('handle') || '') ? params.get('handle') : ''
  if (paymentPlans.has(chosenPlan)) {
    // Resolve previously issued checkout links with their original idempotency key.
    const oldKey =
      'locket-checkout:' +
      chosenPlan +
      ':' +
      ({year: 5000, lifetime: 10000}[chosenPlan] ?? paymentPlans.get(chosenPlan)[1]).toLocaleString('vi-VN') +
      'đ:' +
      handle.toLowerCase()
    const reference = chosenPlan !== 'trial' && (params.get('request') || sessionStorage.getItem(oldKey))
    if (location.origin === paymentOrigin && handle && reference && chosenPlan !== 'trial') {
      content.replaceChildren(checkoutSkeleton('Đang tải đơn thanh toán', 'card'))
      location.replace(await beginOrder(chosenPlan, handle, reference))
      return
    }
    if (onPaymentDomain) {
      const review = new URL('/payment.html', storeOrigin)
      review.searchParams.set('plan', chosenPlan)
      if (handle) {
        const dest = new URLSearchParams({ handle })
        if (chosenPlan === 'trial' && params.has('receipt')) dest.set('receipt', params.get('receipt'))
        review.hash = dest
      }
      location.replace(review)
      return
    }
    content.textContent = ''
    showCheckout(chosenPlan, handle, null)
    return
  }
  if (onPaymentDomain) location.replace(backToPlans.href)
  else content.textContent = 'Chọn gói trên trang chủ rồi xác nhận để nhận liên kết thanh toán riêng của bạn.'
}
function startPaymentPage() {
  loadPaymentPage().catch((error) => {
    if (error.status === 404 || error.status === 400) {
      content.textContent = 'Không tìm thấy đơn. Kiểm tra lại liên kết thanh toán của bạn.'
      return
    }
    content.textContent = 'Chưa tải được đơn thanh toán. '
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.textContent = 'Thử lại'
    retry.onclick = startPaymentPage
    content.append(retry)
  })
}
startPaymentPage()
// Opening another private receipt in the same tab can change only the fragment.
if (chosenPlan === 'trial') window.addEventListener('hashchange', () => location.reload())
