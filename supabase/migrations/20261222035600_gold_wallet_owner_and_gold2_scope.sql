set local lock_timeout='3s';

-- Restrict wallet payment of a Gold order strictly to the account that created it.
create or replace function public.pay_gold_from_wallet(p_token uuid, p_owner uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  o public.gold_qr_orders;
  debit public.gold_wallet_debits;
  funds bigint;
begin
  if p_owner is null or p_token is null then return jsonb_build_object('state','not_found'); end if;
  select * into o from public.gold_qr_orders where checkout_token=p_token for update;
  if not found then return jsonb_build_object('state','not_found'); end if;
  if o.user_id is distinct from p_owner then return jsonb_build_object('state','unavailable'); end if;
  if o.paid_at is not null or o.wallet_paid_at is not null then
    select * into debit from public.gold_wallet_debits where order_code=o.order_code and user_id=p_owner;
    if found then return jsonb_build_object('state','paid','code',o.order_code,'amount',o.amount); end if;
    return jsonb_build_object('state','unavailable');
  end if;
  if not exists(select 1 from public.gold_qr_checkout_control where singleton and enabled and wallet_enabled) then
    return jsonb_build_object('state','disabled');
  end if;
  if o.qr_claim_at is not null or o.payment_link_id is not null or o.expires_at<=clock_timestamp() then
    return jsonb_build_object('state','unavailable');
  end if;
  -- Serialize debits for the same owner, even across different orders.
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
  if exists(select 1 from public.gold_wallet_restrictions where user_id=p_owner and frozen) then
    return jsonb_build_object('state','wallet_frozen');
  end if;
  if o.expires_at<=clock_timestamp() then return jsonb_build_object('state','unavailable'); end if;
  select public.my_wallet_balance_for_service(p_owner) into funds;
  if funds<o.amount then return jsonb_build_object('state','insufficient','balance',funds); end if;
  insert into public.gold_wallet_debits(order_code,user_id,amount) values(o.order_code,p_owner,o.amount);
  update public.gold_qr_orders set wallet_paid_at=clock_timestamp() where order_code=o.order_code;
  return jsonb_build_object('state','paid','code',o.order_code,'amount',o.amount,'balance',funds-o.amount);
end;
$$;
revoke all on function public.pay_gold_from_wallet(uuid,uuid) from public,anon,authenticated;
grant execute on function public.pay_gold_from_wallet(uuid,uuid) to service_role;

-- Allow owner-configured discounts and coupons for the 2-month Gold plan.
alter table public.gold_plan_discounts drop constraint gold_plan_discounts_plan_check,
  add constraint gold_plan_discounts_plan_check check (plan in
    ('gold-1','gold-2','gold-3','gold-6','gold-12','month','quarter','halfYear','year','lifetime'));

alter table public.gold_coupons drop constraint gold_coupons_plan_check,
  add constraint gold_coupons_plan_check check (plan in
    ('gold-1','gold-2','gold-3','gold-6','gold-12','mod','month','quarter','halfYear','year','lifetime','zio','zio-shop','zio-all','zio-50in1','zio-spotify','zio-youtube','zio-duolingo','zio-soundcloud','zio-picsart','zio-camscanner','zio-wink','zio-meitu','zio-hypic','zio-faceu'));

-- Preserve all existing owner session, directory, trial and refund projections.
do $migration$
declare
  src text := pg_get_functiondef('public.owner_admin_op(uuid,text,jsonb,uuid)'::regprocedure);
  old_discount text := $d$plan_name not in ('gold-1','gold-3','gold-6','gold-12','month','quarter','halfYear','year','lifetime')$d$;
  new_discount text := $d$plan_name not in ('gold-1','gold-2','gold-3','gold-6','gold-12','month','quarter','halfYear','year','lifetime')$d$;
  old_coupon text := $c$plan_name not in ('gold-1','gold-3','gold-6','gold-12','mod','month','quarter','halfYear','year','lifetime','zio','zio-shop','zio-all','zio-50in1','zio-spotify','zio-youtube','zio-duolingo','zio-soundcloud','zio-picsart','zio-camscanner','zio-wink','zio-meitu','zio-hypic','zio-faceu')$c$;
  new_coupon text := $c$plan_name not in ('gold-1','gold-2','gold-3','gold-6','gold-12','mod','month','quarter','halfYear','year','lifetime','zio','zio-shop','zio-all','zio-50in1','zio-spotify','zio-youtube','zio-duolingo','zio-soundcloud','zio-picsart','zio-camscanner','zio-wink','zio-meitu','zio-hypic','zio-faceu')$c$;
begin
  if strpos(src, old_discount) = 0 then raise exception 'Unexpected owner discount validation'; end if;
  if strpos(src, old_coupon) = 0 then raise exception 'Unexpected owner coupon validation'; end if;
  src := replace(src, old_discount, new_discount);
  src := replace(src, old_coupon, new_coupon);
  execute src;
end
$migration$;

-- Distinguish an unauthorized reconciliation key from an empty queue.
create or replace function public.zio_due(job_key text) returns setof public.zio_orders
language plpgsql security definer set search_path='' as $$
begin
  if not exists (select from vault.decrypted_secrets where name='shop_reconciliation_key'
                 and decrypted_secret=job_key) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query update public.zio_orders set checked_at=now()
   where id in (select id from public.zio_orders
      where (state in ('queued','pending') or
          (state='unpaid' and payment_link_id is not null and created_at>now()-interval '2 days')) and checked_at<now()-interval '1 minute'
      order by checked_at limit 8 for update skip locked) returning *;
end $$;
revoke all on function public.zio_due(text) from public,anon,authenticated;
grant execute on function public.zio_due(text) to service_role;
