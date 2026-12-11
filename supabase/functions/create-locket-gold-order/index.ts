import { PayOS } from "npm:@payos/node@2.0.6";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { checkout } from "./checkout-core.mjs";

const store = "https://www.huuanh.shop";
const allowed = new Set([store, "https://huuanh.shop", "https://payment.huuanh.shop"]);
const columns = "request_id,checkout_token,order_code,plan,amount,list_amount,discount_amount,promo_requested,expires_at,paid_at,wallet_paid_at,qr_claim_at,payment_link_id,qr,transfer_details";
const row = (o: any) => o && ({
  token:o.checkout_token, plan:o.plan, amount:o.amount, code:Number(o.order_code),
  baseAmount:o.list_amount,discountAmount:o.discount_amount,promo:o.promo_requested??null,expiresAt:Date.parse(o.expires_at), paidAt:o.paid_at??o.wallet_paid_at, walletPaid:Boolean(o.wallet_paid_at),
  payment:o.payment_link_id ? { id:o.payment_link_id, qr:o.qr, transfer:o.transfer_details } : null
});
Deno.serve(async req => {
  const origin = req.headers.get("Origin");
  if (!origin || !allowed.has(origin)) return new Response(null,{status:403});
  const headers = {"Access-Control-Allow-Origin":origin,"Vary":"Origin",
    "Access-Control-Allow-Headers":"authorization, apikey, content-type",
    "Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store"};
  const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers});
  if(req.method!=="POST") return reply({error:"method"},405);
  try {
    const args=await req.json().catch(()=>null);
    const [url,key,clientId,apiKey,checksumKey]=["SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","PAYOS_CLIENT_ID","PAYOS_API_KEY","PAYOS_CHECKSUM_KEY"].map(n=>Deno.env.get(n));
    if(!url||!key||!clientId||!apiKey||!checksumKey) return reply({error:"unconfigured"},503);
    const db=createClient(url,key,{auth:{persistSession:false}});
    const payos=new PayOS({clientId,apiKey,checksumKey});
    const {data:control,error:configError}=await db.from("gold_qr_checkout_control").select("enabled,wallet_enabled,discounts_enabled").eq("singleton",true).single();
    if(configError || !control) throw new Error("control");
    if(args?.action==="availability") return reply({enabled:control.enabled===true,walletEnabled:control.enabled===true && control.wallet_enabled===true,discountsEnabled:control.discounts_enabled===true});
    const table=()=>db.from("gold_qr_orders");
    const find=async(token:string)=>{
      const {data,error}=await table().select(columns).eq("checkout_token",token).maybeSingle();
      if(error) throw error;
      return row(data);
    };
    const orders={
      async reserve({requestId,plan,promo,expectedAmount}:any){
        const {data,error}=await db.rpc("reserve_gold_qr_order_v2",{p_request:requestId,p_plan:plan,p_coupon:promo,p_expected_amount:expectedAmount});
        if(error||!data) throw new Error("not_reserved");
        return data.error?{error:data.error}:{order:row(data.order)};
      },
      async quote({plan,promo}:any){
        const {data,error}=await db.rpc("gold_price_quote",{p_plan:plan,p_coupon:promo});
        if(error||!data) throw new Error("quote_unavailable");
        return data;
      },
      byToken:find,
      async ensurePayment(order:any, make:(x:any)=>Promise<{id:string,qr:string,transfer?:Record<string,string>}|null>){
        const {data,error}=await table().update({qr_claim_at:new Date().toISOString()}).eq("checkout_token",order.token)
          .is("qr_claim_at",null).is("payment_link_id",null).is("wallet_paid_at",null).gt("expires_at",new Date().toISOString()).select(columns).maybeSingle();
        if(error) throw error;
        if(!data) {
          const latest=await find(order.token);
          if(latest?.payment) return latest.payment;
          // Fail closed after an ambiguous provider result; never make a second link.
          throw new Error("qr_in_progress_or_unavailable");
        }
        const result=await make(row(data));
        if(!result) return null;
        const saved=await table().update({payment_link_id:result.id,qr:result.qr,transfer_details:result.transfer ?? null}).eq("checkout_token",order.token)
          .is("payment_link_id",null).select("checkout_token").single();
        if(saved.error||!saved.data) throw new Error("qr_not_recorded");
        return result;
      },
      async markPaid(order:any,id:string){
        const r=await table().update({paid_at:new Date().toISOString()}).eq("checkout_token",order.token)
          .eq("payment_link_id",id).eq("amount",order.amount).is("paid_at",null).select("checkout_token").maybeSingle();
        if(r.error || (!r.data && !(await find(order.token))?.paidAt)) throw new Error("not_settled");
      }
    };
    const provider={
      create(o:any){return payos.paymentRequests.create({...o,returnUrl:store+"/#pricing",cancelUrl:store+"/#pricing"});},
      get(id:string){return payos.paymentRequests.get(id);}
    };
    const result=await checkout({orders,provider,enabled:control.enabled===true})(args);
    return reply(result.data.state==="choose" ? {...result.data,walletEnabled:control.enabled===true && control.wallet_enabled===true} : result.data,result.status);
  } catch {
    return reply({error:"payment_unavailable"},503);
  }
});
