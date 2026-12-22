import { customerStorageKey, storeSession } from '../account/store-session.js'
import {
  goldAccountStatus,
  goldCancelAuth,
  goldDisconnect,
  goldLogin,
  goldSendOtp,
  goldVerifyOtp
} from '../ziokatz.js?v=zioauth2'

const ICONS = {
  mail: 'M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3M3 6l9 7 9-7',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2M12 15v2',
  phone: 'M8 2h8a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3M10 5h4m-3 14h2',
  sms: 'M6 4h12a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-7l-6 4v-4a4 4 0 0 1-3-4V8a4 4 0 0 1 4-4M7 10h10M7 13.5h6',
  check: 'm5 12 5 5L20 7',
  chain: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  arrow: 'M4 12h16m-7-7 7 7-7 7'
}
const ERROR_MESSAGES = {
  invalid_credentials: 'Email hoặc mật khẩu Locket chưa đúng.',
  invalid_phone: 'Số điện thoại không hợp lệ. Hãy nhập số gắn với tài khoản Locket.',
  invalid_otp: 'Mã OTP chưa đúng hoặc đã hết hạn.',
  auth_expired: 'Phiên xác thực đã hết hạn. Vui lòng đăng nhập lại.',
  phone_not_sent: 'Hãy gửi mã OTP trước khi xác nhận.',
  phone_mismatch: 'Số điện thoại không khớp với số đã nhận mã.',
  rate_limited: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.',
  resend_wait: 'Vui lòng chờ thêm vài giây trước khi gửi lại mã.',
  auth_unavailable: 'Chưa kết nối được dịch vụ Zio. Vui lòng thử lại sau.'
}
const validAccount = (result) =>
  result?.state === 'ready' &&
  typeof result.username === 'string' &&
  /^[a-z0-9_.-]{1,64}$/i.test(result.username) &&
  typeof result.connectionId === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(result.connectionId)

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

function svgIcon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', ICONS[name])
  svg.append(path)
  return svg
}

function button(label, className, onClick, iconName) {
  const btn = el('button', className, label)
  btn.type = 'button'
  if (iconName) btn.append(svgIcon(iconName))
  if (onClick) btn.addEventListener('click', onClick)
  return btn
}

function inputField({ label, id, iconName, type, autocomplete, placeholder, inputmode, maxLength, extra }) {
  const group = el('div', 'field-group')
  const caption = el('label', 'field-label', label)
  caption.setAttribute('for', id)
  const box = el('div', 'field-box')
  const icon = el('span', 'field-icon')
  icon.append(svgIcon(iconName))
  const input = el('input')
  input.id = id
  input.type = type
  input.required = true
  input.autocomplete = autocomplete
  input.placeholder = placeholder
  input.autocapitalize = 'none'
  input.spellcheck = false
  if (inputmode) input.inputMode = inputmode
  if (maxLength) input.maxLength = maxLength
  box.append(icon, input)
  if (extra) box.append(extra)
  group.append(caption, box)
  return { group, input }
}

export function setupGoldRecipient() {
  const host = document.querySelector('#gold-connect')
  if (!host) return null
  let root = host.shadowRoot
  let stepsEl, graphicEl, titleEl, infoEl, bodyEl, statusEl
  let mounted = false

  // Keep auth secrets strictly in memory; never persist credentials, OTPs or challenge tokens.
  let account = null
  let version = 0
  let checked = false
  let guest = false
  let subscription
  let challengeId = null
  let challengeUser = ''
  let activePhone = ''
  let phoneMasked = ''
  let resendUntil = 0
  let resendTimer
  let busy = false
  let pendingContinue = null
  let step = 'idle'

  try { sessionStorage.removeItem('ha-gold-return') } catch {}
  if (new URLSearchParams(location.search).get('connect') === 'gold' ||
      (host.hidden && location.hash === '#gold-connect')) {
    history.replaceState(history.state, '', host.hidden ? '/#pricing' : '/#gold-connect')
    if (host.hidden) document.querySelector('#pricing')?.scrollIntoView()
  }

  function mount() {
    if (mounted) return
    const template = host.querySelector('template')
    const content = template.content.cloneNode(true)
    root = host.attachShadow({ mode: 'open' })
    root.append(content)
    stepsEl = root.querySelector('#gold-steps')
    graphicEl = root.querySelector('#graphic')
    titleEl = root.querySelector('#gold-title')
    infoEl = root.querySelector('#gold-info')
    bodyEl = root.querySelector('#gold-body')
    statusEl = root.querySelector('#gold-status')
    mounted = true
  }

  function clearTimer() {
    clearInterval(resendTimer)
    resendTimer = undefined
  }

  function clearAuthMemory() {
    clearTimer()
    challengeId = null
    challengeUser = ''
    activePhone = ''
    phoneMasked = ''
    resendUntil = 0
    busy = false
  }

  function setStatus(message = '', tone = '') {
    if (!statusEl) return
    statusEl.textContent = message
    statusEl.className = tone ? 'is-' + tone : ''
  }

  function renderSteps(currentIndex, doneAll = false) {
    stepsEl.replaceChildren()
    const labels = ['Đăng nhập', 'Điện thoại', 'OTP']
    labels.forEach((name, index) => {
      const li = el('li')
      const num = el('b')
      if (doneAll || index < currentIndex) {
        li.className = 'done'
        num.append(svgIcon('check'))
      } else if (index === currentIndex) {
        li.className = 'active'
        li.setAttribute('aria-current', 'step')
        num.textContent = String(index + 1)
      } else {
        num.textContent = String(index + 1)
      }
      li.append(num, name)
      stepsEl.append(li)
    })
  }

  function renderGraphic(mode) {
    graphicEl.replaceChildren()
    if (mode === 'login') {
      const a = el('img', 'tile')
      a.src = '/assets/logos/flat-yellow.webp'
      a.alt = ''
      a.width = a.height = 68
      const link = el('span', 'link')
      link.append(svgIcon('chain'))
      const b = el('img', 'tile')
      b.src = '/assets/logos/gold-on-black.webp'
      b.alt = ''
      b.width = b.height = 68
      graphicEl.append(a, link, b)
      return
    }
    const symbol = el('div', mode === 'ready' ? 'symbol ok' : 'symbol')
    symbol.append(svgIcon(mode === 'ready' ? 'check' : mode === 'otp' ? 'sms' : 'phone'))
    graphicEl.append(symbol)
  }

  function showCard() {
    mount()
    host.hidden = false
  }

  function errorText(error) {
    const code = error?.message
    const base = Object.hasOwn(ERROR_MESSAGES, code) ? ERROR_MESSAGES[code] : ERROR_MESSAGES.auth_unavailable
    return code === 'auth_unavailable' && error?.detail ? `${base} (${error.detail})` : base
  }

  function finishConnection(nextAccount) {
    clearAuthMemory()
    account = nextAccount
    const resume = pendingContinue
    pendingContinue = null
    if (resume) {
      renderReady(false)
      resume(account)
      return
    }
    renderReady(true)
  }

  function disconnected(notice = '') {
    ++version
    checked = false
    clearAuthMemory()
    account = null
    guest = true
    pendingContinue = null
    document.querySelector('#gold-upgrade-dialog')?.close()
    if (!mounted) return
    step = 'guest'
    stepsEl.hidden = true
    renderGraphic('login')
    titleEl.textContent = 'Kết nối Locket'
    infoEl.textContent = 'Đăng nhập huuanh.shop trước khi kết nối tài khoản Locket nhận Gold.'
    const goLogin = button('Đăng nhập shop để tiếp tục', 'mainbtn', () => {
      location.assign('/tai-khoan/?connect=gold')
    }, 'arrow')
    bodyEl.replaceChildren(goLogin)
    setStatus(notice)
  }

  function renderLogin(notice = '', tone = '') {
    clearTimer()
    step = 'login'
    stepsEl.hidden = false
    renderSteps(0)
    renderGraphic('login')
    titleEl.textContent = 'Kết nối Locket'
    infoEl.textContent = 'Nhập tài khoản và mật khẩu Locket để xác thực qua Zio.'

    const form = el('form', 'form')
    const mail = inputField({
      label: 'Email Locket',
      id: 'gold-email',
      iconName: 'mail',
      type: 'email',
      autocomplete: 'username',
      placeholder: 'Địa chỉ email',
      maxLength: 254
    })
    const toggle = el('button', 'eye-btn', 'Hiện')
    toggle.type = 'button'
    toggle.setAttribute('aria-pressed', 'false')
    const pass = inputField({
      label: 'Mật khẩu',
      id: 'gold-password',
      iconName: 'lock',
      type: 'password',
      autocomplete: 'current-password',
      placeholder: 'Mật khẩu Locket',
      maxLength: 256,
      extra: toggle
    })
    toggle.addEventListener('click', () => {
      const visible = pass.input.type === 'password'
      pass.input.type = visible ? 'text' : 'password'
      toggle.textContent = visible ? 'Ẩn' : 'Hiện'
      toggle.setAttribute('aria-pressed', String(visible))
    })
    const submit = button('Đăng nhập', 'mainbtn', null, 'arrow')
    submit.type = 'submit'
    form.append(mail.group, pass.group, submit)

    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (busy) return
      const email = mail.input.value.trim().toLowerCase()
      const password = pass.input.value
      pass.input.value = ''
      if (!email || !password) {
        setStatus(ERROR_MESSAGES.invalid_credentials, 'error')
        return
      }
      busy = true
      const run = ++version
      mail.input.disabled = pass.input.disabled = toggle.disabled = submit.disabled = true
      submit.textContent = 'Đang đăng nhập…'
      setStatus('')
      try {
        const res = await goldLogin(email, password)
        if (run !== version) return
        if (validAccount(res)) {
          busy = false
          finishConnection({ username: res.username, connectionId: res.connectionId })
          return
        }
        if (res?.state === 'phone' && typeof res.challengeId === 'string') {
          challengeId = res.challengeId
          challengeUser = typeof res.username === 'string' ? res.username : ''
          phoneMasked = typeof res.phoneMasked === 'string' ? res.phoneMasked : ''
          busy = false
          renderPhone()
          titleEl.focus({ preventScroll: true })
          return
        }
        throw Error('auth_unavailable')
      } catch (error) {
        if (run !== version) return
        if (error.message === 'login' || error.message === 'session_expired') {
          disconnected('Phiên đăng nhập shop đã hết hạn.')
          return
        }
        setStatus(errorText(error), 'error')
      } finally {
        if (run === version) {
          busy = false
          mail.input.disabled = pass.input.disabled = toggle.disabled = submit.disabled = false
          submit.replaceChildren('Đăng nhập', svgIcon('arrow'))
        }
      }
    })
    bodyEl.replaceChildren(form)
    setStatus(notice, tone)
  }

  function renderPhone(notice = '', tone = '') {
    clearTimer()
    step = 'phone'
    stepsEl.hidden = false
    renderSteps(1)
    renderGraphic('phone')
    titleEl.textContent = 'Xác minh số điện thoại'
    infoEl.textContent = challengeUser
      ? 'Đã đăng nhập @' + challengeUser + '. Nhập SĐT nhận mã OTP từ Locket.'
      : 'Nhập số điện thoại gắn với tài khoản Locket để nhận mã OTP.'

    const form = el('form', 'form')
    const tel = inputField({
      label: 'Số điện thoại',
      id: 'gold-phone',
      iconName: 'phone',
      type: 'tel',
      autocomplete: 'tel',
      inputmode: 'tel',
      placeholder: phoneMasked ? phoneMasked : '0987654321',
      maxLength: 20
    })
    if (activePhone) tel.input.value = activePhone
    const submit = button('Gửi mã OTP', 'mainbtn', null, 'arrow')
    submit.type = 'submit'
    const back = button('Quay lại đăng nhập', 'subbtn', async () => {
      if (busy) return
      const previous = challengeId
      clearAuthMemory()
      if (previous) void goldCancelAuth(previous).catch(() => {})
      renderLogin()
      titleEl.focus({ preventScroll: true })
    })
    form.append(tel.group, submit, back)

    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (busy || !challengeId) return
      const phone = tel.input.value.trim()
      if (!phone) {
        setStatus(ERROR_MESSAGES.invalid_phone, 'error')
        return
      }
      busy = true
      const run = ++version
      const currentChallenge = challengeId
      tel.input.disabled = submit.disabled = back.disabled = true
      submit.textContent = 'Đang gửi mã…'
      setStatus('')
      try {
        const res = await goldSendOtp(currentChallenge, phone)
        if (run !== version) return
        activePhone = phone
        phoneMasked = typeof res?.phoneMasked === 'string' ? res.phoneMasked : phoneMasked
        resendUntil = Date.now() + (Number(res?.retryAfter) > 0 ? Number(res.retryAfter) : 30) * 1000
        busy = false
        renderOtp('Đã gửi mã OTP đến ' + (phoneMasked || 'số điện thoại của bạn') + '.', 'ok')
        titleEl.focus({ preventScroll: true })
      } catch (error) {
        if (run !== version) return
        if (error.message === 'login' || error.message === 'session_expired') {
          disconnected('Phiên đăng nhập shop đã hết hạn.')
          return
        }
        if (error.message === 'auth_expired') {
          clearAuthMemory()
          renderLogin(ERROR_MESSAGES.auth_expired, 'error')
          return
        }
        setStatus(errorText(error), 'error')
      } finally {
        if (run === version) {
          busy = false
          tel.input.disabled = submit.disabled = back.disabled = false
          submit.replaceChildren('Gửi mã OTP', svgIcon('arrow'))
        }
      }
    })
    bodyEl.replaceChildren(form)
    setStatus(notice, tone)
  }

  function renderOtp(notice = '', tone = '') {
    clearTimer()
    step = 'otp'
    stepsEl.hidden = false
    renderSteps(2)
    renderGraphic('otp')
    titleEl.textContent = 'Xác thực OTP'
    infoEl.textContent = 'Nhập mã gồm 6 chữ số đã gửi tới ' + (phoneMasked || 'số điện thoại của bạn') + '.'

    const form = el('form', 'form')
    const wrap = el('div', 'otp-wrap')
    const otpInput = el('input', 'otp-input')
    otpInput.id = 'gold-otp'
    otpInput.type = 'text'
    otpInput.inputMode = 'numeric'
    otpInput.autocomplete = 'one-time-code'
    otpInput.maxLength = 10
    otpInput.required = true
    otpInput.setAttribute('aria-label', 'Mã OTP')
    const cellsBox = el('div', 'otp-cells')
    cellsBox.setAttribute('aria-hidden', 'true')
    const cells = Array.from({ length: 6 }, () => {
      const c = el('span', 'otp-cell')
      cellsBox.append(c)
      return c
    })
    wrap.append(otpInput, cellsBox)

    function paintOtp() {
      const value = otpInput.value
      wrap.classList.toggle('otp-plain', value.length > 6)
      const caret = Math.min(5, otpInput.selectionStart ?? value.length)
      cells.forEach((cell, i) => {
        cell.textContent = value[i] || ''
        cell.classList.toggle('filled', Boolean(value[i]))
        cell.classList.toggle('current', caret === i)
      })
    }
    otpInput.addEventListener('input', () => {
      const cleaned = otpInput.value.replace(/[^0-9]/g, '').slice(0, 10)
      if (cleaned !== otpInput.value) otpInput.value = cleaned
      paintOtp()
      submit.disabled = busy || cleaned.length < 4
    })
    for (const evt of ['click', 'keyup', 'focus']) otpInput.addEventListener(evt, paintOtp)
    paintOtp()

    const submit = button('Xác nhận OTP', 'mainbtn', null, 'arrow')
    submit.type = 'submit'
    submit.disabled = true

    const resend = button('', 'subbtn', async () => {
      if (busy || Date.now() < resendUntil || !challengeId || !activePhone) return
      busy = true
      const run = ++version
      resend.disabled = submit.disabled = changePhone.disabled = otpInput.disabled = true
      setStatus('Đang gửi lại mã…')
      try {
        const res = await goldSendOtp(challengeId, activePhone)
        if (run !== version) return
        phoneMasked = typeof res?.phoneMasked === 'string' ? res.phoneMasked : phoneMasked
        resendUntil = Date.now() + (Number(res?.retryAfter) > 0 ? Number(res.retryAfter) : 30) * 1000
        setStatus('Đã gửi lại mã OTP.', 'ok')
      } catch (error) {
        if (run !== version) return
        if (error.message === 'auth_expired') {
          clearAuthMemory()
          renderLogin(ERROR_MESSAGES.auth_expired, 'error')
          return
        }
        setStatus(errorText(error), 'error')
      } finally {
        if (run === version) {
          busy = false
          submit.disabled = otpInput.value.length < 4
          changePhone.disabled = otpInput.disabled = false
          tickResend()
        }
      }
    })
    const changePhone = button('Đổi số điện thoại', 'subbtn', () => {
      if (busy) return
      otpInput.value = ''
      activePhone = ''
      renderPhone()
      titleEl.focus({ preventScroll: true })
    })
    const row = el('div', 'link-row')
    row.append(resend, changePhone)
    form.append(wrap, submit, row)

    function tickResend() {
      const left = Math.max(0, Math.ceil((resendUntil - Date.now()) / 1000))
      resend.disabled = busy || left > 0
      resend.textContent = left > 0 ? 'Gửi lại mã sau ' + left + ' giây' : 'Gửi lại mã OTP'
      if (!left) clearTimer()
    }
    tickResend()
    if (resendUntil > Date.now()) resendTimer = setInterval(tickResend, 1000)

    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (busy || !challengeId) return
      const code = otpInput.value.replace(/[^0-9]/g, '')
      otpInput.value = ''
      paintOtp()
      if (!/^\d{4,10}$/.test(code)) {
        setStatus(ERROR_MESSAGES.invalid_otp, 'error')
        submit.disabled = true
        return
      }
      busy = true
      const run = ++version
      otpInput.disabled = submit.disabled = resend.disabled = changePhone.disabled = true
      submit.textContent = 'Đang xác minh…'
      setStatus('')
      try {
        const res = await goldVerifyOtp(challengeId, activePhone, code)
        if (run !== version) return
        if (!validAccount(res)) throw Error('auth_unavailable')
        busy = false
        finishConnection({ username: res.username, connectionId: res.connectionId })
      } catch (error) {
        if (run !== version) return
        if (error.message === 'login' || error.message === 'session_expired') {
          disconnected('Phiên đăng nhập shop đã hết hạn.')
          return
        }
        if (error.message === 'auth_expired') {
          clearAuthMemory()
          renderLogin(ERROR_MESSAGES.auth_expired, 'error')
          return
        }
        setStatus(errorText(error), 'error')
      } finally {
        if (run === version && step === 'otp') {
          busy = false
          otpInput.disabled = changePhone.disabled = false
          submit.disabled = otpInput.value.length < 4
          submit.replaceChildren('Xác nhận OTP', svgIcon('arrow'))
          tickResend()
          otpInput.focus({ preventScroll: true })
        }
      }
    })
    bodyEl.replaceChildren(form)
    setStatus(notice, tone)
  }

  function renderReady(showNotice = false) {
    clearTimer()
    step = 'ready'
    stepsEl.hidden = false
    renderSteps(3, true)
    renderGraphic('ready')
    titleEl.textContent = 'Kết nối thành công'
    infoEl.textContent = 'Đã xác thực tài khoản Locket nhận Gold qua Zio.'
    const chip = el('div', 'account-chip')
    const meta = el('div')
    meta.append(el('span', '', '@' + account.username), el('small', '', 'Sẵn sàng nâng cấp Locket Gold'))
    chip.append(meta, svgIcon('check'))
    const disconnect = button('Đổi tài khoản Locket', 'subbtn', async () => {
      if (busy) return
      busy = true
      disconnect.disabled = true
      setStatus('Đang ngắt kết nối…')
      try {
        await goldDisconnect()
        account = null
        clearAuthMemory()
        renderLogin('Đã ngắt kết nối. Bạn có thể đăng nhập tài khoản khác.')
      } catch {
        setStatus('Chưa ngắt kết nối được. Vui lòng thử lại.', 'error')
      } finally {
        busy = false
        disconnect.disabled = false
      }
    })
    bodyEl.replaceChildren(chip, disconnect)
    setStatus(showNotice ? 'Kiểm tra đúng @' + account.username + ' rồi chọn gói Gold bên dưới.' : '', showNotice ? 'ok' : '')
  }

  async function check(revealOnUnlinked = false) {
    const run = ++version
    checked = true
    account = null
    guest = false
    try {
      const session = await storeSession(true)
      if (run !== version) return null
      if (!session.signedIn) {
        disconnected()
        return null
      }
      const { client } = await import('../account/client.js')
      if (run !== version) return null
      if (!subscription) {
        subscription = client.auth.onAuthStateChange((event) => {
          if (event === 'SIGNED_OUT') disconnected()
        }).data.subscription
      }
      const result = await goldAccountStatus()
      if (run !== version) return null
      if (validAccount(result)) {
        account = { username: result.username, connectionId: result.connectionId }
        if (mounted && !host.hidden) renderReady(true)
        return account
      }
      if (result?.state === 'unlinked') {
        if (revealOnUnlinked || !host.hidden) {
          showCard()
          renderLogin()
        }
        return null
      }
      throw Error('unavailable')
    } catch (error) {
      if (run !== version) return null
      if (['login', 'session_expired'].includes(error.message)) {
        disconnected()
      } else if (revealOnUnlinked || !host.hidden) {
        showCard()
        renderLogin('Chưa kiểm tra được tài khoản. Vui lòng thử lại sau.', 'error')
      }
      return null
    }
  }

  const visible = () => !host.hidden && !host.closest('[hidden]')
  window.addEventListener('storage', (event) => {
    if (event.key !== customerStorageKey && event.key !== null) return
    const userId = (value) => { try { return JSON.parse(value)?.user?.id } catch { return null } }
    if (userId(event.newValue) && userId(event.newValue) === userId(event.oldValue)) return
    disconnected()
    if (visible() && event.newValue) check()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      disconnected()
      if (visible()) check()
    }
  })
  if (visible()) {
    showCard()
    check()
  }
  return {
    get current() { return account },
    activate() {
      if (!visible()) return
      showCard()
      if (!checked) check()
    },
    async prepare(onConnected) {
      pendingContinue = typeof onConnected === 'function' ? onConnected : null
      const result = await check(true)
      if (result) {
        pendingContinue = null
        return result
      }
      if (mounted && !host.hidden) {
        host.scrollIntoView({ block: 'center' })
        ;(root.querySelector('#gold-email') || titleEl)?.focus({ preventScroll: true })
      }
      return null
    }
  }
}
