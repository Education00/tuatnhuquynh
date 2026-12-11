import { clients } from "./shared.ts";
Deno.serve(async req => {
  if (req.method !== "POST") return new Response(null,{status:405});
  const c = clients();
  if (!c) return new Response(null,{status:503});
  let data;
  try {data = await c.payos.webhooks.verify(await req.json());}
  catch {return new Response(null,{status:400});}
  if (data.code !== "00" || data.currency !== "VND") return Response.json({ok:true});
  const table = c.db.from("locket_orders");
  const {data:o,error} = await table.select("amount,payment_link_id,paid_at").eq("order_code",data.orderCode).maybeSingle();
  if (error || (o && !o.payment_link_id)) return new Response(null,{status:503});
  if (o && !o.paid_at && o.amount === data.amount && o.payment_link_id === data.paymentLinkId) {
    const update = await table.update({paid_at:new Date().toISOString()}).eq("order_code",data.orderCode).is("paid_at",null);
    if (update.error) return new Response(null,{status:503});
  }
  if (!o) {
    const wallet = c.db.from("wallet_topups");
    const {data:row,error} = await wallet.select("amount,payment_link_id,paid_at").eq("order_code",data.orderCode).maybeSingle();
    if (error || (row && !row.payment_link_id)) return new Response(null,{status:503});
    if (row && !row.paid_at && row.amount === data.amount && row.payment_link_id === data.paymentLinkId) {
      const update = await wallet.update({paid_at:new Date().toISOString()}).eq("order_code",data.orderCode).is("paid_at",null);
      if (update.error) return new Response(null,{status:503});
    }
  }
  return Response.json({ok:true});
});
