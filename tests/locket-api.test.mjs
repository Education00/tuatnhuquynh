import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { callLocket, ownerLocket, verifyLocketWebhook } from '../supabase/functions/_shared/locket.mjs'

const endpoints = {
  health: 'GET health', balance: 'GET balance', me: 'GET me',
  settings: 'PUT developer/settings', reset: 'POST token/reset',
  plans: 'GET locket/plans', lookup: 'GET locket/lookup?q=a%26b',
  voucher: 'POST locket/voucher/check', create: 'POST locket/orders',
  list: 'GET locket/orders', renew: 'POST locket/orders/A1/renew',
  order: 'GET locket/orders/A1', status: 'GET locket/status/U1',
  profile: 'GET locket/orders/A1/profile', install: 'LINK locket/orders/A1/install',
  mobileconfig: 'LINK locket/orders/A1/mobileconfig', free: 'LINK locket/free-profile',
  invoice: 'POST locket/invoices', invoiceDetail: 'GET locket/invoices/I1',
  banks: 'GET getbanks', deposits: 'GET history/deposit'
}
const target = { locket_uid: 'U1', plan_code: 'full_30d' }
const order = { orderCode: 'A1' }
const inputs = {
  settings: { allowed_ips: '192.0.2.1' }, lookup: { q: 'a&b' },
  voucher: { plan_code: 'full_30d', voucher_code: 'SALE' }, create: target,
  renew: order, order, profile: order, install: order, mobileconfig: order,
  status: { uid: 'U1' }, invoice: target, invoiceDetail: { invoiceCode: 'I1' }
}
for (const [operation, route] of Object.entries(endpoints)) {
  test('LOCKETMXH1S ' + operation, async () => {
    const [method, path] = route.split(' ')
    const expected = 'https://locket.mxh1s.vn/api/v1/' + path
    const requestId = 'fixture-001'
    let sent
    const data = await callLocket({ operation, fields: inputs[operation], requestId }, 'private', async (url, init) => {
      sent = { url, ...init }
      return Response.json({ status: 'success', data: { partner_key: 'secret', ok: true } })
    })
    if (method === 'LINK') {
      assert.equal(sent, undefined)
      return assert.equal(data.link, expected)
    }
    assert.equal(sent.url.href, expected)
    assert.equal(sent.method, method)
    assert.equal(sent.redirect, 'error')
    assert.equal(sent.headers.get('X-API-Key'), operation === 'health' ? null : 'private')
    if (['create', 'renew'].includes(operation)) assert.equal(sent.headers.get('Idempotency-Key'), requestId)
    if (operation === 'create') assert.deepEqual(JSON.parse(sent.body), { ...target, request_id: requestId })
    if (operation !== 'reset') assert.deepEqual(data.result, { ok: true })
  })
}

test('owner rejects privileged endpoints, invalid identifiers and missing idempotency', async () => {
  let calls = 0
  const send = async () => { calls++ }
  for (const payload of [{ operation: 'settings' }, { operation: 'reset' }, { operation: 'constructor' },
    { operation: 'order', fields: { orderCode: '..' } }, { operation: 'create', fields: target },
    { operation: 'list', fields: { url: 'invalid' } }])
    await assert.rejects(ownerLocket(payload, 'private', send))
  assert.equal((await ownerLocket({ operation: 'me' }, '', send)).issue, 'missing_key')
  assert.equal(calls, 0)
})

test('webhook authenticates exact raw body', async () => {
  const body = '{"event":"order"}'
  const signature = 'sha256=' + createHmac('sha256', 'fixture').update(body).digest('hex')
  assert.ok(await verifyLocketWebhook(body, signature, 'fixture'))
  assert.equal(await verifyLocketWebhook(body + ' ', signature, 'fixture'), false)
  assert.equal(await verifyLocketWebhook(body, 'invalid', 'fixture'), false)
})

import { receiveWebhook } from '../supabase/functions/locket-webhook/receive.mjs'

test('signed deliveries have stable IDs and invalid payloads never reach storage', async () => {
  const saved = new Map()
  const deliver = (body, key = 'fixture') => receiveWebhook(new Request('https://example.invalid', {
    method: 'POST', body, headers: {
      'X-Webhook-Signature': 'sha256=' + createHmac('sha256', key).update(body).digest('hex')
    }
  }), 'fixture', event => saved.set(event.body_hash, event.payload))
  assert.equal((await deliver('{}', 'wrong')).status, 401)
  assert.equal((await deliver('bad')).status, 400)
  assert.equal(saved.size, 0)
  for (let i = 0; i < 2; i++) assert.equal((await deliver('{"name":"Đơn"}')).status, 200)
  assert.deepEqual([...saved.values()], [{ name: 'Đơn' }])
})
