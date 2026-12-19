set local lock_timeout='2s';
-- Retail list-price overrides only. Existing orders keep their settled terms.
create table public.shop_retail_prices (
  key text primary key check (key ~ '^(gold:gold-(1|2|3|6|12)|mod:(month|quarter|halfYear|year|lifetime)|dns:[a-z0-9_-]{1,40}:[A-Za-z0-9_-]{1,40}|shop:[A-Za-z0-9_-]{1,100})$'),
  amount integer not null check (amount between 2000 and 100000000),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.shop_retail_prices enable row level security;
revoke all on public.shop_retail_prices from public, anon, authenticated, service_role;
grant select on public.shop_retail_prices to service_role;

create table public.shop_retail_price_control (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into public.shop_retail_price_control(singleton) values(true);
alter table public.shop_retail_price_control enable row level security;
revoke all on public.shop_retail_price_control from public, anon, authenticated, service_role;
grant select on public.shop_retail_price_control to service_role;


create function public.owner_set_retail_price(p_actor uuid,p_session uuid,p_key text,
 p_amount integer,p_base integer,p_expected timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare gate jsonb; prior public.shop_retail_prices; saved public.shop_retail_prices;
begin
  gate:=public.owner_admin_op(p_actor,'admin_snapshot','{}'::jsonb,p_session);
  if (gate#>>'{capabilities,write}') is distinct from 'true' then
    return jsonb_build_object('error','forbidden');
  end if;
  if p_key is null or p_key !~ '^(gold:gold-(1|2|3|6|12)|mod:(month|quarter|halfYear|year|lifetime)|dns:[a-z0-9_-]{1,40}:[A-Za-z0-9_-]{1,40}|shop:[A-Za-z0-9_-]{1,100})$'
    or p_amount is null or p_amount not between 2000 and 100000000
    or p_base is null or p_base not between 2000 and 100000000
    then return jsonb_build_object('error','invalid_price'); end if;
  perform pg_advisory_xact_lock(91832967);
  if not coalesce((select enabled from public.shop_retail_price_control where singleton),false) then
    return jsonb_build_object('error','pricing_unavailable');
  end if;
  select * into prior from public.shop_retail_prices where key=p_key;
  if prior.updated_at is distinct from p_expected then
    return jsonb_build_object('error','price_conflict');
  end if;
  if coalesce(prior.amount,p_base)=p_amount then
    return jsonb_build_object('amount',p_amount,'updatedAt',prior.updated_at);
  end if;
  insert into public.shop_retail_prices(key,amount) values(p_key,p_amount)
    on conflict(key) do update set amount=excluded.amount,updated_at=greatest(clock_timestamp(),shop_retail_prices.updated_at+interval '1 microsecond')
    returning * into saved;
  insert into public.owner_admin_audit(actor_id,action,payload,detail)
    values(p_actor,'admin_set_price',jsonb_build_object('key',p_key),
      jsonb_build_object('key',p_key,'before',coalesce(prior.amount,p_base),'after',saved.amount));
  return jsonb_build_object('amount',saved.amount,'updatedAt',saved.updated_at);
end $$;
revoke all on function public.owner_set_retail_price(uuid,uuid,text,integer,integer,timestamptz)
 from public,anon,authenticated;
grant execute on function public.owner_set_retail_price(uuid,uuid,text,integer,integer,timestamptz) to service_role;

-- Multiply up to the existing VIP price ceiling without int4 overflow.
create or replace function public.shop_discount(p_base integer,p_percent integer) returns integer
language sql immutable strict security invoker set search_path='' as $$
  select case when p_percent=100 then p_base else least(p_base-2000,p_base::bigint*p_percent/100)::integer end;
$$;

alter table public.gold_qr_orders drop constraint gold_order_snapshot_valid,
 add constraint gold_order_snapshot_valid check (
   list_amount is not null and list_amount between 2000 and 100000000
   and discount_amount>=0 and amount=list_amount-discount_amount and (amount=0 or amount>=2000)
   and (coupon_code is null or (coupon_code is not distinct from promo_requested and discount_amount>0))
 );

-- Historical Mod orders already encode list price as amount + discount.
-- Leave their rows untouched; new rows explicitly store the original quoted list price.
alter table public.locket_orders add column retail_list_amount integer
 check (retail_list_amount is null or (retail_list_amount between 2000 and 100000000 and amount=retail_list_amount-discount_amount)),
 drop constraint mod_discount_valid,
 add constraint mod_discount_valid check (
   (coupon_code is null and plan_discount_percent is null and discount_amount=0 and amount>0) or
   (discount_amount>0 and (
     (coupon_code is not null and plan_discount_percent is null) or
     (coupon_code is null and plan_discount_percent is not null and
        discount_amount=public.shop_discount(coalesce(retail_list_amount,amount+discount_amount),plan_discount_percent))
   ) and (amount>=2000 or
     (amount=0 and discount_amount=coalesce(retail_list_amount,amount+discount_amount) and paid_at is not null
      and wallet_paid_at is null and qr_claim_at is null and payment_link_id is null
      and transfer_details is null and checkout_url is null)))
 );

create or replace function public.gold_price_quote(p_plan text,p_coupon text default null) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare base integer; auto_saved integer:=0; code_saved integer:=0; saved integer; allow_discounts boolean;
 c public.gold_coupons; requested text:=nullif(upper(btrim(coalesce(p_coupon,''))),''); source text:='none';
begin
 base:=case p_plan when 'gold-1' then 10000 when 'gold-2' then 20000 when 'gold-3' then 30000 when 'gold-6' then 50000 when 'gold-12' then 90000 end;
 if base is null then return jsonb_build_object('error','invalid_plan'); end if;
 base:=coalesce((select amount from public.shop_retail_prices where key='gold:'||p_plan),base);
 select discounts_enabled into allow_discounts from public.gold_qr_checkout_control where singleton;
 if allow_discounts then
   select public.shop_discount(base,coalesce((select percent from public.gold_plan_discounts where plan=p_plan and enabled),0)) into auto_saved;
   if requested is not null then
     if requested !~ '^[A-Z0-9][A-Z0-9_-]{2,31}$' then return jsonb_build_object('error','invalid_promo'); end if;
     select * into c from public.gold_coupons where code=requested and enabled and (plan is null or plan=p_plan) and expires_at>statement_timestamp();
     if not found then return jsonb_build_object('error','invalid_promo'); end if;
     if public.gold_coupon_sales_usage(requested)>=c.max_uses
      then return jsonb_build_object('error','invalid_promo');
     end if;
     code_saved:=public.shop_discount(base,c.percent);
   end if;
 elsif requested is not null then return jsonb_build_object('error','invalid_promo');
 end if;
 if code_saved>auto_saved then source:='coupon'; elsif auto_saved>0 then source:='plan'; end if;
 saved:=greatest(auto_saved,code_saved);
 return jsonb_build_object('plan',p_plan,'baseAmount',base,'discountAmount',saved,'amount',base-saved,'promo',requested,'applied',source);
end $$;

create or replace function public.set_locket_order_terms() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if row(new.plan,new.amount,new.discount_amount,new.coupon_code,new.wallet_paid_at,new.plan_discount_percent,new.promo_requested,new.retail_list_amount) is distinct from
       row(old.plan,old.amount,old.discount_amount,old.coupon_code,old.wallet_paid_at,old.plan_discount_percent,old.promo_requested,old.retail_list_amount)
    then raise exception 'mod_order_terms_immutable'; end if;
    return new;
  end if;
  new.retail_list_amount := coalesce((select amount from public.shop_retail_prices where key='mod:'||new.plan),public.mod_list_price(new.plan));
  new.amount := new.retail_list_amount-new.discount_amount;
  update public.locket_transfer_counter set last_number=last_number+1 where singleton=true
    returning last_number into strict new.transfer_number;
  return new;
end $$;

create or replace function public.mod_price_quote(p_plan text,p_coupon text,p_owner uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  base integer:=coalesce((select amount from public.shop_retail_prices where key='mod:'||p_plan),public.mod_list_price(p_plan));
  promo text:=nullif(upper(btrim(p_coupon)),'');
  saved integer:=0;
  plan_saved integer:=0;
  rate integer;
  source text:='none';
  c public.gold_coupons;
  cfg public.gold_qr_checkout_control;
begin
  if base is null then return jsonb_build_object('error','invalid_plan'); end if;
  select * into cfg from public.gold_qr_checkout_control where singleton;
  if cfg.discounts_enabled then
    select percent into rate from public.gold_plan_discounts where plan=p_plan and enabled and percent>0;
    plan_saved:=coalesce(public.shop_discount(base,rate),0);
  end if;
  if promo is not null then
    select * into c from public.gold_coupons where code=promo and enabled and plan in ('mod',p_plan)
      and cfg.discounts_enabled and expires_at>clock_timestamp();
    if not found or public.gold_coupon_sales_usage(promo)>=c.max_uses then
      return jsonb_build_object('error','invalid_promo');
    end if;
    saved:=public.shop_discount(base,c.percent);
  end if;
  if saved>plan_saved then source:='coupon';
  elsif plan_saved>0 then source:='plan'; end if;
  saved:=greatest(saved,plan_saved);
  return jsonb_build_object('baseAmount',base,'applied',source,'planDiscountAmount',plan_saved,
    'planPercent',case when source='plan' then rate end,'amount',base-saved,'discountAmount',saved,'promo',promo,
    'walletEnabled',cfg.wallet_enabled,'owner',p_owner,
    'balance',case when p_owner is not null then public.my_wallet_balance_for_service(p_owner) end);
end $$;

create or replace function public.reserve_zio_order(p_owner uuid,p_id uuid,p_kind text,p_product text,p_package text,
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
 perform pg_advisory_xact_lock(91832967);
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
 if p_list is distinct from coalesce((select amount from public.shop_retail_prices
   where key=case when p_kind='dns' then 'dns:'||p_product||':'||p_package else 'shop:'||p_product end),p_list)
   then return jsonb_build_object('error','price_changed'); end if;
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
