import { dnsLinks, ordersUrl } from './dns-links.js?v=dnsfix1'
import { loginForPurchase, requireBuyer } from '../account/purchase.js?v=compat1'
import { storeSession } from '../account/store-session.js?v=compat1'
import { money } from '../format.js'
import { lookupLocketProfile } from '../locket-lookup.js?v=compat1'
import { paymentPlans } from './mod-plans.js'
import { orderApi, trialSession, checkoutTokenPattern, paymentOrigin } from './mod-client.js?v=compat1'

export const modRefundNotice = 'Tiền hoàn sẽ được cộng vào ví Ha Account, kể cả khi bạn thanh toán bằng QR.'
export const modRefundReason = 'Lý do hoàn tiền: Kích hoạt thất bại'

let catalog
let modBatchOnly = false
export function modBatchMode() {
  return modBatchOnly
}
export function modCatalog() {
  if (!catalog || performance.now() - catalog.at > 60000) {
    const prices = orderApi({ action: 'catalog' }).then(({ plans, firstMonthOnly }) => {
      modBatchOnly = firstMonthOnly === true
      const amounts = new Map()
      for (const { plan, amount, discountAmount, baseAmount } of plans) {
        const base = baseAmount ?? paymentPlans.get(plan)?.[1]
        if (paymentPlans.get(plan)?.[1] && Number.isSafeInteger(base) && base >= 2000 && base <= 100000000 && Number.isSafeInteger(amount) && (amount === 0 || amount >= 2000) &&
            Number.isSafeInteger(discountAmount) && discountAmount >= 0 && amount + discountAmount === base)
          amounts.set(plan, amount)
      }
      if (catalog?.prices === prices) catalog.amounts = amounts
      return amounts
    }).catch(() => new Map())
    catalog = { at: performance.now(), prices }
  }
  return catalog.prices
}

const day = new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric'})
function el(tag, cls, text) {
  const item = document.createElement(tag)
  if (cls) item.className = cls
  if (text) item.textContent = text
  return item
}
function button(text, click, cls = 'md-action') {
  const b = el('button', cls, text)
  b.type = 'button'
  b.onclick = click
  return b
}
function getStored(key) {
  try { return sessionStorage.getItem(key) } catch { return null }
}
function store(key, value) {
  try { sessionStorage.setItem(key, value) } catch { /* Optional private tab history. */ }
}

export function openModDialog(plan, initial = '', { direct, onClose, paid, profile: initialProfile, upgrade = false, receipt } = {}) {
  if (!paymentPlans.has(plan) || document.querySelector('#mod-dialog[open]')) return
  function planDetails(id = plan) {
    const [name, amount, duration] = paymentPlans.get(id)
    const trial = id === 'trial'
    return { name, amount, duration, trial, title: trial ? 'Locket Mod Free 3 Days' : name }
  }
  const dialog = el('dialog')
  dialog.id = 'mod-dialog'
  dialog.setAttribute('aria-labelledby', 'md-title')
  const card = el('section', 'md-panel')
  const close = button('', () => dialog.close(), 'md-close')
  close.setAttribute('aria-label', 'Đóng')
  const tag = el('div', 'md-tag', 'Nâng cấp Locket Mod')
  const heading = el('h2')
  heading.id = 'md-title'
  heading.tabIndex = -1
  const status = el('p', 'md-error')
  status.setAttribute('role', 'status')
  const toast = el('div', 'md-toast')
  toast.setAttribute('role', 'status')
  const scope = new AbortController()
  let timer, trialWatch, view = 0, handle = initial || ''
  dialog.append(toast, card)
  document.body.append(dialog)
  dialog.addEventListener('close', () => {
    clearTimeout(timer)
    trialWatch?.abort()
    scope.abort()
    dialog.remove()
    onClose?.()
  }, { once: true })
  dialog.onclick = event => { if (event.target === dialog && !card.inert) dialog.close() }

  window.addEventListener('pageshow', event => {
    if (event.persisted && card.inert) location.reload()
  }, { signal: scope.signal })

  function screen(text, success = false) {
    ++view
    status.textContent = ''
    heading.textContent = text
    card.classList.toggle('md-success', success)
    card.replaceChildren(close, success ? el('div', 'md-done') : tag, heading)
    card.scrollTop = 0
    if (dialog.open) heading.focus({ preventScroll: true })
  }

  function showPaidPlans(profile) {
    trialWatch?.abort()
    screen('Chọn gói Locket Mod')
    card.append(el('p', 'md-hint', 'Nâng cấp cho @' + handle))
    const list = el('div', 'md-options')
    for (const [id, [label, price]] of paymentPlans) {
      if (price <= 0) continue
      const option = button('', async () => {
        if (!await requireBuyer(id, handle) || !dialog.open || !option.isConnected) return
        pricing = null
        plan = id
        confirmProfile(profile)
      }, 'md-option')
      const total = el('strong', '', 'Đang tải giá…')
      option.append(el('span', '', label), total)
      modCatalog().then(prices => { total.textContent = prices.has(id) ? money(prices.get(id)) : 'Xem giá' })
      list.append(option)
    }
    card.append(list, button('Đổi tài khoản', () => {
      plan = 'trial'
      enter('')
    }, 'md-guide'))
  }

  function trialUnavailable(profile) {
    screen('Không còn lượt dùng thử')
    card.append(
      el('p', 'md-hint', '@' + handle + ' đã dùng thử 3 ngày. Mỗi tài khoản chỉ được dùng thử một lần.'),
      button('Nâng cấp gói trả phí', () => showPaidPlans(profile)),
      button('Đổi tài khoản', () => enter(''), 'md-action md-secondary')
    )
  }

  let pricing = null
  function couponField(changed, simple = false) {
    const { amount } = planDetails()
    const field = el('details', 'md-coupon')
    const label = el('summary', '', '+ Bạn có mã giảm giá?')
    const row = el('div', 'md-code')
    const code = el('input')
    code.placeholder = 'Mã giảm giá'
    code.setAttribute('aria-label', code.placeholder)
    code.maxLength = 32
    code.autocomplete = 'off'
    code.spellcheck = false
    code.value = pricing?.promo || ''
    field.open = !!code.value
    const apply = button('Áp dụng', () => refresh(), 'md-apply')
    const note = el('p')
    note.setAttribute('role', 'status')
    const value = () => code.value.trim().toUpperCase() || null
    let loading = false
    function render() {
      const active = pricing?.promo && value() === pricing.promo
      apply.textContent = active ? 'Gỡ mã' : 'Áp dụng'
      const automatic = pricing?.applied === 'plan'
      note.textContent = automatic && active ? 'Ưu đãi theo gói có lợi hơn hoặc bằng mã này. Mã chưa bị trừ lượt.' :
        active ? 'Đã giảm ' + money(pricing.discountAmount) + ' · Còn ' + money(pricing.amount) : ''
      label.textContent = automatic && !simple ? 'Giảm theo gói ' + money(pricing.discountAmount) + ' · Mã ưu đãi' :
        active ? 'Mã ' + pricing.promo + ' · Giảm ' + money(pricing.discountAmount) : '+ Bạn có mã giảm giá?'
    }
    function edited() {
      status.textContent = ''
      if (pricing?.promo) {
        const saved = pricing.planDiscountAmount ?? 0
        pricing = { ...pricing, promo: null, amount: pricing.baseAmount - saved, discountAmount: saved, applied: saved ? 'plan' : 'none' }
      }
      render()
      changed()
    }
    async function refresh(initial = false) {
      if (loading) return
      if (!initial && pricing?.promo && value() === pricing.promo) {
        code.value = ''
        edited()
        return
      }
      const promo = value()
      if (!initial && !promo) { code.focus(); return }
      status.textContent = ''
      loading = code.disabled = apply.disabled = true
      note.textContent = promo ? 'Đang kiểm tra mã…' : ''
      changed()
      try {
        const q = await orderApi({ action: 'quote', plan, promo })
        if (!field.isConnected) return
        const base = q.baseAmount ?? amount
        if (!Number.isSafeInteger(base) || base < 2000 || base > 100000000 ||
            !Number.isSafeInteger(q.amount) || (q.amount !== 0 && q.amount < 2000) || q.amount + q.discountAmount !== base ||
            q.promo !== promo || !Number.isSafeInteger(q.discountAmount) || q.discountAmount < 0 ||
            !Number.isSafeInteger(q.planDiscountAmount ?? 0) || (q.planDiscountAmount ?? 0) < 0 ||
            (q.planDiscountAmount ?? 0) > q.discountAmount ||
            (q.applied === 'plan' ? q.planDiscountAmount !== q.discountAmount || !q.discountAmount :
              Boolean(promo) !== (q.discountAmount > 0))) throw Error()
        pricing = { ...q, baseAmount: base }
        code.value = promo || ''
        render()
      } catch (e) {
        if (!field.isConnected) return
        note.textContent = e.code === 'invalid_promo' ? 'Mã không hợp lệ, đã hết lượt hoặc không áp dụng cho gói này.' :
          promo ? 'Chưa kiểm tra được mã. Vui lòng thử lại.' : 'Chưa tải được giá. '
        if (promo) field.open = true
        else {
          field.open = true
          note.append(button('Thử lại', () => refresh(true), 'md-apply'))
        }
      } finally {
        loading = code.disabled = apply.disabled = false
        if (field.isConnected) changed()
      }
    }
    code.oninput = edited
    code.onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault()
        if (!pricing?.promo) refresh()
      }
    }
    row.append(code, apply)
    field.append(label, row, note)
    render()
    return { field, refresh, valid: () => !loading && !!pricing && value() === (pricing.promo || null) }
  }

  function enter(value) {
    const { title, duration, trial } = planDetails()
    const hintedPrice = catalog && performance.now() - catalog.at < 60000 ? catalog.amounts?.get(plan) : null
    const priceText = () => pricing ? money(pricing.amount) : hintedPrice != null ? money(hintedPrice) : 'Đang tải giá…'
    trialWatch?.abort()
    screen('Dán link Locket của bạn')
    const form = el('form')
    const input = el('input', 'md-target')
    input.value = value
    input.placeholder = 'Tên người dùng hoặc link Locket'
    input.setAttribute('aria-label', input.placeholder)
    input.autocapitalize = 'none'
    input.autocomplete = 'off'
    input.spellcheck = false
    input.enterKeyHint = 'go'
    input.required = true
    input.maxLength = 2048
    const planRow = el('div', 'md-box md-plan')
    const detail = el('div')
    detail.append(el('strong', '', title), el('span', '', trial ? '3 ngày · Mỗi tài khoản 1 lần' : duration))
    planRow.append(detail, el('b', '', trial ? 'Miễn phí' : priceText()))
    const check = el('button', 'md-action', 'Kiểm tra link Locket')
    check.type = 'submit'
    const coupon = !trial && couponField(() => {
      planRow.lastChild.textContent = priceText()
      check.disabled = !coupon.valid()
    }, true)
    form.append(input, planRow)
    if (coupon) form.append(coupon.field)
    form.append(status, check)
    card.append(el('p', 'md-hint', 'Mở app Locket > Trang cá nhân > Chia sẻ liên kết rồi dán vào đây.'), form)
    if (coupon && !pricing) void coupon.refresh(true)
    form.onsubmit = async event => {
      event.preventDefault()
      if (check.disabled) return
      if (!input.value.trim()) {
        status.textContent = 'Hãy nhập tên người dùng hoặc link Locket.'
        input.focus()
        return
      }
      if (coupon) coupon.field.inert = true
      check.disabled = input.disabled = true
      check.textContent = 'Đang kiểm tra…'
      status.textContent = ''
      try {
        const profile = await lookupLocketProfile(input.value)
        if (!dialog.open) return
        if (!/^[a-z0-9_.-]{1,64}$/i.test(profile.username)) throw Error()
        handle = profile.username
        await confirmProfile(profile)
      } catch {
        status.textContent = 'Chưa tìm thấy tài khoản. Hãy kiểm tra lại tên hoặc liên kết.'
        if (coupon) coupon.field.inert = false
        check.disabled = input.disabled = false
        check.textContent = 'Kiểm tra link Locket'
        input.focus()
      }
    }
    if (dialog.open) input.focus()
  }

  async function confirmProfile(profile) {
    const { title, amount, trial, name } = planDetails()
    const session = trial && trialSession(handle, direct, receipt)
    receipt = undefined
    if (trial) {
      trialWatch?.abort()
      trialWatch = new AbortController()
      session.watch(trialWatch.signal, () => confirmProfile(profile))
      const checkGoldReceipt = profile.membership === 'Gold' &&
        (profile.lifetime === true || profile.expiresAt == null || Date.parse(profile.expiresAt) > Date.now())
      if (session.restoring || checkGoldReceipt) {
        await submitTrial(session, true)
        return
      }
      if (profile.trialEligible === false) return trialUnavailable(profile)
    }
    screen('Xác nhận tài khoản')
    const current = view
    const selected = handle
    const box = el('div', 'md-box md-account')
    const identity = el('div', 'md-person')
    const photo = el('img')
    photo.alt = ''
    photo.referrerPolicy = 'no-referrer'
    photo.src = '/assets/logos/flat-yellow.webp'
    const names = el('div')
    const display = el('strong', '', profile.displayName || selected)
    names.append(display, el('span', '', '@' + selected))
    const badge = { Gold: 'GOLD', Free: 'BẢN FREE' }[profile.membership]
    identity.append(photo, names)
    if (badge) identity.append(el('b', 'md-badge', badge))
    function decorate(info) {
      if (info.displayName) display.textContent = info.displayName
      if (info.avatar?.startsWith('https://')) {
        photo.onerror = () => { photo.onerror = null; photo.src = '/assets/logos/flat-yellow.webp' }
        photo.src = info.avatar
      }
    }
    decorate(profile)
    if (!profile.avatar) fetch('/api/locket-profile?q=' + encodeURIComponent(selected), {signal: scope.signal})
      .then(r => r.ok ? r.json() : null)
      .then(info => { if (info?.username === selected && current === view) decorate(info) })
      .catch(() => {})
    const description = el('div', 'md-description')
    description.append(el('strong', '', title), document.createTextNode(trial ? ' · 0đ' : ' · ' + money(amount)))
    if (!trial && plan !== 'month' && modBatchOnly) {
      description.append(el('div', 'md-hint', 'Đợt 1 kích hoạt 1 tháng ngay. Shop sẽ gia hạn đủ thời hạn theo gói đã mua.'))
    }
    box.append(identity, button('Không phải bạn? Đổi tài khoản', () => enter(''), 'md-change'), description)
    card.append(box, status)
    if (trial) {
      const submit = button('Xác nhận dùng thử 0đ', () => submitTrial(session))
      card.append(submit)
      return
    }

    card.append(button('Chọn gói khác', () => showPaidPlans(profile), 'md-guide'))
    const key = 'mod-pending:' + plan + ':' + selected.toLowerCase()
    const previous = getStored(key)
    const match = previous?.match(checkoutTokenPattern)
    const go = path => location.assign(new URL(path, paymentOrigin))
    if (match) {
      status.textContent = 'Đang kiểm tra đơn gần nhất…'
      try {
        const order = await orderApi({ action: 'read', token: match[1] })
        if (!dialog.open || current !== view) return
        status.textContent = ''
        if (order.plan === plan && order.handle.toLowerCase() === selected.toLowerCase() && !order.expired) {
          if (order.paid || order.review) {
            if (order.paid) store(key, '')
            if (order.activation === 'refunded') {
              description.textContent = 'Đã hoàn ' + money(order.amount) + ' vào ví Ha Account.'
              description.append(el('div', '', modRefundReason))
            } else {
              description.textContent = order.paid ? 'Đơn này đã thanh toán.' : 'Đơn đang được đối soát. Vui lòng không chuyển thêm tiền.'
            }
            card.append(button('Xem đơn hàng', () => go(previous)))
            return
          }
          description.textContent = 'Có đơn '
          description.append(el('strong', '', name + ' · ' + money(order.amount)), document.createTextNode(' đang chờ thanh toán.'))
          card.append(button('Tiếp tục thanh toán (' + money(order.amount) + ')', () => go(previous)))
        }
      } catch {
        if (!dialog.open || current !== view) return
        status.textContent = 'Chưa kiểm tra được đơn trước. Vui lòng xem lại trước khi thanh toán.'
        card.append(button('Xem đơn trước', () => go(previous)))
        return
      }
    }
    const pending = card.querySelector('.md-action')
    if (pending) card.append(el('p', 'md-hint', 'Mã giảm giá và phương thức bên dưới chỉ áp dụng cho đơn mới.'))
    const coupon = couponField(update)
    const methods = el('fieldset', 'md-methods')
    methods.append(el('legend', '', 'Phương thức thanh toán'))
    function method(id, label) {
      const row = el('label')
      const input = el('input')
      input.type = 'radio'
      input.name = 'mod-payment'
      input.value = id
      input.onchange = update
      row.append(input, el('span', '', label))
      methods.append(row)
      return input
    }
    const qr = method('qr', 'Chuyển khoản VietQR')
    const wallet = method('wallet', 'Thanh toán bằng số dư')
    qr.checked = true
    const funds = el('small')
    const account = el('a', 'md-account-link')
    account.href = 'https://www.huuanh.shop/tai-khoan/#wallet'
    account.target = '_blank'
    account.rel = 'noopener'
    const reload = button('Cập nhật giá và số dư', () => coupon.refresh(true), 'md-refresh')
    methods.append(funds, account, reload, el('small', '', modRefundNotice))
    function update() {
      const total = pricing?.amount ?? amount
      if (!pending) {
        description.replaceChildren(el('strong', '', title), document.createTextNode(' · '))
        if (pricing?.discountAmount) description.append(el('s', '', money(pricing.baseAmount)), document.createTextNode(' '))
        description.append(el('b', '', pricing ? money(total) : 'Đang tải giá…'))
      }
      const loggedIn = !!pricing?.owner
      const low = loggedIn && pricing.balance < total
      methods.hidden = total === 0
      wallet.disabled = total === 0 || !loggedIn || !pricing.walletEnabled || low
      if (wallet.disabled) qr.checked = true
      funds.textContent = !pricing ? 'Chưa tải được số dư.' : !pricing.walletEnabled ? 'Ví đang tạm ngừng.' :
        !loggedIn ? 'Đăng nhập Ha Account để dùng ví.' :
        'Số dư ' + money(pricing.balance) + (low ? ' · Thiếu ' + money(total - pricing.balance) : '')
      account.hidden = !!pricing && (!pricing.walletEnabled || (loggedIn && !low))
      account.textContent = loggedIn ? 'Nạp tiền' : 'Đăng nhập'
      create.disabled = !coupon.valid()
      create.textContent = !pricing ? 'Đang tải giá…' : total === 0 ? 'Xác nhận kích hoạt 0đ' : wallet.checked ? 'Thanh toán bằng ví (' + money(total) + ')' :
        pending ? 'Tạo mã QR mới (' + money(total) + ')' : 'Tiếp tục thanh toán (' + money(total) + ')'
    }

    const attempts = new Map()
    const create = button('', async () => {
      if (create.disabled || !coupon.valid()) return
      const total = pricing?.amount ?? amount
      const useWallet = total > 0 && wallet.checked
      const promo = pricing?.promo || null
      if (pending && !window.confirm('Mã cũ có thể còn hiệu lực. Chỉ thanh toán một đơn. Tạo đơn mới?')) return
      if (useWallet && !window.confirm('Trừ ' + money(total) + ' từ ví để mua ' + name + ' cho @' + selected + '?')) return
      const requestKey = key + ':request:' + (useWallet ? pricing.owner : 'qr') + ':' + (promo || '') + ':' + total
      const requestId = getStored(requestKey) || attempts.get(requestKey) || crypto.randomUUID()
      attempts.set(requestKey, requestId)
      store(requestKey, requestId)
      create.disabled = true
      card.inert = true
      dialog.oncancel = e => e.preventDefault()
      status.textContent = useWallet ? 'Đang thanh toán…' : 'Đang tạo đơn…'
      try {
        const order = await orderApi({ action: useWallet ? 'wallet' : 'begin', requestId, plan, handle: selected,
          expectedAmount: total, promo, expectedOwner: useWallet ? pricing.owner : undefined })
        if (!checkoutTokenPattern.test(order.checkoutPath)) throw Error()
        store(key, order.checkoutPath)
        attempts.delete(requestKey)
        store(requestKey, '')
        if (dialog.open && current === view) go(order.checkoutPath)
      } catch (e) {
        if (!dialog.open || current !== view) return
        status.textContent = ({
          mod_unavailable: 'Gói này đang tạm ngừng. Bạn chưa cần chuyển tiền.',
          session_expired: 'Phiên đăng nhập đã thay đổi. Hãy đăng nhập và cập nhật số dư.',
          price_changed: 'Giá đã thay đổi. Kiểm tra lại số tiền trước khi xác nhận.',
          invalid_promo: 'Mã đã hết hiệu lực. Vui lòng gỡ mã hoặc nhập mã khác.',
          insufficient: 'Số dư không đủ. Hãy nạp thêm hoặc chọn VietQR.',
          wallet_disabled: 'Ví đang tạm ngừng. Hãy chọn VietQR.',
          wallet_frozen: 'Ví đang bị khóa. Vui lòng liên hệ hỗ trợ.'
        })[e.code] || (useWallet ? 'Chưa xác nhận được thanh toán. Hãy kiểm tra lịch sử ví trước khi thử lại.' :
          'Chưa tạo được đơn. Vui lòng thử lại.')
        if (e.code === 'session_expired') {
          const login = el('a', 'md-guide', 'Đăng nhập lại')
          login.href = loginForPurchase(plan, selected)
          status.append(' ', login)
        }
        create.disabled = false
        card.inert = false
        dialog.oncancel = null
        if (e.code === 'price_changed') {
          pricing = null
          await coupon.refresh(true)
        }
      }
    }, pending ? 'md-action md-secondary' : 'md-action')
    card.append(coupon.field, methods, status, create)
    update()
    if (!pricing) {
      const loading = coupon.refresh(true)
      funds.textContent = 'Đang tải số dư…'
      await loading
    }
  }

  async function submitTrial(session, readOnly = false) {
    screen(readOnly ? 'Đang tải liên kết DNS…' : 'Đang kích hoạt…')
    const current = view
    try {
      const result = await session.submit(readOnly)
      if (!dialog.open || current !== view) return
      trialWatch?.abort()
      success(result, readOnly || result.accountReceipt, session)
    } catch (error) {
      if (!dialog.open || current !== view) return
      if (error.code === 'session_expired' || error.status === 401) {
        screen('Phiên đăng nhập đã hết hạn')
        card.append(button('Đăng nhập lại', () => location.assign(loginForPurchase('trial', handle, session.receipt))))
      } else if (error.code === 'trial_active') {
        const { signedIn } = await storeSession().catch(() => ({ signedIn: false }))
        if (!dialog.open || current !== view) return
        screen('Tài khoản đang có gói còn hạn')
        card.append(el('p', 'md-hint', 'Dùng Ha Account đã mua gói cho @' + handle + ' hoặc mở biên nhận riêng để cài lại DNS.'))
        const orders = el('a', 'md-action md-dark', signedIn ? 'Mở đơn hàng để cài DNS' : 'Đăng nhập để cài DNS')
        orders.href = ordersUrl
        orders.rel = 'noreferrer'
        card.append(orders)
        const support = document.querySelector('a.zalo-fab')
        if (support) {
          const help = el('a', 'md-guide', 'Liên hệ hỗ trợ qua Zalo')
          help.href = support.href
          help.target = '_blank'
          help.rel = 'noopener noreferrer'
          card.append(help)
        }
      } else if (error.code === 'trial_unavailable') {
        return trialUnavailable({ username: handle })
      } else {
        screen('Chưa nhận được kết quả')
        card.append(button('Thử lại', () => submitTrial(session, readOnly)))
      }
      card.append(button('Đổi tài khoản', () => enter(''), 'md-action md-secondary'))
    }
  }

  function success(result, restored = false, session) {
    const { trial, name, duration } = planDetails(restored && paymentPlans.has(result.plan) ? result.plan : plan)
    const { install, guide } = dnsLinks(result.links)
    if (!install && !guide) {
      screen('Chưa có liên kết DNS')
      card.append(el('p', 'md-hint', 'Vui lòng liên hệ hỗ trợ. Bạn không cần thanh toán lại.'))
      return
    }
    screen(restored ? 'Gói của bạn đang hoạt động' : trial ? 'Kích hoạt thành công!' : 'Thanh toán & kích hoạt thành công!', true)
    toast.textContent = 'Đã có liên kết DNS cho @' + handle
    timer = setTimeout(() => { toast.textContent = '' }, 3800)
    const receipt = el('div', 'md-box md-receipt')
    function row(label, value, cls) {
      const entry = el('div', 'md-line')
      entry.append(el('span', '', label), el('strong', cls, value))
      receipt.append(entry)
      return entry
    }
    if (result.orderCode) row('Mã đơn', String(result.orderCode))
    row('Tài khoản', '@' + handle)
    row('Gói dịch vụ', trial ? 'Free 3 Days' : name, 'md-green')
    const batchOne = !trial && result.grantedMonths === 1 && (restored && paymentPlans.has(result.plan) ? result.plan : plan) !== 'month'
    if (batchOne) row('Đã kích hoạt', 'Đợt 1 (1 tháng)', 'md-green')
    if (Number.isFinite(Date.parse(result.expiresAt))) row('Hết hạn', day.format(Date.parse(result.expiresAt)))
    else {
      const period = row('Thời hạn', batchOne ? 'Đợt 1: 1 tháng' : trial ? '3 ngày' : duration.replace('Thời hạn ', ''))
      if (trial && !restored) session.read().then(receipt => {
        const end = Date.parse(receipt.expiresAt)
        if (!period.isConnected || !Number.isFinite(end)) return
        period.firstChild.textContent = 'Hết hạn'
        period.lastChild.textContent = day.format(end)
      }).catch(() => {})
    }
    card.append(receipt)
    if (batchOne) card.append(el('p', 'md-hint', 'Đã cấp đợt 1 (1 tháng). Shop sẽ gia hạn đủ thời hạn theo gói đã mua.'))
    if (install) {
      const quick = el('a', 'md-action md-dark dns-install', 'Cài đặt hồ sơ DNS ngay')
      quick.href = install
      quick.rel = 'noopener noreferrer'
      const copyRow = el('div', 'md-dns-copy')
      const field = Object.assign(el('input', ''), {
        type: 'url', value: install, readOnly: true, spellcheck: false, autocomplete: 'off'
      })
      field.setAttribute('aria-label', 'Link cài DNS')
      field.onclick = () => field.select()
      const note = el('small', 'dns-status')
      note.setAttribute('role', 'status')
      const copy = button('Sao chép', async () => {
        try {
          await navigator.clipboard.writeText(install)
          note.textContent = 'Đã sao chép liên kết DNS.'
        } catch {
          field.focus()
          field.select()
          note.textContent = 'Nhấn giữ liên kết rồi chọn Sao chép.'
        }
      }, 'md-copy-btn')
      copyRow.append(field, copy, note)
      const steps = el('a', 'md-guide', '4 bước cài DNS trên iPhone')
      steps.href = 'https://www.huuanh.shop/install-guide/#dns-steps'
      steps.target = '_blank'
      steps.rel = 'noopener noreferrer'
      card.append(quick, copyRow, steps)
    }
    if (!install && guide) {
      const help = el('a', 'md-action md-dark', 'Xem hướng dẫn DNS')
      help.href = guide
      help.target = '_blank'
      help.rel = 'noopener noreferrer'
      card.append(help)
    }
    const orders = el('a', 'md-guide', 'Lịch sử đơn hàng')
    orders.href = ordersUrl
    orders.rel = 'noreferrer'
    card.append(orders)
    if (trial && !result.accountReceipt) {
      const note = el('small', 'dns-status')
      note.setAttribute('role', 'status')
      const save = button('Sao chép biên nhận riêng', async () => {
        const url = session.receiptUrl()
        try {
          await navigator.clipboard.writeText(url)
          note.textContent = 'Đã sao chép biên nhận. Mở link này trên thiết bị khác để nhận DNS. Hãy giữ kín link.'
        } catch {
          window.prompt('Sao chép biên nhận riêng để mở trên thiết bị khác', url)
        }
      }, 'md-guide md-save')
      card.append(save, note)
    }
  }

  screen('Đang kiểm tra…')
  dialog.showModal()
  if (paid) success(paid)
  else if (upgrade && handle) showPaidPlans(initialProfile || { username: handle })
  else if (handle) confirmProfile(initialProfile || { username: handle })
  else enter('')
}
