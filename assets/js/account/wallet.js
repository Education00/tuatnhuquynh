import { money as walletMoney } from '../format.js'
import { client } from './client.js'
import { privateElement, privateDialog } from './dialogs.js'

async function privateAction(action, extra = {}) {
  const { data, error } = await client.functions.invoke('customer-wallet', { body: { action, ...extra } })
  if (error) throw error
  return data
}
export function openGoldWallet(state, token) {
  const checkout = 'https://payment.huuanh.shop/gold-payment.html#' + token
  if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(token ?? '')) return
  const owner = state.user?.id
  const { dialog, body } = privateDialog('Thanh toán bằng ví')
  const current = () => dialog.open && state.user?.id === owner && state.stage === 'profile'
  const note = privateElement('p', 'Đang kiểm tra đơn và số dư…')
  note.setAttribute('aria-live', 'polite')
  const details = privateElement('p')
  const approve = privateElement('button', 'Xác nhận thanh toán')
  const refresh = privateElement('button', 'Cập nhật số dư')
  const topup = privateElement('a', 'Nạp tiền vào ví')
  const back = privateElement('a', 'Quay lại trang thanh toán')
  approve.type = refresh.type = 'button'
  approve.className = 'btn btn-primary'
  refresh.className = 'btn btn-secondary'
  approve.disabled = true
  topup.href = '/tai-khoan/?view=wallet'
  topup.target = '_blank'
  topup.rel = 'noopener noreferrer'
  back.href = checkout
  back.referrerPolicy = 'no-referrer'
  const actions = privateElement('p')
  actions.append(topup, privateElement('span', ' · '), back)
  body.append(details, note, approve, refresh, actions)
  let busy = false
  let quote
  async function check() {
    if (busy) return
    busy = true
    approve.disabled = refresh.disabled = true
    try {
      quote = await privateAction('gold_quote', { token })
      if (!current()) return
      if (quote.state === 'paid') {
        location.replace(checkout)
        return
      }
      if (quote.state === 'wallet_frozen') {
        note.textContent = 'Ví đang tạm khóa. Bạn có thể quay lại để chọn QR.'
        return
      }
      if (quote.state !== 'ready') {
        note.textContent = 'Đơn không còn dùng được bằng ví. Hãy quay lại trang thanh toán.'
        return
      }
      const valid =
        Object.hasOwn({ 'gold-1': 1, 'gold-3': 1, 'gold-6': 1, 'gold-2': 1, 'gold-12': 1 }, quote.plan) &&
        Number.isSafeInteger(quote.amount) &&
        Number.isSafeInteger(Number(quote.balance))
      if (!valid) throw Error('invalid quote')
      details.textContent = 'Locket Gold ' + quote.plan.slice(5) + ' tháng · ' + walletMoney(quote.amount)
      note.textContent = 'Số dư: ' + walletMoney(quote.balance)
      if (Number(quote.balance) < quote.amount) note.textContent += ' · Không đủ số dư'
      approve.disabled = Number(quote.balance) < quote.amount
      approve.textContent = 'Xác nhận trừ ' + walletMoney(quote.amount)
    } catch {
      if (current()) note.textContent = 'Chưa kiểm tra được số dư. Bạn có thể thử lại.'
    } finally {
      busy = false
      refresh.disabled = false
    }
  }
  approve.onclick = async () => {
    if (busy || approve.disabled || !current() || quote?.state !== 'ready') return
    busy = true
    approve.disabled = refresh.disabled = true
    note.textContent = 'Đang xử lý thanh toán…'
    try {
      const result = await privateAction('gold_pay', { token })
      if (!current()) return
      if (result.state === 'paid') {
        location.replace(checkout)
        return
      }
      note.textContent =
        result.state === 'wallet_frozen'
          ? 'Ví đang tạm khóa thanh toán. Bạn có thể quay lại chọn QR.'
          : result.state === 'insufficient'
            ? 'Số dư không đủ. Vui lòng nạp thêm.'
            : 'Không thể trả đơn này bằng ví. Vui lòng quay lại trang thanh toán.'
    } catch {
      if (current())
        note.textContent = 'Chưa kiểm tra được kết quả. Bấm Cập nhật số dư để xem lại trước khi thử tiếp.'
    } finally {
      busy = false
      refresh.disabled = false
    }
  }
  refresh.onclick = check
  check()
}
