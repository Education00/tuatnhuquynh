import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { ownerAllowed, verifiedSessionId } from '../owner-admin/gates.mjs'
import { accountMod, historyMod, trialHandles, lookupMod, modKey, modPlans, providerKey } from '../_shared/manhlocket.mjs'

const admin = 'https://adminhuuanh.huuanh.shop'
const origins = new Set([admin, 'https://www.huuanh.shop', 'https://huuanh.shop'])
let checked: { until: number, states: Map<string, string> } | undefined
Deno.serve(async req => {
  const origin = req.headers.get('Origin') ?? ''
  if (!origins.has(origin)) return new Response(null, { status: 403 })
  const headers = {
    'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Cache-Control': 'private, no-store',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  }
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers })
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  if (req.method !== 'POST') return reply({}, 405)
  try {
    const body = await req.json()
    const key = providerKey()
    if (body?.action === 'availability') {
      if (!key || !modKey()) return reply({ automatic: false })
      const plan = body.plan ?? 'month'
      if (!modPlans.has(plan)) return reply({ error: 'invalid_plan' }, 400)
      if (!checked || checked.until < Date.now()) {
        const { balance } = await accountMod(key)
        const states = new Map<string, string>()
        for (const [name, terms] of modPlans) {
          states.set(name, balance == null ? 'unknown' : balance < terms.cost ? 'unavailable' : 'available')
        }
        checked = { until: Date.now() + 60000, states }
      }
      return reply({ automatic: true, state: checked.states.get(plan) })
    }
    if (body?.action === 'lookup') {
      if (!key) return reply({ error: 'not_configured' }, 503)
      return reply(await lookupMod(body.target, key))
    }
    if (origin !== admin || !['admin_mod_account', 'admin_mod_history'].includes(body?.action)) return reply({}, 403)
    const token = req.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{1,16384})$/i)?.[1]
    if (!token) return reply({}, 403)
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: { user }, error } = await db.auth.getUser(token)
    if (error || !user || !ownerAllowed(user)) return reply({}, 403)
    const session = verifiedSessionId(token, user.id)
    if (!session) return reply({}, 403)
    const gate = await db.rpc('owner_admin_op', {
      p_actor: user.id, p_session_id: session, p_action: 'admin_snapshot', p_data: {}
    })
    if (gate.error || gate.data?.error || gate.data?.capabilities?.write !== true) return reply({}, 403)
    if (!key) return reply({ issue: 'missing' })
    if (body.action === 'admin_mod_account') return reply({ ...await accountMod(key), automatic: Boolean(modKey()) })
    if (body.trialHandles === true) return reply({ handles: await trialHandles(key, gate.data.trials ?? []) })
    return reply({ rows: await historyMod(key, body.limit) })
  } catch {
    return reply({ error: 'provider_unavailable' }, 503)
  }
})
