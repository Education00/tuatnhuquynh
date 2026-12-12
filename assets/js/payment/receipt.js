// Both checkout pages start the countdown only after a confirmed payment.
export function showReceiptActions(panel, orderCode, home) {
  const heading = panel.querySelector('h2')
  const seconds = document.createElement('strong')
  seconds.setAttribute('role', 'timer')
  seconds.setAttribute('aria-live', 'off')
  const notice = document.createElement('p')
  notice.id = notice.className = 'payment-redirect-notice'
  notice.append('Bạn sẽ được chuyển về trang chủ sau ', seconds, ' giây.')
  heading.after(notice)
  heading.tabIndex = -1
  heading.setAttribute('aria-describedby', notice.id)

  const actions = document.createElement('div')
  actions.className = 'receipt-actions'
  const action = (text, callback) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'gold-link'
    button.textContent = text
    button.onclick = callback
    actions.append(button)
    return button
  }
  const deadline = Date.now() + 10000
  function tick() {
    if (!notice.isConnected) return stop()
    const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
    if (seconds.textContent !== String(remaining)) seconds.textContent = remaining
    if (!remaining) {
      stop()
      location.replace(home)
    }
  }
  const timer = setInterval(tick, 250)
  function stop() {
    clearInterval(timer)
    notice.remove()
    heading.removeAttribute('aria-describedby')
    stay.remove()
    window.removeEventListener('pagehide', stop)
  }
  const stay = action('Ở lại trang này', stop)
  const copy = action('Sao chép mã đơn', async () => {
    stop()
    try {
      await navigator.clipboard.writeText(String(orderCode))
      copy.textContent = 'Đã sao chép'
    } catch {
      copy.textContent = 'Vui lòng sao chép mã đơn phía trên'
    }
  })
  action('Về trang chủ ngay', () => location.replace(home))
  panel.append(actions)
  window.addEventListener('pagehide', stop, { once: true })
  panel.querySelector('.gold-contact')?.addEventListener('click', stop, { once: true })
  tick()
  heading.focus({ preventScroll: true })
  heading.scrollIntoView({ block: 'nearest' })
}
