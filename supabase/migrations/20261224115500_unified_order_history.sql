-- Show all owned orders (Gold, Mod, DNS, shop, 0d, and expired trials) in a single
-- paginated history feed while keeping private links off non-ready or expired rows.
create or replace function public.my_order_history(before_code bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base_orders as (
    select
      o.order_code, o.plan, o.amount, o.created_at, o.expires_at, o.paid_at,
      o.checkout_token, o.stars, m.locket_handle, m.mod_state, z.state as zio_state,
      m.mod_links->>'dns_install_url' as dns_install_url,
      m.mod_links->>'dns_guide_url' as dns_guide_url,
      null::uuid as zio_id,
      null::text as zio_kind,
      null::text as zio_title,
      null::text as zio_method,
      0 as zio_discount,
      null::jsonb as shop_items
    from public.my_orders(before_code) o
    left join public.zio_orders z on z.kind='gold' and z.order_code=o.order_code
      and z.user_id=(select auth.uid()) and o.plan=z.product
    left join public.locket_orders m on m.order_code = o.order_code
      and m.checkout_token = o.checkout_token and m.user_id = (select auth.uid())
      and m.paid_at is not null and m.mod_state in ('ready','refunded')
  ), zio_items as (
    select
      z.order_code,
      'zio-' || z.kind as plan,
      z.amount,
      z.created_at,
      case when z.state = 'unpaid' then z.created_at + interval '15 minutes' else null end as expires_at,
      z.paid_at,
      null::uuid as checkout_token,
      null::smallint as stars,
      null::text as locket_handle,
      null::text as mod_state,
      z.state as zio_state,
      case when z.state = 'ready' and z.kind = 'dns' then z.delivery->>'safariQuickInstall' else null end as dns_install_url,
      case when z.state = 'ready' and z.kind = 'dns' then z.delivery->>'dohUrl' else null end as dns_guide_url,
      z.id as zio_id,
      z.kind as zio_kind,
      z.title as zio_title,
      z.payment_method as zio_method,
      coalesce(z.discount_amount, 0) as zio_discount,
      case when z.state = 'ready' and z.kind = 'shop' then z.delivery->'items' else null end as shop_items
    from public.zio_orders z
    where z.kind in ('dns', 'shop')
      and z.user_id = (select auth.uid())
      and (before_code is null or z.order_code < before_code)
    order by z.order_code desc
    limit 21
  ), orders as (
    select * from (
      select * from base_orders
      union all
      select * from zio_items
    ) merged
    order by order_code desc
    limit 21
  ), trials as (
    select
      'trial' as plan,
      t.created_at,
      coalesce(t.expires_at, t.created_at + interval '72 hours') as expires_at,
      case when coalesce(t.expires_at, t.created_at + interval '72 hours') > now()
           then t.links->>'dns_install_url' else null end as dns_install_url,
      case when coalesce(t.expires_at, t.created_at + interval '72 hours') > now()
           then t.links->>'dns_guide_url' else null end as dns_guide_url
    from public.mod_trials t
    where before_code is null
      and not t.recovery_pending
      and t.links is not null
      and (t.receipt_account_id = (select auth.uid()) or t.owner_id = (select auth.uid()))
    order by t.created_at desc
  )
  select jsonb_build_object(
    'orders', coalesce((select jsonb_agg(o order by o.order_code desc) from orders o), '[]'::jsonb),
    'trials', coalesce((select jsonb_agg(t order by t.created_at desc) from trials t), '[]'::jsonb)
  );
$$;
