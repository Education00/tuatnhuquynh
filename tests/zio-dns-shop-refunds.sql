-- Local fixtures only. Validates DNS/shop immediate refund and terminal stop locks.
begin;
insert into auth.users(id) values ('33333333-3333-4333-8333-333333333333'),('44444444-4444-4444-8444-444444444444');
insert into public.gold_wallet_admin_credits(user_id,actor_id,request_id,amount,reason)
 select id,id,gen_random_uuid(),50000,'Test credit' from auth.users where id='33333333-3333-4333-8333-333333333333';
insert into public.gold_coupons(code,percent,max_uses,expires_at,plan) values
 ('DNS10',10,1,now()+interval '1 day','zio-spotify'),
 ('DNS100',100,1,now()+interval '1 day','zio-wink');

do $$
declare
 buyer uuid:='33333333-3333-4333-8333-333333333333';
 w jsonb; f jsonb; qr_id uuid; ok_id uuid; w_code bigint; f_code bigint;
begin
 assert not has_table_privilege('service_role','public.zio_wallet_refunds','insert,update,delete');
 assert not has_function_privilege('authenticated','ha_payments.guard_zio_stop()','execute');

 -- Wallet DNS order stopped on insufficient credit refunds once and releases coupon.
 w:=public.reserve_zio_order(buyer,gen_random_uuid(),'dns','spotify','1month','Spotify · 1 tháng',25000,null,'DNS10','wallet',22500);
 w_code:=(w->'order'->>'order_code')::bigint;
 assert public.my_wallet_balance_for_service(buyer)=27500;
 assert public.gold_coupon_sales_usage('DNS10')=1;
 set local role service_role;
 update public.zio_orders set state='refunded',zio_stop_reason='insufficient' where order_code=w_code and state='queued';
 update public.zio_orders set state='refunded',zio_stop_reason='insufficient' where order_code=w_code and state='queued';
 assert public.my_wallet_balance_for_service(buyer)=50000;
 assert public.gold_coupon_sales_usage('DNS10')=0;
 assert (select count(*) from public.zio_wallet_refunds where order_code=w_code and amount=22500)=1;
 begin
  update public.zio_orders set state='queued' where order_code=w_code;
  raise exception 'refunded dns order resumed';
 exception when others then assert sqlerrm='zio_terminal'; end;
 begin
  update public.zio_orders set state='sending' where order_code=w_code;
  raise exception 'refunded dns order resent';
 exception when others then assert sqlerrm='zio_terminal'; end;
 reset role;

 -- Free DNS order stopped on insufficient credit closes with no wallet refund.
 f:=public.reserve_zio_order(buyer,gen_random_uuid(),'dns','wink','1month','Wink · 1 tháng',6000,null,'DNS100','free',0);
 f_code:=(f->'order'->>'order_code')::bigint;
 set local role service_role;
 update public.zio_orders set state='closed',zio_stop_reason='insufficient' where order_code=f_code and state='queued';
 assert exists(select from public.zio_orders where order_code=f_code and state='closed' and zio_stop_reason='insufficient');
 assert not exists(select from public.zio_wallet_refunds where order_code=f_code);
 assert public.gold_coupon_sales_usage('DNS100')=0;
 assert public.my_wallet_balance_for_service(buyer)=50000;
 reset role;

 -- QR shop order paid then rejected by stale worker trying to re-queue converts to refund.
 qr_id:=gen_random_uuid();
 insert into public.zio_orders(id,user_id,kind,product,title,amount,list_amount,discount_amount,payment_method,state,payment_link_id,customer_input)
 values(qr_id,buyer,'shop','item-1','Shop item',15000,15000,0,'qr','unpaid','mock-zio-qr','buyer-input');
 update public.zio_orders set state='queued',paid_at=now() where id=qr_id and state='unpaid';
 update public.zio_orders set state='sending' where id=qr_id and state='queued';
 update public.zio_orders set state='queued' where id=qr_id and state='sending';
 assert exists(select from public.zio_orders where id=qr_id and state='refunded' and zio_stop_reason='insufficient' and customer_input is null);
 assert public.my_wallet_balance_for_service(buyer)=65000;

 -- Ready DNS order is immutable and cannot be refunded.
 ok_id:=gen_random_uuid();
 insert into public.zio_orders(id,user_id,kind,product,package,title,amount,list_amount,discount_amount,payment_method,state,payment_link_id,paid_at)
 values(ok_id,buyer,'dns','wink','1month','Wink ok',6000,6000,0,'qr','queued','mock-zio-qr-2',now());
 update public.zio_orders set state='sending' where id=ok_id;
 update public.zio_orders set state='ready',delivery='{"dohUrl":"https://dns.ziokatzhub.online/ok"}'::jsonb where id=ok_id;
 begin
  update public.zio_orders set state='refunded',zio_stop_reason='insufficient' where id=ok_id;
  raise exception 'ready dns order refunded';
 exception when others then assert sqlerrm='zio_terminal'; end;
 assert public.my_wallet_balance_for_service(buyer)=65000;
end $$;

set local role authenticated;
set local request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
do $$
begin
 assert public.my_wallet_balance()=65000;
 assert (select count(*) from public.my_wallet_activity() where kind='refund' and id like 'x%')=2;
end $$;
set local request.jwt.claim.sub='44444444-4444-4444-8444-444444444444';
do $$
begin
 assert not exists(select from public.zio_wallet_refunds);
 assert public.my_wallet_balance()=0;
end $$;
rollback;
