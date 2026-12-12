-- Customer ownership is set by the server only, using a verified Supabase session.
alter table public.gold_qr_orders
  add column user_id uuid references auth.users(id) on delete set null,
  add column closed_at timestamptz,
  add column checked_at timestamptz;
alter table public.locket_orders
  add column user_id uuid references auth.users(id) on delete set null,
  add column closed_at timestamptz,
  add column checked_at timestamptz;
alter table public.wallet_topups add column closed_at timestamptz, add column checked_at timestamptz;
create index gold_qr_owner on public.gold_qr_orders(user_id,order_code desc);
create index locket_owner on public.locket_orders(user_id,order_code desc);

-- A lookup after a network timeout returns a payOS link ID but no QR image.
do $$
declare pairing text;
begin
  select conname into strict pairing from pg_constraint
    where conrelid='public.gold_qr_orders'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%payment_link_id IS NULL%qr IS NULL%';
  execute format('alter table public.gold_qr_orders drop constraint %I',pairing);
end $$;
alter table public.gold_qr_orders add constraint gold_qr_requires_link
  check (qr is null or payment_link_id is not null);

-- Keep an unpaid coupon reserved until payOS confirms closure without receipts.
create or replace function public.gold_coupon_sales_usage(p_code text) returns bigint
language sql stable security invoker set search_path='' as $$
  select count(*) from public.gold_qr_orders where coupon_code=p_code and (
    paid_at is not null or wallet_paid_at is not null or
    (closed_at is null and (expires_at>statement_timestamp() or qr_claim_at is not null))
  );
$$;

create or replace function public.gold_price_quote(p_plan text,p_coupon text default null) returns jsonb language plpgsql stable security invoker set search_path='' as $$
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
     if public.gold_coupon_sales_usage(requested)>=c.max_uses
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

create function public.reserve_gold_qr_order_v3(p_request uuid,p_plan text,p_coupon text,p_expected_amount integer,p_owner uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare q jsonb; o public.gold_qr_orders; cfg public.gold_qr_checkout_control;
 requested text:=nullif(upper(btrim(coalesce(p_coupon,''))),''); final integer;
begin
 if p_request is null then return jsonb_build_object('error','invalid_order'); end if;
 perform pg_advisory_xact_lock(91832967);
 select * into o from public.gold_qr_orders where request_id=p_request;
 if found then
   if o.user_id is distinct from p_owner or o.plan is distinct from p_plan or o.promo_requested is distinct from requested or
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
 insert into public.gold_qr_orders(request_id,plan,amount,list_amount,discount_amount,promo_requested,coupon_code,user_id)
 values(p_request,p_plan,final,(q->>'baseAmount')::integer,(q->>'discountAmount')::integer,
        requested,case when q->>'applied'='coupon' then requested end,p_owner) returning * into o;
 return jsonb_build_object('order',to_jsonb(o));
end $$;
revoke all on function public.reserve_gold_qr_order_v3(uuid,text,text,integer,uuid) from public,anon,authenticated;
grant execute on function public.reserve_gold_qr_order_v3(uuid,text,text,integer,uuid) to service_role;

create table public.order_ratings (
  order_code bigint primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  stars smallint not null check(stars between 1 and 5)
);
create index order_ratings_user on public.order_ratings(user_id);
alter table public.order_ratings enable row level security;
revoke all on public.order_ratings from public,anon,authenticated;

-- Do not expose the order tables or their payment tokens to the Data API.
create function public.my_orders(before_code bigint default null)
returns table(order_code bigint,plan text,amount integer,created_at timestamptz,
  expires_at timestamptz,paid_at timestamptz,checkout_token uuid,stars smallint)
language sql stable security definer set search_path='' as $$
  with owned as (
    select o.order_code,o.plan,o.amount,o.created_at,least(o.expires_at,o.closed_at) expires_at,
      coalesce(o.paid_at,o.wallet_paid_at) paid_at,o.checkout_token
    from public.gold_qr_orders o
    left join public.gold_wallet_debits d on d.order_code=o.order_code
    where coalesce(d.user_id,o.user_id)=(select auth.uid())
    union all
    select m.order_code,m.plan,m.amount,m.created_at,least(m.expires_at,m.closed_at),m.paid_at,m.checkout_token
    from public.locket_orders m where m.user_id=(select auth.uid())
  )
  select o.*,r.stars from owned o left join public.order_ratings r using(order_code)
  where before_code is null or o.order_code<before_code
  order by o.order_code desc limit 21;
$$;
revoke all on function public.my_orders(bigint) from public,anon;
grant execute on function public.my_orders(bigint) to authenticated;

create function public.rate_order(p_code bigint,p_stars smallint) returns void
language plpgsql security definer set search_path='' as $$
declare owner_id uuid := auth.uid();
begin
  if owner_id is null or not exists(
    select 1 from public.gold_qr_orders g left join public.gold_wallet_debits d using(order_code)
    where g.order_code=p_code and coalesce(d.user_id,g.user_id)=owner_id
      and coalesce(g.paid_at,g.wallet_paid_at) is not null
    union all
    select 1 from public.locket_orders m where m.order_code=p_code and m.user_id=owner_id and m.paid_at is not null
  ) then raise exception 'order_unavailable'; end if;
  insert into public.order_ratings as r values (p_code,owner_id,p_stars)
    on conflict(order_code) do update set stars=excluded.stars where r.user_id=owner_id;
end $$;
revoke all on function public.rate_order(bigint,smallint) from public,anon;
grant execute on function public.rate_order(bigint,smallint) to authenticated;

create function public.shop_ratings() returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('count',count(*),'average',round(avg(stars),1)) from public.order_ratings;
$$;
revoke all on function public.shop_ratings() from public;
grant execute on function public.shop_ratings() to anon,authenticated;

-- One statement for all movement types, with the existing owner policies.
create function public.my_wallet_activity(before_time timestamptz default null,before_id text default null)
returns table(id text, kind text, amount integer, created_at timestamptz, order_code bigint,
  paid_at timestamptz,expires_at timestamptz,checkout_url text)
language sql stable security invoker set search_path='' as $$
 with movements as (
  select 't'||t.order_code id,'topup' kind,t.amount,t.created_at,t.order_code,t.paid_at,
     least(t.expires_at,t.closed_at) expires_at,t.checkout_url from public.wallet_topups t
     where t.user_id=(select auth.uid())
  union all
  select 'd'||d.order_code,'debit',d.amount,d.created_at,d.order_code,d.created_at,null,null
     from public.gold_wallet_debits d where d.user_id=(select auth.uid())
  union all
  select 'c'||c.id,'credit',c.amount,c.created_at,null,c.created_at,null,null
     from public.gold_wallet_admin_credits c where c.user_id=(select auth.uid())
 )
 select * from movements where before_time is null or (created_at,id)<(before_time,before_id)
 order by created_at desc,id desc limit 21;
$$;
revoke all on function public.my_wallet_activity(timestamptz,text) from public,anon;
grant execute on function public.my_wallet_activity(timestamptz,text) to authenticated;

grant update(display_name,username,avatar) on public.customer_accounts to authenticated;
create policy customer_account_update on public.customer_accounts for update to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
