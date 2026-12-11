import { clients } from "./shared.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) => Response.json(body, { headers, status });
const destination = "https://www.huuanh.shop/tai-khoan/?walletOrder=";

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({}, 405);
  const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return reply({}, 401);
  const c = clients();
  if (!c) return reply({}, 503);
  try {
    const { data: { user }, error } = await c.db.auth.getUser(token);
    if (error || !user) return reply({}, 401);
    const body = await req.json().catch(() => ({}));
    const table = c.db.from("wallet_topups");
    if (body.action === "refresh" && Number.isSafeInteger(body.code)) {
      const { data: row, error } = await table.select("*").eq("user_id", user.id).eq("order_code", body.code).maybeSingle();
      if (error) return reply({}, 503);
      if (!row) return reply({}, 404);
      if (!row.paid_at) {
        const p = await c.payos.paymentRequests.get(row.order_code);
        if (p.orderCode === row.order_code && p.id === row.payment_link_id && p.status === "CANCELLED") {
          const closed = await table.update({expires_at:new Date().toISOString()}).eq("order_code", row.order_code).is("paid_at", null).gt("expires_at",new Date().toISOString());
          if (closed.error) return reply({}, 503);
        }
        if (p.status === "PAID" && p.orderCode === row.order_code && p.amount === row.amount && p.amountPaid === row.amount && (!row.payment_link_id || p.id === row.payment_link_id)) {
          const update = await table.update({ payment_link_id:p.id, paid_at:new Date().toISOString() }).eq("order_code", row.order_code).is("paid_at", null);
          if (update.error) return reply({}, 503);
        }
      }
      return reply({ok:true});
    }
    if (body.action !== "create" || !Number.isInteger(body.amount) || body.amount < 10000 || body.amount > 10000000) return reply({}, 400);
    const { data: row, error: reserveError } = await c.db.rpc("reserve_wallet_topup", {owner_id:user.id, requested_amount:body.amount}).single();
    if (reserveError) return reply({}, reserveError.message.includes("topup_rate_limit") ? 429 : 503);
    if (row.checkout_url) return reply({url:row.checkout_url});
    let id, url;
    try {
      const p = await c.payos.paymentRequests.create({orderCode:row.order_code, amount:row.amount, description:"NAP " + row.order_code, returnUrl:destination + row.order_code, cancelUrl:destination + row.order_code, expiredAt:Math.floor(Date.parse(row.expires_at)/1000)});
      id = p.paymentLinkId;
      url = p.checkoutUrl;
    } catch {
      const p = await c.payos.paymentRequests.get(row.order_code);
      if (p.orderCode !== row.order_code || p.amount !== row.amount || p.status !== "PENDING") return reply({}, 409);
      id = p.id;
      url = "https://pay.payos.vn/web/" + encodeURIComponent(id);
    }
    const update = await table.update({payment_link_id:id, checkout_url:url}).eq("order_code", row.order_code);
    if (update.error) return reply({}, 503);
    return reply({url});
  } catch { return reply({}, 503); }
});
