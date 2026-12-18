-- A queued order must already be paid (zio_orders_check1).
alter table public.zio_orders
  add column gold_list_amount integer,
  drop constraint zio_orders_state_check,
  add constraint zio_orders_state_check check (state in ('unpaid','queued','sending','pending','ready','review','closed')),
  add constraint zio_queue_payload check (state <> 'queued' or
    case when kind='gold' then customer_input is not null and gold_list_amount is not null
         else payment_link_id is not null and gold_list_amount is null end);

-- Paid orders remain eligible after the 48-hour payment reconciliation window.
create or replace function public.zio_due(job_key text) returns setof public.zio_orders
language plpgsql security definer set search_path='' as $$
begin
  if not exists (select from vault.decrypted_secrets where name='shop_reconciliation_key'
                 and decrypted_secret=job_key) then return; end if;
  return query update public.zio_orders set checked_at=now()
   where id in (select id from public.zio_orders
      where (state in ('queued','pending') or
          (state='unpaid' and payment_link_id is not null and created_at>now()-interval '2 days')) and checked_at<now()-interval '1 minute'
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
    select from public.zio_orders where (state in ('queued','pending') or
          (state='unpaid' and payment_link_id is not null and created_at>now()-interval '2 days')) and checked_at<now()-interval '1 minute');
$job$);
