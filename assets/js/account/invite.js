import { date } from '../format.js'
import { $, client, unwrap } from './client.js'
import { bindInvite, deviceId } from './referral.js?v=invite2'

const claimTitles = {
  pending: 'Đang chờ shop duyệt',
  approved: 'Đã duyệt, chờ cấp gói',
  delivered: 'Đã tặng 2 tháng Locket Gold Mod',
  rejected: 'Yêu cầu đã bị từ chối'
}
const errors = {
  invalid_handle: 'Hãy nhập đúng tên người dùng Locket, không nhập link hồ sơ.',
  not_ready: 'Bạn chưa đủ 3 lượt mời hợp lệ. Hãy cập nhật lại tiến độ.',
  session: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  not_eligible: 'Tài khoản này chưa đủ điều kiện nhận thưởng. Hãy liên hệ shop qua Zalo nếu có sai sót.'
}

function claimRow(claim, index) {
  const row = document.createElement('li')
  row.className = 'invite-claim-row'
  row.dataset.round = claim.round
  row.dataset.status = claim.status
  const line = (tag, name, text) => {
    const el = document.createElement(tag)
    el.className = 'invite-' + name
    if (index === 0) el.id = el.className
    el.textContent = text
    row.append(el)
  }
  line('small', 'round', 'Lần ' + claim.round + ' · ' + date(claim.created_at))
  line('strong', 'status-title', claimTitles[claim.status] || 'Đã gửi yêu cầu')
  line('p', 'recipient', 'Tài khoản nhận thưởng @' + claim.handle.replace(/^@/, ''))
  line('p', 'note', claim.note || '')
  line('p', 'reference', 'Mã yêu cầu ' + claim.id)
  return row
}

export function setupInvite(state) {
  const refresh = $('#invite-refresh')
  const link = $('#invite-link')
  const code = $('#invite-code')
  const share = $('#invite-share')
  const copyMessage = $('#invite-copy-message')
  const form = $('#invite-claim')
  const handle = $('#invite-handle')
  const submit = form.querySelector('button')
  const message = $('#invite-message')
  const claimMessage = $('#invite-claim-message')
  const waiting = $('#invite-waiting')
  const meter = [...$('#invite-meter').children]
  let version = 0
  let batch = null

  function reset() {
    version++
    batch = null
    link.value = handle.value = code.textContent = ''
    message.textContent = copyMessage.textContent = claimMessage.textContent = ''
    $('#invite-progress').textContent = '–/3'
    meter.forEach(el => el.classList.remove('filled'))
    waiting.hidden = $('#invite-counts').hidden = true
    waiting.textContent = $('#invite-available').textContent = $('#invite-total').textContent = ''
    $('#invite-share-box').hidden = form.hidden = $('#invite-claim-status').hidden = true
    $('#invite-reward').textContent = ''
    $('#invite-history').replaceChildren()
    refresh.disabled = submit.disabled = handle.disabled = false
  }

  function render(data) {
    const { progress, available, total, goal, claims } = data
    if (!data.code || !data.invite_code || !Number.isInteger(available) ||
        goal !== meter.length || progress !== Math.min(available, goal) || !Array.isArray(claims)) {
      throw new Error('Invalid rewards')
    }
    const rows = claims.map(claimRow)
    $('#invite-progress').textContent = progress + '/' + goal
    meter.forEach((el, index) => el.classList.toggle('filled', index < progress))
    $('#invite-counts').hidden = false
    $('#invite-total').textContent = total
    $('#invite-available').textContent = available
    waiting.hidden = !data.waiting
    waiting.textContent = data.waiting + ' bạn đã đăng ký nhưng chưa có lượt kích hoạt hợp lệ.'
    code.textContent = data.invite_code
    link.value = 'https://huuanh.shop/tai-khoan/?mode=signup&ref=' + encodeURIComponent(data.code)
    share.hidden = typeof navigator.share !== 'function'
    $('#invite-share-box').hidden = false

    if (batch !== data.batch) handle.value = ''
    batch = data.batch
    form.hidden = available < goal || !batch
    $('#invite-reward').textContent = 'Bạn có thể nhận ' + Math.floor(available / goal) + ' phần thưởng'
    $('#invite-claim-status').hidden = !rows.length
    $('#invite-history').replaceChildren(...rows)
  }

  async function rewards(username, token) {
    return unwrap(await client.rpc('referral_rewards', {
      p_device: deviceId(), p_handle: username, p_batch: token
    }).abortSignal(AbortSignal.timeout(12000)))
  }

  async function load(username = null) {
    const owner = state.user?.id
    if (!owner || refresh.disabled || $('[data-view="invite"]').hidden) return
    const request = ++version
    const current = () => request === version && owner === state.user?.id
    const feedback = username ? claimMessage : message
    refresh.disabled = submit.disabled = handle.disabled = true
    message.textContent = copyMessage.textContent = claimMessage.textContent = ''
    feedback.textContent = username ? 'Đang gửi yêu cầu…' : 'Đang cập nhật…'
    try {
      // Do not create a new inviter record while a signup referral is pending.
      if (!(await bindInvite())) throw new Error('invite_pending')
      if (!current()) return
      let data = await rewards(username, username ? batch : null)
      if (!current()) return
      const stale = data?.error === 'stale_batch'
      if (stale) {
        // A different tab may have claimed this group. Never submit the next group automatically.
        data = await rewards(null, null)
        if (!current()) return
      }
      if (data?.error) {
        feedback.textContent = errors[data.error] || 'Chưa thể xử lý. Vui lòng thử lại sau.'
        return
      }
      render(data)
      feedback.textContent = ''
      if (stale) message.textContent = 'Tiến độ đã thay đổi. Hãy kiểm tra lịch sử nhận thưởng trước khi gửi tiếp.'
      else if (username) message.textContent = 'Đã gửi yêu cầu. Bạn có thể theo dõi trong lịch sử nhận thưởng.'
    } catch {
      if (!current()) return
      feedback.textContent = username
        ? 'Chưa xác nhận được yêu cầu. Bấm Cập nhật để kiểm tra trước khi gửi lại.'
        : 'Chưa tải được tiến độ. Bấm Cập nhật để thử lại.'
    } finally {
      if (current()) refresh.disabled = submit.disabled = handle.disabled = false
    }
  }

  refresh.onclick = () => load()
  form.onsubmit = event => {
    event.preventDefault()
    if (!batch || form.hidden || submit.disabled) return
    const username = handle.value.trim().replace(/^@/, '')
    if (!/^[a-z0-9_.-]{1,64}$/i.test(username)) {
      claimMessage.textContent = errors.invalid_handle
      handle.focus()
      return
    }
    load(username)
  }

  async function copy(field) {
    const value = field === link ? link.value : code.textContent
    if (!value) return
    const request = version
    try {
      await navigator.clipboard.writeText(value)
      if (request === version) copyMessage.textContent = field === link
        ? 'Đã sao chép link giới thiệu.' : 'Đã sao chép mã giới thiệu.'
    } catch {
      if (request !== version) return
      if (field === link) {
        link.focus()
        link.select()
      } else window.getSelection()?.selectAllChildren(code)
      copyMessage.textContent = 'Nhấn giữ phần đã chọn rồi chọn Sao chép.'
    }
  }
  link.onclick = () => link.select()
  $('#invite-copy').onclick = () => copy(link)
  $('#invite-copy-code').onclick = () => copy(code)
  share.onclick = async () => {
    if (!link.value) return
    const request = version
    try {
      await navigator.share({
        title: 'Mời bạn dùng Locket Gold Mod',
        text: 'Đăng ký bằng mã ' + code.textContent + ' hoặc mở link giới thiệu này.',
        url: link.value
      })
    } catch (error) {
      if (request !== version || error.name === 'AbortError') return
      copyMessage.textContent = 'Không mở được menu chia sẻ. Bạn có thể sao chép mã hoặc link để gửi.'
    }
  }
  return { reset, load }
}
