-- Allow newly registered users (within 24h, before any activation) to enter
-- a friend's referral code during profile setup if they did not arrive via a /ref/ link.
create function ha_invites.bind_setup(p_code text, p_device uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  me record;
  inviter uuid;
  clean text;
  browser_key text;
  ok boolean;
  denied constant jsonb := '{"status":"ineligible"}'::jsonb;
begin
  if p_device is null or p_code is null then return denied; end if;
  clean := trim(p_code);
  if length(clean) > 64 then return denied; end if;
  select * into me from ha_invites.identity();
  if me.id is null or me.network is null or me.signed_up is null
     or not exists(select 1 from public.customer_accounts where user_id = me.id)
  then return denied; end if;
  if me.signed_up < clock_timestamp() - interval '24 hours' then
    return '{"status":"expired"}'::jsonb;
  end if;

  perform pg_advisory_xact_lock(823001, 1);
  if clean ~ '^[0-9a-fA-F]{10}$' then
    select user_id into inviter from ha_invites.members where invite_code = upper(clean);
  elsif clean ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    select user_id into inviter from ha_invites.members where code = clean::uuid;
  else
    return denied;
  end if;
  if inviter is null or inviter = me.id then return denied; end if;

  if exists(select 1 from ha_invites.members where user_id = me.id) then
    if exists(select 1 from ha_invites.members where user_id = me.id and invited_by = inviter and eligible)
      then return '{"status":"bound"}'::jsonb; end if;
    return denied;
  end if;
  if exists(select 1 from ha_invites.deliveries where buyer = me.id) then
    return denied;
  end if;

  browser_key := ha_invites.digest('browser:' || p_device::text);
  ok := not exists(select 1 from ha_invites.members m
                     where m.network = me.network or m.browser = browser_key or m.mailbox = me.mailbox)
        and not exists(select 1 from auth.sessions s where s.user_id = inviter and ha_invites.network_key(s.ip) = me.network)
        and not exists(select 1 from auth.users u where u.id <> me.id and u.created_at <= me.signed_up
                       and u.email_confirmed_at is not null and ha_invites.mail_key(u.email) = me.mailbox);

  insert into ha_invites.members(user_id, joined_at, invited_by, eligible, network, browser, mailbox)
    values(me.id, me.signed_up, inviter, ok, me.network, browser_key, me.mailbox);
  return case when ok then '{"status":"bound"}'::jsonb else denied end;
end $$;

create function public.referral_bind_setup(p_code text, p_device uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select ha_invites.bind_setup(p_code, p_device)
$$;

revoke all on function ha_invites.bind_setup(text, uuid), public.referral_bind_setup(text, uuid)
  from public, anon, authenticated;
grant execute on function ha_invites.bind_setup(text, uuid), public.referral_bind_setup(text, uuid)
  to authenticated;
