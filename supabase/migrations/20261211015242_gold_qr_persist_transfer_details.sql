alter table public.gold_qr_orders add column transfer_details jsonb;
alter table public.gold_qr_orders add constraint gold_qr_transfer_details_shape check (transfer_details is null or (jsonb_typeof(transfer_details)='object' and payment_link_id is not null));
