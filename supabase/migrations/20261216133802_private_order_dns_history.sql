-- Keep the checkout cursor and the original my_orders API intact. Only an
-- authenticated owner may see the saved install link, never the provider payload.
create function public.my_order_history(before_code bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with orders as (
    select o.*, m.locket_handle,
      m.mod_links->>'dns_install_url' as dns_install_url,
      m.mod_links->>'dns_guide_url' as dns_guide_url
    from public.my_orders(before_code) o
    left join public.locket_orders m on m.order_code = o.order_code
      and m.checkout_token = o.checkout_token and m.user_id = (select auth.uid())
      and m.paid_at is not null and m.mod_state = 'ready'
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
revoke all on function public.my_order_history(bigint) from public, anon, authenticated;
grant execute on function public.my_order_history(bigint) to authenticated;
