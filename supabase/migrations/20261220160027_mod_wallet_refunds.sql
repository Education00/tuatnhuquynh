set local lock_timeout='3s';

-- A refund preserves the initial payment (and any wallet debit) for reconciliation.
alter table public.locket_orders drop constraint locket_orders_mod_state_check,
  add constraint locket_orders_mod_state_check
    check (mod_state in ('queued','sending','ready','review','refunded'));

create table public.mod_wallet_refunds (
  order_code bigint primary key references public.locket_orders(order_code),
  user_id uuid not null references auth.users(id),
  amount integer not null check (amount>0),
  reason text not null default 'Kích hoạt thất bại' check (reason='Kích hoạt thất bại'),
  created_at timestamptz not null default clock_timestamp()
);
create index mod_refunds_owner on public.mod_wallet_refunds(user_id,created_at desc);
alter table public.mod_wallet_refunds enable row level security;
revoke all on public.mod_wallet_refunds from public,anon,authenticated,service_role;
grant select on public.mod_wallet_refunds to authenticated,service_role;
create policy mod_refunds_own on public.mod_wallet_refunds for select to authenticated
  using(user_id=(select auth.uid()));

-- Only the server may report confirmed insufficient provider credit. It cannot
-- supply a wallet or amount. The row lock serializes this with dispatch.
create schema ha_payments;
revoke all on schema ha_payments from public,anon,authenticated;
grant usage on schema ha_payments to service_role;
create function ha_payments.refund_unfunded_mod(p_code bigint,p_rejected_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  o public.locket_orders;
begin
  select * into o from public.locket_orders where order_code=p_code for update;
  if not found or o.user_id is null or o.amount is null or o.amount<=0 or o.paid_at is null
     or o.mod_uid is null or o.mod_links is not null then return false; end if;
  if o.mod_state='refunded' then
    return exists(select 1 from public.mod_wallet_refunds r
      where r.order_code=o.order_code and r.user_id=o.user_id and r.amount=o.amount);
  end if;

  -- Normally no activation has been sent. A definitive rejection from
  -- /activate is valid only for the exact dispatch that received it.
  if p_rejected_at is null then
    if o.mod_state is distinct from 'queued' or o.mod_started_at is not null then return false; end if;
  elsif o.mod_state is distinct from 'sending' or o.mod_started_at is distinct from p_rejected_at then
    return false;
  end if;
  if o.wallet_paid_at is not null then
    if not exists(select 1 from public.mod_wallet_debits d where d.order_code=o.order_code
        and d.user_id=o.user_id and d.amount=o.amount) then return false; end if;
  elsif nullif(btrim(o.payment_link_id),'') is null or
      exists(select 1 from public.mod_wallet_debits d where d.order_code=o.order_code) then
    return false;
  end if;

  insert into public.mod_wallet_refunds(order_code,user_id,amount) values(o.order_code,o.user_id,o.amount);
  update public.locket_orders set mod_state='refunded' where order_code=o.order_code;
  return true;
end $$;
revoke all on function ha_payments.refund_unfunded_mod(bigint,timestamptz) from public,anon,authenticated;
grant execute on function ha_payments.refund_unfunded_mod(bigint,timestamptz) to service_role;

create function public.refund_unfunded_mod(p_code bigint,p_rejected_at timestamptz default null)
returns boolean language sql security invoker set search_path='' as $$
  select ha_payments.refund_unfunded_mod(p_code,p_rejected_at);
$$;
revoke all on function public.refund_unfunded_mod(bigint,timestamptz) from public,anon,authenticated;
grant execute on function public.refund_unfunded_mod(bigint,timestamptz) to service_role;

-- Even a stale administrative write must not reopen a refunded order.
create function ha_payments.check_mod_refund() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.mod_state='refunded' or not exists(
    select 1 from public.mod_wallet_refunds r
    where r.order_code=new.order_code and r.user_id=new.user_id and r.amount=new.amount
  ) then raise exception 'invalid_refund_transition'; end if;
  return new;
end $$;
revoke all on function ha_payments.check_mod_refund() from public,anon,authenticated;
create trigger guard_mod_refund before update on public.locket_orders
  for each row when (old.mod_state='refunded' or new.mod_state='refunded')
  execute function ha_payments.check_mod_refund();

CREATE OR REPLACE FUNCTION public.gold_coupon_sales_usage(p_code text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select (select count(*) from public.gold_qr_orders where coupon_code=p_code and (
    paid_at is not null or wallet_paid_at is not null or
    (closed_at is null and (expires_at>statement_timestamp() or qr_claim_at is not null))
  )) + (select count(*) from public.locket_orders
     where coupon_code=p_code and mod_state is distinct from 'refunded' and (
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
  select 'r'||r.order_code,'refund',r.amount,r.created_at,r.order_code,r.created_at,null,null
     from public.mod_wallet_refunds r where r.user_id=(select auth.uid())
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
   + coalesce((select sum(amount) from public.mod_wallet_refunds where user_id=(select auth.uid())),0)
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
   + coalesce((select sum(amount) from public.mod_wallet_refunds where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.zio_wallet_debits where user_id=p_owner),0);
$function$;

create or replace function public.my_order_history(before_code bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with orders as (
    select o.*, m.locket_handle, m.mod_state,
      m.mod_links->>'dns_install_url' as dns_install_url,
      m.mod_links->>'dns_guide_url' as dns_guide_url
    from public.my_orders(before_code) o
    left join public.locket_orders m on m.order_code = o.order_code
      and m.checkout_token = o.checkout_token and m.user_id = (select auth.uid())
      and m.paid_at is not null and m.mod_state in ('ready','refunded')
  ), trials as (
    -- Active trial receipts have no order number. Include them once, on page one.
    select 'trial' as plan, t.created_at, coalesce(t.expires_at, t.created_at + interval '72 hours') as expires_at,
      t.links->>'dns_install_url' as dns_install_url,
      t.links->>'dns_guide_url' as dns_guide_url
    from public.mod_trials t
    where before_code is null and not t.recovery_pending and t.links is not null
      and (t.receipt_account_id = (select auth.uid()) or t.owner_id = (select auth.uid()))
      and coalesce(t.expires_at, t.created_at + interval '72 hours') > now()
  )
  select jsonb_build_object(
    'orders', coalesce((select jsonb_agg(o order by o.order_code desc) from orders o), '[]'::jsonb),
    'trials', coalesce((select jsonb_agg(t order by t.created_at desc) from trials t), '[]'::jsonb)
  );
$$;

-- Keep the existing owner session checks, permissions and other admin actions.
do $migration$
declare
  src text:=pg_get_functiondef('public.owner_admin_op(uuid,text,jsonb,uuid)'::regprocedure);
  cols text:='select order_code,plan,amount,created_at,paid_at,wallet_paid_at,locket_handle';
begin
  if strpos(src,cols)=0 then raise exception 'Unexpected owner order projection'; end if;
  execute replace(src,cols,cols||',mod_state');
end
$migration$;
