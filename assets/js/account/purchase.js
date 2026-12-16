import { storeSession } from './store-session.js'

// Only a plan ID crosses the account boundary, never a target username or return URL.
export function purchasePlan(value) {
  return /^(gold-(1|3|6|12)|month|quarter|halfYear|year|lifetime)$/.test(value) ? value : null
}

const pendingKey = 'ha-purchase-target'
export function loginForPurchase(plan, handle) {
  try {
    sessionStorage.removeItem(pendingKey)
    if (handle) sessionStorage.setItem(pendingKey, JSON.stringify({ plan, handle, at: Date.now() }))
  } catch {}
  return 'https://account.huuanh.shop/tai-khoan/?purchase=' + encodeURIComponent(plan)
}

export function takePurchaseTarget(plan) {
  try {
    const target = JSON.parse(sessionStorage.getItem(pendingKey))
    sessionStorage.removeItem(pendingKey)
    if (target?.plan === plan && Date.now() - target.at < 15 * 60000 &&
        typeof target.handle === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(target.handle)) return target.handle
  } catch {}
  return ''
}

let checking = false
export async function requireBuyer(plan, handle = '', returning = false) {
  if (checking || !purchasePlan(plan)) return false
  checking = true
  try {
    const session = await storeSession(true)
    if (session.signedIn) return true
  } catch {
    // A blocked session frame must not cause a redirect loop.
  } finally {
    checking = false
  }
  if (returning) {
    const message = document.querySelector('#purchase-status')
    message.hidden = false
    message.textContent = 'Chưa xác nhận được phiên đăng nhập. Hãy tải lại trang rồi chọn lại gói.'
    message.focus()
  } else {
    location.assign(loginForPurchase(plan, handle))
  }
  return false
}
