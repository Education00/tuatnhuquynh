alter table public.locket_orders alter column amount drop expression, add column transfer_number bigint unique;
create table public.locket_transfer_counter (singleton boolean primary key check(singleton), last_number bigint not null);
alter table public.locket_transfer_counter enable row level security;
revoke all on public.locket_transfer_counter from public,anon,authenticated;
grant select,update on public.locket_transfer_counter to service_role;
insert into public.locket_transfer_counter values(true,199+floor(random()*100)::int);
create function public.set_locket_order_terms() returns trigger language plpgsql set search_path='' as $$
begin
  new.amount := case new.plan when 'year' then 5000 when 'lifetime' then 10000 end;
  update public.locket_transfer_counter set last_number=last_number+1 returning last_number into strict new.transfer_number;
  return new;
end $$;
create trigger set_locket_order_terms before insert on public.locket_orders for each row execute function public.set_locket_order_terms();
