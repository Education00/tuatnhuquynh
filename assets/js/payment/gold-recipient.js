import { storeSession, customerStorageKey } from '../account/store-session.js'

const key = 'ha-gold-return'
export function validInvite(link) {
  return typeof link === 'string' && link.length <= 500 &&
    /^https:\/\/locket\.camera\/referrals\/[\w-]+(?:\/[\w-]+)*\/?(?:\?[\w.%=&-]+)?$/.test(link)
}

function clearReturn() {
  try { sessionStorage.removeItem(key) } catch {}
}
function takeReturn(plan) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key))
    const age = Date.now() - saved?.at
    if (plan && saved?.plan === plan && age >= 0 && age < 900000 && validInvite(saved.link)) return saved.link
  } catch {} finally { clearReturn() }
  return ''
}

export function setupGoldRecipient(onSelected) {
  const host = document.querySelector('#gold-connect')
  if (!host) return null
  const root = host.attachShadow({ mode: 'open' })
  root.append(host.querySelector('template').content.cloneNode(true))
  const get = selector => root.querySelector(selector)
  const form = get('form')
  const input = get('#gold-invite')
  const save = get('#gold-save')
  const change = get('#gold-change')
  const remove = get('#gold-remove')
  const notice = get('#gold-notice')
  const query = new URLSearchParams(location.search)
  const connecting = query.get('connect') === 'gold'
  const resume = connecting ? 'connect' : query.get('resume')
  let link = takeReturn(resume)
  let saved = '', client, owner, pending, subscription, generation = 0, loading = false, loadError = false
  function message(text, error = false) {
    notice.toggleAttribute('data-error', error)
    notice.textContent = text
  }
  function paint() {
    form.hidden = !!link
    get('#connected').hidden = !link
    get('#connected strong').textContent = link ? link.slice('https://'.length) : ''
    remove.hidden = !saved
    save.hidden = !!link && saved === link
    save.disabled = loading
    save.textContent = loading ? 'Đang kiểm tra tài khoản…' : loadError ? 'Thử tải lại liên kết' : !owner ? 'Đăng nhập để lưu' : saved ? 'Thay liên kết đã lưu' : 'Lưu vào tài khoản shop'
    get('#gold-info').textContent = link
      ? saved === link ? 'Đã lưu vào tài khoản shop.' : 'Liên kết này chưa được lưu vào tài khoản shop.'
      : 'Không cần mật khẩu hoặc OTP Locket.'
  }
  function prompt(text, error = false) {
    host.scrollIntoView({ block: 'center' })
    message(text, error)
    input.setAttribute('aria-invalid', String(error))
    input.focus({ preventScroll: true })
  }
  function saveReturn(plan) {
    clearReturn()
    if (!link || owner) return
    try { sessionStorage.setItem(key, JSON.stringify({ plan, link, at: Date.now() })) } catch {}
  }
  async function load() {
    const version = ++generation
    loading = true
    loadError = false
    paint()
    try {
      if (!(await storeSession(true)).signedIn) return
      const sdk = await import('../account/client.js')
      const session = sdk.unwrap(await sdk.client.auth.getSession()).session
      if (version !== generation || !session?.user?.id) return
      client = sdk.client
      owner = session.user.id
      paint()
      subscription?.unsubscribe()
      subscription = client.auth.onAuthStateChange((event, current) => {
        if (owner && (event === 'SIGNED_OUT' || (current && current.user.id !== owner))) reset()
      }).data.subscription
      const { data, error } = await client.from('gold_recipients').select('referral_link').eq('user_id', owner).maybeSingle()
      if (version !== generation) return
      if (error) throw error
      saved = validInvite(data?.referral_link) ? data.referral_link : ''
      // Never overwrite typed input or substitute a different recipient after a failed handoff.
      if (!link && !resume && !input.value && !pending && root.activeElement !== input) link = saved
    } catch {
      if (version === generation && owner) loadError = true
    } finally {
      if (version === generation) {
        loading = false
        paint()
      }
    }
  }
  function reset() {
    ++generation
    loading = loadError = change.disabled = remove.disabled = false
    subscription?.unsubscribe()
    subscription = null
    link = saved = input.value = ''
    input.removeAttribute('aria-invalid')
    client = owner = pending = null
    clearReturn()
    document.querySelector('#gold-upgrade-dialog')?.close()
    message('')
    paint()
  }
  async function updateSaved(deleting) {
    if (!link || save.disabled) return
    if (loadError) return load()
    if (!owner || !client) {
      saveReturn('connect')
      location.assign('/tai-khoan/?connect=gold')
      return
    }
    const version = generation
    save.disabled = change.disabled = remove.disabled = true
    message(deleting ? 'Đang xóa…' : 'Đang lưu…')
    try {
      const table = client.from('gold_recipients')
      const result = deleting ? await table.delete().eq('user_id', owner)
        : await table.upsert({ user_id: owner, referral_link: link })
      if (version !== generation) return
      if (result.error) throw result.error
      saved = deleting ? '' : link
      if (deleting) {
        link = ''
        clearReturn()
      }
      paint()
      if (deleting) prompt('Đã xóa liên kết đã lưu.')
      else message('')
    } catch {
      if (version === generation) message('Chưa cập nhật được liên kết. Vui lòng thử lại.', true)
    } finally {
      save.disabled = change.disabled = remove.disabled = false
    }
  }
  save.onclick = () => updateSaved(false)
  remove.onclick = () => updateSaved(true)
  change.onclick = () => {
    clearReturn()
    link = ''
    paint()
    prompt(saved ? 'Liên kết đã lưu chỉ thay đổi khi bạn chọn lưu lại.' : '')
  }
  form.onsubmit = event => {
    event.preventDefault()
    const value = input.value.trim()
    if (!validInvite(value)) return prompt('Dán liên kết dạng https://locket.camera/referrals/…', true)
    link = value
    input.value = ''
    message('')
    paint()
    const next = pending
    pending = null
    if (next) onSelected(next)
    else (save.hidden ? change : save).focus({ preventScroll: true })
  }
  document.querySelector('[aria-controls="mod-plans"]').addEventListener('click', () => { pending = null })
  window.addEventListener('storage', event => {
    if (event.key !== customerStorageKey && event.key !== null) return
    const user = raw => { try { return JSON.parse(raw)?.user?.id } catch { return null } }
    if (event.newValue && user(event.newValue) && user(event.newValue) === user(event.oldValue)) return
    reset()
    load()
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      reset()
      load()
    }
  })
  paint()
  load()
  if (connecting) {
    history.replaceState(history.state, '', '/#gold-connect')
    if (link) message('Kiểm tra liên kết rồi chọn lưu vào tài khoản shop.')
    else prompt('Vui lòng dán lại liên kết mời Locket.')
  }
  return {
    get link() { return link },
    clearReturn, saveReturn,
    prepare(button) {
      if (link) return true
      pending = button
      if (document.readyState !== 'complete') {
        window.addEventListener('load', () => setTimeout(() => {
          if (pending === button && !link && document.activeElement === document.body) {
            host.scrollIntoView({ block: 'center' })
            input.focus({ preventScroll: true })
          }
        }, 0), { once: true })
      }
      prompt('Chọn liên kết nhận Gold cho ' + button.closest('.plan').getAttribute('aria-label').toLowerCase() + '.')
      return false
    }
  }
}
