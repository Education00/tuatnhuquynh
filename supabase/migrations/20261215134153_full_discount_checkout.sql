-- Only an exact 100% promotion bypasses the minimum charge. No QR or wallet
-- entry may be associated with a zero-value receipt.
alter table public.gold_coupons drop constraint gold_coupons_percent_check,
  add constraint gold_coupons_percent_check check(percent between 1 and 100);
alter table public.gold_plan_discounts drop constraint gold_plan_discounts_percent_check,
  add constraint gold_plan_discounts_percent_check check(percent between 0 and 100);

alter table public.gold_qr_orders
  drop constraint gold_order_snapshot_valid,
  drop constraint gold_qr_orders_check2,
  add constraint gold_order_snapshot_valid check (
    list_amount=case plan when 'gold-1' then 10000 when 'gold-3' then 25000 when 'gold-6' then 50000 when 'gold-12' then 85000 end
    and discount_amount>=0 and amount=list_amount-discount_amount and (amount=0 or amount>=2000)
    and (coupon_code is null or (coupon_code is not distinct from promo_requested and discount_amount>0))
  ),
  add constraint gold_settlement_valid check (
    case when amount=0 then paid_at is not null and wallet_paid_at is null and qr_claim_at is null
      and payment_link_id is null and transfer_details is null
    else paid_at is null or payment_link_id is not null end
  );
alter table public.locket_orders drop constraint mod_discount_valid,
  add constraint mod_discount_valid check (
    (coupon_code is null and discount_amount=0 and amount>0) or
    (coupon_code is not null and discount_amount>0 and (amount>=2000 or
      (amount=0 and discount_amount=public.mod_list_price(plan) and paid_at is not null
        and wallet_paid_at is null and qr_claim_at is null and payment_link_id is null
        and transfer_details is null and checkout_url is null)))
  );

create function public.shop_discount(p_base integer,p_percent integer) returns integer
language sql immutable strict security invoker set search_path='' as $$
  select case when p_percent=100 then p_base else least(p_base-2000,p_base*p_percent/100) end;
$$;
revoke all on function public.shop_discount(integer,integer) from public,anon,authenticated;
grant execute on function public.shop_discount(integer,integer) to service_role;

create or replace function public.gold_price_quote(p_plan text,p_coupon text default null) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare base integer; auto_saved integer:=0; code_saved integer:=0; saved integer; allow_discounts boolean;
 c public.gold_coupons; requested text:=nullif(upper(btrim(coalesce(p_coupon,''))),''); source text:='none';
begin
 base:=case p_plan when 'gold-1' then 10000 when 'gold-3' then 25000 when 'gold-6' then 50000 when 'gold-12' then 85000 end;
 if base is null then return jsonb_build_object('error','invalid_plan'); end if;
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

create or replace function public.mod_price_quote(p_plan text,p_coupon text,p_owner uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  base integer:=public.mod_list_price(p_plan);
  promo text:=nullif(upper(btrim(p_coupon)),'');
  saved integer:=0;
  c public.gold_coupons;
  cfg public.gold_qr_checkout_control;
begin
  if base is null then return jsonb_build_object('error','invalid_plan'); end if;
  select * into cfg from public.gold_qr_checkout_control where singleton;
  if promo is not null then
    select * into c from public.gold_coupons where code=promo and enabled and plan in ('mod',p_plan)
      and cfg.discounts_enabled and expires_at>clock_timestamp();
    if not found or public.gold_coupon_sales_usage(promo)>=c.max_uses then
      return jsonb_build_object('error','invalid_promo');
    end if;
    saved:=public.shop_discount(base,c.percent);
  end if;
  return jsonb_build_object('amount',base-saved,'discountAmount',saved,'promo',promo,
    'walletEnabled',cfg.wallet_enabled,'owner',p_owner,
    'balance',case when p_owner is not null then public.my_wallet_balance_for_service(p_owner) end);
end $$;

create or replace function public.reserve_gold_qr_order_v3(p_request uuid,p_plan text,p_coupon text,p_expected_amount integer,p_owner uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare q jsonb; o public.gold_qr_orders; cfg public.gold_qr_checkout_control;
 requested text:=nullif(upper(btrim(coalesce(p_coupon,''))),''); final integer;
begin
 if p_request is null then return jsonb_build_object('error','invalid_order'); end if;
 perform pg_advisory_xact_lock(91832967);
 select * into o from public.gold_qr_orders where request_id=p_request;
 if found then
   if o.user_id is distinct from p_owner or o.plan is distinct from p_plan or o.promo_requested is distinct from requested or
      (p_expected_amount is not null and o.amount is distinct from p_expected_amount)
    then return jsonb_build_object('error','order_conflict');
   end if;
   return jsonb_build_object('order',to_jsonb(o));
 end if;
 select * into cfg from public.gold_qr_checkout_control where singleton;
 if not coalesce(cfg.enabled,false) then return jsonb_build_object('error','gold_not_open'); end if;
 q:=public.gold_price_quote(p_plan,p_coupon);
 if q ? 'error' then return q; end if;
 final:=(q->>'amount')::integer;
 if (cfg.discounts_enabled or p_expected_amount is not null) and p_expected_amount is distinct from final
  then return jsonb_build_object('error','price_changed');
 end if;
 if (select count(*) from public.gold_qr_orders where created_at > now()-interval '1 minute')>=20
  then return jsonb_build_object('error','rate_limit');
 end if;
 insert into public.gold_qr_orders(request_id,plan,amount,list_amount,discount_amount,promo_requested,coupon_code,user_id,paid_at)
 values(p_request,p_plan,final,(q->>'baseAmount')::integer,(q->>'discountAmount')::integer,
        requested,case when q->>'applied'='coupon' then requested end,p_owner,case when final=0 then clock_timestamp() end) returning * into o;
 return jsonb_build_object('order',to_jsonb(o));
end $$;

create or replace function public.reserve_mod_order(p_request uuid,p_plan text,p_handle text,p_uid text,
  p_owner uuid,p_coupon text,p_expected integer,p_wallet boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  o public.locket_orders;
  promo text:=nullif(upper(btrim(p_coupon)),'');
  q jsonb;
  paid timestamptz;
begin
  if p_request is null or p_uid is null or p_handle is null or p_wallet is null or
     (p_wallet and (p_owner is null or p_expected=0)) then return jsonb_build_object('error','invalid_order'); end if;
  -- Same lock as Gold for the last use of a global coupon.
  perform pg_advisory_xact_lock(91832967);
  select * into o from public.locket_orders where request_id=p_request;
  if found then
    if row(o.user_id,o.plan,o.locket_handle,o.mod_uid,o.coupon_code,o.amount,o.wallet_paid_at is not null)
       is distinct from row(p_owner,p_plan,p_handle,p_uid,promo,p_expected,p_wallet)
    then return jsonb_build_object('error','order_conflict'); end if;
    return jsonb_build_object('order',to_jsonb(o));
  end if;
  if p_wallet then
    perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
    if exists(select 1 from public.gold_wallet_restrictions where user_id=p_owner and frozen)
    then return jsonb_build_object('error','wallet_frozen'); end if;
  end if;
  q:=public.mod_price_quote(p_plan,promo,p_owner);
  if q ? 'error' then return q; end if;
  if p_expected is distinct from (q->>'amount')::integer
    then return jsonb_build_object('error','price_changed'); end if;
  if p_wallet then
    if (q->>'walletEnabled')::boolean is not true then return jsonb_build_object('error','wallet_disabled'); end if;
    if (q->>'balance')::bigint<p_expected then return jsonb_build_object('error','insufficient'); end if;
    paid:=clock_timestamp();
  end if;
  insert into public.locket_orders(request_id,plan,locket_handle,mod_state,mod_uid,user_id,
    coupon_code,discount_amount,paid_at,wallet_paid_at,expires_at)
  values(p_request,p_plan,p_handle,'queued',p_uid,p_owner,promo,(q->>'discountAmount')::integer,
    case when p_expected=0 then clock_timestamp() else paid end,paid,
    case when promo is not null and not p_wallet and p_expected>0 then clock_timestamp()+interval '15 minutes' end)
  returning * into o;
  if p_wallet then
    insert into public.mod_wallet_debits(order_code,user_id,amount) values(o.order_code,p_owner,o.amount);
  end if;
  return jsonb_build_object('order',to_jsonb(o));
end $$;

create or replace function public.owner_admin_op(p_actor uuid, p_action text, p_data jsonb, p_session_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; previous public.owner_admin_audit;
 target uuid; req uuid; cents integer; pct integer; maxuse integer; state boolean;
 reason text; plan_name text; promo text; expiry timestamptz; credit uuid;
begin
 if not exists(select 1 from auth.users u
  join auth.sessions s on s.user_id=u.id and s.id=p_session_id
  where u.id=p_actor and (s.not_after is null or s.not_after>now()) and u.email_confirmed_at is not null
  and u.deleted_at is null and (u.banned_until is null or u.banned_until<now())
  and u.raw_app_meta_data @> '{"role":"admin","owner_console":true}'::jsonb)
 then return jsonb_build_object('error','forbidden'); end if;

 if p_action='admin_snapshot' then
  return jsonb_build_object(
   'capabilities',jsonb_build_object('write',true),
   'discountsEnabled',(select discounts_enabled from public.gold_qr_checkout_control where singleton),
   'orders',coalesce((select jsonb_agg(to_jsonb(q)) from (select order_code,plan,amount,created_at,paid_at,wallet_paid_at from public.gold_qr_orders order by created_at desc limit 30) q),'[]'::jsonb),
   'topups',coalesce((select jsonb_agg(to_jsonb(q)) from (select order_code,amount,created_at,paid_at from public.wallet_topups order by created_at desc limit 30) q),'[]'::jsonb),
   'audit',coalesce((select jsonb_agg(to_jsonb(q)) from (select action,created_at,detail from public.owner_admin_audit order by created_at desc limit 25) q),'[]'::jsonb)
  );
 elsif p_action='admin_users' then
  reason=lower(trim(coalesce(p_data->>'query','')));
  if length(reason) not between 2 and 254 then return jsonb_build_object('error','invalid_query'); end if;
  return jsonb_build_object('users',coalesce((select jsonb_agg(to_jsonb(q)) from (
   select u.id user_id,u.email,c.username,c.display_name,u.created_at,
    (u.email_confirmed_at is not null) email_confirmed,
    coalesce(w.frozen,false) wallet_frozen,public.my_wallet_balance_for_service(u.id) balance
   from auth.users u left join public.customer_accounts c on c.user_id=u.id
   left join public.gold_wallet_restrictions w on w.user_id=u.id
   where u.deleted_at is null and (lower(u.email)=reason or lower(c.username)=ltrim(reason,'@'))
   limit 10
  ) q),'[]'::jsonb));
 elsif p_action='admin_pricing' then
  return jsonb_build_object('enabled',(select discounts_enabled from public.gold_qr_checkout_control where singleton),
   'rules',coalesce((select jsonb_agg(to_jsonb(r) order by r.plan) from public.gold_plan_discounts r),'[]'::jsonb),
   'coupons',coalesce((select jsonb_agg(to_jsonb(c)) from (select code,percent,plan,enabled,max_uses,expires_at,created_at,public.gold_coupon_sales_usage(code) as used from public.gold_coupons order by created_at desc limit 100) c),'[]'::jsonb));
 end if;

 if p_action in ('admin_credit','admin_wallet_state') then
  if coalesce(p_data->>'userId','') !~ '^[a-fA-F0-9-]{36}$'
     or coalesce(p_data->>'requestId','') !~ '^[a-fA-F0-9-]{36}$' then return jsonb_build_object('error','invalid_request'); end if;
  target=(p_data->>'userId')::uuid; req=(p_data->>'requestId')::uuid; reason=trim(coalesce(p_data->>'reason',''));
  if length(reason) not between 5 and 240 then return jsonb_build_object('error','invalid_reason'); end if;
  if not exists(select 1 from auth.users where id=target and email_confirmed_at is not null and deleted_at is null)
   then return jsonb_build_object('error','user_not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended(target::text,0));
  select * into previous from public.owner_admin_audit where request_id=req;
  if found then
   if previous.actor_id=p_actor and previous.action=p_action and previous.payload=p_data then return previous.detail; end if;
   return jsonb_build_object('error','request_conflict');
  end if;
  if p_action='admin_credit' then
   if coalesce(p_data->>'amount','') !~ '^[0-9]{1,8}$' then return jsonb_build_object('error','invalid_amount'); end if;
   cents=(p_data->>'amount')::int;
   if cents not between 1 and 10000000 then return jsonb_build_object('error','invalid_amount'); end if;
   insert into public.gold_wallet_admin_credits(user_id,actor_id,request_id,amount,reason)
    values(target,p_actor,req,cents,reason) returning id into credit;
   result=jsonb_build_object('creditId',credit,'amount',cents,'balance',public.my_wallet_balance_for_service(target));
  else
   if jsonb_typeof(p_data->'frozen') is distinct from 'boolean' then return jsonb_build_object('error','invalid_request'); end if;
   state=(p_data->>'frozen')::bool;
   insert into public.gold_wallet_restrictions(user_id,frozen) values(target,state)
   on conflict(user_id) do update set frozen=excluded.frozen,updated_at=now();
   result=jsonb_build_object('frozen',state);
  end if;
 elsif p_action='admin_set_discount' then
  plan_name=p_data->>'plan';
  if plan_name is null or plan_name not in ('gold-1','gold-3','gold-6','gold-12')
    or coalesce(p_data->>'percent','') !~ '^[0-9]{1,3}$'
    or jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then return jsonb_build_object('error','invalid_rule'); end if;
  pct=(p_data->>'percent')::int;state=(p_data->>'enabled')::bool;
  if pct>100 then return jsonb_build_object('error','invalid_rule'); end if;
  insert into public.gold_plan_discounts(plan,percent,enabled) values(plan_name,pct,state)
  on conflict(plan) do update set percent=excluded.percent,enabled=excluded.enabled,updated_at=now();
  result=jsonb_build_object('plan',plan_name,'percent',pct,'enabled',state);
 elsif p_action='admin_save_coupon' then
  promo=upper(trim(coalesce(p_data->>'code','')));plan_name=nullif(p_data->>'plan','');
  if promo !~ '^[A-Z0-9][A-Z0-9_-]{2,31}$' or (plan_name is not null and plan_name not in ('gold-1','gold-3','gold-6','gold-12','mod','month','quarter','halfYear','year','lifetime'))
   or coalesce(p_data->>'percent','') !~ '^[0-9]{1,3}$' or coalesce(p_data->>'maxUses','') !~ '^[0-9]{1,5}$'
   or coalesce(p_data->>'expiresAt','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T' then return jsonb_build_object('error','invalid_coupon'); end if;
  pct=(p_data->>'percent')::int;maxuse=(p_data->>'maxUses')::int;expiry=(p_data->>'expiresAt')::timestamptz;
  if pct not between 1 and 100 or maxuse not between 1 and 10000 or expiry<=now() or expiry>now()+interval '2 years'
   then return jsonb_build_object('error','invalid_coupon'); end if;
  insert into public.gold_coupons(code,percent,plan,max_uses,expires_at) values(promo,pct,plan_name,maxuse,expiry)
   on conflict(code) do nothing;
  if not found then return jsonb_build_object('error','duplicate_coupon'); end if;
  result=jsonb_build_object('code',promo);
 elsif p_action='admin_deactivate_coupon' then
  promo=upper(trim(coalesce(p_data->>'code','')));
  update public.gold_coupons set enabled=false where code=promo and enabled;
  if not found then return jsonb_build_object('error','coupon_inactive'); end if;
  result=jsonb_build_object('code',promo,'enabled',false);
 else return jsonb_build_object('error','unknown_action');
 end if;
 insert into public.owner_admin_audit(actor_id,action,request_id,payload,detail)
  values(p_actor,p_action,req,p_data,result);
 return result;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
 return jsonb_build_object('error','invalid_request');
end;
$$;
