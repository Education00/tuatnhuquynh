const walletReturn = new URLSearchParams(location.search).get('walletOrder')
if (walletReturn && /^\d+$/.test(walletReturn)) history.replaceState(null,'',location.pathname + '#wallet')
const authUrl = 'https://kvhqzctzfaukormgtbov.supabase.co'
const publicKey = 'sb_publishable_3vAcVmxLsy0T3rFACzDzUg_zqy71KVe'
const client = window.supabase.createClient(authUrl, publicKey, {
  auth: { flowType: 'pkce', storageKey: 'huuanh-account-session' }
})

const $ = selector => document.querySelector(selector)
const callbackUrl = new URL('/tai-khoan/', location.origin).href
let signupMode = new URLSearchParams(location.search).get('mode') === 'signup'
const pendingKey = 'huuanh-account-challenge'
const resetKey = 'huuanh-account-reset'
const titles = {
  email:signupMode?'Đăng ký':'Đăng nhập',password:'Đăng nhập bằng mật khẩu',otp:'Xác minh email',
  'email-review':'Email đăng ký','otp-review':'Xác minh email',
  setup:'Hoàn tất hồ sơ',reset:'Đặt lại mật khẩu',profile:'Tài khoản của bạn','signup-success':'Tạo tài khoản thành công!',
  loading:'Đang tải tài khoản…',retry:'Chưa tải được tài khoản'
}
let challenge
try { challenge = JSON.parse(sessionStorage.getItem(pendingKey)) } catch {}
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
  $('#otp-label').textContent = tone === 'busy' ? 'Đang xác thực' : tone === 'ok' ? 'Đã xác thực' : 'Xác thực mã'
}
function paintOtp(animate = false) {
  const value = otpInput.value
  const caret = Math.min(otpLength - 1, otpInput.selectionStart ?? value.length)
  otpForm.classList.toggle('otp-plain', value.length > otpLength)
  otpForm.style.setProperty('--otp-progress', Math.min(1, value.length / otpLength))
  otpForm.dataset.otpComplete = String(value.length >= otpLength)
  otpCells.forEach((cell,index) => {
    const digit = value[index] || ''
    const changed = cell.textContent !== digit
    if (changed) cell.textContent = digit
    cell.classList.toggle('is-filled', Boolean(digit))
    cell.classList.toggle('is-current', caret === index)
    if (changed) {
      otpMotion.get(cell)?.cancel()
      if (animate && digit && !reduceMotion.matches && typeof cell.animate === 'function') {
        otpMotion.set(cell, cell.animate([
          {transform:'translateY(0) scale(.99)',offset:0,easing:'cubic-bezier(.25,.7,.35,1)'},
          {transform:'translateY(-3px) scale(1.024)',offset:.42,easing:'cubic-bezier(.2,.65,.3,1)'},
          {transform:'translateY(0) scale(1)',offset:1}
        ],{duration:185}))
      }
    }
  })
}
function onOtpInput() {
  if (stage !== 'otp' || busy) return
  clearTimeout(otpTimer)
  const raw = otpInput.value
  const value = raw.replace(/[^0-9]/g,'').slice(0,10)
  if (raw !== value) {
    const caret = raw.slice(0,otpInput.selectionStart ?? raw.length).replace(/[^0-9]/g,'').length
    otpInput.value = value
    otpInput.setSelectionRange(caret,caret)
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
  if (value.length !== otpLength || value === lastAutoOtp || typeof otpForm.requestSubmit !== 'function') return
  otpTimer = setTimeout(() => {
    if (stage === 'otp' && challenge && !busy && otpInput.value === value && lastAutoOtp !== value) {
      lastAutoOtp = value
      otpForm.requestSubmit()
    }
  },65)
}
otpForm.dataset.otpEnhanced = 'true'
otpInput.addEventListener('input',onOtpInput)
for (const event of ['click','keyup','focus']) otpInput.addEventListener(event,() => paintOtp())
otpInput.addEventListener('paste',event => {
  const text = event.clipboardData?.getData('text') || ''
  if (!/^[0-9\s-]+$/.test(text)) return
  const code = text.replace(/[^0-9]/g,'')
  if (code.length < otpLength || code.length > 10 || busy) return
  event.preventDefault()
  otpInput.value = code
  onOtpInput()
})

function show(name,message='') {
  clearTimeout(otpTimer)
  stage = name
  const loading = name === 'loading'
  const profilePane = $('[data-pane="profile"]')
  profilePane.inert = loading
  if (loading) {
    profilePane.setAttribute('aria-hidden','true')
    haEntrance?.cancel()
    renderHaView('home')
  } else profilePane.removeAttribute('aria-hidden')
  document.body.dataset.accountStage = name
  syncActionSkeleton()
  if (name !== 'profile') {
    const dialog = $('#info')
    if (dialog.open) dialog.close()
  }
  const signupStep = ['setup','otp-review','email-review'].includes(name)
    || (name === 'email' && signupMode)
    || (name === 'otp' && challenge?.kind !== 'recovery' && (signupMode || challenge?.signup === true))
  $('#account-home').hidden = signupStep || name === 'signup-success'
  $('#signup-back').hidden = !signupStep || name === 'email-review'
  document.querySelectorAll('[data-pane]').forEach(pane => {
    pane.hidden = pane.dataset.pane !== name && !(loading && pane === profilePane)
  })
  document.querySelectorAll('[data-mail]').forEach(el => { el.textContent = email })
  $('#title').textContent = titles[name]
  $('#status').textContent = message
  if (name === 'email') {
    $('[name="email"]').value = email
    $('#email-continue').textContent = signupMode ? 'Đăng ký' : 'Tiếp tục'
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
    invalid_credentials:'Email hoặc mật khẩu chưa đúng.',
    invalid_otp:'Mã không đúng. Vui lòng thử lại.',
    otp_expired:'Mã không đúng hoặc đã hết hạn. Hãy kiểm tra lại hoặc yêu cầu mã mới.',
    over_email_send_rate_limit:'Bạn đã yêu cầu mã quá nhanh. Vui lòng chờ rồi thử lại.',
    over_request_rate_limit:'Bạn thao tác quá nhanh. Vui lòng thử lại sau.',
    weak_password:'Mật khẩu chưa đủ mạnh. Hãy dùng mật khẩu dài hơn.',
    same_password:'Hãy chọn một mật khẩu mới khác mật khẩu cũ.',
    email_address_invalid:'Địa chỉ email này chưa hợp lệ.',
    email_not_confirmed:'Bạn cần xác minh email bằng OTP.',
    email_address_not_authorized:'Dịch vụ gửi email chưa cho phép gửi đến địa chỉ này.',
    provider_disabled:'Đăng nhập Google chưa được bật.',
    reauthentication_needed:'Phiên xác minh đã cũ. Hãy đăng nhập lại bằng OTP.'
  }
  if (error.code === '23505') return 'Username đã có người dùng. Hãy chọn tên khác.'
  if (error.userMessage) return error.userMessage
  if (error.status === 429) return 'Đã đạt giới hạn yêu cầu. Vui lòng thử lại sau.'
  return messages[error.code] || 'Chưa hoàn tất. Kiểm tra kết nối và thử lại.'
}
function problem(message) { return Object.assign(new Error(message), {userMessage:message}) }
function unwrap(result) {
  if (result.error) throw result.error
  return result.data
}
function syncActionSkeleton() {
  $('#account-action-loading').hidden = !busy || ['loading','otp'].includes(stage)
}
async function action(task) {
  if (busy) return
  busy = true
  syncActionSkeleton()
  const controls = [...document.querySelectorAll('[data-pane]:not([hidden]) button:not(:disabled)')]
  controls.forEach(b => { b.disabled = true })
  $('#status').textContent = ''
  try { await task() }
  catch (error) { $('#status').textContent = explain(error) }
  finally {
    busy = false
    syncActionSkeleton()
    controls.forEach(b => { b.disabled = false })
    updateResend()
  }
}
function submit(pane,handler) {
  const form = $('[data-pane="'+pane+'"]')
  form.onsubmit = event => {
    event.preventDefault()
    const method = event.submitter?.value
    action(() => handler(form,method))
  }
}
function updateResend() {
  if (stage !== 'otp') return
  const seconds = Math.max(0,Math.ceil(((challenge?.resendAt || 0)-Date.now())/1000))
  $('#resend').disabled = busy || seconds > 0
  $('#resend').textContent = seconds ? 'Gửi lại mã sau '+seconds+' giây' : 'Gửi lại mã OTP'
}
setInterval(updateResend,1000)
function clearChallenge() {
  challenge = null
  sessionStorage.removeItem(pendingKey)
}
async function sendCode(kind, signup = false) {
  if (challenge?.email === email && challenge.kind === kind && challenge.resendAt > Date.now()) {
    if (challenge.signup !== signup) {
      challenge.signup = signup
      sessionStorage.setItem(pendingKey,JSON.stringify(challenge))
    }
    show('otp')
    return
  }
  if (kind === 'recovery') {
    unwrap(await client.auth.resetPasswordForEmail(email,{redirectTo:callbackUrl}))
  } else {
    unwrap(await client.auth.signInWithOtp({email,options:{shouldCreateUser:true,emailRedirectTo:callbackUrl}}))
  }
  challenge = {kind,email,resendAt:Date.now()+60000,signup}
  sessionStorage.setItem(pendingKey,JSON.stringify(challenge))
  show('otp','Đã gửi yêu cầu xác minh. Hãy kiểm tra hộp thư và thư rác.')
}
async function loadProfile(message='', afterSignup=false) {
  show('loading')
  try {
    user = unwrap(await client.auth.getUser()).user
    email = user.email
    if (sessionStorage.getItem(resetKey) === user.id) { show('reset');return }
    const profile = unwrap(await client.from('customer_accounts')
      .select('username,display_name,avatar').eq('user_id',user.id).maybeSingle())
    if (!profile) {
      const google = user.app_metadata?.provider === 'google'
      $('#setup-password').hidden = google
      $('#setup-new-password').disabled = $('#setup-confirm-password').disabled = google
      paintSetupPassword()
      const form = $('[data-pane="setup"]')
      form.elements.name.value ||= user.user_metadata?.full_name || ''
      show('setup',message)
      return
    }
    setDashboardProfile(profile)
    if (afterSignup) {
      $('#signup-success-name').textContent = profile.display_name
      show('signup-success')
      $('#title').focus({preventScroll:true})
      window.scrollTo(0,0)
    } else {
      show('profile',message)
      if (goldWalletToken) openGoldWallet()
      else if (adminRequested) openOwnerConsole()
    }
  } catch (error) {
    if (error.status === 401 || error.status === 403 || error.name === 'AuthSessionMissingError') {
      await client.auth.signOut({scope:'local'})
      show('email','Phiên đăng nhập đã hết hạn.')
    } else show('retry',explain(error))
  }
}
submit('email',async (form,method) => {
  email = form.elements.email.value.trim().toLowerCase()
  if (method === 'password') { show('password');return }
  await sendCode('email',signupMode)
})
submit('otp',async form => {
  clearTimeout(otpTimer)
  if (!challenge) {show('email');return}
  const recovery = challenge.kind === 'recovery'
  const token = form.elements.code.value.trim()
  lastAutoOtp = token
  setOtpTone('busy')
  let data
  try {
    data = unwrap(await client.auth.verifyOtp({email,token,type:recovery?'recovery':'email'}))
    if (!data.session || !data.user) throw problem('Chưa nhận được phiên đăng nhập. Vui lòng thử lại.')
  } catch (error) {
    setOtpTone(error.code === 'otp_expired' || error.code === 'invalid_otp' ? 'bad' : 'idle')
    throw error
  }
  if (recovery) sessionStorage.setItem(resetKey,data.user.id)
  clearChallenge()
  setOtpTone('ok')
  $('#title').textContent = 'Đã xác thực'
  $('#status').textContent = 'Xác thực thành công.'
  await loadProfile()
})
submit('password',async form => {
  unwrap(await client.auth.signInWithPassword({email,password:form.elements.password.value}))
  form.reset()
  clearChallenge()
  await loadProfile()
})
submit('reset',async form => {
  if (form.elements.password.value !== form.elements.confirm.value) throw problem('Hai mật khẩu chưa khớp.')
  unwrap(await client.auth.updateUser({password:form.elements.password.value}))
  form.reset()
  sessionStorage.removeItem(resetKey)
  await loadProfile('Đã lưu mật khẩu mới.')
})
async function prepareAvatar(file) {
  if (!file) return null
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 5*1024*1024)
    throw problem('Chọn ảnh JPG, PNG hoặc WebP nhỏ hơn 5 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const side = Math.min(image.naturalWidth,image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 160
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fffaf0'
    ctx.fillRect(0,0,160,160)
    ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,160,160)
    return canvas.toDataURL('image/jpeg',.84)
  } finally { URL.revokeObjectURL(url) }
}
function setupPasswordRating(value) {
  const length = Array.from(value).length
  const upper = /\p{Lu}/u.test(value)
  const lower = /\p{Ll}/u.test(value)
  const valid = length >= 8 && upper && lower
  const variety = Number(/\p{N}/u.test(value)) + Number(/[^\p{L}\p{N}\s]/u.test(value))
  const distinct = new Set(Array.from(value.toLowerCase())).size
  const level = !value ? 0 : !valid || distinct < 5 ? 1
    : length >= 14 && distinct >= 9 && (variety > 0 || length >= 18) ? 4
    : length >= 11 && distinct >= 7 && (variety > 0 || length >= 13) ? 3 : 2
  return {length:length >= 8,upper,lower,valid,level}
}
function paintSetupPassword() {
  const input = $('#setup-new-password')
  const confirm = $('#setup-confirm-password')
  const rating = setupPasswordRating(input.value)
  const meter = $('#pw-strength')
  meter.dataset.level = String(rating.level)
  const caption = ['Chưa nhập','Yếu','Trung bình','Mạnh','Rất mạnh'][rating.level]
  const status = $('#pw-strength-status')
  if (status.textContent !== caption) status.textContent = caption
  for (const key of ['length','upper','lower']) $('[data-rule="'+key+'"]').dataset.met = String(rating[key])
  input.setCustomValidity(!input.disabled && input.value && !rating.valid ? 'Mật khẩu cần ít nhất 8 ký tự, 1 chữ hoa và 1 chữ thường.' : '')
  const match = $('#pw-match')
  const mismatch = !confirm.disabled && confirm.value && confirm.value !== input.value
  confirm.setCustomValidity(mismatch ? 'Hai mật khẩu chưa khớp.' : '')
  const message = !confirm.disabled && confirm.value ? (mismatch ? 'Hai mật khẩu chưa khớp.' : 'Mật khẩu đã khớp.') : ''
  if (match.textContent !== message) match.textContent = message
  match.dataset.state = message ? (mismatch ? 'no' : 'yes') : ''
}
$('#setup-new-password').addEventListener('input',paintSetupPassword)
$('#setup-confirm-password').addEventListener('input',paintSetupPassword)
function setSetupPasswordVisible(visible) {
  const input = $('#setup-new-password')
  const button = $('#setup-password-toggle')
  input.type = visible ? 'text' : 'password'
  button.textContent = visible ? 'Ẩn' : 'Hiện'
  button.setAttribute('aria-label', visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu')
  button.setAttribute('aria-pressed', String(visible))
}
$('#setup-password-toggle').onclick = () => setSetupPasswordVisible($('#setup-new-password').type === 'password')
$('[name="photo"]').onchange = async event => {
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
    $('#status').textContent = error.userMessage || 'Không đọc được ảnh này. Bạn có thể chọn ảnh khác hoặc bỏ qua.'
  }
}
submit('setup',async form => {
  const name = form.elements.name.value.trim()
  if (!name) throw problem('Hãy nhập tên hiển thị.')
  const photo = await avatar
  const password = form.elements.password
  if (!password.disabled) {
    if (!setupPasswordRating(password.value).valid) throw problem('Mật khẩu cần ít nhất 8 ký tự, 1 chữ hoa và 1 chữ thường.')
    if (password.value !== form.elements.confirm.value) throw problem('Hai mật khẩu chưa khớp.')
    const result = await client.auth.updateUser({password:password.value})
    // A previous attempt may already have saved the password before a username conflict.
    if (result.error && result.error.code !== 'same_password') throw result.error
  }
  const result = await client.from('customer_accounts').insert({
    user_id:user.id,display_name:name,username:form.elements.username.value.trim().toLowerCase(),avatar:photo
  })
  if (result.error?.code === '23505') {
    const existing = unwrap(await client.from('customer_accounts').select('user_id').eq('user_id',user.id).maybeSingle())
    if (!existing) throw result.error
  } else unwrap(result)
  form.reset()
  avatar = null
  $('#avatar-preview').hidden = true
  $('#setup-photo-action').textContent = 'Chọn ảnh'
  setSetupPasswordVisible(false)
  paintSetupPassword()
  await loadProfile('',true)
})
$('#resend').onclick = () => action(() => sendCode(challenge.kind,challenge.signup === true))
$('#use-password').onclick = () => show('password')
$('#use-otp').onclick = () => action(() => sendCode('email'))
$('#forgot').onclick = $('#reset-account').onclick = () => action(() => sendCode('recovery'))
let signupStepMotion
function animateSignupStep(backward) {
  signupStepMotion?.cancel()
  if (reduceMotion.matches) return
  const pane = $('[data-pane="' + stage + '"]')
  if (typeof pane.animate !== 'function') return
  signupStepMotion = pane.animate([
    {opacity:.74,transform:'translateX(' + (backward ? -8 : 8) + 'px)'},
    {opacity:1,transform:'translateX(0)'}
  ], {duration:145,easing:'cubic-bezier(.18,.72,.27,1)'})
}
function returnToEmail(focusInput = true) {
  if (stage === 'otp' && challenge?.kind === 'email' && challenge.signup === true) signupMode = true
  show('email')
  $(focusInput ? '[name="email"]' : '#title').focus({preventScroll:true})
  animateSignupStep(true)
}
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => {
  if (!busy) returnToEmail()
})
function moveSignupStep(next,backward = false) {
  show(next)
  $('#title').focus({preventScroll:true})
  animateSignupStep(backward)
}
$('#signup-back').onclick = () => {
  if (busy) return
  if (stage === 'setup') {
    setSetupPasswordVisible(false)
    moveSignupStep('otp-review',true)
  } else if (stage === 'otp-review') moveSignupStep('email-review',true)
  else if (stage === 'otp') returnToEmail(false)
  else if (stage === 'email' && signupMode) {
    signupMode = false
    const url = new URL(location.href)
    url.searchParams.delete('mode')
    history.replaceState(null,'',url)
    returnToEmail(false)
  }
}
$('#from-email-review').onclick = () => moveSignupStep('otp-review')
$('#from-otp-review').onclick = () => moveSignupStep('setup')
document.querySelectorAll('[data-signout]').forEach(b => b.onclick = () => openHaInfo('logout'))
$('#retry').onclick = () => action(init)
$('#google').onclick = () => action(async () => {
  const settings = await fetch(authUrl+'/auth/v1/settings',{headers:{apikey:publicKey},cache:'no-store'})
  if (!settings.ok) throw new Error('settings')
  if (!(await settings.json()).external?.google) throw problem('Google chưa được bật cho cửa hàng. Bạn có thể tiếp tục bằng email.')
  unwrap(await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:callbackUrl}}))
})
// Dashboard navigation and dialogs are local UI; account identity comes from getUser().
const ha = $('#account-dashboard')
const haViews = [...ha.querySelectorAll('[data-view]')]
const haBack = $('#view-back')
const haLogout = ha.querySelector('.logout-area')
const haDialog = $('#info')
const haConsent = $('#logout-actions')
const haError = $('#logout-error')
let haHistory = [], haView = 'home', haClosing = false, haSigningOut = false, haIntro, haEntrance
const haEase = 'cubic-bezier(.22,.78,.28,1)'
const haMotion = el => !reduceMotion.matches && typeof el.animate === 'function'
const haText = (sel,val) => ha.querySelectorAll(sel).forEach(el => {el.textContent = val})
function setDashboardProfile(profile) {
  const name = profile.display_name || 'Bạn'
  haText('[data-ha-name]',name)
  haText('[data-ha-handle]','@' + profile.username)
  $('#account-email').textContent = user.email || ''
  $('#account-email-status').textContent = user.email_confirmed_at ? 'Đã xác minh' : 'Chưa xác minh'
  const initials = name.trim().split(/\s+/u).slice(-2).map(word => Array.from(word)[0]).join('').toUpperCase()
  $('#account-initials').textContent = initials || '?'
  const photo = $('#account-avatar')
  // Existing signup stores only re-encoded JPEG/PNG/WebP data URIs.
  const src = /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(profile.avatar || '') ? profile.avatar : ''
  const photoState = visible => { photo.hidden = !visible; $('#account-initials').hidden = visible }
  photo.onload = () => photoState(true)
  photo.onerror = () => photoState(false)
  photoState(false)
  if (src) {
    photo.src = src
    if (photo.complete && photo.naturalWidth) photoState(true)
  } else photo.removeAttribute('src')
  // app_metadata is server-managed; this badge never grants access.
  const admin = user.app_metadata?.role === 'admin'
  const role = $('#account-role')
  role.dataset.accountRole = admin ? 'admin' : 'member'
  role.textContent = admin ? 'Admin' : 'Member'
  haHistory = []
  haText('[data-wallet-balance]', 'Đang tải…')
  $('#wallet-history').replaceChildren()
  $('#wallet-message').textContent = ''
  renderHaView(walletRequested ? 'wallet' : 'home')
  if (!walletRequested) loadWallet()
}
function renderHaView(next) {
  for (const el of haViews) el.hidden = el.dataset.view !== next
  haView = next
  if (next === 'wallet') loadWallet(true)
  document.body.dataset.dashboardView = next
  haBack.hidden = next === 'home'
  haLogout.hidden = next !== 'home'
}
// Touch navigation swaps content immediately. Only the incoming view moves.
function goHa(next,trigger,backward = false,keyboard = false) {
  const incoming = haViews.find(el => el.dataset.view === next)
  if (busy || stage !== 'profile' || next === haView || !incoming) return
  const previous = backward ? haHistory.pop() : null
  if (!backward) haHistory.push({view:haView,scroll:window.scrollY,trigger})
  haEntrance?.cancel()
  if (!keyboard) trigger.blur()
  renderHaView(next)
  window.scrollTo({top:previous?.scroll || 0,left:0,behavior:'instant'})
  if (keyboard) {
    const focusTarget = previous?.trigger || incoming.querySelector('h1[tabindex],h2[tabindex]')
    focusTarget?.focus({preventScroll:true})
  }
  if (haMotion(incoming)) {
    const dx = backward ? -6 : 6
    haEntrance = incoming.animate([{opacity:.88,transform:'translateX('+dx+'px)'},{opacity:1,transform:'translateX(0)'}],{duration:155,easing:haEase})
  }
}
for (const [event,mode] of [['pointerdown','pointer'],['keydown','keyboard']]) {
  document.addEventListener(event,() => {
    if (stage === 'profile' || stage === 'retry' || haDialog.open) document.documentElement.dataset.haInput = mode
  },true)
}
const haInfo = {
  'order-help':['Hỗ trợ đơn hàng','Gửi kèm mã đơn cho bộ phận hỗ trợ để kiểm tra.'],
  'account-help':['Hỗ trợ tài khoản','Không gửi mật khẩu hay mã OTP cho bất kỳ ai.'],
  logout:['Xác nhận đăng xuất','Bạn có chắc muốn đăng xuất khỏi Ha Account không?']
}
function openHaInfo(topic) {
  if (busy || haDialog.open || (stage !== 'profile' && !(stage === 'retry' && topic === 'logout'))) return
  const content = topic === 'email-verified'
    ? ['Xác minh email', (user.email || 'Chưa có địa chỉ email') + ' · ' + $('#account-email-status').textContent]
    : haInfo[topic]
  if (!content) return
  $('#info-title').textContent = content[0]
  $('#info-body').textContent = content[1]
  haConsent.hidden = topic !== 'logout'
  haError.hidden = true
  haDialog.showModal()
  $(topic === 'logout' ? '#logout-cancel' : '#info-close').focus({preventScroll:true})
  if (haMotion(haDialog)) {
    haIntro = haDialog.animate([{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'none'}],{duration:140,easing:haEase})
    haIntro.finished.catch(()=>{})
  }
}
async function closeHaInfo() {
  if (!haDialog.open || haClosing || haSigningOut) return
  haClosing = true
  try {
    const entering = haIntro?.playState === 'running'
    haIntro?.cancel()
    if (!entering && haMotion(haDialog)) {
      const exit = haDialog.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(4px)'}],{duration:105,easing:haEase,fill:'forwards'})
      await exit.finished.catch(()=>{})
      haDialog.close()
      exit.cancel()
    } else haDialog.close()
  } finally { haClosing = false }
}
ha.addEventListener('click',e => {
  const button = e.target.closest('button')
  if (!button) return
  const keyboard = e.detail === 0
  document.documentElement.dataset.haInput = keyboard ? 'keyboard' : 'pointer'
  if (button === haBack) goHa(haHistory.at(-1)?.view || 'home',button,true,keyboard)
  else if (button.dataset.go) goHa(button.dataset.go,button,false,keyboard)
  else if (button.dataset.info) openHaInfo(button.dataset.info)
})
$('#info-close').onclick = $('#logout-cancel').onclick = closeHaInfo
haDialog.addEventListener('cancel',e => { e.preventDefault(); closeHaInfo() })
$('#logout-confirm').onclick = async () => {
  if (haSigningOut || haClosing || haConsent.hidden || !haDialog.open || !['profile','retry'].includes(stage)) return
  haSigningOut = true
  $('#logout-loading').hidden = false
  const controls = [...haDialog.querySelectorAll('button')]
  controls.forEach(b => {b.disabled = true})
  haError.hidden = true
  try {
    unwrap(await client.auth.signOut({scope:'local'}))
    sessionStorage.removeItem(resetKey)
    clearChallenge()
    signupMode = false
    if (location.search || location.hash) history.replaceState(null,'',location.pathname)
    user = null
    haDialog.close()
    show('email','Đã đăng xuất.')
    window.scrollTo(0,0)
    $('#title').focus({preventScroll:true})
  } catch (error) {
    haError.textContent = explain(error)
    haError.hidden = false
  } finally {
    haSigningOut = false
    $('#logout-loading').hidden = true
    controls.forEach(b => {b.disabled = false})
    if (!haError.hidden && haDialog.open) $('#logout-confirm').focus()
  }
}

// A verified previous history entry can restore the existing home document and scroll.
for (const link of document.querySelectorAll('a[href="/"]')) link.addEventListener('click',event => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  try { sessionStorage.setItem('ha-home-visited-v1','1') } catch {}
  const nav = globalThis.navigation
  const index = nav?.currentEntry?.index
  if (!(index > 0) || !nav.canGoBack) return
  const previous = nav.entries().find(entry => entry.index === index - 1)
  if (!previous?.url) return
  const url = new URL(previous.url)
  if (url.origin !== location.origin || url.pathname !== '/') return
  event.preventDefault()
  nav.back().finished.catch(() => { location.assign(link.href) })
})

client.auth.onAuthStateChange((event,session) => {
  if (event === 'PASSWORD_RECOVERY' && session) sessionStorage.setItem(resetKey,session.user.id)
  if (event === 'SIGNED_OUT') {
    document.querySelector('#ha-private-dialog')?.remove()
    document.querySelector('.ha-admin')?.haAdminClose?.()
    try {sessionStorage.removeItem(checkoutIntentKey)} catch {}
    show('email')
  }
})
async function init() {
  try {
    const params = new URLSearchParams(location.search)
    const fragment = new URLSearchParams(location.hash.slice(1))
    const callbackError = params.get('error') || fragment.get('error')
    const {session} = unwrap(await client.auth.getSession())
    if (params.has('code') || callbackError) history.replaceState(null,'',location.pathname)
    if (session) {
      // A recovery challenge may be in progress while the old session is still active.
      if (challenge?.kind === 'recovery' && !sessionStorage.getItem(resetKey) && challenge.email === session.user.email) {
        email = challenge.email
        show('otp');return
      }
      clearChallenge()
      await loadProfile()
    } else if (callbackError) show('email','Xác thực đã huỷ hoặc hết hạn. Bạn có thể thử lại.')
    else if (challenge?.email && Date.now()-challenge.resendAt < 3600000) show('otp')
    else {clearChallenge();show('email')}
  } catch (error) { show('retry',explain(error)) }
}
const checkoutIntentKey='ha-private-checkout-intent'
const isOrderToken = t => typeof t==='string' && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(t)
const activeToken=new URLSearchParams(location.hash.slice(1)).get('goldWallet')
const activeAdmin=new URLSearchParams(location.search).get('view')==='admin'
let intent
try {
  if (isOrderToken(activeToken) || activeAdmin) {
    intent={token:isOrderToken(activeToken)?activeToken:null,admin:activeAdmin,at:Date.now()}
    sessionStorage.setItem(checkoutIntentKey,JSON.stringify(intent))
  } else if(new URLSearchParams(location.search).has('code')) {
    const previous=JSON.parse(sessionStorage.getItem(checkoutIntentKey))
    if(previous && Date.now()-previous.at<15*60000) intent=previous
  }
} catch {}
const goldWalletToken=isOrderToken(intent?.token)?intent.token:null
const adminRequested=intent?.admin===true
const walletRequested = location.hash.startsWith('#wallet') || new URLSearchParams(location.search).get('view') === 'wallet'
const walletMoney = n => Number(n).toLocaleString('vi-VN') + ' ₫'
let walletVersion = 0
function checkoutAddress(value) {
  try {
    const u = new URL(value)
    if (u.protocol === 'https:' && (u.hostname === 'payos.vn' || u.hostname.endsWith('.payos.vn'))) return u.href
  } catch {}
  return null
}
async function loadWallet(reconcile = false) {
  if (!user) return
  const owner = user.id, version = ++walletVersion
  const current = () => user?.id === owner && version === walletVersion
  const historyBox = $('#wallet-history')
  try {
    const list = unwrap(await client.from('wallet_topups').select('order_code,amount,created_at,expires_at,checkout_url,paid_at').eq('user_id',owner).order('created_at',{ascending:false}).limit(30))
    if (!current()) return
    const awaiting = list.find(row => !row.paid_at && String(row.order_code) === walletReturn) || list.find(row => !row.paid_at && row.checkout_url && Date.parse(row.expires_at) > Date.now())
    if (reconcile && awaiting) {
      const {error} = await client.functions.invoke('customer-wallet',{body:{action:'refresh',code:awaiting.order_code}})
      if (!current()) return
      if (!error) return loadWallet()
    }
    const balance = unwrap(await client.rpc('my_wallet_balance'))
    const {data:debits} = await client.from('gold_wallet_debits').select('order_code,amount,created_at')
      .eq('user_id',owner).order('created_at',{ascending:false}).limit(30)
    const {data:credits} = await client.from('gold_wallet_admin_credits').select('id,amount,created_at')
      .eq('user_id',owner).order('created_at',{ascending:false}).limit(30)
    const movements = list.concat((debits??[]).map(row=>({...row,debit:true})),(credits??[]).map(row=>({...row,credit:true})))
      .sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).slice(0,30)
    if (!current()) return
    haText('[data-wallet-balance]',walletMoney(balance))
    historyBox.replaceChildren()
    if (!movements.length) historyBox.textContent = 'Bạn chưa có giao dịch ví.'
    for (const row of movements) {
      const entry = document.createElement('div'), title = document.createElement('strong'), detail = document.createElement('small')
      entry.className = 'wallet-entry'
      const pending = !row.debit && !row.credit && !row.paid_at && Date.parse(row.expires_at) > Date.now()
      title.textContent = row.credit ? '+'+walletMoney(row.amount)+' · Số dư được cộng' : row.debit ? '−'+walletMoney(row.amount)+' · Thanh toán Locket Gold' : walletMoney(row.amount) + ' · ' + (row.paid_at ? 'Đã cộng vào ví' : pending ? 'Chờ thanh toán' : 'Đã đóng')
      detail.textContent = (row.credit ? '' : '#' + row.order_code + ' · ') + new Date(row.created_at).toLocaleString('vi-VN')
      entry.append(title,detail)
      const url = checkoutAddress(row.checkout_url)
      if (pending && url) {
        const link = document.createElement('a')
        link.href = url
        link.textContent = 'Mở mã QR'
        entry.append(link)
      }
      historyBox.append(entry)
    }
  } catch {
    if (!current()) return
    haText('[data-wallet-balance]','Chưa tải được')
    historyBox.textContent = 'Chưa tải được lịch sử. Vui lòng cập nhật lại.'
  }
}
$('#wallet-refresh').onclick = () => loadWallet(true)
$('#wallet-form').onsubmit = async event => {
  event.preventDefault()
  const button = event.currentTarget.querySelector('button')
  if (button.disabled || !user) return
  const owner = user.id
  button.disabled = true
  $('#wallet-message').textContent = 'Đang tạo mã thanh toán…'
  try {
    const {data,error} = await client.functions.invoke('customer-wallet',{body:{action:'create',amount:Number($('#wallet-amount').value)}})
    if (user?.id !== owner) return
    const url = checkoutAddress(data?.url)
    if (error || !url) throw error
    location.assign(url)
  } catch (error) {
    if (user?.id === owner) $('#wallet-message').textContent = error?.context?.status === 429 ? 'Bạn đã tạo nhiều yêu cầu. Vui lòng dùng mã đang chờ hoặc thử lại sau.' : 'Chưa mở được mã QR. Vui lòng thử lại.'
  } finally { button.disabled = false }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && haView === 'wallet' && stage === 'profile') loadWallet(true)
})
init()

function privateElement(tag,text='') {
  return Object.assign(document.createElement(tag),{textContent:text})
}
function privateDialog(title) {
  document.querySelector('#ha-private-dialog')?.remove()
  const dialog=privateElement('dialog')
  dialog.id='ha-private-dialog'
  dialog.style.cssText='width:min(92vw,580px);max-height:80dvh;overflow:auto;border:1px solid #ddd;border-radius:22px;padding:20px;background:#fff;color:#20251f;line-height:1.5'
  const heading=privateElement('h2',title)
  heading.id='ha-private-title'
  dialog.setAttribute('aria-labelledby',heading.id)
  const close=privateElement('button','Đóng')
  close.className='btn btn-secondary'
  close.type='button'
  close.onclick=()=>dialog.close()
  dialog.append(heading)
  const body=privateElement('div')
  dialog.append(body,close)
  dialog.addEventListener('close',()=>dialog.remove(),{once:true})
  document.body.append(dialog)
  dialog.showModal()
  return {dialog,body}
}
async function privateAction(action,extra={}) {
  const {data,error}=await client.functions.invoke('customer-wallet',{body:{action,...extra}})
  if(error) throw error
  return data
}
async function openOwnerConsole() {
  const owner=user?.id
  if (!owner || user.app_metadata?.role!=='admin' || user.app_metadata?.owner_console!==true || !user.email_confirmed_at) return
  try {
    const invoke=async(action,body={})=>{
      if(user?.id!==owner || stage!=='profile') throw Error('Phiên quản trị đã đóng')
      const {data,error}=await client.functions.invoke('owner-admin',{body:{action,...body}})
      if(error) throw Error('Không thể tải khu quản trị. Vui lòng thử lại.')
      if(data?.error) {
        const messages={mfa_required:'Xác minh 2 bước để thực hiện thao tác này.',duplicate_coupon:'Mã này đã tồn tại.',invalid_coupon:'Kiểm tra mã, mức giảm, số lượt và ngày hết hạn.',request_conflict:'Yêu cầu không trùng giao dịch trước đó.',user_not_found:'Không tìm thấy tài khoản đã xác minh.',invalid_amount:'Số tiền phải từ 1 đến 10.000.000đ.',invalid_reason:'Nhập lý do từ 5 đến 240 ký tự.'}
        throw Object.assign(Error(messages[data.error]??'Thao tác chưa được lưu. Vui lòng kiểm tra lại.'),{code:data.error})
      }
      return data
    }
    const snapshot=await invoke('admin_snapshot')
    if (user?.id!==owner || stage!=='profile') return
    const {launchAdmin}=await import('/tai-khoan/owner-admin.mjs?v=1')
    if (user?.id!==owner || stage!=='profile') return
    await launchAdmin({invoke,email:user.email,snapshot,mfa:verifyOwnerTotp,onClose:()=>location.replace('/tai-khoan/')})
  } catch {
    if(user?.id===owner && stage==='profile'){
      const {body}=privateDialog('Chưa mở được khu quản trị')
      body.append(privateElement('p','Tải lại trang hoặc đăng nhập lại bằng đúng tài khoản quản trị.'))
    }
  }
}
function verifyOwnerTotp(){
  return new Promise((resolve)=>{
    const {dialog,body}=privateDialog('Xác minh 2 bước')
    dialog.addEventListener('close',()=>resolve(false),{once:true})
    const note=privateElement('p','Dùng ứng dụng xác thực để tiếp tục.')
    note.setAttribute('aria-live','polite')
    const start=privateElement('button','Bắt đầu xác minh')
    start.type='button';start.className='btn btn-primary'
    body.append(note,start)
    start.onclick=async()=>{
      start.disabled=true
      try{
        const {data:listed,error:listError}=await client.auth.mfa.listFactors()
        if(listError) throw listError
        let factor=listed.totp?.find(f=>f.status==='verified')?.id
        if(!factor){
          const {data,error}=await client.auth.mfa.enroll({factorType:'totp',issuer:'Ha Account',friendlyName:'Quản trị Ha Account'})
          if(error||!data?.id||!data?.totp?.secret) throw Error('setup')
          factor=data.id
          note.textContent='Thêm khóa này vào ứng dụng xác thực của anh, rồi nhập mã 6 số. Không chia sẻ khóa hay mã.'
          const key=privateElement('code',data.totp.secret)
          key.style.overflowWrap='anywhere'
          body.append(key)
        }else note.textContent='Nhập mã 6 số từ ứng dụng xác thực.'
        if(!dialog.open) return
        const form=privateElement('form')
        const input=privateElement('input')
        input.inputMode='numeric';input.autocomplete='one-time-code';input.maxLength=6;input.required=true;input.pattern='[0-9]{6}'
        input.setAttribute('aria-label','Mã xác thực 6 số')
        const submit=privateElement('button','Xác minh')
        submit.className='btn btn-primary';submit.type='submit'
        form.append(input,submit);body.append(form);start.remove();input.focus()
        form.onsubmit=async event=>{
          event.preventDefault();if(submit.disabled) return
          submit.disabled=true
          try {
            const {error}=await client.auth.mfa.challengeAndVerify({factorId:factor,code:input.value})
            if(error) throw error
            resolve(true);dialog.close()
          } catch {
            note.textContent='Không xác minh được mã. Anh thử mã mới trong ứng dụng xác thực.'
            submit.disabled=false
          }
        }
      }catch{
        if(dialog.open) note.textContent='Chưa bắt đầu được xác minh 2 bước. Anh thử lại.'
        start.disabled=false
      }
    }
  })
}
function openGoldWallet() {
  const token=goldWalletToken
  const checkout='https://payment.huuanh.shop/gold-payment.html#'+token
  if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(token??'')) return
  const owner=user?.id
  const {dialog,body}=privateDialog('Thanh toán bằng Ví')
  const current=()=>dialog.open && user?.id===owner && stage==='profile'
  const note=privateElement('p','Đang kiểm tra đơn và số dư…')
  note.setAttribute('aria-live','polite')
  const details=privateElement('p')
  const approve=privateElement('button','Xác nhận thanh toán')
  const refresh=privateElement('button','Cập nhật số dư')
  const topup=privateElement('a','Mở Ví để nạp thêm')
  const back=privateElement('a','Quay lại trang thanh toán')
  approve.type=refresh.type='button'
  approve.className='btn btn-primary'
  refresh.className='btn btn-secondary'
  approve.disabled=true
  topup.href='/tai-khoan/?view=wallet';topup.target='_blank';topup.rel='noopener noreferrer'
  back.href=checkout;back.referrerPolicy='no-referrer'
  const actions=privateElement('p');actions.append(topup,privateElement('span',' · '),back)
  body.append(details,note,approve,refresh,actions)
  let busy=false
  let quote
  async function check(){
    if(busy) return
    busy=true
    approve.disabled=refresh.disabled=true
    try {
      quote=await privateAction('gold_quote',{token})
      if(!current()) return
      if(quote.state==='paid'){location.replace(checkout);return}
      if(quote.state==='wallet_frozen'){note.textContent='Ví đang tạm khóa. Anh có thể quay lại để chọn QR.';return}
      if(quote.state!=='ready'){note.textContent='Đơn không còn dùng được với Ví. Hãy quay lại trang thanh toán.';return}
      const valid=Object.hasOwn({'gold-1':1,'gold-3':1,'gold-6':1,'gold-12':1},quote.plan)
        && Number.isSafeInteger(quote.amount) && Number.isSafeInteger(Number(quote.balance))
      if(!valid) throw Error('invalid quote')
      details.textContent='Locket Gold '+quote.plan.slice(5)+' tháng · '+walletMoney(quote.amount)
      note.textContent='Số dư của bạn: '+walletMoney(quote.balance)
      if(Number(quote.balance)<quote.amount) note.textContent+=' · Không đủ số dư'
      approve.disabled=Number(quote.balance)<quote.amount
      approve.textContent='Xác nhận trừ '+walletMoney(quote.amount)
    } catch {if(current()) note.textContent='Chưa kiểm tra được số dư. Bạn có thể thử lại.'}
    finally {busy=false;refresh.disabled=false}
  }
  approve.onclick=async()=>{
    if(busy || approve.disabled || !current() || quote?.state!=='ready') return
    busy=true;approve.disabled=refresh.disabled=true
    note.textContent='Đang xử lý thanh toán…'
    try {
      const result=await privateAction('gold_pay',{token})
      if(!current()) return
      if(result.state==='paid'){location.replace(checkout);return}
      note.textContent=result.state==='wallet_frozen'?'Ví đang tạm khóa thanh toán. Bạn có thể quay lại chọn QR.':result.state==='insufficient'?'Số dư không đủ. Vui lòng nạp thêm.':'Không thể trả đơn này bằng Ví. Vui lòng quay lại trang thanh toán.'
    } catch {if(current()) note.textContent='Chưa kiểm tra được kết quả. Bấm Cập nhật số dư để xem lại trước khi thử tiếp.'}
    finally {busy=false;refresh.disabled=false}
  }
  refresh.onclick=check
  check()
}
