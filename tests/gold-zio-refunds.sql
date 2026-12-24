-- Local fixtures only. The cron job is called directly, without waiting for a real payment.
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
update public.gold_qr_checkout_control set wallet_enabled=true,enabled=true,discounts_enabled=true;
insert into public.gold_wallet_admin_credits(user_id,actor_id,request_id,amount,reason)
 select id,id,gen_random_uuid(),20000,'Test credit' from auth.users where id='11111111-1111-4111-8111-111111111111';
insert into public.gold_coupons(code,percent,max_uses,expires_at,plan) values
 ('GOLD10',10,2,now()+interval '1 day','gold-1'),('GOLD100',100,1,now()+interval '1 day','gold-1');

do $$
declare
 buyer uuid:='11111111-1111-4111-8111-111111111111';
 w public.gold_qr_orders; q public.gold_qr_orders; f public.gold_qr_orders; r public.gold_qr_orders;
 v uuid;
begin
 assert not has_table_privilege('service_role','public.gold_wallet_refunds','insert,update,delete');
 assert not has_function_privilege('authenticated','ha_payments.expire_zio_gold()','execute');
 v:=gen_random_uuid();
 perform public.reserve_gold_qr_order_v3(v,'gold-1','GOLD10',9000,buyer);
 update public.gold_qr_orders set gold_connection_id=gen_random_uuid() where request_id=v returning * into strict w;
 assert public.pay_gold_from_wallet(w.checkout_token,buyer)->>'state'='paid';
 assert public.my_wallet_balance_for_service(buyer)=11000;
 assert exists(select from public.zio_orders where gold_id=v and state='queued');
 perform ha_payments.expire_zio_gold();
 assert public.my_wallet_balance_for_service(buyer)=11000;
 set local role service_role;
 update public.zio_orders set state='refunded',gold_stop_reason='failed' where gold_id=v and state='queued';
 update public.zio_orders set state='refunded',gold_stop_reason='failed' where gold_id=v and state='queued';
 assert public.pay_gold_from_wallet(w.checkout_token,buyer)->>'state'='paid';
 assert public.my_wallet_balance_for_service(buyer)=20000;
 assert public.gold_coupon_sales_usage('GOLD10')=0;
 assert (select count(*) from public.gold_wallet_refunds where amount=9000)=1;
 assert not exists(select from public.zio_orders where gold_id=v and (state<>'refunded' or customer_input is not null));
 begin
  update public.zio_orders set state='queued' where gold_id=v;
  raise exception 'old order resumed';
 exception when others then assert sqlerrm='gold_terminal'; end;
 reset role;
 v:=gen_random_uuid();
 perform public.reserve_gold_qr_order_v3(v,'gold-3',null,30000,buyer);
 update public.gold_qr_orders set gold_connection_id=gen_random_uuid(),qr_claim_at=now(),payment_link_id='mock-qr',paid_at=clock_timestamp()-interval '119 seconds'
  where request_id=v returning * into strict q;
 -- Even a stale worker attempting an immediate refund must wait the last second.
 update public.zio_orders set state='refunded',gold_stop_reason='insufficient' where gold_id=v;
 perform ha_payments.expire_zio_gold();
 assert exists(select from public.zio_orders where gold_id=v and state='waiting' and customer_input is null);
 assert public.my_wallet_balance_for_service(buyer)=20000;
 begin
   update public.zio_orders set state='sending' where gold_id=v;
   raise exception 'resent a waiting order';
 exception when others then assert sqlerrm='gold_wait_locked'; end;
 perform pg_sleep_until(q.paid_at+interval '120.01 seconds');
 perform ha_payments.expire_zio_gold();
 perform ha_payments.expire_zio_gold();
 assert exists(select from public.zio_orders where gold_id=v and state='refunded' and gold_stop_reason='insufficient');
 assert public.my_wallet_balance_for_service(buyer)=50000;
 assert not exists(select from public.gold_wallet_debits where order_code=q.order_code);
 v:=gen_random_uuid();
 perform public.reserve_gold_qr_order_v3(v,'gold-1','GOLD100',0,buyer);
 update public.gold_qr_orders set gold_connection_id=gen_random_uuid() where request_id=v returning * into strict f;
 update public.zio_orders set state='sending' where gold_id=v;
 update public.zio_orders set state='closed',gold_stop_reason='failed' where gold_id=v;
 assert exists(select from public.zio_orders where gold_id=v and state='closed');
 assert not exists(select from public.gold_wallet_refunds where order_code=f.order_code);
 v:=gen_random_uuid();
 perform public.reserve_gold_qr_order_v3(v,'gold-1',null,10000,buyer);
 update public.gold_qr_orders set gold_connection_id=gen_random_uuid(),qr_claim_at=now(),payment_link_id='mock-qr-2',paid_at=now()
  where request_id=v returning * into strict r;
 update public.zio_orders set state='sending' where gold_id=v;
 update public.zio_orders set state='pending',job_id='test-job',customer_input=null where gold_id=v;
 update public.zio_orders set state='ready' where gold_id=v;
 begin
  update public.zio_orders set state='refunded',gold_stop_reason='failed' where gold_id=v;
  raise exception 'successful order refunded';
 exception when others then assert sqlerrm='gold_terminal'; end;
 assert public.my_wallet_balance_for_service(buyer)=50000;
 -- A delayed queue worker racing the expiry sweep must never get a sending row.
 v:=gen_random_uuid();
 perform public.reserve_gold_qr_order_v3(v,'gold-1',null,10000,buyer);
 update public.gold_qr_orders set gold_connection_id=gen_random_uuid(),qr_claim_at=now(),payment_link_id='mock-qr-3',
    paid_at=clock_timestamp()-interval '122 seconds' where request_id=v;
 update public.zio_orders set state='sending' where gold_id=v and state='queued';
 assert exists(select from public.zio_orders where gold_id=v and state='refunded' and gold_stop_reason='timeout');
 assert public.my_wallet_balance_for_service(buyer)=60000;
 -- An unverified scheduler cannot dispatch purchases.
 set local role service_role;
 begin
   perform public.zio_gold_due('wrong-key');
   raise exception 'scheduler must check key';
 exception when insufficient_privilege then null; end;
 reset role;
 assert not has_function_privilege('authenticated','public.zio_gold_due(text)','execute');
end $$;
set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$
begin
 assert public.my_wallet_balance()=60000;
 assert (select count(*) from public.my_wallet_activity() where kind='refund' and id like 'g%')=3;
 assert (select count(*) from jsonb_array_elements(public.my_order_history()->'orders') o where o->>'zio_state'='refunded')=3;
end $$;
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
do $$
begin
 assert not exists(select from public.gold_wallet_refunds);
 assert public.my_wallet_balance()=0;
end $$;
rollback;
