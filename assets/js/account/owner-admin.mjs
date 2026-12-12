import { money, date } from '../format.js'
const PLANS = [
  ['gold-1', 'Gold 1 tháng'],
  ['gold-3', 'Gold 3 tháng'],
  ['gold-6', 'Gold 6 tháng'],
  ['gold-12', 'Gold 12 tháng']
]
const PLAN_NAMES = new Map(PLANS)
const number = new Intl.NumberFormat('vi-VN')
const array = (v) => (Array.isArray(v) ? v : [])
const asText = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
const ownerWrite = (data) => data?.capabilities?.write === true

function el(tag, className, text) {
  const x = document.createElement(tag)
  if (className) x.className = className
  if (text != null) x.textContent = text
  return x
}
function button(label, kind = 'secondary') {
  const b = el('button', 'ha-admin-button ha-admin-' + kind, label)
  b.type = 'button'
  return b
}
function status(text = '') {
  const p = el('p', 'ha-admin-status', text)
  p.setAttribute('role', 'status')
  return p
}
function section(title, detail) {
  const card = el('section', 'ha-admin-card')
  card.append(el('h2', '', title))
  if (detail) card.append(el('p', 'ha-admin-muted', detail))
  return card
}
function field(label, input) {
  const node = el('label', 'ha-admin-field')
  node.append(el('span', '', label), input)
  return node
}
function input(type, attrs = {}) {
  const node = el('input')
  node.type = type
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'value') node.value = String(v)
    else node.setAttribute(k, String(v))
  }
  return node
}
function choice(options) {
  const select = el('select')
  for (const [val, label] of options) {
    const option = el('option', '', label)
    option.value = val
    select.append(option)
  }
  return select
}
function pill(text, state = '') {
  return el('span', 'ha-admin-pill' + (state ? ' is-' + state : ''), text)
}
function table(header, rows, empty) {
  if (!rows.length) return el('p', 'ha-admin-empty', empty)
  const scroll = el('div', 'ha-admin-table-scroll')
  scroll.tabIndex = 0
  scroll.setAttribute('role', 'region')
  scroll.setAttribute('aria-label', 'Bảng dữ liệu có thể cuộn ngang')
  const tbl = el('table', 'ha-admin-table')
  const top = el('thead')
  const hr = el('tr')
  for (const title of header) {
    const th = el('th', '', title)
    th.scope = 'col'
    hr.append(th)
  }
  top.append(hr)
  tbl.append(top)
  const body = el('tbody')
  for (const row of rows) {
    const tr = el('tr')
    for (let i = 0; i < row.length; i++) {
      const cell = el('td')
      if (row[i] instanceof Node) cell.append(row[i])
      else cell.textContent = row[i] == null || row[i] === '' ? '—' : String(row[i])
      tr.append(cell)
    }
    body.append(tr)
  }
  tbl.append(body)
  scroll.append(tbl)
  return scroll
}
function idempotencyId() {
  if (!globalThis.crypto?.randomUUID) throw new Error('secure_context_required')
  return globalThis.crypto.randomUUID()
}
function resultMessage(msg, body, bad = false) {
  if (!msg.isConnected) return
  msg.textContent = body
  msg.classList.toggle('is-error', bad)
}
function errorMessage(error) {
  const code = error?.code ?? error?.error ?? error?.message
  if (code === 'aal2_required' || code === 'mfa_required') return 'Cần xác minh 2 bước trước khi thực hiện'
  if (
    [
      'duplicate_code',
      'duplicate_coupon',
      'coupon_exists',
      'coupon_inactive',
      'conflict',
      'request_conflict'
    ].includes(code)
  )
    return 'Mã đã tồn tại hoặc dữ liệu vừa thay đổi. Tải lại rồi thử lại'
  if (['not_found', 'user_not_found'].includes(code)) return 'Không tìm thấy dữ liệu phù hợp'
  if (code === 'invalid_amount') return 'Số tiền phải từ 1 đến 10.000.000 đồng'
  if (code === 'invalid_reason') return 'Lý do cần từ 5 đến 240 ký tự'
  if (
    [
      'invalid_input',
      'invalid_query',
      'invalid_rule',
      'invalid_coupon',
      'invalid_discount',
      'invalid_request'
    ].includes(code)
  )
    return 'Thông tin chưa hợp lệ. Vui lòng kiểm tra lại các trường'
  if (['unauthorized', 'forbidden'].includes(code))
    return 'Không có quyền thực hiện hoặc phiên đăng nhập đã hết hạn'
  return 'Chưa hoàn tất được thao tác. Hãy thử tải lại để kiểm tra'
}
function confirmAction(root, title, description, label) {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'ha-admin-confirm')
    const form = el('form', 'ha-admin-confirm-body')
    form.method = 'dialog'
    const heading = el('h2', '', title)
    const copy = el('p', '', description)
    const actions = el('div', 'ha-admin-actions')
    const cancel = button('Hủy')
    cancel.autofocus = true
    cancel.addEventListener('click', () => dialog.close('cancel'))
    const ok = button(label, 'primary')
    ok.addEventListener('click', () => dialog.close('confirm'))
    actions.append(cancel, ok)
    form.append(heading, copy, actions)
    form.addEventListener('submit', (event) => event.preventDefault())
    dialog.setAttribute('aria-label', title)
    dialog.append(form)
    dialog.addEventListener(
      'close',
      () => {
        const accepted = dialog.returnValue === 'confirm'
        dialog.remove()
        resolve(accepted)
      },
      { once: true }
    )
    root.append(dialog)
    if (typeof dialog.showModal !== 'function') {
      dialog.remove()
      resolve(false)
      return
    }
    dialog.showModal()
  })
}

// invoke must remain same-origin and use the existing authenticated owner session.
// Terms and amounts in the UI are advisory; authorization/limits are server-side.
export async function launchAdmin({ invoke, email, onClose, mfa } = {}) {
  if (typeof invoke !== 'function') throw new Error('admin_api_missing')
  let snapshot = await invoke('admin_snapshot', {})
  if (!Array.isArray(snapshot?.orders) || !Array.isArray(snapshot?.topups) || snapshot?.error)
    throw new Error('admin_snapshot_failed')

  document.querySelector('.ha-admin')?.haAdminClose?.()
  const fallbackFocus = document.activeElement
  const root = el('div', 'ha-admin')
  const previousScroll = document.body.style.overflow
  const siblings = Array.from(document.body.children)
    .filter((n) => !['SCRIPT', 'STYLE', 'LINK'].includes(n.tagName))
    .map((n) => [n, n.inert])
  let ended = false,
    current = 'overview',
    turn = 0,
    tabs = new Map(),
    writing = false
  const nav = el('nav', 'ha-admin-nav')
  nav.setAttribute('aria-label', 'Điều hướng quản trị')
  const header = el('header', 'ha-admin-head')
  const branding = el('div', 'ha-admin-brand')
  const eyebrow = el('span', 'ha-admin-eyebrow', 'Hữu Anh')
  const heading = el('h1', '', 'Trang quản trị')
  heading.tabIndex = -1
  branding.append(eyebrow, heading)
  const owner = el('div', 'ha-admin-owner')
  owner.append(pill('Chỉ chủ cửa hàng', 'ok'))
  if (email) owner.append(el('span', 'ha-admin-email', email))
  const exit = button('Về tài khoản', 'quiet')
  header.append(branding, owner, exit)
  const main = el('main', 'ha-admin-main')
  const notice = el('div', 'ha-admin-notice')
  const pane = el('div', 'ha-admin-pane')
  main.append(notice, pane)
  const shell = el('div', 'ha-admin-shell')
  shell.append(nav, main)
  root.append(header, shell)
  function close(notify = true) {
    if (ended) return
    ended = true
    turn++
    for (const dialog of root.querySelectorAll('dialog[open]')) dialog.close('cancel')
    root.remove()
    for (const [node, value] of siblings) node.inert = value
    document.body.style.overflow = previousScroll
    if (fallbackFocus?.isConnected) fallbackFocus.focus({ preventScroll: true })
    if (notify) onClose?.()
  }
  root.haAdminClose = () => close(false)
  exit.addEventListener('click', () => close())
  for (const [node] of siblings) node.inert = true
  document.body.style.overflow = 'hidden'
  document.body.append(root)

  async function request(action, fields) {
    const response = await invoke(action, fields ?? {})
    if (response?.error) throw response
    return response
  }
  async function verifiedRefresh() {
    const result = await request('admin_snapshot', {})
    if (!Array.isArray(result?.orders) || !Array.isArray(result?.topups))
      throw new Error('admin_snapshot_failed')
    snapshot = result
  }
  const live = (token) => !ended && token === turn
  function renderNotice() {
    notice.replaceChildren()
    if (ownerWrite(snapshot)) {
      notice.append(pill('Đã xác minh 2 bước', 'ok'))
      return
    }
    const text = el('div')
    text.append(
      el('strong', '', 'Chế độ xem'),
      el(
        'div',
        'ha-admin-muted',
        'Xác minh hai bước trên thiết bị này để cập nhật ví, giá bán hoặc mã giảm giá.'
      )
    )
    notice.append(text)
    if (typeof mfa === 'function') {
      const verify = button('Xác minh 2 bước')
      const message = status()
      verify.addEventListener('click', async () => {
        if (verify.disabled) return
        verify.disabled = true
        resultMessage(message, 'Đang xác minh…')
        try {
          if ((await mfa()) === false) {
            resultMessage(message, 'Chưa xác minh 2 bước')
            return
          }
          if (ended) return
          await verifiedRefresh()
          if (ended) return
          if (ownerWrite(snapshot)) await route(current)
          else resultMessage(message, 'Chưa xác minh 2 bước cho phiên này', true)
        } catch (error) {
          resultMessage(message, errorMessage(error), true)
        } finally {
          verify.disabled = false
        }
      })
      notice.append(verify, message)
    }
  }
  function restrict(b) {
    if (!ownerWrite(snapshot)) {
      b.disabled = true
      b.title = 'Yêu cầu xác minh 2 bước'
    }
    return b
  }
  async function perform(control, message, fn) {
    if (ended || writing || control.disabled || !ownerWrite(snapshot)) return
    writing = true
    control.disabled = true
    try {
      await fn()
    } catch (error) {
      if (['mfa_required', 'aal2_required'].includes(error?.code ?? error?.error ?? error?.message)) {
        snapshot = { ...snapshot, capabilities: { ...snapshot.capabilities, write: false } }
        if (!ended) renderNotice()
      }
      resultMessage(message, errorMessage(error), true)
    } finally {
      writing = false
      control.disabled = !ownerWrite(snapshot)
    }
  }
  function showOverview(token) {
    const head = section('Tổng quan', 'Đơn Gold và lượt nạp ví gần đây')
    const refresh = button('Tải lại')
    const msg = status()
    head.append(refresh, msg)
    refresh.addEventListener('click', async () => {
      refresh.disabled = true
      resultMessage(msg, 'Đang tải…')
      try {
        await verifiedRefresh()
        if (live(token)) await route('overview')
      } catch (error) {
        resultMessage(msg, errorMessage(error), true)
      } finally {
        refresh.disabled = false
      }
    })
    const orders = section('Đơn Gold gần đây')
    const topups = section('Giao dịch nạp ví gần đây')
    const orderState = (o) =>
      o.wallet_paid_at
        ? pill('Đã trả bằng ví', 'ok')
        : o.paid_at
          ? pill('Đã thanh toán', 'ok')
          : pill('Chưa ghi nhận thanh toán', 'wait')
    const depositState = (o) =>
      o.paid_at ? pill('Đã thanh toán', 'ok') : pill('Chưa ghi nhận thanh toán', 'wait')
    orders.append(
      table(
        ['Mã đơn', 'Gói', 'Tổng tiền', 'Trạng thái', 'Thời gian'],
        array(snapshot.orders).map((o) => [
          o.order_code,
          PLAN_NAMES.get(o.plan) || o.plan,
          money(o.amount),
          orderState(o),
          date(o.created_at)
        ]),
        'Chưa có đơn Gold'
      )
    )
    topups.append(
      table(
        ['Mã giao dịch', 'Số tiền', 'Trạng thái', 'Thời gian'],
        array(snapshot.topups).map((o) => [
          o.order_code,
          money(o.amount),
          depositState(o),
          date(o.created_at)
        ]),
        'Chưa có lượt nạp ví'
      )
    )
    pane.append(head, orders, topups)
    if (Array.isArray(snapshot.audit)) {
      const audit = section('Lịch sử thao tác', 'Các thay đổi gần đây trong khu quản trị')
      const names = {
        credit: 'Cộng số dư',
        wallet_state: 'Đổi trạng thái ví',
        set_discount: 'Lưu giảm giá',
        save_coupon: 'Tạo mã',
        deactivate_coupon: 'Ngừng mã',
        admin_credit: 'Cộng số dư',
        admin_wallet_state: 'Đổi trạng thái ví',
        admin_set_discount: 'Lưu giảm giá',
        admin_save_coupon: 'Tạo mã',
        admin_deactivate_coupon: 'Ngừng mã'
      }
      audit.append(
        table(
          ['Thời gian', 'Thao tác', 'Chi tiết'],
          snapshot.audit.map((row) => {
            const action = asText(row?.action)
            const d = row?.detail
            // Never expose arbitrary fields from the event detail.
            const detail =
              d && typeof d === 'object'
                ? [
                    PLAN_NAMES.get(d.plan),
                    typeof d.amount === 'number' ? money(d.amount) : '',
                    typeof d.percent === 'number' ? d.percent + '%' : '',
                    typeof d.frozen === 'boolean' ? (d.frozen ? 'Tạm khóa ví' : 'Mở khóa ví') : '',
                    typeof d.code === 'string' ? d.code.slice(0, 40) : '',
                    typeof d.reason === 'string' ? d.reason.slice(0, 100) : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : ''
            return [date(row?.created_at), Object.hasOwn(names, action) ? names[action] : 'Cập nhật', detail]
          }),
          'Chưa có thao tác quản trị'
        )
      )
      pane.append(audit)
    }
  }

  function renderCredit(target, user, balance, walletPill, token) {
    target.replaceChildren()
    const card = section(
      'Cộng số dư',
      'Tiền chỉ được cộng sau khi bạn xác nhận đúng người nhận, số tiền và lý do'
    )
    const form = el('form', 'ha-admin-form')
    const amount = input('number', {
      required: '',
      min: '1',
      max: '10000000',
      step: '1',
      inputmode: 'numeric',
      placeholder: 'Ví dụ: 10000'
    })
    const reason = el('textarea')
    reason.required = true
    reason.minLength = 5
    reason.maxLength = 240
    reason.rows = 2
    reason.placeholder = 'Lý do cộng số dư'
    const save = restrict(button('Kiểm tra và xác nhận', 'primary'))
    save.type = 'submit'
    const msg = status()
    form.append(field('Số tiền (đ)', amount), field('Lý do', reason), save, msg)
    card.append(form)
    target.append(card)
    if (!ownerWrite(snapshot) || user.email_confirmed !== true) {
      amount.disabled = true
      reason.disabled = true
      save.disabled = true
    }
    if (user.email_confirmed !== true)
      resultMessage(msg, 'Chỉ cộng số dư cho tài khoản đã xác minh email', true)
    addWalletState(target, user, walletPill, token)
    let attempt = null
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      if (!live(token) || user.email_confirmed !== true) return
      void perform(save, msg, async () => {
        const value = Number(amount.value)
        const note = reason.value.trim()
        if (
          !Number.isSafeInteger(value) ||
          value <= 0 ||
          value > 10000000 ||
          note.length < 5 ||
          note.length > 240
        ) {
          resultMessage(msg, 'Vui lòng nhập từ 1 đến 10.000.000 đồng và lý do từ 5 đến 240 ký tự', true)
          return
        }
        const key = value + '|' + note
        // Reuse request ID after timeout only for the exact same submission.
        if (attempt?.key !== key) attempt = { key, id: idempotencyId(), sent: false }
        const dialogTitle = attempt.sent ? 'Kiểm tra lại yêu cầu cộng số dư' : 'Xác nhận cộng ' + money(value)
        const copy =
          'Tài khoản: ' +
          (user.email || user.username || user.user_id) +
          '\nSố tiền: ' +
          money(value) +
          '\nLý do: ' +
          note
        if (
          !(await confirmAction(
            root,
            dialogTitle,
            copy,
            attempt.sent ? 'Gửi lại cùng yêu cầu' : 'Xác nhận cộng tiền'
          ))
        )
          return
        if (!live(token)) return
        attempt.sent = true
        resultMessage(msg, 'Đang ghi nhận yêu cầu…')
        const result = await request('admin_credit', {
          userId: user.user_id,
          amount: value,
          reason: note,
          requestId: attempt.id
        })
        if (!live(token)) return
        if (result?.balance != null) balance.textContent = money(result.balance)
        resultMessage(
          msg,
          'Đã cộng ' + money(value) + (result?.creditId ? ' · Mã bút toán ' + asText(result.creditId) : '')
        )
        amount.value = ''
        reason.value = ''
        attempt = null
      })
    })
  }

  function addWalletState(credit, user, walletPill, token) {
    if (typeof user.wallet_frozen !== 'boolean') return
    let frozen = user.wallet_frozen
    const card = section(
      'Trạng thái ví',
      'Khi ví bị khóa, khách vẫn có thể đăng nhập và xem lịch sử giao dịch.'
    )
    const form = el('form', 'ha-admin-form')
    const reason = el('textarea')
    reason.required = true
    reason.minLength = 5
    reason.maxLength = 240
    reason.rows = 2
    reason.placeholder = 'Lý do thay đổi trạng thái ví'
    const save = restrict(button(frozen ? 'Mở khóa ví' : 'Tạm khóa ví', 'primary'))
    save.type = 'submit'
    if (!ownerWrite(snapshot) || user.email_confirmed !== true) {
      reason.disabled = true
      save.disabled = true
    }
    const state = pill(frozen ? 'Ví đang tạm khóa' : 'Ví đang hoạt động', frozen ? 'wait' : 'ok')
    const msg = status()
    form.append(state, field('Lý do', reason), save, msg)
    card.append(form)
    credit.append(card)
    let attempt = null
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      if (!live(token)) return
      void perform(save, msg, async () => {
        const next = !frozen
        const note = reason.value.trim()
        if (note.length < 5 || note.length > 240) {
          resultMessage(msg, 'Vui lòng nhập lý do từ 5 đến 240 ký tự', true)
          return
        }
        const key = next + '|' + note
        if (attempt?.key !== key) attempt = { key, id: idempotencyId() }
        const label = next ? 'Tạm khóa ví' : 'Mở khóa ví'
        const who = user.email || user.username || user.user_id
        if (
          !(await confirmAction(root, label + ' của tài khoản này?', who + '\nLý do: ' + note, label)) ||
          !live(token)
        )
          return
        const result = await request('admin_wallet_state', {
          userId: user.user_id,
          frozen: next,
          reason: note,
          requestId: attempt.id
        })
        if (!live(token)) return
        if (typeof result?.frozen !== 'boolean') throw new Error('invalid_result')
        frozen = result.frozen
        user.wallet_frozen = frozen
        for (const badge of [state, walletPill])
          if (badge) {
            badge.textContent = frozen ? 'Ví đang tạm khóa' : 'Ví đang hoạt động'
            badge.classList.toggle('is-wait', frozen)
            badge.classList.toggle('is-ok', !frozen)
          }
        save.textContent = frozen ? 'Mở khóa ví' : 'Tạm khóa ví'
        reason.value = ''
        attempt = null
        resultMessage(msg, frozen ? 'Đã tạm khóa ví. Đăng nhập không thay đổi.' : 'Đã mở khóa ví.')
      })
    })
  }

  function showUsers(token) {
    const card = section('Quản lý người dùng', 'Tìm đúng tài khoản bằng email hoặc tên người dùng')
    const form = el('form', 'ha-admin-search')
    const query = input('search', {
      required: '',
      maxlength: '254',
      placeholder: 'Email hoặc @username',
      autocomplete: 'off'
    })
    const go = button('Tìm tài khoản', 'primary')
    go.type = 'submit'
    const msg = status(),
      results = el('div'),
      credit = el('div')
    form.append(field('Tài khoản', query), go)
    card.append(form, msg, results)
    pane.append(card, credit)
    let generation = 0
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (writing) return
      const q = query.value.trim()
      if (!q) return
      const requestNo = ++generation
      results.replaceChildren()
      credit.replaceChildren()
      go.disabled = true
      resultMessage(msg, 'Đang tìm…')
      try {
        const result = await request('admin_users', { query: q })
        if (!live(token) || requestNo !== generation) return
        const users = array(result?.users)
        if (!users.length) {
          resultMessage(msg, 'Không tìm thấy tài khoản')
          return
        }
        resultMessage(msg, 'Tìm thấy ' + users.length + ' tài khoản')
        for (const user of users) {
          const item = el('article', 'ha-admin-user')
          const title = el('div')
          title.append(
            el('strong', '', user.display_name || user.username || 'Tài khoản'),
            el(
              'p',
              'ha-admin-muted',
              [user.username ? '@' + user.username : '', user.email].filter(Boolean).join(' · ')
            )
          )
          if (user.email_confirmed === true) title.append(pill('Email đã xác minh', 'ok'))
          const walletPill =
            typeof user.wallet_frozen === 'boolean'
              ? pill(
                  user.wallet_frozen ? 'Ví đang tạm khóa' : 'Ví đang hoạt động',
                  user.wallet_frozen ? 'wait' : 'ok'
                )
              : null
          if (walletPill) title.append(walletPill)
          const balance = el('strong', 'ha-admin-user-balance', money(user.balance))
          const select = button('Chọn tài khoản')
          if (!user.user_id) select.disabled = true
          select.addEventListener('click', () => {
            if (writing) return
            for (const b of results.querySelectorAll('button'))
              b.setAttribute('aria-pressed', String(b === select))
            renderCredit(credit, user, balance, walletPill, token)
          })
          select.setAttribute('aria-pressed', 'false')
          item.append(title, balance, select)
          results.append(item)
        }
      } catch (error) {
        if (live(token) && requestNo === generation) resultMessage(msg, errorMessage(error), true)
      } finally {
        if (live(token) && requestNo === generation) go.disabled = false
      }
    })
  }

  function discountTab(data, token) {
    const card = section('Giảm giá theo gói', 'Áp dụng riêng cho bốn gói Locket Gold')
    const enabled = data?.enabled === true
    card.append(
      pill(
        enabled ? 'Đang áp dụng khi thanh toán' : 'Bản nháp · Chưa áp dụng khi khách thanh toán',
        enabled ? 'ok' : 'wait'
      )
    )
    const rules = new Map(array(data?.rules).map((r) => [r.plan, r]))
    for (const [plan, label] of PLANS) {
      const rule = rules.get(plan)
      const row = el('form', 'ha-admin-rule')
      row.append(el('strong', '', label))
      const percent = input('number', {
        min: '0',
        max: '90',
        step: '1',
        required: '',
        value: rule?.percent ?? 0,
        inputmode: 'numeric'
      })
      const active = input('checkbox')
      active.checked = rule?.enabled === true
      const save = restrict(button('Lưu giảm giá', 'primary'))
      save.type = 'submit'
      if (!ownerWrite(snapshot)) {
        percent.disabled = true
        active.disabled = true
      }
      const msg = status()
      row.append(field('Mức giảm (%)', percent), field('Bật giảm giá', active), save, msg)
      row.addEventListener('submit', (event) => {
        event.preventDefault()
        void perform(save, msg, async () => {
          const rate = Number(percent.value)
          const on = active.checked
          if (!Number.isInteger(rate) || rate < 0 || rate > 90 || (on && rate === 0)) {
            resultMessage(msg, 'Khi bật giảm giá, nhập mức từ 1% đến 90%', true)
            return
          }
          const description =
            label +
            ': ' +
            (on ? 'giảm ' + rate + '%' : 'tắt giảm giá') +
            (enabled ? ' · Đơn đã tạo giữ nguyên giá.' : ' · Thay đổi này chỉ lưu dưới dạng bản nháp.')
          if (
            !(await confirmAction(root, 'Xác nhận lưu giảm giá', description, 'Lưu giảm giá')) ||
            !live(token)
          )
            return
          await request('admin_set_discount', { plan, percent: rate, enabled: on })
          resultMessage(msg, enabled ? 'Đã lưu thay đổi' : 'Đã lưu bản nháp')
        })
      })
      card.append(row)
    }
    pane.append(card)
  }

  function couponTab(data, token) {
    const card = section('Tạo mã giảm giá', 'Giới hạn theo gói, số lượt và ngày hết hạn')
    const enabled = data?.enabled === true
    card.append(
      pill(
        enabled ? 'Mã được áp dụng khi thanh toán' : 'Bản nháp · Khách chưa dùng được mã',
        enabled ? 'ok' : 'wait'
      )
    )
    const form = el('form', 'ha-admin-form ha-admin-coupon-form')
    const code = input('text', {
      required: '',
      maxlength: '32',
      minlength: '3',
      autocomplete: 'off',
      autocapitalize: 'characters',
      spellcheck: 'false',
      placeholder: 'VÍ DỤ: GOLD10'
    })
    const percent = input('number', { min: '1', max: '90', step: '1', required: '', inputmode: 'numeric' })
    const plan = choice([['', 'Tất cả gói Gold'], ...PLANS])
    const maxUses = input('number', {
      min: '1',
      max: '10000',
      step: '1',
      required: '',
      inputmode: 'numeric',
      placeholder: 'Ví dụ: 20'
    })
    const expires = input('datetime-local', { required: '' })
    const create = restrict(button('Tạo mã', 'primary'))
    create.type = 'submit'
    const msg = status()
    if (!ownerWrite(snapshot))
      for (const control of [code, percent, plan, maxUses, expires]) control.disabled = true
    form.append(
      field('Mã ưu đãi', code),
      field('Mức giảm (%)', percent),
      field('Gói áp dụng', plan),
      field('Số lượt tối đa', maxUses),
      field('Hết hạn (giờ thiết bị)', expires),
      create,
      msg
    )
    card.append(form)
    pane.append(card)
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      void perform(create, msg, async () => {
        const value = code.value.trim().toUpperCase()
        const rate = Number(percent.value),
          uses = Number(maxUses.value)
        const expiry = new Date(expires.value)
        const maxExpiry = new Date()
        maxExpiry.setFullYear(maxExpiry.getFullYear() + 2)
        if (
          !/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(value) ||
          !Number.isInteger(rate) ||
          rate < 1 ||
          rate > 90 ||
          !Number.isSafeInteger(uses) ||
          uses < 1 ||
          uses > 10000 ||
          !(expiry.getTime() > Date.now()) ||
          expiry > maxExpiry
        ) {
          resultMessage(msg, 'Vui lòng kiểm tra mã, mức giảm, số lượt và thời điểm hết hạn', true)
          return
        }
        const description =
          value +
          ' · ' +
          rate +
          '% · ' +
          (PLAN_NAMES.get(plan.value) || 'Tất cả gói Gold') +
          '\n' +
          number.format(uses) +
          ' lượt · Hết hạn ' +
          date(expiry)
        if (!(await confirmAction(root, 'Xác nhận tạo mã', description, 'Tạo mã')) || !live(token)) return
        await request('admin_save_coupon', {
          code: value,
          percent: rate,
          plan: plan.value || null,
          maxUses: uses,
          expiresAt: expiry.toISOString()
        })
        if (!live(token)) return
        form.reset()
        resultMessage(msg, enabled ? 'Đã tạo mã ' + value : 'Đã lưu mã nháp ' + value)
        await replaceCoupons(card, token)
      })
    })
    card.append(renderCouponList(data, token, () => replaceCoupons(card, token)))
  }
  async function replaceCoupons(card, token) {
    const refreshed = await request('admin_pricing', {})
    if (!live(token)) return
    const next = renderCouponList(refreshed, token, () => replaceCoupons(card, token))
    const old = card.querySelector('.ha-admin-coupon-list')
    if (old) old.replaceWith(next)
    else card.append(next)
  }
  function renderCouponList(data, token, refresh) {
    const list = el('section', 'ha-admin-coupon-list')
    list.append(el('h2', '', 'Mã hiện có'))
    const msg = status()
    const rows = array(data?.coupons).map((c) => {
      const active = c.enabled === true
      const expired = c.expires_at && new Date(c.expires_at).getTime() <= Date.now()
      const disable = restrict(button('Ngừng mã'))
      disable.disabled = disable.disabled || !active
      disable.addEventListener('click', () => {
        void perform(disable, msg, async () => {
          if (
            !(await confirmAction(
              root,
              'Ngừng mã ' + c.code,
              'Mã sẽ không áp dụng cho đơn tạo sau khi ngừng.',
              'Ngừng mã'
            )) ||
            !live(token)
          )
            return
          await request('admin_deactivate_coupon', { code: c.code })
          disable.disabled = true
          resultMessage(msg, 'Đã ngừng mã ' + c.code)
          await refresh()
        })
      })
      return [
        c.code,
        asText(c.percent) + '%',
        c.plan ? PLAN_NAMES.get(c.plan) || c.plan : 'Tất cả',
        (Number.isSafeInteger(c.used) && c.used >= 0 ? asText(c.used) : '—') +
          ' / ' +
          asText(c.max_uses ?? '—'),
        date(c.expires_at),
        pill(
          expired ? 'Hết hạn' : !active ? 'Đã ngừng' : data?.enabled === true ? 'Đang bật' : 'Bản nháp',
          active && !expired ? 'ok' : 'wait'
        ),
        disable
      ]
    })
    list.append(
      table(
        ['Mã', 'Giảm', 'Gói', 'Đã dùng', 'Hết hạn', 'Trạng thái', 'Thao tác'],
        rows,
        'Chưa tạo mã giảm giá'
      ),
      msg
    )
    return list
  }

  async function route(dest) {
    if (ended) return
    const token = ++turn
    current = dest
    for (const [id, b] of tabs) b.setAttribute('aria-current', id === dest ? 'page' : 'false')
    pane.replaceChildren()
    renderNotice()
    if (dest === 'overview') {
      showOverview(token)
      return
    }
    if (dest === 'users') {
      showUsers(token)
      return
    }
    const pending = status('Đang tải cấu hình…')
    pane.append(pending)
    try {
      const data = await request('admin_pricing', {})
      if (!live(token)) return
      pane.replaceChildren()
      if (dest === 'discounts') discountTab(data, token)
      else couponTab(data, token)
    } catch (error) {
      if (live(token)) resultMessage(pending, errorMessage(error), true)
    }
  }
  for (const [tab, label] of [
    ['overview', 'Tổng quan'],
    ['users', 'Người dùng'],
    ['discounts', 'Giảm giá'],
    ['coupons', 'Mã ưu đãi']
  ]) {
    const b = button(label, 'tab')
    tabs.set(tab, b)
    nav.append(b)
    b.addEventListener('click', () => {
      if (!writing) void route(tab)
    })
  }
  heading.focus({ preventScroll: true })
  await route('overview')
  return { close: () => close(false) }
}
