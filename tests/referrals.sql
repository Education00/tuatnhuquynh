-- Only run in a disposable local Supabase database with all migrations applied.
begin;

create function pg_temp.sign_in(account_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',account_id::text,true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub',account_id,'session_id',account_id)::text,true);
end $$;
create function pg_temp.new_account(n integer, address inet, mail text default null)
returns uuid language plpgsql as $$
declare account_id uuid:=gen_random_uuid();
begin
  insert into auth.users(id,email,created_at,email_confirmed_at,raw_app_meta_data)
    values(account_id,coalesce(mail,'referral'||n||'@example.invalid'),clock_timestamp(),clock_timestamp(),'{}');
  insert into auth.sessions(id,user_id,ip) values(account_id,account_id,address);
  insert into public.customer_accounts(user_id,username,display_name) values(account_id,'invite_'||n,'Test '||n);
  perform pg_temp.sign_in(account_id);
  return account_id;
end $$;
create function pg_temp.paid_mod(buyer uuid, name text, locket_id text, code bigint) returns void language sql as $$
  insert into public.locket_orders(request_id,order_code,user_id,plan,locket_handle,mod_uid,created_at,
                                   amount,paid_at,mod_state,mod_links) overriding system value
    values(gen_random_uuid(),code,buyer,'month',name,locket_id,clock_timestamp(),10000,clock_timestamp(),
           'ready','{"dns_install_url":"https://example.invalid/paid"}');
$$;

do $$
declare
  owner_id uuid:=pg_temp.new_account(1,'192.0.2.1');
  browser_id uuid:=gen_random_uuid();
  first_device uuid:=gen_random_uuid();
  invite_code uuid; ticket text; friend uuid; second_friend uuid; third_friend uuid;
  test_account uuid; data jsonb; request_id uuid; connection uuid:=gen_random_uuid(); gold uuid:=gen_random_uuid();
begin
  assert not has_table_privilege('authenticated','ha_invites.secrets','select');
  assert not has_table_privilege('authenticated','ha_invites.members','insert');
  assert not has_table_privilege('authenticated','ha_invites.credits','select');
  assert not has_function_privilege('anon','public.referral_bind(text,uuid)','execute');
  assert not has_function_privilege('anon','public.referral_program(uuid,text)','execute');
  assert not has_function_privilege('anon','public.review_referrals(uuid,text,text)','execute');
  assert ha_invites.network_key('::ffff:192.0.2.1')=ha_invites.network_key('192.0.2.1');
  assert ha_invites.network_key('2001:db8:1::1')=ha_invites.network_key('2001:db8:1::21');
  assert ha_invites.network_key('2001:db8:1::1')<>ha_invites.network_key('2001:db8:2::1');
  assert public.referral_visit(gen_random_uuid())='{}'::jsonb;
  set local role authenticated;
  data:=public.referral_program(browser_id);
  invite_code:=(data->>'code')::uuid;
  assert data->>'progress'='0' and invite_code is not null;
  assert public.referral_program(browser_id,'owner')->>'error'='not_ready';
  assert public.review_referrals()->>'error'='forbidden';
  reset role;
  test_account:=pg_temp.new_account(2,'192.0.2.2');
  set local role anon;
  ticket:=public.referral_visit(invite_code)->>'ticket';
  reset role;
  assert length(ticket)=118;
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible', 'existing user';
  perform pg_temp.sign_in(owner_id);
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','self';
  test_account:=pg_temp.new_account(3,'192.0.2.1');
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','inviter IP';
  update auth.sessions set ip='192.0.2.3' where id=test_account;
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','retry after switching networks';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  perform pg_temp.new_account(4,'192.0.2.4');
  assert public.referral_bind(ticket,browser_id)->>'status'='ineligible','same browser';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  test_account:=pg_temp.new_account(5,null);
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','missing trusted IP';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  test_account:=pg_temp.new_account(6,'192.0.2.6');
  update auth.users set email_confirmed_at=null where id=test_account;
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','unverified';

  ticket:=public.referral_visit(invite_code)->>'ticket';
  friend:=pg_temp.new_account(7,'192.0.2.7','f.r.i.e.n.d+test@gmail.com');
  set local role authenticated;
  assert public.referral_bind(overlay(ticket placing '0' from 38 for 1),first_device)->>'status'='ineligible','tampering';
  assert public.referral_bind(ticket,first_device)->>'status'='bound','valid';
  assert public.referral_bind(ticket,first_device)->>'status'='bound','idempotent';
  reset role;
  perform pg_temp.new_account(20,'192.0.2.20');
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','ticket already redeemed';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  perform pg_temp.new_account(8,'192.0.2.7');
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','same IP as friend';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  perform pg_temp.new_account(9,'192.0.2.9');
  assert public.referral_bind(ticket,first_device)->>'status'='ineligible','same browser as friend';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  perform pg_temp.new_account(10,'192.0.2.10','friend@googlemail.com');
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','alias email';
  perform pg_temp.sign_in(owner_id);
  assert public.referral_program(browser_id)->>'waiting'='1';
  insert into public.mod_trials(uid,trial_token,receipt_account_id,created_at,locket_handle,recovery_pending,expires_at)
    values('ref-trial',gen_random_uuid(),friend,clock_timestamp(),'trial_user',true,now()+interval '3 days');
  assert public.referral_program(browser_id)->>'progress'='0', 'trial is not ready';
  update public.mod_trials set recovery_pending=false, links='{"dns_install_url":"https://example.invalid/test"}'
    where uid='ref-trial';
  perform pg_temp.paid_mod(friend,'trial_user','ref-trial',91001);
  assert public.referral_program(browser_id)->>'progress'='1', 'paid after trial';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  test_account:=pg_temp.new_account(11,'192.0.2.11');
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='bound';
  perform pg_temp.paid_mod(test_account,'renamed','ref-trial',91002);
  perform pg_temp.sign_in(owner_id);
  data:=public.referral_program(browser_id);
  assert data->>'progress'='1' and data->>'waiting'='0','reused UID';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  second_friend:=pg_temp.new_account(12,'192.0.2.12');
  perform pg_temp.paid_mod(second_friend,'paid_user','ref-paid',91003);
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='bound','delayed binding';
  perform pg_temp.sign_in(owner_id);
  assert public.referral_program(browser_id)->>'progress'='2','paid Mod';
  ticket:=public.referral_visit(invite_code)->>'ticket';
  third_friend:=pg_temp.new_account(13,'192.0.2.13');
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='bound';
  insert into public.gold_account_connections(id,user_id,username,valid_until)
    values(connection,third_friend,'original_gold',now()+interval '1 day');
  insert into public.gold_qr_orders(request_id,user_id,plan,amount,list_amount,created_at,wallet_paid_at,gold_connection_id)
    values(gold,third_friend,'gold-1',10000,10000,clock_timestamp(),clock_timestamp(),connection);
  insert into public.zio_orders(kind,user_id,gold_id,product,title,amount,created_at,paid_at,state,customer_input,gold_list_amount)
    values('gold',third_friend,gold,'gold-1','test',10000,clock_timestamp(),clock_timestamp(),'queued',connection::text,10000);
  perform pg_temp.sign_in(owner_id);
  assert public.referral_program(browser_id)->>'progress'='2','payment alone';
  update public.zio_orders set state='ready' where gold_id=gold;
  assert public.referral_program(browser_id)->>'progress'='3','Gold by wallet';
  assert public.referral_program(browser_id,'@Trial_User')->>'error'='not_eligible','recipient is a referral';
  assert public.referral_program(browser_id,'@bad/url')->>'error'='invalid_handle';
  data:=public.referral_program(browser_id,'@Reward');
  request_id:=(data#>>'{claim,id}')::uuid;
  assert data#>>'{claim,status}'='pending' and data#>>'{claim,handle}'='reward';
  assert public.referral_program(browser_id,'again')=data, 'one per account';
  assert public.review_referrals(request_id,'approve')->>'error'='forbidden';
  test_account:=pg_temp.new_account(14,'192.0.2.14');
  update auth.users set raw_app_meta_data='{"role":"admin"}' where id=test_account;
  assert public.review_referrals()->>'error'='forbidden';
  update auth.users set raw_app_meta_data='{"role":"admin","owner_console":true}' where id=test_account;
  set local role authenticated;
  data:=public.review_referrals();
  assert jsonb_array_length(data#>'{items,0,activations}')=3;
  assert data::text not like '%example.invalid%' and data::text not like '%192.0.2.%';
  assert public.review_referrals(request_id,'deliver','Too early')->>'error'='conflict';
  assert public.review_referrals(request_id,'approve')#>>'{items,0,status}'='approved';
  assert public.review_referrals(request_id,'approve')->>'error'='conflict';
  assert public.review_referrals(request_id,'deliver')->>'error'='invalid_note';
  reset role;
  update auth.users set banned_until=now()+interval '1 day' where id=friend;
  assert public.review_referrals(request_id,'deliver','Not enough')->>'error'='conflict';
  update auth.users set banned_until=null where id=friend;
  assert public.review_referrals(request_id,'deliver','Delivered')#>>'{items,0,status}'='delivered';
  assert public.review_referrals(request_id,'reject','Duplicate')->>'error'='conflict';
  assert (select count(*) from ha_invites.reviews where claim_id=request_id)=2;
  perform pg_temp.sign_in(owner_id);
  assert public.referral_program(browser_id)#>>'{claim,status}'='delivered';
  -- Three different trial users suffice, without a single paid order.
  owner_id:=pg_temp.new_account(21,'198.51.100.21');
  browser_id:=gen_random_uuid();
  invite_code:=(public.referral_program(browser_id)->>'code')::uuid;
  for n in 22..24 loop
    ticket:=public.referral_visit(invite_code)->>'ticket';
    friend:=pg_temp.new_account(n,'198.51.100.0'::inet+n);
    assert public.referral_bind(ticket,gen_random_uuid())->>'status'='bound';
    insert into public.mod_trials(uid,trial_token,receipt_account_id,created_at,locket_handle,links)
      values('new-trial-'||n,gen_random_uuid(),friend,clock_timestamp(),'friend_'||n,
             '{"dns_guide_url":"https://example.invalid/guide"}');
  end loop;
  perform pg_temp.sign_in(owner_id);
  data:=public.referral_program(browser_id,'reward');
  assert data->>'error'='not_eligible','already rewarded handle';
  data:=public.referral_program(browser_id,'new_reward');
  assert data->>'progress'='3' and data#>>'{claim,status}'='pending';
  request_id:=(data#>>'{claim,id}')::uuid;
  perform pg_temp.sign_in(test_account);
  assert public.review_referrals(request_id,'reject',' ')->>'error'='invalid_note';
  perform public.review_referrals(request_id,'reject','Not eligible');
  perform pg_temp.sign_in(owner_id);
  assert public.referral_program(browser_id)#>>'{claim,status}'='rejected';
  assert public.referral_program(browser_id,'again')#>>'{claim,note}'='Not eligible';
end $$;

-- Codes, UUID links and claims in multiple rounds share the same identities.
do $$
declare
  owner_id uuid:=pg_temp.new_account(31,'203.0.113.31');
  browser_id uuid:=gen_random_uuid(); admin_id uuid; friend uuid;
  data jsonb; history jsonb; short_code text; link_code uuid; ticket text;
  first_batch text; next_batch text; first_claim uuid; second_claim uuid;
begin
  assert not has_function_privilege('anon','public.referral_rewards(uuid,text,text)','execute');
  assert not has_function_privilege('authenticated','ha_invites.batch_key(uuid,uuid[])','execute');
  set local role authenticated;
  data:=public.referral_rewards(browser_id);
  reset role;
  short_code:=data->>'invite_code';
  link_code:=(data->>'code')::uuid;
  assert short_code ~ '^[A-F0-9]{10}$' and link_code is not null;
  assert data->>'batch' is null and data->>'available'='0' and data->'claims'='[]'::jsonb;
  assert public.referral_program(browser_id)->>'code'=link_code::text;
  set local role anon;
  assert public.referral_code_visit('unknown')='{}'::jsonb;
  assert public.referral_code_visit(null)='{}'::jsonb;
  ticket:=public.referral_code_visit(' '||lower(short_code)||' ')->>'ticket';
  assert split_part(ticket,'.',1)=link_code::text;
  reset role;
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','no self-referral by code';
  perform pg_temp.new_account(32,'203.0.113.31');
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='ineligible','code checks IP too';
  ticket:=link_code::text||'.'||floor(extract(epoch from clock_timestamp()-interval '25 hours')*1000000)::bigint;
  ticket:=ticket||'.'||ha_invites.digest('visit:'||ticket);
  perform pg_temp.new_account(33,'203.0.113.33');
  assert public.referral_bind(ticket,gen_random_uuid())->>'status'='expired';
  for n in 34..40 loop
    ticket:=case when n%2=0 then public.referral_code_visit(short_code)->>'ticket'
                 else public.referral_visit(link_code)->>'ticket' end;
    friend:=pg_temp.new_account(n,'203.0.113.0'::inet+n);
    assert public.referral_bind(ticket,gen_random_uuid())->>'status'='bound';
    insert into public.mod_trials(uid,trial_token,receipt_account_id,created_at,locket_handle,links)
      values('trial-round-'||n,gen_random_uuid(),friend,clock_timestamp(),'round_'||n,
             '{"dns_install_url":"https://example.invalid/round"}');
  end loop;
  perform pg_temp.sign_in(owner_id);
  set local role authenticated;
  data:=public.referral_rewards(browser_id);
  assert data->>'progress'='3' and data->>'available'='7' and data->>'total'='7';
  first_batch:=data->>'batch';
  assert first_batch is not null and public.referral_rewards(browser_id,'repeat',null)->>'error'='not_ready';
  assert public.referral_rewards(browser_id,'repeat','forged')->>'error'='stale_batch';
  data:=public.referral_rewards(browser_id,'@Repeat',first_batch);
  first_claim:=(data#>>'{claims,0,id}')::uuid;
  next_batch:=data->>'batch';
  assert next_batch<>first_batch and data->>'available'='4' and data#>>'{claims,0,round}'='1';
  assert public.referral_rewards(browser_id,'repeat',first_batch)->>'error'='stale_batch','replayed first submit';
  assert public.referral_program(browser_id,'repeat')#>>'{claim,id}'=first_claim::text,'older page';
  data:=public.referral_rewards(browser_id,'repeat',next_batch);
  second_claim:=(data#>>'{claims,0,id}')::uuid;
  assert second_claim<>first_claim and data#>>'{claims,0,round}'='2' and data#>>'{claims,1,round}'='1';
  assert data->>'available'='1' and data->>'progress'='1' and data->>'batch' is null;
  assert data->>'invite_code'=short_code and data->>'code'=link_code::text;
  assert public.referral_rewards(browser_id,'repeat',next_batch)->>'error'='stale_batch','not enough left';
  reset role;
  assert (select count(distinct value) from ha_invites.claims r cross join lateral unnest(r.friends) as value
             where r.user_id=owner_id)=6,'each new account credited once';
  admin_id:=pg_temp.new_account(41,'203.0.113.41');
  update auth.users set raw_app_meta_data='{"role":"admin","owner_console":true}' where id=admin_id;
  history:=public.review_referrals()->'items';
  assert (select count(*) from jsonb_array_elements(history) as item
      where item->>'handle'='repeat' and jsonb_array_length(item->'activations')=3)=2;
  assert (select item#>>'{activations,0,handle}' from jsonb_array_elements(history) item
            where item->>'id'=first_claim::text)='round_34';
  assert (select item#>>'{activations,0,handle}' from jsonb_array_elements(history) item
            where item->>'id'=second_claim::text)='round_37';
  perform public.review_referrals(second_claim,'approve');
  perform public.review_referrals(second_claim,'deliver','Second round');
  perform public.review_referrals(first_claim,'reject','Rejected first');
  perform pg_temp.sign_in(owner_id);
  data:=public.referral_rewards(browser_id);
  assert data#>>'{claims,0,status}'='delivered' and data#>>'{claims,1,status}'='rejected';
  assert data->>'available'='1','no recycling rejected claims';
end $$;
rollback;
