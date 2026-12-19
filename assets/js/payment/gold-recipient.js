import { setupDemo } from '../../../ket-noi-gold/gold.js?v=steps4'

export function setupGoldRecipient() {
  const host = document.querySelector('#gold-connect')
  if (!host) return null
  const root = host.attachShadow({ mode: 'open' })
  root.append(host.querySelector('template').content.cloneNode(true))
  const focusLogin = setupDemo(root)

  // Discard any old invitation saved before a login redirect.
  try { sessionStorage.removeItem('ha-gold-return') } catch {}
  return {
    prepare() {
      host.scrollIntoView({ block: 'center' })
      focusLogin()
      // A demo selection is never an authenticated Gold recipient.
      return false
    }
  }
}
