const providerOrigin = 'https://manhlocket.click'
const shopOrigin = 'https://huuanh.shop'

function brandedInstallUrl(url) {
  if (!url) return null
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.origin !== providerOrigin || parsed.username || parsed.password) return null
  if (!/\.mobileconfig$/i.test(parsed.pathname)) return url
  if (parsed.pathname.includes('..') || parsed.pathname.includes('\\')) return null
  return shopOrigin + '/dns' + parsed.pathname + parsed.search
}

const zioHosts = new Set(['dns.ziokatzhub.online', 'ziokatzhub.online', 'www.ziokatzhub.online'])
const zioPathPattern = /^\/(?:p\/([A-Za-z0-9._-]{1,256})\/?|api\/profiles\/sub\/([A-Za-z0-9._-]{1,256})\.mobileconfig)$/i
const safeDevice = /^[A-Za-z0-9._-]{1,128}$/

export function zioInstallUrl(url) {
  if (typeof url !== 'string' || !url) return null
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || !zioHosts.has(parsed.host) || parsed.username || parsed.password) return null
  const match = zioPathPattern.exec(parsed.pathname)
  const token = match && (match[1] || match[2])
  if (!token || token.includes('..')) return null
  const device = parsed.searchParams.get('device')
  const suffix = device && safeDevice.test(device) ? '?device=' + encodeURIComponent(device) : ''
  return shopOrigin + '/dns/zio/' + token + '.mobileconfig' + suffix
}

export function dnsLinks(links) {
  const trusted = url => typeof url === 'string' && url.startsWith(providerOrigin + '/') ? url : null
  return { install: brandedInstallUrl(trusted(links?.dns_install_url)), guide: trusted(links?.dns_guide_url) }
}

export const ordersUrl = 'https://www.huuanh.shop/tai-khoan/?view=orders'
