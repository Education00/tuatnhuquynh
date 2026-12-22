set local lock_timeout='3s';

-- Purge revoked gold_account_<id> tokens from Supabase Vault when disconnecting
-- or replacing a linked Zio Locket Gold account. Keep length() check (avoid 2201B).
delete from vault.secrets s
  using public.gold_account_connections c
  where c.revoked_at is not null
    and s.name = 'gold_account_' || c.id::text;

create or replace function public.gold_auth_store_connection(
  p_owner uuid, p_challenge uuid, p_account_token text, p_username text, p_valid_until timestamptz
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
begin
  if p_owner is null or p_account_token is null or length(p_account_token) > 2048
     or p_account_token !~ '^acc_[!-~]+$'
     or p_username is null or p_username !~ '^[A-Za-z0-9_.-]{1,64}$'
     or p_valid_until is null or p_valid_until <= now() + interval '15 minutes' then
    return jsonb_build_object('error', 'invalid_token');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('gold_auth:' || p_owner::text, 0));
  if p_challenge is not null then
    delete from vault.secrets where name = 'gold_challenge_' || p_challenge::text
      and exists(select 1 from public.gold_auth_challenges where id = p_challenge and user_id = p_owner);
  end if;
  delete from vault.secrets s
    using public.gold_auth_challenges c
    where c.user_id = p_owner and c.consumed_at is null
      and s.name = 'gold_challenge_' || c.id::text;
  update public.gold_auth_challenges set consumed_at = now(), phone_hash = null
    where user_id = p_owner and consumed_at is null;
  delete from vault.secrets s
    using public.gold_account_connections c
    where c.user_id = p_owner and c.revoked_at is null
      and s.name = 'gold_account_' || c.id::text;
  update public.gold_account_connections set revoked_at = now()
    where user_id = p_owner and revoked_at is null;
  insert into public.gold_account_connections(user_id, username, valid_until)
    values (p_owner, p_username, p_valid_until)
    returning id into v_id;
  perform vault.create_secret(p_account_token, 'gold_account_' || v_id::text, 'Zio Locket Gold account token');
  return jsonb_build_object('state', 'ready', 'connectionId', v_id, 'username', p_username);
end $$;

create or replace function public.gold_account_disconnect(p_owner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_owner is null then return jsonb_build_object('state', 'unlinked'); end if;
  perform pg_advisory_xact_lock(hashtextextended('gold_auth:' || p_owner::text, 0));
  delete from vault.secrets s
    using public.gold_auth_challenges c
    where c.user_id = p_owner and c.consumed_at is null
      and s.name = 'gold_challenge_' || c.id::text;
  update public.gold_auth_challenges set consumed_at = now(), phone_hash = null
    where user_id = p_owner and consumed_at is null;
  delete from vault.secrets s
    using public.gold_account_connections c
    where c.user_id = p_owner and c.revoked_at is null
      and s.name = 'gold_account_' || c.id::text;
  update public.gold_account_connections set revoked_at = now()
    where user_id = p_owner and revoked_at is null;
  return jsonb_build_object('state', 'unlinked');
end $$;

revoke all on function
  public.gold_auth_store_connection(uuid,uuid,text,text,timestamptz),
  public.gold_account_disconnect(uuid)
from public, anon, authenticated;

grant execute on function
  public.gold_auth_store_connection(uuid,uuid,text,text,timestamptz),
  public.gold_account_disconnect(uuid)
to service_role;
