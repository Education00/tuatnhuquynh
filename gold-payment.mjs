import {goldOrderApi as api} from './gold-order-client.mjs?v=pricing-1'
import {transferRows} from './transfer-details.mjs'

const canonical='https://payment.huuanh.shop'
const hosts=['www.huuanh.shop','huuanh.shop']
if(hosts.includes(location.hostname)){
  location.replace(canonical+location.pathname+location.search+location.hash)
} else {
  renderGoldPayment()
}
function renderGoldPayment() {
// Staged Gold client. Keep separate from payment.js and its Mod order API.
const priceByPlan = {'gold-1':10000,'gold-3':25000,'gold-6':50000,'gold-12':85000}
const format = n => new Intl.NumberFormat('vi-VN').format(n)+'đ'
const tokenPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
const panel = document.createElement('section')
panel.className='gold-checkout'
document.querySelector('#checkout-content').replaceChildren(panel)
panel.setAttribute('aria-live','polite')
const node=(tag,text='',cls='') => Object.assign(document.createElement(tag),{textContent:text,className:cls})
function card(label, title, detail) {
  panel.replaceChildren(node('span',label,'gold-tag'), node('h2',title), node('p',detail))
}
function button(text, action) {
  const b=node('button',text,'gold-primary')
  b.type='button'
  b.addEventListener('click',action)
  panel.append(b)
  return b
}
function checkingBadge() {
  const badge=node('div','','gold-payment-checking')
  const spinner=node('span','','gold-payment-spinner')
  spinner.setAttribute('aria-hidden','true')
  badge.append(spinner,node('span','Đang tự động kiểm tra thanh toán'))
  return badge
}
function successMark() {
  const mark=node('div','','gold-payment-success-mark')
  mark.setAttribute('aria-hidden','true')
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const tick=document.createElementNS('http://www.w3.org/2000/svg','path')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('fill','none')
  tick.setAttribute('d','M5 12.5 10 17l9-10')
  tick.setAttribute('pathLength','1')
  tick.setAttribute('stroke','currentColor')
  tick.setAttribute('stroke-width','2.75')
  tick.setAttribute('stroke-linecap','round')
  tick.setAttribute('stroke-linejoin','round')
  svg.append(tick)
  mark.append(svg)
  return mark
}
function showSummary(plan,amount) {
  document.querySelector('#order-name').textContent='Locket Gold'
  document.querySelector('#order-duration').textContent=plan.slice(5)+' tháng'
  document.querySelector('#order-price').textContent=format(amount)
  document.querySelector('#order-summary').hidden=false
}
function showPaymentMethods(selected=false,locked=false,walletEnabled=false){
  const methods=node('fieldset','','gold-payment-methods')
  methods.append(node('legend','Phương thức thanh toán'))
  const radios={}
  for(const [value,title,subtitle,available] of [
    ['qr','Mã QR','Chuyển khoản VietQR',true],
    ['wallet','Ví số dư',walletEnabled?'Dùng số dư Ha Account':'Chưa mở',walletEnabled]
  ]){
    const label=node('label','','gold-payment-method')
    const radio=node('input')
    radio.type='radio'
    radio.name='gold-payment-method'
    radio.value=value
    radio.disabled=locked||!available
    radio.checked=selected&&value==='qr'
    radios[value]=radio
    const copy=node('span')
    copy.append(node('strong',title),node('small',subtitle))
    label.append(radio,copy)
    methods.append(label)
  }
  panel.append(methods)
  return radios
}
function chooseMethod(plan,amount,token,orderCode,walletEnabled) {
  showSummary(plan,amount)
  card('Thanh toán','Thông tin thanh toán',orderCode
    ? 'Mã đơn '+orderCode+' · '+format(amount)
    : 'Locket Gold · '+plan.slice(5)+' tháng · '+format(amount))
  const {qr,wallet}=showPaymentMethods(false,false,walletEnabled)
  const requestId=token ? null
    : history.state?.goldPlan===plan && history.state?.goldAmount===amount && tokenPattern.test(history.state.goldRequestId)
      ? history.state.goldRequestId : crypto.randomUUID()
  if(!token) history.replaceState({goldPlan:plan,goldAmount:amount,goldRequestId:requestId},'')
  const error=node('p','','gold-order-error')
  error.hidden=true
  const confirm=button('Xác nhận',async()=>{
    if((!qr.checked&&!wallet.checked)||confirm.disabled) return
    confirm.disabled=true
    const useWallet=wallet.checked && walletEnabled
    confirm.textContent=useWallet?'Đang mở ví…':'Đang tạo mã QR…'
    error.hidden=true
    try {
      if(!token){
        const o=await api({action:'begin',plan,expectedAmount:amount,requestId})
        const hash=o.checkoutPath?.slice('/gold-payment.html#'.length)
        if (!validSummary(o)||o.plan!==plan||o.amount!==amount||!o.checkoutPath?.startsWith('/gold-payment.html#')||!tokenPattern.test(hash)) throw Error('order mismatch')
        token=hash
        history.replaceState(null,'','/gold-payment.html#'+token)
      }
      if(useWallet){
        location.assign('https://www.huuanh.shop/tai-khoan/#goldWallet='+token)
        return
      }
      const o=await api({action:'confirm_qr',token})
      if(!validSummary(o)||o.plan!==plan||o.amount!==amount||(orderCode&&o.orderCode!==orderCode)||o.state==='choose')
        throw Error('order mismatch')
      renderOrder(o,token)
    } catch(e) {
      if(!token && e.code==='price_changed'){
        try{
          const fresh=await api({action:'quote',plan})
          if(!validPrice(fresh)||fresh.plan!==plan) throw Error('price')
          chooseMethod(plan,fresh.amount,null,null,walletEnabled)
          return
        }catch{}
      }
      confirm.disabled=false
      confirm.textContent='Xác nhận'
      error.textContent=useWallet?'Chưa mở được ví. Bạn có thể thử lại.':'Chưa tạo được mã QR. Bạn có thể thử lại, chưa cần chuyển khoản.'
      error.hidden=false
    }
  })
  confirm.disabled=true
  for(const radio of [qr,wallet]) radio.addEventListener('change',()=>{
    confirm.disabled=!qr.checked&&!wallet.checked
    confirm.textContent=wallet.checked?'Tiếp tục với Ví':'Xác nhận'
  })
  panel.append(error)
}
let poll,lastState='',reading=false
const validPrice=o=>o&&Object.hasOwn(priceByPlan,o.plan)&&o.baseAmount===priceByPlan[o.plan]&&
  Number.isSafeInteger(o.discountAmount)&&o.discountAmount>=0&&Number.isSafeInteger(o.amount)&&
  o.amount>=2000&&o.amount===o.baseAmount-o.discountAmount
const validSummary=o=>validPrice(o)&&typeof o.orderCode==='string'&&/^\d+$/.test(o.orderCode)
function renderOrder(o,token) {
    clearTimeout(poll)
    showSummary(o.plan,o.amount)
    if(o.state==='choose') {
      lastState='choose'
      chooseMethod(o.plan,o.amount,token,o.orderCode,o.walletEnabled===true)
      return
    }
    if(o.state==='paid') {
      clearTimeout(poll)
      card(o.method==='wallet'?'Ví số dư':'VietQR','Thanh toán thành công','Mã đơn '+o.orderCode)
      panel.insertBefore(successMark(),panel.querySelector('h2'))
      const link=node('a','Liên hệ Zalo để kích hoạt Gold','gold-primary gold-contact')
      link.href='https://zalo.me/0369587039'
      link.target='_blank';link.rel='noopener noreferrer'
      panel.append(node('p','Gửi mã đơn qua Zalo để được kích hoạt gói của bạn.'),link)
      button('Sao chép mã đơn',async e=>{try{await navigator.clipboard.writeText(o.orderCode);e.target.textContent='Đã sao chép'}catch{e.target.textContent='Chép mã đơn ở trên'}})
      return
    }
    if(o.state==='pending'&&typeof o.qr==='string'&&o.qr&&Number.isFinite(o.expiresAt)&&o.expiresAt>Date.now()) {
      if(lastState!=='pending') {
        card('VietQR','Đơn đang chờ thanh toán','Mã đơn '+o.orderCode+' · '+format(o.amount))
        showPaymentMethods(true,true)
        panel.append(checkingBadge())
        const q=window.qrcode(0,'M');q.addData(o.qr);q.make()
        const img=node('img');img.alt='Mã QR của đơn '+o.orderCode;img.src=q.createDataURL(7,28)
        const download=node('a');download.download='QR-'+o.orderCode+'.gif';download.href=img.src;download.append(img)
        const figure=node('figure','','transfer-qr')
        figure.append(node('strong','VietQR','vietqr-word'),download,node('figcaption','Chạm mã QR để lưu ảnh'))
        panel.append(node('p','Mở app ngân hàng để quét mã VietQR hoặc dùng thông tin chuyển khoản bên dưới.','transfer-guide'),figure)
        const rows=node('div','','gold-rows')
        for(const [label,value,copy] of transferRows(o)){
          const row=node('div')
          row.append(node('span',label),node('strong',label==='Số tiền'?format(Number(value)):value))
          if(copy){
            const b=node('button','Sao chép','gold-copy')
            b.type='button'
            b.addEventListener('click',async()=>{
              try{await navigator.clipboard.writeText(value);b.textContent='Đã chép'}
              catch{b.textContent='Chép thủ công'}
            })
            row.append(b)
          }
          rows.append(row)
        }
        panel.append(rows,node('p','Chuyển đúng số tiền và nội dung. Không chuyển khoản hai lần.'))
      }
      lastState='pending'
    } else if(o.state==='review'){
      if(lastState!=='review') {
        card('VietQR','Đang đối soát','Chưa xác nhận đủ số tiền. Vui lòng không chuyển thêm khi chưa kiểm tra.')
        panel.append(checkingBadge())
      }
      lastState='review'
    } else {
      card('VietQR','Mã thanh toán không còn hiệu lực','Không quét lại mã cũ. Nếu đã chuyển tiền, hãy kiểm tra lại trạng thái đơn.')
      button('Kiểm tra lại',()=>read(token));lastState='expired';return
    }
    poll=setTimeout(()=>read(token),5000)
}
async function read(token) {
  if(reading) return
  reading=true
  try {
    const o=await api({action:'read',token})
    if (!validSummary(o)) throw Error('order mismatch')
    renderOrder(o,token)
  } catch {
    card('VietQR','Chưa kiểm tra được đơn','Nếu đã chuyển tiền, bạn không cần thanh toán lại.')
    button('Thử lại',()=>read(token))
    lastState='error'
  } finally {reading=false}
}
const plan=new URLSearchParams(location.search).get('plan')
const token=location.hash.slice(1)
if(tokenPattern.test(token)) {
  card('Thanh toán','Đang tải thông tin đơn','')
  read(token)
}
else if(Object.hasOwn(priceByPlan,plan)){
  card('VietQR','Đang kiểm tra gói','')
  Promise.all([api({action:'availability'}),api({action:'quote',plan})]).then(([r,q])=>{
    if(r.enabled===true && validPrice(q) && q.plan===plan) chooseMethod(plan,q.amount,null,null,r.walletEnabled===true)
    else card('VietQR','Gold chưa mở thanh toán','Chưa tạo đơn và không cần chuyển khoản.')
  }).catch(()=>card('VietQR','Chưa mở được trang thanh toán','Chưa tạo đơn và không cần chuyển khoản.'))
}
else card('VietQR','Chưa chọn gói Gold','Quay lại bảng giá để chọn gói.')

}
