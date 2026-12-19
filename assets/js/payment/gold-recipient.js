import { setupDemo } from '../../../ket-noi-gold/gold.js?v=sample3'

export function setupGoldRecipient() {
  const host = document.querySelector('#gold-connect')
  if (!host) return null
  const root = host.attachShadow({ mode: 'open' })
  root.append(host.querySelector('template').content.cloneNode(true))
  setupDemo(root)

  // Discard any old invitation saved before a login redirect.
  try { sessionStorage.removeItem('ha-gold-return') } catch {}
  return {
    prepare() {
      host.scrollIntoView({ block: 'center' })
      root.querySelector('[data-do="email"]').focus({ preventScroll: true })
      // A demo selection is never an authenticated Gold recipient.
      return false
    }
  }
}
