// Both the private receipt and the account history use the same provider URLs.
export function dnsLinks(links) {
  const trusted = url => typeof url === 'string' && url.startsWith('https://manhlocket.click/') ? url : null
  return { install: trusted(links?.dns_install_url), guide: trusted(links?.dns_guide_url) }
}

export const ordersUrl = 'https://account.huuanh.shop/tai-khoan/?view=orders'
