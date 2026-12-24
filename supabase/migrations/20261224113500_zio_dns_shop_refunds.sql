set local lock_timeout='3s';

-- DNS and shop orders stop immediately when Zio credit is insufficient so a later
-- supplier top-up never re-submits an already stopped or refunded order.
create table public.zio_wallet_refunds(
 order_code bigint primary key references public.zio_orders(order_code),
 user_id uuid not null references auth.users(id),
 amount integer not null check(amount>0),
 reason text not null default 'Kích hoạt thất bại' check(reason='Kích hoạt thất bại'),
 created_at timestamptz not null default clock_timestamp()
);
alter table public.zio_wallet_refunds enable row level security;
revoke all on public.zio_wallet_refunds from public,anon,authenticated,service_role;
grant select on public.zio_wallet_refunds to authenticated,service_role;
create policy zio_refunds_own on public.zio_wallet_refunds for select to authenticated
 using(user_id=(select auth.uid()));
create index zio_refunds_owner on public.zio_wallet_refunds(user_id,created_at desc);

alter table public.zio_orders
 add column zio_stop_reason text,
 drop constraint gold_stop_valid,
 add constraint gold_stop_valid check (
   (kind<>'gold' and gold_stop_reason is null) or
   (kind='gold' and (
     (gold_stop_reason is null and state<>'refunded') or
     (gold_stop_reason is not null and gold_stop_reason in ('timeout','insufficient','failed','unlinked')
      and paid_at is not null and customer_input is null
      and ((amount=0 and state='closed') or (amount>0 and state='refunded')))
   ))
 ),
 add constraint zio_stop_valid check (
   (kind='gold' and zio_stop_reason is null) or
   (kind in ('dns','shop') and (
     (zio_stop_reason is null and state<>'refunded') or
     (zio_stop_reason='insufficient' and paid_at is not null and customer_input is null
      and ((amount=0 and state='closed') or (amount>0 and state='refunded')))
   ))
 ),
 drop constraint zio_payment_snapshot,
 add constraint zio_payment_snapshot check (
   case
     when payment_method is null then (list_amount is null and discount_amount=0 and coupon_code is null)
     else (
       kind<>'gold' and list_amount is not null and list_amount between 2000 and 100000000
       and discount_amount>=0 and amount=list_amount-discount_amount
       and ((discount_amount>0)=(coupon_code is not null))
       and (
         (payment_method='qr' and amount>=2000) or
         (payment_link_id is null and paid_at is not null and state<>'unpaid' and (
           (payment_method='wallet' and amount>=2000 and state<>'closed') or
           (payment_method='free' and amount=0 and (state<>'closed' or zio_stop_reason is not null))
         ))
       )
     )
   end
 );

-- Atomic single-credit refund + terminal lock for DNS and shop orders.
create function ha_payments.guard_zio_stop() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
   if new.zio_stop_reason is not null or new.state='refunded' then raise exception 'invalid_zio_start'; end if;
   return new;
 end if;
 if row(old.kind,old.user_id,old.order_code,old.product,old.package,old.amount,old.payment_method)
   is distinct from row(new.kind,new.user_id,new.order_code,new.product,new.package,new.amount,new.payment_method)
   or (old.state<>'unpaid' and row(old.paid_at,old.payment_link_id)
       is distinct from row(new.paid_at,new.payment_link_id))
 then raise exception 'zio_terms_immutable'; end if;
 if old.state in ('ready','refunded','closed') then
   if new is distinct from old then raise exception 'zio_terminal'; end if;
   return new;
 end if;
 if new.state='queued' and old.state<>'queued' then
   if old.state='unpaid' then
     if new.zio_stop_reason is not null then raise exception 'invalid_zio_stop'; end if;
     return new;
   end if;
   -- Older workers re-queued only after an explicit insufficient-credit refusal.
   if old.state<>'sending' then raise exception 'zio_requeue'; end if;
   new.zio_stop_reason:='insufficient';
 end if;
 if new.state='sending' and old.state not in ('queued','sending') then
   raise exception 'zio_resubmit';
 end if;
 if new.zio_stop_reason is null then
   if new.state='refunded' then raise exception 'missing_zio_stop'; end if;
   return new;
 end if;
 if old.state not in ('queued','sending') or old.paid_at is null then
   raise exception 'invalid_zio_stop';
 end if;
 new.customer_input:=null;
 if old.amount=0 then
   new.state:='closed';
   return new;
 end if;
 if old.payment_method='wallet' then
   if not exists(select from public.zio_wallet_debits d where d.order_code=old.order_code
       and d.user_id=old.user_id and d.amount=old.amount) then raise exception 'zio_debit_missing'; end if;
 elsif old.paid_at is null or nullif(old.payment_link_id,'') is null or exists(
   select from public.zio_wallet_debits d where d.order_code=old.order_code)
 then raise exception 'zio_payment_mismatch'; end if;
 insert into public.zio_wallet_refunds(order_code,user_id,amount) values(old.order_code,old.user_id,old.amount);
 new.state:='refunded';
 return new;
end $$;
revoke all on function ha_payments.guard_zio_stop() from public,anon,authenticated,service_role;
create trigger zio_only_start before insert on public.zio_orders
 for each row when (new.kind in ('dns','shop')) execute function ha_payments.guard_zio_stop();
create trigger zio_only_stop before update on public.zio_orders
 for each row when (old.kind in ('dns','shop') or new.kind in ('dns','shop')) execute function ha_payments.guard_zio_stop();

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
  )) + (select count(*) from public.zio_orders where coupon_code=p_code and zio_stop_reason is null and (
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
  select 'x'||r.order_code,'refund',r.amount,r.created_at,r.order_code,r.created_at,null,null
     from public.zio_wallet_refunds r where r.user_id=(select auth.uid())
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
   + coalesce((select sum(amount) from public.zio_wallet_refunds where user_id=(select auth.uid())),0)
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
   + coalesce((select sum(amount) from public.zio_wallet_refunds where user_id=p_owner),0)
   - coalesce((select sum(amount) from public.zio_wallet_debits where user_id=p_owner),0);
$function$;
