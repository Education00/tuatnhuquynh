set local lock_timeout='3s';

-- Short-lived login/OTP challenges for Zio original Locket Gold.
-- Passwords, OTPs and raw phone numbers are never stored here.
-- Temporary session tokens (lkt_...) live only in Supabase Vault until consumed or expired.
create table public.gold_auth_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_.-]{1,64}$'),
  phone_hash text check (phone_hash is null or phone_hash ~ '^[a-f0-9]{64}$'),
  phone_masked text check (phone_masked is null or length(phone_masked) <= 24),
  last_sent_at timestamptz,
  send_count smallint not null default 0 check (send_count between 0 and 5),
  verify_attempts smallint not null default 0 check (verify_attempts between 0 and 5),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  consumed_at timestamptz
);
create index gold_auth_challenges_user_created on public.gold_auth_challenges(user_id, created_at desc);
alter table public.gold_auth_challenges enable row level security;
revoke all on public.gold_auth_challenges from public, anon, authenticated, service_role;

-- Timestamp-only rate limiting ledger for Locket login attempts (no credentials stored).
create table public.gold_auth_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index gold_auth_attempts_user_time on public.gold_auth_attempts(user_id, created_at desc);
alter table public.gold_auth_attempts enable row level security;
revoke all on public.gold_auth_attempts from public, anon, authenticated, service_role;

create function public.gold_auth_begin_login(p_owner uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_owner is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('gold_auth:' || p_owner::text, 0));
  delete from public.gold_auth_attempts where user_id = p_owner and created_at < now() - interval '1 hour';
  if (select count(*) from public.gold_auth_attempts where user_id = p_owner and created_at > now() - interval '15 minutes') >= 10 then
    return false;
  end if;
  insert into public.gold_auth_attempts(user_id) values (p_owner);
  return true;
end $$;

create function public.gold_auth_save_challenge(p_owner uuid, p_session_token text, p_username text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
  v_expires timestamptz;
begin
  if p_owner is null or p_session_token is null or p_session_token !~ '^lkt_[!-~]{1,2044}$'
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

create function public.gold_auth_claim_otp_send(
  p_owner uuid, p_challenge uuid, p_phone_hash text, p_phone_masked text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c public.gold_auth_challenges;
  v_token text;
  v_wait integer;
begin
  if p_owner is null or p_challenge is null or p_phone_hash is null or p_phone_hash !~ '^[a-f0-9]{64}$'
     or p_phone_masked is null or length(p_phone_masked) > 24 then
    return jsonb_build_object('error', 'invalid_phone');
  end if;
  select * into c from public.gold_auth_challenges
    where id = p_challenge and user_id = p_owner and consumed_at is null and expires_at > now()
    for update;
  if not found then return jsonb_build_object('error', 'auth_expired'); end if;
  if c.send_count >= 5 then return jsonb_build_object('error', 'rate_limited'); end if;
  if c.last_sent_at is not null and c.last_sent_at > now() - interval '30 seconds' then
    v_wait := greatest(1, ceil(extract(epoch from (c.last_sent_at + interval '30 seconds' - now())))::integer);
    return jsonb_build_object('error', 'resend_wait', 'retryAfter', v_wait);
  end if;
  select v.decrypted_secret into v_token
    from vault.decrypted_secrets v
    where v.name = 'gold_challenge_' || c.id::text and v.decrypted_secret ~ '^lkt_[!-~]+$';
  if v_token is null then return jsonb_build_object('error', 'auth_expired'); end if;
  update public.gold_auth_challenges
    set phone_hash = p_phone_hash, phone_masked = p_phone_masked, last_sent_at = now(), send_count = send_count + 1
    where id = c.id;
  return jsonb_build_object('sessionToken', v_token, 'username', c.username, 'phoneMasked', p_phone_masked);
end $$;

create function public.gold_auth_release_send(p_owner uuid, p_challenge uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.gold_auth_challenges
    set last_sent_at = null, phone_hash = null, phone_masked = null
    where id = p_challenge and user_id = p_owner and consumed_at is null;
end $$;

create function public.gold_auth_claim_otp_verify(
  p_owner uuid, p_challenge uuid, p_phone_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c public.gold_auth_challenges;
  v_token text;
begin
  if p_owner is null or p_challenge is null or p_phone_hash is null or p_phone_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('error', 'invalid_otp');
  end if;
  select * into c from public.gold_auth_challenges
    where id = p_challenge and user_id = p_owner and consumed_at is null and expires_at > now()
    for update;
  if not found then return jsonb_build_object('error', 'auth_expired'); end if;
  if c.phone_hash is null then return jsonb_build_object('error', 'phone_not_sent'); end if;
  if c.phone_hash is distinct from p_phone_hash then return jsonb_build_object('error', 'phone_mismatch'); end if;
  if c.verify_attempts >= 5 then
    delete from vault.secrets where name = 'gold_challenge_' || c.id::text;
    update public.gold_auth_challenges set consumed_at = now(), phone_hash = null where id = c.id;
    return jsonb_build_object('error', 'auth_expired');
  end if;
  select v.decrypted_secret into v_token
    from vault.decrypted_secrets v
    where v.name = 'gold_challenge_' || c.id::text and v.decrypted_secret ~ '^lkt_[!-~]+$';
  if v_token is null then return jsonb_build_object('error', 'auth_expired'); end if;
  update public.gold_auth_challenges set verify_attempts = verify_attempts + 1 where id = c.id;
  return jsonb_build_object('sessionToken', v_token, 'username', c.username, 'attemptsLeft', 4 - c.verify_attempts);
end $$;

create function public.gold_auth_clear_challenge(p_owner uuid, p_challenge uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_owner is null or p_challenge is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('gold_auth:' || p_owner::text, 0));
  if exists(select 1 from public.gold_auth_challenges where id = p_challenge and user_id = p_owner) then
    delete from vault.secrets where name = 'gold_challenge_' || p_challenge::text;
    update public.gold_auth_challenges set consumed_at = now(), phone_hash = null
      where id = p_challenge and user_id = p_owner and consumed_at is null;
  end if;
end $$;

create function public.gold_auth_store_connection(
  p_owner uuid, p_challenge uuid, p_account_token text, p_username text, p_valid_until timestamptz
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
begin
  if p_owner is null or p_account_token is null or p_account_token !~ '^acc_[!-~]{1,2044}$'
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

create function public.gold_account_disconnect(p_owner uuid)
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
  update public.gold_account_connections set revoked_at = now()
    where user_id = p_owner and revoked_at is null;
  return jsonb_build_object('state', 'unlinked');
end $$;

revoke all on function
  public.gold_auth_begin_login(uuid),
  public.gold_auth_save_challenge(uuid,text,text),
  public.gold_auth_claim_otp_send(uuid,uuid,text,text),
  public.gold_auth_release_send(uuid,uuid),
  public.gold_auth_claim_otp_verify(uuid,uuid,text),
  public.gold_auth_clear_challenge(uuid,uuid),
  public.gold_auth_store_connection(uuid,uuid,text,text,timestamptz),
  public.gold_account_disconnect(uuid)
from public, anon, authenticated;

grant execute on function
  public.gold_auth_begin_login(uuid),
  public.gold_auth_save_challenge(uuid,text,text),
  public.gold_auth_claim_otp_send(uuid,uuid,text,text),
  public.gold_auth_release_send(uuid,uuid),
  public.gold_auth_claim_otp_verify(uuid,uuid,text),
  public.gold_auth_clear_challenge(uuid,uuid),
  public.gold_auth_store_connection(uuid,uuid,text,text,timestamptz),
  public.gold_account_disconnect(uuid)
to service_role;
