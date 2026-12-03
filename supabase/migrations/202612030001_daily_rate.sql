-- Reduce the default for future reservations; contracted snapshots remain unchanged.
begin;
update booking_private.finance_control set daily_rate = 350.00 where singleton;
alter table booking_private.finance_control alter column daily_rate set default 350.00;

-- Publish only the standard tariff so deployment can detect a stale backend.
create or replace function public.booking_daily_rate()
returns numeric language sql stable security definer set search_path = '' as $$
  select daily_rate from booking_private.finance_control where singleton;
$$;
revoke all on function public.booking_daily_rate() from public;
grant execute on function public.booking_daily_rate() to anon, authenticated, service_role;
notify pgrst, 'reload schema';
commit;
