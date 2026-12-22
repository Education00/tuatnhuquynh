set local lock_timeout='3s';

-- PostgreSQL ARE regex quantifiers cap at 255, so {1,2044} throws 2201B.
-- Enforce the 2048-character cap with length() and validate the character class with +.
create or replace function public.gold_auth_save_challenge(p_owner uuid, p_session_token text, p_username text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
  v_expires timestamptz;
begin
  if p_owner is null or p_session_token is null or length(p_session_token) > 2048
     or p_session_token !~ '^lkt_[!-~]+$'
     or p_username is null or p_username !~ '^[A-Za-z0-9_.-]{1,64}$' then
    return jsonb_build_object('error', 'invalid_request');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('gold_auth:' || p_owner::text, 0));
  delete from vault.secrets s
    using public.gold_auth_challenges c
    where c.user_id = p_owner and c.consumed_at is null
      and s.name = 'gold_challenge_' || c.id::text;
  update public.gold_auth_challenges
    set consumed_at = now(), phone_hash = null
    where user_id = p_owner and consumed_at is null;
  insert into public.gold_auth_challenges(user_id, username)
    values (p_owner, p_username)
    returning id, expires_at into v_id, v_expires;
  perform vault.create_secret(p_session_token, 'gold_challenge_' || v_id::text, 'Temporary Zio Locket login session');
  return jsonb_build_object('challengeId', v_id, 'username', p_username, 'expiresAt', v_expires);
end $$;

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
  update public.gold_account_connections set revoked_at = now()
    where user_id = p_owner and revoked_at is null;
  insert into public.gold_account_connections(user_id, username, valid_until)
    values (p_owner, p_username, p_valid_until)
    returning id into v_id;
  perform vault.create_secret(p_account_token, 'gold_account_' || v_id::text, 'Zio Locket Gold account token');
  return jsonb_build_object('state', 'ready', 'connectionId', v_id, 'username', p_username);
end $$;

revoke all on function
  public.gold_auth_save_challenge(uuid,text,text),
  public.gold_auth_store_connection(uuid,uuid,text,text,timestamptz)
from public, anon, authenticated;

grant execute on function
  public.gold_auth_save_challenge(uuid,text,text),
  public.gold_auth_store_connection(uuid,uuid,text,text,timestamptz)
to service_role;
