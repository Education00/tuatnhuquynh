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
function installCompactShopMenu() {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
  let menuAnimation
  let closing = false
  function pop(opening) {
    if (reduceMotion.matches || typeof menu.animate !== 'function') return
    const collapsed = { opacity: 0, transform: 'translateY(-5px) scale(.974)' }
    const expanded = { opacity: 1, transform: 'translateY(0) scale(1)' }
    menuAnimation = menu.animate(opening ? [collapsed, expanded] : [expanded, collapsed], {
      duration: opening ? 215 : 145,
      easing: opening ? 'cubic-bezier(.2,.74,.22,1)' : 'cubic-bezier(.4,0,.5,1)',
      fill: 'both'
    })
    return menuAnimation
  }
  toggle.onclick = (event) => {
    if (menu.open && !closing) { closeShopMenu(); return }
    closing = false
    menuAnimation?.cancel()
    const section = location.pathname + location.hash
    for (const link of menu.querySelectorAll('nav a')) {
      if (link.getAttribute('href') === section) {
        link.setAttribute('aria-current', location.hash ? 'location' : 'page')
      } else {
        link.removeAttribute('aria-current')
      }
    }
    toggle.setAttribute('aria-expanded', 'true')
    toggle.setAttribute('aria-label', 'Đóng menu')
    if (!menu.open) menu.show()
    if (event.detail === 0) {
      (menu.querySelector('nav a[aria-current]') || menu.querySelector('nav a'))?.focus({ preventScroll: true })
    }
    pop(true)
  }

  async function closeShopMenu(destination, restoreFocus = true) {
    if (!menu.open || closing) return
    closing = true
    toggle.setAttribute('aria-expanded', 'false')
    toggle.setAttribute('aria-label', 'Mở menu')
    menuAnimation?.cancel()
    const animation = pop(false)
    if (animation) {
      try { await animation.finished } catch { return }
      if (menuAnimation !== animation || !closing) return
    }
    closing = false
    menu.close()
    animation?.cancel()
    if (restoreFocus && !destination) toggle.focus({ preventScroll: true })
    if (destination && !visitWithinHome(destination)) location.assign(destination)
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
    }
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      event.preventDefault()
      closeShopMenu()
    }
  })
  document.addEventListener('pointerdown', (event) => {
    if (menu.open && !menu.contains(event.target) && !toggle.contains(event.target)) closeShopMenu(undefined, false)
  })
}

function installLegacyShopMenu() {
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
}

if (menu.classList.contains('claude-popover')) installCompactShopMenu()
else installLegacyShopMenu()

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
    if (account.classList.contains("shop-account-cta")) account.textContent = label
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
