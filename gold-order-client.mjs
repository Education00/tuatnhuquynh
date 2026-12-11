// Supabase publishable anon token (not a service key).
const key = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2aHF6Y3R6ZmF1a29ybWd0Ym92Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0ODY3ODgsImV4cCI6MjExMjA2Mjc4OH0.QU-wECqrYKe2KIRxitv22xoLlWhFYYahxyi8Kiq5Dy8"
const endpoint = 'https://kvhqzctzfaukormgtbov.supabase.co/functions/v1/create-locket-gold-order'
export async function goldOrderApi(payload) {
  const response = await fetch(endpoint, {
    method:'POST',
    headers:{Authorization:'Bearer '+key,apikey:key,'Content-Type':'application/json'},
    cache:'no-store',signal:AbortSignal.timeout(12000),body:JSON.stringify(payload)
  })
  const data=await response.json().catch(()=>null)
  if (!response.ok || !data) {
    const known=['invalid_promo','price_changed','order_conflict','rate_limit','gold_not_open']
    const error=new Error('gold_order_unavailable')
    error.code=known.includes(data?.error)?data.error:'unavailable'
    throw error
  }
  return data
}
