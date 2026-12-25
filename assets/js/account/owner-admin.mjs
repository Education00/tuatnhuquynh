import { money, date } from '../format.js'
const PLANS = [
  ['gold-1', 'Gold 1 tháng'],
  ['gold-2', 'Gold 2 tháng'],
  ['gold-3', 'Gold 3 tháng'],
  ['gold-6', 'Gold 6 tháng'],
  ['gold-12', 'Gold 12 tháng']
]
const MOD_PLANS = [
  ['month', 'Mod 1 tháng'], ['quarter', 'Mod 3 tháng'], ['halfYear', 'Mod 6 tháng'],
  ['year', 'Mod 1 năm'], ['lifetime', 'Mod trọn đời']
]
const COUPON_PLANS = [
  ['', 'Tất cả gói Gold'], ...PLANS,
  ['mod', 'Tất cả gói Mod trả phí'],
  ...MOD_PLANS,
  ['zio', 'Tất cả ứng dụng, DNS và gian hàng số'],
  ['zio-shop', 'Gian hàng số'],
  ['zio-all', 'Combo All-in-One'],
  ['zio-50in1', '50-in-1 Apps'],
  ['zio-spotify', 'Spotify Premium'],
  ['zio-youtube', 'YouTube Premium'],
  ['zio-duolingo', 'Duolingo MAX'],
  ['zio-soundcloud', 'SoundCloud Go+'],
  ['zio-picsart', 'PicsArt Gold'],
  ['zio-camscanner', 'CamScanner'],
  ['zio-wink', 'Wink VIP'],
  ['zio-meitu', 'Meitu VIP'],
  ['zio-hypic', 'Hypic VIP'],
  ['zio-faceu', 'FaceU']
]
const PLAN_NAMES = new Map(COUPON_PLANS)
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
  if (code === 'price_changed') return 'Giá vừa thay đổi. Tải lại trang để kiểm tra.'
  if (code === 'invalid_price') return 'Giá sỉ phải từ 2.000 đồng và không vượt quá giá lẻ.'
  if (code === 'invalid_amount') return 'Số tiền phải từ 1 đến 10.000.000 đồng'
  if (code === 'invalid_reason') return 'Lý do cần từ 5 đến 240 ký tự'
  if (code === 'invalid_note') return 'Ghi chú cho khách cần từ 5 đến 200 ký tự.'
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

export async function launchAdmin({ invoke, email, onClose, standalone = false } = {}) {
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
  const brand = el('div', 'shop-mark')
  brand.append(el('span', '', 'ha'), 'huuanh.shop')
  const heading = el('h1')
  heading.tabIndex = -1
  const owner = el('div', 'ha-admin-owner')
  owner.append(el('strong', '', 'Chủ cửa hàng'))
  if (email) owner.append(el('span', 'ha-admin-email', email))
  const exit = button(standalone ? 'Đăng xuất' : 'Về tài khoản', 'quiet')
  const tools = el('div', 'ha-admin-actions')
  const refresh = button('Làm mới')
  const theme = button('Giao diện tối')
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  function setTheme(next) {
    const update = () => {
      root.classList.toggle('night', next)
      theme.textContent = next ? 'Giao diện sáng' : 'Giao diện tối'
    }
    if (
      root.isConnected &&
      document.startViewTransition &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      document.startViewTransition(update)
    } else update()
  }
  setTheme(dark)
  theme.onclick = () => setTheme(!root.classList.contains('night'))
  const refreshStatus = status()
  let loaded = new Date()
  refresh.onclick = async () => {
    if (writing || refresh.disabled) return
    refresh.disabled = true
    resultMessage(refreshStatus, 'Đang tải dữ liệu…')
    try {
      await verifiedRefresh()
      if (!ended) await route(current)
    } catch (error) {
      resultMessage(refreshStatus, errorMessage(error), true)
    } finally {
      refresh.disabled = false
    }
  }
  const title = el('div')
  title.append(heading, refreshStatus)
  tools.append(refresh, theme, exit)
  header.append(title, tools)
  const main = el('main', 'ha-admin-main')
  const notice = el('div', 'ha-admin-notice')
  const pane = el('div', 'ha-admin-pane')
  const filters = el('div', 'ha-admin-filters')
  main.append(header, notice, filters, pane)
  const side = el('aside', 'ha-admin-side')
  side.append(brand, nav, owner)
  const shell = el('div', 'ha-admin-shell')
  shell.append(side, main)
  root.append(shell)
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
  let legacyHandles
  async function verifiedRefresh() {
    const result = await request('admin_snapshot', {})
    if (!Array.isArray(result?.orders) || !Array.isArray(result?.topups))
      throw new Error('admin_snapshot_failed')
    snapshot = result
    legacyHandles = null
    loaded = new Date()
  }
  const live = (token) => !ended && token === turn
  function renderNotice() {
    notice.replaceChildren()
    if (!standalone && location.origin === 'https://www.huuanh.shop') {
      const link = el('a', 'ha-admin-button ha-admin-secondary', 'Mở trang quản trị riêng ↗')
      link.href = 'https://adminhuuanh.huuanh.shop/'
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      notice.append(link)
    }
    notice.append(
      ownerWrite(snapshot) ? pill('Chủ cửa hàng · Có quyền cập nhật', 'ok') : pill('Chỉ xem', 'wait')
    )
  }
  function restrict(b) {
    if (!ownerWrite(snapshot)) {
      b.disabled = true
      b.title = 'Phiên hiện tại chỉ có quyền xem'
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
      resultMessage(message, errorMessage(error), true)
    } finally {
      writing = false
      control.disabled = !ownerWrite(snapshot)
    }
  }
  const refunded = (o) => o.mod_state === 'refunded' || o.zio_state === 'refunded'
  const paid = (o) => !refunded(o) && o.zio_state !== 'closed' && Boolean(o.wallet_paid_at || o.paid_at)
  const sum = (rows) => rows.reduce((total, o) => total + Number(o.amount), 0)
  function recentOrders() {
    return [...snapshot.orders, ...array(snapshot.modOrders), ...array(snapshot.trials)]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  }
  function orderState(o) {
    if (o.plan === 'trial') {
      if (!o.issued) return pill('Chưa xác nhận', 'wait')
      return Date.parse(o.expires_at) > Date.now() ? pill('Còn hạn', 'ok') : pill('Đã hết hạn')
    }
    if (o.zio_state === 'closed') return pill('Đã hủy đơn 0đ')
    if (refunded(o)) {
      const state = el('div', 'ha-order-state')
      state.append(
        pill('Đã hoàn vào ví'),
        el('div', 'ha-admin-muted', o.wallet_paid_at ? 'Thanh toán bằng ví' : 'Thanh toán bằng QR'),
        el('div', 'ha-admin-muted', 'Lý do hoàn tiền: Kích hoạt thất bại')
      )
      return state
    }
    const base = o.wallet_paid_at ? pill('Bằng ví', 'ok') : o.paid_at ? pill('Đã trả', 'ok') : pill('Chưa ghi nhận', 'wait')
    const zioLabels = {
      queued: 'Zio: Chờ kích hoạt',
      waiting: 'Zio: Thiếu số dư · Chờ hoàn ví khi đủ 2 phút',
      sending: 'Zio: Đang gửi',
      pending: 'Zio: Đang xử lý',
      ready: 'Zio: Đã kích hoạt',
      review: 'Zio: Cần đối soát'
    }
    if (!Object.hasOwn(zioLabels, o.zio_state)) {
      if (o.granted_months === 1 && !o.renewal_done && !['gold-1', 'month'].includes(o.plan)) {
        const state = el('div', 'ha-order-state')
        state.append(base, pill('Cần gia hạn · mới cấp 1T', 'wait'))
        return state
      }
      return base
    }
    const state = el('div', 'ha-order-state')
    state.append(base, el('div', 'ha-admin-muted', zioLabels[o.zio_state]))
    if (o.granted_months === 1 && !o.renewal_done && !['gold-1', 'month'].includes(o.plan)) {
      state.append(pill('Cần gia hạn · mới cấp 1T', 'wait'))
    }
    return state
  }
  function orderTable(rows) {
    const labels = ['Mã đơn', 'Username Locket', 'Gói', 'Trạng thái', 'Tổng tiền', 'Tạo lúc']
    const result = table(
      labels,
      rows.map((o) => {
        const trial = o.plan === 'trial'
        const plan = el('div', '', trial ? 'Mod dùng thử 3 ngày' : PLAN_NAMES.get(o.plan) || o.plan)
        if (trial) {
          plan.append(el('div', 'ha-admin-muted', o.ha_account ? 'Ha Account · ' + o.ha_account : 'Chưa liên kết tài khoản'))
          if (o.issued) plan.append(el('div', 'ha-admin-muted', 'Hết hạn ' + date(o.expires_at)))
        }
        const handle = o.locket_handle ? '@' + o.locket_handle.replace(/^@/, '') :
          o.plan.startsWith('gold-') ? 'Qua Zalo' : 'Chưa có dữ liệu'
        return [o.order_code, handle, plan, orderState(o), money(o.amount), date(o.created_at)]
      }),
      'Chưa có đơn hàng phù hợp'
    )
    result.classList.add('ha-order-table')
    for (const cell of result.querySelectorAll('td')) cell.dataset.label = labels[cell.cellIndex]
    return result
  }
  function showOverview() {
    const { orders, topups } = snapshot
    const completed = orders.filter(paid)
    const deposits = topups.filter(paid)
    const metrics = el('div', 'ha-admin-metrics')
    for (const [label, value, dest] of [
      ['Đơn Gold', orders.length, 'orders'],
      ['Đơn đã trả', completed.length, 'paid'],
      ['Giá trị đơn đã trả', money(sum(completed)), 'paid'],
      ['Nạp ví thành công', money(sum(deposits)), 'wallet'],
      ['Tổng người dùng', number.format(snapshot.userCount), 'users']
    ]) {
      if (dest === 'users' && !Number.isInteger(snapshot.userCount)) continue
      const item = button('', 'metric')
      item.append(el('span', '', label), el('strong', '', value))
      item.onclick = () => route(dest)
      metrics.append(item)
    }
    pane.append(
      el('p', 'ha-admin-muted', 'Số liệu giao dịch tính trên 30 đơn Gold và 30 lượt nạp ví gần nhất.'),
      metrics
    )
    const charts = el('div', 'ha-admin-charts')
    const plans = section('Đơn theo gói', 'Số đơn Gold đã tạo')
    const breakdown = section('Thanh toán', 'Tỷ lệ đơn đã trả')
    if (orders.length) {
      const bars = el('div', 'ha-bars')
      const counts = PLANS.map(([id]) => orders.filter((o) => o.plan === id).length)
      PLANS.forEach(([, label], i) => {
        const row = el('div')
        const track = el('span')
        const bar = el('i')
        bar.style.width = (counts[i] / Math.max(1, ...counts)) * 100 + '%'
        track.append(bar)
        row.append(label, track, el('strong', '', counts[i]))
        bars.append(row)
      })
      plans.append(bars)
      const rate = (completed.length / orders.length) * 100
      const ring = el('div', 'ha-ring')
      ring.style.setProperty('--rate', rate + '%')
      ring.append(el('strong', '', Math.round(rate) + '%'))
      const legend = el('div', 'ha-legend')
      legend.append(
        ring,
        el('div', '', completed.length + ' đã trả · ' + (orders.length - completed.length) + ' chưa ghi nhận')
      )
      breakdown.append(legend)
    } else {
      for (const block of [plans, breakdown])
        block.append(el('p', 'ha-admin-empty', 'Chưa có đơn Gold để thống kê'))
    }
    charts.append(plans, breakdown)
    const latest = section('Đơn hàng mới nhất')
    const all = button('Xem đơn hàng →')
    all.onclick = () => route('orders')
    latest.append(orderTable(recentOrders().slice(0, 5)), all)
    pane.append(charts, latest)
  }
  function showWallet() {
    const topups = section('Lịch sử nạp ví', 'Tối đa 30 lượt nạp gần nhất')
    const lookup = button('Tra số dư theo tài khoản →')
    lookup.onclick = () => route('users')
    topups.append(
      lookup,
      table(
        ['Mã giao dịch', 'Số tiền', 'Trạng thái', 'Tạo lúc'],
        snapshot.topups.map((o) => [
          o.order_code,
          money(o.amount),
          o.paid_at ? pill('Đã thanh toán', 'ok') : pill('Chưa ghi nhận', 'wait'),
          date(o.created_at)
        ]),
        'Chưa có lượt nạp ví'
      )
    )
    pane.append(topups)
  }
  function connectionLabel(connection) {
    const labels = {
      missing: 'Chưa có khóa trong Supabase.',
      invalid: 'Khóa không đúng định dạng. Hãy kiểm tra lại trong Supabase.',
      rejected: 'API từ chối truy cập. Hãy kiểm tra khóa và quyền truy cập.',
      limited: 'Có quá nhiều yêu cầu. Vui lòng kiểm tra lại sau.',
      responded: 'API đã phản hồi. Gửi đơn tự động vẫn tắt.',
      unexpected: 'API trả về phản hồi không đúng định dạng.',
      unavailable: 'Chưa kết nối được với API. Vui lòng thử lại sau.'
    }
    return Object.hasOwn(labels, connection) ? labels[connection] : labels.unavailable
  }

  function modTestCard() {
    const card = section(
      'Kiểm thử nội bộ · Locket Mod',
      'So sánh giá với trang thanh toán và kiểm tra kết nối. Không tạo đơn, trừ tiền hay gửi thông tin khách hàng.'
    )
    card.classList.add('ha-mod-test')
    const run = button('Kiểm tra 5 gói Mod', 'primary')
    const message = status()
    const results = el('div', 'ha-mod-results')
    const plans = [
      ['month', '1 tháng'], ['quarter', '3 tháng'], ['halfYear', '6 tháng'],
      ['year', '1 năm'], ['lifetime', 'Vĩnh viễn']
    ]
    run.onclick = async () => {
      if (run.disabled) return
      run.disabled = true
      results.replaceChildren()
      resultMessage(message, 'Đang kiểm tra…')
      try {
        const [{ paymentPlans }, info] = await Promise.all([
          import('../payment/mod-plans.js'),
          request('admin_mod_preflight', {})
        ])
        if (!card.isConnected) return
        if (!plans.every(([id]) => Number.isSafeInteger(info?.proposed?.[id]) && info.proposed[id] > 0))
          throw new Error('missing_prices')
        const rows = plans.map(([id, term]) => {
          const target = info.proposed[id]
          const current = paymentPlans.get(id)?.[1]
          const state = current == null ? 'Chưa bán' : current === target ? 'Khớp giá' : 'Khác giá'
          return [term, money(target), current == null ? '—' : money(current), pill(state, current === target ? 'ok' : 'wait')]
        })
        results.append(
          table(['Gói', 'Giá bán', 'Giá trên trang thanh toán', 'Đối chiếu'], rows),
          el('p', 'ha-admin-muted', info.paymentConfigured === true
            ? 'Đã có cấu hình payOS. Chưa thử thu tiền.'
            : 'Chưa xác nhận đủ cấu hình payOS.'),
          el('strong', '', 'Không chuyển tiền để thử. Xem trạng thái tự động trong mục số dư CTV.')
        )
        resultMessage(message, connectionLabel(info.connection), info.connection !== 'responded')
      } catch {
        resultMessage(message, 'Chưa kiểm tra được các gói. Hãy tải lại trang và thử lại.', true)
      } finally {
        run.disabled = false
      }
    }
    card.append(run, message, results)
    return card
  }

  function modConnectionCard() {
    const card = section(
      'Kết nối API Locket Mod',
      'Lưu khóa mới trong Supabase với tên LOCKET_MOD_PROVIDER_API_KEY. Kiểm tra chỉ đọc thông tin kết nối, không gửi đơn.'
    )
    card.classList.add('ha-mod-connection')
    const settings = el('a', 'ha-admin-button ha-admin-secondary', 'Mở Supabase Secrets ↗')
    settings.href = 'https://supabase.com/dashboard/project/kvhqzctzfaukormgtbov/functions/secrets'
    settings.target = '_blank'
    settings.rel = 'noopener noreferrer'
    const check = button('Kiểm tra kết nối', 'primary')
    const message = status()
    check.onclick = async () => {
      if (check.disabled) return
      check.disabled = true
      resultMessage(message, 'Đang kiểm tra kết nối…')
      try {
        const { connection } = await request('admin_mod_connection', {})
        const label = connectionLabel(connection)
        resultMessage(message, label, connection !== 'responded')
      } catch {
        resultMessage(message, connectionLabel(), true)
      } finally {
        check.disabled = false
      }
    }
    const controls = el('div', 'ha-admin-actions')
    controls.append(settings, check)
    card.append(controls, message)
    return card
  }

  function modAccountCard() {
    const card = section('ManhLocket · Tài khoản CTV', 'Kiểm tra số dư, lượt thử và 50 giao dịch gần nhất.')
    const account = button('Xem số dư CTV')
    const history = button('Lịch sử CTV')
    const message = status()
    const output = el('div', 'ha-mod-results')
    for (const [control, action] of [[account, 'admin_mod_account'], [history, 'admin_mod_history']]) {
      control.onclick = async () => {
        if (control.disabled) return
        account.disabled = history.disabled = true
        output.replaceChildren()
        message.textContent = 'Đang tải…'
        try {
          const data = await request(action, {})
          if (!card.isConnected) return
          if (data.issue) {
            message.textContent = 'Chưa cấu hình khóa ManhLocket.'
          } else if (control === account) {
            message.textContent = 'Số dư CTV: ' + (data.balance == null ? 'chưa xác định' : money(data.balance)) +
              (data.trials == null ? '' : ' · Đã thử hôm nay: ' + data.trials + (data.limit == null ? '' : '/' + data.limit)) +
              (data.automatic ? ' · Đã bật tự động' : ' · Đã tắt tự động')
          } else {
            message.textContent = ''
            output.append(table(['Tài khoản', 'Gói', 'Chi phí', 'Trạng thái', 'Thời gian'],
              data.rows.map(r => [r.username || '—', r.plan || '—', r.cost == null ? '—' : money(r.cost),
                r.status || '—', r.created ? date(r.created) : '—']), 'Chưa có giao dịch CTV'))
          }
        } catch {
          message.textContent = 'Không tải được dữ liệu CTV. Kiểm tra khóa và kết nối.'
        } finally {
          account.disabled = history.disabled = false
        }
      }
    }
    card.append(account, history, message, output)
    return card
  }

  function showSecurity() {
    const access = section('Quyền của phiên hiện tại', email)
    access.append(
      el(
        'p',
        '',
        'Máy chủ kiểm tra phiên đăng nhập và quyền chủ cửa hàng mỗi khi xem hoặc cập nhật dữ liệu. Hãy đăng xuất khi dùng xong trên máy chung.'
      )
    )
    if (standalone && location.origin === 'https://adminhuuanh.huuanh.shop' && ownerWrite(snapshot))
      pane.append(modAccountCard(), modTestCard(), modConnectionCard())
    pane.append(access)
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

  const canManagePrivateData = () => standalone && location.origin === 'https://adminhuuanh.huuanh.shop' && ownerWrite(snapshot)

  function dnsOrder(order, token) {
    const row = el('article', 'ha-dns-order')
    const header = el('div', 'ha-dns-heading')
    const info = el('div')
    info.append(el('strong', '', order.title))
    const meta = ['#' + order.order_code, order.username && '@' + order.username, money(order.amount), date(order.paid_at)]
    info.append(el('p', 'ha-admin-muted', meta.filter(Boolean).join(' · ')))
    header.append(info)
    row.append(header)
    if (order.state !== 'ready') {
      header.append(pill(order.state === 'review' ? 'Cần đối soát' : 'Đang chờ cấp DNS', 'wait'))
      return row
    }
    const toggle = button('Xem link DNS')
    const details = el('div', 'ha-dns-links')
    toggle.setAttribute('aria-expanded', 'false')
    header.append(toggle)
    row.append(details)
    toggle.onclick = async () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true'
      details.replaceChildren()
      toggle.setAttribute('aria-expanded', String(open))
      toggle.textContent = open ? 'Ẩn link' : 'Xem link DNS'
      if (!open) return
      toggle.disabled = true
      const note = status('Đang tải link…')
      details.append(note)
      try {
        const result = await request('admin_dns_links', { id: order.id, userId: order.user_id })
        if (!live(token) || !row.isConnected) return
        let shown = 0
        for (const [key, label] of [['safari', 'Cài DNS bằng Safari'], ['doh', 'DNS qua HTTPS (DoH)']]) {
          if (!result[key]) continue
          const url = new URL(result[key])
          if (url.protocol !== 'https:' || url.username || url.password ||
              !['dns.ziokatzhub.online', 'ziokatzhub.online', 'www.ziokatzhub.online'].includes(url.host)) continue
          const line = el('div', 'ha-dns-line')
          const value = input('text', { readonly: '', value: url.href, autocomplete: 'off' })
          value.onclick = () => value.select()
          const copy = button(key === 'safari' ? 'Sao chép link Safari' : 'Sao chép DoH', 'quiet')
          copy.onclick = async () => {
            try {
              await navigator.clipboard.writeText(url.href)
              resultMessage(note, key === 'safari' ? 'Đã sao chép link Safari' : 'Đã sao chép DoH')
            } catch {
              value.focus()
              value.select()
              resultMessage(note, 'Đã chọn link. Bạn có thể sao chép thủ công.')
            }
          }
          line.append(field(label, value), copy)
          details.insertBefore(line, note)
          shown++
        }
        resultMessage(note, shown ? '' : 'Đơn này chưa có link DNS.')
      } catch {
        resultMessage(note, 'Chưa tải được link. Hãy đóng và mở lại.', true)
      } finally {
        toggle.disabled = false
      }
    }
    return row
  }

  function showDns(target, token, userId) {
    const card = section('Sản phẩm DNS đã mua')
    const list = el('div', 'ha-admin-directory')
    const msg = status()
    const pages = el('div', 'ha-admin-actions')
    let generation = 0
    if (!userId) {
      const form = el('form', 'ha-admin-search')
      const code = input('search', { inputmode: 'numeric', placeholder: 'Nhập mã đơn DNS', maxlength: '17' })
      const go = button('Tìm đơn', 'primary')
      go.type = 'submit'
      form.append(field('Mã đơn', code), go)
      form.onsubmit = event => {
        event.preventDefault()
        const q = code.value.trim().replace(/^#/, '')
        if (q && (!/^\d+$/.test(q) || !Number.isSafeInteger(Number(q)) || Number(q) < 1))
          return resultMessage(msg, 'Mã đơn chỉ gồm chữ số.', true)
        load(q ? Number(q) : undefined)
      }
      code.onsearch = () => { if (!code.value) load() }
      card.append(form)
    }
    card.append(msg, list, pages)
    target.append(card)
    async function load(code, page = 0) {
      const seq = ++generation
      list.replaceChildren()
      pages.replaceChildren()
      resultMessage(msg, 'Đang tải đơn DNS…')
      const add = (label, go) => {
        const control = button(label)
        control.onclick = go
        pages.append(control)
      }
      try {
        const data = await request('admin_dns_orders', { userId, code, page })
        if (!live(token) || seq !== generation || !card.isConnected) return
        for (const order of data.orders) list.append(dnsOrder(order, token))
        resultMessage(msg, data.orders.length ? '' : code ? 'Không tìm thấy đơn DNS đã thanh toán.' : 'Chưa có đơn DNS.')
        if (page) add('Trang DNS trước', () => load(code, page - 1))
        if (data.more) add('Trang DNS sau', () => load(code, page + 1))
      } catch {
        if (!live(token) || seq !== generation || !card.isConnected) return
        resultMessage(msg, 'Không tải được đơn DNS.', true)
        add('Thử lại', () => load(code, page))
      }
    }
    return load()
  }

  function renderCredit(target, user, balance, walletPill, token) {
    target.replaceChildren()
    if (canManagePrivateData() && user.user_id) showDns(target, token, user.user_id)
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
        if (result?.balance != null) balance.textContent = 'Số dư ' + money(result.balance)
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
    const card = section('Danh sách người dùng', 'Tài khoản mới đăng ký hiển thị trước')
    const form = el('form', 'ha-admin-search')
    const query = input('search', {
      maxlength: '254',
      placeholder: 'Tên, email hoặc @username',
      autocomplete: 'off'
    })
    const go = button('Tìm tài khoản', 'primary')
    go.type = 'submit'
    const msg = status()
    const results = el('div', 'ha-admin-directory')
    const credit = el('div', 'ha-admin-user-detail')
    const reset = button('Xem tất cả')
    const pages = el('div', 'ha-admin-actions')
    form.append(field('Tài khoản', query), go)
    card.append(form, msg, pages, results)
    pane.append(card)
    let generation = 0
    reset.onclick = () => {
      query.value = ''
      load('')
    }
    form.onsubmit = event => {
      event.preventDefault()
      load(query.value.trim())
    }
    async function load(q, page = 0) {
      if (writing || !live(token)) return
      query.value = q
      const requestNo = ++generation
      pages.replaceChildren()
      results.replaceChildren()
      credit.replaceChildren()
      go.disabled = true
      resultMessage(msg, 'Đang tải người dùng…')
      try {
        const result = await request('admin_users', { query: q, page })
        if (!live(token) || requestNo !== generation) return
        const { users, total } = result
        if (!Array.isArray(users) || !Number.isInteger(total)) throw Error('Chưa tải được người dùng.')
        if (q || page) pages.append(reset)
        if (page) {
          const previous = button('Trang trước')
          previous.onclick = () => load(q, page - 1)
          pages.append(previous)
        }
        const start = page * 20
        if (start + users.length < total) {
          const next = button('Trang sau')
          next.onclick = () => load(q, page + 1)
          pages.append(next)
        }
        if (!users.length) {
          resultMessage(msg, q ? 'Không tìm thấy tài khoản' : 'Chưa có tài khoản nào')
          return
        }
        const count = total > 20 ? (start + 1) + '–' + (start + users.length) + ' / ' : ''
        resultMessage(msg, (q ? 'Kết quả tìm kiếm · ' : '') + count + number.format(total) + ' tài khoản')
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
          title.append(el('p', 'ha-admin-muted', 'Đăng ký ' + date(user.created_at)))
          title.append(user.email_confirmed ? pill('Email đã xác minh', 'ok') : pill('Chưa xác minh email', 'wait'))
          const walletPill =
            typeof user.wallet_frozen === 'boolean'
              ? pill(
                  user.wallet_frozen ? 'Ví đang tạm khóa' : 'Ví đang hoạt động',
                  user.wallet_frozen ? 'wait' : 'ok'
                )
              : null
          if (walletPill) title.append(walletPill)
          const balance = el('strong', 'ha-admin-user-balance', 'Số dư ' + money(user.balance))
          const select = button('Chọn tài khoản')
          if (!user.user_id) select.disabled = true
          select.addEventListener('click', () => {
            if (writing) return
            const open = select.getAttribute('aria-expanded') !== 'true'
            for (const b of results.querySelectorAll('.ha-admin-user button')) {
              b.setAttribute('aria-expanded', String(open && b === select))
              b.textContent = open && b === select ? 'Thu gọn' : 'Chọn tài khoản'
            }
            if (!open) {
              credit.remove()
              return
            }
            item.after(credit)
            renderCredit(credit, user, balance, walletPill, token)
            credit.scrollIntoView({ block: 'nearest' })
          })
          select.setAttribute('aria-expanded', 'false')
          item.append(title, balance, select)
          results.append(item)
        }
      } catch (error) {
        if (live(token) && requestNo === generation) resultMessage(msg, errorMessage(error), true)
      } finally {
        if (live(token) && requestNo === generation) go.disabled = false
      }
    }
    return load('')
  }

  function pricesTab(data, token) {
    const card = section('Giá bán từng gói', 'Giá gốc mới chỉ áp dụng cho đơn tạo sau khi lưu. Đơn cũ và cấu hình mã giảm giá giữ nguyên.')
    const missing = array(data?.unavailableGroups).filter(x => typeof x === 'string')
    if (missing.length) card.append(status('Chưa tải được: ' + missing.join(', ') + '. Bấm Làm mới để thử lại.'))
    const groups = new Map()
    const seen = new Set()
    const valid = (item) =>
      typeof item?.key === 'string' && item.key.length > 0 &&
      typeof item.label === 'string' && item.label.length > 0 &&
      Number.isSafeInteger(item.amount) && (item.amount === 0 || item.amount >= 2000) &&
      item.amount <= 100000000 &&
      (item.updatedAt === null || typeof item.updatedAt === 'string')
    for (const item of array(data?.items)) {
      if (!valid(item) || seen.has(item.key)) continue
      seen.add(item.key)
      const group = asText(item.group).trim() || 'Sản phẩm khác'
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push(item)
    }
    if (!groups.size) card.append(status('Chưa tải được giá bán từ hệ thống. Bấm Làm mới để thử lại.'))
    for (const [group, items] of groups) {
      card.append(el('h3', '', group))
      for (let item of items) {
        const row = el('form', 'ha-admin-rule')
        const locked = item.available === false || item.amount === 0 || data?.writeEnabled !== true
        const currentPrice = el('strong', '', money(item.amount))
        const amountInput = input('number', { min: '2000', max: '100000000', step: '1', inputmode: 'numeric', value: item.amount, required: '' })
        const save = restrict(button('Lưu giá', 'primary'))
        save.type = 'submit'
        if (locked || !ownerWrite(snapshot)) amountInput.disabled = save.disabled = true
        const msg = status(item.amount === 0 ? 'Gói miễn phí · Chỉ xem' : locked ? 'Gói này hiện chưa chỉnh được giá' : '')
        const displayed = el('div', 'ha-admin-field')
        displayed.append(el('span', '', 'Giá gốc hiện tại'), currentPrice)
        row.append(el('strong', '', item.label), displayed, field('Giá mới (đồng)', amountInput), save, msg)
        row.addEventListener('submit', (event) => {
          event.preventDefault()
          if (locked || !live(token)) return
          const amount = amountInput.valueAsNumber
          if (!Number.isSafeInteger(amount) || amount < 2000 || amount > 100000000) {
            resultMessage(msg, 'Nhập giá nguyên từ 2.000 đến 100.000.000 đồng', true)
            return
          }
          if (amount === item.amount) {
            resultMessage(msg, 'Giá chưa thay đổi')
            return
          }
          void perform(save, msg, async () => {
            if (!(await confirmAction(root, 'Xác nhận lưu giá bán',
              item.label + '\n' + money(item.amount) + ' → ' + money(amount) + '\nChỉ áp dụng cho đơn mới.', 'Lưu giá')) || !live(token)) return
            let saved
            try {
              saved = await request('admin_set_price', { key: item.key, amount, expectedUpdatedAt: item.updatedAt })
            } catch (error) {
              if (error?.code === 'price_conflict') {
                resultMessage(msg, 'Giá vừa thay đổi ở nơi khác. Bấm Làm mới trước khi lưu lại.', true)
                return
              }
              if (error?.code === 'invalid_price') {
                resultMessage(msg, 'Giá này không nằm trong mức cho phép của gói.', true)
                return
              }
              throw error
            }
            if (!live(token)) return
            if (!valid(saved?.item) || saved.item.key !== item.key || saved.item.amount !== amount) {
              resultMessage(msg, 'Chưa xác nhận được giá đã lưu. Bấm Làm mới để kiểm tra.', true)
              return
            }
            item = saved.item
            amountInput.value = String(item.amount)
            currentPrice.textContent = money(item.amount)
            resultMessage(msg, 'Đã lưu giá ' + money(item.amount))
          })
        })
        card.append(row)
      }
    }
    pane.append(card)
  }

  async function showCtv(token, feedback = '') {
    const msg = status('Đang tải cộng tác viên…')
    pane.replaceChildren(msg)
    const manage = (op, data = {}) => request('manage_ctv', { op, data })
    try {
      const { members, prices } = await manage('list')
      if (!live(token)) return
      const directory = section('Cộng tác viên', 'Tìm Ha Account theo email hoặc @tên đăng nhập. CTV dùng ví cá nhân. Bạn có thể cộng tiền hoặc khóa ví ở mục Người dùng.')
      const form = el('form', 'ha-admin-form')
      const query = input('search', { required: '', maxlength: 160, placeholder: 'Email hoặc @tên đăng nhập' })
      const search = button('Tìm tài khoản')
      search.type = 'submit'
      const results = el('div')
      const notice = status(feedback)
      form.append(field('Ha Account', query), search)
      directory.append(form, results, notice)
      function memberRow(user) {
        const enabled = members.some(m => m.user_id === user.user_id && m.enabled)
        const label = enabled ? 'Thu hồi quyền' : 'Cấp quyền CTV'
        const change = button(label, enabled ? 'secondary' : 'primary')
        change.disabled = !enabled && user.email_confirmed === false
        const who = user.email || user.username || user.user_id
        change.onclick = () => perform(change, notice, async () => {
          if (!await confirmAction(root, label, who + (enabled
            ? ' sẽ ngừng được đặt đơn giá sỉ. Ví và đơn cũ được giữ nguyên.'
            : ' sẽ được mua Locket Gold Mod theo giá CTV bằng ví cá nhân.'), label)) return
          if (!live(token)) return
          await manage('member', { user_id: user.user_id, enabled: !enabled })
          if (live(token)) await showCtv(token, (enabled ? 'Đã thu hồi quyền của ' : 'Đã cấp quyền CTV cho ') + who)
        })
        return [who, user.email_confirmed === false ? 'Chưa xác minh' : enabled ? 'Đang hoạt động' : 'Chưa có quyền', change]
      }
      form.onsubmit = event => {
        event.preventDefault()
        if (!query.value.trim()) return
        perform(search, notice, async () => {
          results.replaceChildren()
          const { users, total } = await request('admin_users', { query: query.value.trim(), page: 0 })
          if (!live(token)) return
          results.append(table(['Tài khoản', 'Trạng thái', 'Thao tác'], users.map(memberRow), 'Không tìm thấy tài khoản.'))
          resultMessage(notice, total > users.length ? 'Hiển thị 20 kết quả đầu tiên. Nhập email đầy đủ để tìm chính xác.' : '')
        })
      }
      const pricing = section('Giá sỉ Locket Gold Mod', 'Áp dụng cho tất cả CTV. Để trống rồi lưu để ngừng bán gói đó. Nếu giá lẻ thấp hơn giá sỉ, gói sẽ tự ẩn.')
      for (const [plan, label] of MOD_PLANS) {
        const { amount, retail } = prices[plan]
        const row = el('form', 'ha-admin-form')
        const value = input('number', { min: 2000, max: retail, value: amount ?? '', placeholder: 'Chưa mở bán', inputmode: 'numeric' })
        const save = button('Lưu giá')
        save.type = 'submit'
        const feedback = status(amount > retail ? 'Giá sỉ cao hơn giá lẻ. Đã ẩn gói.' : '')
        row.append(field(label + ' · Giá lẻ ' + money(retail), value), save)
        row.onsubmit = event => {
          event.preventDefault()
          const next = value.value === '' ? null : value.valueAsNumber
          if (amount === next) return resultMessage(feedback, 'Giá chưa thay đổi.')
          perform(save, feedback, async () => {
            const text = next === null ? 'Dừng bán ' + label + ' cho CTV' : label + ' · Giá CTV ' + money(next)
            if (!await confirmAction(root, 'Cập nhật giá sỉ', text, 'Xác nhận') || !live(token)) return
            await manage('price', { plan, previous: amount, amount: next })
            if (live(token)) await showCtv(token, 'Đã lưu. ' + text)
          })
        }
        pricing.append(row, feedback)
      }
      const stats = section('Doanh số theo CTV', 'Chỉ tính đơn giá sỉ đã kích hoạt thành công.')
      stats.append(table(['Tài khoản', 'Trạng thái', 'Số đơn', 'Doanh số', 'Thao tác'], members.map(m => {
        const [who, state, control] = memberRow(m)
        return [who, state, m.sales, money(m.total), control]
      }), 'Chưa có cộng tác viên.'))
      pane.replaceChildren(directory, stats, pricing)
    } catch (error) {
      if (live(token)) resultMessage(msg, errorMessage(error), true)
    }
  }

  async function showReferrals(token) {
    const card = section(
      'Thưởng giới thiệu · 1 tháng Locket Gold Mod',
      'Mỗi đợt cần 3 bạn mới kích hoạt, kể cả dùng thử. Kiểm tra đúng đợt và tài khoản Locket trước khi cấp thủ công 1 tháng Gold Mod. Mỗi đợt chỉ cấp một lần.'
    )
    const msg = status('Đang tải yêu cầu…')
    const list = el('div', 'ha-admin-directory')
    card.append(msg, list)
    pane.append(card)
    const states = {
      pending: 'Chờ duyệt', approved: 'Đã duyệt · Chờ cấp', delivered: 'Đã cấp', rejected: 'Đã từ chối'
    }
    const confirmations = {
      approve: 'Đã duyệt. Hãy cấp gói thủ công rồi đánh dấu đã cấp.',
      deliver: 'Đã xác nhận cấp 1 tháng Locket Gold Mod.',
      reject: 'Đã từ chối yêu cầu.'
    }
    const account = name => name ? '@' + asText(name).replace(/^@/, '') : '—'

    function detailsFor(item, reward) {
      const details = el('div', 'ha-admin-card ha-admin-user-detail')
      details.setAttribute('role', 'group')
      details.setAttribute('aria-label', reward)
      const rows = array(item.activations).map(friend => [
        account(friend.username), account(friend.handle), friend.kind === 'trial' ? 'Dùng thử' : 'Trả phí',
        date(friend.created_at), date(friend.activated_at)
      ])
      details.append(
        table(['Ha Account', 'Locket', 'Gói', 'Đăng ký', 'Kích hoạt'], rows, 'Chưa có lượt kích hoạt.'),
        el('p', 'ha-admin-muted', 'Khách sẽ thấy ghi chú. Không ghi thông tin của người được mời, mật khẩu hoặc link DNS.')
      )
      if (item.note) details.append(el('p', '', 'Ghi chú đợt ' + item.round + ' đã gửi · ' + item.note))
      if (item.status !== 'pending' && item.status !== 'approved') return details

      if (rows.length !== 3) {
        details.append(el('p', 'ha-admin-status is-error', 'Không còn đủ 3 lượt hợp lệ. Hãy kiểm tra lại trước khi cấp gói.'))
      }
      const note = input('text', { maxlength: 200, autocomplete: 'off', placeholder: 'Tối đa 200 ký tự' })
      const actions = el('div', 'ha-admin-actions')
      const feedback = status()
      const recipient = account(item.handle)
      function addAction(action, label, explanation) {
        const control = button(label, action === 'reject' ? 'secondary' : 'primary')
        control.onclick = () => perform(control, feedback, async () => {
          const text = note.value.trim()
          if ((action !== 'approve' && Array.from(text).length < 5) || text.length > 200) {
            resultMessage(feedback, errorMessage({ code: 'invalid_note' }), true)
            note.focus()
            return
          }
          const description = 'Người mời · ' + account(item.username) + '\n' + explanation +
            (text ? '\nGhi chú cho khách · ' + text : '')
          if (!await confirmAction(root, label + ' · ' + reward + '?', description, 'Xác nhận')) return
          if (!live(token)) return
          resultMessage(feedback, 'Đang lưu…')
          try {
            const data = await request('review_referrals', { claim: item.id, action, note: text || null })
            if (live(token)) render(data, reward + ' · ' + confirmations[action])
          } catch (error) {
            if (error.code !== 'conflict') throw error
            actions.replaceChildren()
            note.disabled = true
            resultMessage(feedback, 'Yêu cầu đã thay đổi. Bấm Làm mới để kiểm tra trước khi cấp gói.', true)
          }
        })
        actions.append(control)
      }
      addAction('reject', 'Từ chối', 'Khách sẽ nhận lý do từ chối trong ghi chú.')
      if (item.status === 'pending') {
        if (rows.length === 3)
          addAction('approve', 'Duyệt yêu cầu', 'Hệ thống chỉ ghi nhận đã duyệt. Bạn cần cấp 1 tháng Locket Gold Mod thủ công.')
      } else if (rows.length === 3) {
        addAction('deliver', 'Đánh dấu đã cấp', 'Chỉ xác nhận sau khi đã cấp đủ 1 tháng Locket Gold Mod cho ' + recipient + ' trong đợt ' + item.round + '. Thao tác này không tự cấp gói.')
      }
      details.append(el('strong', '', reward), field('Ghi chú cho khách đợt ' + item.round + ' · Cần 5–200 ký tự khi từ chối hoặc xác nhận đã cấp', note), feedback, actions)
      return details
    }

    function render(data, message) {
      if (!Array.isArray(data?.items) || data.items.some(item => !Number.isInteger(item.round) || item.round < 1))
        throw Error('invalid_referrals')
      list.replaceChildren()
      resultMessage(msg, message || (data.items.length ? 'Tối đa 100 yêu cầu, ưu tiên các yêu cầu chờ duyệt và chờ cấp.' : 'Chưa có yêu cầu nhận thưởng.'))
      for (const item of data.items) {
        const reward = 'Đợt ' + item.round + ' · Locket ' + account(item.handle)
        const row = el('article', 'ha-admin-user')
        row.setAttribute('aria-label', reward)
        const title = el('div')
        title.append(
          el('strong', '', reward),
          el('p', 'ha-admin-muted', 'Người mời · ' + account(item.username) + ' · ' + date(item.created_at))
        )
        const toggle = button('Xem lượt kích hoạt')
        toggle.setAttribute('aria-expanded', 'false')
        let details
        toggle.onclick = () => {
          if (writing) return
          const open = !details?.isConnected
          if (open) {
            details ??= detailsFor(item, reward)
            row.after(details)
          } else details.remove()
          toggle.setAttribute('aria-expanded', String(open))
          toggle.textContent = open ? 'Thu gọn' : 'Xem lượt kích hoạt'
        }
        const color = item.status === 'delivered' ? 'ok' : item.status === 'rejected' ? '' : 'wait'
        row.append(title, pill(states[item.status], color), toggle)
        list.append(row)
      }
    }
    try {
      const data = await request('review_referrals')
      if (live(token)) render(data)
    } catch (error) {
      if (live(token)) resultMessage(msg, errorMessage(error), true)
    }
  }
  function discountTab(data, token) {
    const card = section('Giảm giá theo gói', 'Gold và Mod trả phí dùng ưu đãi cao hơn giữa giảm theo gói và mã giảm giá. Không cộng dồn.')
    const enabled = data?.enabled === true
    card.append(
      pill(
        enabled ? 'Đang áp dụng khi thanh toán' : 'Bản nháp · Chưa áp dụng khi khách thanh toán',
        enabled ? 'ok' : 'wait'
      )
    )
    const rules = new Map(array(data?.rules).map((r) => [r.plan, r]))
    for (const [plan, label] of [...PLANS, ...MOD_PLANS]) {
      if (plan === 'gold-1' || plan === 'month') card.append(el('h3', '', plan === 'month' ? 'Locket Mod' : 'Locket Gold'))
      const rule = rules.get(plan)
      const row = el('form', 'ha-admin-rule')
      row.append(el('strong', '', label))
      const percent = input('number', {
        min: '0',
        max: '100',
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
          if (!Number.isInteger(rate) || rate < 0 || rate > 100 || (on && rate === 0)) {
            resultMessage(msg, 'Khi bật giảm giá, nhập mức từ 1% đến 100%', true)
            return
          }
          const description =
            label +
            ': ' +
            (on ? rate === 100 ? 'miễn phí cho mọi khách' : 'giảm ' + rate + '%' : 'tắt giảm giá') +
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
    const percent = input('number', { min: '1', max: '100', step: '1', required: '', inputmode: 'numeric' })
    const plan = choice(COUPON_PLANS)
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
          rate > 100 ||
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
          PLAN_NAMES.get(plan.value) +
          (rate === 100 ? ' · Khách trả 0đ' : '') +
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
        PLAN_NAMES.get(c.plan || '') || c.plan,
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

  const pages = [
    ['overview', 'Tổng quan', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
    [
      'users',
      'Người dùng',
      'M3 21v-2a6 6 0 0112 0v2M9 3a4 4 0 100 8 4 4 0 000-8M16 4a4 4 0 010 7M18 14q4 1 3 7'
    ],
    ['wallet', 'Ví số dư', 'M20 8H5a2 2 0 010-4h13v4M3 6v12q0 2 2 2h15V8M21 12h-5a2 2 0 000 4h5z'],
    ['orders', 'Đơn hàng', 'M5 7h14l2 14H3zM9 10V6a3 3 0 016 0v4'],
    ...(standalone ? [['prices', 'Giá bán', 'M4 7h16v12H4zM4 10h16M8 15h4']] : []),
    ['discounts', 'Ưu đãi', 'M3 3h9l10 10-9 9L3 12zM8 8h.1'],
    ['security', 'Bảo mật', 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 12l3 3 5-6']
  ]
  const orderViews = [
    ['orders', 'Tất cả'],
    ['paid', 'Đã trả'],
    ['unpaid', 'Chưa ghi nhận'],
    ['refunded', 'Đã hoàn'],
    ['trials', 'Dùng thử'],
    ['dns', 'DNS']
  ]
  const userViews = [['users', 'Tất cả tài khoản'], ['ctv', 'CTV']]
  const promoViews = [
    ['discounts', 'Giảm theo gói'],
    ['coupons', 'Mã ưu đãi'],
    ['referrals', 'Giới thiệu']
  ]
  async function route(dest) {
    if (ended || writing) return
    const token = ++turn
    if (dest === 'ctv' && !canManagePrivateData()) dest = 'users'
    if (dest === 'dns' && !canManagePrivateData()) dest = 'orders'
    if (dest === 'referrals' && !canManagePrivateData()) dest = 'discounts'
    current = dest
    const choices = [orderViews, promoViews, ...(canManagePrivateData() ? [userViews] : [])].find((group) => group.some(([id]) => id === dest))
    const parent = choices?.[0][0] ?? dest
    heading.textContent = pages.find(([id]) => id === parent)[1]
    resultMessage(refreshStatus, 'Cập nhật ' + date(loaded))
    for (const [id, b] of tabs) {
      b.setAttribute('aria-current', id === parent ? 'page' : 'false')
      if (id === parent && nav.scrollWidth > nav.clientWidth) b.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
    }
    filters.replaceChildren()
    for (const [id, label] of choices ?? []) {
      if ((id === 'dns' || id === 'referrals') && !canManagePrivateData()) continue
      const tab = button(label, 'quiet')
      tab.setAttribute('aria-pressed', String(id === dest))
      tab.onclick = () => route(id)
      filters.append(tab)
    }
    pane.replaceChildren()
    renderNotice()
    root.scrollTop = 0
    if (dest === 'overview') return showOverview()
    if (dest === 'ctv') return showCtv(token)
    if (dest === 'users') return showUsers(token)
    if (dest === 'security') return showSecurity()
    if (dest === 'wallet') return showWallet()
    if (dest === 'dns') return showDns(pane, token)
    if (dest === 'referrals') return showReferrals(token)
    if (dest === 'prices') {
      const pending = status('Đang tải giá bán…')
      pane.append(pending)
      try {
        const data = await request('admin_list_prices', {})
        if (!live(token)) return
        pane.replaceChildren()
        pricesTab(data, token)
      } catch (error) {
        if (live(token)) resultMessage(pending, errorMessage(error), true)
      }
      return
    }
    if (parent === 'orders') {
      const rows = recentOrders().filter((o) => {
        if (dest === 'orders') return true
        if (o.plan === 'trial') return dest === 'trials'
        if (refunded(o)) return dest === 'refunded'
        return dest === (paid(o) ? 'paid' : 'unpaid')
      })
      const orders = section(
        dest === 'trials' ? 'Dùng thử 3 ngày' : 'Danh sách đơn hàng',
        dest === 'trials' ? 'Tối đa 30 đơn dùng thử gần nhất' : 'Tối đa 30 đơn gần nhất mỗi loại · Gold, Mod trả phí và dùng thử'
      )
      const query = input('search', { placeholder: 'Mã đơn, @Locket hoặc Ha Account' })
      const list = el('div', 'ha-order-list')
      const count = status()
      query.oninput = () => {
        const q = query.value.trim().toLowerCase()
        const matches = rows.filter((o) =>
          [o.order_code, o.ha_account, o.locket_handle && '@' + o.locket_handle]
            .some((v) => asText(v).toLowerCase().includes(q))
        )
        count.textContent = matches.length + ' đơn'
        list.replaceChildren(orderTable(matches))
      }
      query.oninput()
      orders.append(field('Tìm đơn hàng', query), count, list)
      pane.append(orders)
      if (ownerWrite(snapshot) && rows.some(o => o.plan === 'trial' && !o.locket_handle)) {
        legacyHandles ??= request('admin_mod_history', { trialHandles: true }).catch(() => null)
        const history = await legacyHandles
        if (!live(token) || !history?.handles) return
        for (const trial of array(snapshot.trials)) {
          const handle = history.handles[trial.order_code]
          if (!trial.locket_handle && typeof handle === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(handle))
            trial.locket_handle = handle
        }
        query.oninput()
      }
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
  for (const [tab, label, path] of pages) {
    const b = button(label, 'tab')
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('aria-hidden', 'true')
    const line = document.createElementNS(icon.namespaceURI, 'path')
    line.setAttribute('d', path)
    icon.append(line)
    b.prepend(icon)
    tabs.set(tab, b)
    nav.append(b)
    b.onclick = () => route(tab)
  }
  const initial = standalone && new URLSearchParams(location.search).get('view')
  const direct = (standalone && ['prices', 'referrals', 'ctv'].includes(initial)) || initial === 'users' || orderViews.some(([id]) => id === initial)
  await route(initial === 'mod-test' ? 'security' : direct ? initial : 'overview')
  heading.focus({ preventScroll: true })
  return { close: () => close(false) }
}
