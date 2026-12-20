import { storeSession } from './store-session.js'

// Only the plan ID goes in the login URL. Keep the handle and private receipt in this tab.
export function purchasePlan(value) {
  return /^(gold-(1|2|3|6|12)|trial|month|quarter|halfYear|year|lifetime)$/.test(value) ? value : null
}

const pendingKey = 'ha-purchase-target'
export function loginForPurchase(plan, handle, receipt) {
  try {
    sessionStorage.removeItem(pendingKey)
    if (handle) sessionStorage.setItem(pendingKey, JSON.stringify({ plan, handle, receipt, at: Date.now() }))
  } catch {}
  return 'https://www.huuanh.shop/tai-khoan/?purchase=' + encodeURIComponent(plan)
}

export function takePurchaseTarget(plan) {
  try {
    const target = JSON.parse(sessionStorage.getItem(pendingKey))
    sessionStorage.removeItem(pendingKey)
    if (target?.plan === plan && Date.now() - target.at < 15 * 60000 &&
        typeof target.handle === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(target.handle))
      return { handle: target.handle, receipt: plan === 'trial' ? target.receipt : undefined }
  } catch {}
  return { handle: '' }
}

let checking = false
export async function requireBuyer(plan, handle = '', returning = false, receipt) {
  if (checking || !purchasePlan(plan)) return false
  checking = true
  try {
    const session = await storeSession(true)
    if (session.signedIn) return true
  } catch {
    // An expired session must not cause a redirect loop.
  } finally {
    checking = false
  }
  if (returning) {
    const message = document.querySelector('#purchase-status')
    message.hidden = false
    message.textContent = 'Chưa xác nhận được phiên đăng nhập. Hãy tải lại trang rồi chọn lại gói.'
    message.focus()
  } else if (receipt) {
    location.replace(loginForPurchase(plan, handle, receipt))
  } else {
    location.assign(loginForPurchase(plan, handle))
  }
  return false
}
