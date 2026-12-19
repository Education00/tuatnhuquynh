-- Offline regression only; no provider requests and no live payments.
begin;
update public.gold_qr_checkout_control set enabled=true,discounts_enabled=true,wallet_enabled=true;
insert into auth.users(id,email_confirmed_at,raw_app_meta_data) values
 ('11111111-1111-4111-8111-111111111111',now(),'{"role":"admin","owner_console":true}'),
 ('22222222-2222-4222-8222-222222222222',now(),'{}');
insert into auth.sessions(id,user_id) values
 ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111'),
 ('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222');
insert into public.gold_coupons(code,percent,max_uses,expires_at,plan)
 values ('TESTOFF',10,10,now()+interval '1 hour','mod');
update public.shop_retail_price_control set enabled=true where singleton;
set local role service_role;
do $$
declare
 owner_id uuid:='11111111-1111-4111-8111-111111111111';
 owner_session uuid:='33333333-3333-4333-8333-333333333333';
 buyer uuid:='22222222-2222-4222-8222-222222222222';
 buyer_session uuid:='44444444-4444-4444-8444-444444444444';
 old_id uuid:=gen_random_uuid();
 old_result jsonb;
 result jsonb;
begin
 assert not has_function_privilege('authenticated','public.owner_set_retail_price(uuid,uuid,text,integer,integer,timestamptz)','execute');
 assert not has_table_privilege('anon','public.shop_retail_prices','select');
 assert public.owner_set_retail_price(buyer,buyer_session,'mod:month',12000,10000,null)->>'error'='forbidden';
 assert public.owner_set_retail_price(owner_id,buyer_session,'mod:month',12000,10000,null)->>'error'='forbidden';
 assert public.owner_set_retail_price(owner_id,owner_session,'mod:trial',12000,10000,null)->>'error'='invalid_price';
 assert public.owner_set_retail_price(owner_id,owner_session,'mod:month',0,10000,null)->>'error'='invalid_price';
 old_result:=public.reserve_mod_order(old_id,'month','fixture','fixture',buyer,'TESTOFF',9000,false);
 assert old_result#>>'{order,retail_list_amount}'='10000';
 assert public.owner_set_retail_price(owner_id,owner_session,'mod:month',12000,10000,null)->>'amount'='12000';
 assert public.owner_set_retail_price(owner_id,owner_session,'mod:month',13000,10000,null)->>'error'='price_conflict';
 assert public.reserve_mod_order(old_id,'month','fixture','fixture',buyer,'TESTOFF',9000,false)=old_result;
 assert public.reserve_mod_order(gen_random_uuid(),'month','fixture','fixture',buyer,'TESTOFF',9000,false)->>'error'='price_changed';
 result:=public.reserve_mod_order(gen_random_uuid(),'month','fixture','fixture',buyer,'TESTOFF',10800,false);
 assert result#>>'{order,retail_list_amount}'='12000' and result#>>'{order,discount_amount}'='1200';
 assert public.owner_set_retail_price(owner_id,owner_session,'gold:gold-1',13000,10000,null)->>'amount'='13000';
 assert public.gold_price_quote('gold-1',null)->>'baseAmount'='13000';
 result:=public.reserve_gold_qr_order_v3(gen_random_uuid(),'gold-1',null,13000,null);
 assert result#>>'{order,list_amount}'='13000';
 assert public.owner_set_retail_price(owner_id,owner_session,'dns:spotify:month',13000,12000,null)->>'amount'='13000';
 assert public.reserve_zio_order(buyer,gen_random_uuid(),'dns','spotify','month','Fixture',12000,null,null,'qr',12000)->>'error'='price_changed';
 result:=public.reserve_zio_order(buyer,gen_random_uuid(),'dns','spotify','month','Fixture',13000,null,null,'qr',13000);
 assert result#>>'{order,list_amount}'='13000';
 assert public.shop_discount(100000000,99)=99000000;
end $$;
rollback;
