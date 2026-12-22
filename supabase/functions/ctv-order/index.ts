import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { modKey, modPlans, lookupMod } from '../_shared/manhlocket.mjs'
import { verifiedSessionId } from '../owner-admin/gates.mjs'

const origins = new Set(['https://huuanh.shop', 'https://www.huuanh.shop'])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

Deno.serve(async req => {
  const origin = req.headers.get('Origin') || ''
  if (!origins.has(origin)) return new Response(null, { status: 403 })
  const headers = {
    'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  }
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers })
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const token = req.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return reply({ error: 'session_expired' }, 401)
  const body = await req.json().catch(() => null)
  if (!modPlans.has(body?.plan) || typeof body.handle !== 'string' || !/^[a-z0-9_.-]{1,64}$/i.test(body.handle)
    || typeof body.requestId !== 'string' || !uuid.test(body.requestId) || !Number.isSafeInteger(body.expectedAmount)
    || body.expectedAmount < 2000 || body.expectedAmount > 100000000 || body.promo != null)
    return reply({ error: 'invalid_order' }, 400)
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false }
    })
    // Like owner-admin, verify with Auth, then bind the signed session to the live DB session.
    const { data: { user }, error } = await db.auth.getUser(token)
    const session = user && !error && verifiedSessionId(token, user.id)
    if (!user?.email_confirmed_at || !session || user.id !== body.expectedOwner)
      return reply({ error: 'session_expired' }, 401)
    const reserve = async (uid: string | null) => {
      const result = await db.rpc('reserve_ctv_mod', {
        p_owner: user.id, p_session: session, p_request: body.requestId, p_plan: body.plan,
        p_handle: body.handle, p_expected: body.expectedAmount, p_uid: uid
      })
      if (result.error || !result.data) throw Error('reservation_failed')
      return result.data
    }
    const prior = await reserve(null)
    if (!prior.lookup) return reply(prior)
    const profile = await lookupMod(body.handle, modKey()).catch(() => null)
    if (!profile) return reply({ error: 'lookup_failed' })
    // The existing receipt and reconciliation worker fulfill this paid order.
    return reply(await reserve(profile.uid))
  } catch {
    return reply({ error: 'unconfirmed' }, 503)
  }
})
