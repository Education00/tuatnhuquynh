-- Local fixtures only. The local harness has a minimal auth schema.
begin;
alter table auth.users add column if not exists deleted_at timestamptz,
  add column if not exists banned_until timestamptz, add column if not exists raw_app_meta_data jsonb;
create table if not exists auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
do $$
declare
 actor uuid:=gen_random_uuid();
 sid uuid:=gen_random_uuid();
 member uuid:=gen_random_uuid();
 page jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
 values(actor,'owner@example.invalid',now(),'{"role":"admin","owner_console":true}');
 insert into auth.sessions(id,user_id) values(sid,actor);
 insert into auth.users(id,email,created_at) select gen_random_uuid(),i||'@example.invalid',now()-i*interval '1 hour' from generate_series(1,20) i;
 insert into auth.users(id,email,created_at) values(member,'tester@example.invalid',now()+interval '1 second');
 insert into public.customer_accounts(user_id,display_name,username) values(member,'Test Member','test_user');
 update auth.users set deleted_at=now() where email='2@example.invalid';
 assert not has_function_privilege('authenticated','public.owner_admin_op(uuid,text,jsonb,uuid)','execute');
 assert not has_function_privilege('anon','public.owner_admin_op(uuid,text,jsonb,uuid)','execute');
 assert public.owner_admin_op(actor,'admin_users','{}',gen_random_uuid())->>'error'='forbidden';
 assert public.owner_admin_op(actor,'admin_snapshot','{}',sid)->>'userCount'='21';
 insert into public.mod_trials(uid,trial_token,receipt_account_id,created_at,links,expires_at)
 values ('secret-uid',gen_random_uuid(),member,now(),'{"dns_install_url":"secret-link"}',now()+interval '1 hour'),
 ('expired',gen_random_uuid(),null,now()-interval '5 days','{}',null),
 ('unconfirmed',gen_random_uuid(),null,now()-interval '6 days',null,null);
 update public.mod_trials set locket_handle='real_locket' where uid='secret-uid';
 assert public.owner_admin_op(actor,'admin_set_discount','{"plan":"month","percent":25,"enabled":true}',sid)->>'percent'='25';
 assert public.owner_admin_op(actor,'admin_set_discount','{"plan":"trial","percent":30,"enabled":true}',sid)->>'error'='invalid_rule';
 assert public.owner_admin_op(actor,'admin_snapshot','{}',gen_random_uuid())->>'error'='forbidden';
 page:=public.owner_admin_op(actor,'admin_snapshot','{}',sid);
 assert jsonb_array_length(page->'trials')=3 and page->'orders'='[]'::jsonb;
 assert page#>>'{trials,0,locket_handle}'='real_locket';
 assert page#>>'{trials,0,ha_account}'='@test_user' and page#>>'{trials,0,order_code}' like 'TR-%';
 assert page#>>'{trials,0,amount}'='0' and page#>>'{trials,0,issued}'='true';
 assert (page#>>'{trials,0,expires_at}')::timestamptz=now()+interval '1 hour';
 assert (page#>>'{trials,1,expires_at}')::timestamptz=now()-interval '2 days';
 assert page#>>'{trials,2,issued}'='false';
 assert page::text not like '%secret-%' and page::text not like '%trial_token%';
 page:=public.owner_admin_op(actor,'admin_users','{}',sid);
 assert page->>'total'='21' and jsonb_array_length(page->'users')=20;
 assert page#>>'{users,0,username}'='test_user' and page#>>'{users,0,email_confirmed}'='false';
 assert jsonb_array_length(public.owner_admin_op(actor,'admin_users','{"page":1}',sid)->'users')=1;
 assert public.owner_admin_op(actor,'admin_users','{"query":"@TEST_"}',sid)->>'total'='1';
 assert public.owner_admin_op(actor,'admin_users','{"query":"member"}',sid)->>'total'='1';
 assert public.owner_admin_op(actor,'admin_users','{"query":"TESTER@"}',sid)->>'total'='1';
 assert public.owner_admin_op(actor,'admin_users','{"query":"%"}',sid)->>'total'='0';
 assert public.owner_admin_op(actor,'admin_users','{"page":-1}',sid)->>'error'='invalid_query';
end $$;
rollback;
