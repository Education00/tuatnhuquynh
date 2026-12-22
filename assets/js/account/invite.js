import { date } from '../format.js'
import { $, client, unwrap } from './client.js'
import { bindInvite, deviceId } from './referral.js?v=invite6'

const claimTitles = {
  pending: 'Đang chờ shop duyệt',
  approved: 'Đã duyệt, chờ cấp gói',
  delivered: 'Đã tặng 1 tháng Locket Gold Mod',
  rejected: 'Yêu cầu đã bị từ chối'
}
const errors = {
  invalid_handle: 'Hãy nhập đúng tên người dùng Locket, không nhập link hồ sơ.',
  not_ready: 'Bạn chưa đủ 3 lượt mời hợp lệ. Hãy cập nhật lại tiến độ.',
  session: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  not_eligible: 'Tài khoản này chưa đủ điều kiện nhận thưởng. Hãy liên hệ shop qua Zalo nếu có sai sót.'
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  return node
}

function badgeIcon(tier) {
  const svg = svgEl('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true', class: 'invite-badge-svg' })
  const defs = svgEl('defs')
  const id = 'inv-g-' + tier
  const grad = svgEl('linearGradient', { id, x1: '0', y1: '0', x2: '1', y2: '1' })
  const palettes = {
    0: ['#ffd9c7', '#e59a82', '#a85f4b'],
    1: ['#f6f2fb', '#cfc6dd', '#968da8'],
    2: ['#fff2a8', '#f5c23b', '#c68314'],
    3: ['#ff98b6', '#e63367', '#a61243']
  }
  const [c1, c2, c3] = palettes[tier] || palettes[0]
  grad.append(
    svgEl('stop', { offset: '0%', 'stop-color': c1 }),
    svgEl('stop', { offset: '55%', 'stop-color': c2 }),
    svgEl('stop', { offset: '100%', 'stop-color': c3 })
  )
  defs.append(grad)
  svg.append(defs)
  if (tier === 0) {
    svg.append(
      svgEl('path', {
        d: 'M24 41s-15.5-9.6-17.8-19.6C4.4 13.7 10 8 16.6 8c3.6 0 6.2 2.1 7.4 4.3C25.2 10.1 27.8 8 31.4 8 38 8 43.6 13.7 41.8 21.4 39.5 31.4 24 41 24 41z',
        fill: `url(#${id})`, stroke: '#fff', 'stroke-width': '1.6'
      }),
      svgEl('path', {
        d: 'M24 33s-8.6-5.3-9.8-10.7C13.2 18 16.3 15 19.9 15c2 0 3.4 1.2 4.1 2.4.7-1.2 2.1-2.4 4.1-2.4 3.6 0 6.7 3 5.7 7.3C32.6 27.7 24 33 24 33z',
        fill: '#fff5ee', opacity: '0.68'
      })
    )
  } else if (tier === 1) {
    svg.append(
      svgEl('path', {
        d: 'M24 5.5l5.4 11.4 12.6 1.6-9.2 8.7 2.4 12.5L24 33.6 12.8 39.7l2.4-12.5L6 18.5l12.6-1.6z',
        fill: `url(#${id})`, stroke: '#fff', 'stroke-width': '1.6', 'stroke-linejoin': 'round'
      }),
      svgEl('path', {
        d: 'M24 14l2.7 5.7 6.3.8-4.6 4.4 1.2 6.2L24 28l-5.6 3.1 1.2-6.2-4.6-4.4 6.3-.8z',
        fill: '#ffffff', opacity: '0.52'
      })
    )
  } else {
    svg.append(
      svgEl('path', {
        d: 'M7 33L4.5 14.5l10.8 7.8L24 8.5l8.7 13.8 10.8-7.8L41 33a3 3 0 0 1-3 2.8H10A3 3 0 0 1 7 33z',
        fill: `url(#${id})`, stroke: '#fff', 'stroke-width': '1.6', 'stroke-linejoin': 'round'
      }),
      svgEl('circle', { cx: '24', cy: '8', r: '3.2', fill: '#fff', opacity: '0.9' }),
      svgEl('path', {
        d: 'M24 30.8s-4.8-3.1-5.5-6.2c-.5-2.4 1.2-4.1 3.2-4.1 1.1 0 1.9.6 2.3 1.4.4-.8 1.2-1.4 2.3-1.4 2 0 3.7 1.7 3.2 4.1-.7 3.1-5.5 6.2-5.5 6.2z',
        fill: tier === 2 ? '#e0315a' : '#8b1c9e'
      })
    )
  }
  return svg
}

function buildMilestones(container, total, goal) {
  if (!container) return 12
  const ceiling = total < goal * 4 ? goal * 4 : Math.ceil((total + 1) / goal) * goal
  const start = ceiling - goal * 3
  container.replaceChildren()
  for (let i = 0; i < 4; i++) {
    const friends = start + i * goal
    const months = friends / goal
    const reached = total >= friends
    const step = document.createElement('div')
    step.className = 'invite-step' + (reached ? ' is-reached' : '')
    step.setAttribute('role', 'listitem')
    const iconWrap = document.createElement('span')
    iconWrap.className = 'invite-badge-icon'
    iconWrap.append(badgeIcon(i))
    const reward = document.createElement('strong')
    reward.textContent = months + ' tháng'
    const req = document.createElement('small')
    req.textContent = 'Mời ' + friends + ' bạn'
    step.append(iconWrap, reward, req)
    container.append(step)
  }
  return ceiling
}

function setCallout(node, available, goal) {
  if (!node) return
  node.replaceChildren()
  const star = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'invite-sparkle' })
  star.append(svgEl('path', {
    d: 'M12 2.5l1.9 6.1L20 10.5l-6.1 1.9L12 18.5l-1.9-6.1L4 10.5l6.1-1.9zM19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
    fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round'
  }))
  node.append(star)
  const text = document.createElement('span')
  if (available >= goal) {
    const months = Math.floor(available / goal)
    const b1 = document.createElement('b')
    b1.textContent = months + ' tháng Gold Mod'
    text.append('Bạn đã đủ điều kiện nhận ', b1, '! Gửi yêu cầu ngay bên dưới.')
  } else {
    const need = goal - available
    const b1 = document.createElement('b')
    b1.textContent = need + ' bạn'
    const b2 = document.createElement('b')
    b2.textContent = '1 tháng Gold Mod'
    text.append('Mời thêm ', b1, ' để nhận ', b2, '!')
  }
  node.append(text)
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
  const milestones = $('#invite-milestones')
  const badge = $('#invite-badge')
  const callout = $('#invite-callout')
  let version = 0
  let batch = null

  function reset() {
    version++
    batch = null
    link.value = handle.value = code.textContent = ''
    message.textContent = copyMessage.textContent = claimMessage.textContent = ''
    $('#invite-progress').textContent = '–/3'
    if (badge) badge.textContent = '0/12 bạn'
    buildMilestones(milestones, 0, 3)
    setCallout(callout, 0, 3)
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
    const ceiling = buildMilestones(milestones, total, goal)
    if (badge) badge.textContent = total + '/' + ceiling + ' bạn'
    setCallout(callout, available, goal)
    $('#invite-progress').textContent = progress + '/' + goal
    meter.forEach((el, index) => el.classList.toggle('filled', index < progress))
    $('#invite-counts').hidden = false
    $('#invite-total').textContent = total
    $('#invite-available').textContent = available
    waiting.hidden = !data.waiting
    waiting.textContent = data.waiting + ' bạn đã đăng ký nhưng chưa có lượt kích hoạt hợp lệ.'
    const shortCode = data.invite_code.toLowerCase()
    code.textContent = shortCode
    link.value = 'https://huuanh.shop/ref/' + encodeURIComponent(shortCode)
    share.hidden = typeof navigator.share !== 'function'
    $('#invite-share-box').hidden = false

    if (batch !== data.batch) handle.value = ''
    batch = data.batch
    form.hidden = available < goal || !batch
    $('#invite-reward').textContent = 'Bạn có thể nhận ' + Math.floor(available / goal) + ' tháng Gold Mod'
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
