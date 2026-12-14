import { PayOS } from 'npm:@payos/node@2.0.6'
import { createClient } from 'npm:@supabase/supabase-js@2.49.4'

export const site = 'https://uplocket-design-preview.hacteeeee.chatgpt.site'
export function shopDatabase() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false }
  })
}

export function clients() {
  const keys = ['PAYOS_CLIENT_ID', 'PAYOS_API_KEY', 'PAYOS_CHECKSUM_KEY'].map((k) => Deno.env.get(k))
  if (keys.some((k) => !k)) return null
  const db = shopDatabase()
  const payos = new PayOS({ clientId: keys[0]!, apiKey: keys[1]!, checksumKey: keys[2]! })
  return { db, payos }
}

export type Clients = NonNullable<ReturnType<typeof clients>>

// The gateway uses the shop's public key. Only Auth can identify the buyer.
export async function buyerId(req: Request, db: Clients['db']) {
  const access = req.headers.get('X-Account-Token')
  if (!access) return null
  const { data, error } = await db.auth.getUser(access)
  if (error || !data.user) throw new Error('session_expired')
  return data.user.id
}
