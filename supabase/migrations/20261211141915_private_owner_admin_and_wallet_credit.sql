alter table public.gold_qr_checkout_control add column discounts_enabled boolean not null default false;

create table public.gold_plan_discounts (
 plan text primary key check(plan in ('gold-1','gold-3','gold-6','gold-12')),
 percent integer not null check(percent between 0 and 90),
 enabled boolean not null default false,
 updated_at timestamptz not null default now()
);
create table public.gold_coupons (
 code text primary key check(code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
 percent integer not null check(percent between 1 and 90),
 plan text check(plan in ('gold-1','gold-3','gold-6','gold-12')),
 enabled boolean not null default true,
 max_uses integer not null check(max_uses between 1 and 10000),
 expires_at timestamptz not null,
 created_at timestamptz not null default now()
);
create table public.owner_admin_audit (
 id uuid primary key default gen_random_uuid(),
 actor_id uuid not null references auth.users(id),
 action text not null,
 request_id uuid unique,
 payload jsonb not null,
 detail jsonb not null,
 created_at timestamptz not null default now()
);
create index owner_admin_audit_recent on public.owner_admin_audit(created_at desc);
create table public.gold_wallet_admin_credits (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id),
 actor_id uuid not null references auth.users(id),
 request_id uuid not null unique,
 amount integer not null check(amount between 1 and 10000000),
 reason text not null check(length(reason) between 5 and 240),
 created_at timestamptz not null default now()
);
create index gold_wallet_admin_credits_owner on public.gold_wallet_admin_credits(user_id,created_at desc);
create table public.gold_wallet_restrictions (
 user_id uuid primary key references auth.users(id),
 frozen boolean not null,
 updated_at timestamptz not null default now()
);
alter table public.gold_plan_discounts enable row level security;
alter table public.gold_coupons enable row level security;
alter table public.owner_admin_audit enable row level security;
alter table public.gold_wallet_admin_credits enable row level security;
alter table public.gold_wallet_restrictions enable row level security;
revoke all on public.gold_plan_discounts,public.gold_coupons,public.owner_admin_audit,public.gold_wallet_admin_credits,public.gold_wallet_restrictions from public,anon,authenticated,service_role;
grant select on public.gold_plan_discounts,public.gold_coupons,public.gold_wallet_admin_credits,public.gold_wallet_restrictions to service_role;
grant select(id,user_id,amount,created_at) on public.gold_wallet_admin_credits to authenticated;
create policy gold_credit_owner on public.gold_wallet_admin_credits for select to authenticated using(user_id=(select auth.uid()));

create or replace function public.my_wallet_balance() returns bigint
language sql stable security invoker set search_path='' as $$
  select coalesce((select sum(amount) from public.wallet_topups where user_id=(select auth.uid()) and paid_at is not null),0)
   + coalesce((select sum(amount) from public.gold_wallet_admin_credits where user_id=(select auth.uid())),0)
   - coalesce((select sum(amount) from public.gold_wallet_debits where user_id=(select auth.uid())),0);
$$;
create or replace function public.my_wallet_balance_for_service(p_owner uuid) returns bigint
language sql stable security invoker set search_path='' as $$
  select coalesce((select sum(amount) from public.wallet_topups where user_id=p_owner and paid_at is not null),0)
   + coalesce((select sum(amount) from public.gold_wallet_admin_credits where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.gold_wallet_debits where user_id=p_owner),0);
$$;

create function public.gold_coupon_sales_usage(p_code text) returns bigint
language sql stable security invoker set search_path='' as $$ select 0::bigint $$;
revoke all on function public.gold_coupon_sales_usage(text) from public,anon,authenticated;
grant execute on function public.gold_coupon_sales_usage(text) to service_role;

create function public.owner_admin_op(p_actor uuid, p_action text, p_data jsonb, p_stepup boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; previous public.owner_admin_audit;
 target uuid; req uuid; cents integer; pct integer; maxuse integer; state boolean;
 reason text; plan_name text; promo text; expiry timestamptz; credit uuid;
begin
 if not exists(select 1 from auth.users u where u.id=p_actor and u.email_confirmed_at is not null
  and u.deleted_at is null and (u.banned_until is null or u.banned_until<now())
  and u.raw_app_meta_data @> '{"role":"admin","owner_console":true}'::jsonb)
 then return jsonb_build_object('error','forbidden'); end if;

 if p_action='admin_snapshot' then
  return jsonb_build_object(
   'capabilities',jsonb_build_object('write',p_stepup is true),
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

 if p_stepup is distinct from true then return jsonb_build_object('error','mfa_required'); end if;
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
    or coalesce(p_data->>'percent','') !~ '^[0-9]{1,2}$'
    or jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then return jsonb_build_object('error','invalid_rule'); end if;
  pct=(p_data->>'percent')::int;state=(p_data->>'enabled')::bool;
  if pct>90 then return jsonb_build_object('error','invalid_rule'); end if;
  insert into public.gold_plan_discounts(plan,percent,enabled) values(plan_name,pct,state)
  on conflict(plan) do update set percent=excluded.percent,enabled=excluded.enabled,updated_at=now();
  result=jsonb_build_object('plan',plan_name,'percent',pct,'enabled',state);
 elsif p_action='admin_save_coupon' then
  promo=upper(trim(coalesce(p_data->>'code','')));plan_name=nullif(p_data->>'plan','');
  if promo !~ '^[A-Z0-9][A-Z0-9_-]{2,31}$' or (plan_name is not null and plan_name not in ('gold-1','gold-3','gold-6','gold-12'))
   or coalesce(p_data->>'percent','') !~ '^[0-9]{1,2}$' or coalesce(p_data->>'maxUses','') !~ '^[0-9]{1,5}$'
   or coalesce(p_data->>'expiresAt','') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T' then return jsonb_build_object('error','invalid_coupon'); end if;
  pct=(p_data->>'percent')::int;maxuse=(p_data->>'maxUses')::int;expiry=(p_data->>'expiresAt')::timestamptz;
  if pct not between 1 and 90 or maxuse not between 1 and 10000 or expiry<=now() or expiry>now()+interval '2 years'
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
revoke all on function public.owner_admin_op(uuid,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.owner_admin_op(uuid,text,jsonb,boolean) to service_role;

create or replace function public.pay_gold_from_wallet(p_token uuid,p_owner uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  o public.gold_qr_orders;
  debit public.gold_wallet_debits;
  funds bigint;
begin
  if p_owner is null or p_token is null then return jsonb_build_object('state','not_found'); end if;
  select * into o from public.gold_qr_orders where checkout_token=p_token for update;
  if not found then return jsonb_build_object('state','not_found'); end if;
  if o.paid_at is not null or o.wallet_paid_at is not null then
    select * into debit from public.gold_wallet_debits where order_code=o.order_code and user_id=p_owner;
    if found then return jsonb_build_object('state','paid','code',o.order_code,'amount',o.amount); end if;
    return jsonb_build_object('state','unavailable');
  end if;
  if not exists(select 1 from public.gold_qr_checkout_control where singleton and enabled and wallet_enabled) then
    return jsonb_build_object('state','disabled');
  end if;
  if o.qr_claim_at is not null or o.payment_link_id is not null or o.expires_at<=clock_timestamp() then
    return jsonb_build_object('state','unavailable');
  end if;
  -- Serialize debits for the same owner, even across different orders.
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
  if exists(select 1 from public.gold_wallet_restrictions where user_id=p_owner and frozen) then
    return jsonb_build_object('state','wallet_frozen');
  end if;
  if o.expires_at<=clock_timestamp() then return jsonb_build_object('state','unavailable'); end if;
  select public.my_wallet_balance_for_service(p_owner) into funds;
  if funds<o.amount then return jsonb_build_object('state','insufficient','balance',funds); end if;
  insert into public.gold_wallet_debits(order_code,user_id,amount) values(o.order_code,p_owner,o.amount);
  update public.gold_qr_orders set wallet_paid_at=clock_timestamp() where order_code=o.order_code;
  return jsonb_build_object('state','paid','code',o.order_code,'amount',o.amount,'balance',funds-o.amount);
end;
$$;
