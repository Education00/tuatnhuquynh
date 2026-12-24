import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dnsLinks, zioInstallUrl } from '../assets/js/payment/dns-links.js'

const require = createRequire(import.meta.url)
const dnsProxy = require('../api/dns.js')

test('dnsLinks rewrites ManhLocket .mobileconfig install URLs to huuanh.shop/dns/', () => {
  const result = dnsLinks({
    dns_install_url: 'https://manhlocket.click/u/abc/locketgold.mobileconfig',
    dns_guide_url: 'https://manhlocket.click/kich-hoat?dns_token=fixture'
  })
  assert.equal(result.install, 'https://huuanh.shop/dns/u/abc/locketgold.mobileconfig')
  assert.equal(result.guide, 'https://manhlocket.click/kich-hoat?dns_token=fixture')

  const tokenResult = dnsLinks({
    dns_install_url: 'https://manhlocket.click/gold.mobileconfig?token=abc_123'
  })
  assert.equal(tokenResult.install, 'https://huuanh.shop/dns/gold.mobileconfig?token=abc_123')

  const spoofed = dnsLinks({
    dns_install_url: 'https://manhlocket.click.evil/a.mobileconfig'
  })
  assert.equal(spoofed.install, null)

  const savedCanParse = URL.canParse
  try {
    Object.defineProperty(URL, 'canParse', { value: undefined, configurable: true, writable: true })
    assert.equal(
      dnsLinks({ dns_install_url: 'https://manhlocket.click/u/abc/locketgold.mobileconfig' }).install,
      'https://huuanh.shop/dns/u/abc/locketgold.mobileconfig'
    )
    assert.equal(
      dnsLinks({ dns_install_url: 'https://manhlocket.click/gold.mobileconfig?token=abc_123' }).install,
      'https://huuanh.shop/dns/gold.mobileconfig?token=abc_123'
    )
    assert.equal(dnsLinks({ dns_install_url: 'https://manhlocket.click.evil/a.mobileconfig' }).install, null)
    assert.equal(dnsLinks({ dns_install_url: 'not a url' }).install, null)
  } finally {
    Object.defineProperty(URL, 'canParse', { value: savedCanParse, configurable: true, writable: true })
  }
})

test('zioInstallUrl rewrites Zio install links to huuanh.shop/dns/zio/<token>.mobileconfig', () => {
  const token = '12345678-1111-4111-8111-abcdefabcdef'
  assert.equal(
    zioInstallUrl('https://dns.ziokatzhub.online/p/' + token),
    'https://huuanh.shop/dns/zio/' + token + '.mobileconfig'
  )
  assert.equal(
    zioInstallUrl('https://ziokatzhub.online/p/' + token + '/'),
    'https://huuanh.shop/dns/zio/' + token + '.mobileconfig'
  )
  assert.equal(
    zioInstallUrl('https://dns.ziokatzhub.online/api/profiles/sub/' + token + '.mobileconfig'),
    'https://huuanh.shop/dns/zio/' + token + '.mobileconfig'
  )
  assert.equal(
    zioInstallUrl('https://dns.ziokatzhub.online/api/profiles/sub/' + token + '.mobileconfig?device=ios-abc-123'),
    'https://huuanh.shop/dns/zio/' + token + '.mobileconfig?device=ios-abc-123'
  )
  assert.equal(
    zioInstallUrl('https://dns.ziokatzhub.online/api/profiles/sub/' + token + '.mobileconfig?device=bad%20value!'),
    'https://huuanh.shop/dns/zio/' + token + '.mobileconfig'
  )
  for (const bad of [
    'https://dns.ziokatzhub.online.evil/p/' + token,
    'http://dns.ziokatzhub.online/p/' + token,
    'https://dns.ziokatzhub.online/p/../secret',
    'https://dns.ziokatzhub.online/doh/' + token,
    'not a url',
    null
  ]) {
    assert.equal(zioInstallUrl(bad), null)
  }
})

test('parseInstallRequest strictly allows only safe .mobileconfig paths on manhlocket.click and Zio profiles', () => {
  assert.deepEqual(
    dnsProxy.parseInstallRequest({ path: ['u', 'abc', 'locketgold.mobileconfig'] }),
    { url: 'https://manhlocket.click/u/abc/locketgold.mobileconfig', filename: 'locketgold.mobileconfig', provider: 'manhlocket' }
  )
  assert.deepEqual(
    dnsProxy.parseInstallRequest({ path: 'gold.mobileconfig', token: 'tok_123-XYZ' }),
    { url: 'https://manhlocket.click/gold.mobileconfig?token=tok_123-XYZ', filename: 'gold.mobileconfig', provider: 'manhlocket' }
  )
  assert.deepEqual(
    dnsProxy.parseInstallRequest({ path: ['zio', '12345678-1111-4111-8111-abcdefabcdef.mobileconfig'] }),
    {
      url: 'https://dns.ziokatzhub.online/api/profiles/sub/12345678-1111-4111-8111-abcdefabcdef.mobileconfig',
      filename: 'huuanh-dns.mobileconfig',
      provider: 'zio',
      hasDevice: false
    }
  )
  assert.deepEqual(
    dnsProxy.parseInstallRequest({ path: ['zio', 'vip_abc123.mobileconfig'], device: 'ios-1234-abcd' }),
    {
      url: 'https://dns.ziokatzhub.online/api/profiles/sub/vip_abc123.mobileconfig?device=ios-1234-abcd',
      filename: 'huuanh-dns.mobileconfig',
      provider: 'zio',
      hasDevice: true
    }
  )
  assert.equal(
    dnsProxy.parseInstallRequest({ path: 'manhlocket-dns.mobileconfig' }).filename,
    'locketgold.mobileconfig'
  )
  for (const bad of [
    { path: '../secret.mobileconfig' },
    { path: 'api/v1/ctv/me.mobileconfig' },
    { path: 'kich-hoat' },
    { path: 'u//abc/a.mobileconfig' },
    { path: 'a.mobileconfig', token: 'bad token!' },
    { path: 'zio/abc.mobileconfig', token: 'unexpected' },
    { path: 'zio/abc.mobileconfig', device: 'bad device!' },
    { path: 'zio/sub/abc.mobileconfig' },
    { path: 'zio/..abc.mobileconfig' }
  ]) {
    assert.equal(dnsProxy.parseInstallRequest(bad), null)
  }
})

test('rewriteMobileconfig changes only PayloadOrganization and leaves DNS server and cert untouched', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>PayloadDisplayName</key>
  <string>Locket Gold 11in1 (@fixture)</string>
  <key>PayloadOrganization</key>
  <string>manhlocket.click</string>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key>
      <string>com.apple.dnsSettings.managed</string>
      <key>DNSSettings</key>
      <dict>
        <key>ServerURL</key>
        <string>https://dns.manhlocket.click/dns-query/abc</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>`
  const rewritten = dnsProxy.rewriteMobileconfig(Buffer.from(xml, 'utf8')).toString('utf8')
  assert.match(rewritten, /<key>PayloadOrganization<\/key>\s*<string>huuanh\.shop<\/string>/)
  assert.match(rewritten, /<string>https:\/\/dns\.manhlocket\.click\/dns-query\/abc<\/string>/)
  assert.match(rewritten, /<string>Locket Gold 11in1 \(@fixture\)<\/string>/)

  const zioXml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>PayloadIdentifier</key>
  <string>com.ziokatzhub.sub.fixture.profile.1</string>
  <key>PayloadOrganization</key>
  <string>ZiokatzHub</string>
  <key>ServerURL</key>
  <string>https://dns.ziokatzhub.online/doh/fixture/key</string>
</dict>
</plist>`
  const zioRewritten = dnsProxy.rewriteMobileconfig(Buffer.from(zioXml, 'utf8'), 'zio').toString('utf8')
  assert.match(zioRewritten, /<key>PayloadOrganization<\/key>\s*<string>huuanh\.shop<\/string>/)
  assert.match(zioRewritten, /<string>com\.ziokatzhub\.sub\.fixture\.profile\.1<\/string>/)
  assert.match(zioRewritten, /<string>https:\/\/dns\.ziokatzhub\.online\/doh\/fixture\/key<\/string>/)

  const binary = Buffer.from([0x30, 0x82, 0x01, 0x02, 0x06, 0x09])
  assert.deepEqual(dnsProxy.rewriteMobileconfig(binary), binary)
})

test('dns proxy returns 404 plain text without relying on res.type()', async () => {
  const headers = {}
  let statusCode = 0
  let payload = ''
  const res = {
    setHeader(k, v) { headers[k] = v },
    status(code) {
      statusCode = code
      return {
        send(body) { payload = body },
        end() {}
      }
    }
  }
  await dnsProxy({ method: 'GET', query: { path: 'zio/sub/bad.mobileconfig' }, headers: {} }, res)
  assert.equal(statusCode, 404)
  assert.equal(headers['Content-Type'], 'text/plain; charset=utf-8')
  assert.match(payload, /không hợp lệ/i)
})

test('dns proxy assigns and reuses ha_device_id cookie on Zio GET requests without ?device=', async t => {
  const fetched = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    fetched.push(url)
    return new Response(
      '<?xml version="1.0"?><plist><dict><key>PayloadOrganization</key><string>ZiokatzHub</string></dict></plist>',
      { status: 200, headers: { 'Content-Type': 'application/x-apple-aspen-config' } }
    )
  })
  const makeRes = () => {
    const headers = {}
    let statusCode = 0
    let body = null
    return {
      headers,
      get statusCode() { return statusCode },
      get body() { return body },
      setHeader(k, v) { headers[k] = v },
      status(code) {
        statusCode = code
        return { send(b) { body = b }, end() {} }
      }
    }
  }

  const r1 = makeRes()
  await dnsProxy({ method: 'GET', query: { path: 'zio/vip_test.mobileconfig' }, headers: {} }, r1)
  assert.equal(r1.statusCode, 200)
  assert.match(r1.headers['Set-Cookie'], /^ha_device_id=ios-[a-f0-9-]+; Path=\/dns\/zio;/)
  assert.match(fetched[0], /\/api\/profiles\/sub\/vip_test\.mobileconfig\?device=ios-[a-f0-9-]+$/)
  assert.match(r1.body.toString('utf8'), /<string>huuanh\.shop<\/string>/)

  const r2 = makeRes()
  await dnsProxy({ method: 'GET', query: { path: 'zio/vip_test.mobileconfig' }, headers: { cookie: 'ha_device_id=ios-existing-9' } }, r2)
  assert.equal(r2.statusCode, 200)
  assert.equal(r2.headers['Set-Cookie'], undefined)
  assert.equal(fetched[1], 'https://dns.ziokatzhub.online/api/profiles/sub/vip_test.mobileconfig?device=ios-existing-9')

  const r3 = makeRes()
  await dnsProxy({ method: 'GET', query: { path: 'zio/vip_test.mobileconfig', device: 'ios-explicit-1' }, headers: { cookie: 'ha_device_id=ios-existing-9' } }, r3)
  assert.equal(r3.statusCode, 200)
  assert.equal(fetched[2], 'https://dns.ziokatzhub.online/api/profiles/sub/vip_test.mobileconfig?device=ios-explicit-1')
})
