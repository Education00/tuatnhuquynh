import { client, $, authUrl, publicKey, unwrap } from './client.js'
import { purchasePlan } from './purchase.js?v=triallogin1'
import { setupDashboard } from './dashboard.js?v=dnsbrand1'
import { captureInvite, bindInvite, checkInviteCode, saveSetupInvite } from './referral.js?v=invite6'
import { openGoldWallet } from './wallet.js'

// The host redirect preserves the PKCE code on the active storefront.
const callbackUrl = 'https://www.huuanh.shop/tai-khoan/'
let signupMode = new URLSearchParams(location.search).get('mode') === 'signup'
const invitesEnabled = !$('[data-go="invite"]').hidden
const referral = $('#signup-referral')
const referralField = $('#signup-referral-field')
const referralStatus = $('#signup-referral-status')
const inviteNotice = $('#invite-entry')
let inviteState = 'loading'
function displayInvite(state) {
  if (!invitesEnabled) return
  inviteState = state
  if (state === 'saved') {
    referral.value = ''
    referralField.hidden = true
  } else if (stage === 'setup') {
    referralField.hidden = false
  }
  inviteNotice.hidden = !state || state === 'loading'
  if (inviteNotice.hidden) return
  if (state === 'saved') {
    inviteNotice.textContent = 'Bạn được mời dùng Locket Gold. Hãy xác minh email và hoàn tất hồ sơ mới ở tab này trong 24 giờ. Kích hoạt Gold hoặc dùng thử để người mời được tính lượt.'
  } else if (state === 'expired') {
    inviteNotice.textContent = 'Lời mời đã hết hạn. Bạn vẫn có thể nhập mã 10 ký tự ở bước hoàn tất hồ sơ.'
  } else {
    inviteNotice.textContent = 'Chưa ghi nhận được link mời. Bạn có thể nhập mã 10 ký tự ở bước hoàn tất hồ sơ.'
  }
}
const visitReady = invitesEnabled
  ? captureInvite(new URLSearchParams(location.search).get('ref')).then(displayInvite)
  : Promise.resolve()
referral.oninput = () => {
  referral.removeAttribute('aria-invalid')
  referralStatus.textContent = ''
}
async function prepareSignup() {
  await visitReady
  if (!signupMode || !invitesEnabled) return true
  if (inviteState === 'saved') {
    // The form may have stayed open beyond the signed visit's lifetime.
    if ((await captureInvite()) === 'saved') return true
    displayInvite('expired')
  }
  return true
}
const pendingKey = 'huuanh-account-challenge'
const resetKey = 'huuanh-account-reset'
const titles = {
  email: signupMode ? 'Đăng ký' : 'Đăng nhập',
  password: 'Đăng nhập bằng mật khẩu',
  otp: 'Xác minh email',
  'email-review': 'Email đăng ký',
  'otp-review': 'Xác minh email',
  setup: 'Hoàn tất hồ sơ',
  reset: 'Đặt lại mật khẩu',
  profile: 'Tài khoản của bạn',
  'signup-success': 'Tạo tài khoản thành công!',
  loading: 'Đang tải tài khoản…',
  retry: 'Chưa tải được tài khoản'
}
let challenge
try {
  challenge = JSON.parse(sessionStorage.getItem(pendingKey))
} catch {}
let email = challenge?.email || ''
let user
let stage = 'loading'
let busy = false
let avatar = null
let avatarVersion = 0

// The visual cells decorate one native field so iPhone AutoFill and full-code paste still work.
const otpForm = $('[data-pane="otp"]')
const otpInput = otpForm.elements.code
const otpCells = [...otpForm.querySelectorAll('.otp-cell')]
const otpLength = otpCells.length
const otpMotion = new WeakMap()
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
let otpTimer
let lastAutoOtp = ''
let otpDraft = ''

function setOtpTone(tone) {
  otpForm.dataset.otpTone = tone
  otpInput.readOnly = tone === 'busy' || tone === 'ok'
  otpInput.setAttribute('aria-invalid', String(tone === 'bad'))
  otpForm.setAttribute('aria-busy', String(tone === 'busy'))
  $('#otp-label').textContent =
    tone === 'busy' ? 'Đang xác thực' : tone === 'ok' ? 'Đã xác thực' : 'Xác thực mã'
}
function paintOtp(animate = false) {
  const value = otpInput.value
  const caret = Math.min(otpLength - 1, otpInput.selectionStart ?? value.length)
  otpForm.classList.toggle('otp-plain', value.length > otpLength)
  otpForm.style.setProperty('--otp-progress', Math.min(1, value.length / otpLength))
  otpForm.dataset.otpComplete = String(value.length >= otpLength)
  otpCells.forEach((cell, index) => {
    const digit = value[index] || ''
    const changed = cell.textContent !== digit
    if (changed) cell.textContent = digit
    cell.classList.toggle('is-filled', Boolean(digit))
    cell.classList.toggle('is-current', caret === index)
    if (changed) {
      otpMotion.get(cell)?.cancel()
      if (animate && digit && !reduceMotion.matches && typeof cell.animate === 'function') {
        otpMotion.set(
          cell,
          cell.animate(
            [
              { transform: 'translateY(0) scale(.99)', offset: 0, easing: 'cubic-bezier(.25,.7,.35,1)' },
              {
                transform: 'translateY(-3px) scale(1.024)',
                offset: 0.42,
                easing: 'cubic-bezier(.2,.65,.3,1)'
              },
              { transform: 'translateY(0) scale(1)', offset: 1 }
            ],
            { duration: 185 }
          )
        )
      }
    }
  })
}
function onOtpInput() {
  if (stage !== 'otp' || busy) return
  clearTimeout(otpTimer)
  const raw = otpInput.value
  const value = raw.replace(/[^0-9]/g, '').slice(0, 10)
  if (raw !== value) {
    const caret = raw.slice(0, otpInput.selectionStart ?? raw.length).replace(/[^0-9]/g, '').length
    otpInput.value = value
    otpInput.setSelectionRange(caret, caret)
  }
  if (value !== otpDraft) {
    lastAutoOtp = ''
    otpDraft = value
    if (otpForm.dataset.otpTone === 'bad') {
      setOtpTone('idle')
      $('#status').textContent = ''
    }
  }
  paintOtp(true)
  // The live project sends six digits. The existing button remains a manual fallback.
  if (value.length !== otpLength || value === lastAutoOtp || typeof otpForm.requestSubmit !== 'function')
    return
  otpTimer = setTimeout(() => {
    if (stage === 'otp' && challenge && !busy && otpInput.value === value && lastAutoOtp !== value) {
      lastAutoOtp = value
      otpForm.requestSubmit()
    }
  }, 65)
}
otpForm.dataset.otpEnhanced = 'true'
otpInput.addEventListener('input', onOtpInput)
for (const event of ['click', 'keyup', 'focus']) otpInput.addEventListener(event, () => paintOtp())
otpInput.addEventListener('paste', (event) => {
  const text = event.clipboardData?.getData('text') || ''
  if (!/^[0-9\s-]+$/.test(text)) return
  const code = text.replace(/[^0-9]/g, '')
  if (code.length < otpLength || code.length > 10 || busy) return
  event.preventDefault()
  otpInput.value = code
  onOtpInput()
})

function show(name, message = '') {
  clearTimeout(otpTimer)
  stage = name
  if (name === 'loading') dashboard.reset()
  document.body.dataset.accountStage = name
  syncActionSkeleton()
  if (name !== 'profile') {
    const dialog = $('#info')
    if (dialog.open) dialog.close()
  }
  const signupStep =
    ['setup', 'otp-review', 'email-review'].includes(name) ||
    (name === 'email' && signupMode) ||
    (name === 'otp' && challenge?.kind !== 'recovery' && (signupMode || challenge?.signup === true))
  $('#account-home').hidden = signupStep || name === 'signup-success'
  $('#signup-back').hidden = !signupStep || name === 'email-review'
  document.querySelectorAll('[data-pane]').forEach((pane) => {
    pane.hidden = pane.dataset.pane !== name
  })
  document.querySelectorAll('[data-mail]').forEach((el) => {
    el.textContent = email
  })
  const loginTitle = purchase === 'trial' ? 'Đăng nhập để dùng thử' : purchase ? 'Đăng nhập để mua gói' : 'Chào mừng trở lại'
  $('#title').textContent = name === 'email' ? (signupMode ? 'Đăng ký' : loginTitle) : titles[name]
  $('#status').textContent = message
  if (name === 'email') {
    displayInvite(inviteState)
    $('[name="email"]').value = email
    $('#email-continue').textContent = signupMode ? 'Đăng ký' : 'Tiếp tục bằng email'
    $('#to-signup').hidden = signupMode
    $('#to-login').hidden = !signupMode
  }
  if (name === 'otp') {
    otpInput.value = ''
    lastAutoOtp = otpDraft = ''
    setOtpTone('idle')
    paintOtp()
    $('#use-password').hidden = challenge?.kind === 'recovery' || signupMode || challenge?.signup === true
    if (challenge?.kind === 'recovery') $('#title').textContent = 'Xác minh để đặt lại mật khẩu'
    updateResend()
  }
}
function explain(error) {
  const messages = {
    invalid_credentials: 'Email hoặc mật khẩu chưa đúng.',
    invalid_otp: 'Mã không đúng. Vui lòng thử lại.',
    otp_expired: 'Mã không đúng hoặc đã hết hạn. Hãy kiểm tra lại hoặc yêu cầu mã mới.',
    over_email_send_rate_limit: 'Vui lòng chờ trước khi yêu cầu mã mới.',
    over_request_rate_limit: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.',
    weak_password: 'Mật khẩu chưa đủ mạnh. Hãy dùng mật khẩu dài hơn.',
    same_password: 'Hãy chọn một mật khẩu mới khác mật khẩu cũ.',
    email_address_invalid: 'Địa chỉ email này chưa hợp lệ.',
    email_not_confirmed: 'Bạn cần xác minh email bằng OTP.',
    email_address_not_authorized: 'Dịch vụ gửi email chưa cho phép gửi đến địa chỉ này.',
    provider_disabled: 'Đăng nhập Google chưa được bật.',
    insufficient_aal: 'Cần xác minh hai bước. Hãy tải lại trang và nhập mã từ ứng dụng xác thực.',
    mfa_verification_failed: 'Mã xác thực chưa đúng. Hãy nhập mã mới nhất trong ứng dụng xác thực.',
    mfa_challenge_expired: 'Mã đã hết hạn. Hãy nhập mã mới nhất trong ứng dụng xác thực.',
    session_expired: 'Phiên đăng nhập đã hết hạn. Vui lòng xác minh lại bằng email.',
    reauthentication_needed: 'Phiên xác minh đã cũ. Hãy đăng nhập lại bằng OTP.'
  }
  if (error.code === '23505') return 'Tên người dùng đã được sử dụng. Vui lòng chọn tên khác.'
  if (error.userMessage) return error.userMessage
  if (error.status === 429) return 'Đã đạt giới hạn yêu cầu. Vui lòng thử lại sau.'
  return messages[error.code] || 'Chưa hoàn tất. Kiểm tra kết nối và thử lại.'
}
function problem(message) {
  return Object.assign(new Error(message), { userMessage: message })
}
function syncActionSkeleton() {
  $('#account-action-loading').hidden = !busy || ['loading', 'otp'].includes(stage)
}
async function action(task) {
  if (busy) return
  busy = true
  syncActionSkeleton()
  const controls = [...document.querySelectorAll('[data-pane]:not([hidden]) button:not(:disabled)')]
  controls.forEach((b) => {
    b.disabled = true
  })
  $('#status').textContent = ''
  try {
    await task()
  } catch (error) {
    $('#status').textContent = explain(error)
  } finally {
    busy = false
    syncActionSkeleton()
    controls.forEach((b) => {
      b.disabled = false
    })
    updateResend()
  }
}
function submit(pane, handler) {
  const form = $('[data-pane="' + pane + '"]')
  form.onsubmit = (event) => {
    event.preventDefault()
    const method = event.submitter?.value
    action(() => handler(form, method))
  }
}
function updateResend() {
  if (stage !== 'otp') return
  const seconds = Math.max(0, Math.ceil(((challenge?.resendAt || 0) - Date.now()) / 1000))
  $('#resend').disabled = busy || seconds > 0
  $('#resend').textContent = seconds ? 'Gửi lại mã sau ' + seconds + ' giây' : 'Gửi lại mã OTP'
}
setInterval(updateResend, 1000)
function clearChallenge() {
  challenge = null
  sessionStorage.removeItem(pendingKey)
}
async function sendCode(kind, signup = false) {
  if (challenge?.email === email && challenge.kind === kind && challenge.resendAt > Date.now()) {
    if (challenge.signup !== signup) {
      challenge.signup = signup
      sessionStorage.setItem(pendingKey, JSON.stringify(challenge))
    }
    show('otp')
    return
  }
  sessionStorage.setItem(checkoutIntentKey, JSON.stringify({ ...intent, at: Date.now() }))
  if (kind === 'recovery') {
    unwrap(await client.auth.resetPasswordForEmail(email, { redirectTo: callbackUrl }))
  } else {
    await visitReady
    unwrap(
      await client.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true, emailRedirectTo: callbackUrl }
      })
    )
  }
  challenge = { kind, email, resendAt: Date.now() + 60000, signup }
  sessionStorage.setItem(pendingKey, JSON.stringify(challenge))
  show('otp', 'Đã gửi yêu cầu xác minh. Hãy kiểm tra hộp thư và thư rác.')
}
// A fragment identifies this tab's recovery flow. It never grants access.
// Supabase verifies the session, MFA level and password change on the server.
const resetForm = $('[data-pane="reset"]')
let recoverySession
let resetTimer
function clearReset() {
  clearTimeout(resetTimer)
  recoverySession = null
  sessionStorage.removeItem(resetKey)
  resetForm.reset()
  if (location.hash.startsWith('#reset=')) history.replaceState(null, '', location.pathname)
}
async function sessionFingerprint(session) {
  const bytes = new TextEncoder().encode(session.access_token)
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))))
}
async function openRecovery(session) {
  const id = crypto.randomUUID()
  const fingerprint = await sessionFingerprint(session)
  const expires = Date.now() + 10 * 60000
  sessionStorage.setItem(resetKey, JSON.stringify({ id, fingerprint, expires }))
  history.replaceState(null, '', location.pathname + '#reset=' + id)
}
async function validRecovery() {
  let flow
  try { flow = JSON.parse(sessionStorage.getItem(resetKey)) } catch { return false }
  if (!flow?.id || location.hash !== '#reset=' + flow.id || !(flow.expires > Date.now())) return false
  const { session } = unwrap(await client.auth.getSession())
  if (!session || session.user.id !== user?.id || flow.fingerprint !== await sessionFingerprint(session)) return false
  clearTimeout(resetTimer)
  resetTimer = setTimeout(() => { if (stage === 'reset' && !busy) expireReset() }, flow.expires - Date.now())
  return true
}
function expireReset() {
  clearReset()
  show('email', 'Yêu cầu đặt lại mật khẩu đã hết hạn hoặc không hợp lệ. Hãy yêu cầu mã mới.')
}
function totpFactor() {
  return user?.factors?.find(f => f.status === 'verified' && f.factor_type === 'totp')
}
async function loadProfile(message = '', afterSignup = false) {
  show('loading')
  try {
    user = unwrap(await client.auth.getUser()).user
    email = user.email
    if (recoverySession?.user.id === user.id) {
      await openRecovery(recoverySession)
      recoverySession = null
    }
    if (sessionStorage.getItem(resetKey) || location.hash.startsWith('#reset=')) {
      if (!(await validRecovery())) return expireReset()
      $('#reset-mfa').hidden = resetForm.elements.totp.disabled = !totpFactor()
      show('reset')
      return
    }
    const profile = unwrap(
      await client
        .from('customer_accounts')
        .select('username,display_name,avatar')
        .eq('user_id', user.id)
        .maybeSingle()
    )
    if (!profile) {
      await visitReady
      const google = user.app_metadata?.provider === 'google'
      $('#setup-password').hidden = google
      $('#setup-new-password').disabled = $('#setup-confirm-password').disabled = google
      paintSetupPassword()
      referralField.hidden = !invitesEnabled || inviteState === 'saved'
      referral.removeAttribute('aria-invalid')
      referralStatus.textContent = ''
      const form = $('[data-pane="setup"]')
      form.elements.name.value ||= user.user_metadata?.full_name || ''
      const reminders = {
        saved: 'Để ghi nhận lời mời, hãy hoàn tất hồ sơ ở tab này trong vòng 24 giờ kể từ khi nhận lời mời.',
        expired: 'Lời mời đã hết hạn. Bạn vẫn có thể hoàn tất hồ sơ hoặc nhập mã mới.'
      }
      show('setup', message || reminders[inviteState])
      return
    }
    await visitReady
    const binding = invitesEnabled ? await bindInvite() : 'none'
    if (binding) displayInvite()
    if (intent.connectGold === true) {
      location.replace('/?connect=gold#gold-connect')
      return
    }
    if (purchase) {
      location.replace('/?resume=' + encodeURIComponent(purchase) + '#pricing')
      return
    }
    dashboard.display(profile)
    if (afterSignup && !goldWalletToken && !walletRequested && !ordersRequested && !inviteRequested) {
      $('#signup-success-name').textContent = profile.display_name
      const inviteMessages = {
        bound: 'Đã ghi nhận lời mời. Kích hoạt Gold hoặc dùng thử để người mời được tính lượt.',
        expired: 'Lời mời đã quá hạn 24 giờ nên không được tính.',
        ineligible: 'Lượt giới thiệu này không đủ điều kiện để được tính.'
      }
      show('signup-success', binding ? inviteMessages[binding] : 'Chưa ghi nhận được lời mời. Hãy mở lại trang tài khoản trong vòng 24 giờ kể từ khi nhận lời mời để thử lại.')
      $('#title').focus({ preventScroll: true })
      window.scrollTo(0, 0)
    } else {
      show('profile', message)
      if (goldWalletToken) openGoldWallet(state, goldWalletToken)
    }
  } catch (error) {
    if (error.status === 401 || error.status === 403 || error.name === 'AuthSessionMissingError') {
      await client.auth.signOut({ scope: 'local' })
      show('email', 'Phiên đăng nhập đã hết hạn.')
    } else show('retry', explain(error))
  }
}
submit('email', async (form, method) => {
  email = form.elements.email.value.trim().toLowerCase()
  if (method === 'password') {
    show('password')
    return
  }
  if (await prepareSignup()) await sendCode('email', signupMode)
})
submit('otp', async (form) => {
  clearTimeout(otpTimer)
  if (!challenge) {
    show('email')
    return
  }
  const recovery = challenge.kind === 'recovery'
  const token = form.elements.code.value.trim()
  lastAutoOtp = token
  setOtpTone('busy')
  let data
  try {
    data = unwrap(await client.auth.verifyOtp({ email, token, type: recovery ? 'recovery' : 'email' }))
    if (!data.session || !data.user) throw problem('Chưa nhận được phiên đăng nhập. Vui lòng thử lại.')
  } catch (error) {
    setOtpTone(error.code === 'otp_expired' || error.code === 'invalid_otp' ? 'bad' : 'idle')
    throw error
  }
  if (recovery) recoverySession = data.session
  clearChallenge()
  setOtpTone('ok')
  $('#title').textContent = 'Đã xác thực'
  $('#status').textContent = 'Xác thực thành công.'
  await loadProfile()
})
submit('password', async (form) => {
  unwrap(await client.auth.signInWithPassword({ email, password: form.elements.password.value }))
  form.reset()
  clearChallenge()
  await loadProfile()
})
submit('reset', async (form) => {
  if (form.elements.password.value !== form.elements.confirm.value) throw problem('Hai mật khẩu chưa khớp.')
  if (!(await validRecovery())) return expireReset()
  const factor = totpFactor()
  if (factor && !form.elements.totp.disabled) {
    const code = form.elements.totp.value
    form.elements.totp.value = ''
    const verified = unwrap(await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code }))
    if (!verified?.access_token || verified.user?.id !== user.id) return expireReset()
    // Verification rotates the token. Keep the original deadline for a password retry.
    const flow = JSON.parse(sessionStorage.getItem(resetKey))
    if (!flow || location.hash !== '#reset=' + flow.id || !(flow.expires > Date.now())) return expireReset()
    flow.fingerprint = await sessionFingerprint(verified)
    sessionStorage.setItem(resetKey, JSON.stringify(flow))
    $('#reset-mfa').hidden = form.elements.totp.disabled = true
  }
  if (!(await validRecovery())) return expireReset()
  unwrap(await client.auth.updateUser({ password: form.elements.password.value }))
  clearReset()
  await loadProfile('Đã lưu mật khẩu mới.')
})
async function prepareAvatar(file) {
  if (!file) return null
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw problem('Chọn ảnh JPG, PNG hoặc WebP nhỏ hơn 5 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 160
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fffaf0'
    ctx.fillRect(0, 0, 160, 160)
    ctx.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      160,
      160
    )
    return canvas.toDataURL('image/jpeg', 0.84)
  } finally {
    URL.revokeObjectURL(url)
  }
}
function setupPasswordRating(value) {
  const length = Array.from(value).length
  const upper = /\p{Lu}/u.test(value)
  const lower = /\p{Ll}/u.test(value)
  const valid = length >= 8 && upper && lower
  const variety = Number(/\p{N}/u.test(value)) + Number(/[^\p{L}\p{N}\s]/u.test(value))
  const distinct = new Set(Array.from(value.toLowerCase())).size
  const level = !value
    ? 0
    : !valid || distinct < 5
      ? 1
      : length >= 14 && distinct >= 9 && (variety > 0 || length >= 18)
        ? 4
        : length >= 11 && distinct >= 7 && (variety > 0 || length >= 13)
          ? 3
          : 2
  return { length: length >= 8, upper, lower, valid, level }
}
function paintSetupPassword() {
  const input = $('#setup-new-password')
  const confirm = $('#setup-confirm-password')
  const rating = setupPasswordRating(input.value)
  const meter = $('#pw-strength')
  meter.dataset.level = String(rating.level)
  const caption = ['Chưa nhập', 'Yếu', 'Trung bình', 'Mạnh', 'Rất mạnh'][rating.level]
  const status = $('#pw-strength-status')
  if (status.textContent !== caption) status.textContent = caption
  for (const key of ['length', 'upper', 'lower'])
    $('[data-rule="' + key + '"]').dataset.met = String(rating[key])
  input.setCustomValidity(
    !input.disabled && input.value && !rating.valid
      ? 'Mật khẩu cần ít nhất 8 ký tự, 1 chữ hoa và 1 chữ thường.'
      : ''
  )
  const match = $('#pw-match')
  const mismatch = !confirm.disabled && confirm.value && confirm.value !== input.value
  confirm.setCustomValidity(mismatch ? 'Hai mật khẩu chưa khớp.' : '')
  const message =
    !confirm.disabled && confirm.value ? (mismatch ? 'Hai mật khẩu chưa khớp.' : 'Mật khẩu đã khớp.') : ''
  if (match.textContent !== message) match.textContent = message
  match.dataset.state = message ? (mismatch ? 'no' : 'yes') : ''
}
$('#setup-new-password').addEventListener('input', paintSetupPassword)
$('#setup-confirm-password').addEventListener('input', paintSetupPassword)
function setSetupPasswordVisible(visible) {
  const input = $('#setup-new-password')
  const button = $('#setup-password-toggle')
  input.type = visible ? 'text' : 'password'
  button.textContent = visible ? 'Ẩn' : 'Hiện'
  button.setAttribute('aria-label', visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu')
  button.setAttribute('aria-pressed', String(visible))
}
$('#setup-password-toggle').onclick = () =>
  setSetupPasswordVisible($('#setup-new-password').type === 'password')
$('[name="photo"]').onchange = async (event) => {
  const field = event.target
  const version = ++avatarVersion
  avatar = prepareAvatar(field.files[0])
  try {
    const src = await avatar
    if (version !== avatarVersion) return
    const preview = $('#avatar-preview')
    preview.hidden = !src
    if (src) preview.src = src
    $('#setup-photo-action').textContent = src ? 'Đổi ảnh' : 'Chọn ảnh'
    $('#status').textContent = ''
  } catch (error) {
    if (version !== avatarVersion) return
    field.value = ''
    avatar = null
    $('#avatar-preview').hidden = true
    $('#setup-photo-action').textContent = 'Chọn ảnh'
    $('#status').textContent =
      error.userMessage || 'Không đọc được ảnh này. Bạn có thể chọn ảnh khác hoặc bỏ qua.'
  }
}
submit('setup', async (form) => {
  const name = form.elements.name.value.trim()
  if (!name) throw problem('Hãy nhập tên hiển thị.')
  let manualCode = ''
  if (invitesEnabled && !referralField.hidden) {
    manualCode = referral.value.trim()
    if (manualCode) {
      referral.readOnly = true
      const check = await checkInviteCode(manualCode)
      referral.readOnly = false
      if (check !== 'ok') {
        referralStatus.textContent = check === 'invalid'
          ? 'Mã giới thiệu không hợp lệ. Hãy kiểm tra lại hoặc xóa mã để tiếp tục.'
          : 'Chưa kiểm tra được mã giới thiệu. Hãy thử lại hoặc xóa mã để tiếp tục.'
        referral.setAttribute('aria-invalid', 'true')
        referral.focus()
        return
      }
    }
  }
  const photo = await avatar
  const password = form.elements.password
  if (!password.disabled) {
    if (!setupPasswordRating(password.value).valid)
      throw problem('Mật khẩu cần ít nhất 8 ký tự, 1 chữ hoa và 1 chữ thường.')
    if (password.value !== form.elements.confirm.value) throw problem('Hai mật khẩu chưa khớp.')
    const result = await client.auth.updateUser({ password: password.value })
    // A previous attempt may already have saved the password before a username conflict.
    if (result.error && result.error.code !== 'same_password') throw result.error
  }
  const result = await client.from('customer_accounts').insert({
    user_id: user.id,
    display_name: name,
    username: form.elements.username.value.trim().toLowerCase(),
    avatar: photo
  })
  if (result.error?.code === '23505') {
    const existing = unwrap(
      await client.from('customer_accounts').select('user_id').eq('user_id', user.id).maybeSingle()
    )
    if (!existing) throw result.error
  } else unwrap(result)
  if (manualCode) saveSetupInvite(manualCode)
  form.reset()
  avatar = null
  $('#avatar-preview').hidden = true
  $('#setup-photo-action').textContent = 'Chọn ảnh'
  setSetupPasswordVisible(false)
  paintSetupPassword()
  await loadProfile('', true)
})
$('#resend').onclick = () => action(() => sendCode(challenge.kind, challenge.signup === true))
$('#use-password').onclick = () => show('password')
$('#use-otp').onclick = () => action(() => sendCode('email'))
$('#forgot').onclick = $('#reset-account').onclick = () => action(() => sendCode('recovery'))
let signupStepMotion
function animateSignupStep(backward) {
  signupStepMotion?.cancel()
  if (reduceMotion.matches) return
  const pane = $('[data-pane="' + stage + '"]')
  if (typeof pane.animate !== 'function') return
  signupStepMotion = pane.animate(
    [
      { opacity: 0.74, transform: 'translateX(' + (backward ? -8 : 8) + 'px)' },
      { opacity: 1, transform: 'translateX(0)' }
    ],
    { duration: 145, easing: 'cubic-bezier(.18,.72,.27,1)' }
  )
}
function returnToEmail(focusInput = true) {
  if (stage === 'otp' && challenge?.kind === 'email' && challenge.signup === true) signupMode = true
  show('email')
  $(focusInput ? '[name="email"]' : '#title').focus({ preventScroll: true })
  animateSignupStep(true)
}
document.querySelectorAll('[data-back]').forEach(
  (b) =>
    (b.onclick = () => {
      if (!busy) returnToEmail()
    })
)
function moveSignupStep(next, backward = false) {
  show(next)
  $('#title').focus({ preventScroll: true })
  animateSignupStep(backward)
}
$('#signup-back').onclick = () => {
  if (busy) return
  if (stage === 'setup') {
    setSetupPasswordVisible(false)
    moveSignupStep('otp-review', true)
  } else if (stage === 'otp-review') moveSignupStep('email-review', true)
  else if (stage === 'otp') returnToEmail(false)
  else if (stage === 'email' && signupMode) {
    signupMode = false
    const url = new URL(location.href)
    url.searchParams.delete('mode')
    history.replaceState(null, '', url)
    returnToEmail(false)
  }
}
$('#from-email-review').onclick = () => moveSignupStep('otp-review')
$('#from-otp-review').onclick = () => moveSignupStep('setup')
document.querySelectorAll('[data-signout]').forEach((b) => (b.onclick = () => dashboard.logout()))
$('#retry').onclick = () => action(init)

// Google is configured in production. Reconcile in the background without gating first paint.
async function checkGoogleAvailability() {
  try {
    const response = await fetch(authUrl + '/auth/v1/settings', {
      headers: { apikey: publicKey },
      cache: 'no-store'
    })
    if (!response.ok || (await response.json()).external?.google !== false) return
    $('#google').hidden = true
    $('#google-divider').hidden = true
  } catch {
    // Email login works independently of provider discovery.
  }
}
$('#google').onclick = () =>
  action(async () => {
    if ($('#google').hidden) return
    if (!(await prepareSignup())) return
    sessionStorage.setItem(checkoutIntentKey, JSON.stringify({ ...intent, at: Date.now() }))
    unwrap(await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callbackUrl } }))
  })
async function signOut() {
  unwrap(await client.auth.signOut({ scope: 'local' }))
  sessionStorage.removeItem(resetKey)
  clearChallenge()
  signupMode = false
  if (location.search || location.hash) history.replaceState(null, '', location.pathname)
  user = null
  show('email', 'Đã đăng xuất.')
  window.scrollTo(0, 0)
  $('#title').focus({ preventScroll: true })
}

// A verified previous history entry can restore the existing home document and scroll.
for (const link of document.querySelectorAll('a[href="/"]'))
  link.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    try {
      sessionStorage.setItem('ha-home-visited-v1', '1')
    } catch {}
    const nav = globalThis.navigation
    const index = nav?.currentEntry?.index
    if (!(index > 0) || !nav.canGoBack) return
    const previous = nav.entries().find((entry) => entry.index === index - 1)
    if (!previous?.url) return
    const url = new URL(previous.url)
    if (url.origin !== location.origin || url.pathname !== '/' || url.search) return
    event.preventDefault()
    nav.back().finished.catch(() => {
      location.assign(link.href)
    })
  })

client.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY' && session) recoverySession = session
  if (event === 'SIGNED_OUT') {
    clearReset()
    user = null
    dashboard.reset()
    $('#invite-entry').hidden = true
    document.querySelector('#ha-private-dialog')?.remove()
    document.querySelector('.ha-admin')?.haAdminClose?.()
    try {
      sessionStorage.removeItem(checkoutIntentKey)
    } catch {}
    show('email')
  }
})
async function init() {
  try {
    const params = new URLSearchParams(location.search)
    const fragment = new URLSearchParams(location.hash.slice(1))
    const callbackError = ['error', 'error_description', 'access_token', 'refresh_token', 'token_hash']
      .some(key => params.has(key) || fragment.has(key))
    const { session } = unwrap(await client.auth.getSession())
    if (!session) clearReset()
    if (params.has('code') || fragment.has('code') || callbackError) history.replaceState(null, '', location.pathname)
    if (session) {
      // A recovery challenge may be in progress while the old session is still active.
      if (
        challenge?.kind === 'recovery' &&
        !recoverySession && !sessionStorage.getItem(resetKey) &&
        challenge.email === session.user.email
      ) {
        email = challenge.email
        show('otp')
        return
      }
      clearChallenge()
      await loadProfile()
    } else if (callbackError) show('email', 'Yêu cầu xác minh đã bị hủy hoặc hết hạn. Bạn có thể thử lại.')
    else if (challenge?.email && Date.now() - challenge.resendAt < 3600000) show('otp')
    else {
      clearChallenge()
      if (!$('[data-pane="email"]').hidden) email = $('[name="email"]').value
      show('email')
    }
  } catch (error) {
    show('retry', explain(error))
  }
}
const checkoutIntentKey = 'ha-private-checkout-intent'
const isOrderToken = (t) =>
  typeof t === 'string' && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(t)
const walletReturn = new URLSearchParams(location.search).get('walletOrder')
if (walletReturn && /^\d+$/.test(walletReturn)) history.replaceState(null, '', location.pathname + '#wallet')

const params = new URLSearchParams(location.search)
const activeToken = new URLSearchParams(location.hash.slice(1)).get('goldWallet')
let intent = {
  purchase: purchasePlan(params.get('purchase')),
  connectGold: params.get('connect') === 'gold',
  token: isOrderToken(activeToken) ? activeToken : null,
  wallet: location.hash === '#wallet' || params.get('view') === 'wallet',
  invite: params.get('view') === 'invite',
  orders: location.hash === '#orders' || params.get('view') === 'orders'
}
try {
  if (params.has('code')) {
    const saved = JSON.parse(sessionStorage.getItem(checkoutIntentKey))
    sessionStorage.removeItem(checkoutIntentKey)
    if (saved && Date.now() - saved.at < 15 * 60000) intent = saved
  }
} catch {}
// A saved OAuth redirect may predate the pause.
if (!invitesEnabled) intent.invite = false
const purchase = purchasePlan(intent.purchase)
const goldWalletToken = isOrderToken(intent.token) ? intent.token : null
const { wallet: walletRequested, orders: ordersRequested, invite: inviteRequested } = intent
const state = {
  get user() {
    return user
  },
  get busy() {
    return busy
  },
  get stage() {
    return stage
  }
}
const dashboard = setupDashboard(state, {
  signOut,
  explain,
  prepareAvatar,
  walletReturn,
  initialView: walletRequested ? 'wallet' : ordersRequested ? 'orders' : inviteRequested ? 'invite' : 'home'
})
for (const id of ['to-login', 'to-signup']) {
  const link = $('#' + id + ' a')
  const url = new URL(link.href)
  if (walletRequested || ordersRequested)
    url.searchParams.set('view', ordersRequested ? 'orders' : 'wallet')
  if (inviteRequested) url.searchParams.set('view', 'invite')
  if (intent.connectGold === true) url.searchParams.set('connect', 'gold')
  if (purchase) url.searchParams.set('purchase', purchase)
  if (goldWalletToken) url.hash = 'goldWallet=' + goldWalletToken
  link.href = url.href
}
checkGoogleAvailability()
init().then(() => $('[data-pane="email"]').dispatchEvent(new Event('auth-ready')))
