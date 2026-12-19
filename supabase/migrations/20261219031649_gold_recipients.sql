-- Optional saved recipient, separate from the immutable order snapshot.
create table public.gold_recipients (
  user_id uuid primary key references auth.users(id) on delete cascade,
  referral_link text not null check (
    length(referral_link) <= 500 and
    referral_link ~ '^https://locket[.]camera/referrals/[a-zA-Z0-9_-]+(/[a-zA-Z0-9_-]+)*/?([?][a-zA-Z0-9_.%=&-]+)?$'
  )
);
alter table public.gold_recipients enable row level security;
revoke all on public.gold_recipients from public, anon, authenticated;
grant select, insert, update, delete on public.gold_recipients to authenticated;
create policy own_gold_recipient on public.gold_recipients
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
