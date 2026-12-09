import { clients, site } from "./shared.ts";
const production = "https://www.huuanh.shop";
const allowed = new Set([production, "https://huuanh.shop", "https://payment.huuanh.shop", site]);
Deno.serve(async req => {
const origin = req.headers.get("Origin") || production;
if (!allowed.has(origin)) return new Response(null,{status:403});
const headers = {"Access-Control-Allow-Origin":origin,"Vary":"Origin", "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods":"POST, OPTIONS", "Cache-Control":"no-store"};
function reply(body: unknown,status=200) { return Response.json(body,{status,headers}); }
  if (req.method === "OPTIONS") return new Response(null,{headers,status:204});
  if (req.method !== "POST") return reply({error:"method"},405);
  const body = await req.json().catch(()=>null);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const action = body?.action ?? "create";
  const byToken = action === "read" || action === "resolve";
  if (!["begin","read","resolve","create","status"].includes(action)) return reply({error:"invalid_action"},400);
  if (byToken) {
    if (typeof body.token !== "string" || !uuid.test(body.token)) return reply({error:"invalid_token"},400);
  } else {
    if (!["year","lifetime"].includes(body?.plan) || !uuid.test(body?.requestId)) return reply({error:"invalid_order"},400);
    if (typeof body.handle !== "string" || !/^[a-z0-9_.-]{1,64}$/i.test(body.handle)) return reply({error:"invalid_handle"},400);
  }
  const c = clients();
  if (!c) return reply({error:"payments_unconfigured"},503);
  try {
    const table = c.db.from("locket_orders");
    if (action === "begin" || action === "create") {
      const inserted = await table.upsert({request_id:body.requestId, plan:body.plan,locket_handle:body.handle},
        {onConflict:"request_id",ignoreDuplicates:true});
      if (inserted.error) throw inserted.error;
    }
    const {data:o,error} = await table.select("transfer_number, order_code, amount, plan, checkout_url, paid_at, locket_handle, transfer_details, expires_at, checkout_token")
      .eq(byToken ? "checkout_token" : "request_id", byToken ? body.token : body.requestId).maybeSingle();
    if (error) throw error;
    if (!o) return reply({error:"order_not_found"},404);
    if (!byToken && (o.plan !== body.plan || o.locket_handle !== body.handle)) return reply({error:"order_conflict"},409);
    if (action === "begin") return reply({orderCode:o.order_code,checkoutPath:"/o/"+o.checkout_token});
    const summary = {orderCode:o.order_code,amount:o.amount,plan:o.plan,handle:o.locket_handle};
    if (o.paid_at) return reply({...summary,paid:true});
    if (o.expires_at && Date.parse(o.expires_at)<=Date.now()) return reply({...summary,expired:true});
    if (action === "read" || action === "status" || o.transfer_details)
      return reply({...summary,transfer:o.transfer_details,expiresAt:o.expires_at,paid:false});
    let url = o.checkout_url;
    let transfer,expiresAt;
    if (!url) {
      const expires = Math.floor(Date.now()/1000)+900;
      let link;
      try {link = await c.payos.paymentRequests.create({orderCode:o.order_code,amount:o.amount,description:o.transfer_number ? "gopgaonuoianh "+String(o.transfer_number).padStart(6,"0") : "LK"+o.order_code.toString(36).toUpperCase(), returnUrl:origin, cancelUrl:origin, expiredAt:expires});}
      catch (issue) {
        const code=String(issue.code);
        if (code==="423" || code==="231") {
          const prior=await c.payos.paymentRequests.get(o.order_code).catch(()=>null);
          if (prior?.orderCode===o.order_code && prior.amount===o.amount && prior.status==="FAILED" && Number(prior.amountPaid)===0) {
            return reply({error:"qr_failed",code:"423",retryNew:true},503);
          }
        }
        throw issue;
      }
      transfer = {qr:link.qrCode,account:link.accountNumber,name:link.accountName,bin:link.bin,description:link.description};
      expiresAt = new Date(expires*1000).toISOString();
      const saved = await table.update({payment_link_id:link.paymentLinkId,checkout_url:link.checkoutUrl,transfer_details:transfer,expires_at:expiresAt}).eq("order_code",o.order_code);
      if (saved.error) throw saved.error;
      url = link.checkoutUrl;
    }
    return reply({...summary, transfer,expiresAt});
  } catch(e) {console.error("checkout",e.name,e.code,e.status,String(e.message).replace(/[a-z0-9_-]{22,}/gi,"[redacted]").slice(0,260)); return reply({error:"payment_unavailable",code:String(e.code??"").slice(0,12)},503);}
});
