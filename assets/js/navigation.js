import { storeSession, watchAccount } from './account/store-session.js'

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
  const rows = [...menu.querySelectorAll('nav > :is(a, h2)')]
  let reveals = []
  let menuAnimation
  let closing = false
  let openedByKeyboard = false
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
    const keyboard = event.detail === 0
    if (menu.open && !closing) { closeShopMenu(undefined, keyboard); return }
    openedByKeyboard = keyboard
    if (!keyboard) toggle.blur()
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
    if (keyboard) {
      (menu.querySelector('nav a[aria-current]') || menu.querySelector('nav a'))?.focus({ preventScroll: true })
    }
    pop(true)
    for (const animation of reveals) animation.cancel()
    reveals = []
    if (!reduceMotion.matches && menu.animate) {
      reveals = rows.map((row, index) =>
        row.animate([{ opacity: 0, transform: 'translateY(-2px)' }, { opacity: 1, transform: 'none' }], {
          duration: 135, delay: 24 + index * 19, easing: 'ease-out', fill: 'backwards'
        })
      )
    }
  }

  async function closeShopMenu(destination, restoreFocus = openedByKeyboard) {
    if (!menu.open || closing) return
    closing = true
    toggle.setAttribute('aria-expanded', 'false')
    toggle.setAttribute('aria-label', 'Mở menu')
    menuAnimation?.cancel()
    for (const reveal of reveals) {
      if (reveal.playState === 'running') reveal.pause()
    }
    const animation = pop(false)
    if (animation) {
      try { await animation.finished } catch { return }
      if (menuAnimation !== animation || !closing) return
    }
    closing = false
    menu.close()
    for (const reveal of reveals) reveal.cancel()
    reveals = []
    animation?.cancel()
    if (restoreFocus && !destination) toggle.focus({ preventScroll: true })
    else if (document.activeElement === toggle) toggle.blur()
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
      closeShopMenu(undefined, true)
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
let changingTheme = false
function revealTheme(control, dark) {
  const root = document.documentElement
  const change = () => {
    setShopTheme(dark)
    try {
      localStorage.setItem('shop-theme', dark ? 'dark' : 'light')
    } catch {}
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !menu.classList.contains('claude-popover')) {
    change()
    return
  }
  const { x, y, width, height } = control.getBoundingClientRect()
  const cx = x + width / 2
  const cy = y + height / 2
  const radius = Math.ceil(Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy)))
  root.style.setProperty('--theme-origin', cx + 'px ' + cy + 'px')
  root.style.setProperty('--theme-radius', radius + 'px')
  const done = () => {
    root.classList.remove('theme-changing')
    changingTheme = false
  }
  changingTheme = true
  root.classList.add('theme-changing')
  if (document.startViewTransition && CSS.supports('selector(::view-transition-new(root))')) {
    const transition = document.startViewTransition(change)
    transition.ready.catch(() => {})
    transition.finished.then(done, done)
    return
  }
  // Older WebKit: a single, non-interactive colour wash masks the palette change.
  if (!root.animate) { change(); done(); return }
  const layer = document.createElement('div')
  layer.className = 'theme-wash'
  layer.style.background = dark ? '#261f18' : '#fffaf0'
  document.body.append(layer)
  const finish = () => { layer.remove(); done() }
  const sweep = layer.animate([
    { clipPath: 'circle(0 at var(--theme-origin))' },
    { clipPath: 'circle(var(--theme-radius) at var(--theme-origin))' }
  ], { duration: 250, easing: 'ease-out', fill: 'forwards' })
  sweep.finished.catch(() => {}).then(() => {
    change()
    layer.animate([{ opacity: 1 }, { opacity: 0 }], 105).finished.then(finish, finish)
  })
}
for (const control of all('[data-theme-switch],[data-mode]'))
  control.onclick = () => {
    const dark = control.dataset.mode
      ? control.dataset.mode === 'dark'
      : !document.documentElement.classList.contains('shop-night')
    if (!changingTheme && dark !== document.documentElement.classList.contains('shop-night'))
      revealTheme(control, dark)
  }
let labelRequest = 0
async function updateAccountLink() {
  const request = ++labelRequest
  let label = 'Đăng nhập'
  try {
    if ((await storeSession()).signedIn) label = 'Tài khoản của tôi'
  } catch { label = 'Tài khoản' }
  if (request !== labelRequest) return
  const account = one('.shop-account')
  if (account) {
    account.setAttribute('aria-label', label)
    account.title = label
    if (account.classList.contains("shop-account-cta")) account.textContent = label
  }
  const menuLabel = one('[data-account-label] span')
  if (menuLabel) menuLabel.textContent = label
}
watchAccount(updateAccountLink)
updateAccountLink()
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return
  document.documentElement.removeAttribute('data-home-intro')
  updateAccountLink()
})
window.addEventListener('storage', updateAccountLink)
