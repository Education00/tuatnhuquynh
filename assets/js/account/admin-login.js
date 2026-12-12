// No callbacks, shared cookies or persisted admin sessions on this host.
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
  const { client, unwrap } = await import('./client.js')
  const { openOwnerConsole } = await import('./owner-access.js')
  let busy = false
  let exiting = false

  function reset() {
    state.user = null
    state.stage = 'login'
    document.querySelector('.ha-admin')?.haAdminClose?.()
    document.querySelector('#ha-private-dialog')?.remove()
    document.title = 'Đăng nhập quản trị · Hữu Anh'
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
      : 'Dành cho chủ cửa hàng. Phiên kết thúc khi đóng hoặc tải lại trang.'
    password.value = otp.value = ''
    if (useCode) otp.focus()
  }

  async function exit() {
    if (exiting) return
    exiting = true
    reset()
    form.hidden = true
    message.textContent = 'Đang đóng phiên…'
    try {
      await client.auth.signOut({ scope: 'local' })
    } finally {
      location.replace('/quan-tri/')
    }
  }

  client.auth.onAuthStateChange((event, session) => {
    if (state.user && (event === 'SIGNED_OUT' || session?.user?.id !== state.user.id)) reset()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload()
  })
  window.addEventListener('pagehide', reset)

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
      form.hidden = true
      message.textContent = 'Đang kiểm tra quyền và tải dữ liệu…'
      state.user = unwrap(await client.auth.getUser()).user
      state.stage = 'profile'
      if (await openOwnerConsole(state, exit)) {
        document.title = 'Quản trị · Hữu Anh'
        return
      }
      throw Error('denied')
    } catch {
      if (exiting) return
      if (form.hidden) {
        reset()
        await client.auth.signOut({ scope: 'local' })
        message.textContent = 'Không thể mở trang quản trị. Kiểm tra quyền truy cập hoặc thử lại sau.'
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
  reset()
}
