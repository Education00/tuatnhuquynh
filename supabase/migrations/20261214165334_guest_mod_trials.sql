-- Legacy receipts remain bound to their owner. New trial receipts use an unguessable tab-local token.
alter table public.mod_trials
  alter column owner_id drop not null,
  add column trial_token uuid unique,
  add constraint mod_trial_private_receipt check (num_nonnulls(owner_id, trial_token) = 1);
