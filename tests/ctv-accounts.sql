-- Local Auth and wallet fixtures. Never run against production.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values
 ('11111111-1111-4111-8111-111111111111','one@example.invalid',now(),'{}'),
 ('22222222-2222-4222-8222-222222222222','two@example.invalid',now(),'{}'),
 ('33333333-3333-4333-8333-333333333333','owner@example.invalid',now(),'{"role":"admin","owner_console":true}'),
 ('44444444-4444-4444-8444-444444444444','new@example.invalid',null,'{}');
insert into auth.sessions(id,user_id) select id,id from auth.users where email like '%@example.invalid';
update public.gold_qr_checkout_control set wallet_enabled=true;
insert into public.gold_wallet_admin_credits(user_id,actor_id,request_id,amount,reason)
 select id,id,gen_random_uuid(),10000,'Test credit' from auth.users where email='one@example.invalid';

do $$
declare
 buyer uuid:='11111111-1111-4111-8111-111111111111';
 other_user uuid:='22222222-2222-4222-8222-222222222222';
 actor uuid:='33333333-3333-4333-8333-333333333333';
 req uuid:=gen_random_uuid(); code bigint; saved jsonb; plan_name text;
 grant_role jsonb:=jsonb_build_object('user_id',buyer,'enabled',true);
begin
 assert not has_function_privilege('authenticated','public.reserve_ctv_mod(uuid,uuid,uuid,text,text,integer,text)','execute');
 assert not has_function_privilege('anon','public.my_ctv()','execute');
 assert not has_table_privilege('authenticated','ha_ctv.members','insert,update,select');
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('session_id',buyer)::text,true);
 set local role authenticated;
 assert public.my_ctv()='{"enabled":false}'::jsonb;
 assert public.manage_ctv('member',grant_role)->>'error'='forbidden';
 perform set_config('request.jwt.claim.sub',actor::text,true);
 assert public.manage_ctv('list','{}')->>'error'='forbidden';
 perform set_config('request.jwt.claims',jsonb_build_object('session_id',actor)::text,true);
 assert public.manage_ctv('member','{"user_id":"44444444-4444-4444-8444-444444444444","enabled":true}')->>'error'='user_not_found';
 assert public.manage_ctv('member',grant_role)->>'ok'='true';
 assert public.manage_ctv('price','{"plan":"month","amount":12000}')->>'error'='invalid_price';
 foreach plan_name in array array['month','quarter','halfYear','year','lifetime'] loop
   assert public.manage_ctv('price',jsonb_build_object('plan',plan_name,'amount',7000))->>'ok'='true';
 end loop;
 assert public.manage_ctv('price','{"plan":"month","amount":5000}')->>'error'='price_changed';
 set local role service_role;
 assert public.reserve_ctv_mod(other_user,other_user,req,'month','test',7000,null)->>'error'='forbidden';
 assert public.reserve_ctv_mod(buyer,other_user,req,'month','test',7000,null)->>'error'='session_expired';
 assert public.reserve_ctv_mod(buyer,buyer,req,'month','test',2000,'uid')->>'error'='price_changed';
 assert public.reserve_ctv_mod(buyer,buyer,req,'month','test',7000,null)->>'lookup'='true';
 assert public.my_wallet_balance_for_service(buyer)=10000;
 saved:=public.reserve_ctv_mod(buyer,buyer,req,'month','test',7000,'uid');
 code:=(saved->>'orderCode')::bigint;
 assert saved->>'checkoutPath' like '/o/%';
 assert public.reserve_ctv_mod(buyer,buyer,req,'month','test',7000,null)=saved;
 assert public.reserve_ctv_mod(buyer,buyer,req,'month','test',7000,'uid')=saved;
 assert public.reserve_ctv_mod(buyer,buyer,req,'month','other',7000,'uid')->>'error'='order_conflict';
 assert public.reserve_ctv_mod(buyer,buyer,gen_random_uuid(),'month','test',7000,'uid')->>'error'='insufficient';
 assert public.my_wallet_balance_for_service(buyer)=3000;
 assert public.mod_price_quote('month',null,buyer)->>'amount'='10000';
 assert public.refund_unfunded_mod(code);
 assert public.my_wallet_balance_for_service(buyer)=10000;
 foreach plan_name in array array['quarter','halfYear','year','lifetime'] loop
   code:=(public.reserve_ctv_mod(buyer,buyer,gen_random_uuid(),plan_name,'test',7000,'uid')->>'orderCode')::bigint;
   assert exists(select from public.locket_orders where order_code=code and amount=7000 and retail_list_amount=7000 and mod_state='queued');
   if plan_name<>'lifetime' then assert public.refund_unfunded_mod(code); end if;
 end loop;
 update public.locket_orders set mod_state='ready' where order_code=code;
 set local role authenticated;
 assert public.manage_ctv('list','{}')#>>'{members,0,sales}'='1';
 assert public.manage_ctv('price','{"plan":"month","previous":7000,"amount":null}')->>'ok'='true';
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('session_id',buyer)::text,true);
 assert public.my_ctv()->>'total'='7000' and jsonb_array_length(public.my_ctv()->'orders')=5;
 assert not (public.my_ctv()->'prices' ? 'month');
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('session_id',actor)::text,true);
 assert public.manage_ctv('member',grant_role||'{"enabled":false}')->>'ok'='true';
 set local role service_role;
 assert public.reserve_ctv_mod(buyer,buyer,gen_random_uuid(),'year','test',7000,'uid')->>'error'='forbidden';
end $$;
rollback;
