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
  brand.append(el('span', '', 'HA'), 'Hữu Anh')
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
  async function verifiedRefresh() {
    const result = await request('admin_snapshot', {})
    if (!Array.isArray(result?.orders) || !Array.isArray(result?.topups))
      throw new Error('admin_snapshot_failed')
    snapshot = result
    loaded = new Date()
  }
  const live = (token) => !ended && token === turn
  function renderNotice() {
    notice.replaceChildren()
    // This notice is mounted only after the owner endpoint has authorized the snapshot.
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
  const paid = (o) => Boolean(o.wallet_paid_at || o.paid_at)
  const sum = (rows) => rows.reduce((total, o) => total + Number(o.amount), 0)
  function orderTable(rows) {
    return table(
      ['Mã đơn', 'Gói', 'Tổng tiền', 'Thanh toán', 'Tạo lúc'],
      rows.map((o) => [
        o.order_code,
        PLAN_NAMES.get(o.plan) || o.plan,
        money(o.amount),
        o.wallet_paid_at
          ? pill('Bằng ví', 'ok')
          : o.paid_at
            ? pill('Đã trả', 'ok')
            : pill('Chưa ghi nhận', 'wait'),
        date(o.created_at)
      ]),
      'Chưa có đơn Gold phù hợp'
    )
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
      ['Nạp ví thành công', money(sum(deposits)), 'wallet']
    ]) {
      const item = button('', 'metric')
      item.append(el('span', '', label), el('strong', '', value))
      item.onclick = () => route(dest)
      metrics.append(item)
    }
    pane.append(
      el('p', 'ha-admin-muted', 'Tính trên tối đa 30 đơn Gold và 30 lượt nạp ví gần nhất.'),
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
    const latest = section('Đơn Gold mới nhất')
    const all = button('Xem đơn hàng →')
    all.onclick = () => route('orders')
    latest.append(orderTable(orders.slice(0, 5)), all)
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
          table(['Gói', 'Giá thử', 'Giá trên trang thanh toán', 'Đối chiếu'], rows),
          el('p', 'ha-admin-muted', info.paymentConfigured === true
            ? 'Đã có cấu hình payOS. Chưa thử thu tiền.'
            : 'Chưa xác nhận đủ cấu hình payOS.'),
          el('strong', '', 'Chưa bật giao đơn tự động. Không chuyển tiền để thử.')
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

  function locketCard() {
    const card = section('LOCKETMXH1S · API v1', 'Thao tác trực tiếp trên tài khoản đại lý. Đơn ở đây không tự cập nhật thanh toán của cửa hàng.')
    const operations = [
      ['health', 'Kiểm tra dịch vụ'], ['me', 'Tài khoản đại lý'], ['balance', 'Số dư'],
      ['plans', 'Bảng giá'], ['lookup', 'Tra cứu Locket', 'q'],
      ['voucher', 'Kiểm tra mã giảm giá', 'plan_code voucher_code'],
      ['list', 'Danh sách đơn', 'q? status? sort? page? limit?'],
      ['order', 'Chi tiết đơn', 'orderCode'], ['status', 'Trạng thái VIP', 'uid'],
      ['create', 'Kích hoạt gói', 'locket_uid plan_code voucher_code? note? requestId'],
      ['renew', 'Gia hạn gói', 'orderCode plan_code? voucher_code? note? requestId'],
      ['profile', 'Hồ sơ DNS', 'orderCode'], ['install', 'Trang cài đặt', 'orderCode'],
      ['mobileconfig', 'Tải cấu hình', 'orderCode'], ['free', 'Cấu hình miễn phí'],
      ['banks', 'Ngân hàng'], ['deposits', 'Lịch sử nạp tiền'],
      ['invoice', 'Tạo hóa đơn VietQR', 'locket_uid plan_code voucher_code? bank_id?'],
      ['invoiceDetail', 'Tra cứu hóa đơn', 'invoiceCode']
    ]
    const labels = {
      q: 'Từ khóa', plan_code: 'Mã gói', voucher_code: 'Mã giảm giá', orderCode: 'Mã đơn',
      uid: 'UID', locket_uid: 'UID, tên hoặc liên kết Locket', note: 'Ghi chú', bank_id: 'ID ngân hàng',
      invoiceCode: 'Mã hóa đơn', page: 'Trang', limit: 'Số dòng (1–50)', status: 'Trạng thái',
      sort: 'Sắp xếp', requestId: 'Mã yêu cầu duy nhất (dùng lại khi thử lại cùng đơn)'
    }
    const select = choice(operations)
    const form = el('form')
    const msg = status()
    const output = el('pre')
    output.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:24rem;overflow:auto'
    const run = button('Thực hiện')
    run.type = 'submit'
    card.append(field('Chức năng', select), form, msg, output)
    function render() {
      form.replaceChildren()
      output.replaceChildren()
      msg.textContent = ''
      const [, , spec = ''] = operations[select.selectedIndex]
      for (const item of spec.split(' ').filter(Boolean)) {
        const name = item.replace('?', '')
        const node = input('text', { name, maxlength: 1024, autocomplete: 'off' })
        node.required = !item.endsWith('?')
        if (name === 'requestId') node.value = idempotencyId()
        form.append(field(labels[name] + (node.required ? ' *' : ''), node))
      }
      form.append(run)
    }
    select.onchange = render
    render()
    form.onsubmit = (event) => {
      event.preventDefault()
      perform(run, msg, async () => {
        const operation = select.value
        const { requestId, ...fields } = Object.fromEntries(new FormData(form))
        const changes = ['create', 'renew', 'invoice'].includes(operation)
        select.disabled = true
        try {
          if (changes && !(await confirmAction(root, operations[select.selectedIndex][1],
            (requestId ? 'Thao tác có thể trừ số dư đại lý. ' : '') +
            'Kiểm tra thông tin trước khi gửi.\n' + Object.entries(fields).filter(([, v]) => v)
              .map(([k, v]) => labels[k] + ': ' + v).join('\n'), 'Xác nhận'))) return
          if (!card.isConnected || ended) return
          output.replaceChildren()
          msg.textContent = 'Đang gửi yêu cầu…'
          const data = await request('admin_locket', { operation, fields, requestId })
          if (data.issue) {
            msg.textContent = data.issue === 'missing_key' ? 'Chưa cấu hình khóa LOCKETMXH1S.' :
              'Chưa xác nhận được kết quả. ' + (data.status ? 'HTTP ' + data.status + '. ' : '') +
              (changes ? 'Kiểm tra lịch sử trước khi thử lại.' : 'Kiểm tra thông tin và kết nối.')
            return
          }
          msg.textContent = 'Đã nhận kết quả.'
          if (data.link) {
            const a = el('a', '', 'Mở trên LOCKETMXH1S')
            a.href = data.link
            a.target = '_blank'
            a.rel = 'noopener noreferrer'
            output.append(a)
          } else output.textContent = JSON.stringify(data.result, null, 2)
          if (requestId) form.elements.namedItem('requestId').value = idempotencyId()
        } finally {
          select.disabled = false
        }
      })
    }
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
      pane.append(modTestCard(), modConnectionCard(), locketCard())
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

  const pages = [
    ['overview', 'Tổng quan', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
    [
      'users',
      'Người dùng',
      'M3 21v-2a6 6 0 0112 0v2M9 3a4 4 0 100 8 4 4 0 000-8M16 4a4 4 0 010 7M18 14q4 1 3 7'
    ],
    ['wallet', 'Ví số dư', 'M20 8H5a2 2 0 010-4h13v4M3 6v12q0 2 2 2h15V8M21 12h-5a2 2 0 000 4h5z'],
    ['orders', 'Đơn hàng', 'M5 7h14l2 14H3zM9 10V6a3 3 0 016 0v4'],
    ['discounts', 'Ưu đãi', 'M3 3h9l10 10-9 9L3 12zM8 8h.1'],
    ['security', 'Bảo mật', 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 12l3 3 5-6']
  ]
  const orderViews = [
    ['orders', 'Tất cả'],
    ['paid', 'Đã trả'],
    ['unpaid', 'Chưa ghi nhận']
  ]
  const promoViews = [
    ['discounts', 'Giảm theo gói'],
    ['coupons', 'Mã ưu đãi']
  ]
  async function route(dest) {
    if (ended || writing) return
    const token = ++turn
    current = dest
    const choices = [orderViews, promoViews].find((group) => group.some(([id]) => id === dest))
    const parent = choices?.[0][0] ?? dest
    heading.textContent = pages.find(([id]) => id === parent)[1]
    resultMessage(refreshStatus, 'Cập nhật ' + date(loaded))
    for (const [id, b] of tabs) b.setAttribute('aria-current', id === parent ? 'page' : 'false')
    filters.replaceChildren()
    for (const [id, label] of choices ?? []) {
      const tab = button(label, 'quiet')
      tab.setAttribute('aria-pressed', String(id === dest))
      tab.onclick = () => route(id)
      filters.append(tab)
    }
    pane.replaceChildren()
    renderNotice()
    root.scrollTop = 0
    if (dest === 'overview') return showOverview()
    if (dest === 'users') return showUsers(token)
    if (dest === 'security') return showSecurity()
    if (dest === 'wallet') return showWallet()
    if (parent === 'orders') {
      const orders = section('Đơn Gold', 'Lọc trong 30 đơn gần nhất')
      const query = input('search', { placeholder: 'Nhập mã đơn' })
      const list = el('div', 'ha-order-list')
      const rows = snapshot.orders.filter((o) => dest === 'orders' || paid(o) === (dest === 'paid'))
      query.oninput = () =>
        list.replaceChildren(
          orderTable(rows.filter((o) => String(o.order_code).includes(query.value.trim())))
        )
      query.oninput()
      orders.append(field('Tìm theo mã', query), list)
      pane.append(orders)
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
  const testMod = standalone && new URLSearchParams(location.search).get('view') === 'mod-test'
  await route(testMod ? 'security' : 'overview')
  heading.focus({ preventScroll: true })
  return { close: () => close(false) }
}
