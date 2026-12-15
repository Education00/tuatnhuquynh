import { paymentPlans } from '../payment/mod-plans.js'
import { money, date } from '../format.js'
import { validPaymentUrl } from '../payment/payment-links.js'
import { $, client, unwrap } from './client.js'

const node = (tag, text) => Object.assign(document.createElement(tag), { textContent: text })
const expired = (row) => row.expires_at && Date.parse(row.expires_at) <= Date.now()

function activityEntry(row) {
  const entry = document.createElement('article')
  entry.className = 'wallet-entry'
  const title =
    row.kind === 'debit'
      ? (row.id.startsWith('m') ? 'Thanh toán Locket Mod' : 'Thanh toán Locket Gold')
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

function ratingForm(row) {
  const form = document.createElement('form')
  form.className = 'order-rating'
  const stars = document.createElement('select')
  stars.setAttribute('aria-label', 'Số sao cho đơn ' + row.order_code)
  stars.required = true
  stars.add(new Option('Chọn số sao', ''))
  for (let i = 5; i >= 1; i--) stars.add(new Option(i + ' sao', String(i)))
  stars.value = String(row.stars || '')
  const button = node('button', row.stars ? 'Cập nhật' : 'Đánh giá')
  const message = node('small', '')
  message.setAttribute('role', 'status')
  form.append(stars, button, message)
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (button.disabled) return
    button.disabled = true
    try {
      unwrap(await client.rpc('rate_order', { p_code: row.order_code, p_stars: Number(stars.value) }))
      button.textContent = 'Cập nhật'
      message.textContent = 'Đã lưu đánh giá.'
    } catch {
      message.textContent = 'Chưa lưu được. Vui lòng thử lại.'
    } finally {
      button.disabled = false
    }
  }
  return form
}

function orderEntry(row) {
  const entry = document.createElement('article')
  entry.className = 'wallet-entry'
  const gold = row.plan.startsWith('gold-')
  const plan = gold
    ? 'Locket Gold · ' + row.plan.slice(5) + ' tháng'
    : paymentPlans.get(row.plan)?.[0] ?? 'Locket Mod'
  const status = row.paid_at ? 'Đã thanh toán' : expired(row) ? 'Đã hết hạn' : 'Chờ thanh toán'
  const link = node(
    'a',
    row.paid_at ? 'Xem biên nhận' : expired(row) ? 'Kiểm tra giao dịch' : 'Tiếp tục thanh toán'
  )
  link.href = 'https://payment.huuanh.shop/' + (gold ? 'gold-payment.html#' : 'o/') + row.checkout_token
  entry.append(
    node('strong', plan),
    node('small', '#' + row.order_code + ' · ' + date(row.created_at)),
    node('span', money(row.amount) + ' · ' + status),
    link
  )
  if (row.paid_at) entry.append(ratingForm(row))
  return entry
}

// The extra row is only a next-page indicator. Append after a complete response.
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
      const result = await request(last)
      if (!current()) return
      const rows = result.slice(0, 20)
      list.append(...rows.map(render))
      last = rows.at(-1)
      notice.textContent = !append && !rows.length ? empty : ''
      more.hidden = result.length <= 20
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
    async (last) =>
      unwrap(
        await client.rpc('my_orders', {
          before_code: last?.order_code ?? null
        })
      ),
    orderEntry,
    'Bạn chưa có đơn hàng nào trong tài khoản này.'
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
      if (last) return read()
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
      return rows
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
