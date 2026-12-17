// Use a fresh key to avoid reviving a storefront login from before the subdomain split.
export const customerStorageKey = 'huuanh-shop-session'

export function isStorefront() {
  return location.origin === 'https://huuanh.shop' || location.origin === 'https://www.huuanh.shop'
}

// The vendored UMD build attaches its client to the classic script global.
let sdkReady
function loadSupabase() {
  if (window.supabase) return Promise.resolve()
  if (!sdkReady) {
    sdkReady = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = '/assets/vendor/supabase-js-2.120.0.js'
      script.onload = resolve
      script.onerror = () => {
        sdkReady = undefined
        script.remove()
        reject(new Error('sdk_unavailable'))
      }
      document.head.append(script)
    })
  }
  return sdkReady
}

export async function storeSession(checkout = false) {
  if (!isStorefront() || !localStorage.getItem(customerStorageKey))
    return { signedIn: false }
  if (!checkout) return { signedIn: true }
  await loadSupabase()
  const { client, unwrap } = await import('./client.js')
  const { session } = unwrap(await client.auth.getSession())
  if (!session?.access_token) throw Object.assign(new Error('session_expired'), { code: 'session_expired' })
  return { signedIn: true, access: session.access_token }
}
