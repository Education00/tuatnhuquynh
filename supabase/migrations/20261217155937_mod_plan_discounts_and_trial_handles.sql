-- Use the same rule table and service-only RPCs as Gold. Existing receipts
-- keep their original totals. A losing coupon is never counted as redeemed.
alter table public.gold_plan_discounts drop constraint gold_plan_discounts_plan_check,
  add constraint gold_plan_discounts_plan_check check (plan in
    ('gold-1','gold-3','gold-6','gold-12','month','quarter','halfYear','year','lifetime'));

alter table public.mod_trials add column locket_handle text
  check (locket_handle ~ '^[A-Za-z0-9._-]{1,64}$');

alter table public.locket_orders
  add column plan_discount_percent smallint check (plan_discount_percent between 1 and 100),
  add column promo_requested text check (promo_requested ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
  drop constraint mod_discount_valid,
  add constraint mod_discount_valid check (
    (coupon_code is null and plan_discount_percent is null and discount_amount=0 and amount>0) or
    (discount_amount>0 and (
      (coupon_code is not null and plan_discount_percent is null) or
      (coupon_code is null and plan_discount_percent is not null and
        discount_amount=public.shop_discount(public.mod_list_price(plan),plan_discount_percent))
    ) and (amount>=2000 or
      (amount=0 and discount_amount=public.mod_list_price(plan) and paid_at is not null
        and wallet_paid_at is null and qr_claim_at is null and payment_link_id is null
        and transfer_details is null and checkout_url is null)))
  );

create or replace function public.set_locket_order_terms() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if row(new.plan,new.amount,new.discount_amount,new.coupon_code,new.wallet_paid_at,new.plan_discount_percent,new.promo_requested) is distinct from
       row(old.plan,old.amount,old.discount_amount,old.coupon_code,old.wallet_paid_at,old.plan_discount_percent,old.promo_requested)
    then raise exception 'mod_order_terms_immutable'; end if;
    return new;
  end if;
  new.amount := public.mod_list_price(new.plan)-new.discount_amount;
  update public.locket_transfer_counter set last_number=last_number+1 where singleton=true
    returning last_number into strict new.transfer_number;
  return new;
end $$;

create or replace function public.mod_price_quote(p_plan text,p_coupon text,p_owner uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  base integer:=public.mod_list_price(p_plan);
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
  return jsonb_build_object('applied',source,'planDiscountAmount',plan_saved,
    'planPercent',case when source='plan' then rate end,'amount',base-saved,'discountAmount',saved,'promo',promo,
    'walletEnabled',cfg.wallet_enabled,'owner',p_owner,
    'balance',case when p_owner is not null then public.my_wallet_balance_for_service(p_owner) end);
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
    if row(o.user_id,o.plan,o.locket_handle,o.mod_uid,coalesce(o.promo_requested,o.coupon_code),o.amount,o.wallet_paid_at is not null)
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
    promo_requested,coupon_code,plan_discount_percent,discount_amount,paid_at,wallet_paid_at,expires_at)
  values(p_request,p_plan,p_handle,'queued',p_uid,p_owner,promo,
    case when q->>'applied'='coupon' then promo end,(q->>'planPercent')::integer,(q->>'discountAmount')::integer,
    case when p_expected=0 then clock_timestamp() else paid end,paid,
    case when q->>'applied'='coupon' and not p_wallet and p_expected>0 then clock_timestamp()+interval '15 minutes' end)
  returning * into o;
  if p_wallet then
    insert into public.mod_wallet_debits(order_code,user_id,amount) values(o.order_code,p_owner,o.amount);
  end if;
  return jsonb_build_object('order',to_jsonb(o));
end $$;

-- Only the session-checked overload changes. Keep existing grants and write checks.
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
   'userCount',(select count(*) from auth.users where deleted_at is null),
   'capabilities',jsonb_build_object('write',true),
   'discountsEnabled',(select discounts_enabled from public.gold_qr_checkout_control where singleton),
   'orders',coalesce((select jsonb_agg(to_jsonb(q)) from (select order_code,plan,amount,created_at,paid_at,wallet_paid_at from public.gold_qr_orders order by created_at desc limit 30) q),'[]'::jsonb),
   'modOrders',coalesce((select jsonb_agg(q order by q.created_at desc,q.order_code desc) from (
     select order_code,plan,amount,created_at,paid_at,wallet_paid_at,locket_handle
     from public.locket_orders order by created_at desc,order_code desc limit 30
   ) q),'[]'::jsonb),
   -- Trials have no payment order code. Use a stable display reference, never a receipt token.
   'trials',coalesce((select jsonb_agg(q order by q.created_at desc,q.order_code) from (
     select 'TR-' || upper(left(encode(sha256(convert_to(t.uid,'UTF8')),'hex'),12)) as order_code,
       'trial' as plan,0 as amount,t.created_at,t.locket_handle,
       coalesce('@' || nullif(c.username,''),u.email) as ha_account,
       not t.recovery_pending and t.links is not null as issued,
       coalesce(t.expires_at,t.created_at + interval '72 hours') as expires_at
     from public.mod_trials t
     left join auth.users u on u.id=coalesce(t.receipt_account_id,t.owner_id) and u.deleted_at is null
     left join public.customer_accounts c on c.user_id=u.id
     order by t.created_at desc,t.uid limit 30
   ) q),'[]'::jsonb),
   'topups',coalesce((select jsonb_agg(to_jsonb(q)) from (select order_code,amount,created_at,paid_at from public.wallet_topups order by created_at desc limit 30) q),'[]'::jsonb),
   'audit',coalesce((select jsonb_agg(to_jsonb(q)) from (select action,created_at,detail from public.owner_admin_audit order by created_at desc limit 25) q),'[]'::jsonb)
  );
 elsif p_action='admin_users' then
  reason := lower(trim(coalesce(p_data->>'query','')));
  if length(reason)>254 or coalesce(p_data->>'page','0') !~ '^[0-9]{1,7}$' then
    return jsonb_build_object('error','invalid_query');
  end if;
  -- Filter and page the directory before computing wallet balances.
  with matches as materialized (
    select u.id as user_id,u.email,c.username,c.display_name,u.created_at,
      u.email_confirmed_at is not null as email_confirmed
    from auth.users u left join public.customer_accounts c on c.user_id=u.id
    where u.deleted_at is null and (
      reason='' or strpos(lower(u.email),reason)>0 or strpos(lower(c.display_name),reason)>0
      or strpos(lower(c.username),nullif(ltrim(reason,'@'),''))>0)
  ), batch as (
    select * from matches order by created_at desc nulls last,user_id
    limit 20 offset (coalesce(p_data->>'page','0')::integer * 20)
  )
  select jsonb_build_object(
    'total',(select count(*) from matches),
    'users',coalesce(jsonb_agg(to_jsonb(b) || jsonb_build_object(
      'wallet_frozen',coalesce(w.frozen,false),'balance',public.my_wallet_balance_for_service(b.user_id))
      order by b.created_at desc nulls last,b.user_id),'[]'::jsonb)
  ) into result
  from batch b left join public.gold_wallet_restrictions w on w.user_id=b.user_id;
  return result;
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
  if plan_name is null or plan_name not in ('gold-1','gold-3','gold-6','gold-12','month','quarter','halfYear','year','lifetime')
    or coalesce(p_data->>'percent','') !~ '^[0-9]{1,3}$'
    or jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then return jsonb_build_object('error','invalid_rule'); end if;
  pct=(p_data->>'percent')::int;state=(p_data->>'enabled')::bool;
  if pct>100 or (state and pct=0) then return jsonb_build_object('error','invalid_rule'); end if;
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
