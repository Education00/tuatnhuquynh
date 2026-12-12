export function privateElement(tag, text = '') {
  return Object.assign(document.createElement(tag), { textContent: text })
}
export function privateDialog(title) {
  document.querySelector('#ha-private-dialog')?.remove()
  const dialog = privateElement('dialog')
  dialog.id = 'ha-private-dialog'
  dialog.style.cssText =
    'width:min(92vw,580px);max-height:80dvh;overflow:auto;border:1px solid #ddd;border-radius:22px;padding:20px;background:#fff;color:#20251f;line-height:1.5'
  const heading = privateElement('h2', title)
  heading.id = 'ha-private-title'
  dialog.setAttribute('aria-labelledby', heading.id)
  const close = privateElement('button', 'Đóng')
  close.className = 'btn btn-secondary'
  close.type = 'button'
  close.onclick = () => dialog.close()
  dialog.append(heading)
  const body = privateElement('div')
  dialog.append(body, close)
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.body.append(dialog)
  dialog.showModal()
  return { dialog, body }
}
