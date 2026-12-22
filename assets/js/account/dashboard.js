import { date } from '../format.js'
import { $, client, unwrap } from './client.js'
import { setupWallet, setupOrders } from './history.js?v=dnsbrand1'
import { setupInvite } from './invite.js?v=invite6'

export function setupDashboard(state, { signOut, explain, prepareAvatar, initialView, walletReturn }) {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const loadWallet = setupWallet(state, walletReturn)
  const loadOrders = setupOrders(state)
  const invite = setupInvite(state)
  const ha = $('#account-dashboard')
  const haViews = [...ha.querySelectorAll('[data-view]')]
  const haBack = $('#view-back')
  const haLogout = ha.querySelector('.logout-area')
  const haDialog = $('#info')
  const haConsent = $('#logout-actions')
  const haError = $('#logout-error')
  let haHistory = [],
    haView = 'home',
    haClosing = false,
    haSigningOut = false,
    haIntro,
    haEntrance
  const historyField = 'haAccountView'
  const historyKey = crypto.randomUUID()
  const viewEntries = new Map()
  let viewDepth = 0
  let historyReady = false
  const haEase = 'cubic-bezier(.22,.78,.28,1)'
  const haMotion = (el) => !reduceMotion.matches && typeof el.animate === 'function'
  const haText = (sel, val) =>
    ha.querySelectorAll(sel).forEach((el) => {
      el.textContent = val
    })
  function updateIdentity(profile) {
    $('#edit-name').value = profile.display_name
    $('#edit-username').value = profile.username
    $('#edit-photo').value = ''
    $('#last-login').textContent = state.user.last_sign_in_at
      ? date(state.user.last_sign_in_at)
      : 'Chưa có thông tin'
    $('#admin-link').hidden = !(
      state.user.app_metadata?.role === 'admin' && state.user.app_metadata?.owner_console === true
    )

    const name = profile.display_name || 'Bạn'
    haText('[data-ha-name]', name)
    haText('[data-ha-handle]', '@' + profile.username)
    $('#account-email').textContent = state.user.email || ''
    $('#account-email-status').textContent = state.user.email_confirmed_at ? 'Đã xác minh' : 'Chưa xác minh'
    const initials = name
      .trim()
      .split(/\s+/u)
      .slice(-2)
      .map((word) => Array.from(word)[0])
      .join('')
      .toUpperCase()
    $('#account-initials').textContent = initials || '?'
    const photo = $('#account-avatar')
    // Existing signup stores only re-encoded JPEG/PNG/WebP data URIs.
    const src = /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(profile.avatar || '')
      ? profile.avatar
      : ''
    const photoState = (visible) => {
      photo.hidden = !visible
      $('#account-initials').hidden = visible
    }
    photo.onload = () => photoState(true)
    photo.onerror = () => photoState(false)
    photoState(false)
    if (src) {
      photo.src = src
      if (photo.complete && photo.naturalWidth) photoState(true)
    } else photo.removeAttribute('src')
    // app_metadata is server-managed; this badge never grants access.
    const admin = state.user.app_metadata?.role === 'admin'
    const role = $('#account-role')
    role.dataset.accountRole = admin ? 'admin' : 'member'
    role.textContent = admin ? 'Quản trị viên' : 'Thành viên'
  }
  const ctvButton = $('[data-go="ctv"]')
  const ctvPanel = $('[data-view="ctv"]')
  let ctvLoad = 0
  async function loadCtv(open) {
    const owner = state.user?.id
    const version = ++ctvLoad
    const live = () => owner && owner === state.user?.id && version === ctvLoad && state.stage === 'profile'
    ctvPanel.textContent = open ? 'Đang tải thông tin CTV…' : ''
    try {
      const data = unwrap(await client.rpc('my_ctv'))
      if (!live()) return
      const allowed = data?.enabled === true && data.owner === owner
      ctvButton.hidden = !allowed
      const role = $('#account-role')
      if (role.dataset.accountRole !== 'admin') role.textContent = allowed ? 'Cộng tác viên' : 'Thành viên'
      if (!open) return
      if (!allowed) {
        ctvPanel.textContent = 'Tài khoản này chưa có quyền cộng tác viên.'
        return
      }
      const { renderCtv } = await import('./ctv.js?v=ctv1')
      if (live()) renderCtv(ctvPanel, data, live, () => loadCtv(true))
    } catch {
      if (live() && open) ctvPanel.textContent = 'Chưa tải được thông tin. Vui lòng mở lại mục Cộng tác viên.'
    }
  }
  function display(profile) {
    ctvButton.hidden = true
    updateIdentity(profile)
    $('#edit-message').textContent = ''
    $('#edit-profile').hidden = true
    $('#edit-open').hidden = false
    haHistory = []
    haText('[data-wallet-balance]', 'Đang tải…')
    $('#wallet-history').replaceChildren()
    $('#orders-history').replaceChildren()
    $('#wallet-message').textContent = ''
    const entry = currentViewEntry()
    const start = entry?.view || initialView
    viewDepth = entry?.depth ?? 0
    historyReady = Boolean(entry)
    renderHaView(start)
    if (start !== 'ctv') loadCtv(false)
    if (start !== 'wallet') loadWallet(false)
  }
  function renderHaView(next) {
    for (const el of haViews) el.hidden = el.dataset.view !== next
    if (haView === 'ctv') {
      ctvLoad++
      ctvPanel.replaceChildren()
    }
    haView = next
    if (next === 'ctv') loadCtv(true)
    invite.reset()
    if (next === 'invite') invite.load()
    if (next === 'wallet') loadWallet(true)
    if (next === 'orders') loadOrders()
    document.body.dataset.dashboardView = next
    haBack.hidden = next === 'home'
    haLogout.hidden = next !== 'home'
  }
  function currentViewEntry(historyState = history.state) {
    const entry = historyState?.[historyField]
    return entry?.key === historyKey && haViews.some(el => el.dataset.view === entry.view) ? entry : null
  }
  function storeViewEntry(method, view, depth) {
    history[method]({ ...history.state, [historyField]: { key: historyKey, view, depth } }, '')
  }
  // Give native Safari Back/Forward an entry for each in-page view. The URL and auth callback stay unchanged.
  function openHa(next, trigger, keyboard) {
    if (state.busy || state.stage !== 'profile' || next === haView ||
        !haViews.some(el => el.dataset.view === next)) return
    const previous = { view: haView, scroll: window.scrollY, trigger }
    try {
      if (!historyReady) {
        storeViewEntry('replaceState', haView, viewDepth)
        historyReady = true
      }
      storeViewEntry('pushState', next, viewDepth + 1)
      history.scrollRestoration = 'manual'
      viewEntries.set(viewDepth, previous)
      viewDepth++
      viewEntries.set(viewDepth, { view: next, scroll: 0 })
    } catch {
      haHistory.push(previous)
    }
    goHa(next, trigger, false, keyboard)
  }
  let backByKeyboard = false
  function backHa(trigger, keyboard) {
    if (state.busy || state.stage !== 'profile') return
    if (haHistory.length) {
      const previous = haHistory.pop()
      goHa(previous.view, trigger, true, keyboard, previous)
    } else if (currentViewEntry()?.depth > 0) {
      backByKeyboard = keyboard
      history.back()
    } else goHa('home', trigger, true, keyboard)
  }
  window.addEventListener('popstate', (event) => {
    if (state.stage !== 'profile') return
    const entry = currentViewEntry(event.state)
    if (!entry) return
    const backward = entry.depth < viewDepth
    const keyboard = backByKeyboard
    backByKeyboard = false
    const leaving = viewEntries.get(viewDepth)
    viewEntries.set(viewDepth, { ...leaving, view: haView, scroll: window.scrollY })
    viewDepth = entry.depth
    haHistory = []
    if (haDialog.open && !haSigningOut) haDialog.close()
    goHa(entry.view, null, backward, keyboard, viewEntries.get(entry.depth))
  })
  // Touch navigation swaps content immediately. Only the incoming view moves.
  function goHa(next, trigger, backward = false, keyboard = false, previous = null) {
    const incoming = haViews.find((el) => el.dataset.view === next)
    if (!incoming || next === haView) return
    haEntrance?.cancel()
    if (!keyboard) trigger?.blur()
    renderHaView(next)
    window.scrollTo({ top: previous?.scroll || 0, left: 0, behavior: 'instant' })
    if (keyboard) {
      const focusTarget = previous?.trigger || incoming.querySelector('h1[tabindex],h2[tabindex]')
      focusTarget?.focus({ preventScroll: true })
    }
    if (haMotion(incoming)) {
      const dx = backward ? -6 : 6
      haEntrance = incoming.animate(
        [
          { opacity: 0.88, transform: 'translateX(' + dx + 'px)' },
          { opacity: 1, transform: 'translateX(0)' }
        ],
        { duration: 155, easing: haEase }
      )
    }
  }
  for (const [event, mode] of [
    ['pointerdown', 'pointer'],
    ['keydown', 'keyboard']
  ]) {
    document.addEventListener(
      event,
      () => {
        if (state.stage === 'profile' || state.stage === 'retry' || haDialog.open)
          document.documentElement.dataset.haInput = mode
      },
      true
    )
  }
  const haInfo = {
    'order-help': ['Hỗ trợ đơn hàng', 'Gửi kèm mã đơn cho bộ phận hỗ trợ để kiểm tra.'],
    'account-help': ['Hỗ trợ tài khoản', 'Không gửi mật khẩu hay mã OTP cho bất kỳ ai.'],
    logout: ['Xác nhận đăng xuất', 'Bạn có muốn đăng xuất trên thiết bị này?']
  }
  function openHaInfo(topic) {
    if (
      state.busy ||
      haDialog.open ||
      (state.stage !== 'profile' && !(state.stage === 'retry' && topic === 'logout'))
    )
      return
    const content =
      topic === 'email-verified'
        ? [
            'Xác minh email',
            (state.user.email || 'Chưa có địa chỉ email') + ' · ' + $('#account-email-status').textContent
          ]
        : haInfo[topic]
    if (!content) return
    $('#info-title').textContent = content[0]
    $('#info-body').textContent = content[1]
    haConsent.hidden = topic !== 'logout'
    haError.hidden = true
    haDialog.showModal()
    $(topic === 'logout' ? '#logout-cancel' : '#info-close').focus({ preventScroll: true })
    if (haMotion(haDialog)) {
      haIntro = haDialog.animate(
        [
          { opacity: 0, transform: 'translateY(5px)' },
          { opacity: 1, transform: 'none' }
        ],
        { duration: 140, easing: haEase }
      )
      haIntro.finished.catch(() => {})
    }
  }
  async function closeHaInfo() {
    if (!haDialog.open || haClosing || haSigningOut) return
    haClosing = true
    try {
      const entering = haIntro?.playState === 'running'
      haIntro?.cancel()
      if (!entering && haMotion(haDialog)) {
        const exit = haDialog.animate(
          [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: 'translateY(4px)' }
          ],
          { duration: 105, easing: haEase, fill: 'forwards' }
        )
        await exit.finished.catch(() => {})
        haDialog.close()
        exit.cancel()
      } else haDialog.close()
    } finally {
      haClosing = false
    }
  }
  ha.addEventListener('click', (e) => {
    const button = e.target.closest('button')
    if (!button) return
    const keyboard = e.detail === 0
    document.documentElement.dataset.haInput = keyboard ? 'keyboard' : 'pointer'
    if (button === haBack) backHa(button, keyboard)
    else if (button.dataset.go) openHa(button.dataset.go, button, keyboard)
    else if (button.dataset.info) openHaInfo(button.dataset.info)
  })
  $('#info-close').onclick = $('#logout-cancel').onclick = closeHaInfo
  haDialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    closeHaInfo()
  })
  $('#logout-confirm').onclick = async () => {
    if (
      haSigningOut ||
      haClosing ||
      haConsent.hidden ||
      !haDialog.open ||
      !['profile', 'retry'].includes(state.stage)
    )
      return
    haSigningOut = true
    $('#logout-loading').hidden = false
    const controls = [...haDialog.querySelectorAll('button')]
    controls.forEach((b) => {
      b.disabled = true
    })
    haError.hidden = true
    try {
      await signOut()
      haDialog.close()
    } catch (error) {
      haError.textContent = explain(error)
      haError.hidden = false
    } finally {
      haSigningOut = false
      $('#logout-loading').hidden = true
      controls.forEach((b) => {
        b.disabled = false
      })
      if (!haError.hidden && haDialog.open) $('#logout-confirm').focus()
    }
  }

  $('#edit-open').onclick = () => {
    $('#edit-profile').hidden = false
    $('#edit-open').hidden = true
    $('#edit-name').focus()
  }
  $('#edit-profile').onsubmit = async (event) => {
    event.preventDefault()
    const form = event.currentTarget
    const owner = state.user?.id
    if (!owner || form.querySelector('button').disabled) return
    form.querySelector('button').disabled = true
    const message = $('#edit-message')
    message.textContent = 'Đang lưu…'
    try {
      const changes = {
        display_name: $('#edit-name').value.trim(),
        username: $('#edit-username').value.trim().toLowerCase()
      }
      if (!changes.display_name) {
        message.textContent = 'Hãy nhập tên hiển thị.'
        return
      }
      const photo = $('#edit-photo').files[0]
      if (photo) changes.avatar = await prepareAvatar(photo)
      const profile = unwrap(
        await client
          .from('customer_accounts')
          .update(changes)
          .eq('user_id', owner)
          .select('username,display_name,avatar')
          .single()
      )
      if (state.user?.id !== owner) return
      updateIdentity(profile)
      form.hidden = true
      $('#edit-open').hidden = false
      message.textContent = 'Đã cập nhật hồ sơ.'
    } catch (error) {
      if (state.user?.id === owner) message.textContent = explain(error)
    } finally {
      form.querySelector('button').disabled = false
    }
  }
  return {
    display,
    logout: () => openHaInfo('logout'),
    reset() {
      haEntrance?.cancel()
      $('#orders-history').replaceChildren()
      renderHaView('home')
    }
  }
}
