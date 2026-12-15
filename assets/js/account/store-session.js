const account = 'https://account.huuanh.shop'
const storefront = ['https://www.huuanh.shop', 'https://huuanh.shop'].includes(location.origin)
let frame, ready
function connect() {
  if (ready) return ready
  frame = document.createElement('iframe')
  frame.hidden = true
  frame.referrerPolicy = 'no-referrer'
  frame.title = 'Phiên Ha Account'
  frame.src = account + '/session.html'
  ready = new Promise(resolve => { frame.onload = resolve })
  document.body.append(frame)
  return ready
}

export function watchAccount(update) {
  window.addEventListener('message', (event) => {
    if (event.origin === account && event.source === frame?.contentWindow && event.data === 'ha-session-change')
      update()
  })
}

export async function storeSession(checkout = false, timeout = 6000) {
  const legacy = () => ({ legacy: true, signedIn: !!localStorage.getItem('huuanh-account-session') })
  if (!storefront) return legacy()
  // Each request has a private reply port. Never put credentials in navigation or storage here.
  const { port1, port2 } = new MessageChannel()
  const loaded = connect()
  const target = frame
  const result = await new Promise(resolve => {
    const timer = setTimeout(() => resolve({ error: true }), timeout)
    port1.onmessage = ({ data }) => {
      clearTimeout(timer)
      resolve(data)
    }
    loaded.then(() => target.contentWindow?.postMessage(checkout ? 'checkout' : 'status', account, [port2]))
  })
  port1.close()
  if (result.error) {
    target.remove()
    if (frame === target) ready = null
    throw Object.assign(Error('session_expired'), { code: 'session_expired' })
  }
  return result.legacy ? legacy() : result
}
