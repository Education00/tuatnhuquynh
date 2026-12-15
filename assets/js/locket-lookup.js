import { shopRequest } from './shop-api.js'
import { checkoutSkeleton } from './loading.js'

export let lastLookupProfile = null

export async function lookupLocketProfile(query) {
  try {
    const lookup = await shopRequest('/functions/v1/mod-ctv', { action: 'lookup', target: query.trim() })
    const profile = await lookup.json()
    if (lookup.ok && profile?.username) return profile
  } catch {
    // Public invite pages remain useful when the reseller service is unavailable.
  }
  const response = await fetch('/api/locket-profile?q=' + encodeURIComponent(query.trim()))
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.username) {
    throw new Error(result?.error || 'Chưa tra cứu được tài khoản. Vui lòng thử lại.')
  }
  return result
}

const lookupForm = document.querySelector('#profile-lookup')
lookupForm?.addEventListener('submit', async (event) => {
  event.preventDefault()
  const input = lookupForm.querySelector('input')
  const submit = lookupForm.querySelector('button')
  const result = document.querySelector('#lookup-response')
  if (submit.disabled) return
  submit.disabled = input.disabled = true
  lastLookupProfile = null
  result.replaceChildren(checkoutSkeleton('Đang tra cứu hồ sơ Locket', 'lookup'))
  try {
    const profile = await lookupLocketProfile(input.value)
    const name = document.createElement('strong')
    name.textContent = profile.displayName || 'Tài khoản Locket'
    const details = document.createElement('div')
    details.className = 'lookup-details'
    details.append(name)
    for (const line of [
      '@' + profile.username,
      ...(profile.uid ? ['UID: ' + profile.uid] : []),
      ...(typeof profile.trialEligible === 'boolean' ?
        [profile.trialEligible ? 'Có thể dùng thử Mod 3 ngày' : 'Không còn lượt dùng thử Mod'] : []),
      ...(profile.expiresAt ? ['Hạn dùng: ' + new Date(profile.expiresAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })] : []),
      'Trạng thái Gold: ' +
        ({ Gold: 'Đã nâng Gold', Free: 'Tài khoản miễn phí' }[profile.membership] || 'Chưa xác định')
    ]) {
      const row = document.createElement('div')
      row.textContent = line
      details.append(row)
    }
    result.replaceChildren(details)
    if (profile.avatar) {
      const avatar = document.createElement('img')
      avatar.alt = ''
      avatar.src = profile.avatar
      avatar.onerror = () => avatar.remove()
      result.prepend(avatar)
    }
    if (profile.trialEligible === false) {
      const upgrade = document.createElement('button')
      upgrade.type = 'button'
      upgrade.className = 'md-upgrade'
      upgrade.textContent = 'Nâng cấp gói trả phí'
      details.append(upgrade)
    }
    const plans = document.createElement('a')
    plans.href = '#pricing'
    plans.onclick = () => document.querySelector('[aria-controls="mod-plans"]').click()
    plans.textContent = 'Xem gói Locket Mod'
    details.append(plans)
    lastLookupProfile = profile
  } catch (error) {
    result.textContent = error instanceof TypeError ? 'Lỗi kết nối. Vui lòng thử lại.' : error.message
  } finally {
    submit.disabled = input.disabled = false
  }
})
lookupForm?.addEventListener('input', () => {
  lastLookupProfile = null
  document.querySelector('#lookup-response').replaceChildren()
})

const productButtons = document.querySelectorAll('.product-switch button')
for (const button of productButtons) {
  button.addEventListener('click', () => {
    for (const option of productButtons) {
      const selected = option === button
      option.setAttribute('aria-pressed', String(selected))
      document.getElementById(option.getAttribute('aria-controls')).hidden = !selected
    }
  })
}
