// Owner-initiated account check only. No customer input, checkout or fulfillment.
export async function checkModConnection(readSecret, send = fetch) {
  try {
    const key = readSecret('LOCKET_MOD_PROVIDER_API_KEY')?.trim()
    if (!key) return 'missing'
    if (!/^[!-~]{1,1024}$/.test(key)) return 'invalid'
    const response = await send('https://manhlocket.click/api/v1/ctv/me', {
      method: 'GET',
      headers: { 'X-API-Key': key, Accept: 'application/json' },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    })
    // Do not return, log or persist account details. A 200 response indicates
    // reachability only; it cannot establish fulfillment rights or available funds.
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403) return 'rejected'
    if (response.status === 429) return 'limited'
    if (response.status === 200 && /^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? ''))
      return 'responded'
    return 'unexpected'
  } catch {
    return 'unavailable'
  }
}
