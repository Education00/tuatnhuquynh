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
      const endpoint = ['admin_list_prices', 'admin_set_price'].includes(action) ? 'owner-pricing'
        : ['admin_mod_account', 'admin_mod_history'].includes(action) ? 'mod-ctv' : 'owner-admin'
      const { data, error } = action === 'manage_ctv'
        ? await client.rpc('manage_ctv', { p_action: body.op, p_data: body.data })
        : action === 'review_referrals'
        ? await client.rpc('review_referrals', {
            p_claim: body.claim ?? null,
            p_action: body.action ?? 'list',
            p_note: body.note ?? null
          })
        : await client.functions.invoke(endpoint, { body: { action, ...body } })
      if (state.user?.id !== owner || state.stage !== 'profile') throw Error('Phiên quản trị đã đóng')
      if (error?.context?.status === 404 || error?.context?.status === 401) {
        if (onExit) await onExit()
        else document.querySelector('.ha-admin')?.haAdminClose?.()
      }
      if (error) throw Error('Không thể tải trang quản trị. Vui lòng thử lại.')
      if (data?.error) {
        const messages = {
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
    const { launchAdmin } = await import('./owner-admin.mjs?v=goldauto1')
    if (state.user?.id !== owner || state.stage !== 'profile') return
    await launchAdmin({
      invoke,
      email: state.user.email,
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
