import { setupGoldRecipient } from './payment/gold-recipient.js?v=zioauth5'
import { storefront } from './ziokatz.js?v=zioauth1'
import { loginForPurchase, purchasePlan, requireBuyer, takePurchaseTarget } from './account/purchase.js?v=triallogin1'
import { openModDialog, modCatalog } from './payment/mod-dialog.js?v=dnsbrand1'
import { goldOrderApi } from './payment/gold-order-client.mjs?v=linked1'
import { money as goldCurrency } from './format.js'
import { lastLookupProfile } from './locket-lookup.js?v=upgrade1'

const one = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
// Remove data-mod-only from <main> to reopen the other products.
if (one('main[data-mod-only]')) {
  const zalo = one('.zalo-fab')
  for (const button of all('[data-gold-plan], .vip-bottom button, .vip-shop')) {
    button.disabled = true
    button.hidden = true
    if (button.matches('.vip-shop')) continue
    const contact = document.createElement('a')
    contact.className = 'maintenance-contact'
    contact.href = zalo.href
    contact.target = '_blank'
    contact.rel = 'noopener noreferrer'
    contact.textContent = 'Liên hệ'
    const title = button.getAttribute('aria-describedby')
    if (title) contact.setAttribute('aria-describedby', title)
    button.after(contact)
  }
}

const modTab = one('[aria-controls="mod-plans"]')
async function refreshModPrices() {
  const prices = await modCatalog()
  for (const name of all('#mod-plans [data-plan]')) {
    if (name.dataset.plan === 'trial') continue
    const amount = prices.get(name.dataset.plan)
    const price = name.closest('.plan').querySelector('.price')
    price.removeAttribute('data-price-pending')
    if (amount == null) {
      if (!price.hasAttribute('aria-label')) price.textContent = 'Xem giá'
      continue
    }
    price.textContent = goldCurrency(amount)
    price.setAttribute('aria-label', amount + ' đồng')
  }
}
modTab?.addEventListener('click', refreshModPrices)
if (modTab?.getAttribute('aria-pressed') === 'true') refreshModPrices()
const modBundle = one('#mod-bundle-template')
if (modBundle) {
  for (const features of all('#mod-plans .mod-features')) {
    features.after(modBundle.content.cloneNode(true))
  }
}

one('#lookup-response')?.addEventListener('click', event => {
  if (event.target.closest('.md-upgrade') && lastLookupProfile) {
    openModDialog('trial', lastLookupProfile.username, { profile: lastLookupProfile, upgrade: true })
  }
})
function showTrialPricing() {
  document.documentElement.removeAttribute('data-home-intro')
  one('[aria-controls="mod-plans"]').click()
  one('#mod-plans').scrollTo({ left: 0, behavior: 'instant' })
  one('#pricing').scrollIntoView({ block: 'start' })
}
if (one('#mod-plans') && new URLSearchParams(location.search).get('plan') === 'trial') {
  showTrialPricing()
  // Keep standalone trial links working. The pricing shortcut only shows the card.
  if (!location.hash) void choosePlan(one('#mod-plans [data-plan="trial"]').closest('.plan').querySelector('button'))
}
one('.shop-receive')?.addEventListener('click', event => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  const url = event.currentTarget.href
  if (url !== location.href) history.pushState(history.state, '', url)
  showTrialPricing()
})
one('[aria-label="Cuộn xuống"]')?.addEventListener('click', () => one('#pricing')?.scrollIntoView())
const goldUpgrade = one('#gold-upgrade-dialog')
const recipient = setupGoldRecipient()
const goldTab = one('[aria-controls="original-plan"]')
goldTab?.addEventListener('click', () => {
  if (!one('main[data-mod-only]')) recipient?.activate()
})
if (!one('main[data-mod-only]') && location.hash === '#gold-connect') {
  goldTab?.click()
  one('#gold-connect')?.scrollIntoView({ block: 'center' })
}
const goldPending = new Map()
const goldPaymentOrigin = 'https://payment.huuanh.shop'
const goldPrices = { 'gold-1': 10000, 'gold-2': 20000, 'gold-3': 30000, 'gold-6': 50000, 'gold-12': 90000 }
const goldPath = /^\/gold-payment\.html#[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const quoteValid = (q) =>
  q &&
  Object.hasOwn(goldPrices, q.plan) &&
  Number.isSafeInteger(q.baseAmount) && q.baseAmount >= 2000 && q.baseAmount <= 100000000 &&
  Number.isSafeInteger(q.amount) &&
  Number.isSafeInteger(q.discountAmount) &&
  q.discountAmount >= 0 &&
  q.amount === q.baseAmount - q.discountAmount &&
  (q.amount === 0 || q.amount >= 2000)
// Only reuse public, coupon-free prices. Reservation checks expectedAmount atomically.
const publicQuotes = new Map()
function rememberPrice(q) {
  if (!quoteValid(q) || q.promo != null) return
  publicQuotes.set(q.plan, { quote: q, at: performance.now() })
  const card = one('[data-gold-plan="' + q.plan + '"]')?.closest('.plan')
  if (!card) return
  const price = card.querySelector('.price')
  price.removeAttribute('data-price-pending')
  price.textContent = goldCurrency(q.amount)
  price.setAttribute('aria-label', q.amount + ' đồng')
  card.querySelector('.official-tier-price-note').textContent = q.discountAmount
    ? 'Giá gốc ' + goldCurrency(q.baseAmount) + ' · Giảm ' + goldCurrency(q.discountAmount)
    : 'Thanh toán một lần'
}

let loadingCatalog
if (one('#original-plan')) {
  loadingCatalog = goldOrderApi({ action: 'catalog' })
    .then(({ plans }) => {
      if (Array.isArray(plans)) plans.forEach(rememberPrice)
    })
    .catch(() => {}) // A missing price falls back to an individual quote.
    .finally(() => {
      for (const price of all('#original-plan [data-price-pending]')) {
        price.removeAttribute('data-price-pending')
        price.textContent = 'Xem giá'
      }
      loadingCatalog = null
    })
}

async function goldQuote(plan, promo, refresh) {
  if (!promo && !refresh) {
    if (loadingCatalog) await loadingCatalog
    const saved = publicQuotes.get(plan)
    if (saved && performance.now() - saved.at < 60000) return saved.quote
  }
  return goldOrderApi({ action: 'quote', plan, promo: promo || null })
}

function openGoldUpgrade(term, plan, price, account) {
  if (!account || recipient?.current !== account) return
  if (!goldUpgrade || goldUpgrade.open || !Object.hasOwn(goldPrices, plan)) return
  const confirm = goldUpgrade.querySelector('#gold-checkout-start')
  const error = goldUpgrade.querySelector('#gold-modal-error')
  const input = goldUpgrade.querySelector('#gold-promo-code')
  const apply = goldUpgrade.querySelector('#gold-promo-check')
  const status = goldUpgrade.querySelector('#gold-promo-status')
  const priceNode = goldUpgrade.querySelector('#gold-upgrade-price')
  const key = Symbol()
  goldUpgrade.checkoutRequest = key
  const current = () => goldUpgrade.open && goldUpgrade.checkoutRequest === key && recipient.current === account
  const code = () => input.value.trim().toUpperCase()
  let quote = null,
    count = 0,
    submitting = false
  goldUpgrade.querySelector('#gold-upgrade-term').textContent = term
  goldUpgrade.querySelector('#gold-recipient').textContent = 'Tài khoản nhận Gold · @' + account.username
  input.value = ''
  status.textContent = ''
  error.textContent = ''
  priceNode.textContent = price
  confirm.textContent = 'Xác nhận thanh toán'
  apply.disabled = input.disabled = false
  async function reload(notice = '') {
    const promo = code()
    const version = ++count
    quote = null
    confirm.disabled = true
    error.textContent = ''
    status.textContent = 'Đang kiểm tra giá…'
    try {
      const q = await goldQuote(plan, promo, Boolean(notice))
      if (!current() || version !== count || code() !== promo) return
      if (!quoteValid(q) || q.plan !== plan || (q.promo ?? '') !== promo) throw Error('quote')
      if (!promo && publicQuotes.get(plan)?.quote !== q) rememberPrice(q)
      priceNode.textContent = goldCurrency(q.amount)
      quote = q
      confirm.textContent = q.amount === 0 ? 'Xác nhận đơn 0đ' : 'Xác nhận thanh toán'
      status.textContent =
        notice ||
        (q.discountAmount
          ? 'Giảm ' +
            goldCurrency(q.discountAmount) +
            (q.applied === 'plan' && promo ? ' · Đã chọn ưu đãi tốt hơn' : '')
          : '')
      confirm.disabled = false
    } catch (e) {
      if (!current() || version !== count || code() !== promo) return
      status.textContent = ''
      error.textContent =
        e.code === 'invalid_promo'
          ? 'Mã giảm giá không hợp lệ hoặc đã hết hạn.'
          : 'Chưa kiểm tra được giá. Bấm Áp dụng để thử lại.'
    }
  }
  apply.onclick = () => reload()
  input.oninput = () => {
    ++count
    quote = null
    confirm.disabled = true
    error.textContent = ''
    status.textContent = code() ? 'Chọn “Áp dụng” để kiểm tra mã.' : ''
    if (!code()) reload()
  }
  input.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      if (!submitting) reload()
    }
  }
  confirm.onclick = async () => {
    if (confirm.disabled || submitting || !current() || !quote || (quote.promo ?? '') !== code()) return
    submitting = true
    confirm.disabled = apply.disabled = input.disabled = true
    confirm.textContent = 'Đang tạo đơn…'
    error.textContent = ''
    const chosen = quote
    const quoteKey = account.connectionId + '|' + plan + '|' + (chosen.promo ?? '') + '|' + chosen.amount
    try {
      let pending = goldPending.get(quoteKey)
      if (!pending || Date.now() - pending.at > 14 * 60 * 1000) {
        pending = { id: crypto.randomUUID(), at: Date.now() }
        goldPending.set(quoteKey, pending)
      }
      const order = await goldOrderApi({
        action: 'begin',
        connectionId: account.connectionId,
        plan,
        promo: chosen.promo,
        expectedAmount: chosen.amount,
        requestId: pending.id
      })
      if (
        !quoteValid(order) ||
        order.plan !== plan ||
        order.amount !== chosen.amount ||
        !goldPath.test(order.checkoutPath)
      )
        throw Error('gold_order_mismatch')
      if (!current()) return
      location.assign(goldPaymentOrigin + order.checkoutPath)
      goldPending.delete(quoteKey)
      return
    } catch (e) {
      if (!current()) return
      submitting = false
      input.disabled = apply.disabled = false
      confirm.textContent = chosen.amount === 0 ? 'Xác nhận đơn 0đ' : 'Xác nhận thanh toán'
      if (e.code === 'session_expired') {
        error.textContent = 'Phiên đăng nhập đã hết hạn. '
        error.append(
          Object.assign(document.createElement('a'), { href: loginForPurchase(plan), textContent: 'Đăng nhập lại' })
        )
      } else if (e.code === 'account_changed') {
        error.textContent = 'Kết nối đã thay đổi hoặc hết hạn. Đóng cửa sổ rồi kiểm tra lại tài khoản Locket.'
      } else if (e.code === 'rate_limit' || e.code === 'gold_not_open') {
        error.textContent =
          e.code === 'rate_limit'
            ? 'Bạn đã tạo nhiều đơn liên tiếp. Vui lòng thử lại sau.'
            : 'Gói này đang tạm ngừng nhận đơn.'
      } else if (e.code === 'price_changed' || e.code === 'invalid_promo') {
        goldPending.delete(quoteKey)
        publicQuotes.delete(plan)
        reload('Giá đã cập nhật. Kiểm tra lại rồi bấm xác nhận.')
      } else {
        confirm.disabled = false
        error.textContent = 'Chưa mở được trang thanh toán. Vui lòng thử lại.'
      }
    }
  }
  goldUpgrade.showModal()
  reload()
}
goldUpgrade?.addEventListener('close', () => {
  goldUpgrade.querySelector('#gold-recipient').textContent = ''
  goldUpgrade.querySelector('#gold-checkout-start').onclick = null
})
goldUpgrade?.addEventListener('click', (event) => {
  if (event.target === goldUpgrade) goldUpgrade.close()
})
async function choosePlan(button, returning = false) {
  // Direct buy and login return links also enter here without clicking a button.
  if (button.disabled) return
  const card = button.closest('.plan')
  const gold = button.dataset.goldPlan
  const product = gold || card.querySelector('.pname').dataset.plan
  const target = returning && !gold ? takePurchaseTarget(product) : null
  const handle = gold ? '' : target?.handle ?? lastLookupProfile?.username
  if (!await requireBuyer(product, handle, returning)) return
  one('#purchase-status').hidden = true
  if (gold) {
    const label = card.getAttribute('aria-label')
    const price = card.querySelector('.price').textContent.trim()
    const proceed = (account) => {
      if (account && !one('#original-plan').hidden) openGoldUpgrade(label, gold, price, account)
    }
    const account = await recipient?.prepare(proceed)
    if (account) proceed(account)
  } else {
    openModDialog(product, handle, { profile: lastLookupProfile, receipt: target?.receipt })
  }
}

all('.plan button').forEach(button => button.addEventListener('click', () => choosePlan(button)))

// Resume only the review step. Returning from sign-in never submits an order.
const query = new URLSearchParams(location.search)
const resume = purchasePlan(query.get('resume'))
const selected = resume || purchasePlan(query.get('buy'))
if (selected) {
  history.replaceState(history.state, '', '/#pricing')
  const gold = one('[data-gold-plan="' + selected + '"]')
  const button = gold || one('[data-plan="' + selected + '"]')?.closest('.plan').querySelector('button')
  if (button) {
    one(gold ? '[aria-controls="original-plan"]' : '[aria-controls="mod-plans"]')?.click()
    button.closest('.plan').scrollIntoView({ block: 'center', inline: 'center' })
    choosePlan(button, Boolean(resume))
  }
}

const widget = one('.phone-widget')
if (widget && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const tile = widget.parentElement
  const grid = tile.parentElement
  const avatars = ['michid', 'ava', 'laurel', 'karima', 'matt', 'ava', 'mika', 'kyle']
  const captions = ['good-morning', 'sunset-time', '', 'austin-tx']
  const reactions = [
    ['☀️', '🤎', '😎'],
    ['🌅', '🧡', '😍'],
    ['✨', '💙', '😘'],
    ['🥂', '💜', '😍'],
    ['🌳', '💚', '👟'],
    ['🌊', '🩵', '😂'],
    ['🌼', '💛', '🥰'],
    ['⛵', '🤍', '😎']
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
    effects.replaceChildren(
      ...positions.map((left, index) => {
        const emoji = document.createElement('span')
        emoji.textContent = reactions[slide][index % 3]
        emoji.style.left = left + '%'
        emoji.style.animationDelay = 0.9 + index * 0.135 + 's'
        return emoji
      })
    )
  }

  function updateWidget() {
    if (!entered) {
      entered = true
      const icons = [...grid.children].slice(1)
      const before = icons.map((icon) => icon.getBoundingClientRect())
      tile.hidden = false
      tile.animate(
        [
          { opacity: 0, transform: 'translateY(-14px) scale(1.5)' },
          { opacity: 1, transform: 'none' }
        ],
        { duration: 520, easing: 'cubic-bezier(.22,.9,.28,1.12)' }
      )
      icons.forEach((icon, i) => {
        const after = icon.getBoundingClientRect()
        icon.animate(
          [
            {
              transform:
                'translate(' + (before[i].left - after.left) + 'px,' + (before[i].top - after.top) + 'px)'
            },
            { transform: 'none' }
          ],
          { duration: 440, easing: 'cubic-bezier(.22,.9,.28,1.1)' }
        )
      })
    } else {
      slide = (slide + 1) % avatars.length
      const oldPhoto = widget.querySelector('.widget-photo').cloneNode()
      oldPhoto.classList.add('widget-previous-photo')
      widget.querySelector('.widget-photo').after(oldPhoto)
      widget.querySelector('.widget-photo').src = '/assets/index/bubbles/widget-' + (slide + 1) + '.webp'
      oldPhoto.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, easing: 'ease-in-out' }).onfinish =
        () => oldPhoto.remove()
      widget.querySelector('.widget-avatar').src = '/assets/index/bubbles/' + avatars[slide] + '.webp'
      const caption = widget.querySelector('.widget-caption')
      caption.hidden = !captions[slide]
      if (captions[slide]) caption.src = '/assets/index/captions/' + captions[slide] + '.webp'
    }
    showReactions()
    nextSlide = setTimeout(updateWidget, 3400)
  }

  function scheduleWidget() {
    clearTimeout(nextSlide)
    if (visible && !document.hidden) {
      const revealDelay = parseFloat(getComputedStyle(grid).getPropertyValue('--hero-start')) || 0
      nextSlide = setTimeout(
        updateWidget,
        entered ? 3400 : 1200 + Math.max(0, revealDelay * 1000 - performance.now())
      )
    }
  }
  new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting
      scheduleWidget()
    },
    { threshold: 0.2 }
  ).observe(grid)
  document.addEventListener('visibilitychange', scheduleWidget)
}

if (one('#additional-products')) storefront(one('#additional-products'))
