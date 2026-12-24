-- Transparent first-month batch fulfillment mode for Gold and Mod plans.
-- Flip first_month_only to false to immediately resume full-duration activation.
create table public.fulfillment_batch_control (
  provider text primary key check (provider in ('gold', 'mod')),
  first_month_only boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.fulfillment_batch_control enable row level security;
revoke all on public.fulfillment_batch_control from public, anon, authenticated, service_role;
grant select on public.fulfillment_batch_control to anon, authenticated, service_role;
create policy fulfillment_batch_read on public.fulfillment_batch_control
  for select to anon, authenticated using (true);

insert into public.fulfillment_batch_control (provider, first_month_only) values
  ('gold', true),
  ('mod', true);

create function public.fulfillment_batch_flag(p_provider text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select first_month_only from public.fulfillment_batch_control where provider = p_provider), false);
$$;
revoke all on function public.fulfillment_batch_flag(text) from public, anon, authenticated;
grant execute on function public.fulfillment_batch_flag(text) to service_role;

alter table public.zio_orders
  add column granted_months integer check (granted_months is null or granted_months >= 1);

alter table public.locket_orders
  add column granted_months integer check (granted_months is null or granted_months >= 1);

-- Separate marks table so terminal order triggers on zio_orders/locket_orders stay immutable.
create table public.order_renewal_marks (
  kind text not null check (kind in ('gold', 'mod')),
  order_code bigint not null,
  note text,
  completed_at timestamptz not null default clock_timestamp(),
  primary key (kind, order_code)
);
alter table public.order_renewal_marks enable row level security;
revoke all on public.order_renewal_marks from public, anon, authenticated, service_role;
grant select on public.order_renewal_marks to service_role;

create or replace function public.my_order_history(before_code bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base_orders as (
    select
      o.order_code, o.plan, o.amount, o.created_at, o.expires_at, o.paid_at,
      o.checkout_token, o.stars, m.locket_handle, m.mod_state, z.state as zio_state,
      m.mod_links->>'dns_install_url' as dns_install_url,
      m.mod_links->>'dns_guide_url' as dns_guide_url,
      null::uuid as zio_id,
      null::text as zio_kind,
      null::text as zio_title,
      null::text as zio_method,
      0 as zio_discount,
      null::jsonb as shop_items,
      coalesce(m.granted_months, z.granted_months) as granted_months
    from public.my_orders(before_code) o
    left join public.zio_orders z on z.kind='gold' and z.order_code=o.order_code
      and z.user_id=(select auth.uid()) and o.plan=z.product
    left join public.locket_orders m on m.order_code = o.order_code
      and m.checkout_token = o.checkout_token and m.user_id = (select auth.uid())
      and m.paid_at is not null and m.mod_state in ('ready','refunded')
  ), zio_items as (
    select
      z.order_code,
      'zio-' || z.kind as plan,
      z.amount,
      z.created_at,
      case when z.state = 'unpaid' then z.created_at + interval '15 minutes' else null end as expires_at,
      z.paid_at,
      null::uuid as checkout_token,
      null::smallint as stars,
      null::text as locket_handle,
      null::text as mod_state,
      z.state as zio_state,
      case when z.state = 'ready' and z.kind = 'dns' then z.delivery->>'safariQuickInstall' else null end as dns_install_url,
      case when z.state = 'ready' and z.kind = 'dns' then z.delivery->>'dohUrl' else null end as dns_guide_url,
      z.id as zio_id,
      z.kind as zio_kind,
      z.title as zio_title,
      z.payment_method as zio_method,
      coalesce(z.discount_amount, 0) as zio_discount,
      case when z.state = 'ready' and z.kind = 'shop' then z.delivery->'items' else null end as shop_items,
      null::integer as granted_months
    from public.zio_orders z
    where z.kind in ('dns', 'shop')
      and z.user_id = (select auth.uid())
      and (before_code is null or z.order_code < before_code)
    order by z.order_code desc
    limit 21
  ), orders as (
    select * from (
      select * from base_orders
      union all
      select * from zio_items
    ) merged
    order by order_code desc
    limit 21
  ), trials as (
    select
      'trial' as plan,
      t.created_at,
      coalesce(t.expires_at, t.created_at + interval '72 hours') as expires_at,
      case when coalesce(t.expires_at, t.created_at + interval '72 hours') > now()
           then t.links->>'dns_install_url' else null end as dns_install_url,
      case when coalesce(t.expires_at, t.created_at + interval '72 hours') > now()
           then t.links->>'dns_guide_url' else null end as dns_guide_url
    from public.mod_trials t
    where before_code is null
      and not t.recovery_pending
      and t.links is not null
      and (t.receipt_account_id = (select auth.uid()) or t.owner_id = (select auth.uid()))
    order by t.created_at desc
  )
  select jsonb_build_object(
    'orders', coalesce((select jsonb_agg(o order by o.order_code desc) from orders o), '[]'::jsonb),
    'trials', coalesce((select jsonb_agg(t order by t.created_at desc) from trials t), '[]'::jsonb)
  );
$$;

CREATE OR REPLACE FUNCTION public.owner_admin_op(p_actor uuid, p_action text, p_data jsonb, p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   'orders',coalesce((select jsonb_agg(to_jsonb(q)) from (
     select o.order_code,o.plan,o.amount,o.created_at,o.paid_at,o.wallet_paid_at,
       c.username as locket_handle,z.state as zio_state,z.granted_months,
       exists(select from public.order_renewal_marks rm where rm.kind='gold' and rm.order_code=o.order_code) as renewal_done
     from public.gold_qr_orders o
     left join public.gold_account_connections c on c.id=o.gold_connection_id
     left join public.zio_orders z on z.gold_id=o.request_id
     order by o.created_at desc limit 30
   ) q),'[]'::jsonb),
   'modOrders',coalesce((select jsonb_agg(q order by q.created_at desc,q.order_code desc) from (
     select m.order_code,m.plan,m.amount,m.created_at,m.paid_at,m.wallet_paid_at,m.locket_handle,m.mod_state,m.granted_months,
       exists(select from public.order_renewal_marks rm where rm.kind='mod' and rm.order_code=m.order_code) as renewal_done
     from public.locket_orders m order by m.created_at desc,m.order_code desc limit 30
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
  if plan_name is null or plan_name not in ('gold-1','gold-2','gold-3','gold-6','gold-12','month','quarter','halfYear','year','lifetime')
    or coalesce(p_data->>'percent','') !~ '^[0-9]{1,3}$'
    or jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then return jsonb_build_object('error','invalid_rule'); end if;
  pct=(p_data->>'percent')::int;state=(p_data->>'enabled')::bool;
  if pct>100 or (state and pct=0) then return jsonb_build_object('error','invalid_rule'); end if;
  insert into public.gold_plan_discounts(plan,percent,enabled) values(plan_name,pct,state)
  on conflict(plan) do update set percent=excluded.percent,enabled=excluded.enabled,updated_at=now();
  result=jsonb_build_object('plan',plan_name,'percent',pct,'enabled',state);
 elsif p_action='admin_save_coupon' then
  promo=upper(trim(coalesce(p_data->>'code','')));plan_name=nullif(p_data->>'plan','');
  if promo !~ '^[A-Z0-9][A-Z0-9_-]{2,31}$' or (plan_name is not null and plan_name not in ('gold-1','gold-2','gold-3','gold-6','gold-12','mod','month','quarter','halfYear','year','lifetime','zio','zio-shop','zio-all','zio-50in1','zio-spotify','zio-youtube','zio-duolingo','zio-soundcloud','zio-picsart','zio-camscanner','zio-wink','zio-meitu','zio-hypic','zio-faceu'))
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
$function$;
