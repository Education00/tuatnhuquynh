const crypto = require('crypto')
const providerOrigin = 'https://manhlocket.click'
const zioOrigin = 'https://dns.ziokatzhub.online'
const shopBrand = 'huuanh.shop'
const safePath = /^[A-Za-z0-9._/-]{1,256}$/
const safeToken = /^[A-Za-z0-9._=-]{1,512}$/
const safeDevice = /^[A-Za-z0-9._-]{1,128}$/
const zioPathPattern = /^zio\/([A-Za-z0-9._-]{1,256})\.mobileconfig$/i
const orgPattern = /(<key>\s*PayloadOrganization\s*<\/key>\s*<string>)([^<]*)(<\/string>)/i
const brandPatterns = {
  manhlocket: { test: /manhlocket\.click/i, replace: /manhlocket\.click/gi },
  zio: { test: /ziokatzhub(?:\.online)?/i, replace: /ziokatzhub(?:\.online)?/gi }
}

function readCookie(header, name) {
  if (typeof header !== 'string' || !header) return ''
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return ''
}

function parseInstallRequest(query = {}) {
  const rawPath = Array.isArray(query.path) ? query.path.join('/') : String(query.path ?? '')
  if (!rawPath || !safePath.test(rawPath)) return null
  if (rawPath.startsWith('/') || rawPath.endsWith('/') || rawPath.includes('..') || rawPath.includes('//')) return null
  if (/^api\//i.test(rawPath) || !/\.mobileconfig$/i.test(rawPath)) return null
  const rawToken = Array.isArray(query.token) ? '' : (query.token == null ? '' : String(query.token))
  if (rawToken && !safeToken.test(rawToken)) return null
  if (/^zio\//i.test(rawPath)) {
    const zioMatch = zioPathPattern.exec(rawPath)
    if (!zioMatch || rawToken) return null
    const rawDevice = Array.isArray(query.device) ? '' : (query.device == null ? '' : String(query.device).trim())
    if (rawDevice && !safeDevice.test(rawDevice)) return null
    const url = new URL(zioOrigin + '/api/profiles/sub/' + zioMatch[1] + '.mobileconfig')
    if (url.origin !== zioOrigin || url.username || url.password) return null
    if (rawDevice) url.searchParams.set('device', rawDevice)
    return { url: url.href, filename: 'huuanh-dns.mobileconfig', provider: 'zio', hasDevice: Boolean(rawDevice) }
  }
  const url = new URL(providerOrigin + '/' + rawPath)
  if (url.origin !== providerOrigin || url.username || url.password) return null
  if (rawToken) url.searchParams.set('token', rawToken)
  const base = rawPath.split('/').pop().replace(/[^A-Za-z0-9._-]/g, '')
  const filename = !base || /manh/i.test(base) || !/\.mobileconfig$/i.test(base)
    ? 'locketgold.mobileconfig'
    : base
  return { url: url.href, filename, provider: 'manhlocket' }
}

function rewriteMobileconfig(buffer, provider = 'manhlocket') {
  const text = buffer.toString('utf8')
  const trimmed = text.trimStart()
  if (!trimmed.startsWith('<?xml') && !trimmed.startsWith('<plist')) return buffer
  const brand = brandPatterns[provider] || brandPatterns.manhlocket
  const updated = text.replace(orgPattern, (full, open, value, close) => {
    if (!brand.test.test(value)) return full
    return open + value.replace(brand.replace, shopBrand) + close
  })
  return Buffer.from(updated, 'utf8')
}

function setSecurityHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.setHeader('X-Content-Type-Options', 'nosniff')
}

function sendText(res, status, text) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  return res.status(status).send(text)
}

module.exports = async (req, res) => {
  setSecurityHeaders(res)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    return res.status(405).end()
  }
  const target = parseInstallRequest(req.query)
  if (!target) return sendText(res, 404, 'Liên kết DNS không hợp lệ.')
  let fetchUrl = target.url
  if (target.provider === 'zio' && !target.hasDevice && req.method === 'GET') {
    let deviceId = readCookie(req.headers?.cookie, 'ha_device_id')
    if (!safeDevice.test(deviceId)) {
      deviceId = 'ios-' + crypto.randomUUID()
      res.setHeader('Set-Cookie', `ha_device_id=${deviceId}; Path=/dns/zio; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`)
    }
    const u = new URL(fetchUrl)
    u.searchParams.set('device', deviceId)
    fetchUrl = u.href
  }
  try {
    const ua = typeof req.headers?.['user-agent'] === 'string'
      ? req.headers['user-agent'].slice(0, 300)
      : 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
    const response = await fetch(fetchUrl, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: { 'User-Agent': ua, Accept: 'application/x-apple-aspen-config,application/octet-stream,*/*' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000)
    })
    if (response.status >= 300 && response.status < 400) {
      return sendText(res, 404, 'Liên kết DNS không còn hiệu lực.')
    }
    if (response.status === 404 || response.status === 410) {
      return sendText(res, 404, 'Liên kết DNS không tồn tại hoặc đã hết hạn.')
    }
    if (!response.ok) {
      return sendText(res, 502, 'Chưa tải được hồ sơ DNS. Vui lòng thử lại sau.')
    }
    res.setHeader('Content-Type', 'application/x-apple-aspen-config')
    res.setHeader('Content-Disposition', `attachment; filename="${target.filename}"`)
    if (req.method === 'HEAD') return res.status(200).end()
    const raw = Buffer.from(await response.arrayBuffer())
    if (raw.length > 512 * 1024) {
      return sendText(res, 502, 'Hồ sơ DNS không hợp lệ.')
    }
    const output = rewriteMobileconfig(raw, target.provider)
    res.setHeader('Content-Length', String(output.length))
    return res.status(200).send(output)
  } catch {
    return sendText(res, 502, 'Chưa tải được hồ sơ DNS. Vui lòng thử lại sau.')
  }
}

module.exports.parseInstallRequest = parseInstallRequest
module.exports.rewriteMobileconfig = rewriteMobileconfig
