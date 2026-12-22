const providerOrigin = 'https://manhlocket.click'
const shopBrand = 'huuanh.shop'
const safePath = /^[A-Za-z0-9._/-]{1,256}$/
const safeToken = /^[A-Za-z0-9._=-]{1,512}$/
const orgPattern = /(<key>\s*PayloadOrganization\s*<\/key>\s*<string>)([^<]*)(<\/string>)/i

function parseInstallRequest(query = {}) {
  const rawPath = Array.isArray(query.path) ? query.path.join('/') : String(query.path ?? '')
  if (!rawPath || !safePath.test(rawPath)) return null
  if (rawPath.startsWith('/') || rawPath.endsWith('/') || rawPath.includes('..') || rawPath.includes('//')) return null
  if (/^api\//i.test(rawPath) || !/\.mobileconfig$/i.test(rawPath)) return null
  const rawToken = Array.isArray(query.token) ? '' : (query.token == null ? '' : String(query.token))
  if (rawToken && !safeToken.test(rawToken)) return null
  const url = new URL(providerOrigin + '/' + rawPath)
  if (url.origin !== providerOrigin || url.username || url.password) return null
  if (rawToken) url.searchParams.set('token', rawToken)
  const base = rawPath.split('/').pop().replace(/[^A-Za-z0-9._-]/g, '')
  const filename = !base || /manh/i.test(base) || !/\.mobileconfig$/i.test(base)
    ? 'locketgold.mobileconfig'
    : base
  return { url: url.href, filename }
}

// Only rewrite the top-level PayloadOrganization display label on unsigned XML plists.
// Never alter DNSSettings.ServerURL, certificates, or binary CMS-signed profiles.
function rewriteMobileconfig(buffer) {
  const text = buffer.toString('utf8')
  const trimmed = text.trimStart()
  if (!trimmed.startsWith('<?xml') && !trimmed.startsWith('<plist')) return buffer
  const updated = text.replace(orgPattern, (full, open, value, close) => {
    if (!/manhlocket\.click/i.test(value)) return full
    return open + value.replace(/manhlocket\.click/gi, shopBrand) + close
  })
  return Buffer.from(updated, 'utf8')
}

function setSecurityHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.setHeader('X-Content-Type-Options', 'nosniff')
}

module.exports = async (req, res) => {
  setSecurityHeaders(res)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    return res.status(405).end()
  }
  const target = parseInstallRequest(req.query)
  if (!target) return res.status(404).type('text/plain; charset=utf-8').send('Liên kết DNS không hợp lệ.')
  try {
    const ua = typeof req.headers?.['user-agent'] === 'string'
      ? req.headers['user-agent'].slice(0, 300)
      : 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
    const response = await fetch(target.url, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: { 'User-Agent': ua, Accept: 'application/x-apple-aspen-config,application/octet-stream,*/*' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000)
    })
    if (response.status >= 300 && response.status < 400) {
      return res.status(404).type('text/plain; charset=utf-8').send('Liên kết DNS không còn hiệu lực.')
    }
    if (response.status === 404 || response.status === 410) {
      return res.status(404).type('text/plain; charset=utf-8').send('Liên kết DNS không tồn tại hoặc đã hết hạn.')
    }
    if (!response.ok) {
      return res.status(502).type('text/plain; charset=utf-8').send('Chưa tải được hồ sơ DNS. Vui lòng thử lại sau.')
    }
    res.setHeader('Content-Type', 'application/x-apple-aspen-config')
    res.setHeader('Content-Disposition', `attachment; filename="${target.filename}"`)
    if (req.method === 'HEAD') return res.status(200).end()
    const raw = Buffer.from(await response.arrayBuffer())
    if (raw.length > 512 * 1024) {
      return res.status(502).type('text/plain; charset=utf-8').send('Hồ sơ DNS không hợp lệ.')
    }
    const output = rewriteMobileconfig(raw)
    res.setHeader('Content-Length', String(output.length))
    return res.status(200).send(output)
  } catch {
    return res.status(502).type('text/plain; charset=utf-8').send('Chưa tải được hồ sơ DNS. Vui lòng thử lại sau.')
  }
}

module.exports.parseInstallRequest = parseInstallRequest
module.exports.rewriteMobileconfig = rewriteMobileconfig
