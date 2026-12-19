import { apps, packages, products, provider } from '../ziokatz/provider.mjs'

export const isRetailPrice = (n) => Number.isSafeInteger(n) && n >= 2000 && n <= 100000000
export const retailKey = (item) => item.kind === 'dns' ? 'dns:' + item.product + ':' + item.package : 'shop:' + item.product
export const vipGroups = ['shop', ...Object.keys(apps)]
export const goldBase = Object.freeze({ 'gold-1': 10000, 'gold-2': 20000, 'gold-3': 30000, 'gold-6': 50000, 'gold-12': 90000 })
const modBase = Object.freeze({ month: 10000, quarter: 25000, halfYear: 45000, year: 65000, lifetime: 99000 })
const modTerms = { month: '1 tháng', quarter: '3 tháng', halfYear: '6 tháng', year: '1 năm', lifetime: 'Trọn đời' }
export const fixedCatalog = [
  ...Object.entries(goldBase).map(([id, amount]) => ({ key: 'gold:' + id, group: 'Locket Gold gốc', label: id.slice(5) + ' tháng', baseAmount: amount })),
  ...Object.entries(modBase).map(([id, amount]) => ({ key: 'mod:' + id, group: 'Locket Mod', label: modTerms[id], baseAmount: amount })),
  { key: 'mod:trial', group: 'Locket Mod', label: 'Dùng thử 3 ngày', baseAmount: 0, available: false }
]
const cache = new Map()
export async function retailCatalog(group, key, fresh = false) {
  if (!vipGroups.includes(group)) throw Error('invalid_product')
  const hit = cache.get(group)
  if (!fresh && hit && Date.now() - hit.time < 60000) return hit.items
  const api = provider(key)
  let items
  if (group === 'shop') {
    const { account } = await api.account()
    if (account.isCtv !== false || account.pricingTier !== 'member') throw Error('pricing')
    items = products(await api.products())
  } else items = packages(await api.dnsPackages(group), group)
  cache.set(group, { time: Date.now(), items })
  return items
}

export async function priceMap(db, keys) {
  const out = new Map()
  for (let offset = 0; offset < keys.length; offset += 75) {
    const { data, error } = await db.from('shop_retail_prices').select('key,amount,updated_at').in('key', keys.slice(offset, offset + 75))
    if (error) throw Error('prices_unavailable')
    for (const row of data) {
      if (!isRetailPrice(row.amount)) throw Error('invalid_price')
      out.set(row.key, row)
    }
  }
  return out
}

export const adminItem = (item) => ({
  key: retailKey(item), group: item.kind === 'shop' ? 'Gian hàng số' : item.title,
  label: item.kind === 'shop' ? item.title : item.label, baseAmount: item.amount
})

export async function listRetailPrices(db, key) {
  const catalog = [...fixedCatalog]
  const unavailableGroups = []
  for (let start = 0; start < vipGroups.length; start += 5) {
    const groups = vipGroups.slice(start, start + 5)
    const result = await Promise.allSettled(groups.map(group => retailCatalog(group, key)))
    result.forEach((response, i) => {
      if (response.status === 'fulfilled') catalog.push(...response.value.map(adminItem))
      else unavailableGroups.push(apps[groups[i]] ?? 'Gian hàng số')
    })
  }
  const unique = [...new Map(catalog.map(item => [item.key, item])).values()]
  const stored = await priceMap(db, unique.filter(item => item.available !== false).map(item => item.key))
  return {items: unique.map(item => ({
    ...item, amount: stored.get(item.key)?.amount ?? item.baseAmount, updatedAt: stored.get(item.key)?.updated_at ?? null
  })), unavailableGroups}
}

export async function findRetailProduct(key, retailKeySecret) {
  if (typeof key !== 'string' || key.length > 108) return
  const fixed = fixedCatalog.find(item => item.key === key)
  if (fixed) return fixed.available === false ? undefined : fixed
  const parts = key.split(':')
  const group = parts[0] === 'shop' && parts.length === 2 ? 'shop'
    : parts[0] === 'dns' && parts.length === 3 ? parts[1] : ''
  if (!vipGroups.includes(group)) return
  const item = (await retailCatalog(group, retailKeySecret, true)).find(item => retailKey(item) === key)
  if (item) return adminItem(item)
}
