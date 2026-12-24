-- Use a fresh local database with the migrations applied.
begin;
insert into auth.users(id) values ('28282828-2543-4632-8263-896462624222'),('42282828-2543-4632-8263-896462624222');
update public.gold_qr_checkout_control set enabled=true,discounts_enabled=true,wallet_enabled=true;
insert into public.gold_coupons(code,percent,max_uses,expires_at) values ('TESTSAVE10',10,1,now()+interval '1 day');
set local role service_role;
do $$
declare
  buyer uuid:='28282828-2543-4632-8263-896462624222';
  other_buyer uuid:='42282828-2543-4632-8263-896462624222';
  request_id uuid:=gen_random_uuid();
  reserved jsonb;
  guest_token uuid;
  order_token uuid;
begin
  reserved:=public.reserve_gold_qr_order_v3(request_id,'gold-1','TESTSAVE10',9000,buyer);
  if reserved->'order' is null then raise exception 'reserve failed'; end if;
  if public.reserve_gold_qr_order_v3(request_id,'gold-1','TESTSAVE10',9000,buyer) is distinct from reserved then
    raise exception 'duplicate order';
  end if;
  if public.reserve_gold_qr_order_v3(request_id,'gold-1','TESTSAVE10',9000,null)->>'error'
    is distinct from 'order_conflict' then raise exception 'request owner mismatch'; end if;
  if public.gold_coupon_sales_usage('TESTSAVE10')<>1 then raise exception 'missing reservation';end if;
  update public.gold_qr_orders set qr_claim_at=now(),closed_at=now() where coupon_code='TESTSAVE10';
  if public.gold_coupon_sales_usage('TESTSAVE10')<>0 then raise exception 'reservation not released';end if;
  reserved:=public.reserve_gold_qr_order_v3(gen_random_uuid(),'gold-1','TESTSAVE10',9000,buyer);
  order_token:=(reserved->'order'->>'checkout_token')::uuid;
  guest_token:=(public.reserve_gold_qr_order_v3(gen_random_uuid(),'gold-2',null,20000,null)->'order'->>'checkout_token')::uuid;
  perform public.reserve_wallet_topup(buyer,50000);
  perform public.reserve_wallet_topup(buyer,50000);
  perform public.reserve_wallet_topup(other_buyer,50000);
  update public.wallet_topups set paid_at=now() where user_id in (buyer,other_buyer) and paid_at is null;
  if public.pay_gold_from_wallet(order_token,other_buyer)->>'state' is distinct from 'unavailable' then
    raise exception 'cross-account wallet payment allowed';
  end if;
  if public.pay_gold_from_wallet(guest_token,other_buyer)->>'state' is distinct from 'unavailable' then
    raise exception 'guest order wallet payment allowed';
  end if;
  if public.my_wallet_balance_for_service(other_buyer)<>50000 then
    raise exception 'other buyer debited';
  end if;
  for i in 1..2 loop
    if public.pay_gold_from_wallet(order_token,buyer)->>'state' is distinct from 'paid' then
      raise exception 'wallet charge failed';
    end if;
  end loop;
  reset role; -- Discount fixtures are created by the test owner.
  insert into public.gold_plan_discounts(plan,percent,enabled) values ('gold-2',10,false);
  insert into public.gold_coupons(code,percent,plan,max_uses,expires_at) values ('TESTGOLD2',10,'gold-2',1,now()+interval '1 day');
end $$;
set local role authenticated;
set local request.jwt.claim.sub='28282828-2543-4632-8263-896462624222';
do $$
declare code bigint;
begin
  if public.my_wallet_balance()<>41000 or (select count(*) from public.my_wallet_activity())<>2 then
    raise exception 'duplicate credit or debit';
  end if;
  select order_code into strict code from public.my_orders() where paid_at is not null;
  perform public.rate_order(code,5::smallint);
  perform public.rate_order(code,4::smallint);
  if public.shop_ratings()->>'count' is distinct from '1' or
     (public.shop_ratings()->>'average')::numeric is distinct from 4 then
    raise exception 'duplicate rating';
  end if;
  begin
    perform public.rate_order((select order_code from public.my_orders() where paid_at is null limit 1),4::smallint);
    raise exception 'unpaid order rating';
  exception when raise_exception then
    if sqlerrm<>'order_unavailable' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','42282828-2543-4632-8263-896462624222',true);
  -- The second buyer has exactly one top-up of their own, and no orders or debits.
  if exists(select from public.my_orders()) or (select count(*) from public.my_wallet_activity())<>1
     or not exists(select from public.my_wallet_activity() where kind='topup' and amount=50000)
     or public.my_wallet_balance()<>50000 then
    raise exception 'cross-account access';
  end if;
  begin
    perform public.rate_order(code,3::smallint);
    raise exception 'cross-account rating';
  exception when raise_exception then
    if sqlerrm<>'order_unavailable' then raise; end if;
  end;
end $$;
rollback;
