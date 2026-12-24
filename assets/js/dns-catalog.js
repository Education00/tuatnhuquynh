import { money } from './format.js'

function normalize(value) {
  return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim()
}

// Search the descriptions as well as the names so a feature or an included app
// can lead to a bundle even when the title doesn't mention it.
export function setupDnsCatalog(root) {
  // Open deep links at the catalog even if earlier content is still loading on iOS.
  if (location.hash === '#' + root.id && performance.getEntriesByType('navigation')[0]?.type === 'navigate')
    root.scrollIntoView({ block: 'start', behavior: 'instant' })

  // Keep floating controls clear of the catalog on narrow screens.
  new IntersectionObserver(([entry]) => {
    root.classList.toggle('dns-in-view', entry.isIntersecting)
  }).observe(root)
  const input = root.querySelector('#dns-search')
  const clear = root.querySelector('.dns-search button')
  const filters = [...root.querySelectorAll('.dns-filters button')]
  const period = root.querySelector('.dns-term select')
  const empty = root.querySelector('.dns-empty')
  const results = root.querySelector('.dns-groups')
  const groups = [...results.querySelectorAll('[data-group]')]
  const cards = [...root.querySelectorAll('.vip-card')].map(card => {
    const terms = [card.dataset.search, card.dataset.app, ...Array.from(
      card.querySelectorAll('h4,.dns-description,.dns-short,.dns-includes li'), el => el.textContent
    )]
    const words = normalize(terms.join(' '))
    return { card, words, joined: words.replaceAll(' ', ''), tokens: words.split(' ') }
  })
  let kind = 'all'
  function filter() {
    const query = normalize(input.value)
    const parts = query.split(' ')
    clear.hidden = !input.value
    let count = 0
    const compact = parts.join('')
    for (const { card, words, joined, tokens } of cards) {
      const match = parts.every(word => word.length <= 2
        ? tokens.some(token => token.startsWith(word))
        : words.includes(word)) || (compact.length > 2 && joined.includes(compact))
      card.hidden = !match || (kind !== 'all' && card.closest('[data-group]').dataset.group !== kind)
      if (!card.hidden) count++
    }
    for (const group of groups) group.hidden = !group.querySelector('.vip-card:not([hidden])')
    for (const button of filters) button.setAttribute('aria-pressed', String(button.dataset.kind === kind))
    // Keep keyboard order identical to the visible results.
    const first = query ? groups.find(group => group.dataset.group === 'single') : groups[0]
    if (results.firstElementChild !== first) results.prepend(first)
    root.querySelector('#dns-results').textContent = count ? count + ' gói phù hợp' : 'Không tìm thấy gói phù hợp'
    empty.hidden = count !== 0
  }
  function clearSearch() {
    input.value = ''
    filter()
    input.focus({ preventScroll: true })
  }
  clear.onclick = clearSearch
  empty.querySelector('button').onclick = () => {
    kind = 'all'
    clearSearch()
  }
  input.oninput = filter
  input.onkeydown = event => {
    if (event.key === 'Enter') input.blur()
  }
  for (const button of filters) button.onclick = () => {
    kind = button.dataset.kind
    filter()
  }
  filter()

  // The list and picker share the exact same retail catalog. Only the
  // server quote can confirm the price before checkout.
  const prices = new Map()
  function showPrice(card, items) {
    prices.set(card, items)
    const item = items.find(entry => entry.package === period.value)
    const price = card.querySelector('.dns-price strong')
    price.removeAttribute('data-price-pending')
    price.textContent = item ? money(item.amount) : items.length ? 'Xem thời hạn' : 'Tạm hết gói'
    price.nextElementSibling.textContent = item ? period.selectedOptions[0].textContent : ''
  }
  period.onchange = () => prices.forEach((items, card) => showPrice(card, items))

  function details(dialog, card) {
    const benefits = dialog.querySelector('.dns-benefits')
    benefits.replaceChildren(...Array.from(card.querySelectorAll('.dns-description, .dns-includes'), el => el.cloneNode(true)))
    dialog.dataset.app = card.dataset.app
  }
  return { showPrice, details, get term() { return period.value } }
}
