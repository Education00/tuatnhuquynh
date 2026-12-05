const checkoutAuth = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2aHF6Y3R6ZmF1a29ybWd0Ym92Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0ODY3ODgsImV4cCI6MjExMjA2Mjc4OH0.QU-wECqrYKe2KIRxitv22xoLlWhFYYahxyi8Kiq5Dy8'
function openCheckout(plan, title, price, duration) {
  const modal = document.createElement('dialog')
  modal.className = 'gold-checkout'
  modal.setAttribute('aria-labelledby','gold-heading')
  document.body.append(modal)
  let handle = '', requestId, storageKey, epoch = 0, timer, poll
  let profile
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
    modal.replaceChildren()
    const close = button('×',()=>modal.close(),'gold-close')
    close.setAttribute('aria-label','Đóng')
    const h = node('h2',heading)
    h.id = 'gold-heading'
    modal.append(node('span',label,'gold-tag'), close, h)
    modal.scrollTop = 0
  }
  function summary(main,sub,end) {
    const card = node('div','','gold-card')
    const left = node('div')
    left.append(node('strong',main),node('small',sub))
    card.append(left,node('b',end))
    modal.append(card)
  }
  function zaloContact(message) {
    const link = node('a','Liên hệ admin qua Zalo','gold-primary gold-contact')
    link.href = document.querySelector('a.zalo-fab').href
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    modal.append(node('p',message),link)
  }
  function entry() {
    page('Nâng cấp Locket Gold','Nhập username hoặc link Locket')
    modal.append(node('p','Mở Locket → Trang cá nhân → Chia sẻ liên kết, rồi dán vào đây.'))
    const input = node('input')
    input.setAttribute('aria-label','Link hoặc tên Locket')
    input.placeholder = '@username hoặc locket.cam/username'
    input.value = handle
    input.autocapitalize = 'none'
    modal.append(input)
    summary(title,duration,price)
    const status = node('p')
    status.setAttribute('role','status')
    const submit = button('Kiểm tra link Locket',next)
    async function next() {
      if (submit.disabled) return
      const current = epoch
      submit.disabled = input.disabled = true
      status.textContent = 'Đang tra cứu hồ sơ Locket…'
      try {
        const res = await fetch('/api/locket-profile?q='+encodeURIComponent(input.value.trim()))
        const result = await res.json()
        if (!res.ok) throw new Error(result.error)
        if (!modal.open || current !== epoch) return
        profile = result
        handle = profile.username
        storageKey = 'locket-checkout:'+plan+':'+price+':'+handle.toLowerCase()
        requestId = sessionStorage.getItem(storageKey)
        confirmAccount()
      } catch (error) {
        status.textContent = error.message || 'Chưa tra cứu được tài khoản.'
      } finally { submit.disabled = input.disabled = false }
    }
    input.onkeydown=e=>{if(e.key==='Enter')next()}
    modal.append(status,submit)
  }
  function confirmAccount() {
    page('Nâng cấp Locket Gold','Xác nhận tài khoản')
    const card = node('div','','gold-card verified-profile')
    const avatar = node('span',handle.charAt(0).toUpperCase(),'profile-avatar')
    if (profile.avatar) {
      const img = node('img')
      img.alt = ''
      img.src = profile.avatar
      img.onerror = () => img.remove()
      avatar.append(img)
    }
    const identity = node('div','','profile-name')
    identity.append(node('strong',profile.displayName || handle),node('small','@'+handle))
    card.append(avatar,identity)
    modal.append(card)
    summary(title,duration,price)
    modal.append(button('Đổi tài khoản',entry,'gold-link'))
    if (plan === 'trial') {
      zaloContact('Nhắn cho admin qua Zalo và gửi @'+handle+' để được hỗ trợ dùng thử 3 ngày.')
      return
    }
    modal.append(button('Tiếp tục thanh toán ('+price+')',pay))
  }
  async function api(action) {
    const response = await fetch('https://kvhqzctzfaukormgtbov.supabase.co/functions/v1/create-locket-order',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:checkoutAuth},
      body:JSON.stringify({plan,handle,requestId,action})
    })
    const order = await response.json()
    if (!response.ok) {
      const error = new Error('checkout')
      error.providerCode = order.code
      error.retryNew = order.retryNew === true
      throw error
    }
    return order
  }
  function paid(order) {
    page('VietQR','Đã nhận thanh toán')
    summary('@'+handle,'Đơn '+order.orderCode,price)
    zaloContact('Nhắn cho admin qua Zalo và gửi mã đơn '+order.orderCode+' cùng @'+handle+' để được hỗ trợ gói đã mua.')
    sessionStorage.removeItem(storageKey)
    modal.append(button('Đóng',()=>modal.close(),'gold-link'))
  }
  function expired() {
    page('VietQR','Mã QR đã hết hạn')
    modal.append(button('Tạo mã QR mới',()=>{requestId=null;pay()}))
  }
  async function pay() {
    page('VietQR tự động','Quét mã để thanh toán')
    summary('@'+handle,title,price)
    const state=node('p','Đang lấy mã QR từ payOS…')
    state.setAttribute('role','status')
    modal.append(state)
    const current=epoch
    try {
      requestId ||= crypto.randomUUID()
      sessionStorage.setItem(storageKey,requestId)
      const order=await api('create')
      if (!modal.open || epoch!==current) return
      if (order.paid) return paid(order)
      if (order.expired) return expired()
      if (!order.transfer?.qr) throw new Error('missing_qr')
      const transfer=order.transfer
      const qr=qrcode(0,'M')
      qr.addData(transfer.qr)
      qr.make()
      const img=node('img')
      img.alt='QR thanh toán '+price+' cho đơn '+order.orderCode
      img.src=qr.createDataURL(7,28)
      const link=node('a')
      link.download='QR-'+order.orderCode+'.gif'
      link.href=img.src
      link.append(img)
      state.remove()
      modal.append(link,node('p','Chạm mã QR để lưu ảnh, rồi mở ảnh trong ứng dụng ngân hàng.'))
      const rows=node('div','','gold-rows')
      for(const [label,value,copy] of [
        ['Ngân hàng',String(transfer.bin)==='970422'?'MB':transfer.bin,false],
        ['Số tài khoản',transfer.account,true],['Chủ tài khoản',transfer.name,false],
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
      modal.append(rows,node('p','Giữ nguyên nội dung chuyển khoản để hệ thống nhận đúng đơn.'))
      const clock=node('small'), status=node('p','Đang chờ thanh toán.')
      status.setAttribute('role','status')
      let checking=false
      async function check() {
        if(checking)return
        checking=true
        try {
          const update=await api('status')
          if(epoch!==current)return
          if(update.paid)return paid(update)
          if(update.expired)return expired()
          status.textContent='Chưa nhận được thanh toán.'
        } catch {if(epoch===current)status.textContent='Chưa kiểm tra được. Vui lòng thử lại.'}
        finally {checking=false}
      }
      modal.append(clock,status,button('Kiểm tra giao dịch ngay',check))
      function tick(){
        const secs=Math.max(0,Math.ceil((Date.parse(order.expiresAt)-Date.now())/1000))
        clock.textContent='QR còn hiệu lực '+Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0')
        if(!secs)check()
      }
      timer=setInterval(tick,1000)
      poll=setInterval(check,7000)
      tick()
    } catch (error) {
      if(epoch!==current || !modal.open)return
      state.textContent = error.providerCode === '423'
        ? 'Kênh VietQR Pro chưa tạo được QR cho đơn này (payOS 423). Vui lòng quay lại sau.'
        : 'Chưa lấy được mã QR. Vui lòng thử lại.'
      modal.append(button('Thử lấy mã QR lại',()=>{
        if(error.retryNew) { requestId=null; sessionStorage.removeItem(storageKey) }
        pay()
      }),button('Quay lại',confirmAccount,'gold-link'))
    }
  }
  modal.addEventListener('close',()=>{++epoch;clearInterval(timer);clearInterval(poll);modal.remove()},{once:true})
  entry()
  modal.showModal()
}
