-- Local migrations only. Simulate payOS confirmation without a provider request.
begin;
insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
update public.gold_qr_checkout_control set enabled=true,discounts_enabled=true,wallet_enabled=true;
insert into public.gold_coupons(code,percent,max_uses,expires_at,plan) values
 ('BACK10',10,2,now()+interval '1 day','mod'),('BACK100',100,1,now()+interval '1 day','mod');
insert into public.gold_wallet_admin_credits(user_id,actor_id,request_id,amount,reason)
 select id,id,gen_random_uuid(),10000,'Test credit' from auth.users where id='11111111-1111-4111-8111-111111111111';

set local role service_role;
do $$
declare
 buyer uuid:='11111111-1111-4111-8111-111111111111';
 req uuid:=gen_random_uuid();
 wallet bigint;
 qr bigint;
begin
 wallet:=(public.reserve_mod_order(req,'month','buyer','uid1',buyer,'BACK10',9000,true)#>>'{order,order_code}')::bigint;
 assert public.my_wallet_balance_for_service(buyer)=1000;
 assert public.refund_unfunded_mod(wallet);
 assert public.refund_unfunded_mod(wallet);
 assert public.reserve_mod_order(req,'month','buyer','uid1',buyer,'BACK10',9000,true)#>>'{order,mod_state}'='refunded';
 assert public.my_wallet_balance_for_service(buyer)=10000;
 assert exists(select 1 from public.mod_wallet_debits where order_code=wallet and amount=9000 and user_id=buyer);

 qr:=(public.reserve_mod_order(gen_random_uuid(),'quarter','buyer','uid2',buyer,'BACK10',22500,false)#>>'{order,order_code}')::bigint;
 update public.locket_orders set qr_claim_at=now(),payment_link_id='test-paid-qr' where order_code=qr;
 assert not public.refund_unfunded_mod(qr);
 assert public.my_wallet_balance_for_service(buyer)=10000;
 update public.locket_orders set paid_at=now() where order_code=qr;
 assert public.refund_unfunded_mod(qr);
 assert public.refund_unfunded_mod(qr);
 assert public.my_wallet_balance_for_service(buyer)=32500;
 assert public.gold_coupon_sales_usage('BACK10')=0;
 assert not has_table_privilege('service_role','public.mod_wallet_refunds','insert,update,delete');
 assert not exists(select 1 from public.mod_wallet_debits where order_code=qr);
 assert (select count(*) from public.locket_orders where order_code in (wallet,qr)
   and paid_at is not null and mod_state='refunded' and mod_links is null)=2;
 assert (select count(*) from public.mod_wallet_refunds where user_id=buyer and reason='Kích hoạt thất bại'
   and (order_code,amount) in ((wallet,9000),(qr,22500)))=2;
end $$;

set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$
declare h jsonb:=public.my_order_history()->'orders';
begin
 assert not has_function_privilege('anon','public.refund_unfunded_mod(bigint,timestamptz)','execute');
 assert not has_function_privilege('authenticated','public.refund_unfunded_mod(bigint,timestamptz)','execute');
 assert not has_table_privilege('anon','public.mod_wallet_refunds','select,insert,update,delete');
 assert not has_table_privilege('authenticated','public.mod_wallet_refunds','insert,update,delete');
 assert public.my_wallet_balance()=32500;
 assert (select count(*) from public.mod_wallet_refunds)=2;
 assert (select count(*) from public.my_wallet_activity() where kind='debit' and amount=9000)=1;
 assert (select count(*) from public.my_wallet_activity() a join public.mod_wallet_refunds r using(order_code,amount)
   where a.kind='refund' and a.paid_at is not null and a.checkout_url is null)=2;
 assert jsonb_array_length(h)=2;
 assert (select count(*) from jsonb_array_elements(h) o where o->>'mod_state'='refunded'
   and o->>'paid_at' is not null and o->>'dns_install_url' is null and o->>'dns_guide_url' is null)=2;
end $$;
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
do $$ begin
 assert public.my_wallet_balance()=0;
 assert not exists(select 1 from public.mod_wallet_refunds);
 assert not exists(select 1 from public.my_wallet_activity());
 assert public.my_order_history()->'orders'='[]'::jsonb;
end $$;

-- A paid flag alone is not payment proof. Never refund old, dispatched or free orders.
set local role service_role;
do $$
declare
 buyer uuid:='11111111-1111-4111-8111-111111111111';
 code bigint;
 state text;
 prior_balance bigint;
begin
 assert not public.refund_unfunded_mod(-1);
 code:=(public.reserve_mod_order(gen_random_uuid(),'month','buyer','free',buyer,'BACK100',0,false)#>>'{order,order_code}')::bigint;
 assert code is not null and not public.refund_unfunded_mod(code);
 insert into public.locket_orders(request_id,plan,mod_state,mod_uid,user_id,paid_at,wallet_paid_at)
 values(gen_random_uuid(),'month','queued','unproven',buyer,now(),now()) returning order_code into code;
 assert not public.refund_unfunded_mod(code);
 insert into public.mod_wallet_debits(order_code,user_id,amount) values(code,buyer,1);
 assert not public.refund_unfunded_mod(code);
 insert into public.locket_orders(request_id,plan,mod_state,mod_uid,user_id,paid_at,wallet_paid_at)
 values(gen_random_uuid(),'month','queued','mismatched',buyer,now(),now()) returning order_code into code;
 insert into public.mod_wallet_debits(order_code,user_id,amount)
 values(code,'22222222-2222-4222-8222-222222222222',10000);
 assert not public.refund_unfunded_mod(code);
 insert into public.locket_orders(request_id,plan,mod_state,mod_uid,user_id,paid_at)
 values(gen_random_uuid(),'month','queued','unproven',buyer,now()) returning order_code into code;
 assert not public.refund_unfunded_mod(code);
 update public.locket_orders set payment_link_id='test-unowned',user_id=null where order_code=code;
 assert not public.refund_unfunded_mod(code);
 update public.locket_orders set user_id=buyer,mod_started_at=now() where order_code=code;
 assert not public.refund_unfunded_mod(code);
 foreach state in array array['sending','ready','review',null] loop
   update public.locket_orders set mod_state=state,mod_started_at=null where order_code=code;
   assert not public.refund_unfunded_mod(code);
 end loop;
 assert (select count(*) from public.mod_wallet_refunds where user_id=buyer)=2;
 prior_balance:=public.my_wallet_balance_for_service(buyer);
 assert prior_balance=32500-1; -- includes the malformed 1 VND debit fixture
 -- A stale claim cannot turn a possibly activated order into a credit.
 update public.locket_orders set mod_state='sending',mod_started_at=now() where order_code=code;
 assert not public.refund_unfunded_mod(code);
 assert not public.refund_unfunded_mod(code,now()-interval '1 second');
 assert public.refund_unfunded_mod(code,now());
 assert public.refund_unfunded_mod(code,now());
 assert public.my_wallet_balance_for_service(buyer)=prior_balance+10000;
 begin
   update public.locket_orders set mod_state='queued' where order_code=code;
   raise exception 'Refunded order reopened';
 exception when raise_exception then
   assert sqlerrm='invalid_refund_transition';
 end;
 -- Credit is available to the next ordinary wallet purchase.
 assert public.reserve_mod_order(gen_random_uuid(),'month','buyer','retry',buyer,null,10000,true)
   #>>'{order,mod_state}'='queued';
 assert public.my_wallet_balance_for_service(buyer)=prior_balance;
end $$;
rollback;
