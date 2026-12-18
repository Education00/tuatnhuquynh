-- Legacy orders continue to accept a recipient at activation.
alter table public.gold_qr_orders add column recipient_link text;

-- Keep the existing price, coupon, rate-limit and reservation checks in one transaction.
create function public.reserve_linked_gold_order(
  p_request uuid, p_plan text, p_coupon text, p_expected_amount integer, p_owner uuid, p_link text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  if p_owner is null or p_link is null or length(p_link)>500 or
     p_link !~ '^https://locket[.]camera/referrals/[a-zA-Z0-9_-]+(/[a-zA-Z0-9_-]+)*/?([?][a-zA-Z0-9_.%=&-]+)?$'
  then return jsonb_build_object('error','invalid_link'); end if;
  result := public.reserve_gold_qr_order_v3(p_request,p_plan,p_coupon,p_expected_amount,p_owner);
  if result ? 'error' then return result; end if;
  if result->'order'->>'recipient_link' is null then
    update public.gold_qr_orders set recipient_link=p_link
      where request_id=p_request and user_id=p_owner and recipient_link is null;
    if not found then raise exception 'reservation mismatch'; end if;
  elsif result->'order'->>'recipient_link' is distinct from p_link then
    return jsonb_build_object('error','order_conflict');
  end if;
  return result #- '{order,recipient_link}';
end $$;
revoke all on function public.reserve_linked_gold_order(uuid,text,text,integer,uuid,text) from public, anon, authenticated;
grant execute on function public.reserve_linked_gold_order(uuid,text,text,integer,uuid,text) to service_role;
