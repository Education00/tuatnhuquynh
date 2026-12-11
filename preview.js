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
const shopHeader = one('.shop-header')
function positionShopBar() {
  shopHeader.classList.toggle('shop-floating', window.scrollY > 24)
}
window.addEventListener('scroll', positionShopBar, {passive:true})
positionShopBar()
const toggle = one('#shop-toggle')
const menu = one('#shop-menu')
menu.querySelectorAll('nav a').forEach((link, index) => {
  link.style.setProperty('--reveal-delay', (85 + Math.min(index, 7) * 28) + 'ms')
})
toggle.onclick = () => {
  if(menu.open) return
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
  toggle.setAttribute('aria-expanded','true')
  toggle.setAttribute('aria-label','Đóng menu')
}
function visitWithinHome(destination) {
  const url = new URL(destination,location.href)
  if (location.pathname !== '/' || url.origin !== location.origin || url.pathname !== '/' ||
      (url.search && location.search !== url.search)) return false
  const target = url.hash ? document.getElementById(url.hash.slice(1)) : null
  if (url.hash && !target) return false
  document.documentElement.removeAttribute('data-home-intro')
  if (url.href !== location.href) history.pushState(history.state,'',url.href)
  if (target) target.scrollIntoView({block:'start'})
  else window.scrollTo({left:0,top:0,behavior:'instant'})
  return true
}
function ordinaryLink(event,link) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !link.target
}
one('.shop-brand')?.addEventListener('click',event => {
  const link = event.currentTarget
  if (ordinaryLink(event,link) && visitWithinHome(link.href)) event.preventDefault()
})
async function closeShopMenu(destination) {
  if (!menu.open || !menu.classList.contains('is-visible')) return
  menu.classList.remove('is-visible')
  const fade = menu.getAnimations().find(animation => animation.transitionProperty === 'opacity')
  if (fade) await fade.finished.catch(() => {})
  menu.close()
  if (destination && !visitWithinHome(destination)) location.assign(destination)
}
menu.onclose = () => {
  toggle.setAttribute('aria-expanded',String(menu.open))
  toggle.setAttribute('aria-label',menu.open?'Đóng menu':'Mở menu')
}
menu.addEventListener('cancel', event => {
  event.preventDefault()
  closeShopMenu()
})
menu.addEventListener('click', event => {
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
    if (event.clientX < rect.left || event.clientX >= rect.right ||
        event.clientY < rect.top || event.clientY >= rect.bottom) closeShopMenu()
  }
})
function setShopTheme(dark) {
  document.documentElement.classList.toggle('shop-night',dark)
  for (const control of all('[data-mode]')) control.setAttribute('aria-pressed', String((control.dataset.mode === 'dark') === dark))
  for (const control of all('[data-theme-switch]')) {
    control.querySelector('use').setAttribute('href','/assets/menu-icons.svg#'+(dark ? 'sun' : 'moon'))
    control.setAttribute('aria-label',dark ? 'Bật giao diện sáng' : 'Bật giao diện tối')
    control.setAttribute('aria-pressed',String(dark))
  }
}
setShopTheme(localStorage.getItem('shop-theme') === 'dark')
for (const control of all('[data-theme-switch],[data-mode]')) control.onclick = () => {
  const dark = control.dataset.mode ? control.dataset.mode === 'dark' : !document.documentElement.classList.contains('shop-night')
  setShopTheme(dark)
  localStorage.setItem('shop-theme',dark ? 'dark' : 'light')
}
if (one('#mod-plans') && new URLSearchParams(location.search).get('plan') === 'trial') {
  one('[aria-controls="mod-plans"]').click()
  const trial = one('[data-plan="trial"]').closest('.plan')
  trial.scrollIntoView({block:'center',inline:'center'})
}
one('[aria-label="Scroll down"]')?.addEventListener('click', () => one('#shortcuts').scrollIntoView())
const goldUpgrade = one('#gold-upgrade-dialog')
const goldPending = new Map()
const goldPaymentOrigin='https://payment.huuanh.shop'
const goldPrices = {'gold-1':10000,'gold-3':25000,'gold-6':50000,'gold-12':85000}
const goldPath = /^\/gold-payment\.html#[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const goldCurrency=n=>new Intl.NumberFormat('vi-VN').format(n)+'đ'
const quoteValid=q=>q&&Object.hasOwn(goldPrices,q.plan)&&q.baseAmount===goldPrices[q.plan]&&
  Number.isSafeInteger(q.amount)&&Number.isSafeInteger(q.discountAmount)&&q.discountAmount>=0&&
  q.amount===q.baseAmount-q.discountAmount&&q.amount>=2000
const getGoldApi=()=>import('/gold-order-client.mjs?v=pricing-1').then(m=>m.goldOrderApi)
if(one('#original-plan')) {
  // A failed catalog lookup leaves list prices alone; the modal always loads a fresh quote.
  getGoldApi().then(api=>api({action:'catalog'})).then(({plans})=>{
    if(!Array.isArray(plans)) return
    for(const q of plans){
      if(!quoteValid(q)||q.discountAmount===0) continue
      const card=one('[data-gold-plan="'+q.plan+'"]')?.closest('.plan')
      if(!card) continue
      const price=card.querySelector('.price')
      price.textContent=goldCurrency(q.amount)
      price.setAttribute('aria-label',q.amount+' đồng')
      card.querySelector('.official-tier-price-note').textContent='Giá gốc '+goldCurrency(q.baseAmount)+' · Giảm '+goldCurrency(q.discountAmount)
    }
  }).catch(()=>{})
}

function openGoldUpgrade(term,plan,price) {
  if (!goldUpgrade || goldUpgrade.open || !Object.hasOwn(goldPrices,plan)) return
  const confirm=goldUpgrade.querySelector('#gold-checkout-start')
  const error=goldUpgrade.querySelector('#gold-modal-error')
  const input=goldUpgrade.querySelector('#gold-promo-code')
  const apply=goldUpgrade.querySelector('#gold-promo-check')
  const status=goldUpgrade.querySelector('#gold-promo-status')
  const priceNode=goldUpgrade.querySelector('#gold-upgrade-price')
  const key=Symbol();goldUpgrade.checkoutRequest=key
  const current=()=>goldUpgrade.open&&goldUpgrade.checkoutRequest===key
  const code=()=>input.value.trim().toUpperCase()
  let quote=null, count=0, submitting=false
  goldUpgrade.querySelector('#gold-upgrade-term').textContent=term
  input.value=''; status.textContent=''; error.textContent='';priceNode.textContent=price
  confirm.textContent='Xác nhận và tạo đơn'
  apply.disabled=input.disabled=false
  async function reload(notice=''){
    const promo=code()
    const version=++count
    quote=null;confirm.disabled=true
    error.textContent='';status.textContent='Đang kiểm tra giá…'
    try {
      const api=await getGoldApi()
      const q=await api({action:'quote',plan,promo:promo||null})
      if(!current()||version!==count||code()!==promo) return
      if(!quoteValid(q)||q.plan!==plan||(q.promo??'')!==promo) throw Error('quote')
      quote=q;priceNode.textContent=goldCurrency(q.amount)
      status.textContent=notice||(q.discountAmount
        ? 'Giảm '+goldCurrency(q.discountAmount)+(q.applied==='plan'&&promo?' · Đã chọn ưu đãi tốt hơn':'')
        : '')
      confirm.disabled=false
    } catch(e) {
      if(!current()||version!==count||code()!==promo) return
      status.textContent=''
      error.textContent=e.code==='invalid_promo'
        ? 'Mã không dùng được. Xóa mã để xem giá không áp dụng mã.'
        : 'Chưa kiểm tra được giá. Bấm Áp dụng để thử lại.'
    }
  }
  apply.onclick=()=>reload()
  input.oninput=()=>{
    ++count;quote=null;confirm.disabled=true
    error.textContent='';status.textContent=code()?'Bấm Áp dụng để kiểm tra mã.':''
    if(!code()) reload()
  }
  input.onkeydown=event=>{
    if(event.key==='Enter'&&!event.isComposing) {event.preventDefault();if(!submitting) reload()}
  }
  confirm.onclick=async()=>{
    if(confirm.disabled||submitting||!current()||!quote||(quote.promo??'')!==code()) return
    submitting=true;confirm.disabled=apply.disabled=input.disabled=true
    confirm.textContent='Đang tạo đơn…';error.textContent=''
    const chosen=quote
    const quoteKey=plan+'|'+(chosen.promo??'')+'|'+chosen.amount
    try {
      const api=await getGoldApi()
      if(!current()) return
      let pending=goldPending.get(quoteKey)
      if(!pending||Date.now()-pending.at>14*60*1000){
        pending={id:crypto.randomUUID(),at:Date.now()};goldPending.set(quoteKey,pending)
      }
      const order=await api({action:'begin',plan,promo:chosen.promo,expectedAmount:chosen.amount,requestId:pending.id})
      if(!quoteValid(order)||order.plan!==plan||order.amount!==chosen.amount||!goldPath.test(order.checkoutPath))
        throw Error('gold_order_mismatch')
      if(!current()) return
      location.assign(goldPaymentOrigin+order.checkoutPath)
      goldPending.delete(quoteKey)
      return
    } catch(e) {
      if(!current()) return
      submitting=false;input.disabled=apply.disabled=false
      confirm.textContent='Xác nhận và tạo đơn'
      if(e.code==='price_changed'||e.code==='invalid_promo'){
        goldPending.delete(quoteKey)
        reload('Giá đã cập nhật. Kiểm tra lại rồi bấm xác nhận.')
      }else{
        confirm.disabled=false
        error.textContent='Chưa mở được trang thanh toán. Bạn có thể thử lại, chưa cần chuyển khoản.'
      }
    }
  }
  goldUpgrade.showModal()
  reload()
}
goldUpgrade?.addEventListener('click', event => {
  if (event.target === goldUpgrade) goldUpgrade.close()
})
all('.plan button').forEach(button => {
  const plan = button.closest('.plan')
  const title = plan.querySelector('.pname')
  const product = title.dataset.plan
  button.addEventListener('click', async () => {
    if (button.classList.contains('official-upgrade-btn')) {
      openGoldUpgrade(plan.getAttribute('aria-label'),button.dataset.goldPlan,plan.querySelector('.price').textContent.trim())
      return
    }
    if (!product) {
      showInfo(title.textContent, plan.querySelector('.pdesc').textContent)
      return
    }
    if (!lastLookupHandle) {
      const input = one('#lookup-input')
      input.focus()
      one('#lookup-response').textContent = 'Tra cứu tài khoản nhận gói trước khi thanh toán.'
      return
    }
    const destination = new URL('/payment.html', location.origin)
    destination.searchParams.set('plan', product)
    if (lastLookupHandle) destination.hash = new URLSearchParams({handle:lastLookupHandle})
    location.assign(destination)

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
  const tile = widget.parentElement
  const grid = tile.parentElement
  const avatars = ['michid', 'ava', 'laurel', 'karima', 'matt', 'ava', 'mika', 'kyle']
  const captions = ['good-morning', 'sunset-time', '', 'austin-tx']
  const reactions = [
    ['☀️','🤎','😎'], ['🌅','🧡','😍'], ['✨','💙','😘'], ['🥂','💜','😍'],
    ['🌳','💚','👟'], ['🌊','🩵','😂'], ['🌼','💛','🥰'], ['⛵','🤍','😎']
  ]
  const positions = [12, 68, 32, 84, 20, 55, 76, 42]
  const effects = document.createElement('div')
  effects.className = 'widget-reactions'
  effects.setAttribute('aria-hidden', 'true')
  widget.append(effects)
  let slide = 0
  let entered = !document.documentElement.hasAttribute('data-home-intro')
  let visible = false
  let nextSlide
  tile.hidden = !entered

  function showReactions() {
    effects.replaceChildren(...positions.map((left, index) => {
      const emoji = document.createElement('span')
      emoji.textContent = reactions[slide][index % 3]
      emoji.style.left = left+'%'
      emoji.style.animationDelay = (.9 + index * .135)+'s'
      return emoji
    }))
  }

  function updateWidget() {
    if (!entered) {
      entered = true
      const icons = [...grid.children].slice(1)
      const before = icons.map(icon => icon.getBoundingClientRect())
      tile.hidden = false
      tile.animate([{opacity:0, transform:'translateY(-14px) scale(1.5)'}, {opacity:1, transform:'none'}],
        {duration:520, easing:'cubic-bezier(.22,.9,.28,1.12)'})
      icons.forEach((icon, i) => {
        const after = icon.getBoundingClientRect()
        icon.animate([{transform:'translate('+(before[i].left-after.left)+'px,'+(before[i].top-after.top)+'px)'}, {transform:'none'}],
          {duration:440,easing:'cubic-bezier(.22,.9,.28,1.1)'})
      })
    } else {
      slide = (slide + 1) % avatars.length
      const oldPhoto = widget.querySelector('.widget-photo').cloneNode()
      oldPhoto.classList.add('widget-previous-photo')
      widget.querySelector('.widget-photo').after(oldPhoto)
      widget.querySelector('.widget-photo').src = '/assets/index/bubbles/widget-'+(slide+1)+'.webp'
      oldPhoto.animate([{opacity:1},{opacity:0}], {duration:500,easing:'ease-in-out'}).onfinish = () => oldPhoto.remove()
      widget.querySelector('.widget-avatar').src = '/assets/index/bubbles/'+avatars[slide]+'.webp'
      const caption = widget.querySelector('.widget-caption')
      caption.hidden = !captions[slide]
      if (captions[slide]) caption.src = '/assets/index/captions/'+captions[slide]+'.webp'
    }
    showReactions()
    nextSlide = setTimeout(updateWidget, 3400)
  }

  function scheduleWidget() {
    clearTimeout(nextSlide)
    if (visible && !document.hidden) {
      const revealDelay = parseFloat(getComputedStyle(grid).getPropertyValue('--hero-start')) || 0
      nextSlide = setTimeout(updateWidget, entered ? 3400 : 1200 + Math.max(0, revealDelay * 1000 - performance.now()))
    }
  }
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    scheduleWidget()
  }, {threshold:0.2}).observe(grid)
  document.addEventListener('visibilitychange', scheduleWidget)
}

// Navigation labels mirror the local session; the account page verifies it with Auth.
function updateAccountLink() {
  let label = 'Đăng nhập tài khoản'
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
window.addEventListener('pageshow',event => {
  if (event.persisted) document.documentElement.removeAttribute('data-home-intro')
  updateAccountLink()
})
window.addEventListener('storage',updateAccountLink)
