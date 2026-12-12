create table public.wallet_topups (
  order_code bigint primary key default nextval('public.locket_orders_order_code_seq'),
  user_id uuid not null references auth.users(id),
  amount integer not null check(amount between 10000 and 10000000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  payment_link_id text unique,
  checkout_url text,
  paid_at timestamptz
);
create index wallet_topups_history on public.wallet_topups(user_id, created_at desc);
alter table public.wallet_topups enable row level security;
revoke all on public.wallet_topups from public, anon, authenticated;
grant select on public.wallet_topups to authenticated;
grant select, insert, update on public.wallet_topups to service_role;
create policy wallet_owner_read on public.wallet_topups for select to authenticated using (user_id = (select auth.uid()));

create function public.my_wallet_balance() returns bigint
language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(amount),0) from public.wallet_topups where user_id = (select auth.uid()) and paid_at is not null;
$$;
revoke all on function public.my_wallet_balance() from public, anon;
grant execute on function public.my_wallet_balance() to authenticated;

create function public.reserve_wallet_topup(owner_id uuid, requested_amount integer)
returns public.wallet_topups language plpgsql security invoker set search_path = '' as $$
declare entry public.wallet_topups;
begin
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  select * into entry from public.wallet_topups where user_id = owner_id and amount = requested_amount
    and paid_at is null and expires_at > now() order by created_at desc limit 1;
  if found then return entry; end if;
  if (select count(*) from public.wallet_topups where user_id = owner_id and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'topup_rate_limit';
  end if;
  insert into public.wallet_topups(user_id,amount) values(owner_id,requested_amount) returning * into entry;
  return entry;
end;
$$;
revoke all on function public.reserve_wallet_topup(uuid,integer) from public, anon, authenticated;
grant execute on function public.reserve_wallet_topup(uuid,integer) to service_role;
