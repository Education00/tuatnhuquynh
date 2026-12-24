-- Run against local migrations only.
begin;
update public.gold_qr_checkout_control set enabled=true,wallet_enabled=true;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
insert into public.mod_trials(uid, trial_token, receipt_account_id, created_at, links)
values
 ('active',gen_random_uuid(),'11111111-1111-4111-8111-111111111111',now(),'{"dns_install_url":"https://manhlocket.click/active","extra":"private"}'),
 ('expired',gen_random_uuid(),'11111111-1111-4111-8111-111111111111',now()-interval '4 days','{"dns_install_url":"https://manhlocket.click/old"}'),
 ('guest',gen_random_uuid(),null,now(),'{"dns_install_url":"https://manhlocket.click/guest"}');
insert into public.gold_wallet_admin_credits(user_id,actor_id,request_id,amount,reason)
 select id,id,gen_random_uuid(),20000,'Test credit' from auth.users where id='11111111-1111-4111-8111-111111111111';
set local role service_role;
select public.reserve_mod_order(gen_random_uuid(),'month','tester','uid','11111111-1111-4111-8111-111111111111',null,10000,true);
update public.locket_orders set mod_state='ready',mod_links='{"dns_install_url":"https://manhlocket.click/paid","extra":"private"}'
 where locket_handle='tester' and paid_at is not null;
select public.reserve_mod_order(gen_random_uuid(),'month','tester','uid','11111111-1111-4111-8111-111111111111',null,10000,false);
set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$
declare h jsonb := public.my_order_history();
begin
 assert not has_function_privilege('anon','public.my_order_history(bigint)','execute');
 assert jsonb_array_length(h->'trials') = 2;
 assert h#>>'{trials,0,dns_install_url}' = 'https://manhlocket.click/active';
 assert h#>>'{trials,1,dns_install_url}' is null;
 assert h::text not like '%private%' and h::text not like '%trial_token%';
 assert jsonb_array_length(h->'orders') = 2;
 assert h#>>'{orders,0,dns_install_url}' is null;
 assert h#>>'{orders,1,dns_install_url}' = 'https://manhlocket.click/paid';
 assert public.my_order_history((h#>>'{orders,0,order_code}')::bigint)->'trials' = '[]'::jsonb;
end $$;
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
do $$ begin
 assert public.my_order_history() = '{"orders":[],"trials":[]}'::jsonb;
end $$;
rollback;
