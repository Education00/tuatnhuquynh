const username = /^[a-z0-9_.-]{1,64}$/i
function lookupKey(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null
  const value = raw.trim().replace(/^@/, '')
  if (username.test(value)) return value
  try {
    const url = new URL(value.includes('://') ? value : 'https://' + value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    if (['locket.cam','www.locket.cam'].includes(url.hostname)) {
      const match = url.pathname.match(/^\/(?:share\/)?@?([a-z0-9_.-]{1,64})\/?$/i)
      return match?.[1]
    }
    if (url.hostname === 'locket.page.link' && /^\/[a-z0-9]+$/i.test(url.pathname)) return url.origin + url.pathname
  } catch {}
  return null
}

module.exports = async (req,res) => {
  if (req.method !== 'GET') return res.status(405).end()
  const key = lookupKey(req.query.q)
  if (!key) return res.status(400).json({error:'Nhập username hoặc link chia sẻ Locket hợp lệ.'})
  try {
    const upstream = await fetch('https://locket.mxh1s.vn/api/v1/locket/lookup?q='+encodeURIComponent(key),{signal:AbortSignal.timeout(8500)})
    res.setHeader('X-Profile-Upstream', String(upstream.status))
    if (!upstream.headers.get('content-type')?.includes('json')) throw Error('format')
    const result = await upstream.json()
    const p = result.data
    if (upstream.status === 404 || p?.found === false || /không tìm thấy/i.test(result.message || '')) return res.status(404).json({error:'Không tìm thấy tài khoản Locket. Kiểm tra lại username hoặc link.'})
    if (!upstream.ok || p?.found !== true || !p.uid || !username.test(p.username || '')) throw Error()
    const photo = p.avatar_url || p.avatar
    const avatar = typeof photo === 'string' && photo.startsWith('https://') ? photo : null
    res.setHeader('Cache-Control','no-store')
    return res.json({username:p.username,displayName:p.display_name || p.displayName || null,avatar,membership:typeof p.is_gold === 'boolean' ? (p.is_gold ? 'Gold' : 'Free') : null})
  } catch (e) {
    res.setHeader('X-Profile-Error', e.name === 'TimeoutError' ? 'timeout' : e.message === 'format' ? 'format' : e.cause?.code || 'lookup')
    return res.status(503).json({error:'Chưa kết nối được dịch vụ tra cứu. Vui lòng thử lại.'})
  }
}
