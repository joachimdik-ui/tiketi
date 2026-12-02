create table if not exists public.scan_logs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  ticket_id uuid references public.tickets(id) on delete set null,
  scanner_user_id uuid not null references auth.users(id) on delete cascade,
  code_digest text not null check (code_digest ~ '^[0-9a-f]{64}$'),
  result text not null check (result in ('valid', 'already_used', 'refused')),
  reason text check (reason in ('unknown', 'wrong_event')),
  scanned_at timestamptz not null default now(),
  check (
    (result = 'refused' and reason is not null)
    or (result in ('valid', 'already_used') and reason is null)
  )
);

create index if not exists scan_logs_event_time_idx
  on public.scan_logs (event_id, scanned_at desc);
create index if not exists scan_logs_ticket_result_idx
  on public.scan_logs (ticket_id, result, scanned_at);

alter table public.scan_logs enable row level security;

drop policy if exists scan_logs_select_event_organizer_or_active_team on public.scan_logs;
create policy scan_logs_select_event_organizer_or_active_team on public.scan_logs
for select to authenticated
using (
  exists (
    select 1
    from public.events as event
    where event.id = scan_logs.event_id
      and event.organizer_id = auth.uid()
  )
  or exists (
    select 1
    from public.event_scan_members as member
    where member.event_id = scan_logs.event_id
      and member.scanner_user_id = auth.uid()
      and member.revoked_at is null
  )
);

revoke all on table public.scan_logs from anon, authenticated;
grant select on table public.scan_logs to authenticated;

create or replace function public.revoke_event_scan_member(p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = public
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
    and member.scanner_user_id <> auth.uid()
    and member.revoked_at is null
  returning member.event_id into v_event_id;

  if not found then
    raise exception 'Active team member not found or access denied' using errcode = '42501';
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
set search_path = public
as $$
declare
  v_organizer_id uuid;
  v_member_id uuid;
  v_session_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select event.organizer_id into v_organizer_id
  from public.events as event
  where event.id = p_event_id
    and event.status = 'published';
  if not found then
    raise exception 'Event not available for scanning' using errcode = '22023';
  end if;

  if v_organizer_id = auth.uid() then
    insert into public.event_scan_members (event_id, scanner_user_id, approved_by)
    values (p_event_id, auth.uid(), auth.uid())
    on conflict (event_id, scanner_user_id) where revoked_at is null do nothing;
  end if;

  select member.id into v_member_id
  from public.event_scan_members as member
  where member.event_id = p_event_id
    and member.scanner_user_id = auth.uid()
    and member.revoked_at is null
  for update;
  if not found then
    raise exception 'Active scanner membership required' using errcode = '42501';
  end if;

  update public.event_scan_sessions
  set disconnected_at = now()
  where member_id = v_member_id
    and disconnected_at is null
    and last_seen_at < now() - interval '90 seconds';

  insert into public.event_scan_sessions (member_id)
  values (v_member_id)
  returning id into v_session_id;
  return v_session_id;
end;
$$;

create or replace function public.get_event_scan_dashboard(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_title text;
  v_ticket_count integer;
  v_validated_count integer;
  v_capacity integer;
  v_recent_scans jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select event.title into v_event_title
  from public.events as event
  where event.id = p_event_id
    and event.status = 'published'
    and (
      event.organizer_id = auth.uid()
      or exists (
        select 1
        from public.event_scan_members as member
        where member.event_id = event.id
          and member.scanner_user_id = auth.uid()
          and member.revoked_at is null
      )
    );
  if not found then
    raise exception 'Event not found or active scanner access required' using errcode = '42501';
  end if;

  select count(*)::integer,
         count(*) filter (where ticket.used_at is not null)::integer
  into v_ticket_count, v_validated_count
  from public.tickets as ticket
  where ticket.event_id = p_event_id;

  select coalesce(sum(category.stock_limit), 0)::integer into v_capacity
  from public.event_ticket_categories as category
  where category.event_id = p_event_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'result', recent.result,
        'reason', recent.reason,
        'scanned_at', recent.scanned_at,
        'scanner_name', coalesce(nullif(btrim(recent.display_name), ''), 'Membre de l’équipe')
      ) order by recent.scanned_at desc
    ),
    '[]'::jsonb
  ) into v_recent_scans
  from (
    select log.result, log.reason, log.scanned_at, profile.display_name
    from public.scan_logs as log
    left join public.profiles as profile on profile.user_id = log.scanner_user_id
    where log.event_id = p_event_id
    order by log.scanned_at desc
    limit 5
  ) as recent;

  return jsonb_build_object(
    'event_title', v_event_title,
    'ticket_count', v_ticket_count,
    'validated_count', v_validated_count,
    'capacity', v_capacity,
    'recent_scans', v_recent_scans
  );
end;
$$;

create or replace function public.validate_ticket(p_code text, p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_event_title text;
  v_member_id uuid;
  v_ticket public.tickets%rowtype;
  v_code_digest text;
  v_scanned_at timestamptz;
  v_first_scanned_at timestamptz;
  v_first_scanner_name text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_event_id is null or nullif(btrim(p_code), '') is null then
    raise exception 'Event and ticket code are required' using errcode = '22023';
  end if;

  select event.title into v_event_title
  from public.events as event
  where event.id = p_event_id
    and event.status = 'published';
  if not found then
    raise exception 'Event not available for scanning' using errcode = '22023';
  end if;

  select member.id into v_member_id
  from public.event_scan_members as member
  where member.event_id = p_event_id
    and member.scanner_user_id = auth.uid()
    and member.revoked_at is null
  for update;
  if not found then
    raise exception 'Active scanner membership required' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.event_scan_sessions as session
    where session.member_id = v_member_id
      and session.disconnected_at is null
      and session.last_seen_at > now() - interval '90 seconds'
  ) then
    raise exception 'Active scanner session required' using errcode = '42501';
  end if;

  v_code_digest := encode(digest(lower(btrim(p_code)), 'sha256'), 'hex');
  select ticket.* into v_ticket
  from public.tickets as ticket
  where ticket.ticket_code = lower(btrim(p_code))
  for update;
  v_scanned_at := clock_timestamp();

  if not found then
    insert into public.scan_logs (event_id, scanner_user_id, code_digest, result, reason, scanned_at)
    values (p_event_id, auth.uid(), v_code_digest, 'refused', 'unknown', v_scanned_at);
    return jsonb_build_object(
      'result', 'refused',
      'reason', 'unknown',
      'event_title', v_event_title,
      'scanned_at', v_scanned_at
    );
  end if;

  if v_ticket.event_id <> p_event_id then
    insert into public.scan_logs (event_id, scanner_user_id, code_digest, result, reason, scanned_at)
    values (p_event_id, auth.uid(), v_code_digest, 'refused', 'wrong_event', v_scanned_at);
    return jsonb_build_object(
      'result', 'refused',
      'reason', 'wrong_event',
      'event_title', v_event_title,
      'scanned_at', v_scanned_at
    );
  end if;

  if v_ticket.used_at is not null then
    select log.scanned_at,
           coalesce(nullif(btrim(profile.display_name), ''), 'Membre de l’équipe')
    into v_first_scanned_at, v_first_scanner_name
    from public.scan_logs as log
    left join public.profiles as profile on profile.user_id = log.scanner_user_id
    where log.ticket_id = v_ticket.id
      and log.result = 'valid'
    order by log.scanned_at asc
    limit 1;

    insert into public.scan_logs (event_id, ticket_id, scanner_user_id, code_digest, result, scanned_at)
    values (p_event_id, v_ticket.id, auth.uid(), v_code_digest, 'already_used', v_scanned_at);
    return jsonb_build_object(
      'result', 'already_used',
      'event_title', v_event_title,
      'category_name', v_ticket.category_name,
      'holder', v_ticket.holder_email,
      'first_scanned_at', coalesce(v_first_scanned_at, v_ticket.used_at),
      'first_scanner_name', coalesce(v_first_scanner_name, 'Membre de l’équipe'),
      'scanned_at', v_scanned_at
    );
  end if;

  update public.tickets
  set used_at = v_scanned_at
  where id = v_ticket.id;
  insert into public.scan_logs (event_id, ticket_id, scanner_user_id, code_digest, result, scanned_at)
  values (p_event_id, v_ticket.id, auth.uid(), v_code_digest, 'valid', v_scanned_at);

  return jsonb_build_object(
    'result', 'valid',
    'event_title', v_event_title,
    'category_name', v_ticket.category_name,
    'holder', v_ticket.holder_email,
    'scanned_at', v_scanned_at
  );
end;
$$;

revoke all on function public.start_event_scan_session(uuid) from public, anon;
revoke all on function public.get_event_scan_dashboard(uuid) from public, anon;
revoke all on function public.validate_ticket(text, uuid) from public, anon;
grant execute on function public.start_event_scan_session(uuid) to authenticated;
grant execute on function public.get_event_scan_dashboard(uuid) to authenticated;
grant execute on function public.validate_ticket(text, uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'scan_logs'
    ) then
    alter publication supabase_realtime add table public.scan_logs;
  end if;
end;
$$;
