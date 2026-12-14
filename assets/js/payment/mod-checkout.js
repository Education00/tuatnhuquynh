import { showReceiptActions } from './receipt.js'
import { money } from '../format.js'
import { checkoutSkeleton } from '../loading.js'
import { validPaymentUrl } from './payment-links.js'

let closeActiveCheckout
export function openCheckout({
  plan,
  title,
  price,
  trigger,
  savedOrder,
  handle,
  beginOrder,
  orderApi,
  storeOrigin
}) {
  closeActiveCheckout?.()
  const panel = document.createElement('section')
  panel.className = 'gold-checkout'
  panel.setAttribute('aria-labelledby', 'gold-heading')
  document.querySelector('#checkout-content').append(panel)
  let epoch = 0,
    timer,
    poll
  const node = (tag, text, cls) => {
    const el = document.createElement(tag)
    if (text) el.textContent = text
    if (cls) el.className = cls
    return el
  }
  function button(text, action, cls = 'gold-primary') {
    const b = node('button', text, cls)
    b.type = 'button'
    b.onclick = action
    return b
  }
  function page(label, heading) {
    ++epoch
    clearInterval(timer)
    clearInterval(poll)
    panel.replaceChildren()
    const close = button('×', closeCheckout, 'gold-close')
    close.setAttribute('aria-label', 'Đóng')
    const h = node('h2', heading)
    h.id = 'gold-heading'
    panel.append(node('span', label, 'gold-tag'), close, h)
    panel.scrollTop = 0
  }
  function summary(main, sub, end) {
    const card = node('div', '', 'gold-card')
    const left = node('div')
    left.append(node('strong', main), node('small', sub))
    card.append(left, node('b', end))
    panel.append(card)
  }
  function zaloContact(message) {
    const link = node('a', 'Liên hệ hỗ trợ qua Zalo', 'gold-primary gold-contact')
    link.href = document.querySelector('a.zalo-fab').href
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    panel.append(node('p', message), link)
  }
  function paymentDetails() {
    page(
      plan === 'trial' ? 'Locket Mod' : 'VietQR',
      plan === 'trial' ? 'Gói dùng thử' : 'Thông tin thanh toán'
    )
    if (plan === 'trial') {
      if (!handle) {
        panel.append(button('Chọn tài khoản nhận gói', closeCheckout))
        return
      }
      summary('@' + handle, title, price)
      const params = new URLSearchParams(location.hash.slice(1))
      const receipt = params.get('receipt')
      const validToken = value => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value ?? '')
      if (receipt) {
        params.delete('receipt')
        history.replaceState(null, '', location.pathname + location.search + '#' + params)
      }
      const storageKey = 'mod-trial:' + handle.toLowerCase()
      const deviceKey = storageKey + ':receipt'
      function savedReceipt() {
        try {
          const stored = JSON.parse(localStorage.getItem(deviceKey))
          if (validToken(stored?.token) && stored.until > Date.now()) return stored.token
          if (stored) localStorage.removeItem(deviceKey)
        } catch { /* Storage is optional. */ }
        return null
      }
      let trialToken = validToken(receipt) ? receipt : savedReceipt()
      let restoring = Boolean(trialToken)
      try {
        const previous = sessionStorage.getItem(storageKey)
        if (!trialToken && validToken(previous)) {
          trialToken = previous
          restoring = sessionStorage.getItem(storageKey + ':issued') === previous ||
            Number(sessionStorage.getItem(storageKey + ':until')) > Date.now()
        }
      } catch { /* Storage is optional. */ }
      trialToken ??= crypto.randomUUID()
      function remember(expiresAt) {
        // Only persist a verified receipt, never the DNS URL. The server rechecks it on every visit.
        const limit = Date.now() + 3 * 86400000
        const until = Math.min(Date.parse(expiresAt) || limit, limit)
        try {
          localStorage.setItem(deviceKey, JSON.stringify({ token: trialToken, until }))
        } catch { /* The current tab can still keep its receipt. */ }
        try {
          sessionStorage.setItem(storageKey, trialToken)
          sessionStorage.removeItem(storageKey + ':issued')
          sessionStorage.setItem(storageKey + ':until', String(until))
        } catch { /* Storage is optional. */ }
      }
      function showActive(expiresAt) {
        page('Locket Mod', 'Tài khoản đang có gói còn hạn')
        summary('@' + handle, title, price)
        expiry(expiresAt)
        panel.append(node('p', 'Mở link riêng đã nhận một lần trên trình duyệt này để tự hiện DNS.'))
        const support = node('a', 'Liên hệ hỗ trợ', 'dns-guide')
        support.href = document.querySelector('a.zalo-fab').href
        support.rel = 'noreferrer'
        panel.append(support)
      }
      function expiry(value) {
        if (!Number.isFinite(Date.parse(value))) return
        const end = new Date(value).toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short'
        })
        document.querySelector('#order-duration').textContent = 'Đến ' + end
        panel.append(node('p', 'Gói còn hiệu lực đến ' + end + ' (giờ Việt Nam).'))
      }
      if (!restoring) panel.append(node('p', 'Mỗi tài khoản Locket được dùng thử miễn phí 3 ngày một lần.'))
      const start = button(restoring ? 'Xem lại liên kết DNS' : 'Xác nhận dùng thử 0đ', async () => {
        if (start.disabled) return
        start.disabled = true
        start.textContent = restoring ? 'Đang tải liên kết…' : 'Đang kiểm tra tài khoản…'
        try {
          if (!restoring) {
            try { sessionStorage.setItem(storageKey, trialToken) } catch { /* Storage is optional. */ }
          }
          const result = await orderApi({ action: restoring ? 'trial_receipt' : 'trial', handle, trialToken })
          if (!panel.isConnected) return
          remember(result.expiresAt)
          page('Locket Mod', result.expiresAt ? 'Gói của bạn đang hoạt động' : 'Đã kích hoạt dùng thử 3 ngày')
          summary('@' + handle, title, price)
          expiry(result.expiresAt)
          showLinks(result.links)
        } catch (error) {
          if (!panel.isConnected) return
          if (error.code === 'trial_active') {
            showActive(error.expiresAt)
          } else if (error.code === 'trial_unavailable') {
            start.remove()
            panel.append(node('p', restoring ? 'Biên nhận không hợp lệ hoặc đã hết hạn.' : 'Tài khoản này không còn lượt dùng thử.'))
          } else {
            start.textContent = 'Thử lại'
            start.disabled = false
            if (!panel.querySelector('.gold-contact'))
              zaloContact('Chưa nhận được kết quả. Bạn có thể thử lại hoặc liên hệ hỗ trợ.')
          }
        }
      })
      panel.append(start)
      // A private link opened in another tab can unlock the pending checkout here.
      function syncReceipt(event) {
        if (event.key !== deviceKey || !panel.isConnected || panel.querySelector('#dns-url')) return
        const current = savedReceipt()
        if (!current || current === trialToken) return
        location.reload()
      }
      window.addEventListener('storage', syncReceipt)
      if (restoring) start.click()
      return
    }
    if (!handle) {
      panel.append(button('Chọn tài khoản nhận gói', closeCheckout))
      return
    }
    summary('@' + handle, title, price)
    const message = node('div')
    message.setAttribute('role', 'status')
    const confirm = button('Xác nhận thanh toán', async () => {
      if (confirm.disabled) return
      confirm.disabled = true
      message.replaceChildren(checkoutSkeleton('Đang tạo đơn thanh toán'))
      const requestId = history.state?.checkoutRequest || crypto.randomUUID()
      history.replaceState({ checkoutRequest: requestId }, '')
      try {
        const url = await beginOrder(plan, handle, requestId)
        location.assign(url)
      } catch (error) {
        if (error.code === 'session_expired') {
          message.textContent = 'Phiên đăng nhập đã hết hạn. '
          message.append(Object.assign(node('a', 'Đăng nhập lại'), { href: 'https://account.huuanh.shop/tai-khoan/' }))
          return
        }
        message.textContent = error.code === 'price_changed' ? 'Giá đã thay đổi. Hãy tải lại trang để kiểm tra.' :
          error.code === 'mod_unavailable' ? 'Gói này đang tạm ngừng. Bạn chưa cần chuyển tiền.' :
          'Chưa tạo được đơn. Bạn có thể bấm xác nhận để thử lại.'
      } finally {
        confirm.disabled = false
      }
    })
    panel.append(confirm, message)
  }
  function renderTransfer(order) {
    const pending = node('div', '', 'payment-pending')
    pending.setAttribute('role', 'status')
    pending.append(node('strong', 'Đơn hàng đang chờ thanh toán'), node('small', 'Mã đơn ' + order.orderCode))
    panel.append(pending)
    const clock = node('small', '', 'pending-expiry')
    pending.append(clock)
    const transfer = order.transfer
    const qr = qrcode(0, 'M')
    qr.addData(transfer.qr)
    qr.make()
    const img = node('img')
    img.alt = 'QR thanh toán cho đơn ' + order.orderCode
    img.src = qr.createDataURL(7, 28)
    const link = node('a')
    link.download = 'QR-' + order.orderCode + '.gif'
    link.href = img.src
    link.append(img)

    const figure = node('figure', '', 'transfer-qr')
    const wordmark = node('strong', 'Viet', 'vietqr-word')
    wordmark.append(node('span', 'QR'))
    figure.append(wordmark, link)
    if (String(transfer.bin) === '970422') {
      const bankLogo = node('img', '', 'transfer-bank-logo')
      bankLogo.src = '/assets/logos/mb.png'
      bankLogo.alt = 'MB'
      figure.append(bankLogo)
    }
    figure.append(node('figcaption', 'Chọn mã QR để lưu ảnh'))
    panel.append(
      node(
        'p',
        'Mở ứng dụng ngân hàng để quét mã VietQR hoặc chuyển khoản theo thông tin bên dưới.',
        'transfer-guide'
      ),
      figure
    )
    const rows = node('div', '', 'gold-rows')
    for (const [label, value, copy] of [
      ['Ngân hàng', String(transfer.bin) === '970422' ? 'Ngân hàng TMCP Quân đội (MB)' : transfer.bin, false],
      ['Chủ tài khoản', transfer.name, false],
      ['Số tài khoản', transfer.account, true],
      ['Số tiền', String(order.amount), true],
      ['Nội dung', transfer.description, true]
    ]) {
      if (!value) continue
      const row = node('div')
      row.append(node('span', label), node('strong', label === 'Số tiền' ? money(value) : String(value)))
      if (copy)
        row.append(
          button(
            'Sao chép',
            async (e) => {
              const b = e.currentTarget
              try {
                await navigator.clipboard.writeText(String(value))
                b.textContent = 'Đã sao chép'
              } catch {
                b.textContent = 'Sao chép thủ công'
              }
            },
            'gold-copy'
          )
        )
      rows.append(row)
    }
    panel.append(rows)
    panel.append(node('p', 'Vui lòng chuyển đúng số tiền và nội dung của đơn hàng.'))
    return clock
  }
  function showLinks(links) {
    const trusted = url => typeof url === 'string' && url.startsWith('https://manhlocket.click/') ? url : null
    const install = trusted(links?.dns_install_url)
    const guide = trusted(links?.dns_guide_url)
    if (!install && !guide) {
      panel.append(node('p', 'Chưa có liên kết DNS. Vui lòng liên hệ hỗ trợ.'))
      return
    }
    const label = node('label', install ? 'Liên kết cài DNS' : 'Liên kết hướng dẫn DNS', 'dns-label')
    const field = node('textarea', '', 'dns-url')
    field.id = 'dns-url'
    label.htmlFor = field.id
    field.readOnly = true
    field.spellcheck = false
    field.rows = 3
    field.value = install || guide
    field.onclick = () => field.select()
    const message = node('small', 'Giữ riêng liên kết này cho tài khoản của bạn.', 'dns-status')
    message.setAttribute('role', 'status')
    const copy = button('Sao chép', async () => {
      try {
        await navigator.clipboard.writeText(field.value)
        message.textContent = 'Đã sao chép liên kết DNS.'
        copy.textContent = 'Đã sao chép'
      } catch {
        field.focus()
        field.select()
        field.setSelectionRange(0, field.value.length)
        message.textContent = 'Đã chọn liên kết. Nhấn giữ rồi chọn Sao chép.'
      }
    }, 'dns-copy')
    const header = node('div', '', 'dns-heading')
    header.append(label, copy)
    panel.append(header, field, message)
    if (install) {
      const quick = node('a', 'Cài DNS nhanh', 'gold-primary gold-contact dns-install')
      quick.href = install
      quick.rel = 'noopener noreferrer'
      panel.append(quick)
    }
    if (guide) {
      const help = node('a', 'Xem hướng dẫn DNS', 'dns-guide')
      help.href = guide
      help.target = '_blank'
      help.rel = 'noopener noreferrer'
      panel.append(help)
    }
  }
  function paid(order, attempts = 0) {
    page('VietQR', 'Thanh toán thành công')
    summary('@' + handle, 'Mã đơn ' + order.orderCode, price)
    if (order.activation === 'ready') {
      panel.append(node('p', 'Đã kích hoạt Locket Mod.'))
      showLinks(order.links)
    } else if (['queued', 'sending'].includes(order.activation) && attempts < 10) {
      panel.append(node('p', 'Đang kích hoạt Locket Mod. Bạn có thể mở lại liên kết đơn hàng để xem kết quả.'))
      const current = epoch
      timer = setTimeout(async () => {
        if (!panel.isConnected || epoch !== current) return
        const next = await orderApi({ action: 'read', token: savedOrder.token }).catch(() => null)
        if (panel.isConnected && epoch === current) paid(next?.paid ? next : order, attempts + 1)
      }, 3000)
      return
    } else if (order.activation) {
      panel.append(node('p', 'Chưa xác nhận được kích hoạt. Vui lòng liên hệ hỗ trợ và không thanh toán lại.'))
    }
    zaloContact('Nếu cần hỗ trợ, hãy gửi mã đơn và tên tài khoản Locket qua Zalo.')
    if (!order.activation) showReceiptActions(panel, order.orderCode, new URL('/', storeOrigin).href)
  }
  function reviewNewOrder() {
    const url = new URL('/payment.html', storeOrigin)
    url.searchParams.set('plan', plan)
    url.hash = new URLSearchParams({ handle })
    location.assign(url)
  }
  function expired() {
    page('VietQR', 'Mã QR đã hết hạn')
    panel.append(button('Quay lại xác nhận đơn mới', reviewNewOrder))
  }
  async function pay(initial) {
    page('VietQR', 'Quét mã để thanh toán')
    summary('@' + handle, title, price)
    const state = node('div')
    state.append(checkoutSkeleton('Đang lấy mã QR', 'qr'))
    state.setAttribute('role', 'status')
    panel.append(state)
    const current = epoch
    try {
      const order =
        initial?.paid || initial?.expired || initial?.review || initial?.checkoutUrl || initial?.transfer?.qr
          ? initial
          : await orderApi({ action: 'resolve', token: savedOrder.token })
      if (!panel.isConnected || epoch !== current) return
      if (order.paid === true) return paid(order)
      if (order.expired) return expired()
      if (order.review || validPaymentUrl(order.checkoutUrl)) {
        page('VietQR', order.review ? 'Đang đối soát giao dịch' : 'Đơn hàng đang chờ thanh toán')
        panel.append(node('p', 'Mã đơn ' + order.orderCode))
        if (order.review)
          panel.append(node('p', 'Vui lòng kiểm tra lại trạng thái đơn trước khi chuyển thêm tiền.'))
        else
          panel.append(
            Object.assign(node('a', 'Mở mã QR trên payOS', 'gold-primary gold-contact'), {
              href: order.checkoutUrl
            })
          )
        panel.append(button('Kiểm tra giao dịch', () => pay()))
        return
      }
      if (!order.transfer?.qr) throw new Error('missing_qr')
      if (!Number.isSafeInteger(Number(order.amount)) || order.amount <= 0) throw new Error('invalid_amount')
      state.remove()
      const clock = renderTransfer(order)
      const status = node('div')
      status.setAttribute('role', 'status')
      let checking = false
      async function check(explicit = false) {
        if (checking) return
        checking = true
        if (explicit) status.replaceChildren(checkoutSkeleton('Đang kiểm tra giao dịch'))
        try {
          const update = await orderApi({ action: 'read', token: savedOrder.token })
          if (epoch !== current) return
          if (update.paid === true) return paid(update)
          if (update.expired) return expired()
          if (update.review) return pay(update)
          status.textContent = 'Chưa nhận được thanh toán.'
        } catch {
          if (epoch === current) status.textContent = 'Chưa kiểm tra được. Vui lòng thử lại.'
        } finally {
          checking = false
        }
      }
      panel.append(
        status,
        button('Kiểm tra giao dịch ngay', () => check(true))
      )
      const expiry = Date.parse(order.expiresAt)
      function tick() {
        const secs = Math.max(0, Math.ceil((expiry - Date.now()) / 1000))
        clock.textContent =
          'Mã QR còn hiệu lực ' + Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0')
        if (!secs) {
          clearInterval(timer)
          check()
        }
      }
      poll = setInterval(check, 7000)
      if (Number.isFinite(expiry)) {
        timer = setInterval(tick, 1000)
        tick()
      }
    } catch (error) {
      if (epoch !== current || !panel.isConnected) return
      state.textContent =
        error.code === 'mod_unavailable' ? 'Gói này đang tạm ngừng. Bạn chưa cần chuyển tiền.' :
        error.providerCode === '423'
          ? 'Dịch vụ VietQR đang tạm gián đoạn. Vui lòng thử lại sau.'
          : 'Chưa lấy được mã QR. Vui lòng thử lại.'
      panel.append(
        button(
          error.retryNew ? 'Quay lại xác nhận đơn mới' : 'Thử lại',
          error.retryNew ? reviewNewOrder : () => pay()
        ),
        button('Quay lại chọn gói', closeCheckout, 'gold-link')
      )
    }
  }
  function closeCheckout() {
    ++epoch
    clearInterval(timer)
    clearInterval(poll)
    panel.remove()
    closeActiveCheckout = null
    location.href = trigger.href
  }
  closeActiveCheckout = closeCheckout
  if (savedOrder) pay(savedOrder)
  else paymentDetails()
  panel.tabIndex = -1
}
