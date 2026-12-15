-- Local database only. Test cross-product usage and balance/ledger consistency.
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
update public.gold_qr_checkout_control set enabled=true,discounts_enabled=true,wallet_enabled=true;
insert into public.gold_coupons(code,percent,max_uses,expires_at,plan) values
 ('MODTEST',10,1,now()+interval '1 day','mod'),('ONLYGOLD',10,1,now()+interval '1 day',null),
 ('MODYEAR',5,1,now()+interval '1 day','year');
insert into public.gold_wallet_admin_credits(user_id,actor_id,request_id,amount,reason)
 select id,id,gen_random_uuid(),16000,'Test credit' from auth.users where id='11111111-1111-4111-8111-111111111111';
set local role service_role;
do $$
declare
 buyer uuid:='11111111-1111-4111-8111-111111111111';
 req uuid:=gen_random_uuid();
 result jsonb;
 gold uuid;
begin
 assert public.mod_price_quote('year','MODYEAR',buyer)->>'amount'='61750';
 assert public.mod_price_quote('month','MODYEAR',buyer)->>'error'='invalid_promo';
 assert public.gold_price_quote('gold-1','MODTEST')->>'error'='invalid_promo';
 assert public.mod_price_quote('month','ONLYGOLD',buyer)->>'error'='invalid_promo';
 assert public.reserve_mod_order(req,'month','tester','uid',buyer,'MODTEST',1,true)->>'error'='price_changed';
 assert public.reserve_mod_order(req,'month','tester','uid',null,null,10000,true)->>'error'='invalid_order';
 result:=public.reserve_mod_order(gen_random_uuid(),'month','tester','uid',null,'MODTEST',9000,false);
 assert result->'order'->>'amount'='9000' and result->'order'->>'paid_at' is null;
 assert public.gold_price_quote('gold-1','MODTEST')->>'error'='invalid_promo';
 update public.locket_orders set closed_at=now() where coupon_code='MODTEST';
 result:=public.reserve_mod_order(req,'month','tester','uid',buyer,' modtest ',9000,true);
 assert result->'order'->>'amount'='9000' and result->'order'->>'paid_at' is not null;
 assert public.reserve_mod_order(req,'month','tester','uid',buyer,'MODTEST',9000,true)=result;
 assert public.reserve_mod_order(req,'month','tester','uid',buyer,'MODTEST',9000,false)->>'error'='order_conflict';
 assert public.my_wallet_balance_for_service(buyer)=7000 and public.gold_coupon_sales_usage('MODTEST')=1;
 assert public.reserve_mod_order(gen_random_uuid(),'month','tester','uid',buyer,'MODTEST',9000,true)->>'error'='invalid_promo';
 assert public.reserve_mod_order(gen_random_uuid(),'month','tester','uid',buyer,null,10000,true)->>'error'='insufficient';
 gold:=(public.reserve_gold_qr_order_v3(gen_random_uuid(),'gold-1',null,10000,buyer)->'order'->>'checkout_token')::uuid;
 assert public.pay_gold_from_wallet(gold,buyer)->>'state'='insufficient';
end $$;
reset role;
insert into public.gold_wallet_restrictions(user_id,frozen) values('11111111-1111-4111-8111-111111111111',true);
set local role service_role;
do $$ begin
 assert public.reserve_mod_order(gen_random_uuid(),'month','tester','uid','11111111-1111-4111-8111-111111111111',null,10000,true)->>'error'='wallet_frozen';
end $$;
set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$ begin
 assert public.my_wallet_balance()=7000;
 assert (select count(*) from public.my_wallet_activity() where kind='debit' and amount=9000)=1;
 assert not has_function_privilege('authenticated','public.reserve_mod_order(uuid,text,text,text,uuid,text,integer,boolean)','execute');
end $$;
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
do $$ begin
 assert (select count(*) from public.mod_wallet_debits)=0;
end $$;
rollback;
