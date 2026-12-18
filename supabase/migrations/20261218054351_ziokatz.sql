-- Existing paid receipts may already have been fulfilled manually.
alter table public.gold_qr_orders
  add column zio_eligible boolean not null default false,
  drop constraint gold_qr_orders_plan_check,
  drop constraint gold_order_snapshot_valid,
  add constraint gold_qr_orders_plan_check check (plan in ('gold-1','gold-3','gold-6','gold-2','gold-12')),
  add constraint gold_order_snapshot_valid check (
    (case when zio_eligible then case plan when 'gold-1' then 10000 when 'gold-2' then 20000 when 'gold-3' then 30000 when 'gold-6' then 50000 when 'gold-12' then 90000 end else case plan when 'gold-1' then 10000 when 'gold-3' then 25000 when 'gold-6' then 50000 when 'gold-12' then 85000 end end) is not distinct from list_amount
    and list_amount is not null and discount_amount>=0 and amount=list_amount-discount_amount and (amount=0 or amount>=2000)
    and (coupon_code is null or (coupon_code is not distinct from promo_requested and discount_amount>0))
  );
alter table public.gold_qr_orders alter column zio_eligible set default true;

create or replace function public.gold_price_quote(p_plan text,p_coupon text default null) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare base integer; auto_saved integer:=0; code_saved integer:=0; saved integer; allow_discounts boolean;
 c public.gold_coupons; requested text:=nullif(upper(btrim(coalesce(p_coupon,''))),''); source text:='none';
begin
 base:=case p_plan when 'gold-1' then 10000 when 'gold-2' then 20000 when 'gold-3' then 30000 when 'gold-6' then 50000 when 'gold-12' then 90000 end;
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

create table public.zio_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  kind text not null check(kind in ('gold','dns','shop')),
  gold_id uuid unique references public.gold_qr_orders(request_id),
  order_code bigint unique not null default nextval('public.locket_orders_order_code_seq'::regclass),
  product text not null,
  package text,
  title text not null,
  amount integer not null check(amount>=0),
  customer_input text,
  payment_link_id text unique,
  paid_at timestamptz,
  state text not null check(state in ('unpaid','sending','pending','ready','review','closed')),
  job_id text,
  delivery jsonb,
  check ((kind='gold')=(gold_id is not null)),
  check (state in ('unpaid','closed') or paid_at is not null)
);
create index zio_customer_history on public.zio_orders(user_id,created_at desc);
alter table public.zio_orders enable row level security;
revoke all on public.zio_orders from public,anon,authenticated;
grant select,insert,update on public.zio_orders to service_role;

-- Keep reconciliation independent of the Mod webhook and payment queue.
alter table public.zio_orders add column checked_at timestamptz not null default now();
create function public.zio_due(job_key text) returns setof public.zio_orders
language plpgsql security definer set search_path='' as $$
begin
  if not exists (select from vault.decrypted_secrets where name='shop_reconciliation_key'
                 and decrypted_secret=job_key) then return; end if;
  return query update public.zio_orders set checked_at=now()
   where id in (select id from public.zio_orders
      where ((state='unpaid' and payment_link_id is not null) or state='pending')
        and created_at>now()-interval '2 days' and checked_at<now()-interval '1 minute'
      order by checked_at limit 8 for update skip locked) returning *;
end $$;
revoke all on function public.zio_due(text) from public,anon,authenticated;
grant execute on function public.zio_due(text) to service_role;
select cron.schedule('zio-check','*/2 * * * *',$job$
  select net.http_post(
    url:='https://kvhqzctzfaukormgtbov.supabase.co/functions/v1/ziokatz',
    headers:=jsonb_build_object('Content-Type','application/json','X-Reconcile-Key',decrypted_secret),
    body:='{}'::jsonb,timeout_milliseconds:=30000
  ) from vault.decrypted_secrets where name='shop_reconciliation_key' and exists (
    select from public.zio_orders where ((state='unpaid' and payment_link_id is not null) or state='pending')
      and created_at>now()-interval '2 days' and checked_at<now()-interval '1 minute');
$job$);

-- Display member prices on the storefront. Preserve existing coupon codes and Mod discounts.
update public.gold_plan_discounts set enabled=false where plan in ('gold-1','gold-3','gold-6','gold-12') and enabled;
