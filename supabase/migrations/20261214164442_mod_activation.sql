-- NULL keeps historical and manually fulfilled orders out of automation.
alter table public.locket_orders
  add column mod_state text check (mod_state in ('queued','sending','ready','review')),
  add column mod_started_at timestamptz,
  add column mod_links jsonb,
  add constraint mod_paid_before_dispatch check (
    mod_state is null or mod_state = 'queued' or paid_at is not null
  );
create index mod_activation_due on public.locket_orders(paid_at)
  where paid_at is not null and mod_state = 'queued';
