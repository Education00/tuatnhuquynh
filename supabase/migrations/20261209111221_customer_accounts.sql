create table public.customer_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 60),
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  avatar text check (avatar is null or (length(avatar) <= 100000 and avatar ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$'))
);
alter table public.customer_accounts enable row level security;
revoke all on public.customer_accounts from public, anon, authenticated;
grant select, insert on public.customer_accounts to authenticated;
create policy "Read own account" on public.customer_accounts for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Create own account" on public.customer_accounts for insert to authenticated
  with check ((select auth.uid()) = user_id);
