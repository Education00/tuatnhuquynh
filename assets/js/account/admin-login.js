// Persist only in this origin. Never accept credentials from URLs.
const form = document.querySelector('#login form')
const message = document.querySelector('#message')
const code = document.querySelector('#email-code')
const submit = form.querySelector('[type=submit]')
const { email, password, otp } = form.elements
const state = { user: null, stage: 'login' }

if (location.origin !== 'https://adminhuuanh.huuanh.shop') {
  message.textContent = 'Địa chỉ này không hỗ trợ đăng nhập quản trị.'
} else {
  start().catch(() => {
    message.textContent = 'Chưa tải được trang. Vui lòng tải lại.'
  })
}

async function start() {
  const { client, unwrap, adminStorageKey } = await import('./client.js')
  const { openOwnerConsole } = await import('./owner-access.js?v=priceadmin1')
  let busy = false
  let exiting = false

  const signOut = document.createElement('button')
  signOut.type = 'button'
  signOut.textContent = 'Đăng xuất trên trình duyệt này'
  signOut.hidden = true
  signOut.onclick = exit
  form.after(signOut)

  function reset() {
    signOut.hidden = true
    state.user = null
    state.stage = 'login'
    document.querySelector('.ha-admin')?.haAdminClose?.()
    document.querySelector('#ha-private-dialog')?.remove()
    document.title = 'Đăng nhập quản trị · huuanh.shop'
    form.reset()
    form.hidden = false
    setMethod(false)
  }

  function setMethod(useCode) {
    otp.disabled = otp.parentElement.hidden = !useCode
    email.readOnly = password.disabled = password.parentElement.hidden = useCode
    code.textContent = useCode ? 'Dùng mật khẩu' : 'Nhận mã qua email'
    submit.textContent = useCode ? 'Xác nhận mã' : 'Đăng nhập'
    message.textContent = useCode
      ? 'Nhập mã trong email của tài khoản đã đăng ký.'
      : 'Duy trì đăng nhập trên trình duyệt này. Hãy đăng xuất nếu dùng máy chung.'
    password.value = otp.value = ''
    if (useCode) otp.focus()
  }

  async function clearSession() {
    try {
      await client.auth.signOut({ scope: 'local' })
    } catch {
      // Clear this device even when the revocation request cannot reach Auth.
    } finally {
      localStorage.removeItem(adminStorageKey)
      localStorage.removeItem(adminStorageKey + '-code-verifier')
    }
  }

  async function exit() {
    if (exiting) return
    exiting = true
    reset()
    form.hidden = true
    message.textContent = 'Đang đóng phiên…'
    try {
      await clearSession()
    } finally {
      location.replace('/quan-tri/')
    }
  }

  client.auth.onAuthStateChange((event, session) => {
    if (!exiting && (event === 'SIGNED_OUT' || (state.user && session?.user?.id !== state.user.id))) reset()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload()
  })
  window.addEventListener('pagehide', reset)

  // A stored session is only a hint. Auth and the owner endpoint must both
  // authorize this page before any dashboard UI is mounted.
  async function openSession() {
    form.hidden = true
    signOut.hidden = true
    message.textContent = 'Đang kiểm tra quyền và tải dữ liệu…'
    const { data, error } = await client.auth.getUser()
    if (error && ![401, 403].includes(error.status)) throw error
    const owner = data?.user
    if (
      !owner?.email_confirmed_at ||
      owner.app_metadata?.role !== 'admin' ||
      owner.app_metadata?.owner_console !== true
    ) {
      await clearSession()
      reset()
      message.textContent = 'Không thể mở trang quản trị. Kiểm tra quyền truy cập hoặc đăng nhập lại.'
      return
    }
    state.user = owner
    state.stage = 'profile'
    if (await openOwnerConsole(state, exit)) {
      document.title = 'Quản trị · huuanh.shop'
    } else if (!exiting && state.user) {
      offerRetry()
    }
  }

  function offerRetry() {
    reset()
    signOut.hidden = false
    message.textContent = 'Chưa thể tải trang quản trị. Tải lại trang để thử lại hoặc đăng nhập lại.'
  }

  async function authenticate(sendCode) {
    if (busy || exiting) return
    busy = submit.disabled = code.disabled = true
    message.textContent = sendCode ? 'Đang gửi mã…' : 'Đang xác minh tài khoản…'
    const address = email.value.trim()
    try {
      if (sendCode) {
        email.readOnly = true
        unwrap(await client.auth.signInWithOtp({ email: address, options: { shouldCreateUser: false } }))
        setMethod(true)
        return
      }
      if (otp.disabled) {
        unwrap(await client.auth.signInWithPassword({ email: address, password: password.value }))
      } else {
        unwrap(await client.auth.verifyOtp({ email: address, token: otp.value, type: 'email' }))
      }
      await openSession()
    } catch {
      if (exiting) return
      if (form.hidden) {
        offerRetry()
      } else {
        if (sendCode) email.readOnly = false
        message.textContent = sendCode
          ? 'Chưa gửi được mã. Hãy thử lại sau.'
          : 'Không thể đăng nhập. Kiểm tra thông tin và thử lại.'
      }
    } finally {
      password.value = otp.value = ''
      busy = submit.disabled = code.disabled = false
    }
  }
  code.onclick = () => {
    if (!otp.disabled) return setMethod(false)
    if (email.reportValidity()) void authenticate(true)
  }
  form.onsubmit = (event) => {
    event.preventDefault()
    void authenticate(false)
  }
  message.textContent = 'Đang khôi phục phiên đăng nhập…'
  try {
    const { session } = unwrap(await client.auth.getSession())
    if (session) await openSession()
    else reset()
  } catch {
    if (!exiting) offerRetry()
  }
}
