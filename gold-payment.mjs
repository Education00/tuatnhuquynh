import {goldOrderApi as api} from './gold-order-client.mjs'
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
function showSummary(plan,amount) {
  document.querySelector('#order-name').textContent='Locket Gold'
  document.querySelector('#order-duration').textContent=plan.slice(5)+' tháng'
  document.querySelector('#order-price').textContent=format(amount)
  document.querySelector('#order-summary').hidden=false
}
function showPaymentMethods(){
  const methods=node('fieldset','','gold-payment-methods')
  methods.append(node('legend','Phương thức thanh toán'))
  for(const [value,title,subtitle,available] of [
    ['qr','Mã QR','Chuyển khoản VietQR',true],
    ['wallet','Ví số dư','Chưa mở',false]
  ]){
    const label=node('label','','gold-payment-method')
    const radio=node('input')
    radio.type='radio'
    radio.name='gold-payment-method'
    radio.value=value
    radio.disabled=!available
    radio.checked=available
    const copy=node('span')
    copy.append(node('strong',title),node('small',subtitle))
    label.append(radio,copy)
    methods.append(label)
  }
  panel.append(methods)
}
function confirm(plan) {
  const amount=priceByPlan[plan]
  showSummary(plan,amount)
  card('VietQR','Thông tin thanh toán','Locket Gold · '+plan.slice(5)+' tháng · '+format(amount))
  showPaymentMethods()
  const requestId=history.state?.goldPlan===plan?history.state.goldRequestId:crypto.randomUUID()
  history.replaceState({goldPlan:plan,goldRequestId:requestId},'')
  const confirmButton=button('Xác nhận và tạo đơn',async()=>{
    confirmButton.disabled=true
    try {
      const o=await api({action:'begin',plan,requestId})
      const hash=o.checkoutPath?.slice('/gold-payment.html#'.length)
      if (o.plan!==plan||o.amount!==amount||!o.checkoutPath?.startsWith('/gold-payment.html#')||!tokenPattern.test(hash)) throw Error('order mismatch')
      history.replaceState(null,'','/gold-payment.html#'+hash)
      read(hash)
    } catch {
      confirmButton.disabled=false
      const error=panel.querySelector('.gold-order-error') ?? node('p','','gold-order-error')
      error.textContent='Chưa tạo được đơn Gold. Bạn có thể thử lại.'
      if(!error.isConnected) panel.append(error)
    }
  })
}
let poll,lastState='',reading=false
async function read(token) {
  if(reading) return
  reading=true
  try {
    const o=await api({action:'read',token})
    if (!Object.hasOwn(priceByPlan,o.plan)||o.amount!==priceByPlan[o.plan]|| !/^\d+$/.test(o.orderCode)) throw Error('order mismatch')
    showSummary(o.plan,o.amount)
    if(o.state==='paid') {
      clearTimeout(poll)
      card('VietQR','Thanh toán thành công','Mã đơn '+o.orderCode)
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
        showPaymentMethods()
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
      card('VietQR','Đang đối soát','Chưa xác nhận đủ số tiền. Vui lòng không chuyển thêm khi chưa kiểm tra.')
      lastState='review'
    } else {
      card('VietQR','Mã thanh toán không còn hiệu lực','Không quét lại mã cũ. Nếu đã chuyển tiền, hãy kiểm tra lại trạng thái đơn.')
      button('Kiểm tra lại',()=>read(token));lastState='expired';return
    }
    poll=setTimeout(()=>read(token),5000)
  } catch {
    card('VietQR','Chưa kiểm tra được đơn','Nếu đã chuyển tiền, bạn không cần thanh toán lại.')
    button('Thử lại',()=>read(token))
    lastState='error'
  } finally {reading=false}
}
const plan=new URLSearchParams(location.search).get('plan')
const token=location.hash.slice(1)
if(tokenPattern.test(token)) read(token)
else if(Object.hasOwn(priceByPlan,plan)){
  card('VietQR','Đang kiểm tra gói','')
  api({action:'availability'}).then(r=>{
    if(r.enabled===true) confirm(plan)
    else card('VietQR','Gold chưa mở thanh toán','Chưa tạo đơn và không cần chuyển khoản.')
  }).catch(()=>card('VietQR','Chưa mở được trang thanh toán','Chưa tạo đơn và không cần chuyển khoản.'))
}
else card('VietQR','Chưa chọn gói Gold','Quay lại bảng giá để chọn gói.')

}
