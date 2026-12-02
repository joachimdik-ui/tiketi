-- Tiketi - Etape 5 : suivi des revenus et versements.
-- Dans Supabase Dashboard > SQL Editor, executer apres les migrations 20261201 a 20261204.
do $$
begin
  if to_regclass('public.events') is null
     or to_regclass('public.settings') is null
     or to_regclass('public.ticket_orders') is null
     or to_regclass('public.tickets') is null
     or to_regclass('public.payment_attempts') is null then
    raise exception 'Prerequis manquants : executez d abord les migrations Tiketi 20261201 a 20261204.';
  end if;
end;
$$;

insert into public.settings (key, numeric_value)
values ('commission_rate', 0.05)
on conflict (key) do nothing;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'settings_commission_rate_check'
      and conrelid = 'public.settings'::regclass
  ) then
    alter table public.settings
      add constraint settings_commission_rate_check
      check (key <> 'commission_rate' or numeric_value between 0 and 1);
  end if;
end;
$$;

alter table public.payment_attempts
  add column if not exists payment_fee numeric(14, 2)
  check (payment_fee is null or (payment_fee >= 0 and payment_fee = round(payment_fee, 2)));

alter table public.tickets
  add column if not exists status text not null default 'valid'
  check (status in ('valid', 'refunded', 'cancelled'));

create table if not exists public.payouts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references public.events(id) on delete cascade,
  organization_id uuid not null references auth.users(id) on delete cascade,
  gross numeric(14, 2) not null check (gross >= 0),
  commission_rate numeric(8, 4) not null check (commission_rate between 0 and 1),
  commission_amount numeric(14, 2) not null check (commission_amount >= 0),
  payment_fees numeric(14, 2) not null check (payment_fees >= 0),
  net_amount numeric(14, 2) not null check (net_amount >= 0),
  status text not null default 'planned' check (status in ('planned', 'in_progress', 'received')),
  method text,
  phone text,
  reference text,
  paid_at timestamptz,
  confirmed_by_organizer_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'planned' and paid_at is null and confirmed_by_organizer_at is null)
    or (status = 'in_progress' and paid_at is not null and confirmed_by_organizer_at is null)
    or (status = 'received' and paid_at is not null and confirmed_by_organizer_at is not null)
  )
);

alter table public.payouts enable row level security;

revoke all on public.payouts from public, anon, authenticated;
grant select on public.payouts to authenticated;
grant all on public.payouts to service_role;

drop policy if exists payouts_select_own_events on public.payouts;
create policy payouts_select_own_events on public.payouts
for select to authenticated
using (
  organization_id = auth.uid()
  and exists (
    select 1
    from public.events as event
    where event.id = payouts.event_id
      and event.organizer_id = auth.uid()
  )
);

create or replace view public.event_earnings as
with eligible_tickets as (
  select
    ticket.event_id,
    ticket.order_id,
    ticket.category_id,
    ticket.category_name,
    ticket.paid_amount,
    ticket.created_at
  from public.tickets as ticket
  join public.ticket_orders as orders on orders.id = ticket.order_id
  where orders.status = 'paid'
    and ticket.status = 'valid'
),
ticket_totals as (
  select
    event_id,
    count(*)::integer as ticket_count,
    coalesce(sum(paid_amount), 0)::numeric(14, 2) as gross
  from eligible_tickets
  group by event_id
),
eligible_orders as (
  select distinct event_id, order_id
  from eligible_tickets
),
fee_totals as (
  select
    eligible.event_id,
    coalesce(sum(attempt.payment_fee), 0)::numeric(14, 2) as payment_fees,
    bool_or(attempt.payment_fee is null) as fees_unknown
  from eligible_orders as eligible
  left join public.payment_attempts as attempt
    on attempt.order_id = eligible.order_id
   and attempt.status = 'paid'
  group by eligible.event_id
),
daily_totals as (
  select
    event.id as event_id,
    days.day::date as day,
    count(ticket.order_id)::integer as ticket_count,
    coalesce(sum(ticket.paid_amount), 0)::numeric(14, 2) as gross
  from public.events as event
  cross join generate_series(current_date - 6, current_date, interval '1 day') as days(day)
  left join eligible_tickets as ticket
    on ticket.event_id = event.id
   and ticket.created_at::date = days.day::date
  group by event.id, days.day
),
daily_scaled as (
  select
    event_id,
    day,
    ticket_count,
    gross,
    max(gross) over (partition by event_id) as max_gross
  from daily_totals
),
daily_summaries as (
  select
    event_id,
    jsonb_agg(
      jsonb_build_object(
        'date', day,
        'ticket_count', ticket_count,
        'gross', gross,
        'bar_percent', case
          when max_gross = 0 then 0
          else round(gross / max_gross * 100)::integer
        end
      ) order by day
    ) as daily_earnings
  from daily_scaled
  group by event_id
),
category_summaries as (
  select
    event_id,
    jsonb_agg(
      jsonb_build_object(
        'category_name', category_name,
        'ticket_count', ticket_count,
        'gross', gross
      ) order by category_name
    ) as ticket_types
  from (
    select
      event_id,
      category_name,
      count(*)::integer as ticket_count,
      coalesce(sum(paid_amount), 0)::numeric(14, 2) as gross
    from eligible_tickets
    group by event_id, category_id, category_name
  ) as categories
  group by event_id
)
select
  event.id as event_id,
  event.organizer_id as organization_id,
  event.title as event_title,
  event.ticket_currency as currency,
  coalesce(totals.ticket_count, 0)::integer as ticket_count,
  coalesce(totals.gross, 0)::numeric(14, 2) as gross,
  commission.numeric_value as commission_rate,
  case
    when commission.numeric_value is null then null
    else round(coalesce(totals.gross, 0) * commission.numeric_value, 2)::numeric(14, 2)
  end as commission_amount,
  case
    when coalesce(fees.fees_unknown, false) then null
    else coalesce(fees.payment_fees, 0)::numeric(14, 2)
  end as payment_fees,
  case
    when commission.numeric_value is null or coalesce(fees.fees_unknown, false) then null
    else (
      coalesce(totals.gross, 0)
      - round(coalesce(totals.gross, 0) * commission.numeric_value, 2)
      - coalesce(fees.payment_fees, 0)
    )::numeric(14, 2)
  end as net_amount,
  coalesce(daily.daily_earnings, '[]'::jsonb) as daily_earnings,
  coalesce(categories.ticket_types, '[]'::jsonb) as ticket_types
from public.events as event
left join ticket_totals as totals on totals.event_id = event.id
left join fee_totals as fees on fees.event_id = event.id
left join daily_summaries as daily on daily.event_id = event.id
left join category_summaries as categories on categories.event_id = event.id
left join lateral (
  select numeric_value
  from public.settings
  where key = 'commission_rate'
  limit 1
) as commission on true
where event.organizer_id = auth.uid()
   or auth.role() = 'service_role';

revoke all on public.event_earnings from public, anon;
grant select on public.event_earnings to authenticated, service_role;

create or replace function public.record_payment_fee(p_reference text, p_payment_fee numeric)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing_fee numeric(14, 2);
  v_status text;
begin
  if p_reference is null or btrim(p_reference) = ''
     or p_payment_fee is null or p_payment_fee < 0
     or p_payment_fee <> round(p_payment_fee, 2) then
    raise exception 'PAYMENT_FEE_INVALID' using errcode = '22023';
  end if;

  update public.payment_attempts
  set payment_fee = p_payment_fee, updated_at = now()
  where reference = p_reference
    and status = 'paid'
    and (payment_fee is null or payment_fee = p_payment_fee);

  if found then return; end if;

  select status, payment_fee
  into v_status, v_existing_fee
  from public.payment_attempts
  where reference = p_reference;
  if not found then
    raise exception 'PAYMENT_REFERENCE_NOT_FOUND' using errcode = '22023';
  end if;
  if v_status <> 'paid' then
    raise exception 'PAYMENT_NOT_CONFIRMED' using errcode = '22023';
  end if;
  raise exception 'PAYMENT_FEE_CONFLICT' using errcode = '22023';
end;
$$;

create or replace function public.set_order_tickets_status(p_order_id uuid, p_status text)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_updated_count integer;
begin
  if p_status is null or p_status not in ('refunded', 'cancelled') then
    raise exception 'TICKET_STATUS_INVALID' using errcode = '22023';
  end if;

  update public.tickets
  set status = p_status
  where order_id = p_order_id
    and status = 'valid';
  get diagnostics v_updated_count = row_count;
  if v_updated_count = 0 then
    raise exception 'ACTIVE_ORDER_TICKETS_NOT_FOUND' using errcode = '22023';
  end if;
  return v_updated_count;
end;
$$;

create or replace function public.create_event_payout(p_event_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_earnings record;
  v_payout_id uuid;
begin
  select * into v_earnings
  from public.event_earnings
  where event_id = p_event_id;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = '22023';
  end if;
  if v_earnings.ticket_count = 0 or v_earnings.gross <= 0 then
    raise exception 'NO_EARNINGS_TO_PAY' using errcode = '22023';
  end if;
  if v_earnings.payment_fees is null or v_earnings.net_amount is null then
    raise exception 'PAYMENT_FEES_INCOMPLETE' using errcode = '22023';
  end if;
  if v_earnings.net_amount <= 0 then
    raise exception 'NO_NET_AMOUNT_TO_PAY' using errcode = '22023';
  end if;

  insert into public.payouts (
    event_id, organization_id, gross, commission_rate,
    commission_amount, payment_fees, net_amount
  ) values (
    v_earnings.event_id, v_earnings.organization_id, v_earnings.gross,
    v_earnings.commission_rate, v_earnings.commission_amount,
    v_earnings.payment_fees, v_earnings.net_amount
  )
  returning id into v_payout_id;
  return v_payout_id;
exception
  when unique_violation then
    raise exception 'PAYOUT_ALREADY_EXISTS' using errcode = '23505';
end;
$$;

create or replace function public.start_event_payout(
  p_payout_id uuid,
  p_method text,
  p_phone text,
  p_reference text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if nullif(btrim(p_method), '') is null
     or nullif(btrim(p_reference), '') is null then
    raise exception 'PAYOUT_DETAILS_REQUIRED' using errcode = '22023';
  end if;

  update public.payouts
  set status = 'in_progress',
      method = btrim(p_method),
      phone = nullif(btrim(p_phone), ''),
      reference = btrim(p_reference),
      paid_at = clock_timestamp(),
      updated_at = now()
  where id = p_payout_id
    and status = 'planned';
  if not found then
    raise exception 'PLANNED_PAYOUT_NOT_FOUND' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.confirm_event_payout_received(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payout public.payouts%rowtype;
begin
  select payout.* into v_payout
  from public.payouts as payout
  join public.events as event on event.id = payout.event_id
  where payout.id = p_payout_id
    and payout.organization_id = auth.uid()
    and event.organizer_id = auth.uid()
  for update of payout;
  if not found then
    raise exception 'PAYOUT_NOT_CONFIRMABLE' using errcode = '42501';
  end if;
  if v_payout.status = 'received' then
    return jsonb_build_object(
      'id', v_payout.id,
      'event_id', v_payout.event_id,
      'status', v_payout.status,
      'confirmed_by_organizer_at', v_payout.confirmed_by_organizer_at,
      'already_processed', true
    );
  end if;
  if v_payout.status <> 'in_progress' or nullif(btrim(v_payout.reference), '') is null then
    raise exception 'PAYOUT_NOT_CONFIRMABLE' using errcode = '42501';
  end if;

  update public.payouts as payout
  set status = 'received',
      confirmed_by_organizer_at = clock_timestamp(),
      updated_at = now()
  where payout.id = v_payout.id
    and payout.status = 'in_progress'
  returning payout.* into v_payout;
  if not found then
    raise exception 'PAYOUT_NOT_CONFIRMABLE' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'id', v_payout.id,
    'event_id', v_payout.event_id,
    'status', v_payout.status,
    'confirmed_by_organizer_at', v_payout.confirmed_by_organizer_at
  );
end;
$$;

revoke all on function public.record_payment_fee(text, numeric) from public, anon, authenticated;
revoke all on function public.set_order_tickets_status(uuid, text) from public, anon, authenticated;
revoke all on function public.create_event_payout(uuid) from public, anon, authenticated;
revoke all on function public.start_event_payout(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.confirm_event_payout_received(uuid) from public, anon;
grant execute on function public.record_payment_fee(text, numeric) to service_role;
grant execute on function public.set_order_tickets_status(uuid, text) to service_role;
grant execute on function public.create_event_payout(uuid) to service_role;
grant execute on function public.start_event_payout(uuid, text, text, text) to service_role;
grant execute on function public.confirm_event_payout_received(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'payouts'
    ) then
    alter publication supabase_realtime add table public.payouts;
  end if;
end;
$$;

notify pgrst, 'reload schema';
