-- Keep old prices and receipts untouched. New Mod orders snapshot the agreed selling price.
alter table public.locket_orders
  add column mod_uid text,
  drop constraint locket_orders_plan_check,
  add constraint locket_orders_plan_check check (plan in ('month','quarter','halfYear','year','lifetime')),
  add constraint mod_requires_uid check (mod_state is null or mod_uid is not null),
  add constraint mod_private_links check (mod_links is null or (paid_at is not null and mod_state = 'ready'));

create or replace function public.set_locket_order_terms() returns trigger language plpgsql set search_path='' as $$
begin
  new.amount := case new.plan when 'month' then 10000 when 'quarter' then 25000
    when 'halfYear' then 45000 when 'year' then 65000 when 'lifetime' then 99000 end;
  update public.locket_transfer_counter set last_number=last_number+1 where singleton=true
    returning last_number into strict new.transfer_number;
  return new;
end $$;

-- A single UID can be claimed once, even across concurrent trial requests.
create table public.mod_trials (
  uid text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  links jsonb
);
alter table public.mod_trials enable row level security;
revoke all on public.mod_trials from public, anon, authenticated;
grant select, insert, update on public.mod_trials to service_role;
create index mod_trials_owner on public.mod_trials(owner_id);
