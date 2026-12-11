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
    if (["admin_snapshot","gold_quote","gold_pay"].includes(body.action) && req.headers.get("Origin") !== "https://www.huuanh.shop") return reply({},404);
    if (body.action === "admin_snapshot") {
      if (user.app_metadata?.role !== "admin" || user.app_metadata?.owner_console !== true || !user.email_confirmed_at) return reply({}, 404);
      const [topups, orders] = await Promise.all([
        c.db.from("wallet_topups").select("order_code,amount,created_at,paid_at").order("created_at",{ascending:false}).limit(30),
        c.db.from("gold_qr_orders").select("order_code,plan,amount,created_at,paid_at,wallet_paid_at").order("created_at",{ascending:false}).limit(30)
      ]);
      if (topups.error || orders.error) return reply({},503);
      return reply({topups:topups.data,orders:orders.data});
    }
    if (body.action === "gold_quote" || body.action === "gold_pay") {
      if (!user.email_confirmed_at || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(body.token??"")) return reply({},400);
      if (body.action === "gold_pay") {
        const {data,error} = await c.db.rpc("pay_gold_from_wallet",{p_token:body.token,p_owner:user.id});
        if (error) return reply({},503);
        return reply(data);
      }
      const {data:control,error:controlError} = await c.db.from("gold_qr_checkout_control").select("enabled,wallet_enabled").eq("singleton",true).single();
      if (controlError) return reply({},503);
      if (!control?.enabled || !control?.wallet_enabled) return reply({state:"disabled"});
      const {data:order,error:orderError} = await c.db.from("gold_qr_orders")
        .select("order_code,plan,amount,paid_at,wallet_paid_at,qr_claim_at,expires_at")
        .eq("checkout_token",body.token).maybeSingle();
      if (orderError) return reply({},503);
      if (!order) return reply({state:"unavailable"});
      if (order.wallet_paid_at) {
        const {data:receipt,error} = await c.db.from("gold_wallet_debits").select("order_code").eq("order_code",order.order_code).eq("user_id",user.id).maybeSingle();
        if (error) return reply({},503);
        return reply({state:receipt?"paid":"unavailable"});
      }
      if (order.paid_at || order.qr_claim_at || Date.parse(order.expires_at)<=Date.now()) return reply({state:"unavailable"});
      const {data:balance,error} = await c.db.rpc("my_wallet_balance_for_service",{p_owner:user.id});
      if (error) return reply({},503);
      const {data:restriction,error:restrictionError}=await c.db.from("gold_wallet_restrictions").select("frozen").eq("user_id",user.id).maybeSingle();
      if(restrictionError) return reply({},503);
      if(restriction?.frozen) return reply({state:"wallet_frozen"});
      return reply({state:"ready",plan:order.plan,amount:order.amount,code:order.order_code,balance});
    }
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
    const {data:restriction,error:restrictionError}=await c.db.from("gold_wallet_restrictions").select("frozen").eq("user_id",user.id).maybeSingle();
    if(restrictionError) return reply({},503);
    if(restriction?.frozen) return reply({error:"wallet_frozen"},403);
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
