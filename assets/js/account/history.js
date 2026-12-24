import { goldActivation, productHistory } from '../ziokatz.js?v=ziorefund1'
import { dnsLinks } from '../payment/dns-links.js?v=dnsfix1'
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
    entry.append(
      node('strong', '+' + money(row.amount) + (row.id?.startsWith('g') ? ' · Hoàn tiền Locket Gold' : ' · Hoàn tiền Locket Mod')),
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

function appendDns(entry, row) {
  const { install, guide } = dnsLinks(row)
  if (!install && !guide) return
  const url = install || guide
  const label = install ? 'Link cài DNS' : 'Link hướng dẫn cài DNS'
  const open = Object.assign(node('a', label + ' (mở bằng Safari)'), {
    href: url, rel: 'noopener noreferrer', target: '_blank'
  })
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
  group.append(open, field, copy, notice)
  entry.append(group)
}

function orderEntry(row) {
  const entry = document.createElement('article')
  entry.className = 'wallet-entry'
  const gold = row.plan.startsWith('gold-')
  const plan = gold
    ? 'Locket Gold · ' + row.plan.slice(5) + ' tháng'
    : paymentPlans.get(row.plan)?.[0] ?? 'Locket Mod'
  if (row.plan === 'trial') {
    entry.append(node('strong', plan), node('small', 'Miễn phí · Hết hạn ' + date(row.expires_at)))
    if (!expired(row)) appendDns(entry, row)
    return entry
  }
  const refunded = row.mod_state === 'refunded' || row.zio_state === 'refunded'
  const status = refunded ? 'Đã hoàn tiền vào ví Ha Account' :
    row.paid_at ? 'Đã thanh toán' : expired(row) ? 'Đã hết hạn' : 'Chờ thanh toán'
  const link = node(
    'a',
    row.paid_at ? 'Xem biên nhận' : expired(row) ? 'Kiểm tra giao dịch' : 'Tiếp tục thanh toán'
  )
  link.href = 'https://payment.huuanh.shop/' + (gold ? 'gold-payment.html#' : 'o/') + row.checkout_token
  entry.append(
    node('strong', row.locket_handle ? plan + ' · @' + row.locket_handle : plan),
    node('small', '#' + row.order_code + ' · ' + date(row.created_at)),
    node('span', money(row.amount) + ' · ' + status)
  )
  if (gold && row.zio_state === 'closed') {
    entry.lastChild.textContent = 'Đã hủy đơn 0đ · Kích hoạt thất bại'
    entry.append(link)
    return entry
  }
  if (refunded) {
    entry.append(node('span', modRefundReason), link)
    return entry
  }
  entry.append(link)
  if (gold && row.paid_at) goldActivation(entry,row.order_code)
  if (!gold && row.paid_at) appendDns(entry, row)
  return entry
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
      if (!append && kind === 'orders') list.append(productHistory())
      list.append(...pinned.map(render), ...rows.map(render))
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
    'Bạn chưa có đơn Locket nào.'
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
