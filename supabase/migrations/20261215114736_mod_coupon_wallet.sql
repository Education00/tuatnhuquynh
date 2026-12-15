-- Existing receipts retain their original totals. The server sets every new price.
alter table public.locket_orders
  add column discount_amount integer not null default 0,
  add column coupon_code text references public.gold_coupons(code),
  add column wallet_paid_at timestamptz,
  add column qr_claim_at timestamptz,
  add constraint mod_discount_valid check (
    (coupon_code is null and discount_amount=0) or
    (coupon_code is not null and discount_amount>0 and amount>=2000)
  ),
  add constraint mod_wallet_exclusive check (wallet_paid_at is null or
    (paid_at is not null and payment_link_id is null and transfer_details is null
      and checkout_url is null and qr_claim_at is null));
create index mod_coupon_orders on public.locket_orders(coupon_code) where coupon_code is not null;

create table public.mod_wallet_debits (
  order_code bigint primary key references public.locket_orders(order_code),
  user_id uuid not null references auth.users(id),
  amount integer not null check(amount>0),
  created_at timestamptz not null default now()
);
create index mod_debits_owner on public.mod_wallet_debits(user_id,created_at desc);
alter table public.mod_wallet_debits enable row level security;
revoke all on public.mod_wallet_debits from public,anon,authenticated;
grant select on public.mod_wallet_debits to authenticated;
grant select,insert on public.mod_wallet_debits to service_role;
create policy mod_debits_owner on public.mod_wallet_debits for select to authenticated
  using(user_id=(select auth.uid()));

create or replace function public.my_wallet_balance() returns bigint
language sql stable security invoker set search_path='' as $$
  select coalesce((select sum(amount) from public.wallet_topups where user_id=(select auth.uid()) and paid_at is not null),0)
   + coalesce((select sum(amount) from public.gold_wallet_admin_credits where user_id=(select auth.uid())),0)
   - coalesce((select sum(amount) from public.gold_wallet_debits where user_id=(select auth.uid())),0)
   - coalesce((select sum(amount) from public.mod_wallet_debits where user_id=(select auth.uid())),0);
$$;

create or replace function public.my_wallet_balance_for_service(p_owner uuid) returns bigint
language sql stable security invoker set search_path='' as $$
  select coalesce((select sum(amount) from public.wallet_topups where user_id=p_owner and paid_at is not null),0)
   + coalesce((select sum(amount) from public.gold_wallet_admin_credits where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.gold_wallet_debits where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.mod_wallet_debits where user_id=p_owner),0);
$$;
create or replace function public.my_wallet_activity(before_time timestamptz default null,before_id text default null)
returns table(id text, kind text, amount integer, created_at timestamptz, order_code bigint,
  paid_at timestamptz,expires_at timestamptz,checkout_url text)
language sql stable security invoker set search_path='' as $$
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
  select 'c'||c.id,'credit',c.amount,c.created_at,null,c.created_at,null,null
     from public.gold_wallet_admin_credits c where c.user_id=(select auth.uid())
 )
 select * from movements where before_time is null or (created_at,id)<(before_time,before_id)
 order by created_at desc,id desc limit 21;
$$;


-- Unclaimed reservations expire after 15 minutes. A claimed QR holds the coupon
-- until payOS confirms it closed without payment, even if a response was lost.
create or replace function public.gold_coupon_sales_usage(p_code text) returns bigint
language sql stable security invoker set search_path='' as $$
 select (select count(*) from public.gold_qr_orders where coupon_code=p_code and (
    paid_at is not null or wallet_paid_at is not null or
    (closed_at is null and (expires_at>statement_timestamp() or qr_claim_at is not null))
  )) + (select count(*) from public.locket_orders where coupon_code=p_code and (
    paid_at is not null or (closed_at is null and
      (expires_at>statement_timestamp() or qr_claim_at is not null or payment_link_id is not null))
  ));
$$;

create function public.mod_list_price(p_plan text) returns integer
language sql immutable security invoker set search_path='' as $$
  select case p_plan when 'month' then 10000 when 'quarter' then 25000
    when 'halfYear' then 45000 when 'year' then 65000 when 'lifetime' then 99000 end;
$$;
revoke all on function public.mod_list_price(text) from public,anon,authenticated;
grant execute on function public.mod_list_price(text) to service_role;

create or replace function public.set_locket_order_terms() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if row(new.plan,new.amount,new.discount_amount,new.coupon_code,new.wallet_paid_at) is distinct from
       row(old.plan,old.amount,old.discount_amount,old.coupon_code,old.wallet_paid_at)
    then raise exception 'mod_order_terms_immutable'; end if;
    return new;
  end if;
  new.amount := public.mod_list_price(new.plan)-new.discount_amount;
  update public.locket_transfer_counter set last_number=last_number+1 where singleton=true
    returning last_number into strict new.transfer_number;
  return new;
end $$;
create trigger guard_mod_terms before update on public.locket_orders
  for each row execute function public.set_locket_order_terms();

create function public.mod_price_quote(p_plan text,p_coupon text,p_owner uuid)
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
    select * into c from public.gold_coupons where code=promo and enabled and plan is null
      and cfg.discounts_enabled and expires_at>clock_timestamp();
    if not found or public.gold_coupon_sales_usage(promo)>=c.max_uses then
      return jsonb_build_object('error','invalid_promo');
    end if;
    saved:=least(base-2000,base*c.percent/100);
  end if;
  return jsonb_build_object('amount',base-saved,'discountAmount',saved,'promo',promo,
    'walletEnabled',cfg.wallet_enabled,'owner',p_owner,
    'balance',case when p_owner is not null then public.my_wallet_balance_for_service(p_owner) end);
end $$;
revoke all on function public.mod_price_quote(text,text,uuid) from public,anon,authenticated;
grant execute on function public.mod_price_quote(text,text,uuid) to service_role;

-- Payment method is fixed on creation. A wallet order and its debit commit together.
create function public.reserve_mod_order(p_request uuid,p_plan text,p_handle text,p_uid text,
  p_owner uuid,p_coupon text,p_expected integer,p_wallet boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  o public.locket_orders;
  promo text:=nullif(upper(btrim(p_coupon)),'');
  q jsonb;
  paid timestamptz;
begin
  if p_request is null or p_uid is null or p_handle is null or p_wallet is null or
     (p_wallet and p_owner is null) then return jsonb_build_object('error','invalid_order'); end if;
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
    paid,paid,case when promo is not null and not p_wallet then clock_timestamp()+interval '15 minutes' end)
  returning * into o;
  if p_wallet then
    insert into public.mod_wallet_debits(order_code,user_id,amount) values(o.order_code,p_owner,o.amount);
  end if;
  return jsonb_build_object('order',to_jsonb(o));
end $$;
revoke all on function public.reserve_mod_order(uuid,text,text,text,uuid,text,integer,boolean) from public,anon,authenticated;
grant execute on function public.reserve_mod_order(uuid,text,text,text,uuid,text,integer,boolean) to service_role;

create or replace view public.due_shop_payments with (security_invoker=true) as
  select 'gold_qr_orders' as source,order_code as code,coalesce(checked_at,qr_claim_at) as last_check
  from public.gold_qr_orders where paid_at is null and wallet_paid_at is null and closed_at is null
    and qr_claim_at is not null and (created_at>now()-interval '2 days' or checked_at is null)
  union all
  select 'locket_orders',order_code,coalesce(checked_at,created_at)
  from public.locket_orders where paid_at is null and closed_at is null
    and (payment_link_id is not null or qr_claim_at is not null)
    and (created_at>now()-interval '2 days' or checked_at is null)
  union all
  select 'wallet_topups',order_code,coalesce(checked_at,created_at)
  from public.wallet_topups where paid_at is null and closed_at is null and payment_link_id is not null
    and (created_at>now()-interval '2 days' or checked_at is null);
