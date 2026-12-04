-- Walk-in queue «Записаться следующим» (docs/WALK_IN_QUEUE.md, owner decisions of 4 December 2026).
--
-- A place in the queue is a real booking (public.bookings, status confirmed, source 'walk_in') put into the
-- earliest free window of the master today that fits the whole visit: the working day of
-- resolve_staff_day (schedule versions and rules, breaks, time off, branch transfers) in the business time
-- zone, minus every active booking (confirmed, paid, live hold). Online booking cannot take that time (the
-- booking holds it, no_overlap is the backstop); Kezek never moves another booking. On top of the booking a
-- ticket (walk_in_queue_entries) keeps the order and the state: waiting -> called -> serving -> done, or
-- skipped (booking no_show), left / removed / expired (booking cancelled).
--
-- Order is FIFO: a new ticket is placed no earlier than the end of the last active ticket of the master, so
-- a later short visit never jumps the queue. When the master is free («Позвать», «Начать», «Готово») or a
-- ticket ahead ends, the waiting tickets are pulled forward into the free time, in order, never later and
-- never another booking. «Позвать»/«Начать» move the ticket's own booking to now (minute precision) when
-- [now, now + duration) is free, otherwise the booking keeps its time and the answer names the booking in
-- the way. «Готово» shortens the visit of the ticket to now when it ends early, which frees the time.
--
-- Limits (businesses.walk_in_*): mode off / staff (reception and masters) / clients (also clients
-- themselves); 1-20 waiting per master (5); the earliest time at most 15-480 min ahead (120); the call
-- timeout the master app shows (5 min); the radius around the branch for a client (500 m, NULL = no
-- check); an open shift for a client's own ticket (true). The mode is 'off' for every business until the
-- screens ship (step 2); the owner's default for a salon that turns it on is 'staff'. Clients also: one
-- active ticket in all of Kezek, 3 joins per business day, no own joins for 7 days after 2 «Не подошёл»
-- in 30 days. Masters hidden by the plan limit (private.online_hidden_staff) take no client tickets.
--
-- Every command is a security definer function for the service role only: the web API checks the session
-- and passes the actor, the function checks the actor again (reception: _internal_booking_actor_allowed;
-- master: staff.user_id; client: the ticket's own account). Lock order of the booking commands: the staff
-- row first (several masters by id), then the ticket, then the booking. Codes, never database text:
-- WALK_IN_* (P0001 / P0002 for not found / 42501 forbidden / 22023 invalid input).
-- Queue messages (queue_joined, queue_next, queue_called, queue_closed) are outbox events of the booking;
-- their event types, the trigger and reminder exclusions and the immediate claim are in 20261213090100.
--
-- Rollback (after 20261213090100 is rolled back): select cron.unschedule('kezek_walk_in_expire'); drop
-- trigger bookings_walk_in_status_changed on public.bookings; drop table public.walk_in_queue_entries (its
-- trigger walk_in_queue_entries_match_booking goes with it); then drop the functions of this file; update
-- public.bookings set source = 'web' where source = 'walk_in' (or keep them: they are ordinary bookings);
-- drop trigger businesses_guard_walk_in_columns on
-- public.businesses; alter table public.businesses drop column walk_in_queue_mode, walk_in_max_waiting,
-- walk_in_max_wait_min, walk_in_call_timeout_min, walk_in_join_radius_m, walk_in_requires_shift.
-- Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

alter table public.businesses
    add column if not exists walk_in_queue_mode text not null default 'off',
    add column if not exists walk_in_max_waiting smallint not null default 5,
    add column if not exists walk_in_max_wait_min smallint not null default 120,
    add column if not exists walk_in_call_timeout_min smallint not null default 5,
    add column if not exists walk_in_join_radius_m integer default 500,
    add column if not exists walk_in_requires_shift boolean not null default true;
alter table public.businesses drop constraint if exists businesses_walk_in_settings_check;
alter table public.businesses add constraint businesses_walk_in_settings_check check (
    walk_in_queue_mode in ('off', 'staff', 'clients')
    and walk_in_max_waiting between 1 and 20
    and walk_in_max_wait_min between 15 and 480
    and walk_in_call_timeout_min between 1 and 30
    and (walk_in_join_radius_m is null or walk_in_join_radius_m between 50 and 5000));
comment on column public.businesses.walk_in_queue_mode is
    'Walk-in queue (docs/WALK_IN_QUEUE.md): off, staff (reception and masters), clients (also clients). Written only by POST /api/dashboard/contact-settings.';
drop trigger if exists businesses_guard_walk_in_columns on public.businesses;
create trigger businesses_guard_walk_in_columns before insert or update on public.businesses
    for each row execute function private.guard_server_only_columns('walk_in_queue_mode=off', 'walk_in_max_waiting=5',
        'walk_in_max_wait_min=120', 'walk_in_call_timeout_min=5', 'walk_in_join_radius_m=500', 'walk_in_requires_shift=true');

create table if not exists public.walk_in_queue_entries (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id),
    staff_id uuid not null references public.staff(id),
    booking_id uuid not null unique references public.bookings(id) on delete restrict,
    queue_day date not null,
    client_id uuid references auth.users(id) on delete set null,
    client_phone_e164 text check (client_phone_e164 is null or client_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
    origin text not null check (origin in ('client_app', 'client_web', 'reception', 'staff')),
    created_by uuid not null,
    status text not null default 'waiting'
        check (status in ('waiting', 'called', 'serving', 'done', 'left', 'skipped', 'removed', 'expired')),
    joined_at timestamptz not null default now(),
    called_at timestamptz,
    serving_at timestamptz,
    closed_at timestamptz,
    call_count smallint not null default 0 check (call_count between 0 and 100),
    close_reason text check (close_reason is null or close_reason in
        ('client_left', 'no_show', 'removed', 'shift_closed', 'day_ended', 'stale', 'booking_cancelled', 'staff_inactive')),
    request_id uuid not null unique,
    check ((closed_at is not null) = (status in ('done', 'left', 'skipped', 'removed', 'expired')))
);
create unique index if not exists walk_in_queue_entries_client_active_idx on public.walk_in_queue_entries (client_id)
    where status in ('waiting', 'called', 'serving') and client_id is not null;
create unique index if not exists walk_in_queue_entries_phone_active_idx on public.walk_in_queue_entries (biz_id, client_phone_e164)
    where status in ('waiting', 'called', 'serving') and client_phone_e164 is not null;
create index if not exists walk_in_queue_entries_staff_day_idx on public.walk_in_queue_entries (staff_id, queue_day)
    where status in ('waiting', 'called', 'serving');
create index if not exists walk_in_queue_entries_client_joined_idx on public.walk_in_queue_entries (client_id, joined_at)
    where client_id is not null;
create index if not exists walk_in_queue_entries_active_day_idx on public.walk_in_queue_entries (queue_day)
    where status in ('waiting', 'called', 'serving');
alter table public.walk_in_queue_entries enable row level security;
revoke all on table public.walk_in_queue_entries from public, anon, authenticated, service_role;
grant select on table public.walk_in_queue_entries to service_role;
comment on table public.walk_in_queue_entries is
    'Walk-in queue tickets (docs/WALK_IN_QUEUE.md) over bookings with source walk_in. Written by the walk_in_* definer functions only.';

-- The ticket belongs to the business, branch and master of its booking.
create or replace function private.walk_in_entry_matches_booking()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if not exists (select 1 from public.bookings b where b.id = new.booking_id and b.biz_id = new.biz_id
                     and b.branch_id = new.branch_id and b.staff_id = new.staff_id and b.source = 'walk_in') then
        raise exception using errcode = '23514', message = 'WALK_IN_BOOKING_MISMATCH';
    end if;
    return new;
end;
$$;
drop trigger if exists walk_in_queue_entries_match_booking on public.walk_in_queue_entries;
create trigger walk_in_queue_entries_match_booking before insert or update of biz_id, branch_id, staff_id, booking_id
    on public.walk_in_queue_entries for each row execute function private.walk_in_entry_matches_booking();

-- Today of the business (businesses.tz, Bishkek when unset).
create or replace function private.walk_in_business_tz(p_biz uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce((select nullif(btrim(z.tz), '') from public.businesses z where z.id = p_biz), 'Asia/Bishkek');
$$;

create or replace function private.walk_in_business_day(p_biz uuid)
returns date
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select (now() at time zone private.walk_in_business_tz(p_biz))::date;
$$;

-- The first start >= p_from (rounded up to the minute) on p_day where [start, start + p_minutes) lies in one
-- working interval of the master in p_branch, outside the breaks and every active booking (except
-- p_exclude). NULL when nothing fits before the end of the working day, the master does not work that day
-- (no schedule, time off) or works in another branch.
create or replace function private.walk_in_earliest_fit(p_staff uuid, p_branch uuid, p_day date, p_from timestamptz,
    p_minutes integer, p_exclude uuid default null)
returns timestamptz
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_tz text;
    v_day record;
    v_from timestamptz;
    v_len interval;
    v_start timestamptz;
begin
    if p_staff is null or p_branch is null or p_day is null or p_from is null or not isfinite(p_from)
        or p_minutes is null or p_minutes not between 1 and 1440 then
        return null;
    end if;
    select private.walk_in_business_tz(s.biz_id) into v_tz from public.staff s where s.id = p_staff;
    if v_tz is null then return null; end if;
    select * into v_day from public.resolve_staff_day(p_staff, p_day) limit 1;
    if not found or v_day.branch_id is distinct from p_branch then return null; end if;
    v_len := make_interval(mins => p_minutes);
    v_from := date_trunc('minute', p_from);
    if v_from < p_from then v_from := v_from + interval '1 minute'; end if;
    with work as (
        select ((p_day + (w->>'start')::time) at time zone v_tz) as a, ((p_day + (w->>'end')::time) at time zone v_tz) as z
          from jsonb_array_elements(coalesce(v_day.intervals, '[]'::jsonb)) w
    ), pauses as (
        select ((p_day + (w->>'start')::time) at time zone v_tz) as a, ((p_day + (w->>'end')::time) at time zone v_tz) as z
          from jsonb_array_elements(coalesce(v_day.breaks, '[]'::jsonb)) w
    ), busy as (
        select b.start_at as a, b.end_at as z
          from public.bookings b
         where b.staff_id = p_staff
           and b.id is distinct from p_exclude
           and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
           and b.end_at > v_from
           and b.start_at < ((p_day + 1)::timestamp at time zone v_tz)
    ), candidates as (
        select v_from as c
        union select a from work
        union select z from pauses
        union select z from busy
    )
    select c.c into v_start
      from candidates c
     where c.c >= v_from
       and exists (select 1 from work w where w.a <= c.c and w.z >= c.c + v_len)
       and not exists (select 1 from pauses p where tstzrange(p.a, p.z, '[)') && tstzrange(c.c, c.c + v_len, '[)'))
       and not exists (select 1 from busy x where tstzrange(x.a, x.z, '[)') && tstzrange(c.c, c.c + v_len, '[)'))
     order by c.c
     limit 1;
    return v_start;
end;
$$;

-- The actor may run the reception (owner, admin, manager, branch admin, platform admin) or is the master.
create or replace function private.walk_in_assert_actor(p_biz uuid, p_branch uuid, p_staff uuid, p_actor uuid, p_as text)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if p_actor is null then
        raise exception using errcode = '42501', message = 'WALK_IN_FORBIDDEN';
    end if;
    if p_as = 'reception' then
        if not public._internal_booking_actor_allowed(p_actor, p_biz, p_branch, null) then
            raise exception using errcode = '42501', message = 'WALK_IN_FORBIDDEN';
        end if;
    elsif p_as = 'staff' then
        if p_staff is null or not exists (select 1 from public.staff s where s.id = p_staff and s.biz_id = p_biz
                                            and s.user_id = p_actor and s.is_active is true) then
            raise exception using errcode = '42501', message = 'WALK_IN_FORBIDDEN';
        end if;
    else
        raise exception using errcode = '42501', message = 'WALK_IN_FORBIDDEN';
    end if;
end;
$$;

-- The services of a ticket: 1-10 distinct active services of the branch. Returns them with their durations
-- in the given order ({service_id, duration_min, order_index}).
create or replace function private.walk_in_services(p_biz uuid, p_branch uuid, p_service_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_items jsonb;
    v_count integer;
begin
    if p_service_ids is null or cardinality(p_service_ids) not between 1 and 10 or array_position(p_service_ids, null) is not null
        or (select count(distinct x) from unnest(p_service_ids) x) <> cardinality(p_service_ids) then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select jsonb_agg(jsonb_build_object('service_id', s.id, 'duration_min', s.duration_min, 'order_index', i.ord - 1) order by i.ord),
           count(*)
      into v_items, v_count
      from unnest(p_service_ids) with ordinality i(id, ord)
      join public.services s on s.id = i.id
     where s.biz_id = p_biz and s.branch_id = p_branch and s.active is true and s.duration_min between 1 and 1440;
    if v_count is distinct from cardinality(p_service_ids) then
        raise exception using errcode = '22023', message = 'WALK_IN_SERVICE_NOT_FOUND';
    end if;
    return v_items;
end;
$$;

-- Whether the master can take a ticket now and when (nothing is written). p_as 'client' adds the rules of a
-- client's own ticket (open shift, not hidden by the plan limit). The result: {staff_id, available, reason,
-- eta_start, position, waiting_count}; reasons staff_unavailable, not_working_today, shift_not_open,
-- service_not_performed, full, no_time_today, wait_too_long.
create or replace function private.walk_in_evaluate(p_biz uuid, p_branch uuid, p_staff uuid, p_services jsonb, p_as text, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_biz public.businesses;
    v_staff public.staff;
    v_day record;
    v_minutes integer;
    v_waiting integer;
    v_ahead integer;
    v_from timestamptz;
    v_start timestamptz;
    v_reason text;
begin
    select * into v_biz from public.businesses where id = p_biz;
    select * into v_staff from public.staff where id = p_staff and biz_id = p_biz;
    if not found or v_staff.is_active is not true
        or (p_as = 'client' and p_staff = any(private.online_hidden_staff(p_biz, null))) then
        v_reason := 'staff_unavailable';
    end if;
    if v_reason is null then
        select * into v_day from public.resolve_staff_day(p_staff, p_day) limit 1;
        if not found or v_day.branch_id is distinct from p_branch or jsonb_array_length(coalesce(v_day.intervals, '[]'::jsonb)) = 0 then
            v_reason := 'not_working_today';
        end if;
    end if;
    if v_reason is null and p_as = 'client' and v_biz.walk_in_requires_shift
        and not exists (select 1 from public.staff_shifts sh where sh.staff_id = p_staff and sh.shift_date = p_day and sh.status = 'open') then
        v_reason := 'shift_not_open';
    end if;
    if v_reason is null and exists (select 1 from jsonb_array_elements(p_services) s
                                     where not public._staff_performs_service(p_staff, (s->>'service_id')::uuid, p_branch)) then
        v_reason := 'service_not_performed';
    end if;
    select count(*) filter (where e.status = 'waiting'), count(*) filter (where e.status in ('waiting', 'called'))
      into v_waiting, v_ahead
      from public.walk_in_queue_entries e
     where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving');
    if v_reason is null and v_waiting >= v_biz.walk_in_max_waiting then
        v_reason := 'full';
    end if;
    if v_reason is null then
        select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(p_services) s;
        -- FIFO: after the end of the last active ticket of the master.
        select greatest(now(), coalesce(max(b.end_at), now())) into v_from
          from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
         where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving');
        v_start := private.walk_in_earliest_fit(p_staff, p_branch, p_day, v_from, v_minutes, null);
        if v_start is null then
            v_reason := 'no_time_today';
        elsif v_start > now() + make_interval(mins => v_biz.walk_in_max_wait_min) then
            v_reason := 'wait_too_long';
        end if;
    end if;
    return jsonb_build_object('staff_id', p_staff, 'available', v_reason is null, 'reason', v_reason,
        'eta_start', v_start, 'position', coalesce(v_ahead, 0) + 1, 'waiting_count', coalesce(v_waiting, 0));
end;
$$;

-- The best of several evaluations: available first, then the earliest time, fewer waiting, the order of
-- the online «any master» list (pinned, oldest card, id). For a refusal: the most useful reason.
create or replace function private.walk_in_pick(p_biz uuid, p_options jsonb)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(
        (select o from jsonb_array_elements(p_options) o join public.staff st on st.id = (o->>'staff_id')::uuid
          where (o->>'available')::boolean
          order by (o->>'eta_start')::timestamptz, (o->>'waiting_count')::integer, st.online_pinned desc, st.created_at, st.id
          limit 1),
        (select jsonb_build_object('staff_id', null, 'available', false, 'reason', r.reason, 'eta_start', null, 'position', null, 'waiting_count', null)
           from (select coalesce(
                    (select o->>'reason' from jsonb_array_elements(p_options) o
                      where o->>'reason' in ('wait_too_long', 'full', 'no_time_today', 'shift_not_open', 'service_not_performed')
                      order by array_position(array['wait_too_long', 'full', 'no_time_today', 'shift_not_open', 'service_not_performed'], o->>'reason')
                      limit 1),
                    'no_staff_available') as reason) r));
$$;

-- Business settings and the client rules shared by preview and join. Returns the refusal reason or NULL.
create or replace function private.walk_in_client_refusal(p_biz uuid, p_client uuid, p_day date)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if exists (select 1 from public.walk_in_queue_entries e where e.client_id = p_client and e.status in ('waiting', 'called', 'serving')) then
        return 'already_queued';
    end if;
    if (select count(*) from public.walk_in_queue_entries e
         where e.client_id = p_client and e.status = 'skipped' and e.closed_at > now() - interval '30 days') >= 2
       and exists (select 1 from public.walk_in_queue_entries e
                    where e.client_id = p_client and e.status = 'skipped' and e.closed_at > now() - interval '7 days') then
        return 'blocked';
    end if;
    if (select count(*) from public.walk_in_queue_entries e where e.client_id = p_client and e.queue_day = p_day) >= 3 then
        return 'daily_limit';
    end if;
    return null;
end;
$$;

-- What the master app, the reception and the client screen show about a ticket. p_client: the client view
-- (no other clients, no phone), else the business view (name, phone, origin).
create or replace function private.walk_in_entry_view(p_entry_id uuid, p_client boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_entry public.walk_in_queue_entries;
    v_booking public.bookings;
    v_ahead integer;
    v_services jsonb;
    v_view jsonb;
begin
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id;
    if not found then return null; end if;
    select * into v_booking from public.bookings where id = v_entry.booking_id;
    if v_entry.status in ('waiting', 'called') then
        select count(*) into v_ahead
          from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
         where e.staff_id = v_entry.staff_id and e.queue_day = v_entry.queue_day and e.id <> v_entry.id
           and e.status in ('waiting', 'called')
           -- Called tickets are ahead of the waiting ones; inside each group the queue order.
           and ((e.status = 'called' and v_entry.status = 'waiting')
                or (e.status = v_entry.status and (b.start_at, e.joined_at, e.id) < (v_booking.start_at, v_entry.joined_at, v_entry.id)));
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name_ru', s.name_ru, 'name_ky', s.name_ky, 'name_en', s.name_en,
                                                 'duration_min', x.duration_min) order by x.ord), '[]'::jsonb)
      into v_services
      from (select bs.service_id, bs.duration_min, bs.order_index as ord from public.booking_services bs where bs.booking_id = v_booking.id
            union all
            select v_booking.service_id, (extract(epoch from v_booking.end_at - v_booking.start_at) / 60)::integer, 0
             where not exists (select 1 from public.booking_services bs where bs.booking_id = v_booking.id)) x
      join public.services s on s.id = x.service_id;
    v_view := jsonb_build_object(
        'id', v_entry.id, 'status', v_entry.status, 'close_reason', v_entry.close_reason, 'booking_id', v_entry.booking_id,
        'biz_id', v_entry.biz_id, 'branch_id', v_entry.branch_id, 'staff_id', v_entry.staff_id, 'queue_day', v_entry.queue_day,
        'start_at', v_booking.start_at, 'end_at', v_booking.end_at,
        'eta_start', case when v_entry.status = 'waiting' then greatest(v_booking.start_at, now())
                          when v_entry.status = 'called' then now() else v_booking.start_at end,
        'position', case when v_entry.status in ('waiting', 'called') then coalesce(v_ahead, 0) + 1 end,
        'people_ahead', case when v_entry.status in ('waiting', 'called') then coalesce(v_ahead, 0) end,
        'joined_at', v_entry.joined_at, 'called_at', v_entry.called_at, 'serving_at', v_entry.serving_at, 'closed_at', v_entry.closed_at,
        'services', v_services);
    if p_client then
        return v_view || jsonb_build_object(
            'business', (select jsonb_build_object('name', z.name, 'slug', z.slug, 'tz', private.walk_in_business_tz(z.id)) from public.businesses z where z.id = v_entry.biz_id),
            'branch', (select jsonb_build_object('name', br.name, 'address', br.address) from public.branches br where br.id = v_entry.branch_id),
            'staff', (select jsonb_build_object('id', st.id, 'name', st.full_name) from public.staff st where st.id = v_entry.staff_id));
    end if;
    return v_view || jsonb_build_object(
        'origin', v_entry.origin, 'call_count', v_entry.call_count, 'client_id', v_entry.client_id,
        'booking_status', v_booking.status,
        'client_name', coalesce(v_booking.client_name, (select p.full_name from public.profiles p where p.id = v_entry.client_id)),
        'client_phone', coalesce(v_booking.client_phone, (select p.phone from public.profiles p where p.id = v_entry.client_id)));
end;
$$;

-- Queue an outbox event of the ticket's booking at its current revision (once per revision and type).
-- queue_next is sent once per booking whatever its revision.
create or replace function private.walk_in_enqueue(p_booking_id uuid, p_type text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_id uuid;
begin
    if p_type = 'queue_next' and exists (select 1 from public.booking_notification_outbox o
                                          where o.booking_id = p_booking_id and o.event_type = 'queue_next') then
        return null;
    end if;
    insert into public.booking_notification_outbox(booking_id, booking_revision, event_type)
        select b.id, b.notification_revision, p_type from public.bookings b where b.id = p_booking_id
        on conflict (booking_id, booking_revision, event_type) do nothing
        returning id into v_id;
    return v_id;
end;
$$;

-- Pull the waiting tickets of the master forward into free time, in queue order: each one to the earliest
-- fit after the previous one, only when that is earlier than its time. Never later, never another booking.
-- The caller holds the staff row lock.
create or replace function private.walk_in_pull_forward(p_staff uuid, p_day date)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    r record;
    v_prev timestamptz := now();
    v_len interval;
    v_new timestamptz;
    v_moved integer := 0;
begin
    for r in select b.id as booking_id, b.start_at, b.end_at, b.branch_id
               from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
              where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'waiting' and b.status = 'confirmed'
              order by b.start_at, e.joined_at, e.id
    loop
        v_len := r.end_at - r.start_at;
        v_new := private.walk_in_earliest_fit(p_staff, r.branch_id, p_day, v_prev,
            (extract(epoch from v_len) / 60)::integer, r.booking_id);
        if v_new is not null and v_new < r.start_at then
            update public.bookings set start_at = v_new, end_at = v_new + v_len where id = r.booking_id;
            v_prev := v_new + v_len;
            v_moved := v_moved + 1;
        else
            v_prev := greatest(v_prev, r.end_at);
        end if;
    end loop;
    return v_moved;
end;
$$;

-- «Вы следующий» to the first waiting ticket of the master (an account, once per ticket).
create or replace function private.walk_in_notify_next(p_staff uuid, p_day date)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking uuid;
    v_client uuid;
begin
    select e.booking_id, e.client_id into v_booking, v_client
      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
     where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'waiting'
     order by b.start_at, e.joined_at, e.id
     limit 1;
    if v_booking is not null and v_client is not null then
        perform private.walk_in_enqueue(v_booking, 'queue_next');
    end if;
end;
$$;

-- Ends a ticket (the caller holds the staff, ticket and booking locks): the terminal status, the booking
-- no_show (skipped) or cancelled (left, removed, expired) while it is still confirmed, «queue_closed» to an
-- account unless it left by itself.
create or replace function private.walk_in_close(p_entry_id uuid, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_entry public.walk_in_queue_entries;
begin
    update public.walk_in_queue_entries set status = p_status, close_reason = p_reason, closed_at = now()
     where id = p_entry_id and status in ('waiting', 'called', 'serving')
     returning * into v_entry;
    if not found then return; end if;
    if p_status = 'done' then return; end if;
    update public.bookings set status = case when p_status = 'skipped' then 'no_show'::public.booking_status else 'cancelled'::public.booking_status end
     where id = v_entry.booking_id and status = 'confirmed';
    if p_status <> 'left' and v_entry.client_id is not null then
        perform private.walk_in_enqueue(v_entry.booking_id, 'queue_closed');
    end if;
end;
$$;

-- Can a ticket be taken now (nothing is written)? p_staff NULL = «any master»: the best one, with the
-- evaluation of every master of the branch in `options`. A client gets reason disabled / already_queued /
-- blocked / daily_limit before the masters are evaluated.
create or replace function public.walk_in_preview(p_biz uuid, p_branch uuid, p_staff uuid, p_service_ids uuid[], p_actor uuid, p_origin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_as text := case when p_origin in ('client_app', 'client_web') then 'client' else p_origin end;
    v_biz public.businesses;
    v_day date;
    v_services jsonb;
    v_options jsonb;
    v_reason text;
    v_best jsonb;
begin
    if p_biz is null or p_branch is null or p_actor is null or v_as not in ('client', 'reception', 'staff')
        or (v_as = 'staff' and p_staff is null) then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if not exists (select 1 from public.branches br where br.id = p_branch and br.biz_id = p_biz and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if v_as <> 'client' then
        perform private.walk_in_assert_actor(p_biz, p_branch, p_staff, p_actor, v_as);
    end if;
    v_services := private.walk_in_services(p_biz, p_branch, p_service_ids);
    select * into v_biz from public.businesses where id = p_biz;
    v_day := private.walk_in_business_day(p_biz);
    if v_biz.is_approved is not true or v_biz.walk_in_queue_mode = 'off' or (v_as = 'client' and v_biz.walk_in_queue_mode <> 'clients') then
        v_reason := 'disabled';
    elsif v_as = 'client' then
        v_reason := private.walk_in_client_refusal(p_biz, p_actor, v_day);
    end if;
    if v_reason is not null then
        return jsonb_build_object('staff_id', p_staff, 'available', false, 'reason', v_reason, 'eta_start', null,
            'position', null, 'waiting_count', null, 'options', '[]'::jsonb);
    end if;
    select coalesce(jsonb_agg(private.walk_in_evaluate(p_biz, p_branch, st.id, v_services, v_as, v_day) order by st.id), '[]'::jsonb)
      into v_options
      from public.staff st
     where st.biz_id = p_biz and st.is_active is true and (p_staff is null or st.id = p_staff);
    if p_staff is not null then
        v_best := coalesce(v_options->0, jsonb_build_object('staff_id', p_staff, 'available', false, 'reason', 'staff_unavailable',
            'eta_start', null, 'position', null, 'waiting_count', null));
        return v_best || jsonb_build_object('options', '[]'::jsonb);
    end if;
    -- Only masters who work in this branch today are options of «any master».
    select coalesce(jsonb_agg(o), '[]'::jsonb) into v_options
      from jsonb_array_elements(v_options) o where o->>'reason' is distinct from 'not_working_today' and o->>'reason' is distinct from 'staff_unavailable';
    return private.walk_in_pick(p_biz, v_options) || jsonb_build_object('options', v_options);
end;
$$;

-- Takes a place in the queue: every rule, then the booking (source walk_in) in the earliest fit and the
-- ticket. Idempotent by p_request_id (the Idempotency-Key): a repeat by the same actor answers the same
-- ticket with replayed = true. p_payload: {biz_id, branch_id, staff_id | null, service_ids[], client_id,
-- client_name, client_phone, lat, lon, accuracy_m}; client fields only for the reception and the master,
-- the position only for a client (p_origin client_app / client_web).
create or replace function public.walk_in_join(p_request_id uuid, p_payload jsonb, p_actor uuid, p_origin text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_as text := case when p_origin in ('client_app', 'client_web') then 'client' else p_origin end;
    v_existing public.walk_in_queue_entries;
    v_biz public.businesses;
    v_biz_id uuid;
    v_branch uuid;
    v_staff uuid;
    v_service_ids uuid[];
    v_services jsonb;
    v_client uuid;
    v_name text;
    v_phone text;
    v_phone_e164 text;
    v_day date;
    v_candidates uuid[];
    v_options jsonb;
    v_best jsonb;
    v_reason text;
    v_start timestamptz;
    v_minutes integer;
    v_booking uuid;
    v_entry uuid;
    v_lat double precision;
    v_lon double precision;
    v_accuracy double precision;
    v_branch_lat double precision;
    v_branch_lon double precision;
    v_distance double precision;
begin
    if p_request_id is null or p_actor is null or p_payload is null or jsonb_typeof(p_payload) <> 'object'
        or octet_length(p_payload::text) > 8192 or p_origin is null or v_as not in ('client', 'reception', 'staff') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    -- One request at a time per key; a repeat answers what the first one did.
    perform pg_advisory_xact_lock(hashtextextended('walk_in_join:' || p_request_id::text, 0));
    select * into v_existing from public.walk_in_queue_entries where request_id = p_request_id;
    if found then
        if v_existing.created_by is distinct from p_actor then
            raise exception using errcode = 'P0001', message = 'WALK_IN_REQUEST_CONFLICT';
        end if;
        return jsonb_build_object('entry', private.walk_in_entry_view(v_existing.id, v_as = 'client'), 'replayed', true);
    end if;

    begin
        v_biz_id := (p_payload->>'biz_id')::uuid;
        v_branch := (p_payload->>'branch_id')::uuid;
        v_staff := nullif(p_payload->>'staff_id', '')::uuid;
        if jsonb_typeof(p_payload->'service_ids') <> 'array' then raise exception 'INVALID_WALK_IN_REQUEST'; end if;
        select array_agg(x::uuid order by o) into v_service_ids from jsonb_array_elements_text(p_payload->'service_ids') with ordinality s(x, o);
        if v_as <> 'client' then
            v_client := nullif(p_payload->>'client_id', '')::uuid;
            v_name := nullif(btrim(p_payload->>'client_name'), '');
            v_phone := nullif(btrim(p_payload->>'client_phone'), '');
        else
            v_lat := (p_payload->>'lat')::double precision;
            v_lon := (p_payload->>'lon')::double precision;
            v_accuracy := (p_payload->>'accuracy_m')::double precision;
        end if;
    exception when others then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end;
    if v_biz_id is null or v_branch is null or (v_as = 'staff' and v_staff is null)
        or length(coalesce(v_name, '')) > 100 or length(coalesce(v_phone, '')) > 32 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if not exists (select 1 from public.branches br where br.id = v_branch and br.biz_id = v_biz_id and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if v_as = 'client' then
        v_client := p_actor;
    else
        perform private.walk_in_assert_actor(v_biz_id, v_branch, v_staff, p_actor, v_as);
        if v_client is not null then
            if not exists (select 1 from auth.users u where u.id = v_client) then
                raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
            end if;
            v_name := null;
            v_phone := null;
        end if;
        v_phone_e164 := public.normalize_booking_phone(v_phone);
    end if;
    select * into v_biz from public.businesses where id = v_biz_id;
    if v_biz.is_approved is not true or v_biz.walk_in_queue_mode = 'off' or (v_as = 'client' and v_biz.walk_in_queue_mode <> 'clients') then
        raise exception using errcode = 'P0001', message = 'WALK_IN_DISABLED';
    end if;
    v_services := private.walk_in_services(v_biz_id, v_branch, v_service_ids);
    v_day := private.walk_in_business_day(v_biz_id);

    if v_as = 'client' then
        -- Near the branch (the formula and accuracy allowance of opening a shift, 20261208090000).
        select br.lat, br.lon into v_branch_lat, v_branch_lon from public.branches br where br.id = v_branch;
        if v_biz.walk_in_join_radius_m is not null and v_branch_lat is not null and v_branch_lon is not null then
            if v_lat is null or v_lon is null or v_lat not between -90 and 90 or v_lon not between -180 and 180 then
                raise exception using errcode = 'P0001', message = 'WALK_IN_LOCATION_REQUIRED';
            end if;
            if v_accuracy is not null and (v_accuracy < 0 or v_accuracy > 1000) then
                raise exception using errcode = 'P0001', message = 'WALK_IN_LOCATION_IMPRECISE';
            end if;
            v_distance := 2 * 6371000 * asin(sqrt(
                power(sin(radians(v_lat - v_branch_lat) / 2), 2)
                + cos(radians(v_branch_lat)) * cos(radians(v_lat)) * power(sin(radians(v_lon - v_branch_lon) / 2), 2)));
            if v_distance - least(coalesce(v_accuracy, 0), 150) > v_biz.walk_in_join_radius_m then
                raise exception using errcode = 'P0001',
                    message = format('WALK_IN_TOO_FAR:%s:%s', (round(v_distance / 50) * 50)::integer, v_biz.walk_in_join_radius_m);
            end if;
        end if;
        v_reason := private.walk_in_client_refusal(v_biz_id, v_client, v_day);
        if v_reason is not null then
            raise exception using errcode = 'P0001', message = 'WALK_IN_' || upper(v_reason);
        end if;
    elsif (v_client is not null and exists (select 1 from public.walk_in_queue_entries e
                                              where e.client_id = v_client and e.status in ('waiting', 'called', 'serving')))
       or (v_phone_e164 is not null and exists (select 1 from public.walk_in_queue_entries e
                                                  where e.biz_id = v_biz_id and e.client_phone_e164 = v_phone_e164
                                                    and e.status in ('waiting', 'called', 'serving'))) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end if;

    -- The masters, locked in id order (the staff row is the lock of every booking command).
    select array_agg(st.id order by st.id) into v_candidates
      from public.staff st where st.biz_id = v_biz_id and st.is_active is true and (v_staff is null or st.id = v_staff);
    if v_candidates is null then
        raise exception using errcode = 'P0001', message = 'WALK_IN_STAFF_UNAVAILABLE';
    end if;
    perform 1 from public.staff st where st.id = any(v_candidates) order by st.id for update;
    select coalesce(jsonb_agg(private.walk_in_evaluate(v_biz_id, v_branch, c, v_services, v_as, v_day) order by c), '[]'::jsonb)
      into v_options from unnest(v_candidates) c;
    if v_staff is not null then
        v_best := v_options->0;
    else
        select coalesce(jsonb_agg(o), '[]'::jsonb) into v_options
          from jsonb_array_elements(v_options) o where o->>'reason' is distinct from 'not_working_today' and o->>'reason' is distinct from 'staff_unavailable';
        v_best := private.walk_in_pick(v_biz_id, v_options);
    end if;
    if not (v_best->>'available')::boolean then
        raise exception using errcode = 'P0001', message = 'WALK_IN_' || upper(v_best->>'reason');
    end if;
    v_staff := (v_best->>'staff_id')::uuid;
    v_start := (v_best->>'eta_start')::timestamptz;
    select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(v_services) s;

    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source,
                                client_id, client_name, client_phone)
    values (v_biz_id, v_branch, (v_services->0->>'service_id')::uuid, v_staff, v_start, v_start + make_interval(mins => v_minutes),
            'confirmed', 'walk_in', v_client, case when v_client is null then v_name end, case when v_client is null then v_phone end)
    returning id into v_booking;
    if jsonb_array_length(v_services) > 1 then
        insert into public.booking_services(booking_id, service_id, duration_min, order_index)
            select v_booking, (s->>'service_id')::uuid, (s->>'duration_min')::integer, (s->>'order_index')::integer
              from jsonb_array_elements(v_services) s;
    end if;
    begin
        insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, client_id, client_phone_e164,
                                                 origin, created_by, request_id)
        values (v_biz_id, v_branch, v_staff, v_booking, v_day, v_client, case when v_client is null then v_phone_e164 end,
                p_origin, p_actor, p_request_id)
        returning id into v_entry;
    exception when unique_violation then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end;
    if v_as = 'client' then
        perform private.walk_in_enqueue(v_booking, 'queue_joined');
    end if;
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry, v_as = 'client'), 'replayed', false);
end;
$$;

-- A transition of one ticket. p_action call / start / done / skip (reception or master), remove (reception),
-- leave (the client of the ticket, p_as 'client'). A repeat of the transition that already happened answers
-- changed = false and queues nothing. The result: {entry, changed, moved, conflict, notify_event_id}:
-- moved = the booking went to now; conflict = the booking in the way when it could not (4.3);
-- notify_event_id = the «Мастер готов» event to send right away.
create or replace function public.walk_in_command(p_entry_id uuid, p_action text, p_actor uuid, p_as text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_entry public.walk_in_queue_entries;
    v_booking public.bookings;
    v_now timestamptz := date_trunc('minute', now());
    v_len interval;
    v_fit timestamptz;
    v_moved boolean := false;
    v_conflict jsonb;
    v_event uuid;
    v_done text;
begin
    if p_entry_id is null or p_actor is null or p_action is null or p_as is null
        or p_action not in ('call', 'start', 'done', 'skip', 'remove', 'leave') or p_as not in ('reception', 'staff', 'client') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id;
    if not found then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if p_as = 'client' then
        -- Another client's ticket and a missing one answer the same.
        if v_entry.client_id is distinct from p_actor or p_action <> 'leave' then
            raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
        end if;
    else
        perform private.walk_in_assert_actor(v_entry.biz_id, v_entry.branch_id, v_entry.staff_id, p_actor, p_as);
        if p_action = 'leave' or (p_as = 'staff' and p_action = 'remove') then
            raise exception using errcode = '42501', message = 'WALK_IN_FORBIDDEN';
        end if;
    end if;
    perform 1 from public.staff where id = v_entry.staff_id for update;
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id for update;
    select * into v_booking from public.bookings where id = v_entry.booking_id for update;

    v_done := case p_action when 'call' then 'called' when 'start' then 'serving' when 'done' then 'done'
                            when 'skip' then 'skipped' when 'remove' then 'removed' else 'left' end;
    if v_entry.status = v_done then
        return jsonb_build_object('entry', private.walk_in_entry_view(v_entry.id, p_as = 'client'), 'changed', false,
            'moved', false, 'conflict', null, 'notify_event_id', null);
    end if;
    if not (case p_action
              when 'call' then v_entry.status = 'waiting'
              when 'start' then v_entry.status in ('waiting', 'called')
              when 'done' then v_entry.status in ('called', 'serving')
              when 'skip' then v_entry.status in ('waiting', 'called')
              when 'remove' then v_entry.status in ('waiting', 'called', 'serving')
              else v_entry.status in ('waiting', 'called') end)
       or (p_action in ('call', 'start') and v_booking.status <> 'confirmed') then
        raise exception using errcode = 'P0001', message = 'WALK_IN_INVALID_TRANSITION';
    end if;

    if p_action in ('call', 'start') then
        -- To now when [now, now + duration) is free; otherwise the booking keeps its time (4.3).
        if v_booking.start_at > v_now then
            v_len := v_booking.end_at - v_booking.start_at;
            v_fit := private.walk_in_earliest_fit(v_entry.staff_id, v_entry.branch_id, v_entry.queue_day, v_now,
                (extract(epoch from v_len) / 60)::integer, v_booking.id);
            if v_fit = v_now then
                update public.bookings set start_at = v_now, end_at = v_now + v_len where id = v_booking.id;
                v_moved := true;
            else
                select jsonb_build_object('booking_id', b.id, 'start_at', b.start_at, 'end_at', b.end_at, 'walk_in', b.source = 'walk_in',
                                          'client_name', coalesce(b.client_name, (select p.full_name from public.profiles p where p.id = b.client_id)))
                  into v_conflict
                  from public.bookings b
                 where b.staff_id = v_entry.staff_id and b.id <> v_booking.id
                   and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
                   and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(v_now, v_now + v_len, '[)')
                 order by b.start_at limit 1;
            end if;
        end if;
        update public.walk_in_queue_entries
           set status = v_done,
               called_at = case when p_action = 'call' then now() else called_at end,
               call_count = call_count + case when p_action = 'call' then 1 else 0 end,
               serving_at = case when p_action = 'start' then now() else serving_at end
         where id = v_entry.id;
        if p_action = 'call' and v_entry.client_id is not null then
            v_event := private.walk_in_enqueue(v_booking.id, 'queue_called');
        end if;
    elsif p_action = 'done' then
        -- A visit that ended early frees the rest of its time.
        if v_booking.status = 'confirmed' and v_booking.start_at < v_now and v_booking.end_at > v_now then
            update public.bookings set end_at = v_now where id = v_booking.id;
        end if;
        perform private.walk_in_close(v_entry.id, 'done', null);
    else
        perform private.walk_in_close(v_entry.id, v_done,
            case p_action when 'skip' then 'no_show' when 'remove' then 'removed' else 'client_left' end);
    end if;
    perform private.walk_in_pull_forward(v_entry.staff_id, v_entry.queue_day);
    perform private.walk_in_notify_next(v_entry.staff_id, v_entry.queue_day);
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry.id, p_as = 'client'), 'changed', true,
        'moved', v_moved, 'conflict', v_conflict, 'notify_event_id', v_event);
end;
$$;

-- «Позвать следующего»: calls the first waiting ticket of the master today.
create or replace function public.walk_in_call_next(p_staff_id uuid, p_actor uuid, p_as text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_staff public.staff;
    v_entry uuid;
begin
    if p_staff_id is null or p_actor is null or p_as not in ('reception', 'staff') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_staff from public.staff where id = p_staff_id;
    if not found then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    perform private.walk_in_assert_actor(v_staff.biz_id, v_staff.branch_id, p_staff_id, p_actor, p_as);
    perform 1 from public.staff where id = p_staff_id for update;
    select e.id into v_entry
      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
     where e.staff_id = p_staff_id and e.queue_day = private.walk_in_business_day(v_staff.biz_id) and e.status = 'waiting'
     order by b.start_at, e.joined_at, e.id
     limit 1;
    if v_entry is null then
        raise exception using errcode = 'P0001', message = 'WALK_IN_QUEUE_EMPTY';
    end if;
    return public.walk_in_command(v_entry, 'call', p_actor, p_as);
end;
$$;

-- Ends the active tickets of the master (shift closed or the day ended): waiting and called -> expired
-- (booking cancelled, «queue_closed»), serving -> done. Returns how many ended.
create or replace function public.walk_in_close_staff_day(p_staff_id uuid, p_actor uuid, p_as text, p_reason text)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_staff public.staff;
    r record;
    v_count integer := 0;
begin
    if p_staff_id is null or p_actor is null or p_as not in ('reception', 'staff') or p_reason not in ('shift_closed', 'day_ended') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_staff from public.staff where id = p_staff_id;
    if not found then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    perform private.walk_in_assert_actor(v_staff.biz_id, v_staff.branch_id, p_staff_id, p_actor, p_as);
    perform 1 from public.staff where id = p_staff_id for update;
    for r in select e.id, e.status, e.booking_id from public.walk_in_queue_entries e
              where e.staff_id = p_staff_id and e.status in ('waiting', 'called', 'serving') order by e.joined_at for update
    loop
        perform 1 from public.bookings where id = r.booking_id for update;
        perform private.walk_in_close(r.id, case when r.status = 'serving' then 'done' else 'expired' end, p_reason);
        v_count := v_count + 1;
    end loop;
    return v_count;
end;
$$;

-- The cron safety net (pg_cron every 5 minutes): tickets of a past business day (day_ended), of a master
-- whose shift of the ticket's day is closed (shift_closed) or who is no longer active (staff_inactive, removed),
-- and waiting/called tickets 30 minutes after the planned end of their booking (stale). A serving ticket
-- ends as done. Masters locked by a command right now are skipped until the next run.
create or replace function public.walk_in_expire_due(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_staff uuid;
    r record;
    v_count integer := 0;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_LIMIT';
    end if;
    for v_staff in
        select distinct e.staff_id from public.walk_in_queue_entries e where e.status in ('waiting', 'called', 'serving')
    loop
        exit when v_count >= p_limit;
        perform 1 from public.staff where id = v_staff for update skip locked;
        continue when not found;
        for r in
            select e.id, e.status, e.booking_id,
                   case when st.is_active is not true then 'staff_inactive'
                        when e.queue_day < private.walk_in_business_day(e.biz_id) then 'day_ended'
                        when exists (select 1 from public.staff_shifts sh where sh.staff_id = e.staff_id and sh.shift_date = e.queue_day
                                       and sh.status = 'closed' and sh.closed_at >= e.joined_at) then 'shift_closed'
                        when e.status in ('waiting', 'called') and b.end_at < now() - interval '30 minutes' then 'stale' end as reason
              from public.walk_in_queue_entries e
              join public.bookings b on b.id = e.booking_id
              join public.staff st on st.id = e.staff_id
             where e.staff_id = v_staff and e.status in ('waiting', 'called', 'serving')
             order by e.joined_at
        loop
            continue when r.reason is null or v_count >= p_limit;
            perform 1 from public.walk_in_queue_entries where id = r.id for update;
            perform 1 from public.bookings where id = r.booking_id for update;
            perform private.walk_in_close(r.id,
                case when r.status = 'serving' then 'done' when r.reason = 'staff_inactive' then 'removed' else 'expired' end, r.reason);
            v_count := v_count + 1;
        end loop;
    end loop;
    return v_count;
end;
$$;

-- The queue screen of the reception (p_as reception: every master of the branch who works there today or
-- has tickets in it, p_staff narrows) or of the master (p_as staff, own queue). Business view of tickets.
create or replace function public.walk_in_staff_queue(p_biz uuid, p_branch uuid, p_staff uuid, p_actor uuid, p_as text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_biz public.businesses;
    v_day date;
    v_branch uuid := p_branch;
begin
    if p_biz is null or p_actor is null or p_as not in ('reception', 'staff') or (p_as = 'staff' and p_staff is null)
        or (p_as = 'reception' and p_branch is null) then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if p_as = 'staff' then
        select st.branch_id into v_branch from public.staff st where st.id = p_staff and st.biz_id = p_biz;
    elsif not exists (select 1 from public.branches br where br.id = p_branch and br.biz_id = p_biz) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    perform private.walk_in_assert_actor(p_biz, v_branch, p_staff, p_actor, p_as);
    select * into v_biz from public.businesses where id = p_biz;
    v_day := private.walk_in_business_day(p_biz);
    return jsonb_build_object(
        'queue_day', v_day,
        'settings', jsonb_build_object('mode', v_biz.walk_in_queue_mode, 'max_waiting', v_biz.walk_in_max_waiting,
            'max_wait_min', v_biz.walk_in_max_wait_min, 'call_timeout_min', v_biz.walk_in_call_timeout_min,
            'join_radius_m', v_biz.walk_in_join_radius_m, 'requires_shift', v_biz.walk_in_requires_shift),
        'staff', coalesce((
            select jsonb_agg(jsonb_build_object(
                'staff_id', st.id, 'name', st.full_name,
                'working_today', d.branch_id is not null,
                'shift', (select sh.status from public.staff_shifts sh where sh.staff_id = st.id and sh.shift_date = v_day),
                'entries', coalesce((
                    select jsonb_agg(private.walk_in_entry_view(e.id, false) order by (e.status = 'waiting'), b.start_at, e.joined_at, e.id)
                      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
                     where e.staff_id = st.id and e.queue_day = v_day and e.status in ('waiting', 'called', 'serving')
                       and (p_as = 'staff' or e.branch_id = p_branch)), '[]'::jsonb))
                order by st.full_name, st.id)
              from public.staff st
              left join lateral (select x.branch_id from public.resolve_staff_day(st.id, v_day) x
                                  where p_as = 'staff' or x.branch_id = p_branch limit 1) d on true
             where st.biz_id = p_biz and st.is_active is true
               and (p_staff is null or st.id = p_staff)
               and (p_as = 'staff' or d.branch_id is not null
                    or exists (select 1 from public.walk_in_queue_entries e where e.staff_id = st.id and e.queue_day = v_day
                                 and e.branch_id = p_branch and e.status in ('waiting', 'called', 'serving')))), '[]'::jsonb));
end;
$$;

-- The client's tickets: active ones and those that ended in the last 30 minutes (the screen says why).
create or replace function public.walk_in_client_entries(p_client uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(jsonb_agg(private.walk_in_entry_view(e.id, true) order by e.joined_at desc), '[]'::jsonb)
      from public.walk_in_queue_entries e
     where p_client is not null and e.client_id = p_client
       and (e.status in ('waiting', 'called', 'serving') or e.closed_at > now() - interval '30 minutes');
$$;

-- A walk-in booking changed outside the queue (calendar, reception «Пришёл», attendance): its ticket follows.
-- cancelled -> removed (booking_cancelled), no_show -> skipped, paid -> done. «queue_closed» to the account
-- unless the account cancelled itself. No pull-forward here: the next queue command recomputes.
create or replace function private.walk_in_booking_status_changed()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_entry public.walk_in_queue_entries;
begin
    update public.walk_in_queue_entries
       set status = case new.status when 'cancelled' then 'removed' when 'no_show' then 'skipped' else 'done' end,
           close_reason = case new.status when 'cancelled' then 'booking_cancelled' when 'no_show' then 'no_show' end,
           closed_at = now()
     where booking_id = new.id and status in ('waiting', 'called', 'serving')
     returning * into v_entry;
    if found and new.status in ('cancelled', 'no_show') and v_entry.client_id is not null
        and v_entry.client_id is distinct from auth.uid() then
        perform private.walk_in_enqueue(new.id, 'queue_closed');
    end if;
    return new;
end;
$$;
drop trigger if exists bookings_walk_in_status_changed on public.bookings;
create trigger bookings_walk_in_status_changed after update of status on public.bookings
    for each row when (new.source = 'walk_in' and old.status is distinct from new.status
                       and new.status in ('cancelled', 'no_show', 'paid'))
    execute function private.walk_in_booking_status_changed();

revoke all on function private.walk_in_entry_matches_booking(),
    private.walk_in_business_tz(uuid),
    private.walk_in_business_day(uuid),
    private.walk_in_earliest_fit(uuid, uuid, date, timestamptz, integer, uuid),
    private.walk_in_assert_actor(uuid, uuid, uuid, uuid, text),
    private.walk_in_services(uuid, uuid, uuid[]),
    private.walk_in_evaluate(uuid, uuid, uuid, jsonb, text, date),
    private.walk_in_pick(uuid, jsonb),
    private.walk_in_client_refusal(uuid, uuid, date),
    private.walk_in_entry_view(uuid, boolean),
    private.walk_in_enqueue(uuid, text),
    private.walk_in_pull_forward(uuid, date),
    private.walk_in_notify_next(uuid, date),
    private.walk_in_close(uuid, text, text),
    private.walk_in_booking_status_changed()
    from public, anon, authenticated, service_role;
revoke all on function public.walk_in_preview(uuid, uuid, uuid, uuid[], uuid, text),
    public.walk_in_join(uuid, jsonb, uuid, text),
    public.walk_in_command(uuid, text, uuid, text),
    public.walk_in_call_next(uuid, uuid, text),
    public.walk_in_close_staff_day(uuid, uuid, text, text),
    public.walk_in_expire_due(integer),
    public.walk_in_staff_queue(uuid, uuid, uuid, uuid, text),
    public.walk_in_client_entries(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.walk_in_preview(uuid, uuid, uuid, uuid[], uuid, text),
    public.walk_in_join(uuid, jsonb, uuid, text),
    public.walk_in_command(uuid, text, uuid, text),
    public.walk_in_call_next(uuid, uuid, text),
    public.walk_in_close_staff_day(uuid, uuid, text, text),
    public.walk_in_expire_due(integer),
    public.walk_in_staff_queue(uuid, uuid, uuid, uuid, text),
    public.walk_in_client_entries(uuid)
    to service_role;

comment on function public.walk_in_preview(uuid, uuid, uuid, uuid[], uuid, text) is
    'Walk-in queue: can a ticket be taken now and when (master or «any master»); writes nothing. Service role only.';
comment on function public.walk_in_join(uuid, jsonb, uuid, text) is
    'Walk-in queue: takes a place (booking source walk_in in the earliest fit + ticket), idempotent by request id. Service role only.';
comment on function public.walk_in_command(uuid, text, uuid, text) is
    'Walk-in queue: call / start / done / skip / remove / leave of a ticket, then the queue is pulled forward. Service role only.';
comment on function public.walk_in_call_next(uuid, uuid, text) is
    'Walk-in queue: «Позвать следующего» of a master. Service role only.';
comment on function public.walk_in_close_staff_day(uuid, uuid, text, text) is
    'Walk-in queue: ends the active tickets of a master (shift closed, day ended). Service role only.';
comment on function public.walk_in_expire_due(integer) is
    'Walk-in queue: cron safety net for tickets of a past day, a closed shift, an inactive master or long past their time.';
comment on function public.walk_in_staff_queue(uuid, uuid, uuid, uuid, text) is
    'Walk-in queue: the reception (branch) or master screen of today. Service role only.';
comment on function public.walk_in_client_entries(uuid) is
    'Walk-in queue: the client''s active tickets and those ended in the last 30 minutes, without other clients. Service role only.';

-- cron.schedule updates a job with the same name, so re-running is idempotent.
do $$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.schedule('kezek_walk_in_expire', '*/5 * * * *', 'select public.walk_in_expire_due(200);');
    end if;
end;
$$;

commit;
