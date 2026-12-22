import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dnsLinks } from '../assets/js/payment/dns-links.js'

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

test('parseInstallRequest strictly allows only safe .mobileconfig paths on manhlocket.click', () => {
  assert.deepEqual(
    dnsProxy.parseInstallRequest({ path: ['u', 'abc', 'locketgold.mobileconfig'] }),
    { url: 'https://manhlocket.click/u/abc/locketgold.mobileconfig', filename: 'locketgold.mobileconfig' }
  )
  assert.deepEqual(
    dnsProxy.parseInstallRequest({ path: 'gold.mobileconfig', token: 'tok_123-XYZ' }),
    { url: 'https://manhlocket.click/gold.mobileconfig?token=tok_123-XYZ', filename: 'gold.mobileconfig' }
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
    { path: 'a.mobileconfig', token: 'bad token!' }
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

  const binary = Buffer.from([0x30, 0x82, 0x01, 0x02, 0x06, 0x09])
  assert.deepEqual(dnsProxy.rewriteMobileconfig(binary), binary)
})
