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
  const dialog = document.querySelector('#vip-details')
  const title = dialog.querySelector('h2')
  const icons = dialog.querySelector('.vip-icons')
  const plans = dialog.querySelector('.zio-plans')
  const field = dialog.querySelector('.vip-input')
  const info = dialog.querySelector('.vip-info')
  const status = dialog.querySelector('.vip-status')
  const pay = dialog.querySelector('.vip-pay')
  const close = dialog.querySelector('.vip-close')
  const result = root.querySelector('.zio-result')
  const id = new URLSearchParams(location.search).get('zio')
  if (id && /^[a-f0-9-]{36}$/.test(id)) {
    loadReceipt(result, id)
    root.scrollIntoView()
  }

  let version = 0
  let busy = false
  dialog.oncancel = event => {
    if (busy) event.preventDefault()
  }
  dialog.onclick = event => {
    if (!busy && event.target === dialog) dialog.close()
  }
  dialog.onclose = () => {
    version++
    field.value = ''
    pay.onclick = null
  }

  // Reuse the same request if a customer opens a card while its price is loading.
  const catalogs = new Map()
  function catalog(card, refresh = false) {
    const app = card.dataset.app
    const cached = catalogs.get(app)
    if (!refresh && cached && Date.now() - cached.at < 30000) return cached.items
    const items = request({ action: 'catalog', app }).then(({ items }) => {
      if (!Array.isArray(items)) throw Error('unavailable')
      if (app !== 'shop') {
        const month = items.find(item => item.package === '1month')
        card.querySelector('.vip-bottom strong').textContent = month
          ? 'Từ ' + money(month.amount) + ' / tháng' : items.length ? 'Xem thời hạn' : 'Tạm hết gói'
      }
      return items
    }).catch(error => {
      catalogs.delete(app)
      throw error
    })
    catalogs.set(app, { items, at: Date.now() })
    return items
  }
  const observer = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue
      observer.unobserve(target)
      catalog(target).catch(() => {}) // Keep the listed price until the next successful fetch.
    }
  })
  root.querySelectorAll('.vip-card').forEach(card => observer.observe(card))

  async function openPlans(card, notice = '') {
    const current = ++version
    const app = card.dataset.app
    const shop = app === 'shop'
    const name = shop ? 'Gian hàng số' : card.querySelector('h3').textContent
    title.textContent = name
    icons.replaceChildren(...Array.from(card.querySelectorAll('.vip-logos img'), img => img.cloneNode()))
    plans.replaceChildren()
    status.replaceChildren()
    info.textContent = 'Đang tải giá…'
    field.hidden = pay.hidden = true
    field.value = ''
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
    try {
      const items = await catalog(card, Boolean(notice))
      if (!dialog.open || current !== version) return
      if (!items.length) {
        info.textContent = 'Hiện chưa có gói mở bán.'
        return
      }
      info.textContent = shop ? 'Chọn sản phẩm' : 'Chọn thời hạn'
      field.hidden = !shop
      status.textContent = notice
      let selected
      function select(item, option) {
        if (busy) return
        selected = item
        for (const b of plans.children) b.setAttribute('aria-pressed', String(b === option))
        pay.hidden = Boolean(status.querySelector('a'))
        pay.textContent = 'Thanh toán ' + money(item.amount)
      }
      for (const item of items) {
        const option = button('', () => select(item, option))
        option.append(el('span', shop ? item.title : item.label), el('strong', money(item.amount)))
        option.setAttribute('aria-pressed', 'false')
        plans.append(option)
        if (!selected && !shop) select(item, option)
      }
      pay.onclick = async () => {
        if (busy || !selected || current !== version) return
        busy = pay.disabled = close.disabled = field.disabled = true
        pay.textContent = 'Đang tạo thanh toán…'
        status.replaceChildren()
        try {
          const { url } = await request({
            action: 'begin',
            id: crypto.randomUUID(),
            app,
            product: selected.product,
            package: selected.package,
            amount: selected.amount,
            customerInput: shop ? field.value : ''
          })
          if (!validPaymentUrl(url)) throw Error()
          location.assign(url)
        } catch (e) {
          busy = pay.disabled = close.disabled = field.disabled = false
          pay.textContent = 'Thanh toán ' + money(selected.amount)
          if (e.message === 'login') {
            status.replaceChildren(Object.assign(el('a', 'Đăng nhập để mua gói'), { href: '/tai-khoan/' }))
            pay.hidden = true
          } else if (e.message === 'closed') {
            status.textContent = 'Gói này đang tạm ngừng nhận đơn. Bạn chưa bị trừ tiền.'
          } else if (e.message === 'price') {
            openPlans(card, 'Giá đã thay đổi. Vui lòng kiểm tra lại trước khi thanh toán.')
          } else {
            status.textContent = 'Chưa mở được thanh toán. Kiểm tra Đơn hàng trước khi thử lại.'
          }
        }
      }
    } catch {
      if (!dialog.open || current !== version) return
      info.textContent = 'Chưa tải được giá.'
      status.replaceChildren(button('Thử lại', () => openPlans(card)))
    }
  }
  for (const card of root.querySelectorAll('[data-app]')) {
    const trigger = card.querySelector('button') || card
    trigger.onclick = () => openPlans(card)
  }
  // Reset the controls when returning from payOS via the browser's back cache.
  window.addEventListener('pageshow', event => {
    if (event.persisted && busy) {
      busy = pay.disabled = close.disabled = field.disabled = false
      dialog.close()
    }
  })
}
