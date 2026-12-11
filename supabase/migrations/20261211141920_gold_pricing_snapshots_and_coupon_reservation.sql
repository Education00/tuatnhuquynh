alter table public.gold_qr_orders add column list_amount integer, add column discount_amount integer not null default 0,
 add column promo_requested text, add column coupon_code text references public.gold_coupons(code) on delete restrict on update restrict;
update public.gold_qr_orders set list_amount=amount where list_amount is null;
alter table public.gold_qr_orders alter column list_amount set not null;
do $$ declare constraints text[]; begin
 select array_agg(conname) into constraints from pg_constraint where conrelid='public.gold_qr_orders'::regclass and contype='c'
 and pg_get_constraintdef(oid) like '%10000%' and pg_get_constraintdef(oid) like '%85000%';
 if coalesce(cardinality(constraints),0)<>1 then raise exception 'gold_fixed_price_constraint_not_unique'; end if;
 execute format('alter table public.gold_qr_orders drop constraint %I',constraints[1]);
end $$;
alter table public.gold_qr_orders add constraint gold_order_snapshot_valid check (
 list_amount=case plan when 'gold-1' then 10000 when 'gold-3' then 25000 when 'gold-6' then 50000 when 'gold-12' then 85000 end
 and discount_amount>=0 and amount=list_amount-discount_amount and amount>=2000
 and (coupon_code is null or (coupon_code is not distinct from promo_requested and discount_amount>0))
);
create index gold_orders_coupon_idx on public.gold_qr_orders(coupon_code) where coupon_code is not null;
create function public.gold_order_price_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if TG_OP='INSERT' then new.list_amount=coalesce(new.list_amount,new.amount);
 elsif row(new.plan,new.amount,new.list_amount,new.discount_amount,new.promo_requested,new.coupon_code) is distinct from
       row(old.plan,old.amount,old.list_amount,old.discount_amount,old.promo_requested,old.coupon_code)
 then raise exception 'gold_price_snapshot_immutable';
 end if;
 return new;
end $$;
revoke all on function public.gold_order_price_guard() from public,anon,authenticated;
create trigger gold_order_price_guard before insert or update on public.gold_qr_orders for each row execute function public.gold_order_price_guard();

create function public.gold_price_quote(p_plan text,p_coupon text default null) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare base integer; auto_saved integer:=0; code_saved integer:=0; saved integer; allow_discounts boolean;
 c public.gold_coupons; requested text:=nullif(upper(btrim(coalesce(p_coupon,''))),''); source text:='none';
begin
 base:=case p_plan when 'gold-1' then 10000 when 'gold-3' then 25000 when 'gold-6' then 50000 when 'gold-12' then 85000 end;
 if base is null then return jsonb_build_object('error','invalid_plan'); end if;
 select discounts_enabled into allow_discounts from public.gold_qr_checkout_control where singleton;
 if allow_discounts then
   select least(base-2000,base*coalesce((select percent from public.gold_plan_discounts where plan=p_plan and enabled),0)/100) into auto_saved;
   if requested is not null then
     if requested !~ '^[A-Z0-9][A-Z0-9_-]{2,31}$' then return jsonb_build_object('error','invalid_promo'); end if;
     select * into c from public.gold_coupons where code=requested and enabled and (plan is null or plan=p_plan) and expires_at>statement_timestamp();
     if not found then return jsonb_build_object('error','invalid_promo'); end if;
     if (select count(*) from public.gold_qr_orders where coupon_code=requested and
         (expires_at>statement_timestamp() or paid_at is not null or wallet_paid_at is not null or qr_claim_at is not null))>=c.max_uses
      then return jsonb_build_object('error','invalid_promo');
     end if;
     code_saved:=least(base-2000,base*c.percent/100);
   end if;
 elsif requested is not null then return jsonb_build_object('error','invalid_promo');
 end if;
 if code_saved>auto_saved then source:='coupon'; elsif auto_saved>0 then source:='plan'; end if;
 saved:=greatest(auto_saved,code_saved);
 return jsonb_build_object('plan',p_plan,'baseAmount',base,'discountAmount',saved,'amount',base-saved,'promo',requested,'applied',source);
end $$;
revoke all on function public.gold_price_quote(text,text) from public,anon,authenticated;
grant execute on function public.gold_price_quote(text,text) to service_role;

create function public.reserve_gold_qr_order_v2(p_request uuid,p_plan text,p_coupon text,p_expected_amount integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare q jsonb; o public.gold_qr_orders; cfg public.gold_qr_checkout_control;
 requested text:=nullif(upper(btrim(coalesce(p_coupon,''))),''); final integer;
begin
 if p_request is null then return jsonb_build_object('error','invalid_order'); end if;
 perform pg_advisory_xact_lock(91832967);
 select * into o from public.gold_qr_orders where request_id=p_request;
 if found then
   if o.plan is distinct from p_plan or o.promo_requested is distinct from requested or
      (p_expected_amount is not null and o.amount is distinct from p_expected_amount)
    then return jsonb_build_object('error','order_conflict');
   end if;
   return jsonb_build_object('order',to_jsonb(o));
 end if;
 select * into cfg from public.gold_qr_checkout_control where singleton;
 if not coalesce(cfg.enabled,false) then return jsonb_build_object('error','gold_not_open'); end if;
 q:=public.gold_price_quote(p_plan,p_coupon);
 if q ? 'error' then return q; end if;
 final:=(q->>'amount')::integer;
 if (cfg.discounts_enabled or p_expected_amount is not null) and p_expected_amount is distinct from final
  then return jsonb_build_object('error','price_changed');
 end if;
 if (select count(*) from public.gold_qr_orders where created_at > now()-interval '1 minute')>=20
  then return jsonb_build_object('error','rate_limit');
 end if;
 insert into public.gold_qr_orders(request_id,plan,amount,list_amount,discount_amount,promo_requested,coupon_code)
 values(p_request,p_plan,final,(q->>'baseAmount')::integer,(q->>'discountAmount')::integer,
        requested,case when q->>'applied'='coupon' then requested end) returning * into o;
 return jsonb_build_object('order',to_jsonb(o));
end $$;
revoke all on function public.reserve_gold_qr_order_v2(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.reserve_gold_qr_order_v2(uuid,text,text,integer) to service_role;

create or replace function public.gold_coupon_sales_usage(p_code text) returns bigint
language sql stable security invoker set search_path='' as $$
  select count(*) from public.gold_qr_orders where coupon_code=p_code
  and (expires_at>statement_timestamp() or paid_at is not null or wallet_paid_at is not null or qr_claim_at is not null);
$$;
