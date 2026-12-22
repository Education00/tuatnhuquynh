const providerOrigin = 'https://manhlocket.click'
const shopOrigin = 'https://huuanh.shop'

function brandedInstallUrl(url) {
  if (!url) return null
  if (!URL.canParse(url)) return null
  const parsed = new URL(url)
  if (parsed.origin !== providerOrigin || parsed.username || parsed.password) return null
  if (!/\.mobileconfig$/i.test(parsed.pathname)) return url
  if (parsed.pathname.includes('..') || parsed.pathname.includes('\\')) return null
  return shopOrigin + '/dns' + parsed.pathname + parsed.search
}

// Both the private receipt and the account history use branded shop install URLs.
export function dnsLinks(links) {
  const trusted = url => typeof url === 'string' && url.startsWith(providerOrigin + '/') ? url : null
  return { install: brandedInstallUrl(trusted(links?.dns_install_url)), guide: trusted(links?.dns_guide_url) }
}

export const ordersUrl = 'https://www.huuanh.shop/tai-khoan/?view=orders'
