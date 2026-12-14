import { ownerLocket } from "../_shared/locket.mjs";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { checkModConnection } from "./mod-connection.mjs";
import { verifiedSessionId, ownerAllowed } from "./gates.mjs";

const allowedOrigins = new Set(["https://www.huuanh.shop", "https://adminhuuanh.huuanh.shop"]);
const baseHeaders = {
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const actions = new Set(["admin_locket","admin_mod_preflight","admin_mod_connection","admin_snapshot","admin_users","admin_pricing","admin_credit","admin_wallet_state","admin_set_discount","admin_save_coupon","admin_deactivate_coupon"]);
Deno.serve(async request => {
  const origin = request.headers.get("Origin");
  if (!origin || !allowedOrigins.has(origin)) {
    return Response.json({ error: "not_found" }, { headers: baseHeaders, status: 404 });
  }
  const headers = { ...baseHeaders, "Access-Control-Allow-Origin": origin };
  const reply = (data:unknown, status=200) => Response.json(data,{headers,status});
  if (request.method === "OPTIONS") return new Response(null,{headers});
  if (request.method !== "POST") return reply({error:"not_found"},404);
  const token=request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_.-]{1,16384})$/i)?.[1];
  if(!token) return reply({error:"not_found"},404);
  const url=Deno.env.get("SUPABASE_URL"), key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key) return reply({error:"unavailable"},503);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  try {
    const {data:{user},error}=await db.auth.getUser(token);
    if(error||!ownerAllowed(user)) return reply({error:"not_found"},404);
    const raw=await request.text();
    if(raw.length>8192) return reply({error:"invalid_request"},400);
    const body=JSON.parse(raw);
    if(!body||typeof body!=="object"||!actions.has(body.action)) return reply({error:"invalid_request"},400);
    const sessionId=verifiedSessionId(token,user!.id);
    if (!sessionId) return reply({error:"not_found"},404);
    const {action,...payload}=body;
    const locket = action === "admin_locket";
    if (locket && origin !== "https://adminhuuanh.huuanh.shop") return reply({error:"invalid_request"},400);
    const preflight = action === "admin_mod_preflight";
    const checkingMod = preflight || action === "admin_mod_connection";
    if (checkingMod && (origin !== "https://adminhuuanh.huuanh.shop" || Object.keys(payload).length))
      return reply({error:"invalid_request"},400);
    // Reuse the existing read-only RPC to revalidate the current owner session.
    const {data,error:operationError}=await db.rpc("owner_admin_op",{
      p_actor:user!.id,p_action:checkingMod || locket ? "admin_snapshot" : action,p_data:locket ? {} : payload,p_session_id:sessionId
    });
    if(operationError) return reply({error:"unavailable"},503);
    if(data?.error==="forbidden") return reply({error:"not_found"},404);
    if (locket) {
      if (data?.error || data?.capabilities?.write !== true) return reply({error:"not_found"},404);
      return reply(await ownerLocket(payload, Deno.env.get("LOCKET_MXH1S_API_KEY")));
    }
    if (checkingMod) {
      if (data?.error || data?.capabilities?.write !== true) return reply({error:"not_found"},404);
      const connection = await checkModConnection((name: string) => Deno.env.get(name));
      if (!preflight) return reply({connection});
      // This is a read-only comparison. No order, customer identifier or payment client.
      const paymentConfigured = ["PAYOS_CLIENT_ID", "PAYOS_API_KEY", "PAYOS_CHECKSUM_KEY"]
        .every(name => Boolean(Deno.env.get(name)?.trim()));
      return reply({
        connection, paymentConfigured,
        proposed: { month: 10000, quarter: 25000, halfYear: 45000, year: 65000, lifetime: 99000 }
      });
    }
    // Return typed business failures to the authorized console without leaking database details.
    return reply(data??{error:"unavailable"});
  } catch {
    return reply({error:"unavailable"},503);
  }
});
