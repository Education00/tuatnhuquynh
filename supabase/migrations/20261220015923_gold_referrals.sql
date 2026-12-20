-- Invitations are independent of payment, receipt and activation writes.
create schema ha_invites;
revoke all on schema ha_invites from public, anon, authenticated;
create table ha_invites.secrets (
  singleton boolean primary key default true check (singleton),
  key text not null default encode(extensions.gen_random_bytes(32), 'hex')
);
insert into ha_invites.secrets default values;

create table ha_invites.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  code uuid not null unique default gen_random_uuid(),
  joined_at timestamptz not null default clock_timestamp(),
  visit_key text unique,
  invited_by uuid references ha_invites.members(user_id) on delete set null,
  eligible boolean not null default false,
  network text not null,
  browser text not null,
  mailbox text not null,
  check (invited_by is distinct from user_id)
);
create index referral_inviter on ha_invites.members (invited_by);
create unique index referral_one_network on ha_invites.members (network) where eligible;
create unique index referral_one_browser on ha_invites.members (browser) where eligible;
create unique index referral_one_mailbox on ha_invites.members (mailbox) where eligible;

create table ha_invites.claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references ha_invites.members(user_id) on delete cascade,
  network text not null unique,
  browser text not null unique,
  mailbox text not null unique,
  handle text not null check (handle ~ '^[a-z0-9_.-]{1,64}$'),
  friends uuid[] not null check (cardinality(friends) = 3),
  created_at timestamptz not null default clock_timestamp(),
  status text not null default 'pending' check (status in ('pending','approved','rejected','delivered')),
  note text check (length(note) <= 200)
);
create unique index referral_active_recipient on ha_invites.claims(handle) where status <> 'rejected';
create table ha_invites.reviews (
  claim_id uuid references ha_invites.claims(id) on delete cascade,
  action text check (action in ('approve','reject','deliver')),
  actor uuid not null,
  reviewed_at timestamptz not null default clock_timestamp(),
  note text,
  primary key (claim_id,action)
);
alter table ha_invites.secrets enable row level security;
alter table ha_invites.members enable row level security;
alter table ha_invites.claims enable row level security;
alter table ha_invites.reviews enable row level security;

create function ha_invites.digest(value text) returns text language sql stable strict
set search_path='' as $$
  select encode(extensions.hmac(value,key,'sha256'),'hex') from ha_invites.secrets;
$$;
create function ha_invites.network_key(ip inet) returns text language sql stable strict
set search_path='' as $$
  select ha_invites.digest('ip:' || case
    when family(ip)=4 then host(ip)
    when ip <<= inet '::ffff:0:0/96' then host('0.0.0.0'::inet + (ip - inet '::ffff:0:0'))
    else host(network(set_masklen(ip,64))) end);
$$;
create function ha_invites.mail_key(email text) returns text language sql stable strict
set search_path='' as $$
  with address as (select split_part(split_part(lower(trim(email)),'@',1),'+',1) as mailbox,
                          split_part(lower(trim(email)),'@',2) as domain)
  select ha_invites.digest('mail:' || case when domain in ('gmail.com','googlemail.com')
    then replace(mailbox,'.','') || '@gmail.com' else mailbox || '@' || domain end) from address;
$$;

-- Supabase Auth captures the login IP; there is no client-supplied IP field.
create function ha_invites.identity() returns table (
  id uuid, signed_up timestamptz, network text, mailbox text, admin boolean
) language sql stable set search_path='' as $$
  select u.id,u.created_at,ha_invites.network_key(s.ip),ha_invites.mail_key(u.email),
         coalesce(u.raw_app_meta_data @> '{"role":"admin","owner_console":true}'::jsonb,false)
    from auth.users u join auth.sessions s on s.user_id=u.id
    where u.id=auth.uid() and s.id=nullif(auth.jwt()->>'session_id','')::uuid
      and (s.not_after is null or s.not_after > now())
      and u.email_confirmed_at is not null and u.email is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until < now());
$$;

-- Stateless signed visit, issued before signup. Anonymous requests never write a row.
create function ha_invites.visit(p_code uuid) returns jsonb language plpgsql security definer
set search_path='' as $$
declare payload text;
begin
  if not exists(select 1 from ha_invites.members where code=p_code) then return '{}'::jsonb; end if;
  payload := p_code::text || '.' || floor(extract(epoch from clock_timestamp())*1000000)::bigint::text;
  return jsonb_build_object('ticket',payload||'.'||ha_invites.digest('visit:'||payload));
end $$;

create function ha_invites.bind(p_ticket text,p_device uuid) returns jsonb language plpgsql security definer
set search_path='' as $$
declare
  me record; inviter uuid; browser_key text; ok boolean; visited timestamptz;
  denied constant jsonb := '{"status":"ineligible"}'::jsonb;
begin
  if p_device is null or p_ticket is null or length(p_ticket)<>118
    or p_ticket !~ '^[0-9a-f-]{36}[.][0-9]{16}[.][a-f0-9]{64}$'
    or split_part(p_ticket,'.',3)<>ha_invites.digest('visit:'||left(p_ticket,53))
  then return denied; end if;
  visited:=to_timestamp(split_part(p_ticket,'.',2)::double precision/1000000);
  if visited < clock_timestamp()-interval '24 hours' then return '{"status":"expired"}'::jsonb; end if;
  select * into me from ha_invites.identity();
  if me.id is null or me.network is null or me.signed_up is null or me.signed_up<visited
     or not exists(select 1 from public.customer_accounts where user_id=me.id)
  then return denied; end if;

  -- Serialize enrollment only. A failed duplicate check cannot be retried with a different IP.
  perform pg_advisory_xact_lock(823001,1);
  select user_id into inviter from ha_invites.members where code=split_part(p_ticket,'.',1)::uuid;
  if inviter is null or inviter=me.id then return denied; end if;
  if exists(select 1 from ha_invites.members where user_id=me.id) then
    if exists(select 1 from ha_invites.members where user_id=me.id and invited_by=inviter and eligible)
      then return '{"status":"bound"}'::jsonb; end if;
    return denied;
  end if;
  if exists(select 1 from ha_invites.members where visit_key=ha_invites.digest('used:'||p_ticket))
    then return denied; end if;
  browser_key:=ha_invites.digest('browser:'||p_device::text);
  ok:=not exists(select 1 from ha_invites.members m
                   where m.network=me.network or m.browser=browser_key or m.mailbox=me.mailbox)
      and not exists(select 1 from auth.sessions s where s.user_id=inviter and ha_invites.network_key(s.ip)=me.network)
      and not exists(select 1 from auth.users u where u.id<>me.id and u.created_at<=me.signed_up
                     and u.email_confirmed_at is not null and ha_invites.mail_key(u.email)=me.mailbox);
  -- A delayed retry still credits an activation made between signup and binding.
  insert into ha_invites.members(user_id,joined_at,invited_by,eligible,network,browser,mailbox,visit_key)
    values(me.id,me.signed_up,inviter,ok,me.network,browser_key,me.mailbox,ha_invites.digest('used:'||p_ticket));
  return case when ok then '{"status":"bound"}'::jsonb else denied end;
end $$;

-- Rank all successful deliveries before filtering by campaign, including older guest trials.
-- Replaying a receipt, retrying a webhook, reserving a QR and a later upgrade cannot add credit.
create view ha_invites.deliveries with (security_invoker=true) as
  select coalesce(t.receipt_account_id,t.owner_id) as buyer,t.uid as uid,lower(t.locket_handle) as handle,
         'trial' as kind,t.created_at as started,t.created_at as activated_at,'t:'||t.uid as source
    from public.mod_trials t
   where not t.recovery_pending and coalesce(nullif(t.links->>'dns_install_url',''),t.links->>'dns_guide_url','')<>''
  union all
  select o.user_id,o.mod_uid,lower(o.locket_handle),'paid',o.created_at,coalesce(o.mod_started_at,o.paid_at),'m:'||o.order_code
    from public.locket_orders o
   where o.paid_at is not null and o.mod_state='ready' and o.mod_uid is not null
     and coalesce(nullif(o.mod_links->>'dns_install_url',''),o.mod_links->>'dns_guide_url','')<>''
  union all
  select g.user_id,null,lower(c.username),'paid',g.created_at,z.created_at,'g:'||g.order_code
    from public.zio_orders z join public.gold_qr_orders g on g.request_id=z.gold_id and g.user_id=z.user_id
    join public.gold_account_connections c on c.id=g.gold_connection_id and c.user_id=g.user_id
   where z.kind='gold' and z.state='ready' and z.paid_at is not null and (g.paid_at is not null or g.wallet_paid_at is not null);

create view ha_invites.credits with (security_invoker=true) as
with ranked as (
  select d.*,
    row_number() over(partition by buyer order by activated_at,source) as account_rank,
    row_number() over(partition by uid order by activated_at,source) as uid_rank,
    row_number() over(partition by handle order by activated_at,source) as name_rank
  from ha_invites.deliveries d
)
select m.invited_by,m.user_id,u.created_at,r.kind,r.handle,r.activated_at
  from ranked r join ha_invites.members m on m.user_id=r.buyer join auth.users u on u.id=m.user_id
 where m.eligible and m.invited_by is not null and r.started>=m.joined_at
   and account_rank=1 and (uid is null or uid_rank=1) and name_rank=1 and r.handle is not null
   and u.deleted_at is null and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now());

create function ha_invites.program(p_device uuid,p_handle text) returns jsonb language plpgsql security definer
set search_path='' as $$
declare
  me record; member ha_invites.members; reward ha_invites.claims; browser_key text;
  recipient text; friends uuid[]; waiting integer; total integer;
begin
  select * into me from ha_invites.identity();
  if me.id is null or me.network is null or p_device is null
     or not exists(select 1 from public.customer_accounts where user_id=me.id)
  then return '{"error":"session"}'::jsonb; end if;
  browser_key:=ha_invites.digest('browser:'||p_device::text);
  if not exists(select 1 from ha_invites.members where user_id=me.id) then
    perform pg_advisory_xact_lock(823001,1);
    insert into ha_invites.members(user_id,network,browser,mailbox) values(me.id,me.network,browser_key,me.mailbox)
      on conflict(user_id) do nothing;
  end if;
  select * into strict member from ha_invites.members where user_id=me.id for update;
  select * into reward from ha_invites.claims where user_id=me.id;
  select coalesce(array_agg(c.user_id order by c.activated_at,c.user_id),'{}'::uuid[]) into friends
    from ha_invites.credits c where c.invited_by=me.id;
  total:=cardinality(friends);
  select count(*) into waiting from ha_invites.members m where m.invited_by=me.id and m.eligible
      and not exists(select 1 from ha_invites.deliveries d where d.buyer=m.user_id);
  if p_handle is not null and reward.id is null then
    recipient:=lower(regexp_replace(trim(p_handle),'^@',''));
    if recipient !~ '^[a-z0-9_.-]{1,64}$' then return '{"error":"invalid_handle"}'::jsonb; end if;
    if total<3 then return '{"error":"not_ready"}'::jsonb; end if;
    if exists(select 1 from ha_invites.credits where invited_by=me.id and handle=recipient)
       or exists(select 1 from ha_invites.members m where m.user_id=any(friends[1:3])
                  and (m.network=me.network or m.browser=browser_key or m.mailbox=me.mailbox))
    then return '{"error":"not_eligible"}'::jsonb; end if;
    insert into ha_invites.claims(user_id,handle,friends,network,browser,mailbox)
      values(me.id,recipient,friends[1:3],member.network,member.browser,member.mailbox)
      on conflict do nothing returning * into reward;
    if reward.id is null then return '{"error":"not_eligible"}'::jsonb; end if;
  end if;
  return jsonb_build_object('code',member.code,'progress',least(total,3),'goal',3,'waiting',waiting,
    'claim',case when reward.id is not null then jsonb_build_object(
      'id',reward.id,'handle',reward.handle,'status',reward.status,'note',reward.note) end);
end $$;

create function ha_invites.review(p_claim uuid,p_action text,p_note text) returns jsonb language plpgsql security definer
set search_path='' as $$
declare me record; reward ha_invites.claims; items jsonb; memo text:=nullif(trim(p_note),'');
begin
  select * into me from ha_invites.identity();
  if me.admin is not true then return '{"error":"forbidden"}'::jsonb; end if;
  if p_action in ('approve','reject','deliver') then
    if coalesce(length(memo),0)>200 or (p_action in ('reject','deliver') and coalesce(length(memo),0)<5)
      then return '{"error":"invalid_note"}'::jsonb; end if;
    select * into reward from ha_invites.claims where id=p_claim for update;
    if not found or not (
        (reward.status='pending' and p_action in ('approve','reject')) or
        (reward.status='approved' and p_action in ('deliver','reject')))
      then return '{"error":"conflict"}'::jsonb; end if;
    if p_action in ('approve','deliver') and (select count(*) from ha_invites.credits c
      where c.invited_by=reward.user_id and c.user_id=any(reward.friends))<>3
      then return '{"error":"conflict"}'::jsonb; end if;
    insert into ha_invites.reviews(claim_id,actor,action,note) values(p_claim,me.id,p_action,memo);
    update ha_invites.claims set status=case p_action when 'approve' then 'approved'
      when 'deliver' then 'delivered' else 'rejected' end,note=memo where id=p_claim;
  elsif p_action is distinct from 'list' then return '{"error":"invalid_request"}'::jsonb; end if;

  with recent as (
    select * from ha_invites.claims order by (status in ('pending','approved')) desc, created_at desc limit 100
  ), evidence as (
    select c.invited_by,jsonb_agg(jsonb_build_object(
      'username',a.username,'handle',c.handle,'kind',c.kind,'created_at',c.created_at,'activated_at',c.activated_at)
      order by c.activated_at) as activations
    from ha_invites.credits c join recent r on c.invited_by=r.user_id and c.user_id=any(r.friends)
    left join public.customer_accounts a on a.user_id=c.user_id group by c.invited_by
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'username',a.username,'handle',r.handle,'status',r.status,
    'note',r.note,'created_at',r.created_at,'activations',coalesce(e.activations,'[]'::jsonb))
    order by (r.status in ('pending','approved')) desc,r.created_at desc),'[]'::jsonb) into items
    from recent r left join public.customer_accounts a on a.user_id=r.user_id
      left join evidence e on e.invited_by=r.user_id;
  return jsonb_build_object('items',items);
end $$;

-- Only the narrow invoker wrappers are exposed to PostgREST. No client can read the underlying tables.
revoke all on all tables in schema ha_invites from public,anon,authenticated;
revoke all on all functions in schema ha_invites from public,anon,authenticated;
grant usage on schema ha_invites to anon,authenticated;
grant execute on function ha_invites.visit(uuid) to anon,authenticated;
grant execute on function ha_invites.bind(text,uuid), ha_invites.program(uuid,text), ha_invites.review(uuid,text,text) to authenticated;

create function public.referral_visit(p_code uuid) returns jsonb language sql security invoker set search_path=''
  as $$select ha_invites.visit(p_code)$$;
create function public.referral_bind(p_ticket text,p_device uuid) returns jsonb language sql security invoker set search_path=''
  as $$select ha_invites.bind(p_ticket,p_device)$$;
create function public.referral_program(p_device uuid,p_handle text default null) returns jsonb language sql security invoker set search_path=''
  as $$select ha_invites.program(p_device,p_handle)$$;
create function public.review_referrals(p_claim uuid default null,p_action text default 'list',p_note text default null)
  returns jsonb language sql security invoker set search_path='' as $$select ha_invites.review(p_claim,p_action,p_note)$$;
revoke all on function public.referral_visit(uuid), public.referral_bind(text,uuid),
  public.referral_program(uuid,text), public.review_referrals(uuid,text,text) from public,anon,authenticated;
grant execute on function public.referral_visit(uuid) to anon,authenticated;
grant execute on function public.referral_bind(text,uuid),public.referral_program(uuid,text),
  public.review_referrals(uuid,text,text) to authenticated;
