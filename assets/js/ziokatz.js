import { money } from './format.js'
import { storeSession } from './account/store-session.js'
import { validPaymentUrl } from './payment/payment-links.js'

const el = (tag, text = '') => Object.assign(document.createElement(tag), { textContent: text })
function button(label, action) {
  return Object.assign(el('button', label), { type: 'button', onclick: action })
}
async function request(body) {
  if (body.action === 'catalog') {
    const { shopRequest } = await import('./shop-api.js')
    const response = await shopRequest('/functions/v1/ziokatz', body)
    if (!response.ok) throw Error('unavailable')
    return response.json()
  }
  const { signedIn } = await storeSession(true)
  if (!signedIn) throw Error('login')
  const { client } = await import('./account/client.js')
  const { data, error } = await client.functions.invoke('ziokatz', { body })
  if (error || !data)
    throw Error(
      error?.context?.status === 409 ? 'price' : error?.context?.status === 422 ? 'closed' : 'unavailable'
    )
  return data
}

function renderReceipt(box, row) {
  const states = {
    ready: 'Đã hoàn tất',
    queued: 'Đã thanh toán · Đang chờ xử lý. Hệ thống sẽ tự tiếp tục, bạn không cần thanh toán lại.',
    pending: 'Đang kích hoạt',
    sending: 'Đang gửi yêu cầu',
    review: 'Cần đối soát. Vui lòng gửi mã đơn cho hỗ trợ qua Zalo, đừng mua lại.',
    closed: 'Đã đóng',
    unpaid: 'Chưa ghi nhận thanh toán',
    manual: 'Đơn cũ được hỗ trợ qua Zalo.'
  }
  box.replaceChildren(el('strong', states[row.state] || 'Đang kiểm tra'))
  if (row.order_code) box.append(el('p', row.title + ' · #' + row.order_code + ' · ' + money(row.amount)))
  if (['queued', 'review', 'manual'].includes(row.state))
    box.append(Object.assign(el('a', 'Hỗ trợ qua Zalo'), { href: 'https://zalo.me/0369587039' }))
  for (const item of row.delivery?.items || []) box.append(el('p', item))
  const install = row.delivery?.safariQuickInstall
  if (install) box.append(Object.assign(el('a', 'Cài DNS bằng Safari'), { href: install, rel: 'noreferrer' }))
  if (row.delivery?.dohUrl) box.append(el('p', row.delivery.dohUrl))
  if (['queued', 'pending', 'sending', 'unpaid'].includes(row.state)) {
    const check = button('Kiểm tra lại', () => loadReceipt(box, row.id))
    box.append(check)
    if (row.state === 'pending')
      setTimeout(() => {
        if (check.isConnected) check.click()
      }, 8000)
  }
}
async function loadReceipt(box, id) {
  box.replaceChildren(el('p', 'Đang kiểm tra đơn…'))
  try {
    renderReceipt(box, await request({ action: 'refresh', id }))
  } catch {
    box.replaceChildren(button('Chưa tải được đơn. Thử lại', () => loadReceipt(box, id)))
  }
}

export function goldActivation(entry, code) {
  const box = el('div')
  box.className = 'zio-gold'
  async function check(referralLink) {
    box.replaceChildren(el('p', 'Đang kiểm tra đơn…'))
    try {
      const row = await request({ action: 'gold', code: Number(code), referralLink })
      if (row.state !== 'new') return renderReceipt(box, row)
      const input = Object.assign(el('input'), {
        type: 'url',
        placeholder: 'https://locket.camera/referrals/…',
        maxLength: 500
      })
      input.setAttribute('aria-label', 'Liên kết mời Locket')
      const notice = el('small', 'Kiểm tra đúng tài khoản trước khi gửi. Mỗi đơn chỉ kích hoạt một lần.')
      const send = button('Xác nhận kích hoạt', () => {
        if (
          !/^https:\/\/locket\.camera\/referrals\/[\w-]+(?:\/[\w-]+)*\/?(?:\?[\w.%=&-]+)?$/.test(
            input.value.trim()
          )
        ) {
          notice.textContent = 'Dán liên kết mời dạng https://locket.camera/referrals/…'
          return
        }
        send.disabled = true
        check(input.value.trim())
      })
      box.replaceChildren(el('strong', 'Liên kết mời Locket của bạn'), input, notice, send)
    } catch {
      box.replaceChildren(button('Chưa có kết quả. Kiểm tra lại', () => check()))
    }
  }
  box.append(button('Kích hoạt / xem trạng thái Gold', () => check()))
  entry.append(box)
}

export function productHistory() {
  const box = el('div')
  async function show() {
    box.replaceChildren(el('p', 'Đang tải…'))
    try {
      const { items } = await request({ action: 'history' })
      box.replaceChildren(button('Cập nhật đơn ứng dụng', show))
      if (!items.length) box.append(el('p', 'Bạn chưa mua gói ứng dụng nào.'))
      for (const item of items) {
        const entry = el('article')
        entry.className = 'wallet-entry'
        renderReceipt(entry, item)
        box.append(entry)
      }
    } catch {
      box.replaceChildren(button('Tải lại đơn ứng dụng', show))
    }
  }
  box.append(button('Xem đơn ứng dụng và DNS', show))
  return box
}

export function storefront(root) {
  const result = el('div'),
    plans = el('div'),
    info = el('p')
  result.className = 'zio-result'
  result.setAttribute('role', 'status')
  plans.className = 'zio-plans'
  const select = root.querySelector('select')
  const buy = button('Xem bảng giá', () => load())
  const title = el('h3')
  const field = Object.assign(el('input'), {
    placeholder: 'Thông tin theo yêu cầu của sản phẩm',
    maxLength: 500,
    hidden: true
  })
  const status = el('p')
  status.setAttribute('role', 'status')
  root.append(buy, result, title, plans, field, info, status)
  const id = new URLSearchParams(location.search).get('zio')
  if (id && /^[a-f0-9-]{36}$/.test(id)) {
    loadReceipt(result, id)
    root.scrollIntoView()
  }
  let version = 0,
    busy = false
  async function load() {
    if (busy) return
    const v = ++version,
      app = select.value
    buy.hidden = true
    plans.replaceChildren()
    field.hidden = true
    status.replaceChildren()
    title.textContent = 'Đang tải giá…'
    info.textContent = ''
    try {
      const { items } = await request({ action: 'catalog', app })
      if (v !== version) return
      title.textContent = items.length ? 'Chọn gói để thanh toán' : 'Hiện chưa có sản phẩm mở bán.'
      field.hidden = app !== 'shop' || !items.length
      for (const item of items) {
        const card = button('', async () => {
          if (busy || v !== version) return
          busy = select.disabled = true
          status.textContent = 'Đang kiểm tra giá và tạo thanh toán…'
          try {
            const { url } = await request({
              action: 'begin',
              id: crypto.randomUUID(),
              app,
              product: item.product,
              package: item.package,
              amount: item.amount,
              customerInput: field.hidden ? '' : field.value
            })
            if (!validPaymentUrl(url)) throw Error()
            location.assign(url)
          } catch (e) {
            if (e.message === 'login')
              status.replaceChildren(Object.assign(el('a', 'Đăng nhập để mua gói'), { href: '/tai-khoan/' }))
            else if (e.message === 'closed')
              status.textContent = 'Gói này đang tạm ngừng nhận đơn. Bạn chưa bị trừ tiền.'
            else
              status.textContent =
                e.message === 'price'
                  ? 'Gói hoặc giá đã thay đổi. Tải lại bảng giá.'
                  : 'Chưa mở được thanh toán. Kiểm tra Đơn hàng trước khi thử lại.'
            busy = select.disabled = false
            buy.hidden = false
          }
        })
        card.append(el('span', app === 'shop' ? item.title : item.label), el('strong', money(item.amount)))
        plans.append(card)
      }
      if (items.length)
        info.textContent =
          'Thanh toán một lần qua payOS. Đơn có thể cần chờ xử lý sau khi thanh toán. Xem kết quả trong Tài khoản → Đơn hàng.'
    } catch {
      if (v === version) {
        title.textContent = 'Chưa tải được giá. Vui lòng thử lại.'
        buy.hidden = false
      }
    }
  }
  select.onchange = load
}
