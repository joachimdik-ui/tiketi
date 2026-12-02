create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  event_type text not null,
  event_date date not null,
  event_time time not null,
  time_zone text not null default 'Africa/Kinshasa',
  venue text not null check (length(btrim(venue)) > 0),
  description text not null default '',
  ticket_currency text not null check (ticket_currency in ('USD', 'CDF')),
  status text not null default 'draft' check (status in ('draft', 'published', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.event_ticket_categories (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  price numeric(12, 2) not null check (price > 0),
  created_at timestamptz not null default now(),
  unique (event_id, name)
);

create table if not exists public.event_scan_codes (
  event_id uuid primary key references public.events(id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  rotated_by uuid not null references auth.users(id),
  rotated_at timestamptz not null default now()
);

create table if not exists public.event_scan_access_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists event_scan_access_attempts_user_time_idx
  on public.event_scan_access_attempts (user_id, attempted_at desc);

create table if not exists public.event_scan_requests (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  scanner_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  unique (event_id, scanner_user_id),
  check (
    (status = 'pending' and reviewed_at is null and reviewed_by is null)
    or (status in ('approved', 'rejected') and reviewed_at is not null)
  )
);

create index if not exists event_scan_requests_event_status_idx
  on public.event_scan_requests (event_id, status, requested_at desc);

create table if not exists public.event_scan_members (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  scanner_user_id uuid not null references auth.users(id) on delete cascade,
  approved_by uuid not null references auth.users(id),
  added_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index if not exists event_scan_members_active_user_idx
  on public.event_scan_members (event_id, scanner_user_id)
  where revoked_at is null;

create table if not exists public.event_scan_sessions (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.event_scan_members(id) on delete cascade,
  connected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  disconnected_at timestamptz
);

create index if not exists event_scan_sessions_active_member_idx
  on public.event_scan_sessions (member_id, last_seen_at desc)
  where disconnected_at is null;

comment on column public.event_scan_sessions.last_seen_at is
  'Updated by scanner heartbeat; the app can consider a recent heartbeat as an online team member.';

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
      'Utilisateur'
    )
  )
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
after insert on auth.users
for each row execute function public.handle_new_user_profile();

insert into public.profiles (user_id, display_name)
select
  users.id,
  coalesce(
    nullif(btrim(users.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(users.raw_user_meta_data ->> 'name'), ''),
    'Utilisateur'
  )
from auth.users as users
on conflict (user_id) do nothing;

create or replace function public.rotate_event_scan_code(p_event_id uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text;
  v_code_hash text;
begin
  if auth.uid() is null or not exists (
    select 1
    from public.events
    where id = p_event_id
      and organizer_id = auth.uid()
  ) then
    raise exception 'Event not found or access denied' using errcode = '42501';
  end if;

  loop
    v_code := upper(encode(gen_random_bytes(8), 'hex'));
    v_code_hash := encode(digest(v_code, 'sha256'), 'hex');
    begin
      insert into public.event_scan_codes (event_id, code_hash, rotated_by)
      values (p_event_id, v_code_hash, auth.uid())
      on conflict (event_id) do update
        set code_hash = excluded.code_hash,
            rotated_by = excluded.rotated_by,
            rotated_at = now();
      return v_code;
    exception when unique_violation then
      null;
    end;
  end loop;
end;
$$;

create or replace function public.create_event_with_scan_code(
  p_title text,
  p_event_type text,
  p_event_date date,
  p_event_time time,
  p_venue text,
  p_description text,
  p_ticket_currency text,
  p_ticket_categories jsonb
)
returns table (event_id uuid, scan_code text)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_event_id uuid;
  v_scan_code text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(btrim(p_title), '') is null
    or nullif(btrim(p_event_type), '') is null
    or p_event_date is null
    or p_event_time is null
    or nullif(btrim(p_venue), '') is null then
    raise exception 'Event title, type, date, time and venue are required' using errcode = '22023';
  end if;
  if p_ticket_currency is null or p_ticket_currency not in ('USD', 'CDF') then
    raise exception 'Unsupported ticket currency' using errcode = '22023';
  end if;
  if p_ticket_categories is null
    or jsonb_typeof(p_ticket_categories) is distinct from 'array' then
    raise exception 'At least one ticket category is required' using errcode = '22023';
  end if;
  if jsonb_array_length(p_ticket_categories) = 0 then
    raise exception 'At least one ticket category is required' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_ticket_categories) as category(name text, price numeric)
    where nullif(btrim(category.name), '') is null
      or category.price is null
      or category.price <= 0
  ) then
    raise exception 'Each ticket category needs a name and a positive price' using errcode = '22023';
  end if;

  insert into public.events (
    organizer_id, title, event_type, event_date, event_time,
    venue, description, ticket_currency, status
  )
  values (
    auth.uid(), btrim(p_title), btrim(p_event_type), p_event_date, p_event_time,
    btrim(p_venue), coalesce(p_description, ''), p_ticket_currency, 'published'
  )
  returning id into v_event_id;

  insert into public.event_ticket_categories (event_id, name, price)
  select v_event_id, btrim(category.name), category.price
  from jsonb_to_recordset(p_ticket_categories) as category(name text, price numeric);

  v_scan_code := public.rotate_event_scan_code(v_event_id);
  return query select v_event_id, v_scan_code;
end;
$$;

create or replace function public.request_event_scan_access(p_code text)
returns table (request_id uuid, event_id uuid, event_title text, request_status text)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_attempt_count integer;
  v_event_id uuid;
  v_event_title text;
  v_organizer_id uuid;
  v_request_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  perform 1 from auth.users where id = auth.uid() for update;
  delete from public.event_scan_access_attempts
  where user_id = auth.uid()
    and attempted_at < now() - interval '24 hours';
  select count(*) into v_attempt_count
  from public.event_scan_access_attempts
  where user_id = auth.uid()
    and attempted_at > now() - interval '15 minutes';
  if v_attempt_count >= 10 then
    raise exception 'Too many code attempts; try again later' using errcode = '53300';
  end if;
  insert into public.event_scan_access_attempts (user_id) values (auth.uid());

  if p_code is null or btrim(p_code) !~ '^[0-9A-Fa-f]{16}$' then
    return query select null::uuid, null::uuid, null::text, 'invalid'::text;
    return;
  end if;

  select event.id, event.title, event.organizer_id
  into v_event_id, v_event_title, v_organizer_id
  from public.event_scan_codes as code
  join public.events as event on event.id = code.event_id
  where code.code_hash = encode(digest(upper(btrim(p_code)), 'sha256'), 'hex')
    and event.status = 'published';

  if not found or v_event_id is null then
    return query select null::uuid, null::uuid, null::text, 'invalid'::text;
    return;
  end if;
  if v_organizer_id = auth.uid() then
    raise exception 'The organizer already has access to this event' using errcode = '42501';
  end if;
  if exists (
    select 1
    from public.event_scan_members as member
    where member.event_id = v_event_id
      and member.scanner_user_id = auth.uid()
      and member.revoked_at is null
  ) then
    return query select null::uuid, v_event_id, v_event_title, 'approved'::text;
    return;
  end if;

  insert into public.event_scan_requests (event_id, scanner_user_id, status, requested_at, reviewed_by, reviewed_at)
  values (v_event_id, auth.uid(), 'pending', now(), null, null)
  on conflict (event_id, scanner_user_id) do update
    set status = 'pending',
        requested_at = now(),
        reviewed_by = null,
        reviewed_at = null
  returning id into v_request_id;

  return query select v_request_id, v_event_id, v_event_title, 'pending'::text;
end;
$$;

create or replace function public.review_event_scan_request(p_request_id uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_event_id uuid;
  v_scanner_user_id uuid;
  v_status text;
begin
  select request.event_id, request.scanner_user_id, request.status
  into v_event_id, v_scanner_user_id, v_status
  from public.event_scan_requests as request
  join public.events as event on event.id = request.event_id
  where request.id = p_request_id
    and event.organizer_id = auth.uid()
  for update of request;

  if not found then
    raise exception 'Request not found or access denied' using errcode = '42501';
  end if;
  if v_status <> 'pending' then
    raise exception 'Request has already been reviewed' using errcode = '22023';
  end if;

  update public.event_scan_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = p_request_id;

  if p_approve then
    insert into public.event_scan_members (event_id, scanner_user_id, approved_by)
    values (v_event_id, v_scanner_user_id, auth.uid())
    on conflict (event_id, scanner_user_id) where revoked_at is null do nothing;
  end if;
end;
$$;

create or replace function public.revoke_event_scan_member(p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_event_id uuid;
begin
  update public.event_scan_members as member
  set revoked_at = now()
  from public.events as event
  where member.id = p_member_id
    and member.event_id = event.id
    and event.organizer_id = auth.uid()
    and member.revoked_at is null
  returning member.event_id into v_event_id;

  if not found then
    raise exception 'Active member not found or access denied' using errcode = '42501';
  end if;

  update public.event_scan_sessions
  set disconnected_at = now()
  where member_id = p_member_id
    and disconnected_at is null;
end;
$$;

create or replace function public.start_event_scan_session(p_event_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_member_id uuid;
  v_session_id uuid;
begin
  select member.id into v_member_id
  from public.event_scan_members as member
  where member.event_id = p_event_id
    and member.scanner_user_id = auth.uid()
    and member.revoked_at is null;

  if auth.uid() is null or v_member_id is null then
    raise exception 'Active scanner membership required' using errcode = '42501';
  end if;

  insert into public.event_scan_sessions (member_id)
  values (v_member_id)
  returning id into v_session_id;
  return v_session_id;
end;
$$;

create or replace function public.heartbeat_event_scan_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  update public.event_scan_sessions as session
  set last_seen_at = now()
  from public.event_scan_members as member
  where session.id = p_session_id
    and session.member_id = member.id
    and member.scanner_user_id = auth.uid()
    and member.revoked_at is null
    and session.disconnected_at is null;

  if not found then
    raise exception 'Active scanner session not found' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.end_event_scan_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  update public.event_scan_sessions as session
  set disconnected_at = now()
  from public.event_scan_members as member
  where session.id = p_session_id
    and session.member_id = member.id
    and member.scanner_user_id = auth.uid()
    and session.disconnected_at is null;

  if not found then
    raise exception 'Active scanner session not found' using errcode = '42501';
  end if;
end;
$$;

alter table public.profiles enable row level security;
alter table public.events enable row level security;
alter table public.event_ticket_categories enable row level security;
alter table public.event_scan_codes enable row level security;
alter table public.event_scan_access_attempts enable row level security;
alter table public.event_scan_requests enable row level security;
alter table public.event_scan_members enable row level security;
alter table public.event_scan_sessions enable row level security;

drop policy if exists profiles_select_self_or_event_team on public.profiles;
create policy profiles_select_self_or_event_team on public.profiles
for select to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1
    from public.event_scan_requests as request
    join public.events as event on event.id = request.event_id
    where request.scanner_user_id = profiles.user_id
      and event.organizer_id = auth.uid()
  )
  or exists (
    select 1
    from public.event_scan_members as member
    join public.events as event on event.id = member.event_id
    where member.scanner_user_id = profiles.user_id
      and event.organizer_id = auth.uid()
  )
);

drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles
for insert to authenticated
with check (user_id = auth.uid());

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists events_select_published_or_organizer on public.events;
create policy events_select_published_or_organizer on public.events
for select to anon, authenticated
using (status = 'published' or organizer_id = auth.uid());

drop policy if exists events_update_organizer on public.events;
create policy events_update_organizer on public.events
for update to authenticated
using (organizer_id = auth.uid())
with check (organizer_id = auth.uid());

drop policy if exists events_delete_organizer on public.events;
create policy events_delete_organizer on public.events
for delete to authenticated
using (organizer_id = auth.uid());

drop policy if exists event_ticket_categories_select_visible on public.event_ticket_categories;
create policy event_ticket_categories_select_visible on public.event_ticket_categories
for select to anon, authenticated
using (
  exists (
    select 1
    from public.events as event
    where event.id = event_ticket_categories.event_id
      and (event.status = 'published' or event.organizer_id = auth.uid())
  )
);

drop policy if exists event_ticket_categories_manage_organizer on public.event_ticket_categories;
create policy event_ticket_categories_manage_organizer on public.event_ticket_categories
for all to authenticated
using (
  exists (
    select 1
    from public.events as event
    where event.id = event_ticket_categories.event_id
      and event.organizer_id = auth.uid()
  )
)
with check (
  exists (
    select 1
    from public.events as event
    where event.id = event_ticket_categories.event_id
      and event.organizer_id = auth.uid()
  )
);

drop policy if exists event_scan_requests_select_requester_or_organizer on public.event_scan_requests;
create policy event_scan_requests_select_requester_or_organizer on public.event_scan_requests
for select to authenticated
using (
  scanner_user_id = auth.uid()
  or exists (
    select 1 from public.events as event
    where event.id = event_scan_requests.event_id
      and event.organizer_id = auth.uid()
  )
);

drop policy if exists event_scan_members_select_member_or_organizer on public.event_scan_members;
create policy event_scan_members_select_member_or_organizer on public.event_scan_members
for select to authenticated
using (
  scanner_user_id = auth.uid()
  or exists (
    select 1 from public.events as event
    where event.id = event_scan_members.event_id
      and event.organizer_id = auth.uid()
  )
);

drop policy if exists event_scan_sessions_select_member_or_organizer on public.event_scan_sessions;
create policy event_scan_sessions_select_member_or_organizer on public.event_scan_sessions
for select to authenticated
using (
  exists (
    select 1
    from public.event_scan_members as member
    join public.events as event on event.id = member.event_id
    where member.id = event_scan_sessions.member_id
      and (member.scanner_user_id = auth.uid() or event.organizer_id = auth.uid())
  )
);

revoke all on table public.profiles from anon, authenticated;
revoke all on table public.events from anon, authenticated;
revoke all on table public.event_ticket_categories from anon, authenticated;
revoke all on table public.event_scan_codes from anon, authenticated;
revoke all on table public.event_scan_access_attempts from anon, authenticated;
revoke all on table public.event_scan_requests from anon, authenticated;
revoke all on table public.event_scan_members from anon, authenticated;
revoke all on table public.event_scan_sessions from anon, authenticated;

grant select on table public.profiles to authenticated;
grant insert, update on table public.profiles to authenticated;
grant select on table public.events to anon, authenticated;
grant update, delete on table public.events to authenticated;
grant select on table public.event_ticket_categories to anon, authenticated;
grant insert, update, delete on table public.event_ticket_categories to authenticated;
grant select on table public.event_scan_requests to authenticated;
grant select on table public.event_scan_members to authenticated;
grant select on table public.event_scan_sessions to authenticated;

revoke all on function public.handle_new_user_profile() from public, anon, authenticated;
revoke all on function public.rotate_event_scan_code(uuid) from public, anon;
revoke all on function public.create_event_with_scan_code(text, text, date, time, text, text, text, jsonb) from public, anon;
revoke all on function public.request_event_scan_access(text) from public, anon;
revoke all on function public.review_event_scan_request(uuid, boolean) from public, anon;
revoke all on function public.revoke_event_scan_member(uuid) from public, anon;
revoke all on function public.start_event_scan_session(uuid) from public, anon;
revoke all on function public.heartbeat_event_scan_session(uuid) from public, anon;
revoke all on function public.end_event_scan_session(uuid) from public, anon;

grant execute on function public.rotate_event_scan_code(uuid) to authenticated;
grant execute on function public.create_event_with_scan_code(text, text, date, time, text, text, text, jsonb) to authenticated;
grant execute on function public.request_event_scan_access(text) to authenticated;
grant execute on function public.review_event_scan_request(uuid, boolean) to authenticated;
grant execute on function public.revoke_event_scan_member(uuid) to authenticated;
grant execute on function public.start_event_scan_session(uuid) to authenticated;
grant execute on function public.heartbeat_event_scan_session(uuid) to authenticated;
grant execute on function public.end_event_scan_session(uuid) to authenticated;
