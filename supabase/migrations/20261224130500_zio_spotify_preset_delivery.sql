-- Attach the owner-confirmed unused Spotify DNS order (#783460064) as a
-- low-balance fallback exclusively for kind='dns', product='spotify'.
insert into public.zio_preset_deliveries(product, kind, source_order_code, enabled)
select 'spotify', 'dns', 783460064, true
where exists (
  select from public.zio_orders
  where order_code = 783460064 and kind = 'dns' and product = 'spotify' and state = 'ready' and delivery is not null
)
on conflict (product) do update
  set source_order_code = excluded.source_order_code,
      enabled = excluded.enabled,
      updated_at = clock_timestamp();
