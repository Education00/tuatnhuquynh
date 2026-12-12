create table public.locket_orders (
  order_code bigint generated always as identity (start with 1000000 maxvalue 9999999999) primary key,
  request_id uuid not null unique,
  plan text not null check (plan in ('year','lifetime')),
  amount integer generated always as (case plan when 'year' then 20000 when 'lifetime' then 30000 end) stored,
  payment_link_id text unique, checkout_url text,
  paid_at timestamptz, created_at timestamptz not null default now()
);
alter table public.locket_orders enable row level security;
revoke all on public.locket_orders from public, anon, authenticated;
grant select, insert, update on public.locket_orders to service_role;
grant usage on sequence public.locket_orders_order_code_seq to service_role;
