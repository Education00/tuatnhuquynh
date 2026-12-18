import { setupDemo } from '../../../ket-noi-gold/gold.js?v=inline1'

const key = 'ha-gold-return'
const valid = link => typeof link === 'string' && link.length <= 500 &&
  /^https:\/\/locket\.camera\/referrals\/[\w-]+(?:\/[\w-]+)*\/?(?:\?[\w.%=&-]+)?$/.test(link)

export function setupGoldRecipient(onSelected) {
  const host = document.querySelector('#gold-connect')
  if (!host) return null
  const root = host.attachShadow({ mode: 'open' })
  root.append(host.querySelector('template').content.cloneNode(true))
  const get = selector => root.querySelector(selector)
  const resetDemo = setupDemo(root)
  const form = get('form')
  const input = get('#gold-invite')
  const notice = get('#gold-notice')
  const connected = get('#connected')
  let link = '', pending

  // Demo fields contain fixtures only. They cannot create a real checkout.
  function mode(demo) {
    resetDemo()
    get('#demo-mode').setAttribute('aria-pressed', String(demo))
    get('#real-mode').setAttribute('aria-pressed', String(!demo))
    get('#demo-controls').hidden = get('#screen').hidden = !demo
    get('#live-connect').hidden = demo
    if (demo) pending = null
  }
  get('#demo-mode').onclick = () => mode(true)
  get('#real-mode').onclick = () => mode(false)
  function clearReturn() {
    try { sessionStorage.removeItem(key) } catch {}
  }
  function paint(value) {
    link = value
    form.hidden = Boolean(link)
    connected.hidden = !link
    get('#live-connect .desc').textContent = link
      ? 'Đã chọn liên kết mời nhận Gold gốc. Kiểm tra đúng tài khoản trước khi thanh toán.'
      : 'Dán liên kết mời từ tài khoản Locket nhận Gold gốc.'
    get('#connected strong').textContent = link ? new URL(link).pathname.slice(11) : ''
    notice.textContent = input.value = ''
  }
  function prompt(message) {
    mode(false)
    host.scrollIntoView({ block: 'center' })
    notice.textContent = message
    input.focus({ preventScroll: true })
  }
  connected.querySelector('button').onclick = () => {
    clearReturn()
    paint('')
    prompt('')
  }
  form.onsubmit = event => {
    event.preventDefault()
    const value = input.value.trim()
    if (!valid(value)) return prompt('Dán liên kết mời có dạng https://locket.camera/referrals/…')
    paint(value)
    const next = pending
    pending = null
    if (next) onSelected(next)
    else document.querySelector('#original-plan .official-tier-rail').scrollIntoView({ block: 'nearest' })
  }
  document.querySelector('[aria-controls="mod-plans"]').addEventListener('click', () => { pending = null })
  window.addEventListener('storage', event => {
    if (event.key === 'huuanh-shop-session' && !event.newValue) {
      paint('')
      clearReturn()
      document.querySelector('#gold-upgrade-dialog')?.close()
    }
  })
  return {
    get link() { return link },
    clearReturn,
    prepare(button, returning) {
      const plan = button.dataset.goldPlan
      if (returning) {
        try {
          const saved = JSON.parse(sessionStorage.getItem(key))
          if (saved?.plan === plan && Date.now() - saved.at < 900000 && valid(saved.link)) paint(saved.link)
        } catch {}
        clearReturn()
      }
      if (!link) {
        pending = button
        prompt('Kết nối tài khoản để tiếp tục với ' + button.closest('.plan').getAttribute('aria-label').toLowerCase() + '.')
        return false
      }
      mode(false)
      try { sessionStorage.setItem(key, JSON.stringify({ link, plan, at: Date.now() })) } catch {}
      return true
    }
  }
}
