alter table public.event_scan_codes
  add column if not exists expires_at timestamptz not null default (now() + interval '7 days');

alter table public.event_scan_requests
  drop constraint if exists event_scan_requests_status_check;

alter table public.event_scan_requests
  add constraint event_scan_requests_status_check
  check (status in ('pending', 'approved', 'rejected', 'cancelled'));

alter table public.event_scan_requests
  drop constraint if exists event_scan_requests_check;

alter table public.event_scan_requests
  add constraint event_scan_requests_review_state_check
  check (
    (status = 'pending' and reviewed_at is null and reviewed_by is null)
    or (status = 'cancelled' and reviewed_at is null and reviewed_by is null)
    or (status in ('approved', 'rejected') and reviewed_at is not null)
  );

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
      insert into public.event_scan_codes (event_id, code_hash, rotated_by, expires_at)
      values (p_event_id, v_code_hash, auth.uid(), now() + interval '7 days')
      on conflict (event_id) do update
        set code_hash = excluded.code_hash,
            rotated_by = excluded.rotated_by,
            rotated_at = now(),
            expires_at = excluded.expires_at;
      return v_code;
    exception when unique_violation then
      null;
    end;
  end loop;
end;
$$;

drop function public.request_event_scan_access(text);

create function public.request_event_scan_access(p_code text)
returns table (request_id uuid, event_id uuid, event_title text, request_status text, attempts_remaining integer)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_attempt_count integer;
  v_event_id uuid;
  v_event_title text;
  v_organizer_id uuid;
  v_code_expires_at timestamptz;
  v_request_id uuid;
  v_status text;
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
  if v_attempt_count >= 3 then
    raise exception 'Too many code attempts; try again later' using errcode = '53300';
  end if;
  insert into public.event_scan_access_attempts (user_id) values (auth.uid());
  v_attempt_count := v_attempt_count + 1;

  if p_code is null or btrim(p_code) !~ '^[0-9A-Fa-f]{16}$' then
    return query select null::uuid, null::uuid, null::text, 'invalid'::text, greatest(0, 3 - v_attempt_count);
    return;
  end if;

  select code.event_id, event.title, event.organizer_id, code.expires_at
  into v_event_id, v_event_title, v_organizer_id, v_code_expires_at
  from public.event_scan_codes as code
  join public.events as event on event.id = code.event_id
  where code.code_hash = encode(digest(upper(btrim(p_code)), 'sha256'), 'hex')
    and event.status = 'published';

  if not found or v_event_id is null then
    return query select null::uuid, null::uuid, null::text, 'invalid'::text, greatest(0, 3 - v_attempt_count);
    return;
  end if;
  if v_code_expires_at <= now() then
    return query select null::uuid, null::uuid, v_event_title, 'expired'::text, greatest(0, 3 - v_attempt_count);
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
    return query select null::uuid, v_event_id, v_event_title, 'approved'::text, greatest(0, 3 - v_attempt_count);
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

  return query select v_request_id, v_event_id, v_event_title, 'pending'::text, greatest(0, 3 - v_attempt_count);
end;
$$;

create or replace function public.cancel_event_scan_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.event_scan_requests
  set status = 'cancelled',
      reviewed_by = null,
      reviewed_at = null
  where id = p_request_id
    and scanner_user_id = auth.uid()
    and status = 'pending';

  if not found then
    raise exception 'Pending request not found or access denied' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.request_event_scan_access(text) from public, anon;
revoke all on function public.cancel_event_scan_request(uuid) from public, anon;
grant execute on function public.request_event_scan_access(text) to authenticated;
grant execute on function public.cancel_event_scan_request(uuid) to authenticated;

create or replace function public.get_event_scan_attempts_remaining()
returns integer
language sql
security definer
set search_path = public
as $$
  select case
    when auth.uid() is null then 0
    else greatest(0, 3 - (
      select count(*)::integer
      from public.event_scan_access_attempts
      where user_id = auth.uid()
        and attempted_at > now() - interval '15 minutes'
    ))
  end;
$$;

revoke all on function public.get_event_scan_attempts_remaining() from public, anon;
grant execute on function public.get_event_scan_attempts_remaining() to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'event_scan_requests'
    ) then
      alter publication supabase_realtime add table public.event_scan_requests;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'event_scan_members'
    ) then
      alter publication supabase_realtime add table public.event_scan_members;
    end if;
  end if;
end;
$$;
