-- Keep Gold and Mod coupon scopes separate from the new catalog.
alter table public.gold_coupons drop constraint gold_coupons_plan_check,
 add constraint gold_coupons_plan_check check (plan in ('gold-1','gold-3','gold-6','gold-12','mod','month','quarter','halfYear','year','lifetime','zio','zio-shop','zio-all','zio-50in1','zio-spotify','zio-youtube','zio-duolingo','zio-soundcloud','zio-picsart','zio-camscanner','zio-wink','zio-meitu','zio-hypic','zio-faceu'));

-- Preserve the existing owner authentication, audit and session checks.
do $migration$
declare
  src text:=pg_get_functiondef('public.owner_admin_op(uuid,text,jsonb,uuid)'::regprocedure);
  old_scope text:=$scope$plan_name is not null and plan_name not in ('gold-1','gold-3','gold-6','gold-12','mod','month','quarter','halfYear','year','lifetime')$scope$;
  new_scope text:=$scope$plan_name is not null and plan_name not in ('gold-1','gold-3','gold-6','gold-12','mod','month','quarter','halfYear','year','lifetime','zio','zio-shop','zio-all','zio-50in1','zio-spotify','zio-youtube','zio-duolingo','zio-soundcloud','zio-picsart','zio-camscanner','zio-wink','zio-meitu','zio-hypic','zio-faceu')$scope$;
begin
  if strpos(src,old_scope)=0 then raise exception 'Unexpected owner coupon validation'; end if;
  execute replace(src,old_scope,new_scope);
end
$migration$;

alter table public.zio_orders
 add column list_amount integer,
 add column discount_amount integer not null default 0,
 add column coupon_code text references public.gold_coupons(code),
 add column payment_method text,
 add constraint zio_payment_snapshot check (
   case when payment_method is null then list_amount is null and discount_amount=0 and coupon_code is null
   else kind<>'gold' and list_amount is not null and list_amount between 2000 and 100000000
    and discount_amount>=0 and amount=list_amount-discount_amount
    and ((discount_amount>0)=(coupon_code is not null))
    and ((payment_method='qr' and amount>=2000)
      or (payment_link_id is null and paid_at is not null and state not in ('unpaid','closed')
         and ((payment_method='wallet' and amount>=2000) or (payment_method='free' and amount=0))))
   end),
 drop constraint zio_queue_payload,
 add constraint zio_queue_payload check (state<>'queued' or
   case when kind='gold' then customer_input is not null and gold_list_amount is not null
        else gold_list_amount is null and (payment_link_id is not null or coalesce(payment_method in ('wallet','free'),false)) end);
create index zio_coupon_usage on public.zio_orders(coupon_code) where coupon_code is not null;

create table public.zio_wallet_debits (
 order_code bigint primary key references public.zio_orders(order_code),
 user_id uuid not null references auth.users(id),
 amount integer not null check (amount>=2000),
 created_at timestamptz not null default now()
);
create index zio_wallet_user on public.zio_wallet_debits(user_id,created_at desc);
alter table public.zio_wallet_debits enable row level security;
revoke all on public.zio_wallet_debits from public,anon,authenticated,service_role;
grant select on public.zio_wallet_debits to authenticated;
grant select,insert on public.zio_wallet_debits to service_role;
create policy zio_own_debits on public.zio_wallet_debits for select to authenticated
 using (user_id=(select auth.uid()));

CREATE OR REPLACE FUNCTION public.gold_coupon_sales_usage(p_code text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select (select count(*) from public.gold_qr_orders where coupon_code=p_code and (
    paid_at is not null or wallet_paid_at is not null or
    (closed_at is null and (expires_at>statement_timestamp() or qr_claim_at is not null))
  )) + (select count(*) from public.locket_orders where coupon_code=p_code and (
    paid_at is not null or (closed_at is null and
      (expires_at>statement_timestamp() or qr_claim_at is not null or payment_link_id is not null))
  )) + (select count(*) from public.zio_orders where coupon_code=p_code and (
    paid_at is not null or (state='unpaid' and
      (payment_link_id is not null or created_at>statement_timestamp()-interval '20 minutes'))
  ));
$function$;

CREATE OR REPLACE FUNCTION public.my_wallet_activity(before_time timestamp with time zone DEFAULT NULL::timestamp with time zone, before_id text DEFAULT NULL::text)
 RETURNS TABLE(id text, kind text, amount integer, created_at timestamp with time zone, order_code bigint, paid_at timestamp with time zone, expires_at timestamp with time zone, checkout_url text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with movements as (
  select 't'||t.order_code id,'topup' kind,t.amount,t.created_at,t.order_code,t.paid_at,
     least(t.expires_at,t.closed_at) expires_at,t.checkout_url from public.wallet_topups t
     where t.user_id=(select auth.uid())
  union all
  select 'd'||d.order_code,'debit',d.amount,d.created_at,d.order_code,d.created_at,null,null
     from public.gold_wallet_debits d where d.user_id=(select auth.uid())
  union all
  select 'm'||d.order_code,'debit',d.amount,d.created_at,d.order_code,d.created_at,null,null
     from public.mod_wallet_debits d where d.user_id=(select auth.uid())
  union all
  select 'z'||d.order_code,'debit',d.amount,d.created_at,d.order_code,d.created_at,null,null
     from public.zio_wallet_debits d where d.user_id=(select auth.uid())
  union all
  select 'c'||c.id,'credit',c.amount,c.created_at,null,c.created_at,null,null
     from public.gold_wallet_admin_credits c where c.user_id=(select auth.uid())
 )
 select * from movements where before_time is null or (created_at,id)<(before_time,before_id)
 order by created_at desc,id desc limit 21;
$function$;

CREATE OR REPLACE FUNCTION public.my_wallet_balance()
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce((select sum(amount) from public.wallet_topups where user_id=(select auth.uid()) and paid_at is not null),0)
   + coalesce((select sum(amount) from public.gold_wallet_admin_credits where user_id=(select auth.uid())),0)
   - coalesce((select sum(amount) from public.gold_wallet_debits where user_id=(select auth.uid())),0)
   - coalesce((select sum(amount) from public.mod_wallet_debits where user_id=(select auth.uid())),0)
   - coalesce((select sum(amount) from public.zio_wallet_debits where user_id=(select auth.uid())),0);
$function$;

CREATE OR REPLACE FUNCTION public.my_wallet_balance_for_service(p_owner uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce((select sum(amount) from public.wallet_topups where user_id=p_owner and paid_at is not null),0)
   + coalesce((select sum(amount) from public.gold_wallet_admin_credits where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.gold_wallet_debits where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.mod_wallet_debits where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.zio_wallet_debits where user_id=p_owner),0);
$function$;

-- Only the edge function supplies the verified user and fresh retail price.
create function public.zio_quote(p_owner uuid,p_kind text,p_product text,p_list integer,p_coupon text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  promo text:=nullif(upper(btrim(p_coupon)),'');
  saved integer:=0;
  c public.gold_coupons;
  cfg public.gold_qr_checkout_control;
begin
  if p_owner is null or p_kind not in ('dns','shop') or p_list not between 2000 and 100000000
    then return jsonb_build_object('error','invalid_plan'); end if;
  select * into strict cfg from public.gold_qr_checkout_control where singleton;
  if promo is not null then
    select * into c from public.gold_coupons where code=promo and enabled and cfg.discounts_enabled
      and plan in ('zio',case when p_kind='shop' then 'zio-shop' else 'zio-'||p_product end)
      and expires_at>clock_timestamp();
    if not found or public.gold_coupon_sales_usage(promo)>=c.max_uses then
      return jsonb_build_object('error','invalid_promo');
    end if;
    saved:=case when c.percent=100 then p_list else least(p_list-2000,(p_list::bigint*c.percent/100)::integer) end;
    if saved<=0 then return jsonb_build_object('error','invalid_promo'); end if;
  end if;
  return jsonb_build_object('amount',p_list-saved,'discountAmount',saved,'promo',promo,'owner',p_owner,
    'walletEnabled',cfg.wallet_enabled and not exists (
      select from public.gold_wallet_restrictions where user_id=p_owner and frozen),
    'balance',public.my_wallet_balance_for_service(p_owner));
end $$;

create function public.reserve_zio_order(p_owner uuid,p_id uuid,p_kind text,p_product text,p_package text,
 p_title text,p_list integer,p_input text,p_coupon text,p_method text,p_amount integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 o public.zio_orders;
 q jsonb;
 promo text:=nullif(upper(btrim(p_coupon)),'');
begin
 if p_kind not in ('dns','shop') or p_method not in ('wallet','free','qr') or p_method is null
    or p_amount is null or (p_method='free')<>(p_amount=0)
    then return jsonb_build_object('error','invalid_plan'); end if;
 -- Same lock order as Mod. Quote again after concurrent redemptions and debits commit.
 if promo is not null then perform pg_advisory_xact_lock(91832967); end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 select * into o from public.zio_orders where id=p_id;
 if found then
   if (o.user_id,o.kind,o.product,o.package,o.list_amount,o.customer_input,o.coupon_code,o.payment_method,o.amount)
     is distinct from (p_owner,p_kind,p_product,p_package,p_list,p_input,promo,p_method,p_amount)
     then return jsonb_build_object('error','conflict'); end if;
   return jsonb_build_object('created',false,'order',to_jsonb(o));
 end if;
 if (select count(*) from public.zio_orders where user_id=p_owner and created_at>now()-interval '1 minute')>=5
    then return jsonb_build_object('error','rate_limit'); end if;
 q:=public.zio_quote(p_owner,p_kind,p_product,p_list,promo);
 if q ? 'error' then return q; end if;
 if (q->>'amount')::integer is distinct from p_amount then return jsonb_build_object('error','price_changed'); end if;
 if p_method='wallet' then
    if (q->>'walletEnabled')::boolean is not true then return jsonb_build_object('error','wallet_disabled'); end if;
    if (q->>'balance')::bigint<p_amount then return jsonb_build_object('error','insufficient_balance'); end if;
 end if;
 insert into public.zio_orders(id,user_id,kind,product,package,title,list_amount,amount,discount_amount,
         coupon_code,customer_input,payment_method,state,paid_at)
 values (p_id,p_owner,p_kind,p_product,p_package,p_title,p_list,p_amount,p_list-p_amount,promo,p_input,p_method,
         case when p_method='qr' then 'unpaid' else 'queued' end,
         case when p_method<>'qr' then clock_timestamp() end)
 returning * into o;
 if p_method='wallet' then
    insert into public.zio_wallet_debits(order_code,user_id,amount) values(o.order_code,p_owner,o.amount);
 end if;
 return jsonb_build_object('created',true,'order',to_jsonb(o));
end $$;

revoke all on function public.zio_quote(uuid,text,text,integer,text),
 public.reserve_zio_order(uuid,uuid,text,text,text,text,integer,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.zio_quote(uuid,text,text,integer,text),
 public.reserve_zio_order(uuid,uuid,text,text,text,text,integer,text,text,text,integer) to service_role;
