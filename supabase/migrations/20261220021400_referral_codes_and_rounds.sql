-- Existing UUID links and signed visits remain valid. Both entry points use the
-- same signed visit and bind checks, including signup time and the 24-hour limit.
alter table ha_invites.members add column invite_code text not null
  default upper(encode(extensions.gen_random_bytes(5),'hex')) unique
  check (invite_code ~ '^[0-9A-F]{10}$');

create function ha_invites.code_visit(p_code text) returns jsonb language plpgsql security definer
set search_path='' as $$
declare link_code uuid;
begin
  if p_code is null or length(p_code)>64 then return '{}'::jsonb; end if;
  select code into link_code from ha_invites.members where invite_code=upper(trim(p_code));
  if not found then return '{}'::jsonb; end if;
  return ha_invites.visit(link_code);
end $$;

-- Each inviter's first claim reserves their original enrollment signals.
-- Later rounds use that same identity. A different account cannot reuse it.
alter table ha_invites.claims
  add column round integer not null default 1 check (round>0),
  drop constraint claims_user_id_key,
  drop constraint claims_network_key,
  drop constraint claims_browser_key,
  drop constraint claims_mailbox_key,
  add unique(user_id,round);
create unique index referral_owner_network on ha_invites.claims(network) where round=1;
create unique index referral_owner_browser on ha_invites.claims(browser) where round=1;
create unique index referral_owner_mailbox on ha_invites.claims(mailbox) where round=1;
drop index ha_invites.referral_active_recipient;
create index referral_recipient_lookup on ha_invites.claims(handle) where status<>'rejected';

create function ha_invites.batch_key(owner_id uuid, friends uuid[]) returns text language sql stable
set search_path='' as $$
  select case when cardinality(friends)>=3 then
    ha_invites.digest('batch:'||owner_id::text||':'||array_to_string(friends[1:3],',')) end;
$$;

create function ha_invites.rewards(p_device uuid,p_handle text,p_batch text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  me record; member ha_invites.members; browser_key text; recipient text;
  friends uuid[]; waiting integer; total integer; next_round integer; history jsonb;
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

  -- Lock one inviter before reading used credits. Exclude the exact IDs from all
  -- prior claims, even if an activation is later disqualified or arrived late.
  select * into strict member from ha_invites.members where user_id=me.id for update;
  with used as (
    select unnest(r.friends) as friend from ha_invites.claims r where r.user_id=me.id
  )
  select count(*),coalesce(array_agg(c.user_id order by c.activated_at,c.user_id)
      filter(where not exists(select 1 from used u where u.friend=c.user_id)),'{}'::uuid[])
    into total,friends from ha_invites.credits c where c.invited_by=me.id;
  select count(*) into waiting from ha_invites.members m where m.invited_by=me.id and m.eligible
      and not exists(select 1 from ha_invites.deliveries d where d.buyer=m.user_id);

  if p_handle is not null then
    recipient:=lower(regexp_replace(trim(p_handle),'^@',''));
    if recipient !~ '^[a-z0-9_.-]{1,64}$' then return '{"error":"invalid_handle"}'::jsonb; end if;
    -- Replaying a submit after a timeout must never claim the next three people.
    if p_batch is null then return '{"error":"not_ready"}'::jsonb; end if;
    if p_batch is distinct from ha_invites.batch_key(me.id,friends)
      then return '{"error":"stale_batch"}'::jsonb; end if;
    perform pg_advisory_xact_lock(823002,hashtext(recipient));
    if exists(select 1 from ha_invites.claims r where r.handle=recipient and r.user_id<>me.id and r.status<>'rejected')
       or exists(select 1 from ha_invites.credits where invited_by=me.id and handle=recipient)
       or exists(select 1 from ha_invites.members m where m.user_id=any(friends[1:3])
                  and (m.network=me.network or m.browser=browser_key or m.mailbox=me.mailbox))
    then return '{"error":"not_eligible"}'::jsonb; end if;
    select coalesce(max(r.round),0)+1 into next_round from ha_invites.claims r where r.user_id=me.id;
    insert into ha_invites.claims(user_id,round,handle,friends,network,browser,mailbox)
      values(me.id,next_round,recipient,friends[1:3],member.network,member.browser,member.mailbox)
      on conflict do nothing;
    if not found then return '{"error":"not_eligible"}'::jsonb; end if;
    friends:=friends[4:cardinality(friends)];
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'round',r.round,'handle',r.handle,
    'created_at',r.created_at,'status',r.status,'note',r.note) order by r.round desc),'[]'::jsonb)
    into history from ha_invites.claims r where r.user_id=me.id;
  return jsonb_build_object('code',member.code,'invite_code',member.invite_code,
    'progress',least(cardinality(friends),3),'goal',3,'waiting',waiting,'total',total,
    'available',cardinality(friends),'batch',ha_invites.batch_key(me.id,friends),'claims',history);
end $$;

-- An older page may still be open. It can submit round one only, so retrying
-- its tokenless request cannot use another round of credits.
create or replace function ha_invites.program(p_device uuid,p_handle text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  result:=ha_invites.rewards(p_device,null,null);
  if result ? 'error' then return result; end if;
  if p_handle is not null and jsonb_array_length(result->'claims')=0 then
    result:=ha_invites.rewards(p_device,p_handle,result->>'batch');
    if result ? 'error' then return result; end if;
  end if;
  return jsonb_build_object('code',result->'code','progress',least((result->>'total')::integer,3),
    'goal',3,'waiting',result->'waiting','claim',result#>'{claims,-1}');
end $$;

create or replace function ha_invites.review(p_claim uuid,p_action text,p_note text) returns jsonb language plpgsql security definer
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
    select r.id as claim_id,jsonb_agg(jsonb_build_object(
      'username',a.username,'handle',c.handle,'kind',c.kind,'created_at',c.created_at,'activated_at',c.activated_at)
      order by c.activated_at) as activations
    from ha_invites.credits c join recent r on c.invited_by=r.user_id and c.user_id=any(r.friends)
    left join public.customer_accounts a on a.user_id=c.user_id group by r.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'round',r.round,'username',a.username,'handle',r.handle,'status',r.status,
    'note',r.note,'created_at',r.created_at,'activations',coalesce(e.activations,'[]'::jsonb))
    order by (r.status in ('pending','approved')) desc,r.created_at desc),'[]'::jsonb) into items
    from recent r left join public.customer_accounts a on a.user_id=r.user_id
      left join evidence e on e.claim_id=r.id;
  return jsonb_build_object('items',items);
end $$;

create function public.referral_code_visit(p_code text) returns jsonb language sql security invoker set search_path=''
  as $$select ha_invites.code_visit(p_code)$$;
create function public.referral_rewards(p_device uuid,p_handle text default null,p_batch text default null)
  returns jsonb language sql security invoker set search_path='' as $$select ha_invites.rewards(p_device,p_handle,p_batch)$$;
revoke all on function ha_invites.batch_key(uuid,uuid[]),ha_invites.code_visit(text),
  ha_invites.rewards(uuid,text,text),public.referral_code_visit(text),public.referral_rewards(uuid,text,text)
  from public,anon,authenticated;
grant execute on function ha_invites.code_visit(text), public.referral_code_visit(text) to anon,authenticated;
grant execute on function ha_invites.rewards(uuid,text,text),public.referral_rewards(uuid,text,text) to authenticated;
