import { requireBuyer } from '../account/purchase.js?v=triallogin1'
import { money } from '../format.js'
import { checkoutSkeleton } from '../loading.js'
import { orderApi, checkoutTokenPattern, paymentOrigin } from './mod-client.js?v=triallogin1'
import { openCheckout } from './mod-checkout.js?v=triallogin1'
import { paymentPlans } from './mod-plans.js'

const chosenPlan = new URLSearchParams(location.search).get('plan')
const backToPlans = document.querySelector('#back-to-plans')
const onPaymentDomain = location.hostname === 'payment.huuanh.shop'
const liveStore = onPaymentDomain || ['huuanh.shop', 'www.huuanh.shop'].includes(location.hostname)
const storeOrigin = liveStore ? 'https://www.huuanh.shop' : location.origin
backToPlans.href = new URL('/#pricing', storeOrigin).href

const content = document.querySelector('#checkout-content')

function showCheckout(plan, handle, order) {
  const [title, listPrice, duration] = paymentPlans.get(plan)
  const price = order ? money(order.amount) : listPrice ? 'Xem giá' : 'Miễn phí'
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
    const receipt = chosenPlan === 'trial' && handle ? params.get('receipt') : null
    if (!await requireBuyer(chosenPlan, handle, false, receipt)) return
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
