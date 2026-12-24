do $$
begin
  perform cron.unschedule('zio-gold-expire');
exception
  when others then null;
end $$;

select cron.schedule('zio-gold-expire', '5 seconds', 'select ha_payments.expire_zio_gold()');
