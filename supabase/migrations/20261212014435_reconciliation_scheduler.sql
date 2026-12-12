create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
do $$
begin
  if not exists(select 1 from vault.secrets where name='shop_reconciliation_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'shop_reconciliation_key');
  end if;
end $$;
