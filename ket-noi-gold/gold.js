// Cloud prototype only. All choices are local fixtures. No editable credentials or network requests.
const phone = '09•• ••• 268'
const samples = ['482671','306925','628410']
export function setupDemo(root = document) {
const q = selector => root.querySelector(selector)
const view = q('#screen'), graphic = q('#graphic')
const gold = '/assets/logos/gold-on-black.webp'
const icons = {
  arrow:'M4 12h16m-7-7 7 7-7 7',
  check:'m5 12 5 5L20 7',
  down:'m6 9 6 6 6-6',
  chain:'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  phone:'M8 2h8a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3M10 5h4m-3 14h2',
  sms:'M6 4h12a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-7l-6 4v-4a4 4 0 0 1-3-4V8a4 4 0 0 1 4-4M7 10h10M7 13.5h6',
  mail:'M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3M3 6l9 7 9-7',
  lock:'M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2M12 15v2'
}
const icon = key => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[key]+'"/></svg>'
let step='login', sample=0, sentAt=0, timer
const values = {email:false, password:false, phone:false, otp:false}
function avatar(i) {
  return `<svg viewBox="0 0 54 54" class="avatar" aria-hidden="true">
    <circle cx="27" cy="27" r="27" fill="${i?'#bde4d1':'#bfdffa'}"/>
    <path d="${i?'M11 28Q4 9 18 9Q21 3 29 7Q48 4 42 29Z':'M6 47Q9 38 10 24Q11 6 26 6Q43 5 44 23L48 48Z'}" fill="#342326"/>
    <path fill="${i?'#418269':'#ff9762'}" d="M5 55q5-16 22-16t22 16"/>
    <rect x="22" y="34" width="10" height="11" rx="5" fill="#edaa7f"/>
    <path fill="#ffd0a0" d="M14 23q-6-1-3 5l4 2q1 10 12 10t12-10q4 0 4-5 0-3-3-2v-6L28 11l-13 6Z"/>
    <path fill="#342326" d="M13 23Q10 10 26 9Q42 7 41 24Q34 21 31 15Q28 21 17 23L21 18Q18 21 13 23"/>
    <ellipse cx="21" cy="26" rx="1.4" ry="2" fill="#342326"/><ellipse cx="33" cy="26" rx="1.4" ry="2" fill="#342326"/>
    <path d="M24 32q3 3 6 0" fill="none" stroke="#a65638" stroke-width="1.35"/>
    <path d="M17 30h2m16 0h2" stroke="#fc9e7b" stroke-width="2.5"/>
    </svg>`
}
const title = (heading, desc) => '<h1 tabindex="-1">'+heading+'</h1><p class="desc">'+desc+'</p>'
const action = (key,label,extra='') => '<button type="button" class="mainbtn" data-do="'+key+'" '+extra+'>'+label+icon('arrow')+'</button>'
const sub = (key,label) => '<button class="subbtn" data-do="'+key+'">'+label+'</button>'
// Each field is a button with one built-in example. There is no keyboard input, paste handler or form.
const fields = {
  email: ['Email Locket','mail','Địa chỉ email','minhanh@example.com'],
  password: ['Mật khẩu','lock','Mật khẩu Locket','••••••••••'],
  phone: ['Số điện thoại','phone','Số điện thoại mẫu',phone]
}
function field(key) {
  const [label, symbol, empty, value] = fields[key]
  const chosen = values[key]
  return `<div class="label" id="${key}-label">${label}</div>
    <button class="field" type="button" data-do="${key}" aria-pressed="${chosen}"
        aria-labelledby="${key}-label ${key}-value">
      ${icon(symbol)}<span id="${key}-value">${chosen ? value : empty}</span>
      <b>${chosen ? icon('check') : 'Điền mẫu'}</b>
    </button>`
}
// The storefront only displays the two fixed examples, never a login form.
if (root !== document) {
  const box = q('#sample-fields')
  const draw = () => { box.innerHTML = field('email') + field('password') }
  draw()
  box.addEventListener('click', event => {
    const key = event.target.closest('button')?.dataset.do
    if (key !== 'email' && key !== 'password') return
    values[key] = !values[key]
    draw()
    q('[data-do="' + key + '"]').focus({ preventScroll: true })
  })
  return
}
function render(enter=true) {
  clearInterval(timer)
  const idx = ['login','phone','otp','done'].indexOf(step)
  q('#back').hidden=idx===0||idx===3
  q('#steps').innerHTML=['Đăng nhập','Điện thoại','OTP'].map((name,i)=>
    '<li '+(i===idx?'class="active" aria-current="step"':i<idx?'class="done"':'')+'><b>'+(i<idx?icon('check'):i+1)+'</b>'+name+'</li>'
  ).join('')
  graphic.innerHTML=idx===0
    ? '<img alt="" class="tile" src="/assets/logos/flat-yellow.webp"><span class="link">'+icon('chain')+'</span><img alt="" class="tile" src="'+gold+'">'
    : '<div class="symbol '+(idx===3?'ok':'')+'">'+icon(['','phone','sms','check'][idx])+'</div>'
  if (step==='login') {
    view.innerHTML=title('Kết nối Locket','Chạm vào từng ô để điền thông tin đăng nhập mẫu.')+
      field('email')+field('password')+action('login','Đăng nhập',values.email&&values.password?'':'disabled')
  } else if (step==='phone') {
    view.innerHTML=title('Xác minh số điện thoại','Đã đăng nhập mẫu với tài khoản <b>@minhanh.demo</b>.')+
      field('phone')+action('send','Gửi mã OTP',values.phone?'':'disabled')+sub('restart','Quay lại đăng nhập')
  } else if (step==='otp') {
    view.innerHTML=title('Xác thực OTP','Điền mã mẫu gồm 6 chữ số cho số điện thoại <b>'+phone+'</b>.')+
      '<button type="button" class="digits" data-do="fill" aria-label="Điền mã OTP mẫu">'+
      [...samples[sample]].map(n=>'<span>'+(values.otp?n:'')+'</span>').join('')+'</button>'+
      (values.otp ? '<div role="status" class="status">Đã điền mã mẫu</div>' :
       '<button class="code-fill" data-do="fill">'+icon('sms')+'Điền mã mẫu '+samples[sample]+'</button>')+
      action('verify','Xác nhận OTP',values.otp?'':'disabled')+sub('resend','Gửi lại mã')+sub('change','Đổi số điện thoại')
    timer=setInterval(tick,1000)
    tick()
  } else {
    view.innerHTML=title('Kết nối thành công','Đã hoàn tất mô phỏng xác thực OTP. Tài khoản thật không thay đổi.')+
      '<div class="row">'+avatar(0)+'<span><strong>Minh Anh</strong><small>@minhanh.demo</small></span><span class="tail">'+icon('check')+'</span></div>'+
      '<button class="mainbtn" data-do="restart">Thử lại từ đầu</button><a class="subbtn" href="/#pricing">Về bảng giá</a>'
  }
  if(enter){
    for(const el of [view,graphic]){
      el.classList.remove('enter')
      void el.offsetWidth
      el.classList.add('enter')
    }
    q('h1').focus({preventScroll:true})
    window.scrollTo(0,0)
  }
}
function tick(){
  const btn=q('[data-do="resend"]')
  if(!btn)return
  const sec=Math.max(0,30-Math.floor((Date.now()-sentAt)/1000))
  btn.disabled=sec>0
  btn.textContent=sec?'Gửi lại mã sau '+sec+' giây':'Gửi lại mã mẫu'
  if(!sec)clearInterval(timer)
}
function go(next){step=next;render()}
function restart(){for(const key of Object.keys(values))values[key]=false;go('login')}
function send(){values.otp=false;sentAt=Date.now();go('otp')}
function change(){values.phone=values.otp=false;go('phone')}
q('#back').onclick=()=>step==='otp'?change():restart()
view.addEventListener('click',e=>{
  const b=e.target.closest('[data-do]')
  if(!b||b.disabled)return
  const key=b.dataset.do
  if(Object.hasOwn(fields,key)){
    values[key]=!values[key]
    render(false)
    q('[data-do="'+key+'"]').focus({preventScroll:true})
  }else if(key==='login'&&values.email&&values.password)go('phone')
  else if(key==='send'&&values.phone)send()
  else if(key==='fill'){
    values.otp=true
    render(false)
    q('[data-do="verify"]').focus({preventScroll:true})
  }else if(key==='resend'){sample=(sample+1)%samples.length;send()}
  else if(key==='verify'&&values.otp)go('done')
  else if(key==='change')change()
  else if(key==='restart')restart()
})
render(false)
}
if (document.querySelector('#screen') && document.querySelector('#graphic')) setupDemo()
