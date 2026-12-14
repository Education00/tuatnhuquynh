import { verifyLocketWebhook } from '../_shared/locket.mjs'

export async function receiveWebhook(request, key, save) {
  const fail = status => new Response(null, { status })
  if (request.method !== 'POST') return fail(405)
  if (!key) return fail(503)
  const signature = request.headers.get('X-Webhook-Signature')
  if (!signature) return fail(401)
  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.length > 262144) return fail(413)
  if (!await verifyLocketWebhook(bytes, signature, key)) return fail(401)
  let payload
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return fail(400)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail(400)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  await save({ body_hash: Array.from(hash, b => b.toString(16).padStart(2, '0')).join(''), payload })
  return Response.json({ success: true })
}
