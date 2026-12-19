import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { ownerAllowed, verifiedSessionId } from "../owner-admin/gates.mjs";
import { findRetailProduct, isRetailPrice, listRetailPrices } from "../_shared/retail-prices.mjs";

const admin = "https://adminhuuanh.huuanh.shop";
Deno.serve(async (request) => {
  if (request.headers.get("Origin") !== admin) return new Response(null, {status:404});
  const headers = {
    "Access-Control-Allow-Origin":admin,"Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    "Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"private, no-store",
    "Vary":"Origin","X-Content-Type-Options":"nosniff"
  };
  const reply = (data:unknown,status=200) => Response.json(data,{status,headers});
  if (request.method === "OPTIONS") return new Response(null,{status:204,headers});
  if (request.method !== "POST") return reply({error:"not_found"},404);
  const token = request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_.-]{1,16384})$/i)?.[1];
  if (!token) return reply({error:"not_found"},404);
  const url=Deno.env.get("SUPABASE_URL"), role=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !role) return reply({error:"unavailable"},503);
  const db=createClient(url,role,{auth:{persistSession:false,autoRefreshToken:false}});
  try {
    const {data:{user},error}=await db.auth.getUser(token);
    if (error || !user || !ownerAllowed(user)) return reply({error:"not_found"},404);
    const session=verifiedSessionId(token,user.id);
    if (!session) return reply({error:"not_found"},404);
    const gate=await db.rpc("owner_admin_op",{
      p_actor:user.id,p_session_id:session,p_action:"admin_snapshot",p_data:{}
    });
    if (gate.error || gate.data?.error || gate.data?.capabilities?.write !== true)
      return reply({error:"not_found"},404);
    const raw = await request.text();
    if (raw.length > 4096) return reply({error:"invalid_request"},400);
    const body=JSON.parse(raw);
    if (!body || typeof body!=="object" || Array.isArray(body)) return reply({error:"invalid_request"},400);
    const {action,key,amount,expectedUpdatedAt}=body;
    const retailKey = Deno.env.get("ZIOKATZ_RETAIL_API_KEY");
    const control=await db.from("shop_retail_price_control").select("enabled").eq("singleton",true).single();
    if (control.error) return reply({error:"unavailable"},503);
    const writeEnabled=control.data.enabled===true;
    if (action === "admin_list_prices") {
      if (Object.keys(body).length !== 1) return reply({error:"invalid_request"},400);
      return reply({...await listRetailPrices(db,retailKey),writeEnabled});
    }
    if (action !== "admin_set_price") return reply({error:"invalid_request"},400);
    if (!writeEnabled) return reply({error:"pricing_unavailable"});
    if (Object.keys(body).some(k=>!["action","key","amount","expectedUpdatedAt"].includes(k)) ||
        !isRetailPrice(amount) || !(expectedUpdatedAt===null ||
        (typeof expectedUpdatedAt==="string" && expectedUpdatedAt.length<40 && Number.isFinite(Date.parse(expectedUpdatedAt)))))
      return reply({error:"invalid_price"});
    const item=await findRetailProduct(key,retailKey);
    if (!item) return reply({error:"unknown_product"});
    const saved=await db.rpc("owner_set_retail_price",{
      p_actor:user.id,p_session:session,p_key:item.key,p_amount:amount,p_base:item.baseAmount,p_expected:expectedUpdatedAt
    });
    if (saved.error || !saved.data) return reply({error:"unavailable"},503);
    if (saved.data.error === "forbidden") return reply({error:"not_found"},404);
    if (saved.data.error) return reply(saved.data);
    return reply({item:{...item,...saved.data}});
  } catch {
    return reply({error:"unavailable"},503);
  }
});
