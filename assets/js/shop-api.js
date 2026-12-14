import { storeSession } from './account/store-session.js'

const key =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2aHF6Y3R6ZmF1a29ybWd0Ym92Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0ODY3ODgsImV4cCI6MjExMjA2Mjc4OH0.QU-wECqrYKe2KIRxitv22xoLlWhFYYahxyi8Kiq5Dy8'

const apiRoot = 'https://kvhqzctzfaukormgtbov.supabase.co'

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

export async function shopRequest(path, body) {
  const headers = { Authorization: 'Bearer ' + key, apikey: key, 'Content-Type': 'application/json' }
  // Refresh an existing login before creating a linked order. Guests can still buy.
  if (body.action === 'begin' || body.action === 'trial') {
    const login = await storeSession(true)
    if (login.legacy && login.signedIn) {
      await loadSupabase()
      const { client, unwrap } = await import('./account/client.js')
      const { session } = unwrap(await client.auth.getSession())
      if (!session?.access_token) throw Object.assign(new Error('session_expired'), { code: 'session_expired' })
      headers['X-Account-Token'] = session.access_token
    } else if (login.access) headers['X-Account-Token'] = login.access
  }
  return fetch(apiRoot + path, {
    method: 'POST',
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify(body)
  })
}
