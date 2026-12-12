alter table public.locket_orders
  add column checkout_token uuid not null default gen_random_uuid(),
  add constraint locket_orders_checkout_token_unique unique (checkout_token);
