alter table public.locket_orders add column locket_handle text, add column transfer_details jsonb, add column expires_at timestamptz;
