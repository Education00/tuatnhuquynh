import { goldActivation } from '../ziokatz.js?v=ordersui1'
import { dnsLinks, zioInstallUrl } from '../payment/dns-links.js?v=ordersui1'
import { paymentPlans } from '../payment/mod-plans.js'
import { money, date } from '../format.js'
import { validPaymentUrl } from '../payment/payment-links.js'
import { $, client, unwrap } from './client.js'

const node = (tag, text) => Object.assign(document.createElement(tag), { textContent: text })
const expired = (row) => row.expires_at && Date.parse(row.expires_at) <= Date.now()
const modRefundReason = 'Lý do hoàn tiền: Kích hoạt thất bại'

function activityEntry(row) {
  const entry = document.createElement('article')
  entry.className = 'wallet-entry'
  if (row.kind === 'refund') {
    const target = row.id?.startsWith('g') ? 'Locket Gold'
      : row.id?.startsWith('x') ? 'ứng dụng và DNS'
      : 'Locket Mod'
    entry.append(
      node('strong', '+' + money(row.amount) + ' · Hoàn tiền ' + target),
      node('small', '#' + row.order_code + ' · ' + date(row.created_at)),
      node('span', modRefundReason)
    )
    return entry
  }
  const title =
    row.kind === 'debit'
      ? (row.id.startsWith('z') ? 'Thanh toán ứng dụng và DNS' : row.id.startsWith('m') ? 'Thanh toán Locket Mod' : 'Thanh toán Locket Gold')
      : row.kind === 'credit'
        ? 'Cộng tiền vào ví'
        : row.paid_at
          ? 'Nạp tiền thành công'
          : expired(row)
            ? 'Yêu cầu nạp đã đóng'
            : 'Chờ thanh toán'
  const sign = row.kind === 'debit' ? '−' : row.paid_at ? '+' : ''
  entry.append(
    node('strong', sign + money(row.amount) + ' · ' + title),
    node('small', (row.order_code ? '#' + row.order_code + ' · ' : '') + date(row.created_at))
  )
  const url = validPaymentUrl(row.checkout_url) ? row.checkout_url : null
  if (!row.paid_at && !expired(row) && url) entry.append(Object.assign(node('a', 'Mở mã QR'), { href: url }))
  return entry
}

function appendDns(entry, row, { zio = false } = {}) {
  const install = zio ? zioInstallUrl(row.dns_install_url) : dnsLinks(row).install
  const guide = zio ? (!install ? row.dns_guide_url : null) : dnsLinks(row).guide
  if (!install && !guide) return
  const url = install || guide
  const label = install ? 'Cài DNS nhanh' : zio ? 'Cấu hình DoH' : 'Hướng dẫn cài DNS'
  const field = Object.assign(document.createElement('input'), {
    type: 'url', value: url, readOnly: true, spellcheck: false, autocomplete: 'off'
  })
  field.setAttribute('aria-label', label)
  field.onclick = () => field.select()
  const copy = node('button', 'Sao chép')
  copy.type = 'button'
  const notice = node('small', '')
  notice.setAttribute('role', 'status')
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(url)
      notice.textContent = 'Đã sao chép liên kết DNS.'
    } catch {
      field.focus()
      field.select()
      notice.textContent = 'Nhấn giữ liên kết rồi chọn Sao chép.'
    }
  }
  const group = document.createElement('div')
  group.className = 'order-dns'
  if (install || !zio) {
    const open = Object.assign(node('a', label), {
      href: url, rel: 'noopener noreferrer', target: '_blank', className: 'dns-install-btn'
    })
    group.append(open)
  } else {
    group.append(node('small', label))
  }
  group.append(field, copy, notice)
  entry.append(group)
}

function zioOrderEntry(entry, row) {
  const stateLabels = {
    ready: 'Đã hoàn tất',
    refunded: 'Đã hoàn tiền vào ví Ha Account',
    queued: 'Đang chờ xử lý',
    pending: 'Đang kích hoạt',
    sending: 'Đang gửi yêu cầu',
    review: 'Cần đối soát',
    closed: row.zio_method === 'free' ? 'Đã hủy đơn 0đ · Kích hoạt thất bại' : 'Đã đóng',
    unpaid: expired(row) ? 'Đã hết hạn' : 'Chờ thanh toán'
  }
  const methodLabels = { wallet: 'Số dư ví', qr: 'Chuyển khoản QR', free: 'Miễn phí' }
  const title = row.zio_title || (row.zio_kind === 'shop' ? 'Gian hàng số' : 'Gói DNS')
  const status = stateLabels[row.zio_state] || 'Đang kiểm tra'
  const summary = row.zio_state === 'closed' && row.zio_method === 'free'
    ? status
    : money(row.amount) + ' · ' + status
  entry.append(
    node('strong', title),
    node('small', '#' + row.order_code + ' · ' + date(row.created_at)),
    node('span', summary)
  )
  if (row.zio_method && methodLabels[row.zio_method]) {
    entry.append(node('small', methodLabels[row.zio_method] + (row.zio_discount ? ' · Đã giảm ' + money(row.zio_discount) : '')))
  }
  if (row.zio_state === 'refunded') {
    entry.append(node('span', modRefundReason))
    return entry
  }
  if (row.zio_state === 'review') {
    entry.append(Object.assign(node('a', 'Hỗ trợ qua Zalo'), { href: 'https://zalo.me/0369587039', rel: 'noopener noreferrer', target: '_blank' }))
    return entry
  }
  if (row.zio_kind === 'dns' && row.zio_state === 'ready') {
    appendDns(entry, row, { zio: true })
  }
  if (row.zio_kind === 'shop' && row.zio_state === 'ready') {
    for (const item of row.shop_items || []) entry.append(node('span', item))
  }
  return entry
}

function orderEntry(row) {
  const entry = document.createElement('article')
  entry.className = 'wallet-entry'
  if (row.zio_kind) return zioOrderEntry(entry, row)
  const gold = row.plan.startsWith('gold-')
  const plan = gold
    ? 'Locket Gold · ' + row.plan.slice(5) + ' tháng'
    : paymentPlans.get(row.plan)?.[0] ?? 'Locket Mod'
  if (row.plan === 'trial') {
    const label = expired(row) ? 'Miễn phí · Đã hết hạn ' : 'Miễn phí · Hết hạn '
    entry.append(node('strong', plan), node('small', label + date(row.expires_at)))
    if (!expired(row)) appendDns(entry, row)
    return entry
  }
  const refunded = row.mod_state === 'refunded' || row.zio_state === 'refunded'
  const status = refunded ? 'Đã hoàn tiền vào ví Ha Account' :
    row.paid_at ? 'Đã thanh toán' : expired(row) ? 'Đã hết hạn' : 'Chờ thanh toán'
  entry.append(
    node('strong', row.locket_handle ? plan + ' · @' + row.locket_handle : plan),
    node('small', '#' + row.order_code + ' · ' + date(row.created_at)),
    node('span', money(row.amount) + ' · ' + status)
  )
  if (gold && row.zio_state === 'closed') {
    entry.lastChild.textContent = 'Đã hủy đơn 0đ · Kích hoạt thất bại'
    return entry
  }
  if (refunded) {
    entry.append(node('span', modRefundReason))
    return entry
  }
  if (row.granted_months === 1 && !['gold-1', 'month'].includes(row.plan)) {
    entry.append(node('small', 'Đợt 1: đã cấp 1 tháng · Shop sẽ gia hạn đủ thời hạn theo gói đã mua.'))
  }
  if (!row.paid_at && row.checkout_token) {
    const link = node('a', expired(row) ? 'Kiểm tra giao dịch' : 'Tiếp tục thanh toán')
    link.href = 'https://payment.huuanh.shop/' + (gold ? 'gold-payment.html#' : 'o/') + row.checkout_token
    entry.append(link)
  }
  if (gold && row.paid_at) goldActivation(entry, row.order_code)
  if (!gold && row.paid_at) appendDns(entry, row)
  return entry
}

function mergeOrders(orders, trials) {
  const activeTrials = trials.filter((t) => !expired(t))
  const expiredTrials = trials.filter((t) => expired(t))
  const combined = [...orders, ...expiredTrials]
  combined.sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))
  return [...activeTrials, ...combined]
}

function pagedHistory(state, kind, request, render, empty) {
  const list = $('#' + kind + '-history'),
    more = $('#' + kind + '-more'),
    refresh = $('#' + kind + '-refresh')
  const notice = $('#' + kind + '-status')
  let last,
    version = 0
  async function load(append = false) {
    const owner = state.user?.id
    if (!owner) return
    const id = ++version
    const current = () => state.user?.id === owner && id === version
    if (!append) {
      list.replaceChildren()
      more.hidden = true
      last = null
    }
    more.disabled = refresh.disabled = true
    notice.textContent = 'Đang tải…'
    try {
      const { items, pinned = [] } = await request(last)
      if (!current()) return
      const rows = items.slice(0, 20)
      const display = kind === 'orders' ? mergeOrders(rows, append ? [] : pinned) : [...pinned, ...rows]
      list.append(...display.map(render))
      last = rows.at(-1)
      notice.textContent = !append && !rows.length && !pinned.length ? empty : ''
      more.hidden = items.length <= 20
    } catch {
      if (current()) notice.textContent = 'Chưa tải được lịch sử. Vui lòng thử lại.'
    } finally {
      if (id === version) more.disabled = refresh.disabled = false
    }
  }
  more.onclick = () => load(true)
  refresh.onclick = () => load()
  return load
}

export function setupOrders(state) {
  return pagedHistory(
    state,
    'orders',
    async (last) => {
      const { orders, trials } = unwrap(await client.rpc('my_order_history', {
        before_code: last?.order_code ?? null
      }))
      return { items: orders, pinned: trials }
    },
    orderEntry,
    'Bạn chưa có đơn hàng nào.'
  )
}

export function setupWallet(state, walletReturn) {
  const message = $('#wallet-message')
  let version = 0
  async function balance() {
    const owner = state.user?.id,
      id = ++version
    let label
    try {
      label = money(unwrap(await client.rpc('my_wallet_balance')))
    } catch {
      label = 'Chưa tải được'
    }
    if (id === version && state.user?.id === owner) {
      document.querySelectorAll('[data-wallet-balance]').forEach((el) => {
        el.textContent = label
      })
    }
  }
  const load = pagedHistory(
    state,
    'wallet',
    async (last) => {
      const read = async () =>
        unwrap(
          await client.rpc('my_wallet_activity', {
            before_time: last?.created_at ?? null,
            before_id: last?.id ?? null
          })
        )
      if (last) return { items: await read() }
      let rows = await read()
      const pending = rows.filter(
        (row) => row.kind === 'topup' && !row.paid_at && row.checkout_url && !expired(row)
      )
      const codes = new Set(pending.map((row) => row.order_code))
      if (walletReturn && /^\d+$/.test(walletReturn)) codes.add(Number(walletReturn))
      if (codes.size) {
        const results = await Promise.allSettled(
          [...codes].map(async (code) =>
            unwrap(await client.functions.invoke('customer-wallet', { body: { action: 'refresh', code } }))
          )
        )
        message.textContent = results.some((r) => r.status === 'rejected')
          ? 'Một số giao dịch chưa được đối soát. Hãy kiểm tra lại trước khi chuyển tiền.'
          : ''
        rows = await read()
      }
      return { items: rows }
    },
    activityEntry,
    'Bạn chưa có giao dịch nào.'
  )
  async function update(full = true) {
    if (full) await load()
    await balance()
  }
  $('#wallet-refresh').onclick = () => update()
  $('#wallet-form').onsubmit = async (event) => {
    event.preventDefault()
    const button = event.currentTarget.querySelector('button')
    const owner = state.user?.id
    if (button.disabled || !owner) return
    button.disabled = true
    message.textContent = 'Đang tạo yêu cầu nạp tiền…'
    try {
      const { data, error } = await client.functions.invoke('customer-wallet', {
        body: { action: 'create', amount: Number($('#wallet-amount').value) }
      })
      if (state.user?.id !== owner) return
      const url = validPaymentUrl(data?.url) ? data.url : null
      if (error || !url) throw error
      location.assign(url)
    } catch (error) {
      if (state.user?.id !== owner) return
      const status = error?.context?.status
      message.textContent =
        status === 429
          ? 'Đã đạt giới hạn yêu cầu. Hãy dùng mã đang chờ hoặc thử lại sau.'
          : status === 403
            ? 'Ví đang tạm khóa. Vui lòng liên hệ hỗ trợ.'
            : 'Chưa mở được mã QR. Vui lòng thử lại.'
    } finally {
      button.disabled = false
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.stage === 'profile' && document.body.dataset.dashboardView === 'wallet')
      update()
  })
  return update
}
