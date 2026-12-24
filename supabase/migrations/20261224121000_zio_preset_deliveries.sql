-- Reusable DNS preset delivery backed by an existing ready order so no token is
-- hardcoded in source control and the override can be toggled off via SQL.
create table public.zio_preset_deliveries(
  product text primary key,
  kind text not null default 'dns' check (kind = 'dns'),
  source_order_code bigint not null references public.zio_orders(order_code),
  enabled boolean not null default true,
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.zio_preset_deliveries enable row level security;
revoke all on public.zio_preset_deliveries from public, anon, authenticated, service_role;

insert into public.zio_preset_deliveries(product, kind, source_order_code, enabled)
select '50in1', 'dns', 783460083, true
where exists (
  select from public.zio_orders
  where order_code = 783460083 and kind = 'dns' and product = '50in1' and state = 'ready' and delivery is not null
);

create function public.zio_preset_delivery(p_kind text, p_product text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select z.delivery
  from public.zio_preset_deliveries p
  join public.zio_orders z on z.order_code = p.source_order_code
  where p.enabled
    and p.kind = p_kind
    and p.product = p_product
    and z.kind = p.kind
    and z.product = p.product
    and z.state = 'ready'
    and z.delivery is not null
  limit 1;
$$;
revoke all on function public.zio_preset_delivery(text, text) from public, anon, authenticated;
grant execute on function public.zio_preset_delivery(text, text) to service_role;
