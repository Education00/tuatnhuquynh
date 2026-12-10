const checkoutAuth = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2aHF6Y3R6ZmF1a29ybWd0Ym92Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0ODY3ODgsImV4cCI6MjExMjA2Mjc4OH0.QU-wECqrYKe2KIRxitv22xoLlWhFYYahxyi8Kiq5Dy8'
let lastLookupHandle = ''

function checkoutSkeleton(label,kind='line') {
  const placeholder = document.createElement('div')
  placeholder.className = 'ha-load-block ha-load-'+kind
  placeholder.setAttribute('role','status')
  placeholder.setAttribute('aria-label',label)
  const shapes = {
    line:['short'],
    lookup:['avatar','title','wide','short'],
    qr:['square','wide','short'],
    card:['short','title','wide','square','wide','short']
  }
  for (const shape of shapes[kind]) {
    const bar = document.createElement('span')
    bar.className = shape === 'avatar' || shape === 'square' ? 'ha-load-'+shape : 'ha-load-line ha-load-'+shape
    bar.setAttribute('aria-hidden','true')
    placeholder.append(bar)
  }
  return placeholder
}


async function lookupLocketProfile(query) {
  const response = await fetch('/api/locket-profile?q='+encodeURIComponent(query.trim()))
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.username) {
    throw new Error(result?.error || 'Chưa tra cứu được tài khoản. Vui lòng thử lại.')
  }
  return result
}

let closeActiveCheckout
function openCheckout(plan, title, price, duration, trigger, savedOrder) {
  closeActiveCheckout?.()
  const panel = document.createElement('section')
  panel.className = 'gold-checkout'
  panel.setAttribute('aria-labelledby','gold-heading')
  document.querySelector('#checkout-content').append(panel)
  const handle = lastLookupHandle
  let epoch = 0, timer, poll
  const node = (tag, text, cls) => {
    const el = document.createElement(tag)
    if (text) el.textContent = text
    if (cls) el.className = cls
    return el
  }
  function button(text, action, cls='gold-primary') {
    const b = node('button',text,cls)
    b.type = 'button'
    b.onclick = action
    return b
  }
  function page(label, heading) {
    ++epoch
    clearInterval(timer)
    clearInterval(poll)
    panel.replaceChildren()
    const close = button('×',closeCheckout,'gold-close')
    close.setAttribute('aria-label','Đóng')
    const h = node('h2',heading)
    h.id = 'gold-heading'
    panel.append(node('span',label,'gold-tag'), close, h)
    panel.scrollTop = 0
  }
  function summary(main,sub,end) {
    const card = node('div','','gold-card')
    const left = node('div')
    left.append(node('strong',main),node('small',sub))
    card.append(left,node('b',end))
    panel.append(card)
  }
  function zaloContact(message) {
    const link = node('a','Liên hệ admin qua Zalo','gold-primary gold-contact')
    link.href = document.querySelector('a.zalo-fab').href
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    panel.append(node('p',message),link)
  }
  function paymentDetails() {
    page('VietQR', plan === 'trial' ? 'Gói dùng thử' : 'Thông tin thanh toán')
    if (plan === 'trial') {
      if (handle) zaloContact('Gửi @'+handle+' qua Zalo để nhận gói dùng thử 3 ngày.')
      else panel.append(button('Chọn tài khoản nhận gói',closeCheckout))
      return
    }
    if (!handle) {
      panel.append(button('Chọn tài khoản nhận gói',closeCheckout))
      return
    }
    summary('@'+handle,title,price)
    const message = node('div')
    message.setAttribute('role','status')
    const confirm = button('Xác nhận thanh toán',async () => {
      if (confirm.disabled) return
      confirm.disabled = true
      message.replaceChildren(checkoutSkeleton('Đang tạo đơn thanh toán'))
      const requestId = history.state?.checkoutRequest || crypto.randomUUID()
      history.replaceState({checkoutRequest:requestId}, '')
      try {
        const url = await beginOrder(plan,handle,requestId)
        location.assign(url)
      } catch {
        message.textContent = 'Chưa tạo được đơn. Bạn có thể bấm xác nhận để thử lại.'
      } finally {
        confirm.disabled = false
      }
    })
    panel.append(confirm,message)
  }
  function renderTransfer(order) {
    const pending = node('div','','payment-pending')
    pending.setAttribute('role','status')
    pending.append(node('strong','Đơn đang chờ thanh toán'),
      node('small','Mã đơn '+order.orderCode))
    panel.append(pending)
    const clock = node('small','','pending-expiry')
    pending.append(clock)
    const transfer=order.transfer
    const qr=qrcode(0,'M')
    qr.addData(transfer.qr)
    qr.make()
    const img=node('img')
    img.alt='QR thanh toán cho đơn '+order.orderCode
    img.src=qr.createDataURL(7,28)
    const link=node('a')
    link.download='QR-'+order.orderCode+'.gif'
    link.href=img.src
    link.append(img)

    const figure = node('figure','','transfer-qr')
    const wordmark = node('strong','Viet','vietqr-word')
    wordmark.append(node('span','QR'))
    figure.append(wordmark,link)
    if (String(transfer.bin) === '970422') {
      const bankLogo = node('img','','transfer-bank-logo')
      bankLogo.src = '/assets/logos/mb.png'
      bankLogo.alt = 'MB'
      figure.append(bankLogo)
    }
    figure.append(node('figcaption','Chạm mã QR để lưu ảnh'))
    panel.append(node('p','Mở ứng dụng ngân hàng để quét mã VietQR hoặc chuyển khoản theo thông tin bên dưới.','transfer-guide'),figure)
    const rows=node('div','','gold-rows')
    for(const [label,value,copy] of [
      ['Ngân hàng',String(transfer.bin)==='970422'?'Ngân hàng TMCP Quân đội (MB)':transfer.bin,false],
      ['Chủ tài khoản',transfer.name,false],['Số tài khoản',transfer.account,true],
      ['Số tiền',String(order.amount),true],['Nội dung',transfer.description,true]
    ]) {
      if (!value) continue
      const row=node('div')
      row.append(node('span',label),node('strong',label==='Số tiền'?Number(value).toLocaleString('vi-VN')+'đ':String(value)))
      if(copy) row.append(button('Sao chép',async e=>{
        const b=e.currentTarget
        try {await navigator.clipboard.writeText(String(value));b.textContent='Đã chép'} catch {b.textContent='Chép thủ công'}
      },'gold-copy'))
      rows.append(row)
    }
    panel.append(rows)
    panel.append(node('p','Vui lòng chuyển đúng số tiền và nội dung của đơn hàng.'))
    return clock
  }
  function paid(order) {
    page('VietQR','Thanh toán thành công')
    const heading = panel.querySelector('h2')
    const notice = node('p', '', 'payment-redirect-notice')
    notice.id = 'payment-redirect-notice'
    heading.tabIndex = -1
    heading.setAttribute('aria-describedby',notice.id)
    const seconds = node('strong','10')
    seconds.setAttribute('role','timer')
    notice.append('Bạn sẽ được chuyển về trang chủ sau ',seconds,' giây.')
    panel.append(notice)
    summary('@'+handle,'Đã nhận thanh toán đơn '+order.orderCode,price)
    const home = new URL('/', trigger.href)
    const deadline = Date.now() + 10000
    function countdown() {
      const remaining = Math.max(0,Math.ceil((deadline - Date.now()) / 1000))
      seconds.textContent = String(remaining)
      if (!remaining) {
        clearInterval(timer)
        location.replace(home.href)
      }
    }
    countdown()
    zaloContact('Gửi mã đơn '+order.orderCode+' và @'+handle+' qua Zalo nếu bạn cần hỗ trợ.')
    panel.append(button('Về trang chủ ngay',()=>location.replace(home.href),'gold-link'))
    heading.focus()
    timer = setInterval(countdown,250)
  }
  function reviewNewOrder() {
    const url = new URL('/payment.html',storeOrigin)
    url.searchParams.set('plan',plan)
    url.hash = new URLSearchParams({handle})
    location.assign(url)
  }
  function expired() {
    page('VietQR','Mã QR đã hết hạn')
    panel.append(button('Quay lại xác nhận đơn mới',reviewNewOrder))
  }
  async function pay(initial) {
    page('VietQR tự động','Quét mã để thanh toán')
    summary('@'+handle,title,price)
    const state=node('div')
    state.append(checkoutSkeleton('Đang lấy mã QR','qr'))
    state.setAttribute('role','status')
    panel.append(state)
    const current=epoch
    try {
      const order = initial?.paid || initial?.expired || initial?.transfer?.qr
        ? initial : await orderApi({action:'resolve',token:savedOrder.token})
      if (!panel.isConnected || epoch!==current) return
      if (order.paid === true) return paid(order)
      if (order.expired) return expired()
      if (!order.transfer?.qr) throw new Error('missing_qr')
      if (!Number.isSafeInteger(Number(order.amount)) || order.amount <= 0) throw new Error('invalid_amount')
      state.remove()
      const clock = renderTransfer(order)
      const status=node('div')
      status.setAttribute('role','status')
      let checking=false
      async function check(explicit = false) {
        if(checking)return
        checking=true
        if (explicit) status.replaceChildren(checkoutSkeleton('Đang kiểm tra giao dịch'))
        try {
          const update=await orderApi({action:'read',token:savedOrder.token})
          if(epoch!==current)return
          if(update.paid === true)return paid(update)
          if(update.expired)return expired()
          status.textContent='Chưa nhận được thanh toán.'
        } catch {if(epoch===current)status.textContent='Chưa kiểm tra được. Vui lòng thử lại.'}
        finally {checking=false}
      }
      panel.append(status,button('Kiểm tra giao dịch ngay',()=>check(true)))
      const expiry = Date.parse(order.expiresAt)
      function tick(){
        const secs=Math.max(0,Math.ceil((expiry-Date.now())/1000))
        clock.textContent='QR còn hiệu lực '+Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0')
        if (!secs) { clearInterval(timer); check() }
      }
      poll=setInterval(check,7000)
      if (Number.isFinite(expiry)) {
        timer=setInterval(tick,1000)
        tick()
      }
    } catch (error) {
      if(epoch!==current || !panel.isConnected)return
      state.textContent = error.providerCode === '423'
        ? 'Kênh VietQR Pro chưa tạo được QR cho đơn này (payOS 423). Vui lòng quay lại sau.'
        : 'Chưa lấy được mã QR. Vui lòng thử lại.'
      panel.append(button(error.retryNew ? 'Quay lại xác nhận đơn mới' : 'Thử lấy mã QR lại',error.retryNew ? reviewNewOrder : () => pay()),
        button('Quay lại chọn gói',closeCheckout,'gold-link'))
    }
  }
  function closeCheckout() {
    ++epoch
    clearInterval(timer)
    clearInterval(poll)
    panel.remove()
    closeActiveCheckout = null
    location.href = trigger.href
  }
  closeActiveCheckout = closeCheckout
  if (savedOrder) pay(savedOrder)
  else paymentDetails()
  panel.tabIndex = -1

}

const lookupForm = document.querySelector('#profile-lookup')
lookupForm?.addEventListener('submit', async event => {
  event.preventDefault()
  const input = lookupForm.querySelector('input')
  const submit = lookupForm.querySelector('button')
  const result = document.querySelector('#lookup-response')
  if (submit.disabled) return
  submit.disabled = input.disabled = true
  lastLookupHandle = ''
  result.replaceChildren(checkoutSkeleton('Đang tra cứu hồ sơ Locket','lookup'))
  try {
    const profile = await lookupLocketProfile(input.value)
    const name = document.createElement('strong')
    name.textContent = 'Tên: '+(profile.displayName || 'Chưa có dữ liệu')
    const details = document.createElement('div')
    details.className = 'lookup-details'
    details.append(name)
    for (const line of ['Username: @'+profile.username, 'UID: '+(profile.uid || 'Chưa có dữ liệu'),
      'Trạng thái Gold: '+({Gold:'Đã nâng Gold', Free:'Tài khoản miễn phí'}[profile.membership] || 'Chưa có dữ liệu')]) {
      const row = document.createElement('div')
      row.textContent = line
      details.append(row)
    }
    result.replaceChildren(details)
    if (profile.avatar) {
      const avatar = document.createElement('img')
      avatar.alt = ''
      avatar.src = profile.avatar
      avatar.onerror = () => avatar.remove()
      result.prepend(avatar)
    }
    const plans = document.createElement('a')
    plans.href = '#pricing'
    plans.onclick = () => document.querySelector('[aria-controls="mod-plans"]').click()
    plans.textContent = 'Xem các gói Locket Mod ↓'
    details.append(plans)
    lastLookupHandle = profile.username
  } catch (error) {
    result.textContent = error instanceof TypeError ? 'Lỗi kết nối. Vui lòng thử lại.' : error.message
  } finally {
    submit.disabled = input.disabled = false
  }
})
lookupForm?.addEventListener('input', () => {
  lastLookupHandle = ''
  document.querySelector('#lookup-response').replaceChildren()
})

const productButtons = document.querySelectorAll('.product-switch button')
for (const button of productButtons) {
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-controls') === 'original-plan') closeActiveCheckout?.()
    for (const option of productButtons) {
      const selected = option === button
      option.setAttribute('aria-pressed', String(selected))
      document.getElementById(option.getAttribute('aria-controls')).hidden = !selected
    }
  })
}

const originalNext = document.querySelector('#original-next')
const originalStatus = document.querySelector('#original-status')
originalNext?.addEventListener('click', async () => {
  if (!originalNext.dataset.connected) {
    originalNext.dataset.connected = 'true'
    originalStatus.textContent = 'Đã chọn tài khoản mẫu admin.'
    originalNext.textContent = 'Thử kích hoạt Locket Gốc'
    return
  }
  const term = document.querySelector('#original-term')
  term.disabled = originalNext.disabled = true
  originalStatus.replaceChildren(checkoutSkeleton('Đang tải kết quả thử'))
  try {
    const response = await fetch('/api/locket-original-demo', {method:'POST', headers:{'X-Demo-Months':term.value}})
    if (!response.ok) throw new Error()
    const demo = await response.json()
    originalStatus.textContent = 'Đã mô phỏng kích hoạt gói '+demo.months+' tháng · Mã thử '+demo.reference
  } catch {
    originalStatus.textContent = 'Chưa kết nối được máy chủ. Bạn có thể thử lại.'
    term.disabled = originalNext.disabled = false
  }
})
