create table if not exists public.settings (
  key text primary key,
  numeric_value numeric(8, 4) not null,
  updated_at timestamptz not null default now()
);

insert into public.settings (key, numeric_value)
values ('service_fee_rate', 0.05)
on conflict (key) do nothing;

alter table public.event_ticket_categories
  add column if not exists stock_limit integer not null default 0 check (stock_limit >= 0);

create table if not exists public.ticket_orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id),
  customer_email text not null,
  customer_phone text not null,
  currency text not null check (currency in ('USD', 'CDF')),
  subtotal numeric(14, 2) not null check (subtotal >= 0),
  service_fee_rate numeric(8, 4) not null check (service_fee_rate >= 0),
  service_fee numeric(14, 2) not null check (service_fee >= 0),
  total numeric(14, 2) not null check (total >= 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'expired')),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ticket_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ticket_orders(id) on delete cascade,
  category_id uuid not null references public.event_ticket_categories(id),
  category_name text not null,
  quantity integer not null check (quantity between 1 and 10),
  unit_price numeric(14, 2) not null check (unit_price > 0),
  line_total numeric(14, 2) not null check (line_total > 0)
);

create table if not exists public.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ticket_orders(id),
  reference text not null unique,
  method text not null check (method in ('mpesa', 'airtel', 'orange', 'afrimoney', 'card')),
  phone text,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'superseded', 'cancelled')),
  provider_transaction_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.payment_attempts drop constraint if exists payment_attempts_status_check;
alter table public.payment_attempts add constraint payment_attempts_status_check
  check (status in ('pending', 'paid', 'failed', 'superseded', 'cancelled'));

create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ticket_orders(id),
  event_id uuid not null references public.events(id),
  category_id uuid not null references public.event_ticket_categories(id),
  category_name text not null,
  ticket_code text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  holder_email text not null,
  currency text not null check (currency in ('USD', 'CDF')),
  paid_amount numeric(14, 2) not null check (paid_amount > 0),
  created_at timestamptz not null default now(),
  used_at timestamptz
);

create index if not exists ticket_orders_event_status_expiry_idx
  on public.ticket_orders (event_id, status, expires_at);
create index if not exists ticket_order_items_order_idx
  on public.ticket_order_items (order_id);
create index if not exists tickets_event_idx on public.tickets (event_id);

alter table public.settings enable row level security;
alter table public.ticket_orders enable row level security;
alter table public.ticket_order_items enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.tickets enable row level security;

revoke all on public.settings, public.ticket_orders, public.ticket_order_items,
  public.payment_attempts, public.tickets from anon, authenticated;

create or replace function public.create_ticket_order(
  p_event_id uuid,
  p_category_id uuid,
  p_quantity integer,
  p_email text,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_category public.event_ticket_categories%rowtype;
  v_reserved integer;
  v_fee_rate numeric(8, 4);
  v_subtotal numeric(14, 2);
  v_fee numeric(14, 2);
  v_order public.ticket_orders%rowtype;
begin
  if p_quantity is null or p_quantity < 1 or p_quantity > 10 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  if p_email is null or length(btrim(p_email)) > 254
     or btrim(p_email) !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023';
  end if;
  if p_phone is null or length(regexp_replace(p_phone, '[^0-9]', '', 'g')) not between 8 and 15 then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;

  select * into v_category
  from public.event_ticket_categories
  where id = p_category_id and event_id = p_event_id
  for update;
  if not found then raise exception 'CATEGORY_NOT_FOUND' using errcode = '22023'; end if;

  select * into v_event
  from public.events
  where id = p_event_id and status = 'published';
  if not found then raise exception 'EVENT_NOT_AVAILABLE' using errcode = '22023'; end if;

  select coalesce(sum(items.quantity), 0)::integer into v_reserved
  from public.ticket_order_items items
  join public.ticket_orders orders on orders.id = items.order_id
  where items.category_id = p_category_id
    and (orders.status = 'paid' or (orders.status = 'pending' and orders.expires_at > now()));
  if v_category.stock_limit <= 0 or v_reserved + p_quantity > v_category.stock_limit then
    raise exception 'INSUFFICIENT_STOCK' using errcode = '22023';
  end if;

  select numeric_value into v_fee_rate
  from public.settings where key = 'service_fee_rate';
  if v_fee_rate is null then raise exception 'SERVICE_FEE_NOT_CONFIGURED'; end if;

  v_subtotal := round(v_category.price * p_quantity, 2);
  v_fee := round(v_subtotal * v_fee_rate, 2);

  insert into public.ticket_orders (
    event_id, customer_email, customer_phone, currency,
    subtotal, service_fee_rate, service_fee, total
  ) values (
    v_event.id, lower(btrim(p_email)), btrim(p_phone), v_event.ticket_currency,
    v_subtotal, v_fee_rate, v_fee, v_subtotal + v_fee
  ) returning * into v_order;

  insert into public.ticket_order_items (
    order_id, category_id, category_name, quantity, unit_price, line_total
  ) values (
    v_order.id, v_category.id, v_category.name, p_quantity, v_category.price, v_subtotal
  );

  return jsonb_build_object(
    'id', v_order.id,
    'event_id', v_event.id,
    'event_title', v_event.title,
    'event_date', v_event.event_date,
    'venue', v_event.venue,
    'currency', v_order.currency,
    'quantity', p_quantity,
    'category_name', v_category.name,
    'unit_price', v_category.price,
    'subtotal', v_order.subtotal,
    'service_fee', v_order.service_fee,
    'total', v_order.total,
    'expires_at', v_order.expires_at,
    'status', v_order.status
  );
end;
$$;

create or replace function public.start_ticket_payment(
  p_order_id uuid,
  p_method text,
  p_phone text,
  p_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_order public.ticket_orders%rowtype;
  v_attempt public.payment_attempts%rowtype;
begin
  select * into v_order from public.ticket_orders where id = p_order_id for update;
  if not found or v_order.status <> 'pending' or v_order.expires_at <= now() then
    raise exception 'ORDER_NOT_PAYABLE' using errcode = '22023';
  end if;
  if p_method not in ('mpesa', 'airtel', 'orange', 'afrimoney', 'card') then
    raise exception 'INVALID_PAYMENT_METHOD' using errcode = '22023';
  end if;
  select * into v_attempt from public.payment_attempts
  where reference = p_reference for update;
  if found then
    if v_attempt.order_id <> p_order_id
       or v_attempt.method <> p_method
       or (p_phone is not null and v_attempt.phone is distinct from nullif(btrim(p_phone), '')) then
      raise exception 'PAYMENT_REFERENCE_CONFLICT' using errcode = '22023';
    end if;
    if v_attempt.status <> 'pending' then
      raise exception 'PAYMENT_ATTEMPT_NOT_PENDING' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'reference', v_attempt.reference, 'order_id', v_order.id,
      'amount', v_order.total, 'currency', v_order.currency,
      'method', v_attempt.method, 'phone', v_attempt.phone,
      'expires_at', v_order.expires_at
    );
  end if;
  if p_method <> 'card' and (p_phone is null or length(regexp_replace(p_phone, '[^0-9]', '', 'g')) not between 8 and 15) then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.payment_attempts
    where order_id = p_order_id and status = 'pending'
  ) then
    raise exception 'PAYMENT_ALREADY_PENDING' using errcode = '22023';
  end if;

  insert into public.payment_attempts (order_id, reference, method, phone)
  values (p_order_id, p_reference, p_method, nullif(btrim(p_phone), ''))
  returning * into v_attempt;

  return jsonb_build_object(
    'reference', v_attempt.reference,
    'order_id', v_order.id,
    'amount', v_order.total,
    'currency', v_order.currency,
    'method', v_attempt.method,
    'phone', v_attempt.phone,
    'expires_at', v_order.expires_at
  );
end;
$$;

create or replace function public.cancel_ticket_payment(p_order_id uuid, p_reference text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_attempt public.payment_attempts%rowtype;
begin
  select * into v_attempt from public.payment_attempts
  where order_id = p_order_id and reference = p_reference
  for update;
  if not found then raise exception 'PAYMENT_REFERENCE_NOT_FOUND' using errcode = '22023'; end if;
  if v_attempt.status = 'paid' then
    return jsonb_build_object('status', 'paid', 'order_id', p_order_id, 'reference', p_reference);
  end if;
  if v_attempt.status <> 'pending' then
    return jsonb_build_object('status', v_attempt.status, 'order_id', p_order_id, 'reference', p_reference);
  end if;
  update public.payment_attempts set status = 'cancelled', updated_at = now()
  where id = v_attempt.id;
  return jsonb_build_object('status', 'cancelled', 'order_id', p_order_id, 'reference', p_reference);
end;
$$;

create or replace function public.confirm_ticket_payment(
  p_reference text,
  p_amount numeric,
  p_currency text,
  p_provider_transaction_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_attempt public.payment_attempts%rowtype;
  v_order public.ticket_orders%rowtype;
  v_item public.ticket_order_items%rowtype;
begin
  select * into v_attempt from public.payment_attempts
  where reference = p_reference for update;
  if not found then raise exception 'PAYMENT_REFERENCE_NOT_FOUND' using errcode = '22023'; end if;
  select * into v_order from public.ticket_orders where id = v_attempt.order_id for update;

  if v_attempt.status = 'paid' and v_order.status = 'paid' then
    return jsonb_build_object('status', 'paid', 'order_id', v_order.id, 'reference', v_attempt.reference, 'already_processed', true);
  end if;
  if v_attempt.status <> 'pending' or v_order.status <> 'pending' or v_order.expires_at <= now() then
    raise exception 'PAYMENT_NO_LONGER_PENDING' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <> v_order.total or p_currency is distinct from v_order.currency then
    raise exception 'PAYMENT_AMOUNT_MISMATCH' using errcode = '22023';
  end if;
  if p_provider_transaction_id is null or btrim(p_provider_transaction_id) = '' then
    raise exception 'PROVIDER_TRANSACTION_REQUIRED' using errcode = '22023';
  end if;

  update public.payment_attempts set
    status = 'paid', provider_transaction_id = btrim(p_provider_transaction_id), updated_at = now()
  where id = v_attempt.id;
  update public.ticket_orders set status = 'paid', updated_at = now()
  where id = v_order.id;

  for v_item in select * from public.ticket_order_items where order_id = v_order.id loop
    insert into public.tickets (
      order_id, event_id, category_id, category_name, holder_email, currency, paid_amount
    )
    select v_order.id, v_order.event_id, v_item.category_id, v_item.category_name,
      v_order.customer_email, v_order.currency, v_item.unit_price
    from generate_series(1, v_item.quantity);
  end loop;

  return jsonb_build_object('status', 'paid', 'order_id', v_order.id, 'reference', v_attempt.reference, 'already_processed', false);
end;
$$;

create or replace function public.fail_ticket_payment(p_reference text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_attempt public.payment_attempts%rowtype;
begin
  update public.payment_attempts set status = 'failed', updated_at = now()
  where reference = p_reference and status = 'pending'
  returning * into v_attempt;
  if not found then
    select * into v_attempt from public.payment_attempts where reference = p_reference;
  end if;
  if not found then raise exception 'PAYMENT_REFERENCE_NOT_FOUND' using errcode = '22023'; end if;
  return jsonb_build_object('order_id', v_attempt.order_id, 'reference', v_attempt.reference, 'status', v_attempt.status);
end;
$$;

revoke all on function public.create_ticket_order(uuid, uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.start_ticket_payment(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.cancel_ticket_payment(uuid, text) from public, anon, authenticated;
revoke all on function public.confirm_ticket_payment(text, numeric, text, text) from public, anon, authenticated;
revoke all on function public.fail_ticket_payment(text) from public, anon, authenticated;
grant execute on function public.create_ticket_order(uuid, uuid, integer, text, text) to service_role;
grant execute on function public.start_ticket_payment(uuid, text, text, text) to service_role;
grant execute on function public.cancel_ticket_payment(uuid, text) to service_role;
grant execute on function public.confirm_ticket_payment(text, numeric, text, text) to service_role;
grant execute on function public.fail_ticket_payment(text) to service_role;
