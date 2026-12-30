-- Diárias inclusivas. Os contratos antigos das 08h às 08h mantêm período e preço.
begin;
alter table public."preReservations"
  alter column "startTime" set default '07:00',
  alter column "endTime" set default '23:00',
  drop constraint booking_valid_period,
  drop constraint finance_price_consistency,
  add constraint booking_valid_period check (
    "timeZone" = 'America/Sao_Paulo'
    and "startAt" = (("startDate" + "startTime") at time zone 'America/Sao_Paulo')
    and "endAt" = (("endDate" + "endTime") at time zone 'America/Sao_Paulo')
    and (("startTime" = '07:00' and "endTime" = '23:00' and "endDate" >= "startDate")
      or ("startTime" = '08:00' and "endTime" = '08:00' and "endDate" > "startDate"))
  ),
  add constraint finance_price_consistency check (
    ("stayDays" is null and "dailyRate" is null and "totalAmount" is null)
    or ("stayDays" is not null and "dailyRate" is not null and "totalAmount" is not null
      and "stayDays" = "endDate" - "startDate" + case when "endTime" = '23:00' then 1 else 0 end
      and "stayDays" > 0 and "dailyRate" > 0 and "totalAmount" = "stayDays" * "dailyRate")
  );

create or replace function booking_private.finance_price_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new."startTime" <> '07:00' or new."endTime" <> '23:00' then
      raise sqlstate 'PT400' using message = 'A diária deve ser das 07h às 23h.';
    end if;
    new."dailyRate" := coalesce(new."dailyRate", (select daily_rate from booking_private.finance_control where singleton));
    new."stayDays" := new."endDate" - new."startDate" + 1;
    new."totalAmount" := new."stayDays" * new."dailyRate";
  elsif (new."startDate",new."endDate",new."startTime",new."endTime",new."stayDays",new."dailyRate",new."totalAmount")
    is distinct from (old."startDate",old."endDate",old."startTime",old."endTime",old."stayDays",old."dailyRate",old."totalAmount") then
    -- A precificação inicial de um contrato antigo sem valor continua explícita.
    if old."totalAmount" is null and new."totalAmount" is not null
      and (new."startDate",new."endDate",new."startTime",new."endTime")
        is not distinct from (old."startDate",old."endDate",old."startTime",old."endTime")
      and booking_private.is_admin() then
      return new;
    end if;
    if not booking_private.is_admin() or old.status <> 'pending_payment' or old."paymentConfirmedAt" is not null
      or exists(select 1 from public.financial_transactions where reservation_id = old.id) then
      raise sqlstate 'PT409' using message = 'O período e o valor estão bloqueados após confirmação ou pagamento.';
    end if;
    if (new."startDate",new."endDate",new."startTime",new."endTime")
      is distinct from (old."startDate",old."endDate",old."startTime",old."endTime") then
      if new."startTime" <> '07:00' or new."endTime" <> '23:00' or old."dailyRate" is null then
        raise sqlstate 'PT409' using message = 'Não é possível alterar o período desta reserva.';
      end if;
      new."stayDays" := new."endDate" - new."startDate" + 1;
      new."totalAmount" := new."stayDays" * old."dailyRate";
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.booking_availability(p_month text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare first_day date; last_day date; days jsonb;
begin
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or left(p_month, 4) = '0000' then
    raise sqlstate 'PT400' using message = 'Informe o mês no formato AAAA-MM.';
  end if;
  first_day := (p_month || '-01')::date;
  last_day := (first_day + interval '1 month')::date;
  select jsonb_agg(jsonb_build_object('date', to_char(d, 'YYYY-MM-DD'), 'status',
    case when exists (
      select 1 from public."preReservations" r
      where r.status = 'confirmed'
        and r."startAt" < ((d::date + time '23:00') at time zone 'America/Sao_Paulo')
        and r."endAt" > ((d::date + time '07:00') at time zone 'America/Sao_Paulo')
    ) then 'reserved' when exists (
      select 1 from public."preReservations" r
      where r.status = 'pending_payment'
        and r."startAt" < ((d::date + time '23:00') at time zone 'America/Sao_Paulo')
        and r."endAt" > ((d::date + time '07:00') at time zone 'America/Sao_Paulo')
    ) then 'pre_reserved' else 'free' end) order by d)
  into days from generate_series(first_day::timestamp, (last_day - 1)::timestamp, interval '1 day') d;
  return jsonb_build_object('month', p_month, 'days', days, 'timeZone', 'America/Sao_Paulo',
    'opensAt', '07:00', 'closesAt', '23:00', 'slotMinutes', 60, 'reservations', '[]'::jsonb);
end;
$$;

create or replace function public.booking_finance_negotiate(p_id uuid,p_daily_rate text,p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public."preReservations"; rate numeric;
begin
  if not booking_private.is_admin() then raise sqlstate 'PT403' using message='Acesso restrito.'; end if;
  if p_daily_rate is null or p_daily_rate !~ '^[0-9]{1,8}([.][0-9]{1,2})?$' or p_daily_rate::numeric<=0
    or p_reason is null or length(trim(p_reason)) not between 1 and 500 then
    raise sqlstate 'PT400' using message='Informe diária positiva com até duas casas decimais e o motivo da negociação.';
  end if;
  perform 1 from booking_private.finance_control where singleton for update;
  select * into r from public."preReservations" where id=p_id for update;
  if not found then raise sqlstate 'PT404' using message='Pré-reserva não encontrada.'; end if;
  if r.status<>'pending_payment' or r."paymentConfirmedAt" is not null
    or exists(select 1 from public.financial_transactions where reservation_id=p_id and kind in ('receipt','refund')) then
    raise sqlstate 'PT409' using message='Negocie o valor antes de aprovar ou registrar pagamentos.';
  end if;
  rate:=p_daily_rate::numeric;
  if r."stayDays" is null then
    r."stayDays" := r."endDate" - r."startDate";
  end if;
  if rate*r."stayDays">9999999999.99 then raise sqlstate 'PT400' using message='Valor acima do limite.'; end if;
  if r."dailyRate" is distinct from rate then
    insert into booking_private.finance_price_changes(reservation_id,old_daily_rate,new_daily_rate,reason,created_by)
      values(p_id,r."dailyRate",rate,trim(p_reason),auth.uid());
    update public."preReservations" set "dailyRate"=rate,"stayDays"=r."stayDays","totalAmount"=rate*r."stayDays" where id=p_id;
  end if;
  return jsonb_build_object('id',p_id,'totalAmount',rate*r."stayDays");
end;
$$;

create or replace view public.finance_receivables with (security_invoker=true) as
select r.id as "reservationId",r.name,r."startDate",r."endDate",r.status,r."stayDays",r."dailyRate",r."totalAmount",
  coalesce(t.received,0) as received,coalesce(t.refunded,0) as refunded,
  case when r.status='cancelled' then 0 else greatest(r."totalAmount"-coalesce(t.received,0)+coalesce(t.refunded,0),0) end as "amountDue",
  greatest(coalesce(t.received,0)-coalesce(t.refunded,0),0) as "refundableAmount",
  r.phone,r.email,r."startTime",r."endTime",r."notificationProvider"
from public."preReservations" r left join lateral (
  select sum(amount) filter(where kind='receipt') as received,sum(amount) filter(where kind='refund') as refunded
  from public.financial_transactions where reservation_id=r.id
) t on true;

create or replace function booking_private.validate_person(p_input jsonb, p_optional_email boolean)
returns void language plpgsql set search_path = '' as $$
begin
  if p_input is null or jsonb_typeof(p_input) <> 'object'
     or jsonb_typeof(p_input->'name') is distinct from 'string'
     or jsonb_typeof(p_input->'phone') is distinct from 'string'
     or char_length(trim(p_input->>'name')) not between 2 and 120
     or char_length(p_input->>'phone') > 30
     or (p_input->>'phone') !~ '^[+()0-9[:space:].-]+$'
     or regexp_replace(p_input->>'phone', '[^0-9]', '', 'g') !~ '^[0-9]{10,15}$'
     or (not (p_optional_email and (not (p_input ? 'email') or p_input->'email' = '""'::jsonb))
       and (jsonb_typeof(p_input->'email') is distinct from 'string'
         or char_length(p_input->>'email') > 254
         or trim(p_input->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'))
  then raise sqlstate 'PT400' using message = 'Informe nome, telefone com DDD e e-mail válidos.'; end if;
end;
$$;

revoke all on function booking_private.validate_person(jsonb,boolean) from public,anon,authenticated;
create or replace function booking_private.validate_person(p_input jsonb)
returns void language sql set search_path = '' as $$
  select booking_private.validate_person(p_input,false);
$$;

-- Mesmo contrato de datas no site e no painel. A reserva manual não tem credenciais públicas.
create or replace function booking_private.save_reservation(p_input jsonb, p_admin boolean, p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public."preReservations";
  start_date date; end_date date; starts_at timestamptz; ends_at timestamptz;
  token text; manual boolean := p_admin; customer_email text;
begin
  if p_admin then
    if not booking_private.is_admin() then raise sqlstate 'PT403' using message = 'Acesso restrito.'; end if;
    perform 1 from booking_private.finance_control where singleton for update;
    if p_id is not null then
      select * into r from public."preReservations" where id = p_id for update;
      if not found then raise sqlstate 'PT404' using message = 'Reserva não encontrada.'; end if;
      manual := r."notificationProvider" = 'manual';
      if r.status <> 'pending_payment' and not (manual and r.status = 'confirmed') then
        raise sqlstate 'PT409' using message = 'Esta reserva não permite alterações.';
      end if;
    end if;
  end if;
  customer_email := trim(coalesce(p_input->>'email',''));
  perform booking_private.validate_person(p_input,manual);
  if exists (select 1 from jsonb_object_keys(p_input) k where k not in ('name','phone','email','startDate','endDate'))
    or jsonb_typeof(p_input->'startDate') is distinct from 'string'
    or jsonb_typeof(p_input->'endDate') is distinct from 'string'
    or (p_input->>'startDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (p_input->>'endDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then raise sqlstate 'PT400' using message = 'Datas inválidas ou campo não permitido.'; end if;
  begin
    start_date := (p_input->>'startDate')::date;
    end_date := (p_input->>'endDate')::date;
  exception when datetime_field_overflow or invalid_datetime_format then
    raise sqlstate 'PT400' using message = 'Datas inválidas.';
  end;
  starts_at := (start_date + time '07:00') at time zone 'America/Sao_Paulo';
  ends_at := (end_date + time '23:00') at time zone 'America/Sao_Paulo';
  if end_date < start_date then
    raise sqlstate 'PT400' using message = 'A data final não pode ser anterior à inicial.';
  end if;
  if (p_id is null or (start_date,end_date) is distinct from (r."startDate",r."endDate"))
      and starts_at <= now() then
    raise sqlstate 'PT400' using message = 'Escolha uma data com início futuro.';
  end if;
  if p_id is not null then
    if (start_date,end_date) is distinct from (r."startDate",r."endDate") then
      update public."preReservations" set "startDate" = start_date, "endDate" = end_date,
        "startTime" = '07:00', "endTime" = '23:00', "startAt" = starts_at, "endAt" = ends_at,
        name = trim(p_input->>'name'), phone = trim(p_input->>'phone'), email = customer_email
      where id = p_id;
    else
      update public."preReservations" set name = trim(p_input->>'name'), phone = trim(p_input->>'phone'),
        email = customer_email where id = p_id;
    end if;
    return jsonb_build_object('id',p_id);
  end if;
  if not manual then
    perform booking_private.limit_submission(customer_email, 'reservation');
    token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  end if;
  insert into public."preReservations" (
    "cancellationTokenHash", "notificationToken", name, phone, email,
    "startDate", "startTime", "endDate", "endTime", "startAt", "endAt", "timeZone", status,
    notifications, "notificationProvider"
  ) values (
    coalesce(encode(sha256(convert_to(token, 'UTF8')), 'hex'), ''), coalesce(token, ''),
    trim(p_input->>'name'), trim(p_input->>'phone'), customer_email,
    start_date, '07:00', end_date, '23:00', starts_at, ends_at, 'America/Sao_Paulo', 'pending_payment',
    case when manual then '{}'::jsonb else
      '{"customer":{"provider":"gmail","status":"pending"},"manager":{"provider":"gmail","status":"pending"}}'::jsonb end,
    case when manual then 'manual' else 'gmail' end
  ) returning * into r;
  if manual then return jsonb_build_object('id',r.id); end if;
  return to_jsonb(r) - 'cancellationTokenHash';
exception
  when exclusion_violation then raise sqlstate 'PT409' using message = 'O período escolhido já está reservado.';
  when numeric_value_out_of_range then raise sqlstate 'PT400' using message = 'Valor acima do limite.';
end;
$$;
revoke all on function booking_private.save_reservation(jsonb,boolean,uuid) from public,anon,authenticated;

create or replace function public.booking_create_reservation(p_input jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select booking_private.save_reservation(p_input,false,null);
$$;

create or replace function public.booking_finance_save_reservation(p_input jsonb, p_id uuid default null)
returns jsonb language sql security definer set search_path = '' as $$
  select booking_private.save_reservation(p_input,true,p_id);
$$;

create or replace function public.booking_finance_delete_reservation(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not booking_private.is_admin() then raise sqlstate 'PT403' using message = 'Acesso restrito.'; end if;
  perform 1 from booking_private.finance_control where singleton for update;
  if exists(select 1 from public.financial_transactions where reservation_id = p_id) then
    raise sqlstate 'PT409' using message = 'Há movimentações financeiras. Utilize Reprovar no Financeiro.';
  end if;
  return public.booking_finance_cancel(p_id);
end;
$$;
revoke all on function public.booking_finance_save_reservation(jsonb,uuid),
  public.booking_finance_delete_reservation(uuid) from public,anon,authenticated;
grant execute on function public.booking_finance_save_reservation(jsonb,uuid),
  public.booking_finance_delete_reservation(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
