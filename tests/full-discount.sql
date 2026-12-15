-- Run on a local database with all migrations. No provider requests.
begin;
update public.gold_qr_checkout_control set enabled=true,discounts_enabled=true,wallet_enabled=true;
insert into public.gold_coupons(code,percent,max_uses,expires_at,plan) values
 ('FULLGOLD',100,1,now()+interval '1 hour',null),
 ('FULLMOD',100,1,now()+interval '1 hour','mod'),
 ('NEARFULL',99,1,now()+interval '1 hour','mod');
insert into public.gold_plan_discounts(plan,percent,enabled) values ('gold-6',100,true)
 on conflict(plan) do update set percent=100,enabled=true;
set local role service_role;
do $$
declare
 req uuid:=gen_random_uuid();
 result jsonb;
begin
 assert public.mod_price_quote('month','NEARFULL',null)->>'amount'='2000';
 assert public.reserve_mod_order(req,'month','tester','uid',null,'NEARFULL',0,false)->>'error'='price_changed';
 assert public.reserve_mod_order(req,'month','tester','uid',null,null,0,false)->>'error'='price_changed';
 assert public.reserve_mod_order(req,'month','tester','uid',gen_random_uuid(),'FULLMOD',0,true)->>'error'='invalid_order';
 result:=public.reserve_mod_order(req,'month','tester','uid',null,'FULLMOD',0,false);
 assert result->'order'->>'amount'='0' and result->'order'->>'paid_at' is not null;
 assert result->'order'->>'mod_state'='queued' and result->'order'->>'wallet_paid_at' is null;
 assert result=public.reserve_mod_order(req,'month','tester','uid',null,'FULLMOD',0,false);
 assert public.gold_coupon_sales_usage('FULLMOD')=1;
 assert public.reserve_mod_order(gen_random_uuid(),'month','tester','uid',null,'FULLMOD',0,false)->>'error'='invalid_promo';
 assert public.reserve_gold_qr_order_v3(req,'gold-1',null,0,null)->>'error'='price_changed';
 result:=public.reserve_gold_qr_order_v3(req,'gold-1','FULLGOLD',0,null);
 assert result->'order'->>'amount'='0' and result->'order'->>'paid_at' is not null;
 assert result->'order'->>'payment_link_id' is null and result->'order'->>'wallet_paid_at' is null;
 assert result=public.reserve_gold_qr_order_v3(req,'gold-1','FULLGOLD',0,null);
 assert public.gold_coupon_sales_usage('FULLGOLD')=1;
 assert public.reserve_gold_qr_order_v3(gen_random_uuid(),'gold-1','FULLGOLD',0,null)->>'error'='invalid_promo';
 result:=public.reserve_gold_qr_order_v3(gen_random_uuid(),'gold-6',null,0,null);
 assert result->'order'->>'amount'='0' and result->'order'->>'paid_at' is not null;
end $$;
rollback;
