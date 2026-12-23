import { withTimeout } from './compat.js'
import { storeSession } from './account/store-session.js?v=compat1'

const key =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2aHF6Y3R6ZmF1a29ybWd0Ym92Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0ODY3ODgsImV4cCI6MjExMjA2Mjc4OH0.QU-wECqrYKe2KIRxitv22xoLlWhFYYahxyi8Kiq5Dy8'

const apiRoot = 'https://kvhqzctzfaukormgtbov.supabase.co'

export async function shopRequest(path, body) {
  const headers = { Authorization: 'Bearer ' + key, apikey: key, 'Content-Type': 'application/json' }
  const trial = body.action === 'trial' || body.action === 'trial_receipt'
  if (body.action === 'begin' || trial || (path === '/functions/v1/create-locket-order' && ['quote', 'wallet'].includes(body.action))) {
    const { access } = await storeSession(true)
    if (trial && !access) throw Object.assign(new Error('session_expired'), { code: 'session_expired' })
    if (access) headers['X-Account-Token'] = access
  }
  return withTimeout(15000, signal =>
    fetch(apiRoot + path, {
      method: 'POST',
      headers,
      cache: 'no-store',
      signal,
      body: JSON.stringify(body)
    })
  )
}
