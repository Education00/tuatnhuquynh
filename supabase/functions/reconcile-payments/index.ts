import { clients } from '../_shared/clients.ts'
import { paymentTables, reconcile } from '../_shared/reconcile.ts'

Deno.serve(async (request) => {
  const key = request.headers.get('X-Reconcile-Key')
  if (request.method !== 'POST' || !key || key.length !== 64) return new Response(null, { status: 403 })
  const c = clients()
  if (!c) return new Response(null, { status: 503 })
  const { data, error } = await c.db.rpc('payment_reconciliation_batch', { job_key: key })
  if (error) return new Response(null, { status: 503 })
  if (!data) return new Response(null, { status: 403 })
  const results = await Promise.allSettled(
    data.map((row: { source: string; code: number }) => {
      const table = paymentTables.find((name) => name === row.source)
      if (!table) throw new Error('unknown_source')
      return reconcile(c, table, row.code)
    })
  )
  const failed = results.filter((r) => r.status === 'rejected').length
  return Response.json({ checked: results.length, failed }, { status: failed ? 502 : 200 })
})
