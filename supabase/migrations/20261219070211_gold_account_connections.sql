-- Retire invitation writes without deleting any existing customer data.
revoke insert, update on public.gold_recipients from authenticated;
revoke execute on function public.reserve_linked_gold_order(uuid,text,text,integer,uuid,text) from service_role;

-- Only a trusted provider authorization may provision this binding. Each new
-- authorization gets a new UUID. Browser clients cannot create or modify it.
create table public.gold_account_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_.-]{1,64}$'),
  valid_until timestamptz not null,
  revoked_at timestamptz
);
create unique index gold_one_current_account on public.gold_account_connections (user_id)
  where revoked_at is null;
alter table public.gold_account_connections enable row level security;
revoke all on public.gold_account_connections from public,anon,authenticated,service_role;
alter table public.gold_qr_orders add column gold_connection_id uuid;

-- No account tokens in the status response, order tables or receipts.
create function public.gold_account_status(p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce((
    select jsonb_build_object('state','ready','connectionId',c.id,'username',c.username)
    from public.gold_account_connections c
    join vault.decrypted_secrets v on v.name = 'gold_account_' || c.id::text
    where c.user_id=p_owner and c.revoked_at is null
      and c.valid_until > statement_timestamp()
      and v.decrypted_secret ~ '^acc_[!-~]+$'
  ),jsonb_build_object('state','unlinked'))
$$;

create function public.reserve_account_gold_order(
 p_request uuid, p_plan text, p_coupon text, p_expected_amount integer, p_owner uuid, p_connection uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform 1 from public.gold_account_connections where id=p_connection and user_id=p_owner
    and revoked_at is null and valid_until > now()+interval '15 minutes' for share;
  if not found or (public.gold_account_status(p_owner)->>'connectionId') is distinct from p_connection::text
    then return jsonb_build_object('error','gold_not_open'); end if;
  result := public.reserve_gold_qr_order_v3(p_request,p_plan,p_coupon,p_expected_amount,p_owner);
  if result ? 'error' then return result; end if;
  if result->'order'->>'gold_connection_id' is null then
    update public.gold_qr_orders set gold_connection_id=p_connection
      where request_id=p_request and user_id=p_owner and gold_connection_id is null and recipient_link is null;
    if not found then raise exception 'Gold account mismatch'; end if;
  elsif result->'order'->>'gold_connection_id' is distinct from p_connection::text then
    return jsonb_build_object('error','order_conflict');
  end if;
  return result;
end $$;

-- Resolve the supplier token only after a worker has claimed a paid order.
create function public.gold_fulfillment_token(p_order uuid) returns text
language sql stable security definer set search_path='' as $$
  select v.decrypted_secret
    from public.zio_orders z
    join public.gold_qr_orders g on g.request_id=z.gold_id and g.user_id=z.user_id
      and g.order_code=z.order_code and g.plan=z.product
    join public.gold_account_connections c on c.id=g.gold_connection_id and c.user_id=g.user_id
    join vault.decrypted_secrets v on v.name='gold_account_' || c.id::text
    where z.id=p_order and z.state='sending' and z.kind='gold' and z.paid_at is not null
      and z.customer_input=c.id::text and g.zio_eligible and (g.paid_at is not null or g.wallet_paid_at is not null)
      and c.revoked_at is null and c.valid_until > statement_timestamp()
      and v.decrypted_secret ~ '^acc_[!-~]+$'
$$;
revoke all on function public.gold_account_status(uuid), public.reserve_account_gold_order(uuid,text,text,integer,uuid,uuid),
  public.gold_fulfillment_token(uuid) from public,anon,authenticated;
grant execute on function public.gold_account_status(uuid), public.reserve_account_gold_order(uuid,text,text,integer,uuid,uuid),
  public.gold_fulfillment_token(uuid) to service_role;
