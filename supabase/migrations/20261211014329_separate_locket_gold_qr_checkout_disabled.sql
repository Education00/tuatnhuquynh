create table public.gold_qr_checkout_control (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into public.gold_qr_checkout_control (singleton) values (true);
alter table public.gold_qr_checkout_control enable row level security;
revoke all on public.gold_qr_checkout_control from public, anon, authenticated;
grant select on public.gold_qr_checkout_control to service_role;

create table public.gold_qr_orders (
  request_id uuid primary key,
  checkout_token uuid not null unique default gen_random_uuid(),
  order_code bigint not null unique default nextval('public.locket_orders_order_code_seq'::regclass),
  plan text not null check (plan in ('gold-1','gold-3','gold-6','gold-12')),
  amount integer not null check (
    (plan='gold-1' and amount=10000) or (plan='gold-3' and amount=25000) or
    (plan='gold-6' and amount=50000) or (plan='gold-12' and amount=85000)),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  qr_claim_at timestamptz,
  payment_link_id text unique,
  qr text,
  paid_at timestamptz,
  check ((payment_link_id is null)=(qr is null)),
  check (paid_at is null or payment_link_id is not null)
);
create index gold_qr_orders_created_idx on public.gold_qr_orders (created_at);
alter table public.gold_qr_orders enable row level security;
revoke all on public.gold_qr_orders from public, anon, authenticated;
grant select, insert, update on public.gold_qr_orders to service_role;
-- Used only to allocate unique merchant order codes shared by both products.
grant usage on sequence public.locket_orders_order_code_seq to service_role;

create function public.reserve_gold_qr_order(p_request uuid,p_plan text,p_amount integer)
returns setof public.gold_qr_orders language plpgsql security invoker set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(91832967);
  if exists(select 1 from public.gold_qr_orders where request_id=p_request) then
    return query select * from public.gold_qr_orders where request_id=p_request;
    return;
  end if;
  if not exists(select 1 from public.gold_qr_checkout_control where singleton and enabled) then return; end if;
  if (select count(*) from public.gold_qr_orders where created_at > now()-interval '1 minute') >= 20 then return; end if;
  return query insert into public.gold_qr_orders(request_id,plan,amount)
    values(p_request,p_plan,p_amount) returning *;
end;
$$;
revoke all on function public.reserve_gold_qr_order(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.reserve_gold_qr_order(uuid,text,integer) to service_role;
