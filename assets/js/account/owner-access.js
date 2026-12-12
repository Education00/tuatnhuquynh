import { client } from './client.js'
import { privateElement, privateDialog } from './dialogs.js'

export async function openOwnerConsole(state, onExit) {
  const owner = state.user?.id
  if (
    !owner ||
    state.user.app_metadata?.role !== 'admin' ||
    state.user.app_metadata?.owner_console !== true ||
    !state.user.email_confirmed_at
  )
    return false
  try {
    const invoke = async (action, body = {}) => {
      if (state.user?.id !== owner || state.stage !== 'profile') throw Error('Phiên quản trị đã đóng')
      const { data, error } = await client.functions.invoke('owner-admin', { body: { action, ...body } })
      if (state.user?.id !== owner || state.stage !== 'profile') throw Error('Phiên quản trị đã đóng')
      if (error?.context?.status === 404 || error?.context?.status === 401) onExit?.()
      if (error) throw Error('Không thể tải trang quản trị. Vui lòng thử lại.')
      if (data?.error) {
        const messages = {
          mfa_required: 'Xác minh 2 bước để thực hiện thao tác này.',
          duplicate_coupon: 'Mã này đã tồn tại.',
          invalid_coupon: 'Kiểm tra mã, mức giảm, số lượt và ngày hết hạn.',
          request_conflict: 'Yêu cầu không trùng giao dịch trước đó.',
          user_not_found: 'Không tìm thấy tài khoản đã xác minh.',
          invalid_amount: 'Số tiền phải từ 1 đến 10.000.000 đồng.',
          invalid_reason: 'Nhập lý do từ 5 đến 240 ký tự.'
        }
        throw Object.assign(Error(messages[data.error] ?? 'Thao tác chưa được lưu. Vui lòng kiểm tra lại.'), {
          code: data.error
        })
      }
      return data
    }
    if (state.user?.id !== owner || state.stage !== 'profile') return
    const { launchAdmin } = await import('./owner-admin.mjs')
    if (state.user?.id !== owner || state.stage !== 'profile') return
    await launchAdmin({
      invoke,
      email: state.user.email,
      mfa: verifyOwnerTotp,
      standalone: Boolean(onExit),
      onClose: onExit ?? (() => location.replace('/tai-khoan/'))
    })
    return true
  } catch {
    if (onExit) return false
    if (state.user?.id === owner && state.stage === 'profile') {
      const { body } = privateDialog('Chưa mở được trang quản trị')
      body.append(privateElement('p', 'Tải lại trang hoặc đăng nhập lại bằng đúng tài khoản quản trị.'))
    }
  }
}
function verifyOwnerTotp() {
  return new Promise((resolve) => {
    const { dialog, body } = privateDialog('Xác minh 2 bước')
    dialog.addEventListener('close', () => resolve(false), { once: true })
    const note = privateElement('p', 'Dùng ứng dụng xác thực để tiếp tục.')
    note.setAttribute('aria-live', 'polite')
    const start = privateElement('button', 'Bắt đầu xác minh')
    start.type = 'button'
    start.className = 'btn btn-primary'
    body.append(note, start)
    start.onclick = async () => {
      start.disabled = true
      try {
        const { data: listed, error: listError } = await client.auth.mfa.listFactors()
        if (listError) throw listError
        let factor = listed.totp?.find((f) => f.status === 'verified')?.id
        if (!factor) {
          const { data, error } = await client.auth.mfa.enroll({
            factorType: 'totp',
            issuer: 'Hữu Anh',
            friendlyName: 'Quản trị Hữu Anh'
          })
          if (error || !data?.id || !data?.totp?.secret) throw Error('setup')
          factor = data.id
          note.textContent =
            'Thêm khóa này vào ứng dụng xác thực của bạn, rồi nhập mã 6 số. Không chia sẻ khóa hay mã.'
          const key = privateElement('code', data.totp.secret)
          key.style.overflowWrap = 'anywhere'
          body.append(key)
        } else note.textContent = 'Nhập mã 6 số từ ứng dụng xác thực.'
        if (!dialog.open) return
        const form = privateElement('form')
        const input = privateElement('input')
        input.inputMode = 'numeric'
        input.autocomplete = 'one-time-code'
        input.maxLength = 6
        input.required = true
        input.pattern = '[0-9]{6}'
        input.setAttribute('aria-label', 'Mã xác thực 6 số')
        const submit = privateElement('button', 'Xác minh')
        submit.className = 'btn btn-primary'
        submit.type = 'submit'
        form.append(input, submit)
        body.append(form)
        start.remove()
        input.focus()
        form.onsubmit = async (event) => {
          event.preventDefault()
          if (submit.disabled) return
          submit.disabled = true
          try {
            const { error } = await client.auth.mfa.challengeAndVerify({
              factorId: factor,
              code: input.value
            })
            if (error) throw error
            resolve(true)
            dialog.close()
          } catch {
            note.textContent = 'Không xác minh được mã. Hãy thử mã mới trong ứng dụng xác thực.'
            submit.disabled = false
          }
        }
      } catch {
        if (dialog.open) note.textContent = 'Chưa bắt đầu được xác minh 2 bước. Hãy thử lại.'
        start.disabled = false
      }
    }
  })
}
