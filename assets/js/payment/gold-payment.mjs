import { showReceiptActions } from './receipt.js'
import { money as format } from '../format.js'
import { goldOrderApi as api } from './gold-order-client.mjs'
import { validPaymentUrl } from './payment-links.js'
import { transferRows } from './transfer-details.mjs'

const canonical = 'https://payment.huuanh.shop'
const hosts = ['www.huuanh.shop', 'huuanh.shop']
if (hosts.includes(location.hostname)) {
  location.replace(canonical + location.pathname + location.search + location.hash)
} else {
  renderGoldPayment()
}
function renderGoldPayment() {
  const priceByPlan = { 'gold-1': 10000, 'gold-2': 20000, 'gold-3': 30000, 'gold-6': 50000, 'gold-12': 90000 }
  const legacyPrices = { 'gold-1': 10000, 'gold-3': 25000, 'gold-6': 50000, 'gold-12': 85000 }
  const tokenPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
  const panel = document.createElement('section')
  panel.className = 'gold-checkout'
  document.querySelector('#checkout-content').replaceChildren(panel)
  panel.setAttribute('aria-live', 'polite')
  const node = (tag, text = '', cls = '') =>
    Object.assign(document.createElement(tag), { textContent: text, className: cls })
  function card(label, title, detail) {
    panel.replaceChildren(node('span', label, 'gold-tag'), node('h2', title), node('p', detail))
  }
  function button(text, action) {
    const b = node('button', text, 'gold-primary')
    b.type = 'button'
    b.addEventListener('click', action)
    panel.append(b)
    return b
  }
  function checkingBadge() {
    const badge = node('div', '', 'gold-payment-checking')
    const spinner = node('span', '', 'gold-payment-spinner')
    spinner.setAttribute('aria-hidden', 'true')
    badge.append(spinner, node('span', 'Đang kiểm tra thanh toán'))
    return badge
  }
  function successMark() {
    const mark = node('div', '', 'gold-payment-success-mark')
    mark.setAttribute('aria-hidden', 'true')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const tick = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('fill', 'none')
    tick.setAttribute('d', 'M5 12.5 10 17l9-10')
    tick.setAttribute('pathLength', '1')
    tick.setAttribute('stroke', 'currentColor')
    tick.setAttribute('stroke-width', '2.75')
    tick.setAttribute('stroke-linecap', 'round')
    tick.setAttribute('stroke-linejoin', 'round')
    svg.append(tick)
    mark.append(svg)
    return mark
  }
  function showSummary(plan, amount) {
    document.querySelector('#order-name').textContent = 'Locket Gold'
    document.querySelector('#order-duration').textContent = plan.slice(5) + ' tháng'
    document.querySelector('#order-price').textContent = format(amount)
    document.querySelector('#order-summary').hidden = false
  }
  function showPaymentMethods(walletEnabled) {
    const methods = node('fieldset', '', 'gold-payment-methods')
    methods.append(node('legend', 'Phương thức thanh toán'))
    const radios = {}
    for (const [value, title, subtitle, available] of [
      ['qr', 'Mã QR', 'Chuyển khoản VietQR', true],
      ['wallet', 'Ví của tôi', walletEnabled ? 'Dùng số dư trong ví' : 'Tạm ngừng', walletEnabled]
    ]) {
      const label = node('label', '', 'gold-payment-method')
      const radio = node('input')
      radio.type = 'radio'
      radio.name = 'gold-payment-method'
      radio.value = value
      radio.disabled = !available
      radios[value] = radio
      const copy = node('span')
      copy.append(node('strong', title), node('small', subtitle))
      label.append(radio, copy)
      methods.append(label)
    }
    panel.append(methods)
    return radios
  }
  function chooseMethod(plan, amount, token, orderCode, walletEnabled) {
    showSummary(plan, amount)
    card(
      'Locket Gold',
      amount === 0 ? 'Xác nhận đơn miễn phí' : 'Chọn cách thanh toán',
      'Mã đơn ' + orderCode + ' · ' + format(amount)
    )
    const methods = amount === 0 ? null : showPaymentMethods(walletEnabled)
    const error = node('p', '', 'gold-order-error')
    error.hidden = true
    const label = amount === 0 ? 'Xác nhận đơn 0đ' : 'Xác nhận'
    const confirm = button(label, async () => {
      if ((methods && !methods.qr.checked && !methods.wallet.checked) || confirm.disabled) return
      confirm.disabled = true
      const useWallet = methods?.wallet.checked && walletEnabled
      confirm.textContent = amount === 0 ? 'Đang xác nhận…' : useWallet ? 'Đang mở ví…' : 'Đang tạo mã QR…'
      error.hidden = true
      try {
        if (amount === 0) return read(token)
        if (useWallet) {
          location.assign('https://www.huuanh.shop/tai-khoan/#goldWallet=' + token)
          return
        }
        const o = await api({ action: 'confirm_qr', token })
        if (
          !validSummary(o) ||
          o.plan !== plan ||
          o.amount !== amount ||
          (orderCode && o.orderCode !== orderCode) ||
          o.state === 'choose'
        )
          throw Error('order mismatch')
        renderOrder(o, token)
      } catch {
        confirm.disabled = false
        confirm.textContent = label
        error.textContent = amount === 0 ? 'Chưa xác nhận được đơn. Vui lòng thử lại.' : useWallet
          ? 'Chưa mở được ví. Bạn có thể thử lại.'
          : 'Chưa nhận được mã QR. Vui lòng kiểm tra lại đơn sau ít phút.'
        error.hidden = false
      }
    })
    panel.append(error)
    if (!methods) return
    const { qr, wallet } = methods
    confirm.disabled = true
    for (const radio of [qr, wallet])
      radio.addEventListener('change', () => {
        confirm.disabled = !qr.checked && !wallet.checked
        confirm.textContent = wallet.checked ? 'Thanh toán bằng ví' : 'Xác nhận'
      })
  }
  let poll,
    lastState = '',
    reading = false
  const validPrice = (o) =>
    o &&
    Object.hasOwn(priceByPlan, o.plan) &&
    (o.baseAmount === priceByPlan[o.plan] || o.baseAmount === legacyPrices[o.plan]) &&
    Number.isSafeInteger(o.discountAmount) &&
    o.discountAmount >= 0 &&
    Number.isSafeInteger(o.amount) &&
    (o.amount === 0 || o.amount >= 2000) &&
    o.amount === o.baseAmount - o.discountAmount
  const validSummary = (o) => validPrice(o) && typeof o.orderCode === 'string' && /^\d+$/.test(o.orderCode)
  function renderOrder(o, token) {
    clearTimeout(poll)
    showSummary(o.plan, o.amount)
    if (o.state === 'choose') {
      lastState = 'choose'
      chooseMethod(o.plan, o.amount, token, o.orderCode, o.walletEnabled === true)
      return
    }
    if (o.state === 'paid') {
      clearTimeout(poll)
      if (o.amount === 0) card('Miễn phí', 'Đã xác nhận đơn 0đ', 'Mã đơn ' + o.orderCode)
      else card(o.method === 'wallet' ? 'Ví của tôi' : 'VietQR', 'Thanh toán thành công', 'Mã đơn ' + o.orderCode)
      panel.insertBefore(successMark(), panel.querySelector('h2'))
      const link = node('a', 'Liên hệ Zalo để kích hoạt Gold', 'gold-primary gold-contact')
      link.href = 'https://zalo.me/0369587039'
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      const activate = node('a', 'Kích hoạt trong Đơn hàng', 'gold-primary gold-contact')
      activate.href = 'https://www.huuanh.shop/tai-khoan/#orders'
      panel.append(node('p', 'Mở đơn đã thanh toán trong tài khoản để kiểm tra tài khoản nhận Gold và xác nhận kích hoạt. Nếu cần hỗ trợ, gửi mã đơn qua Zalo.'), activate, link)
      showReceiptActions(panel, o.orderCode, 'https://www.huuanh.shop/')
      return
    }
    if (o.state === 'hosted' && validPaymentUrl(o.checkoutUrl)) {
      card('VietQR', 'Đơn hàng đang chờ thanh toán', 'Mã đơn ' + o.orderCode)
      panel.append(
        Object.assign(node('a', 'Mở mã QR trên payOS', 'gold-primary gold-contact'), { href: o.checkoutUrl })
      )
      button('Kiểm tra giao dịch', () => read(token))
      return
    }
    if (
      o.state === 'pending' &&
      typeof o.qr === 'string' &&
      o.qr &&
      Number.isFinite(o.expiresAt) &&
      o.expiresAt > Date.now()
    ) {
      if (lastState !== 'pending') {
        card('VietQR', 'Đơn hàng đang chờ thanh toán', 'Mã đơn ' + o.orderCode + ' · ' + format(o.amount))
        panel.append(checkingBadge())
        const q = window.qrcode(0, 'M')
        q.addData(o.qr)
        q.make()
        const img = node('img')
        img.alt = 'Mã QR của đơn ' + o.orderCode
        img.src = q.createDataURL(7, 28)
        const download = node('a')
        download.download = 'QR-' + o.orderCode + '.gif'
        download.href = img.src
        download.append(img)
        const figure = node('figure', '', 'transfer-qr')
        figure.append(
          node('strong', 'VietQR', 'vietqr-word'),
          download,
          node('figcaption', 'Chọn mã QR để lưu ảnh')
        )
        panel.append(
          node(
            'p',
            'Mở ứng dụng ngân hàng để quét mã VietQR hoặc dùng thông tin chuyển khoản bên dưới.',
            'transfer-guide'
          ),
          figure
        )
        const rows = node('div', '', 'gold-rows')
        for (const [label, value, copy] of transferRows(o)) {
          const row = node('div')
          row.append(node('span', label), node('strong', label === 'Số tiền' ? format(Number(value)) : value))
          if (copy) {
            const b = node('button', 'Sao chép', 'gold-copy')
            b.type = 'button'
            b.addEventListener('click', async () => {
              try {
                await navigator.clipboard.writeText(value)
                b.textContent = 'Đã sao chép'
              } catch {
                b.textContent = 'Sao chép thủ công'
              }
            })
            row.append(b)
          }
          rows.append(row)
        }
        panel.append(rows, node('p', 'Chuyển đúng số tiền và nội dung. Không chuyển khoản hai lần.'))
      }
      lastState = 'pending'
    } else if (o.state === 'review') {
      if (lastState !== 'review') {
        card(
          'VietQR',
          'Đang đối soát',
          'Chưa xác nhận đủ số tiền. Vui lòng không chuyển thêm khi chưa kiểm tra.'
        )
        panel.append(checkingBadge())
      }
      lastState = 'review'
    } else {
      card('VietQR', 'Mã QR đã hết hạn', 'Nếu bạn đã chuyển tiền, hãy kiểm tra lại trạng thái đơn hàng.')
      button('Kiểm tra lại', () => read(token))
      lastState = 'expired'
      return
    }
    poll = setTimeout(() => read(token), 5000)
  }
  async function read(token) {
    if (reading) return
    reading = true
    try {
      const o = await api({ action: 'read', token })
      if (!validSummary(o)) throw Error('order mismatch')
      renderOrder(o, token)
    } catch {
      card('VietQR', 'Chưa kiểm tra được đơn', 'Nếu đã chuyển tiền, bạn không cần thanh toán lại.')
      button('Thử lại', () => read(token))
      lastState = 'error'
    } finally {
      reading = false
    }
  }
  const plan = new URLSearchParams(location.search).get('plan')
  const token = location.hash.slice(1)
  if (tokenPattern.test(token)) {
    card('Thanh toán', 'Đang tải thông tin đơn', '')
    read(token)
  } else if (Object.hasOwn(priceByPlan, plan)) {
    // Only the storefront can access the customer's account session.
    location.replace('https://www.huuanh.shop/?buy=' + plan + '#pricing')
  } else card('VietQR', 'Chưa chọn gói Gold', 'Quay lại bảng giá để chọn gói.')
}
