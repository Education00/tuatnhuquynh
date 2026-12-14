-- Run once per project after deploying reconcile-payments. Set the project URL first.
select cron.schedule('shop-payment-reconciliation','*/5 * * * *',$job$
  select net.http_post(
    url:='https://kvhqzctzfaukormgtbov.supabase.co/functions/v1/reconcile-payments',
    headers:=jsonb_build_object('Content-Type','application/json','X-Reconcile-Key',decrypted_secret),
    body:='{}'::jsonb,timeout_milliseconds:=25000
  ) from vault.decrypted_secrets
    where name='shop_reconciliation_key' and (exists(
      select 1 from public.due_shop_payments where last_check<now()-interval '2 minutes'
    ) or exists(
      select 1 from public.locket_orders where paid_at is not null and mod_state='queued'
    ));
$job$);
