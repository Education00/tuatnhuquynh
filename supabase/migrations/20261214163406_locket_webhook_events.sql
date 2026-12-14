create table public.locket_webhook_events (
  body_hash text primary key,
  received_at timestamptz not null default now(),
  payload jsonb not null
);
alter table public.locket_webhook_events enable row level security;
revoke all on public.locket_webhook_events from public, anon, authenticated;
grant insert, select on public.locket_webhook_events to service_role;
