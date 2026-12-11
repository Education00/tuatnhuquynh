-- Gold wallet charges are disabled until UI and auth gates have been verified.
alter table public.gold_qr_checkout_control
  add column wallet_enabled boolean not null default false;

alter table public.gold_qr_orders add column wallet_paid_at timestamptz;
alter table public.gold_qr_orders add constraint gold_wallet_qr_exclusive
  check (wallet_paid_at is null or (qr_claim_at is null and payment_link_id is null and paid_at is null));

create table public.gold_wallet_debits (
  order_code bigint primary key references public.gold_qr_orders(order_code),
  user_id uuid not null references auth.users(id),
  amount integer not null check (amount > 0),
  created_at timestamptz not null default now()
);
create index gold_wallet_debits_owner on public.gold_wallet_debits(user_id,created_at desc);
alter table public.gold_wallet_debits enable row level security;
revoke all on public.gold_wallet_debits from public,anon,authenticated;
grant select on public.gold_wallet_debits to authenticated;
grant select,insert on public.gold_wallet_debits to service_role;
create policy gold_wallet_debits_owner on public.gold_wallet_debits for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.my_wallet_balance() returns bigint
language sql stable security invoker set search_path='' as $$
  select coalesce((select sum(amount) from public.wallet_topups
    where user_id=(select auth.uid()) and paid_at is not null),0)
  - coalesce((select sum(amount) from public.gold_wallet_debits
    where user_id=(select auth.uid())),0);
$$;

create function public.my_wallet_balance_for_service(p_owner uuid) returns bigint
language sql stable security invoker set search_path='' as $$
  select coalesce((select sum(amount) from public.wallet_topups where user_id=p_owner and paid_at is not null),0)
   - coalesce((select sum(amount) from public.gold_wallet_debits where user_id=p_owner),0);
$$;
revoke all on function public.my_wallet_balance_for_service(uuid) from public,anon,authenticated;
grant execute on function public.my_wallet_balance_for_service(uuid) to service_role;

create function public.pay_gold_from_wallet(p_token uuid,p_owner uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  o public.gold_qr_orders;
  debit public.gold_wallet_debits;
  funds bigint;
begin
  if p_owner is null or p_token is null then return jsonb_build_object('state','not_found'); end if;
  select * into o from public.gold_qr_orders where checkout_token=p_token for update;
  if not found then return jsonb_build_object('state','not_found'); end if;
  if o.paid_at is not null or o.wallet_paid_at is not null then
    select * into debit from public.gold_wallet_debits where order_code=o.order_code and user_id=p_owner;
    if found then return jsonb_build_object('state','paid','code',o.order_code,'amount',o.amount); end if;
    return jsonb_build_object('state','unavailable');
  end if;
  if not exists(select 1 from public.gold_qr_checkout_control where singleton and enabled and wallet_enabled) then
    return jsonb_build_object('state','disabled');
  end if;
  if o.qr_claim_at is not null or o.payment_link_id is not null or o.expires_at<=clock_timestamp() then
    return jsonb_build_object('state','unavailable');
  end if;
  -- Serialize debits for the same owner, even across different orders.
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
  if o.expires_at<=clock_timestamp() then return jsonb_build_object('state','unavailable'); end if;
  select public.my_wallet_balance_for_service(p_owner) into funds;
  if funds<o.amount then return jsonb_build_object('state','insufficient','balance',funds); end if;
  insert into public.gold_wallet_debits(order_code,user_id,amount) values(o.order_code,p_owner,o.amount);
  update public.gold_qr_orders set wallet_paid_at=clock_timestamp() where order_code=o.order_code;
  return jsonb_build_object('state','paid','code',o.order_code,'amount',o.amount,'balance',funds-o.amount);
end;
$$;
revoke all on function public.pay_gold_from_wallet(uuid,uuid) from public,anon,authenticated;
grant execute on function public.pay_gold_from_wallet(uuid,uuid) to service_role;
