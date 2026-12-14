-- Only a trusted operator can authorize reissuing a receipt for an existing remote trial.
alter table public.mod_trials
  add column recovery_pending boolean not null default false,
  add column expires_at timestamptz,
  add constraint mod_trial_recovery_guard check (
    not recovery_pending or (trial_token is not null and links is null and expires_at is not null)
  );
