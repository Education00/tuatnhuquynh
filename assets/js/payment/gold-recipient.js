import { customerStorageKey, storeSession } from '../account/store-session.js'
import { goldAccountStatus } from '../ziokatz.js?v=linked1'

export function setupGoldRecipient() {
  const host = document.querySelector('#gold-connect')
  if (!host) return null
  // Keep the panel inert while hidden. Checkout still validates the recipient on demand.
  const panel = host.querySelector('template').content.cloneNode(true)
  const root = host.hidden ? panel : host.attachShadow({ mode: 'open' })
  if (!host.hidden) root.append(panel)
  const status = root.querySelector('#gold-status')
  const description = root.querySelector('#gold-info')
  const button = root.querySelector('#gold-check')
  let account = null, version = 0, guest = false, subscription
  try { sessionStorage.removeItem('ha-gold-return') } catch {}
  if (new URLSearchParams(location.search).get('connect') === 'gold' ||
      (host.hidden && location.hash === '#gold-connect')) {
    history.replaceState(history.state, '', host.hidden ? '/#pricing' : '/#gold-connect')
    if (host.hidden) document.querySelector('#pricing')?.scrollIntoView()
  }

  function disconnected() {
    ++version
    account = null
    guest = true
    status.textContent = 'Chưa đăng nhập shop'
    description.textContent = 'Đăng nhập huuanh.shop để kiểm tra tài khoản Locket nhận Gold.'
    button.disabled = false
    button.textContent = 'Đăng nhập shop để kiểm tra'
    document.querySelector('#gold-upgrade-dialog')?.close()
  }
  async function check() {
    const run = ++version
    account = null
    guest = false
    button.disabled = true
    button.textContent = 'Đang kiểm tra…'
    status.textContent = 'Đang kiểm tra kết nối'
    description.textContent = ''
    try {
      const session = await storeSession(true)
      if (run !== version) return null
      if (!session.signedIn) {
        disconnected()
        return null
      }
      const { client } = await import('../account/client.js')
      if (run !== version) return null
      if (!subscription) subscription = client.auth.onAuthStateChange(event => {
        if (event === 'SIGNED_OUT') disconnected()
      }).data.subscription
      const result = await goldAccountStatus()
      if (run !== version) return null
      if (result.state === 'ready' && typeof result.username === 'string' &&
          /^[a-z0-9_.-]{1,64}$/i.test(result.username) && typeof result.connectionId === 'string' &&
          /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(result.connectionId)) {
        account = { username: result.username, connectionId: result.connectionId }
        status.textContent = 'Đã kết nối · @' + account.username
        description.textContent = 'Kiểm tra tên tài khoản rồi chọn gói Gold bên dưới.'
      } else if (result.state === 'unlinked') {
        status.textContent = 'Chưa kết nối tài khoản Locket'
        description.textContent = 'Shop chưa hỗ trợ kết nối mới qua Zio. Bạn có thể xem giá và quay lại sau.'
      } else throw Error('unavailable')
      return account
    } catch (error) {
      if (run !== version) return null
      if (['login', 'session_expired'].includes(error.message)) disconnected()
      else {
        status.textContent = 'Chưa kiểm tra được tài khoản'
        description.textContent = 'Vui lòng thử lại sau. Bạn chưa bị tính phí.'
      }
      return null
    } finally {
      if (run === version) {
        button.disabled = false
        button.textContent = 'Kiểm tra lại kết nối'
      }
    }
  }
  button.onclick = () => guest ? location.assign('/tai-khoan/?connect=gold') : check()
  window.addEventListener('storage', event => {
    if (event.key !== customerStorageKey && event.key !== null) return
    const userId = value => { try { return JSON.parse(value)?.user?.id } catch { return null } }
    if (userId(event.newValue) && userId(event.newValue) === userId(event.oldValue)) return
    disconnected()
    if (!host.hidden && event.newValue) check()
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      disconnected()
      if (!host.hidden) check()
    }
  })
  if (!host.hidden) check()
  return {
    get current() { return account },
    async prepare() {
      const pending = check()
      const run = version
      const result = await pending
      if (!result && !button.disabled && (run === version || guest)) {
        const target = host.hidden ? document.querySelector('#purchase-status') : button
        if (host.hidden) {
          target.textContent = guest
            ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
            : status.textContent + '. ' + description.textContent
          target.hidden = false
        }
        target.scrollIntoView({ block: 'center' })
        target.focus({ preventScroll: true })
      }
      return result
    }
  }
}
