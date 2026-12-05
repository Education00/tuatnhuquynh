const checkoutAuth = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2aHF6Y3R6ZmF1a29ybWd0Ym92Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0ODY3ODgsImV4cCI6MjExMjA2Mjc4OH0.QU-wECqrYKe2KIRxitv22xoLlWhFYYahxyi8Kiq5Dy8'
function openCheckout(plan, title, price, duration) {
  const modal = document.createElement('dialog')
  modal.className = 'gold-checkout'
  modal.setAttribute('aria-labelledby','gold-heading')
  document.body.append(modal)
  let handle = '', requestId, storageKey, epoch = 0, timer, poll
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
  function entry() {
    page('Nâng cấp Locket Gold','Dán link Locket của bạn')
    modal.append(node('p','Mở Locket → Trang cá nhân → Chia sẻ liên kết, rồi dán vào đây.'))
    const input = node('input')
    input.setAttribute('aria-label','Link hoặc tên Locket')
    input.placeholder = 'locket.cam/ten-cua-ban'
    input.value = handle
    input.autocapitalize = 'none'
    modal.append(input)
    summary(title,duration,price)
    function next() {
      const raw=input.value.trim()
      const match = raw.match(/^(?:(?:https?:\/\/)?(?:www\.)?locket\.cam\/(?:share\/)?)?@?([a-z0-9_.-]{1,64})\/?(?:[?#].*)?$/i)
      if (!match) { input.setCustomValidity('Nhập tên Locket hoặc link locket.cam hợp lệ.');input.reportValidity();return }
      handle=match[1]
      storageKey='locket-checkout:'+plan+':'+handle.toLowerCase()
      requestId=sessionStorage.getItem(storageKey)
      confirmAccount()
    }
    input.oninput=()=>input.setCustomValidity('')
    input.onkeydown=e=>{if(e.key==='Enter')next()}
    modal.append(button('Kiểm tra link Locket',next))
  }
  function confirmAccount() {
    page('Nâng cấp Locket Gold','Xác nhận tài khoản')
    summary('@'+handle,'Tài khoản bạn đã nhập',title)
    modal.append(button('Đổi tài khoản',entry,'gold-link'))
    modal.append(button('Tiếp tục thanh toán ('+price+')',pay))
  }
  async function api(action) {
    const response = await fetch('https://kvhqzctzfaukormgtbov.supabase.co/functions/v1/create-locket-order',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:checkoutAuth},
      body:JSON.stringify({plan,handle,requestId,action})
    })
    if (!response.ok) throw new Error('checkout')
    return response.json()
  }
  function paid(order) {
    page('VietQR','Đã nhận thanh toán')
    summary('@'+handle,'Đơn '+order.orderCode,price)
    sessionStorage.removeItem(storageKey)
    modal.append(button('Đóng',()=>modal.close()))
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
        row.append(node('span',label),node('strong',label==='Số tiền'?price:String(value)))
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
    } catch {
      if(epoch!==current || !modal.open)return
      state.textContent='payOS chưa cấp được mã QR. Vui lòng thử lại sau.'
      modal.append(button('Thử lấy mã QR lại',pay),button('Quay lại',confirmAccount,'gold-link'))
    }
  }
  modal.addEventListener('close',()=>{++epoch;clearInterval(timer);clearInterval(poll);modal.remove()},{once:true})
  entry()
  modal.showModal()
}
