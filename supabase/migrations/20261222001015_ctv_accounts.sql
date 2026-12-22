set local lock_timeout='2s';
-- Roles are independent of Auth metadata and of the public storefront.
create schema ha_ctv;
revoke all on schema ha_ctv from public, anon, authenticated, service_role;
create table ha_ctv.members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null, changed_at timestamptz not null default now()
);
create table ha_ctv.prices (
 plan text primary key, amount integer check (amount between 2000 and 100000000)
);
insert into ha_ctv.prices(plan) values ('month'),('quarter'),('halfYear'),('year'),('lifetime');
create table ha_ctv.audit (
 actor uuid not null, at_time timestamptz default now(), action text not null, details jsonb not null
);
alter table ha_ctv.members enable row level security;
alter table ha_ctv.prices enable row level security;
alter table ha_ctv.audit enable row level security;
revoke all on all tables in schema ha_ctv from public,anon,authenticated,service_role;

-- NULL on every retail row. Save the actual wholesale quote for the existing
-- activation and refund machinery, even after later price or role changes.
alter table public.locket_orders add column ctv_price integer,
 add constraint ctv_wallet_only check (ctv_price is null or
 (ctv_price between 2000 and 100000000 and amount=ctv_price and retail_list_amount is not distinct from ctv_price
  and discount_amount=0 and promo_requested is null and wallet_paid_at is not null and paid_at is not null
  and mod_uid is not null));
create index locket_ctv_sales on public.locket_orders(user_id,order_code desc) where ctv_price is not null;

-- Runs after set_locket_order_terms, only for explicitly marked CTV inserts.
create function ha_ctv.snapshot_price() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op <> 'INSERT' or new.user_id is null or new.retail_list_amount is null or new.ctv_price > new.retail_list_amount then
   raise exception 'invalid_ctv_terms';
 end if;
 new.retail_list_amount:=new.ctv_price;
 new.amount:=new.ctv_price;
 return new;
end $$;
create trigger zz_ctv_price before insert on public.locket_orders
 for each row when (new.ctv_price is not null) execute function ha_ctv.snapshot_price();
create trigger guard_ctv_price before update of ctv_price on public.locket_orders
 for each row when (old.ctv_price is distinct from new.ctv_price) execute function ha_ctv.snapshot_price();

create function ha_ctv.active_session(p_owner uuid,p_session uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select from auth.users u join auth.sessions s on s.user_id=u.id
  where u.id=p_owner and s.id=p_session and (s.not_after is null or s.not_after>now())
  and u.email_confirmed_at is not null and u.deleted_at is null
  and (u.banned_until is null or u.banned_until<now()))
$$;

create view ha_ctv.catalog as
 select p.plan,p.amount,coalesce(r.amount,public.mod_list_price(p.plan)) as retail
 from ha_ctv.prices p left join public.shop_retail_prices r on r.key='mod:'||p.plan;

create function ha_ctv.mine() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare buyer uuid:=auth.uid();
begin
 if not exists(select from ha_ctv.members where user_id=buyer and enabled)
    or not ha_ctv.active_session(buyer,(auth.jwt()->>'session_id')::uuid)
 then return jsonb_build_object('enabled',false); end if;
 return jsonb_build_object('enabled',true,'owner',buyer,
  'balance',public.my_wallet_balance_for_service(buyer),
  'prices',coalesce((select jsonb_object_agg(plan,amount) from ha_ctv.catalog where amount<=retail),'{}'),
  'sales',(select count(*) from public.locket_orders where user_id=buyer and ctv_price is not null and mod_state='ready'),
  'total',(select coalesce(sum(amount),0) from public.locket_orders where user_id=buyer and ctv_price is not null and mod_state='ready'),
  'orders',coalesce((select jsonb_agg(t order by order_code desc) from (
    select order_code,plan,locket_handle,amount,mod_state,checkout_token from public.locket_orders
    where user_id=buyer and ctv_price is not null order by order_code desc limit 20) t),'[]'));
end $$;

create function ha_ctv.manage(p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); sid uuid:=(auth.jwt()->>'session_id')::uuid;
 target uuid; desired boolean; price integer; prev integer; ceiling integer;
begin
 if not ha_ctv.active_session(actor,sid) or
    (public.owner_admin_op(actor,'admin_snapshot','{}',sid)#>>'{capabilities,write}') is distinct from 'true'
 then return jsonb_build_object('error','forbidden'); end if;
 if p_action='list' then
   return jsonb_build_object(
     'prices',(select jsonb_object_agg(plan,jsonb_build_object('amount',amount,'retail',retail)) from ha_ctv.catalog),
     'members',coalesce((select jsonb_agg(t order by changed_at desc) from (
       select m.user_id,m.enabled,m.changed_at,u.email,a.username,count(o.order_code) sales,coalesce(sum(o.amount),0) total
       from ha_ctv.members m join auth.users u on u.id=m.user_id
       left join public.customer_accounts a on a.user_id=m.user_id
       left join public.locket_orders o on o.user_id=m.user_id and o.ctv_price is not null and o.mod_state='ready'
       group by m.user_id,u.email,a.username) t),'[]'));
 elsif p_action='member' and jsonb_typeof(p_data->'enabled')='boolean' then
   target:=(p_data->>'user_id')::uuid;
   desired:=(p_data->>'enabled')::boolean;
   if not exists(select from auth.users where id=target and (not desired or
      (email_confirmed_at is not null and deleted_at is null and (banned_until is null or banned_until<now()))))
   then return jsonb_build_object('error','user_not_found'); end if;
   insert into ha_ctv.members(user_id,enabled) values(target,desired)
     on conflict(user_id) do update set enabled=excluded.enabled,changed_at=now();
 elsif p_action='price' then
   select p.amount,c.retail into prev,ceiling from ha_ctv.prices p join ha_ctv.catalog c using(plan)
    where p.plan=p_data->>'plan' for update of p;
   if not found or not (p_data ? 'amount') then return jsonb_build_object('error','invalid_price'); end if;
   if prev is distinct from (p_data->>'previous')::integer then return jsonb_build_object('error','price_changed'); end if;
   price:=(p_data->>'amount')::integer;
   if price is not null and (price<2000 or price>ceiling) then return jsonb_build_object('error','invalid_price'); end if;
   update ha_ctv.prices set amount=price where plan=p_data->>'plan';
 else return jsonb_build_object('error','invalid_action');
 end if;
 insert into ha_ctv.audit(actor,action,details) values(actor,p_action,p_data);
 return jsonb_build_object('ok',true);
end $$;

-- Only the Edge function may supply the UID, obtained from the provider.
-- Preflight (NULL UID) also resolves prior attempts without another lookup.
create function ha_ctv.reserve(p_owner uuid,p_session uuid,p_request uuid,p_plan text,p_handle text,p_expected integer,p_uid text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.locket_orders; quoted integer; paid timestamptz;
begin
 if not ha_ctv.active_session(p_owner,p_session) then return jsonb_build_object('error','session_expired'); end if;
 if p_request is null or p_handle is null or p_handle !~ '^[a-zA-Z0-9_.-]{1,64}$' or p_expected is null or
    (p_uid is not null and p_uid !~ '^[a-zA-Z0-9_-]{1,128}$')
 then return jsonb_build_object('error','invalid_order'); end if;
 -- Use the same lock order as retail Mod purchases. No network call under lock.
 perform pg_advisory_xact_lock(91832967);
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 perform from ha_ctv.members where user_id=p_owner and enabled for share;
 if not found then return jsonb_build_object('error','forbidden'); end if;
 select * into o from public.locket_orders where request_id=p_request;
 if found then
   if o.ctv_price is null or row(o.user_id,o.plan,o.locket_handle,o.amount)
      is distinct from row(p_owner,p_plan,p_handle,p_expected)
   then return jsonb_build_object('error','order_conflict'); end if;
 else
   select amount into quoted from ha_ctv.prices where plan=p_plan for share;
   if quoted is null or quoted<>p_expected or not exists(
       select from ha_ctv.catalog where plan=p_plan and amount<=retail)
   then return jsonb_build_object('error','price_changed'); end if;
   if not exists(select from public.gold_qr_checkout_control where singleton and wallet_enabled)
     then return jsonb_build_object('error','wallet_disabled'); end if;
   if exists(select from public.gold_wallet_restrictions where user_id=p_owner and frozen)
     then return jsonb_build_object('error','wallet_frozen'); end if;
   if coalesce(public.my_wallet_balance_for_service(p_owner),0)<quoted
     then return jsonb_build_object('error','insufficient'); end if;
   if p_uid is null then return jsonb_build_object('lookup',true); end if;
   paid:=clock_timestamp();
   insert into public.locket_orders(request_id,plan,locket_handle,mod_state,mod_uid,user_id,
     discount_amount,paid_at,wallet_paid_at,ctv_price)
   values(p_request,p_plan,p_handle,'queued',p_uid,p_owner,0,paid,paid,quoted) returning * into o;
   insert into public.mod_wallet_debits(order_code,user_id,amount) values(o.order_code,p_owner,o.amount);
 end if;
 return jsonb_build_object('orderCode',o.order_code,'checkoutPath','/o/'||o.checkout_token);
end $$;

create function public.my_ctv() returns jsonb language sql stable security invoker set search_path=''
 as $$ select ha_ctv.mine() $$;
create function public.manage_ctv(p_action text,p_data jsonb) returns jsonb language sql security invoker set search_path=''
 as $$ select ha_ctv.manage(p_action,p_data) $$;
create function public.reserve_ctv_mod(p_owner uuid,p_session uuid,p_request uuid,p_plan text,p_handle text,p_expected integer,p_uid text)
returns jsonb language sql security invoker set search_path=''
 as $$ select ha_ctv.reserve(p_owner,p_session,p_request,p_plan,p_handle,p_expected,p_uid) $$;
revoke all on all tables in schema ha_ctv from public,anon,authenticated,service_role;
revoke all on all functions in schema ha_ctv from public,anon,authenticated,service_role;
revoke all on function public.my_ctv(),public.manage_ctv(text,jsonb),
 public.reserve_ctv_mod(uuid,uuid,uuid,text,text,integer,text) from public,anon,authenticated,service_role;
grant usage on schema ha_ctv to authenticated,service_role;
grant execute on function ha_ctv.mine(),ha_ctv.manage(text,jsonb),public.my_ctv(),public.manage_ctv(text,jsonb) to authenticated;
grant execute on function ha_ctv.reserve(uuid,uuid,uuid,text,text,integer,text),
 public.reserve_ctv_mod(uuid,uuid,uuid,text,text,integer,text) to service_role;
