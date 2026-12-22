import { client } from './client.js'
import { money } from '../format.js'
import { paymentPlans } from '../payment/mod-plans.js'

const payment = 'https://payment.huuanh.shop'
const receipt = /^\/o\/[0-9a-f-]{36}$/i
const messages = {
  forbidden: 'Tài khoản đã bị thu hồi quyền CTV.',
  insufficient: 'Số dư ví không đủ. Hãy nạp thêm tiền trước khi mua.',
  wallet_frozen: 'Ví đang bị khóa. Vui lòng liên hệ hỗ trợ.',
  wallet_disabled: 'Thanh toán bằng ví đang tạm dừng.',
  price_changed: 'Giá gói đã thay đổi. Làm mới để kiểm tra lại.',
  lookup_failed: 'Chưa xác minh được tài khoản Locket. Kiểm tra tên rồi thử lại.',
  session_expired: 'Vui lòng đăng nhập lại để tiếp tục.',
  order_conflict: 'Yêu cầu không khớp với đơn trước. Vui lòng kiểm tra lịch sử đơn.'
}

function node(tag, text, style) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (style) element.className = style
  return element
}

export function renderCtv(panel, data, live, refresh) {
  const summary = node('div', '', 'panel ctv-summary')
  const info = node('div')
  info.append(node('h2', 'Cộng tác viên'), node('p', data.sales + ' đơn thành công · Doanh số ' + money(data.total)))
  const wallet = node('button', 'Nạp ví')
  wallet.dataset.go = 'wallet'
  summary.append(info, node('strong', 'Số dư ' + money(data.balance)), wallet)
  const form = node('form', '', 'panel ctv-form')
  form.append(node('h3', 'Đặt Locket Gold Mod'))
  const plans = node('select')
  for (const [plan, [name]] of paymentPlans) {
    const price = data.prices[plan]
    if (plan !== 'trial' && Number.isSafeInteger(price)) plans.add(new Option(name + ' · ' + money(price), plan))
  }
  if (!plans.length) form.append(node('p', 'Chưa có gói mở bán cho CTV.'))
  else {
    const handle = node('input')
    handle.placeholder = '@ten_locket'
    handle.maxLength = 65
    handle.required = true
    handle.autocapitalize = 'none'
    handle.spellcheck = false
    handle.autocomplete = 'off'
    const account = node('label', 'Tên người dùng Locket của khách')
    account.append(handle)
    const planLabel = node('label', 'Gói và giá sỉ')
    planLabel.append(plans)
    const submit = node('button', '', 'ctv-submit')
    submit.type = 'submit'
    const status = node('p')
    status.setAttribute('role', 'status')
    const update = () => {
      const price = data.prices[plans.value]
      submit.disabled = price > data.balance
      submit.textContent = submit.disabled ? 'Cần nạp thêm ' + money(price - data.balance) : 'Thanh toán ' + money(price)
      status.textContent = ''
    }
    plans.onchange = update
    update()
    form.append(account, planLabel, submit, status)
    form.onsubmit = async event => {
      event.preventDefault()
      if (!live() || submit.disabled) return
      const username = handle.value.trim().replace(/^@/, '')
      if (!/^[a-z0-9_.-]{1,64}$/i.test(username)) {
        status.textContent = 'Nhập đúng tên người dùng Locket của khách.'
        return
      }
      const plan = plans.value
      const price = data.prices[plan]
      if (!confirm('Kích hoạt ' + paymentPlans.get(plan)[0] + ' cho @' + username + '?\nTrừ ' + money(price) + ' từ ví Ha Account.')) return
      submit.disabled = plans.disabled = handle.disabled = true
      status.textContent = 'Đang kiểm tra tài khoản và tạo đơn…'
      // Keep the original request across timeouts and reloads until we have a receipt.
      const key = ['ctv', data.owner, username.toLowerCase(), plan, price].join(':')
      try {
        const requestId = sessionStorage.getItem(key) || crypto.randomUUID()
        sessionStorage.setItem(key, requestId)
        const { data: result, error } = await client.functions.invoke('ctv-order', {
          body: { expectedOwner: data.owner, requestId, plan, handle: username, expectedAmount: price }
        })
        if (!live()) return
        if (error || !receipt.test(result?.checkoutPath)) {
          if (!Object.hasOwn(messages, result?.error)) throw Error('unconfirmed')
          status.textContent = messages[result.error]
        } else {
          sessionStorage.removeItem(key)
          location.assign(payment + result.checkoutPath)
          return
        }
      } catch {
        status.textContent = 'Chưa xác nhận được kết quả. Kiểm tra đơn gần đây trước khi thử lại.'
      }
      submit.disabled = plans.disabled = handle.disabled = false
    }
  }
  const history = node('div', '', 'panel ctv-history')
  const reload = node('button', 'Làm mới')
  reload.onclick = refresh
  const heading = node('div')
  heading.append(node('h3', 'Đơn CTV gần đây'), reload)
  history.append(heading)
  if (!data.orders.length) history.append(node('p', 'Chưa có đơn CTV.'))
  for (const order of data.orders) {
    const link = node('a')
    const path = '/o/' + order.checkout_token
    if (receipt.test(path)) link.href = payment + path
    const state = order.mod_state === 'ready' ? 'Cài DNS' : order.mod_state === 'refunded' ? 'Đã hoàn ví' : 'Xem trạng thái'
    const details = node('div')
    details.append(node('b', '@' + order.locket_handle + ' · ' + money(order.amount)),
      node('small', '#' + order.order_code + ' · ' + paymentPlans.get(order.plan)?.[0]))
    link.append(details, node('span', state + ' ›'))
    history.append(link)
  }
  panel.replaceChildren(summary, form, history)
}
