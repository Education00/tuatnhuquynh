import { money } from './format.js'
import { storeSession } from './account/store-session.js?v=compat1'
import { validPaymentUrl } from './payment/payment-links.js'
import { zioInstallUrl } from './payment/dns-links.js?v=ordersui1'

const el = (tag, text = '') => Object.assign(document.createElement(tag), { textContent: text })
function button(label, action) {
  return Object.assign(el('button', label), { type: 'button', onclick: action })
}
async function request(body) {
  if (body.action === 'catalog') {
    const { shopRequest } = await import('./shop-api.js?v=compat1')
    const response = await shopRequest('/functions/v1/ziokatz', body)
    if (!response.ok) throw Error('unavailable')
    return response.json()
  }
  const { signedIn } = await storeSession(true)
  if (!signedIn) throw Error('login')
  const { client } = await import('./account/client.js')
  const { data, error } = await client.functions.invoke('ziokatz', { body })
  if (error || !data) {
    let reason
    try { reason = (await error.context.clone().json()).error } catch { /* offline */ }
    if (reason) throw Error(reason)
    if (error?.context?.status === 401) throw Error('login')
    throw Error('unavailable')
  }
  return data
}

function renderReceipt(box, row) {
  const states = {
    ready: 'Đã hoàn tất',
    refunded: 'Đã hoàn tiền vào ví Ha Account · Kích hoạt thất bại',
    queued: 'Đã thanh toán · Đang chờ xử lý. Hệ thống sẽ tự tiếp tục, bạn không cần thanh toán lại.',
    pending: 'Đang kích hoạt',
    waiting: 'Đang xử lý đơn Gold · Thời gian chờ tối đa 2 phút. Bạn không cần thanh toán lại.',
    sending: 'Đang gửi yêu cầu',
    review: 'Cần đối soát. Vui lòng gửi mã đơn cho hỗ trợ qua Zalo, đừng mua lại.',
    closed: 'Đã đóng',
    unpaid: 'Chưa ghi nhận thanh toán',
    manual: 'Đơn cũ được hỗ trợ qua Zalo.'
  }
  box.replaceChildren(el('strong', states[row.state] || 'Đang kiểm tra'))
  if (row.state === 'closed' && (row.kind === 'gold' || row.method === 'free')) box.replaceChildren(el('strong', 'Đã hủy đơn 0đ · Kích hoạt thất bại'))
  if (row.kind === 'gold' && row.overdue && ['pending','sending'].includes(row.state))
    box.replaceChildren(el('strong', 'Đang đối soát. Hệ thống không gửi lại đơn. Vui lòng liên hệ Zalo.'))
  if (row.order_code) box.append(el('p', row.title + ' · #' + row.order_code + ' · ' + money(row.amount)))
  if (row.method) {
    const payment = { wallet: 'Số dư ví', qr: 'Chuyển khoản QR', free: 'Miễn phí' }[row.method]
    box.append(el('p', payment + (row.discountAmount ? ' · Đã giảm ' + money(row.discountAmount) : '')))
  }
  if (['queued', 'review', 'manual'].includes(row.state))
    box.append(Object.assign(el('a', 'Hỗ trợ qua Zalo'), { href: 'https://zalo.me/0369587039' }))
  for (const item of row.delivery?.items || []) box.append(el('p', item))
  const install = zioInstallUrl(row.delivery?.safariQuickInstall)
  if (install) box.append(Object.assign(el('a', 'Cài DNS bằng Safari'), { href: install, rel: 'noreferrer' }))
  else if (row.delivery?.dohUrl) box.append(el('p', row.delivery.dohUrl))
  if (['queued', 'waiting', 'pending', 'sending', 'unpaid'].includes(row.state)) {
    const check = button('Kiểm tra lại', () => loadReceipt(box, row.id))
    box.append(check)
    if (row.state === 'pending' || (row.kind === 'gold' && ['queued','waiting','sending'].includes(row.state)))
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

export function goldAccountStatus() {
  return request({ action: 'gold_account' })
}
export function goldLogin(email, password) {
  return request({ action: 'gold_login', email, password })
}
export function goldSendOtp(challengeId, phone) {
  return request({ action: 'gold_send_otp', challengeId, phone })
}
export function goldVerifyOtp(challengeId, phone, code) {
  return request({ action: 'gold_verify_otp', challengeId, phone, code })
}
export function goldCancelAuth(challengeId) {
  return request({ action: 'gold_cancel_auth', challengeId })
}
export function goldDisconnect() {
  return request({ action: 'gold_disconnect' })
}

export function goldActivation(entry, code) {
  const box = el('div')
  box.className = 'zio-gold'
  async function check(connectionId) {
    box.replaceChildren(el('p', 'Đang kiểm tra đơn…'))
    try {
      const row = await request({ action: 'gold', code: Number(code), connectionId })
      if (row.state === 'unlinked') {
        box.replaceChildren(el('p', 'Kết nối Locket đã hết hạn hoặc thay đổi. Hãy liên hệ hỗ trợ và giữ lại mã đơn.'),
          Object.assign(el('a', 'Hỗ trợ qua Zalo'), { href: 'https://zalo.me/0369587039' }))
        return
      }
      if (row.state !== 'new') return renderReceipt(box, row)
      if (!row.connectionId || !row.username) throw Error('unavailable')
      const send = button('Xác nhận kích hoạt', () => {
        send.disabled = true
        check(row.connectionId)
      })
      box.replaceChildren(el('strong', 'Tài khoản nhận Gold · @' + row.username),
        el('small', 'Kiểm tra đúng tài khoản. Mỗi đơn chỉ kích hoạt một lần.'), send)
    } catch {
      box.replaceChildren(button('Chưa có kết quả. Kiểm tra lại', () => check()))
    }
  }
  box.append(button('Xem trạng thái Gold', () => check()))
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

export function storefront(root, dns) {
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

  const catalogs = new Map()
  function catalog(card, refresh = false) {
    const app = card.dataset.app
    const cached = catalogs.get(app)
    if (!refresh && cached && Date.now() - cached.at < 30000) return cached.items
    const items = request({ action: 'catalog', app }).then(({ items }) => {
      if (!Array.isArray(items)) throw Error('unavailable')
      if (app !== 'shop') {
        if (!items.every(item => item.product === app && Number.isSafeInteger(item.amount) &&
          item.amount > 0 && typeof item.package === 'string' && typeof item.label === 'string'))
          throw Error('invalid_catalog')
        dns.showPrice(card, items)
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
      catalog(target).catch(() => {
        const price = target.querySelector('[data-price-pending]')
        if (price) {
          price.removeAttribute('data-price-pending')
          price.textContent = 'Xem giá'
        }
      })
    }
  }, { rootMargin: '160px 0px' })
  if (!root.closest('[data-mod-only]')) root.querySelectorAll('.vip-card').forEach(card => observer.observe(card))

  async function openPlans(card, notice = '', term = dns.term) {
    const current = ++version
    const app = card.dataset.app
    const shop = app === 'shop'
    if (shop) title.textContent = 'Gian hàng số'
    else title.replaceChildren(...card.querySelector('h4').cloneNode(true).childNodes)
    dns.details(dialog, card)
    icons.replaceChildren(...Array.from(card.querySelectorAll('.vip-logos img'), img => img.cloneNode()))
    plans.replaceChildren()
    plans.hidden = false
    dialog.querySelector('.vip-review').hidden = true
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
      const preferred = items.find(item => item.package === term)
      if (!shop && !preferred) info.textContent = 'Chưa có thời hạn này. Bạn chọn thời hạn khác nhé.'
      let selected
      function select(item, option) {
        if (busy) return
        selected = item
        if (!shop) info.textContent = 'Chọn thời hạn'
        for (const b of plans.children) b.setAttribute('aria-pressed', String(b === option))
        pay.hidden = Boolean(status.querySelector('a'))
        pay.textContent = 'Tiếp tục · ' + money(item.amount)
      }
      for (const item of items) {
        const option = button('', () => select(item, option))
        option.append(el('span', shop ? item.title : item.label), el('strong', money(item.amount)))
        option.setAttribute('aria-pressed', 'false')
        plans.append(option)
        if (!shop && item === preferred) select(item, option)
      }
      const review = dialog.querySelector('.vip-review')
      const form = review.querySelector('form')
      const code = form.querySelector('input')
      const apply = form.querySelector('button')
      const back = review.querySelector('.vip-back')
      const methods = review.querySelector('fieldset')
      const [qr, wallet] = methods.querySelectorAll('input')
      const hint = methods.querySelector('.vip-hint')
      let quote, attempt
      const method = () => !quote.amount ? 'free' : wallet.checked ? 'wallet' : 'qr'
      const details = () => ({
        app, product: selected.product, package: selected.package, listAmount: selected.amount
      })
      function lock(on) {
        busy = pay.disabled = close.disabled = field.disabled = on
        back.disabled = apply.disabled = code.disabled = methods.disabled = on
        for (const b of plans.children) b.disabled = on
      }
      function update() {
        if (!quote) {
          pay.textContent = 'Tiếp tục · ' + money(selected.amount)
          return
        }
        const pendingCode = code.value.trim().toUpperCase() !== (quote.promo || '')
        pay.disabled = pendingCode
        pay.textContent = pendingCode ? 'Áp dụng hoặc xóa mã để tiếp tục'
          : !quote.amount ? 'Xác nhận đơn 0 ₫'
          : (wallet.checked ? 'Thanh toán bằng ví · ' : 'Tạo mã QR · ') + money(quote.amount)
        hint.textContent = wallet.checked ? 'Số dư sau thanh toán ' + money(quote.balance - quote.amount)
          : 'Mỗi mã QR chỉ sử dụng một lần.'
        if (wallet.disabled && quote.walletEnabled && quote.amount) {
          hint.append(' Số dư chưa đủ. ', Object.assign(el('a', 'Nạp thêm'), { href: '/tai-khoan/#wallet' }))
        }
      }
      function showQuote(data) {
        quote = data
        attempt = null
        info.textContent = shop ? selected.title : selected.label
        plans.hidden = field.hidden = true
        review.hidden = false
        dialog.scrollTop = 0
        code.value = data.promo || ''
        code.readOnly = !!data.promo
        apply.textContent = data.promo ? 'Bỏ mã' : 'Áp dụng'
        review.querySelector('.vip-base').textContent = money(selected.amount)
        const discount = review.querySelector('.vip-discount')
        discount.parentElement.hidden = !data.discountAmount
        discount.textContent = '−' + money(data.discountAmount)
        review.querySelector('.vip-total').textContent = money(data.amount)
        methods.hidden = !data.amount
        wallet.disabled = !data.walletEnabled || data.balance < data.amount || !data.amount
        if (wallet.disabled) qr.checked = true
        methods.querySelector('span').textContent = data.walletEnabled ? money(data.balance) : 'Tạm khóa'
        status.textContent = ''
      }
      async function checkout(confirm) {
        if (busy || !selected || current !== version) return
        lock(true)
        pay.textContent = confirm ? 'Đang xử lý…' : 'Đang kiểm tra giá…'
        status.replaceChildren()
        try {
          if (!confirm) {
            const promo = quote?.promo ? '' : code.value.trim()
            const data = await request({ action: 'quote', ...details(), amount: selected.amount, promo })
            if (quote && data.owner !== quote.owner) throw Error('account_changed')
            showQuote(data)
            return
          }
          const checking = !!attempt && attempt.method !== 'qr'
          attempt ??= {
            action: 'begin', id: crypto.randomUUID(), ...details(), amount: quote.amount,
            owner: quote.owner, method: method(), promo: quote.promo, customerInput: shop ? field.value : ''
          }
          const { url, receipt } = checking
            ? { receipt: await request({ action: 'refresh', id: attempt.id }) }
            : await request(attempt)
          if (receipt) {
            dialog.close()
            renderReceipt(result, receipt)
            result.append(Object.assign(el('a', 'Đơn hàng của tôi'), { href: '/tai-khoan/#orders' }))
            result.scrollIntoView({ block: 'center' })
          } else if (attempt.method === 'qr' && validPaymentUrl(url)) {
            location.assign(url)
          } else throw Error('unavailable')
        } catch (e) {
          const messages = {
            invalid_promo: 'Mã không áp dụng cho gói này, đã hết hạn hoặc hết lượt.',
            wallet_disabled: 'Ví đang tạm khóa. Vui lòng chọn QR.',
            insufficient_balance: 'Số dư không đủ. Vui lòng nạp thêm hoặc chọn QR.',
            not_available: 'Gói này đang tạm ngừng nhận đơn.',
            rate_limit: 'Bạn vừa tạo nhiều đơn. Vui lòng thử lại sau một phút.',
            account_changed: 'Tài khoản đã thay đổi. Vui lòng tải lại trang.',
            price_changed: 'Giá đã thay đổi. Vui lòng kiểm tra lại trước khi thanh toán.'
          }
          if (['login', 'session_expired'].includes(e.message)) {
            status.replaceChildren(Object.assign(el('a', 'Đăng nhập để mua gói'), { href: '/tai-khoan/' }))
            pay.hidden = review.hidden = true
          } else if (e.message === 'price_changed' || e.message === 'account_changed') {
            openPlans(card, messages[e.message], selected.package)
          } else if (Object.hasOwn(messages, e.message)) {
            attempt = null
            status.textContent = messages[e.message]
            if (['insufficient_balance', 'wallet_disabled'].includes(e.message)) {
              if (e.message === 'wallet_disabled') quote.walletEnabled = false
              wallet.disabled = qr.checked = true
              methods.querySelector('span').textContent = e.message === 'wallet_disabled' ? 'Tạm khóa' : 'Không đủ'
            }
            if (confirm && e.message === 'invalid_promo') {
              status.textContent += ' Bỏ mã để tính lại giá.'
            }
          } else if (confirm) {
            status.append('Chưa xác nhận được giao dịch. Kiểm tra đơn trước khi thử lại.',
              Object.assign(el('a', 'Đơn hàng của tôi'), { href: '/tai-khoan/#orders' }))
          } else status.textContent = 'Chưa kiểm tra được giá. Vui lòng thử lại.'
        } finally {
          lock(false)
          if (current === version && dialog.open) {
            update()
            if (attempt) {
              back.disabled = apply.disabled = code.disabled = methods.disabled = true
              pay.textContent = 'Kiểm tra lại đơn này'
            }
          }
        }
      }
      qr.checked = true
      code.value = ''
      form.onsubmit = event => {
        event.preventDefault()
        if (!code.value.trim()) return code.focus()
        checkout(false)
      }
      code.oninput = () => { status.textContent = ''; update() }
      methods.onchange = update
      back.onclick = () => {
        quote = null
        code.value = ''
        qr.checked = true
        review.hidden = true
        plans.hidden = false
        dialog.scrollTop = 0
        field.hidden = !shop
        info.textContent = shop ? 'Chọn sản phẩm' : 'Chọn thời hạn'
        status.textContent = ''
        update()
      }
      pay.onclick = () => checkout(!!quote)
    } catch {
      if (!dialog.open || current !== version) return
      info.textContent = 'Chưa tải được giá.'
      status.replaceChildren(button('Thử lại', () => openPlans(card, notice, term)))
    }
  }
  for (const card of root.querySelectorAll('[data-app]')) {
    const trigger = card.querySelector('button') || card
    trigger.onclick = () => openPlans(card)
  }
  window.addEventListener('pageshow', event => {
    if (event.persisted && busy) {
      busy = pay.disabled = close.disabled = field.disabled = false
      dialog.close()
    }
  })
}
