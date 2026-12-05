const one = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const dialog = one('#info')
function showInfo(title, description) {
  dialog.querySelector('h2').textContent = title
  dialog.querySelector('p').textContent = description
  dialog.showModal()
}
dialog.addEventListener('click', event => {
  if (event.target === dialog) dialog.close()
})
const toggle = one('header button[aria-expanded]')
const nav = one('#mobile-nav')
function setMenuOpen(open) {
  nav.hidden = !open
  toggle.setAttribute('aria-expanded', String(open))
  toggle.setAttribute('aria-label', open ? 'Đóng menu' : 'Mở menu')
  for (const area of all('main, footer')) area.inert = open
  if (open) nav.querySelector('a').focus()
}
function closeMenu() {
  setMenuOpen(false)
}
toggle.setAttribute('aria-controls', nav.id)
toggle.setAttribute('aria-label', 'Mở menu')
toggle.addEventListener('click', () => setMenuOpen(nav.hidden))
window.addEventListener('resize', () => {
  if (!nav.hidden && !toggle.offsetWidth) closeMenu()
})
nav.addEventListener('click', closeMenu)
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !nav.hidden) {
    closeMenu()
    toggle.focus()
  }
})
one('[aria-label="Scroll down"]')?.addEventListener('click', () => one('#shortcuts').scrollIntoView())
all('.plan button').forEach(button => {
  const plan = button.closest('.plan')
  const title = plan.querySelector('.pname')
  const product = title.dataset.plan
  button.addEventListener('click', async () => {
    if (!product) {
      showInfo(title.textContent, plan.querySelector('.pdesc').textContent)
      return
    }
    openCheckout(product, title.textContent, plan.querySelector('.price').textContent, plan.querySelector('.pdesc').textContent)
  })
})
all('button[data-tour]').forEach(button => button.addEventListener('click', () => { location.href = '/install-guide/' }))
all('[data-guide]').forEach(button => button.addEventListener('click', () => {
  if (button.classList.contains('lk-video-trigger')) one('.lk-steps').scrollIntoView()
  else showInfo('Cài lại DNS', 'Trang mô phỏng chỉ hiển thị giao diện hướng dẫn.')
}))
one('#reviews')?.addEventListener('click', event => {
  event.preventDefault()
  showInfo('Đánh giá', 'Chưa có đánh giá trong bản xem trước.')
})
const cards = all('button.cs-card')
if (cards.length) {
  const tabs = all('.cs-tab')
  const overlay = one('.cs-preview .overlay')
  const name = one('.cs-preview-name')
  const status = one('.cs-status')
  const upload = one('.cs-upload input')
  let chosen = null
  let uploaded = null
  function selectFrame(card, image, label) {
    chosen = card
    cards.forEach(item => {
      item.classList.toggle('sel', item === card)
      item.setAttribute('aria-pressed', String(item === card))
    })
    for (const img of [overlay, one('.cs-dock .overlay')]) img.src = image
    name.textContent = one('.cs-dock .cs-card-name').textContent = label
    status.textContent = one('.cs-dock-sub').textContent = 'Xem trước'
  }
  cards.forEach(card => card.addEventListener('click', () => {
    selectFrame(card, card.querySelector('.overlay').src, card.querySelector('.cs-card-name').textContent)
  }))
  tabs.forEach((tab, index) => tab.addEventListener('click', () => {
    tabs.forEach(item => {
      item.classList.toggle('on', item === tab)
      item.setAttribute('aria-selected', String(item === tab))
    })
    const group = tab.firstChild.textContent.trim().toLocaleLowerCase('vi')
    cards.forEach(card => {
      card.hidden = index > 0 && !card.dataset.cat.toLocaleLowerCase('vi').startsWith(group)
    })
    one('.cs-count').textContent = cards.filter(card => !card.hidden).length + ' khung'
    upload.parentElement.hidden = index !== 0
  }))
  upload.disabled = false
  upload.addEventListener('change', () => {
    const file = upload.files[0]
    if (!file) return
    if (uploaded) URL.revokeObjectURL(uploaded)
    uploaded = URL.createObjectURL(file)
    selectFrame(null, uploaded, file.name)
  })
  const dockButton = one('.cs-dock button')
  dockButton.textContent = 'Chọn khung này'
  for (const button of [dockButton, one('.cs-preview button')]) {
    button.addEventListener('click', () => {
      if (chosen) localStorage.setItem('uplocket-preview-frame', chosen.querySelector('.overlay').getAttribute('src'))
      status.textContent = one('.cs-dock-sub').textContent = 'Đã chọn'
      showInfo(name.textContent, 'Đã chọn khung cho bản xem trước trên thiết bị này.')
    })
  }
  const saved = localStorage.getItem('uplocket-preview-frame')
  const initial = cards.find(card => card.querySelector('.overlay').getAttribute('src') === saved) || cards[0]
  initial.click()
}
const widget = one('.phone-widget')
if (widget && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const avatars = ['michid', 'ava', 'laurel', 'karima', 'matt', 'ava', 'mika', 'kyle']
  const captions = ['good-morning', 'sunset-time', '', 'austin-tx']
  let slide = 0
  setInterval(() => {
    if (document.hidden || scrollY > innerHeight) return
    slide = (slide + 1) % avatars.length
    one('.widget-photo').src = '/assets/index/bubbles/widget-' + (slide + 1) + '.webp'
    one('.widget-avatar').src = '/assets/index/bubbles/' + avatars[slide] + '.webp'
    const caption = one('.widget-caption')
    caption.hidden = !captions[slide]
    if (captions[slide]) caption.src = '/assets/index/captions/' + captions[slide] + '.webp'
  }, 3800)
}
