// Only the two storefront origins may ask for the customer session. The SDK,
// local storage and refresh token stay here, on the account origin.
const stores = new Set(['https://www.huuanh.shop', 'https://huuanh.shop'])
const key = 'huuanh-account-session'
const migrated = 'ha-account-used'
let parentOrigin, sdk
async function readSession(checkout) {
  if (!localStorage.getItem(key)) return { signedIn: false, legacy: !localStorage.getItem(migrated) }
  localStorage.setItem(migrated, '1')
  if (!checkout) return { signedIn: true }
  sdk ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = '/assets/vendor/supabase-js-2.120.0.js'
    script.onload = resolve
    script.onerror = reject
    document.head.append(script)
  })
  await sdk
  const { client, unwrap } = await import('./client.js')
  const { session } = unwrap(await client.auth.getSession())
  if (!session?.access_token) throw Error('session_expired')
  return { signedIn: true, access: session.access_token }
}

if (location.origin === 'https://account.huuanh.shop' && window !== parent && !location.search && !location.hash) {
  window.addEventListener('message', async ({ origin, source, ports, data }) => {
    if (source !== parent || !stores.has(origin) || !ports[0] || !['status', 'checkout'].includes(data)) return
    parentOrigin = origin
    try {
      ports[0].postMessage(await readSession(data === 'checkout'))
    } catch {
      ports[0].postMessage({ error: true })
    } finally {
      ports[0].close()
    }
  })
  window.addEventListener('storage', ({ key: changed }) => {
    if (parentOrigin && (!changed || changed === key || changed === migrated))
      parent.postMessage('ha-session-change', parentOrigin)
  })
}
