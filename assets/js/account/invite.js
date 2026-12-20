import { $, client, unwrap } from './client.js'
import { bindInvite, deviceId } from './referral.js?v=invite1'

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
  not_eligible: 'Tài khoản này chưa đủ điều kiện nhận thưởng.'
}

export function setupInvite(state) {
  const refresh = $('#invite-refresh')
  const link = $('#invite-link')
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

  function reset() {
    version++
    link.value = handle.value = ''
    message.textContent = copyMessage.textContent = claimMessage.textContent = ''
    $('#invite-progress').textContent = '–/3'
    meter.forEach(el => el.classList.remove('filled'))
    waiting.hidden = true
    waiting.textContent = ''
    $('#invite-share-box').hidden = $('#invite-reward').hidden = true
    form.hidden = $('#invite-claim-status').hidden = true
    $('#invite-claim-status').querySelectorAll('h3,p').forEach(el => el.textContent = '')
    refresh.disabled = submit.disabled = handle.disabled = false
  }

  function render({ code, progress, waiting: pending, goal, claim }) {
    if (!code || !Number.isInteger(progress) || goal !== meter.length) throw new Error('Invalid progress')
    const ready = progress >= goal || Boolean(claim)
    $('#invite-progress').textContent = Math.min(goal, progress) + '/' + goal
    meter.forEach((el, index) => el.classList.toggle('filled', index < progress))
    waiting.hidden = ready || !pending
    waiting.textContent = pending + ' bạn đã đăng ký nhưng chưa có lượt kích hoạt hợp lệ.'
    $('#invite-share-box').hidden = ready
    link.value = ready ? '' : 'https://huuanh.shop/tai-khoan/?mode=signup&ref=' + encodeURIComponent(code)
    share.hidden = typeof navigator.share !== 'function'
    $('#invite-reward').hidden = !ready
    form.hidden = !ready || Boolean(claim)
    $('#invite-claim-status').hidden = !claim
    if (claim) {
      handle.value = ''
      $('#invite-status-title').textContent = claimTitles[claim.status] || 'Đã gửi yêu cầu'
      $('#invite-recipient').textContent = 'Tài khoản nhận thưởng @' + claim.handle.replace(/^@/, '')
      $('#invite-note').textContent = claim.note || ''
      $('#invite-reference').textContent = 'Mã yêu cầu ' + claim.id
    }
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
      const data = unwrap(await client.rpc('referral_program', {
        p_device: deviceId(), p_handle: username
      }).abortSignal(AbortSignal.timeout(12000)))
      if (!current()) return
      if (data?.error) {
        feedback.textContent = errors[data.error] || 'Chưa thể xử lý. Vui lòng thử lại sau.'
        return
      }
      render(data)
      feedback.textContent = ''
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
    if (form.hidden || submit.disabled) return
    const username = handle.value.trim().replace(/^@/, '')
    if (!/^[a-z0-9_.-]{1,64}$/i.test(username)) {
      claimMessage.textContent = errors.invalid_handle
      handle.focus()
      return
    }
    load(username)
  }

  link.onclick = () => link.select()
  $('#invite-copy').onclick = async () => {
    if (!link.value) return
    const request = version
    try {
      await navigator.clipboard.writeText(link.value)
      if (request === version) copyMessage.textContent = 'Đã sao chép link mời.'
    } catch {
      if (request !== version) return
      link.focus()
      link.select()
      copyMessage.textContent = 'Nhấn giữ link rồi chọn Sao chép.'
    }
  }
  share.onclick = async () => {
    if (!link.value) return
    const request = version
    try {
      await navigator.share({ title: 'Mời bạn dùng Locket Gold Mod', url: link.value })
    } catch (error) {
      if (request !== version || error.name === 'AbortError') return
      copyMessage.textContent = 'Không mở được menu chia sẻ. Bạn có thể sao chép link để gửi.'
    }
  }
  return { reset, load }
}
