export function validPaymentUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && (url.hostname === 'payos.vn' || url.hostname.endsWith('.payos.vn'))
  } catch {
    return false
  }
}
