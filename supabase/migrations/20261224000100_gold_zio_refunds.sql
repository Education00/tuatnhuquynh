set local lock_timeout='3s';

-- Only Zio Gold. Payment records and debits remain intact for reconciliation.
create table public.gold_wallet_refunds(
 order_code bigint primary key references public.gold_qr_orders(order_code),
 user_id uuid not null references auth.users(id),
 amount integer not null check(amount>0),
 reason text not null default 'Kích hoạt thất bại' check(reason='Kích hoạt thất bại'),
 created_at timestamptz not null default clock_timestamp()
);
alter table public.gold_wallet_refunds enable row level security;
revoke all on public.gold_wallet_refunds from public,anon,authenticated,service_role;
grant select on public.gold_wallet_refunds to authenticated,service_role;
create policy gold_refunds_own on public.gold_wallet_refunds for select to authenticated
 using(user_id=(select auth.uid()));
create index gold_refunds_owner on public.gold_wallet_refunds(user_id,created_at desc);

alter table public.zio_orders
 add column gold_stop_reason text,
 drop constraint zio_orders_state_check,
 add constraint zio_orders_state_check check(state in ('unpaid','queued','sending','pending','ready','review','closed','refunded','waiting')),
 add constraint gold_wait_valid check (state<>'waiting' or
   (kind='gold' and customer_input is null and job_id is null and paid_at is not null and gold_stop_reason is null)),
 add constraint gold_stop_valid check (
   (gold_stop_reason is null and state<>'refunded') or
   (gold_stop_reason is not null and gold_stop_reason in ('timeout','insufficient','failed','unlinked')
    and kind='gold' and paid_at is not null and customer_input is null
    and ((amount=0 and state='closed') or (amount>0 and state='refunded')))
 );
create index zio_gold_waiting on public.zio_orders(paid_at)
 where kind='gold' and state in ('queued','waiting');

-- A worker can never reclaim a stopped order, even with an old copy in memory.
-- Locking comes from the conditional UPDATE of this exact Zio row. The wallet
-- entry and state transition commit together, using only the original payment.
create function ha_payments.guard_gold_stop() returns trigger
language plpgsql security definer set search_path='' as $$
declare g public.gold_qr_orders;
begin
 if tg_op='INSERT' then
   if new.state<>'queued' or new.gold_stop_reason is not null then raise exception 'invalid_gold_start'; end if;
   return new;
 end if;
 if row(old.kind,old.gold_id,old.user_id,old.order_code,old.product,old.amount,old.paid_at)
   is distinct from row(new.kind,new.gold_id,new.user_id,new.order_code,new.product,new.amount,new.paid_at)
 then raise exception 'gold_terms_immutable'; end if;
 if old.state in ('ready','refunded','closed') then
   if new is distinct from old then raise exception 'gold_terminal'; end if;
   return new;
 end if;
 -- Once insufficient credit is confirmed, remove this row from every purchase
 -- queue immediately. Only the original payment timestamp can release the refund.
 if old.state='waiting' then
   if old.paid_at>clock_timestamp()-interval '2 minutes' or
      new.gold_stop_reason is distinct from 'insufficient' or new.state<>'waiting'
   then raise exception 'gold_wait_locked'; end if;
 end if;
 if new.state='queued' and old.state<>'queued' then
   -- Older workers re-queued only an explicit insufficient-credit refusal.
   if old.state<>'sending' or old.job_id is not null then raise exception 'gold_requeue'; end if;
   new.gold_stop_reason:='insufficient';
 end if;
 if new.state='waiting' or new.gold_stop_reason='insufficient' then
   if old.state not in ('queued','sending','waiting') or old.job_id is not null
   then raise exception 'invalid_gold_wait'; end if;
   new.customer_input:=null;
   if old.paid_at>clock_timestamp()-interval '2 minutes' then
     new.state:='waiting';
     new.gold_stop_reason:=null;
     return new;
   end if;
   new.gold_stop_reason:='insufficient';
 end if;
 if new.state='sending' and old.state<>'queued' and old.state<>'sending' then
   raise exception 'gold_resubmit';
 end if;
 if old.state='queued' and new.state in ('queued','sending') and old.paid_at<=clock_timestamp()-interval '2 minutes' then
   new.gold_stop_reason:='timeout';
 end if;
 if new.gold_stop_reason is null then
   if new.state in ('closed','refunded') then raise exception 'missing_gold_stop'; end if;
   return new;
 end if;
 if new.gold_stop_reason='timeout' and old.paid_at>clock_timestamp()-interval '2 minutes'
 then raise exception 'gold_not_expired'; end if;
 select * into strict g from public.gold_qr_orders where request_id=old.gold_id
    and order_code=old.order_code and user_id=old.user_id and plan=old.product
    and amount=old.amount and zio_eligible and gold_connection_id is not null
    and (paid_at is not null or wallet_paid_at is not null);
 new.customer_input:=null;
 if g.amount=0 then
   new.state:='closed';
   return new;
 end if;
 if g.wallet_paid_at is not null then
   if not exists(select from public.gold_wallet_debits d where d.order_code=g.order_code
       and d.user_id=g.user_id and d.amount=g.amount) then raise exception 'gold_debit_missing'; end if;
 elsif g.paid_at is null or nullif(g.payment_link_id,'') is null or exists(
   select from public.gold_wallet_debits d where d.order_code=g.order_code)
 then raise exception 'gold_payment_mismatch'; end if;
 insert into public.gold_wallet_refunds(order_code,user_id,amount) values(g.order_code,g.user_id,g.amount);
 new.state:='refunded';
 return new;
end $$;
revoke all on function ha_payments.guard_gold_stop() from public,anon,authenticated,service_role;
create trigger gold_only_start before insert on public.zio_orders
 for each row when (new.kind='gold') execute function ha_payments.guard_gold_stop();
create trigger gold_only_stop before update on public.zio_orders
 for each row when (old.kind='gold' or new.kind='gold') execute function ha_payments.guard_gold_stop();

-- No browser is required. The conditional claim above also enforces the deadline
-- between timer ticks. SKIP LOCKED lets a running worker finish its transition.
create function ha_payments.expire_zio_gold() returns void language plpgsql set search_path='' as $$
declare cutoff timestamptz:=clock_timestamp()-interval '2 minutes';
begin
 update public.zio_orders set gold_stop_reason=
   case when state='waiting' then 'insufficient' else 'timeout' end
 where id in (select id from public.zio_orders where kind='gold'
   and state in ('queued','waiting') and paid_at<=cutoff
   order by paid_at limit 100 for update skip locked);
end $$;
revoke all on function ha_payments.expire_zio_gold() from public,anon,authenticated,service_role;
select cron.schedule('zio-gold-expire','1 second','select ha_payments.expire_zio_gold()');

-- Keep the normal DNS/shop schedule. Poll active Gold jobs more frequently
-- so a completed job does not look stuck while the customer waits.
create function public.zio_gold_due(job_key text) returns setof public.zio_orders
language plpgsql security definer set search_path='' as $$
begin
 if not exists (select from vault.decrypted_secrets where name='shop_reconciliation_key'
                and decrypted_secret=job_key) then
   raise exception 'forbidden' using errcode = '42501';
 end if;
 return query update public.zio_orders set checked_at=now()
 where id in (select id from public.zio_orders where
    kind='gold' and state in ('queued','pending') and checked_at<now()-interval '9 seconds'
    and paid_at>now()-interval '2 minutes'
    order by checked_at limit 8 for update skip locked) returning *;
end $$;
revoke all on function public.zio_gold_due(text) from public,anon,authenticated;
grant execute on function public.zio_gold_due(text) to service_role;
select cron.schedule('zio-gold-check','10 seconds',$job$
  select net.http_post(
    url:='https://kvhqzctzfaukormgtbov.supabase.co/functions/v1/ziokatz',
    headers:=jsonb_build_object('Content-Type','application/json','X-Reconcile-Key',decrypted_secret,'X-Gold-Only','1'),
    body:='{}'::jsonb,timeout_milliseconds:=30000
  ) from vault.decrypted_secrets where name='shop_reconciliation_key' and exists(
    select from public.zio_orders where kind='gold' and state in ('queued','pending')
    and checked_at<now()-interval '9 seconds' and paid_at>now()-interval '2 minutes');
$job$);

CREATE OR REPLACE FUNCTION public.gold_coupon_sales_usage(p_code text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select (select count(*) from public.gold_qr_orders g where coupon_code=p_code
   and not exists(select from public.zio_orders z where z.gold_id=g.request_id and z.gold_stop_reason is not null) and (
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
  select 'g'||r.order_code,'refund',r.amount,r.created_at,r.order_code,r.created_at,null,null
     from public.gold_wallet_refunds r where r.user_id=(select auth.uid())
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
   + coalesce((select sum(amount) from public.gold_wallet_refunds where user_id=(select auth.uid())),0)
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
   + coalesce((select sum(amount) from public.gold_wallet_refunds where user_id=p_owner),0)
   + coalesce((select sum(amount) from public.mod_wallet_refunds where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.zio_wallet_debits where user_id=p_owner),0);
$function$;

create or replace function public.my_order_history(before_code bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with orders as (
    select o.*, m.locket_handle, m.mod_state, z.state as zio_state,
      m.mod_links->>'dns_install_url' as dns_install_url,
      m.mod_links->>'dns_guide_url' as dns_guide_url
    from public.my_orders(before_code) o
    left join public.zio_orders z on z.kind='gold' and z.order_code=o.order_code
      and z.user_id=(select auth.uid()) and o.plan=z.product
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
