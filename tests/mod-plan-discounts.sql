-- Local-only fixtures. No external payments or activations.
begin;
update public.gold_qr_checkout_control set discounts_enabled=true,wallet_enabled=true;
insert into public.gold_coupons(code,percent,max_uses,expires_at,plan) values
 ('LESS10',10,1,now()+interval '1 day','mod'),('MORE30',30,1,now()+interval '1 day','mod');
insert into public.gold_plan_discounts(plan,percent,enabled)
 select plan,20,true from unnest(array['month','quarter','halfYear','year','lifetime']) plan
 on conflict(plan) do update set percent=20, enabled=true;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
insert into public.gold_wallet_admin_credits(user_id,actor_id,request_id,amount,reason)
 select id,id,gen_random_uuid(),16000,'Test credit' from auth.users where id='11111111-1111-4111-8111-111111111111';
set local role service_role;
do $$
declare
 buyer uuid:='11111111-1111-4111-8111-111111111111';
 req uuid:=gen_random_uuid();
 result jsonb;
 item text;
begin
 foreach item in array array['month','quarter','halfYear','year','lifetime'] loop
  assert (public.mod_price_quote(item,null,null)->>'amount')::int=public.mod_list_price(item)*8/10;
 end loop;
 assert public.mod_price_quote('trial',null,null)->>'error'='invalid_plan';
 assert public.mod_price_quote('month','LESS10',null)->>'applied'='plan';
 assert public.mod_price_quote('month','MORE30',null)->>'applied'='coupon';
 assert public.reserve_mod_order(req,'month','tester','uid',buyer,null,10000,false)->>'error'='price_changed';
 result:=public.reserve_mod_order(req,'month','tester','uid',buyer,'LESS10',8000,true);
 assert result#>>'{order,plan_discount_percent}'='20' and result#>>'{order,coupon_code}' is null;
 assert result=public.reserve_mod_order(req,'month','tester','uid',buyer,'LESS10',8000,true);
 assert public.my_wallet_balance_for_service(buyer)=8000 and public.gold_coupon_sales_usage('LESS10')=0;
 result:=public.reserve_mod_order(gen_random_uuid(),'month','tester','uid',buyer,'MORE30',7000,false);
 assert result#>>'{order,coupon_code}'='MORE30' and result#>>'{order,plan_discount_percent}' is null;
 assert public.gold_coupon_sales_usage('MORE30')=1;
end $$;
reset role;
update public.gold_plan_discounts set percent=100 where plan='month';
set local role service_role;
do $$ declare result jsonb; begin
 result:=public.reserve_mod_order(gen_random_uuid(),'month','tester','uid',null,null,0,false);
 assert result#>>'{order,amount}'='0' and result#>>'{order,paid_at}' is not null;
 assert result#>>'{order,plan_discount_percent}'='100' and result#>>'{order,coupon_code}' is null;
end $$;
rollback;
