-- The scheduler runs in Supabase. Only postgres can read this queue directly.
create view public.due_shop_payments with (security_invoker=true) as
  select 'gold_qr_orders' as source,order_code as code,coalesce(checked_at,qr_claim_at) as last_check
  from public.gold_qr_orders where paid_at is null and wallet_paid_at is null and closed_at is null
    and qr_claim_at is not null and (created_at>now()-interval '2 days' or checked_at is null)
  union all
  select 'locket_orders',order_code,coalesce(checked_at,created_at)
  from public.locket_orders where paid_at is null and closed_at is null and payment_link_id is not null
    and (created_at>now()-interval '2 days' or checked_at is null)
  union all
  select 'wallet_topups',order_code,coalesce(checked_at,created_at)
  from public.wallet_topups where paid_at is null and closed_at is null and payment_link_id is not null
    and (created_at>now()-interval '2 days' or checked_at is null);
revoke all on public.due_shop_payments from public,anon,authenticated,service_role;

create function public.payment_reconciliation_batch(job_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare batch jsonb;
begin
  if job_key is null or not exists (
    select 1 from vault.decrypted_secrets where name='shop_reconciliation_key' and decrypted_secret=job_key
  ) then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(t)),'[]') into batch from (
    select source,code from public.due_shop_payments where last_check<now()-interval '2 minutes'
    order by last_check,code limit 10
  ) t;
  -- Defer retries on provider outages so one broken link cannot starve the queue.
  update public.gold_qr_orders set checked_at=now() where order_code in
    (select (r->>'code')::bigint from jsonb_array_elements(batch) r where r->>'source'='gold_qr_orders');
  update public.locket_orders set checked_at=now() where order_code in
    (select (r->>'code')::bigint from jsonb_array_elements(batch) r where r->>'source'='locket_orders');
  update public.wallet_topups set checked_at=now() where order_code in
    (select (r->>'code')::bigint from jsonb_array_elements(batch) r where r->>'source'='wallet_topups');
  return batch;
end $$;
revoke all on function public.payment_reconciliation_batch(text) from public,anon,authenticated;
grant execute on function public.payment_reconciliation_batch(text) to service_role;
