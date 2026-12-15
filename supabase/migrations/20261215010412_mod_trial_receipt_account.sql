-- A guest receipt can follow one verified Ha Account. Its original secret
-- stays valid, and deleting a login must not reset the one-trial-per-UID rule.
alter table public.mod_trials
  add column receipt_account_id uuid references auth.users(id) on delete set null,
  add constraint mod_trial_account_binding check (receipt_account_id is null or trial_token is not null);
create index mod_trials_receipt_account on public.mod_trials(receipt_account_id)
  where receipt_account_id is not null;
