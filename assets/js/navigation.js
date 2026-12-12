const one = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
const shopHeader = one('.shop-header')
function positionShopBar() {
  shopHeader.classList.toggle('shop-floating', window.scrollY > 24)
}
window.addEventListener('scroll', positionShopBar, { passive: true })
positionShopBar()
const toggle = one('#shop-toggle')
const menu = one('#shop-menu')
menu.querySelectorAll('nav a').forEach((link, index) => {
  link.style.setProperty('--reveal-delay', 85 + Math.min(index, 7) * 28 + 'ms')
})
toggle.onclick = () => {
  if (menu.open) return
  const section = location.pathname + location.hash
  for (const link of menu.querySelectorAll('nav a')) {
    if (link.getAttribute('href') === section) {
      link.setAttribute('aria-current', location.hash ? 'location' : 'page')
    } else {
      link.removeAttribute('aria-current')
    }
  }
  menu.showModal()
  // Commit the closed appearance before starting the entrance transition.
  menu.getBoundingClientRect()
  menu.classList.add('is-visible')
  toggle.setAttribute('aria-expanded', 'true')
  toggle.setAttribute('aria-label', 'Đóng menu')
}
function visitWithinHome(destination) {
  const url = new URL(destination, location.href)
  if (
    location.pathname !== '/' ||
    url.origin !== location.origin ||
    url.pathname !== '/' ||
    (url.search && location.search !== url.search)
  )
    return false
  const target = url.hash ? document.getElementById(url.hash.slice(1)) : null
  if (url.hash && !target) return false
  document.documentElement.removeAttribute('data-home-intro')
  if (url.href !== location.href) history.pushState(history.state, '', url.href)
  if (target) target.scrollIntoView({ block: 'start' })
  else window.scrollTo({ left: 0, top: 0, behavior: 'instant' })
  return true
}
function ordinaryLink(event, link) {
  return (
    event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !link.target
  )
}
one('.shop-brand')?.addEventListener('click', (event) => {
  const link = event.currentTarget
  if (ordinaryLink(event, link) && visitWithinHome(link.href)) event.preventDefault()
})
async function closeShopMenu(destination) {
  if (!menu.open || !menu.classList.contains('is-visible')) return
  menu.classList.remove('is-visible')
  const fade = menu.getAnimations().find((animation) => animation.transitionProperty === 'opacity')
  if (fade) await fade.finished.catch(() => {})
  menu.close()
  if (destination && !visitWithinHome(destination)) location.assign(destination)
}
menu.onclose = () => {
  toggle.setAttribute('aria-expanded', String(menu.open))
  toggle.setAttribute('aria-label', menu.open ? 'Đóng menu' : 'Mở menu')
}
menu.addEventListener('cancel', (event) => {
  event.preventDefault()
  closeShopMenu()
})
menu.addEventListener('click', (event) => {
  const link = event.target.closest('a')
  if (link) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target) return
    if (link.origin !== location.origin) {
      closeShopMenu()
      return
    }
    event.preventDefault()
    closeShopMenu(link.href)
  } else if (event.target.closest('[data-dismiss]')) {
    closeShopMenu()
  } else if (event.target === menu) {
    const rect = menu.getBoundingClientRect()
    if (
      event.clientX < rect.left ||
      event.clientX >= rect.right ||
      event.clientY < rect.top ||
      event.clientY >= rect.bottom
    )
      closeShopMenu()
  }
})
function setShopTheme(dark) {
  document.documentElement.classList.toggle('shop-night', dark)
  for (const control of all('[data-mode]'))
    control.setAttribute('aria-pressed', String((control.dataset.mode === 'dark') === dark))
  for (const control of all('[data-theme-switch]')) {
    control.querySelector('use').setAttribute('href', '/assets/menu-icons.svg#' + (dark ? 'sun' : 'moon'))
    control.setAttribute('aria-label', dark ? 'Bật giao diện sáng' : 'Bật giao diện tối')
    control.setAttribute('aria-pressed', String(dark))
  }
}
try {
  setShopTheme(localStorage.getItem('shop-theme') === 'dark')
} catch {
  setShopTheme(false)
}
for (const control of all('[data-theme-switch],[data-mode]'))
  control.onclick = () => {
    const dark = control.dataset.mode
      ? control.dataset.mode === 'dark'
      : !document.documentElement.classList.contains('shop-night')
    setShopTheme(dark)
    try {
      localStorage.setItem('shop-theme', dark ? 'dark' : 'light')
    } catch {}
  }
// Navigation labels mirror the local session; the account page verifies it with Auth.
function updateAccountLink() {
  let label = 'Đăng nhập'
  try {
    if (JSON.parse(localStorage.getItem('huuanh-account-session'))?.user?.id) label = 'Tài khoản của tôi'
  } catch {}
  const account = one('.shop-account')
  if (account) {
    account.setAttribute('aria-label', label)
    account.title = label
  }
  const menuLabel = one('[data-account-label] span')
  if (menuLabel) menuLabel.textContent = label
}
updateAccountLink()
window.addEventListener('pageshow', (event) => {
  if (event.persisted) document.documentElement.removeAttribute('data-home-intro')
  updateAccountLink()
})
window.addEventListener('storage', updateAccountLink)
