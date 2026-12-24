-- The live queue and bookings by time, part 2 of 2: a place stands at its real time (docs/WALK_IN_QUEUE.md, «Очередь и запись вместе»).
--
-- What was wrong, each reproduced on a local base on 24 December 2026:
--   * a booking ahead was cancelled, moved or marked «Не пришёл», or a client left the queue from «Мои записи»: the people waiting
--     behind stayed at their later time;
--   * a visit over the time of a client who did not come was written as «Отменено»;
--   * a forgotten «Готово» left two people «у мастера» and froze the rest; a late master was not visible to anybody;
--   * «Вы следующий» went after any press, even an hour and a half ahead, and never to a person who waits alone;
--   * a person taken for absent could not come back; a second tap on «Позвать следующего» called one more person;
--   * nobody asked the phone of a client who joins; a master could not stay out of the queue.
--
-- The rules now:
-- 1. A booked time is a promise: the queue never moves an ordinary booking. A place in the queue is an estimate, so it stands where the
--    visit will really happen, earlier or later: private.walk_in_replan(master, day) plans the active tickets anew after every command,
--    after every change of a booking of that master (constraint trigger bookings_walk_in_follow, at the end of the same transaction, so
--    freed time goes to the people who wait before it is offered online) and every five minutes (walk_in_expire_due).
--    Order: the time of joining. One person at a time: «Начать» finishes the visit before.
-- 2. A delay does not throw a person behind the next booking at once: a place that slides may give up to a third of its length, at most
--    ten minutes, to the booking after it. A visit that no longer fits today keeps its ticket with fits_today = false.
-- 3. «Позвать» and «Начать» always bring the person to now. When somebody holds that time the visit is off_calendar (20261231680000)
--    and the answer names the booking in the way, with its status: a client who has come and waits is named too. When that booking
--    becomes «Не пришёл» the visit returns to the calendar. «Пришёл» never gives the booked time away: only «Начать» for the next
--    person ends a visit marked «Выполнено», and only when at least half of its time has passed.
-- 4. «Готово» never cancels a visit. While «Финансы» are off it is also «Выполнено», by the command of the button «Пришёл». A visit whose
--    sum is in the shift already ends as «Готово», whatever closed the ticket. The clock alone ends no visit: the person may still be in
--    the chair. An hour after the planned end the ticket is closed as forgotten.
-- 5. walk_in_command knows «return»: back to the queue within an hour after «Не подошёл», to the same place.
-- 6. walk_in_call_next(…, p_finish, p_expected): «Готово, следующий» in one press. Both are tickets the screen shows: whose visit ends and
--    who is next. A repeated press, or a screen that is behind, finishes nobody it did not name, calls nobody twice, and calls nobody at
--    all while somebody it did not name is called or with the master.
-- 7. walk_in_join asks an account without a number for client_phone, as create_confirmed_booking does (20261231670000).
-- 8. staff.walk_in_enabled = false: the master takes nobody from the queue.
-- 9. «Отменить» on a place of the queue leaves the queue, also when its time has come (cancel_booking, cancel_booking_by_client).
-- 10. The answers say more: people ahead by booking, a delay, the first online time, the client's own booking later today;
--     the list of bookings names the visits of the queue; and whether «подходите» reaches the client at all: before, neither the client
--     without the app and Telegram nor the salon knew that nobody would write.
--     staff_day_ahead: who waits and who is booked today, told before the shift is closed.
-- 11. A request for a review follows a visit that ended earlier than planned (booking_notification_enqueue_trigger); without that
--     every «Готово» after «Выполнено» lost it.
--
-- ORDER: after 20261231680000, before the site, and the site right after it. Run again later, it is followed by 20261231740000, which has newer
-- bodies of some of these functions. The old site keeps working: every command and answer has the
-- keys it had («released» is always false now), and walk_in_call_next with three arguments is this one with its defaults. One exception
-- until the new site is up: it does not know WALK_IN_PHONE_REQUIRED and WALK_IN_PHONE_INVALID, so a client without a number who joins gets
-- a general error instead of the question.
--
-- Rollback (the site first): drop trigger bookings_walk_in_follow on public.bookings and function private.walk_in_follow_booking(); drop
--   function public.walk_in_call_next(uuid, uuid, text, uuid, uuid); run the previous bodies of the functions below, each from the last
--   migration that had it:
--     20261213090000  walk_in_close, walk_in_booking_status_changed, walk_in_notify_next, walk_in_entry_view, walk_in_staff_queue;
--     20261213090100  booking_notification_enqueue_trigger;
--     20261214090000  walk_in_command, walk_in_call_next, walk_in_expire_due, walk_in_preview, walk_in_pull_forward, walk_in_earliest_fit;
--     20261231170000  cancel_booking;                 20261231250000  walk_in_evaluate;
--     20261231290000  walk_in_join;                   20261231320000  desk_command;
--     20261231400000  cancel_booking_by_client;       20261231660000  dashboard_bookings_page;
--   then drop the functions public.staff_day_ahead(uuid), private.walk_in_windows, walk_in_fit, walk_in_room, walk_in_day_end, walk_in_delay, walk_in_conflict,
--   walk_in_finish, walk_in_attended, walk_in_replan, walk_in_left_by_client, walk_in_told_by; revoke select (walk_in_queue_mode) on public.businesses from
--   anon, authenticated. The four columns and 20261231680000 may stay: the previous functions do not write them. Run through on a local
--   base on 24 December 2026 with people waiting and one in the chair: the previous functions go on with those tickets.

begin;

set local lock_timeout = '5s';

alter table public.walk_in_queue_entries
    add column if not exists duration_min smallint check (duration_min is null or duration_min between 1 and 1440),
    add column if not exists ready_since timestamptz,
    add column if not exists fits_today boolean not null default true;
comment on column public.walk_in_queue_entries.duration_min is 'How long the visit was planned when the ticket was made; the booking of a place that slides may be shorter.';
comment on column public.walk_in_queue_entries.ready_since is 'Since when the place of a waiting ticket is «now»: the master runs late from here on. Null while its time is ahead.';
comment on column public.walk_in_queue_entries.fits_today is 'False: the visit no longer fits before the end of the working day; its booking stands after closing, off the calendar.';

alter table public.staff add column if not exists walk_in_enabled boolean not null default true;
comment on column public.staff.walk_in_enabled is '«Принимает живую очередь»: false keeps the master out of the walk-in queue, for clients and for the desk.';

-- Whether clients may queue is on the salon's public page anyway: the page asks for the state of the queue only where there is one.
grant select (walk_in_queue_mode) on public.businesses to anon, authenticated;

-- ---- The free time of a master ----

-- The free time of a master on a day from p_from on: the working day without breaks, bookings and live holds. p_exclude: bookings that
-- do not count (the tickets that are being planned).
create or replace function private.walk_in_windows(p_staff uuid, p_day date, p_from timestamptz, p_exclude uuid[] default '{}'::uuid[])
returns tstzmultirange
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_day record;
    v_tz text;
    v_work tstzmultirange;
    v_busy tstzmultirange;
begin
    if p_staff is null or p_day is null or p_from is null or not isfinite(p_from) then return '{}'::tstzmultirange; end if;
    select * into v_day from public.resolve_staff_day(p_staff, p_day) limit 1;
    if not found then return '{}'::tstzmultirange; end if;
    -- The zone the working day is written in (the branch's on a transfer), else the business zone.
    v_tz := coalesce(nullif(btrim(v_day.tz), ''), (select private.walk_in_business_tz(s.biz_id) from public.staff s where s.id = p_staff));
    select range_agg(tstzrange(greatest(w.a, p_from), w.z, '[)')) into v_work
      from (select ((p_day + (i->>'start')::time) at time zone v_tz) as a, ((p_day + (i->>'end')::time) at time zone v_tz) as z
              from jsonb_array_elements(coalesce(v_day.intervals, '[]'::jsonb)) i) w
     where w.z > greatest(w.a, p_from);
    if v_work is null then return '{}'::tstzmultirange; end if;
    select range_agg(tstzrange(x.a, x.z, '[)')) into v_busy
      from (select ((p_day + (i->>'start')::time) at time zone v_tz) as a, ((p_day + (i->>'end')::time) at time zone v_tz) as z
              from jsonb_array_elements(coalesce(v_day.breaks, '[]'::jsonb)) i
            union all
            select b.start_at, b.end_at
              from public.bookings b
             where b.staff_id = p_staff and not (b.id = any(coalesce(p_exclude, '{}'::uuid[])))
               and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
               and b.end_at > p_from and b.start_at < ((p_day + 1)::timestamp at time zone v_tz)) x
     where x.z > x.a;
    return v_work - coalesce(v_busy, '{}'::tstzmultirange);
end;
$$;

-- The first whole minute from p_from on with p_minutes free in one piece, or null.
create or replace function private.walk_in_fit(p_windows tstzmultirange, p_from timestamptz, p_minutes integer)
returns timestamptz
language sql
stable
set search_path = pg_catalog
as $$
    select min(x.a) from (select date_trunc('minute', greatest(lower(w), p_from) + interval '59.999999 seconds') as a, upper(w) as z from unnest(p_windows) w) x
     where x.z - x.a >= make_interval(mins => p_minutes);
$$;

-- How long the master is free from this very moment, or null when they are not.
create or replace function private.walk_in_room(p_windows tstzmultirange, p_at timestamptz)
returns interval
language sql
immutable
set search_path = pg_catalog
as $$
    select upper(w) - p_at from unnest(p_windows) w where w @> p_at limit 1;
$$;

create or replace function private.walk_in_day_end(p_staff uuid, p_day date)
returns timestamptz
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select max((p_day + (i->>'end')::time) at time zone coalesce(nullif(btrim(d.tz), ''),
               (select private.walk_in_business_tz(s.biz_id) from public.staff s where s.id = p_staff)))
      from public.resolve_staff_day(p_staff, p_day) d cross join lateral jsonb_array_elements(coalesce(d.intervals, '[]'::jsonb)) i;
$$;

-- By how many minutes the queue of a master runs late: since the planned end of the visit that is going on, else since the time of the
-- first person who waits. Somebody who was called is on the way: no delay.
create or replace function private.walk_in_delay(p_staff uuid, p_day date)
returns integer
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select greatest(0, floor(extract(epoch from now() - coalesce(
        (select max(b.end_at) from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
          where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'serving'),
        case when not exists (select 1 from public.walk_in_queue_entries e where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'called')
             then (select min(e.ready_since) from public.walk_in_queue_entries e
                    where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'waiting') end,
        now())) / 60))::integer;
$$;

-- The ordinary booking a visit of the queue goes on over: first the client whose time it is now (did they come?), then the next one.
-- «paid»: they have come and it is still their time. A visit of the queue that is over is in nobody's way. The name of a client of
-- another branch (the master moved there for the day) is not said here.
create or replace function private.walk_in_conflict(p_booking_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select jsonb_build_object('booking_id', b.id, 'start_at', b.start_at, 'end_at', b.end_at, 'status', b.status,
               'walk_in', b.source is not distinct from 'walk_in',
               'kind', case when b.start_at <= now() then 'current' else 'upcoming' end,
               'client_name', case when b.branch_id is not distinct from q.branch_id
                                   then coalesce(b.client_name, (select p.full_name from public.profiles p where p.id = b.client_id)) end)
      from public.bookings q
      join public.bookings b on b.staff_id = q.staff_id and b.id <> q.id
       and (b.status = 'confirmed' or (b.status = 'paid' and b.start_at <= now() and b.end_at > now()))
       and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(q.start_at, q.end_at, '[)')
     where q.id = p_booking_id and q.off_calendar
       and not exists (select 1 from public.walk_in_queue_entries e where e.booking_id = b.id and e.status = 'done')
     order by b.start_at, b.id
     limit 1;
$$;

-- ---- The end of a visit ----

-- 20261213090000, and now: a visit whose sum is in the shift already took place. Whatever closed the ticket («Не подошёл», «Убрать», the client,
-- the cron), it ends as «Готово» and its booking is not cancelled: the shift would keep the money of a visit that is not there.
create or replace function private.walk_in_close(p_entry_id uuid, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_entry public.walk_in_queue_entries;
    v_counted boolean := exists (select 1 from public.walk_in_queue_entries e join public.staff_shift_items i on i.booking_id = e.booking_id where e.id = p_entry_id);
begin
    update public.walk_in_queue_entries
       set status = case when v_counted then 'done' else p_status end, close_reason = case when p_status = 'done' or not v_counted then p_reason end, closed_at = now()
     where id = p_entry_id and status in ('waiting', 'called', 'serving')
     returning * into v_entry;
    if not found or v_entry.status = 'done' then return; end if;
    update public.bookings set status = case when p_status = 'skipped' then 'no_show'::public.booking_status else 'cancelled'::public.booking_status end
     where id = v_entry.booking_id and status = 'confirmed';
    if p_status <> 'left' and v_entry.client_id is not null then
        perform private.walk_in_enqueue(v_entry.booking_id, 'queue_closed');
    end if;
end;
$$;

-- «Готово»: the visit took the time from its start to now, and not more than was planned (as a booking by time does). A ticket that was only called sat down when it
-- was called. The time may cross a booking of somebody who did not come: the visit stays, off the calendar.
create or replace function private.walk_in_finish(p_entry_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_entry public.walk_in_queue_entries;
    v_booking public.bookings;
    v_start timestamptz;
    v_end timestamptz;
begin
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id and status in ('called', 'serving') for update;
    if not found then return; end if;
    select * into v_booking from public.bookings where id = v_entry.booking_id for update;
    if v_booking.status in ('confirmed', 'paid') then
        v_start := case when v_entry.status = 'called' then date_trunc('minute', v_entry.called_at) else v_booking.start_at end;
        v_end := greatest(least(v_booking.end_at, date_trunc('minute', now())), v_start + interval '1 minute');
        if (v_start, v_end) is distinct from (v_booking.start_at, v_booking.end_at) then
            begin
                update public.bookings set start_at = v_start, end_at = v_end where id = v_booking.id;
            exception when raise_exception or exclusion_violation then
                update public.bookings set start_at = v_start, end_at = v_end, off_calendar = true where id = v_booking.id;
            end;
        end if;
    end if;
    perform private.walk_in_close(v_entry.id, 'done', null);
end;
$$;

-- While «Финансы» are off nothing else would finish the visit: «Готово» is «Пришёл» too, with everything that command does (packages,
-- promotions, the request for a review). It is never a reason to refuse «Готово»: what cannot be marked stays «Подтверждено».
create or replace function private.walk_in_attended(p_entry_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v record;
begin
    select b.id, b.biz_id, b.status into v
      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id where e.id = p_entry_id and e.status = 'done';
    if not found or v.status <> 'confirmed' or p_actor is null or private.business_section_on(v.biz_id, 'finance') then return; end if;
    perform public.mark_booking_attendance_command(v.id, v.biz_id, p_actor, true);
exception when others then
    raise warning 'walk_in_attended %: % %', p_entry_id, sqlstate, sqlerrm;
end;
$$;

-- ---- The plan ----

-- Puts every active ticket of a master where its visit will really happen. The caller holds the staff row (the lock of every booking
-- command). Returns how many bookings moved.
create or replace function private.walk_in_replan(p_staff uuid, p_day date)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_guard text := coalesce(current_setting('kezek.queue_replan', true), '');
    v_now timestamptz := date_trunc('minute', now());
    v_clock timestamptz := v_now;
    v_serving record;
    v_branch uuid;
    v_day_end timestamptz;
    v_tickets uuid[];
    v_free tstzmultirange;
    v_windows tstzmultirange;
    r record;
    v_minutes integer;
    v_len interval;
    v_least interval;
    v_room interval;
    v_fit timestamptz;
    v_at timestamptz;
    v_start timestamptz;
    v_end timestamptz;
    v_off boolean;
    v_fits boolean;
    v_ready timestamptz;
    v_back timestamptz;
    v_ids uuid[] := '{}';
    v_starts timestamptz[] := '{}';
    v_ends timestamptz[] := '{}';
    v_offs boolean[] := '{}';
begin
    if p_staff is null or p_day is null or not exists (select 1 from public.walk_in_queue_entries e
        where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving')) then
        return 0;
    end if;
    -- The updates below do not ask for another plan (bookings_walk_in_follow).
    perform set_config('kezek.queue_replan', '1', true);

    -- One person at a time: the last one started is the visit that goes on, and whoever started it says that the one before is over. The
    -- clock alone ends no visit, marked «Выполнено» or not: the person may still be in the chair.
    for r in select x.id from (select e.id, row_number() over (order by e.serving_at desc nulls last, e.id) as n
                                 from public.walk_in_queue_entries e
                                where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'serving') x
              where x.n > 1
    loop
        perform private.walk_in_finish(r.id);
        perform private.walk_in_attended(r.id, nullif(current_setting('kezek.booking_actor', true), '')::uuid);
    end loop;

    select array_agg(e.booking_id) into v_tickets from public.walk_in_queue_entries e
     where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving');
    select b.id, b.start_at, b.end_at, b.off_calendar, b.branch_id,
           coalesce(e.duration_min, extract(epoch from b.end_at - b.start_at) / 60)::integer as minutes
      into v_serving
      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
     where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'serving';

    v_branch := private.walk_in_staff_branch(p_staff, p_day);
    v_day_end := private.walk_in_day_end(p_staff, p_day);
    v_free := private.walk_in_windows(p_staff, p_day, least(v_now, coalesce(v_serving.start_at, v_now)), coalesce(v_tickets, '{}'::uuid[]));

    if v_serving.id is not null then
        if v_serving.off_calendar and v_serving.branch_id = v_branch then
            v_len := make_interval(mins => v_serving.minutes);
            v_room := private.walk_in_room(v_free, v_serving.start_at);
            if v_room >= v_len - make_interval(mins => least(10, v_serving.minutes / 3)) then
                v_back := v_serving.start_at + least(v_len, v_room);
            end if;
        end if;
        v_clock := greatest(v_now, date_trunc('minute', coalesce(v_back, v_serving.end_at) + interval '59.999999 seconds'));
    end if;

    for r in select e.id as entry_id, e.status, e.joined_at, e.ready_since, e.fits_today, b.id, b.branch_id, b.start_at, b.end_at, b.off_calendar,
                    coalesce(e.duration_min, extract(epoch from b.end_at - b.start_at) / 60)::integer as minutes
               from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
              where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('called', 'waiting') and b.status = 'confirmed'
              order by (e.status = 'waiting'), case when e.status = 'called' then e.called_at end, e.joined_at, e.id
    loop
        v_minutes := greatest(r.minutes, 1);
        v_len := make_interval(mins => v_minutes);
        v_least := v_len - make_interval(mins => least(10, v_minutes / 3));
        v_windows := case when r.branch_id = v_branch then v_free else '{}'::tstzmultirange end;
        v_fit := private.walk_in_fit(v_windows, v_clock, v_minutes);
        v_off := false;
        v_fits := true;
        if r.status = 'called' then
            v_room := private.walk_in_room(v_windows, v_clock);
            if v_fit <= v_clock + interval '15 minutes' then
                -- Now, or right after the visit that is about to end.
                v_start := v_fit;
                v_end := v_fit + v_len;
            elsif v_room >= v_least then
                v_start := v_clock;
                v_end := v_clock + least(v_len, v_room);
            else
                v_start := v_clock;
                v_end := v_clock + v_len;
                v_off := true;
            end if;
            v_clock := v_end;
        else
            -- Where the place stands already, or now when its time has come: a delay may squeeze it there, never a gap it did not have.
            v_at := greatest(r.start_at, v_clock);
            v_room := case when r.fits_today and (v_fit is null or v_fit > v_at) then private.walk_in_room(v_windows, v_at) end;
            if v_room >= v_least then
                v_start := v_at;
                v_end := v_at + least(v_len, v_room);
                v_clock := v_end;
            elsif v_fit is not null then
                v_start := v_fit;
                v_end := v_fit + v_len;
                v_clock := v_end;
            else
                -- Not today: after closing, off the calendar, and nobody behind waits for it.
                v_fits := false;
                v_off := true;
                v_start := greatest(v_clock, coalesce(v_day_end, v_clock));
                v_end := v_start + v_len;
            end if;
            v_ready := case when v_fits and v_start <= now()
                            then coalesce(r.ready_since, case when r.start_at <= now() then greatest(r.start_at, r.joined_at) else now() end) end;
            if (v_ready, v_fits) is distinct from (r.ready_since, r.fits_today) then
                update public.walk_in_queue_entries set ready_since = v_ready, fits_today = v_fits where id = r.entry_id;
            end if;
        end if;
        if (v_start, v_end, v_off) is distinct from (r.start_at, r.end_at, r.off_calendar) then
            v_ids := v_ids || r.id;
            v_starts := v_starts || v_start;
            v_ends := v_ends || v_end;
            v_offs := v_offs || v_off;
        end if;
    end loop;

    -- Everything that moves leaves the calendar first, so no order of the moves meets no_overlap on the way.
    if cardinality(v_ids) > 0 then
        update public.bookings set off_calendar = true where id = any(v_ids) and not off_calendar;
    end if;
    if v_back is not null then
        begin
            update public.bookings set end_at = v_back, off_calendar = false where id = v_serving.id;
        exception when raise_exception or exclusion_violation then
            null;
        end;
    end if;
    for i in 1 .. cardinality(v_ids) loop
        begin
            update public.bookings set start_at = v_starts[i], end_at = v_ends[i], off_calendar = v_offs[i] where id = v_ids[i];
        exception when raise_exception or exclusion_violation then
            -- The calendar knows a reason the plan does not (a closed branch): the place stays, the calendar does not hold it.
            update public.bookings set start_at = v_starts[i], end_at = v_ends[i], off_calendar = true where id = v_ids[i];
        end;
    end loop;
    perform set_config('kezek.queue_replan', v_guard, true);
    return cardinality(v_ids);
end;
$$;

-- «Вы следующий», once a ticket: to the first person who waits and still fits today, a quarter of an hour before their time. Whoever
-- has just joined knows it.
create or replace function private.walk_in_notify_next(p_staff uuid, p_day date)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v record;
begin
    select e.booking_id, e.client_id, e.joined_at, b.start_at into v
      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
     where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'waiting' and e.fits_today
     order by e.joined_at, e.id
     limit 1;
    if v.client_id is not null and v.start_at <= now() + interval '15 minutes' and v.joined_at <= now() - interval '5 minutes' then
        perform private.walk_in_enqueue(v.booking_id, 'queue_next');
    end if;
end;
$$;

-- ---- What happens to bookings ----

-- 20261213090100, and now: the request for a review follows a visit that is «Выполнено» and ends earlier than planned.
create or replace function public.booking_notification_enqueue_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_type text;
    v_follow text[] := '{}';
begin
    if tg_op = 'UPDATE' and new.notification_revision = old.notification_revision then return new; end if;
    v_type := case new.status::text when 'hold' then 'hold' when 'pending_hold' then 'hold' when 'confirmed' then 'confirm' when 'cancelled' then 'cancel' end;
    if tg_op = 'UPDATE' then
        -- A visit that took place is still the same visit after «Готово» or «Начать» for the next person cut its end.
        if old.status = 'paid' and new.status = 'paid' then v_follow := array['review_request', 'review_reminder']; end if;
        -- A walk-in booking moves with its queue, and a move must not make a queue message obsolete; walk_in_queue_skip_reason() still
        -- judges them.
        if new.source = 'walk_in' then v_follow := v_follow || array['queue_joined', 'queue_next', 'queue_called', 'queue_closed']; end if;
        if cardinality(v_follow) > 0 then
            update public.booking_notification_outbox o set booking_revision = new.notification_revision
             where o.booking_id = new.id and o.booking_revision = old.notification_revision and o.event_type = any(v_follow)
               and o.status in ('pending', 'processing')
               and not exists (select 1 from public.booking_notification_outbox x
                                where x.booking_id = new.id and x.booking_revision = new.notification_revision
                                  and x.event_type = o.event_type);
        end if;
    end if;
    -- The messages of a walk-in booking are the queue events (20261213090000).
    if new.source = 'walk_in' and v_type in ('confirm', 'cancel') then return new; end if;
    if v_type is not null then perform public.enqueue_booking_notification(new.id, v_type); end if;
    return new;
end;
$$;

create or replace function private.walk_in_booking_status_changed()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_entry public.walk_in_queue_entries;
begin
    if new.status = 'paid' and not private.business_section_on(new.biz_id, 'finance') then
        -- «Пришёл» on the booking, not in the queue: the person sits down. The visit ends by «Готово» or by the next one.
        update public.walk_in_queue_entries set status = 'serving', serving_at = now(), ready_since = null, fits_today = true
         where booking_id = new.id and status in ('waiting', 'called');
        return new;
    end if;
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

-- A booking of a master with people waiting changed: they are planned anew at the end of the same transaction. A failure here never
-- breaks the change itself; the next run of walk_in_expire_due plans them. The wait for the master is shorter than deadlock_timeout:
-- this transaction holds its booking already, and a queue command that wants that booking must not be the one that is refused.
create or replace function private.walk_in_follow_booking()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '700ms'
as $$
declare
    r record;
begin
    for r in select e.staff_id, max(e.queue_day) as queue_day from public.walk_in_queue_entries e
              where e.staff_id in (old.staff_id, new.staff_id) and e.status in ('waiting', 'called', 'serving')
              group by e.staff_id order by e.staff_id
    loop
        begin
            perform 1 from public.staff where id = r.staff_id for update;
            perform private.walk_in_replan(r.staff_id, r.queue_day);
            perform private.walk_in_notify_next(r.staff_id, r.queue_day);
        exception when others then
            raise warning 'walk_in_follow_booking %: % %', r.staff_id, sqlstate, sqlerrm;
        end;
    end loop;
    return null;
end;
$$;

drop trigger if exists bookings_walk_in_follow on public.bookings;
create constraint trigger bookings_walk_in_follow after update of status, start_at, end_at, staff_id on public.bookings
    deferrable initially deferred for each row
    when (current_setting('kezek.queue_replan', true) is distinct from '1'
          and (old.status is distinct from new.status or old.start_at is distinct from new.start_at
               or old.end_at is distinct from new.end_at or old.staff_id is distinct from new.staff_id))
    execute function private.walk_in_follow_booking();

-- ---- What the screens read ----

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
    v_now timestamptz := date_trunc('minute', now());
    v_minutes integer;
    v_waiting integer;
    v_ahead integer;
    v_booked integer;
    v_from timestamptz;
    v_start timestamptz;
    v_reason text;
begin
    select * into v_biz from public.businesses where id = p_biz;
    select * into v_staff from public.staff where id = p_staff and biz_id = p_biz;
    if not found or v_staff.is_active is not true or v_staff.walk_in_enabled is not true
        or (p_as = 'client' and p_staff = any(private.online_hidden_staff(p_biz, null))) then
        v_reason := 'staff_unavailable';
    end if;
    if v_reason is null then
        select * into v_day from public.resolve_staff_day(p_staff, p_day) limit 1;
        if not found or v_day.branch_id is distinct from p_branch or jsonb_array_length(coalesce(v_day.intervals, '[]'::jsonb)) = 0 then
            v_reason := 'not_working_today';
        end if;
    end if;
    -- 20261231250000: while «Финансы» are off there are no shifts, so the rule is not asked; the setting itself stays.
    if v_reason is null and p_as = 'client' and v_biz.walk_in_requires_shift and private.business_section_on(p_biz, 'finance')
        and not exists (select 1 from public.staff_shifts sh where sh.staff_id = p_staff and sh.shift_date = p_day and sh.status = 'open') then
        v_reason := 'shift_not_open';
    end if;
    if v_reason is null and exists (select 1 from jsonb_array_elements(p_services) s
                                     where not public._staff_performs_service(p_staff, (s->>'service_id')::uuid, p_branch)) then
        v_reason := 'service_not_performed';
    end if;
    select count(*) filter (where e.status = 'waiting'), count(*) filter (where e.status = 'called' or (e.status = 'waiting' and e.fits_today))
      into v_waiting, v_ahead
      from public.walk_in_queue_entries e
     where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving');
    if v_reason is null and v_waiting >= v_biz.walk_in_max_waiting then
        v_reason := 'full';
    end if;
    if v_reason is null then
        select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(p_services) s;
        -- After everybody in the queue whose visit still fits today.
        select greatest(v_now, max(b.end_at)) into v_from
          from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
         where e.staff_id = p_staff and e.queue_day = p_day and e.fits_today and e.status in ('waiting', 'called', 'serving');
        v_start := private.walk_in_fit(private.walk_in_windows(p_staff, p_day, v_now), coalesce(v_from, v_now), v_minutes);
        if v_start is null then
            v_reason := 'no_time_today';
        elsif v_start > now() + make_interval(mins => v_biz.walk_in_max_wait_min) then
            v_reason := 'wait_too_long';
        end if;
        select count(*) into v_booked from public.bookings b
         where b.staff_id = p_staff and b.source is distinct from 'walk_in' and b.start_at >= v_now and b.start_at < v_start
           and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()));
    end if;
    return jsonb_build_object('staff_id', p_staff, 'available', v_reason is null, 'reason', v_reason,
        'eta_start', v_start, 'position', coalesce(v_ahead, 0) + 1, 'waiting_count', coalesce(v_waiting, 0),
        'booked_ahead', coalesce(v_booked, 0), 'delay_min', private.walk_in_delay(p_staff, p_day));
end;
$$;

-- How «Вы следующий» and «подходите» reach a client, the first of the two: the app (any install with notifications on), else a linked
-- Telegram that was not switched off. The messages themselves are planned by apps/web/src/lib/notifications/queueEventPlanner.ts with the
-- same rule. A guest of the desk has no account: nobody writes to them.
create or replace function private.walk_in_told_by(p_client uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select case when exists (select 1 from public.push_tokens t where t.user_id = p_client) then 'app'
                when exists (select 1 from public.profiles p where p.id = p_client and p.telegram_id is not null and p.telegram_verified
                               and coalesce(p.notify_telegram, true)) then 'telegram'
                else 'none' end;
$$;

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
    v_booked integer;
    v_tz text;
    v_services jsonb;
    v_view jsonb;
    v_told_by text;
begin
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id;
    if not found then return null; end if;
    select * into v_booking from public.bookings where id = v_entry.booking_id;
    if v_entry.status in ('waiting', 'called') then
        v_told_by := private.walk_in_told_by(v_entry.client_id);
        -- Called tickets are ahead of the waiting ones; inside each group the order of the call and of joining. Nobody waits for a
        -- visit that no longer fits today, so it is ahead of nobody who does.
        select count(*) into v_ahead
          from public.walk_in_queue_entries e
         where e.staff_id = v_entry.staff_id and e.queue_day = v_entry.queue_day and e.id <> v_entry.id
           and ((e.status = 'called' and (v_entry.status = 'waiting' or (e.called_at, e.id) < (v_entry.called_at, v_entry.id)))
                or (e.status = 'waiting' and v_entry.status = 'waiting' and (e.fits_today or not v_entry.fits_today)
                    and (e.joined_at, e.id) < (v_entry.joined_at, v_entry.id)));
    end if;
    if v_entry.status = 'waiting' and v_entry.fits_today then
        -- People with a booking who come before: the queue does not pass them.
        select count(*) into v_booked from public.bookings b
         where b.staff_id = v_entry.staff_id and b.source is distinct from 'walk_in'
           and b.start_at >= date_trunc('minute', now()) and b.start_at < v_booking.start_at
           and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()));
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name_ru', s.name_ru, 'name_ky', s.name_ky, 'name_en', s.name_en,
                                                 'duration_min', x.duration_min) order by x.ord), '[]'::jsonb)
      into v_services
      from (select bs.service_id, bs.duration_min, bs.order_index as ord from public.booking_services bs where bs.booking_id = v_booking.id
            union all
            select v_booking.service_id, coalesce(v_entry.duration_min, extract(epoch from v_booking.end_at - v_booking.start_at) / 60)::integer, 0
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
        'services', v_services)
        || jsonb_build_object(
        'booked_ahead', v_booked,
        'fits_today', v_entry.fits_today,
        'delay_min', case when v_entry.status = 'waiting' then private.walk_in_delay(v_entry.staff_id, v_entry.queue_day) end,
        'return_until', case when v_entry.status = 'skipped' and v_booking.status = 'no_show' and v_entry.closed_at > now() - interval '60 minutes'
                                  and v_entry.queue_day = private.walk_in_business_day(v_entry.biz_id) then v_entry.closed_at + interval '60 minutes' end);
    if p_client then
        return v_view || jsonb_build_object(
            'told_by', v_told_by,
            'business', (select jsonb_build_object('name', z.name, 'slug', z.slug, 'tz', private.walk_in_business_tz(z.id)) from public.businesses z where z.id = v_entry.biz_id),
            'branch', (select jsonb_build_object('name', br.name, 'address', br.address) from public.branches br where br.id = v_entry.branch_id),
            'staff', (select jsonb_build_object('id', st.id, 'name', st.full_name) from public.staff st where st.id = v_entry.staff_id));
    end if;
    v_tz := private.walk_in_business_tz(v_entry.biz_id);
    return v_view || jsonb_build_object(
        'origin', v_entry.origin, 'call_count', v_entry.call_count, 'client_id', v_entry.client_id,
        'booking_status', v_booking.status, 'off_calendar', v_booking.off_calendar,
        -- Whether, not how: the salon has to know when to call aloud, not where the client reads messages.
        'gets_messages', v_told_by <> 'none',
        'client_name', coalesce(v_booking.client_name, (select p.full_name from public.profiles p where p.id = v_entry.client_id)),
        'client_phone', coalesce(v_booking.client_phone, (select p.phone from public.profiles p where p.id = v_entry.client_id)),
        -- The same person is booked here later today: after this visit somebody should ask whether that booking still stands.
        'later_booking', case when v_entry.status in ('waiting', 'called', 'serving') then (
            select jsonb_build_object('id', b.id, 'start_at', b.start_at, 'staff_name', st.full_name)
              from public.bookings b left join public.staff st on st.id = b.staff_id
             where b.biz_id = v_entry.biz_id and b.source is distinct from 'walk_in' and b.status = 'confirmed' and b.for_other is not true
               and (b.client_id = v_entry.client_id or b.client_phone = coalesce(v_entry.client_phone_e164, v_booking.client_phone))
               and b.start_at > now() and (b.start_at at time zone v_tz)::date = v_entry.queue_day
             order by b.start_at limit 1) end);
end;
$$;

-- ---- Commands ----

create or replace function public.walk_in_command(p_entry_id uuid, p_action text, p_actor uuid, p_as text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_guard text := coalesce(current_setting('kezek.queue_replan', true), '');
    v_entry public.walk_in_queue_entries;
    v_booking public.bookings;
    v_now timestamptz := date_trunc('minute', now());
    v_was timestamptz;
    v_event uuid;
    v_done text;
    v_finished uuid[] := '{}';
    r record;
begin
    if p_entry_id is null or p_actor is null or p_action is null or p_as is null
        or p_action not in ('call', 'start', 'done', 'skip', 'remove', 'leave', 'return') or p_as not in ('reception', 'staff', 'client') then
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

    v_done := case p_action when 'call' then 'called' when 'start' then 'serving' when 'done' then 'done' when 'skip' then 'skipped'
                            when 'remove' then 'removed' when 'return' then 'waiting' else 'left' end;
    if v_entry.status = v_done then
        return jsonb_build_object('entry', private.walk_in_entry_view(v_entry.id, p_as = 'client'), 'changed', false, 'moved', false,
            'conflict', null, 'over_hours', false, 'notify_event_id', null, 'released', false, 'finished', '[]'::jsonb);
    end if;
    if not (case p_action
              when 'call' then v_entry.status = 'waiting'
              when 'start' then v_entry.status in ('waiting', 'called')
              when 'done' then v_entry.status in ('called', 'serving')
              when 'skip' then v_entry.status in ('waiting', 'called')
              when 'remove' then v_entry.status in ('waiting', 'called', 'serving')
              when 'return' then v_entry.status = 'skipped' and v_booking.status = 'no_show' and v_entry.closed_at > now() - interval '60 minutes'
                                 and v_entry.queue_day = private.walk_in_business_day(v_entry.biz_id)
              else v_entry.status in ('waiting', 'called') end)
       or (p_action in ('call', 'start') and v_booking.status <> 'confirmed') then
        raise exception using errcode = 'P0001', message = 'WALK_IN_INVALID_TRANSITION';
    end if;

    perform set_config('kezek.queue_replan', '1', true);
    v_was := v_booking.start_at;
    if p_action = 'call' then
        update public.walk_in_queue_entries
           set status = 'called', called_at = now(), call_count = least(call_count + 1, 100), ready_since = null, fits_today = true
         where id = v_entry.id;
        if v_entry.client_id is not null then
            v_event := private.walk_in_enqueue(v_booking.id, 'queue_called');
        end if;
    elsif p_action = 'start' then
        for r in select e.id from public.walk_in_queue_entries e
                  where e.staff_id = v_entry.staff_id and e.status = 'serving' and e.id <> v_entry.id order by e.serving_at, e.id
        loop
            perform private.walk_in_finish(r.id);
            perform private.walk_in_attended(r.id, p_actor);
            v_finished := v_finished || r.id;
        end loop;
        -- A visit by time that has come is over as well, when at least half of it has passed. Earlier its client is more likely waiting for
        -- the master, and the time stays theirs.
        update public.bookings x set end_at = v_now
         where x.staff_id = v_entry.staff_id and x.id <> v_booking.id and x.status = 'paid'
           and x.end_at > v_now and v_now - x.start_at >= (x.end_at - x.start_at) / 2;
        update public.walk_in_queue_entries set status = 'serving', serving_at = now(), ready_since = null, fits_today = true where id = v_entry.id;
        -- The visit begins now, over whatever is there; the plan below puts it on the calendar when the time is free.
        update public.bookings
           set start_at = v_now, off_calendar = true,
               end_at = v_now + coalesce(make_interval(mins => v_entry.duration_min), v_booking.end_at - v_booking.start_at)
         where id = v_booking.id;
    elsif p_action = 'done' then
        perform private.walk_in_finish(v_entry.id);
        perform private.walk_in_attended(v_entry.id, p_actor);
        v_finished := v_finished || v_entry.id;
    elsif p_action = 'return' then
        -- Taken for absent, and here after all: the same ticket, in the order it had.
        update public.bookings
           set status = 'confirmed', start_at = v_now, off_calendar = true,
               end_at = v_now + coalesce(make_interval(mins => v_entry.duration_min), v_booking.end_at - v_booking.start_at)
         where id = v_booking.id;
        begin
            update public.walk_in_queue_entries
               set status = 'waiting', called_at = null, serving_at = null, closed_at = null, close_reason = null, ready_since = null, fits_today = true
             where id = v_entry.id;
        exception when unique_violation then
            raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
        end;
    else
        perform private.walk_in_close(v_entry.id, v_done,
            case p_action when 'skip' then 'no_show' when 'remove' then 'removed' else 'client_left' end);
    end if;
    perform private.walk_in_replan(v_entry.staff_id, v_entry.queue_day);
    perform private.walk_in_notify_next(v_entry.staff_id, v_entry.queue_day);
    perform set_config('kezek.queue_replan', v_guard, true);

    select * into v_booking from public.bookings where id = v_booking.id;
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry.id, p_as = 'client'), 'changed', true,
        'moved', v_booking.start_at is distinct from v_was,
        'conflict', case when p_action in ('call', 'start') then private.walk_in_conflict(v_booking.id) end,
        'over_hours', p_action in ('call', 'start') and v_booking.off_calendar
                      and coalesce(v_booking.end_at > private.walk_in_day_end(v_entry.staff_id, v_entry.queue_day), true),
        'notify_event_id', v_event, 'released', false, 'finished', to_jsonb(v_finished));
end;
$$;

drop function if exists public.walk_in_call_next(uuid, uuid, text);
create or replace function public.walk_in_call_next(p_staff_id uuid, p_actor uuid, p_as text, p_finish uuid default null, p_expected uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_staff public.staff;
    v_day date;
    v_state text;
    v_going_on boolean;
    v_entry uuid;
    v_finished uuid[] := '{}';
    v_result jsonb;
begin
    if p_staff_id is null or p_actor is null or p_as not in ('reception', 'staff') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_staff from public.staff where id = p_staff_id;
    if not found then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    v_day := private.walk_in_business_day(v_staff.biz_id);
    perform private.walk_in_assert_actor(v_staff.biz_id, private.walk_in_staff_branch(p_staff_id, v_day), p_staff_id, p_actor, p_as);
    perform 1 from public.staff where id = p_staff_id for update;
    if exists (select 1 from unnest(array[p_finish, p_expected]) x
                where x is not null and not exists (select 1 from public.walk_in_queue_entries e where e.id = x and e.staff_id = p_staff_id)) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    select e.status into v_state from public.walk_in_queue_entries e where e.id = p_expected;
    v_going_on := exists (select 1 from public.walk_in_queue_entries e where e.id = p_finish and e.status = 'serving');
    -- The person on the button was called already, or somebody the screen did not name is called or with the master: a second tap, or somebody
    -- was faster. Nothing happens twice, nobody is finished whom the screen did not name, and nobody is called to an occupied chair.
    if v_state in ('called', 'serving', 'done')
        or ((p_finish is not null or p_expected is not null)
            and exists (select 1 from public.walk_in_queue_entries e
                         where e.staff_id = p_staff_id and e.queue_day = v_day and e.status in ('called', 'serving')
                           and e.id is distinct from p_finish)) then
        return jsonb_build_object('entry', private.walk_in_entry_view(coalesce(p_expected, p_finish), false), 'changed', false, 'moved', false,
            'conflict', null, 'over_hours', false, 'notify_event_id', null, 'released', false, 'finished', '[]'::jsonb);
    end if;
    if v_going_on then
        v_result := public.walk_in_command(p_finish, 'done', p_actor, p_as);
        v_finished := array[p_finish];
    end if;
    if p_expected is not null then
        v_entry := case when v_state = 'waiting' then p_expected end;
    else
        -- Whoever no longer fits today comes after those who do.
        select e.id into v_entry from public.walk_in_queue_entries e
         where e.staff_id = p_staff_id and e.queue_day = v_day and e.status = 'waiting'
         order by e.fits_today desc, e.joined_at, e.id
         limit 1;
    end if;
    if v_entry is null then
        -- Whoever was next has left: the visit before is finished all the same, and the screen reads who is next now.
        if v_result is not null then return v_result || jsonb_build_object('finished', to_jsonb(v_finished)); end if;
        if p_expected is not null then
            return jsonb_build_object('entry', private.walk_in_entry_view(p_expected, false), 'changed', false, 'moved', false,
                'conflict', null, 'over_hours', false, 'notify_event_id', null, 'released', false, 'finished', '[]'::jsonb);
        end if;
        raise exception using errcode = 'P0001', message = 'WALK_IN_QUEUE_EMPTY';
    end if;
    return public.walk_in_command(v_entry, 'call', p_actor, p_as) || jsonb_build_object('finished', to_jsonb(v_finished));
end;
$$;

-- Every five minutes: closes what is over, then plans the queue of every master anew, so a delay is visible without anybody pressing.
create or replace function public.walk_in_expire_due(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_staff uuid;
    v_day date;
    v_last timestamptz;
    v_first record;
    v_forgotten boolean;
    r record;
    v_count integer := 0;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_LIMIT';
    end if;
    -- What it closes asks for no second plan at the end of the transaction: every master is planned below.
    perform set_config('kezek.queue_replan', '1', true);
    for v_staff in
        select distinct e.staff_id from public.walk_in_queue_entries e where e.status in ('waiting', 'called', 'serving') order by 1
    loop
        begin
            perform 1 from public.staff where id = v_staff for update skip locked;
            continue when not found;
            -- The last time anybody did anything with this queue; what this function closes for being forgotten is not that.
            select max(greatest(x.joined_at, x.called_at, x.serving_at, case when x.close_reason is distinct from 'stale' then x.closed_at end)) into v_last
              from public.walk_in_queue_entries x
             where x.staff_id = v_staff
               and x.queue_day >= (select min(y.queue_day) from public.walk_in_queue_entries y
                                    where y.staff_id = v_staff and y.status in ('waiting', 'called', 'serving'));
            select coalesce(e.ready_since, b.start_at) as since, e.queue_day into v_first
              from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
             where e.staff_id = v_staff and e.status = 'waiting' order by e.fits_today desc, e.joined_at, e.id limit 1;
            -- The first person has been due for two hours and nobody touched the queue: it is forgotten, all of it.
            v_forgotten := coalesce(v_first.since < now() - interval '2 hours' and v_last < now() - interval '2 hours', false);
            for r in
                select e.id, e.status, e.booking_id,
                       case when st.is_active is not true then 'staff_inactive'
                            when e.queue_day < private.walk_in_business_day(e.biz_id) then 'day_ended'
                            when exists (select 1 from public.staff_shifts sh where sh.staff_id = e.staff_id and sh.shift_date = e.queue_day
                                           and sh.status = 'closed' and sh.closed_at >= e.joined_at) then 'shift_closed'
                            when e.status = 'waiting' and v_forgotten then 'stale'
                            when e.status = 'called'
                                 and e.called_at < now() - make_interval(mins => z.walk_in_call_timeout_min + 30)
                                 and v_last < now() - interval '30 minutes' then 'stale'
                            -- «Готово» was not pressed for an hour after the visit should have ended.
                            when e.status = 'serving' and b.end_at < now() - interval '60 minutes' then 'stale' end as reason
                  from public.walk_in_queue_entries e
                  join public.bookings b on b.id = e.booking_id
                  join public.staff st on st.id = e.staff_id
                  join public.businesses z on z.id = e.biz_id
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
            select private.walk_in_business_day(s.biz_id) into v_day from public.staff s where s.id = v_staff;
            -- A queue nobody has looked at for three quarters of an hour after its first person was due stops sliding along with the
            -- clock: it would keep the coming hours away from online booking. The next press plans it again.
            if not coalesce(v_first.since < now() - interval '45 minutes' and v_last < now() - interval '45 minutes', false)
               or exists (select 1 from public.walk_in_queue_entries e where e.staff_id = v_staff and e.queue_day = v_day and e.status in ('called', 'serving')) then
                perform private.walk_in_replan(v_staff, v_day);
                perform private.walk_in_notify_next(v_staff, v_day);
            end if;
        exception when others then
            raise warning 'walk_in_expire_due %: % %', v_staff, sqlstate, sqlerrm;
        end;
    end loop;
    perform set_config('kezek.queue_replan', '', true);
    return v_count;
end;
$$;

-- ---- Joining, the preview and the panel: the current bodies with the lines of this change ----

CREATE OR REPLACE FUNCTION public.walk_in_join(p_request_id uuid, p_payload jsonb, p_actor uuid, p_origin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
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
    v_email text;
    v_phone_e164 text;
    v_hash text;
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
    v_own_phone text;
begin
    if p_request_id is null or p_actor is null or p_payload is null or jsonb_typeof(p_payload) <> 'object'
        or octet_length(p_payload::text) > 8192 or p_origin is null or v_as not in ('client', 'reception', 'staff') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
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
            v_email := nullif(btrim(p_payload->>'client_email'), '');
        else
            v_lat := (p_payload->>'lat')::double precision;
            v_lon := (p_payload->>'lon')::double precision;
            v_accuracy := (p_payload->>'accuracy_m')::double precision;
            v_phone := nullif(btrim(p_payload->>'client_phone'), '');
        end if;
    exception when others then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end;
    v_hash := private.walk_in_request_hash(p_origin, p_payload, case when v_as = 'client' then p_actor else v_client end);

    -- One request at a time per key; a repeat answers what the first one did, another request is refused.
    perform pg_advisory_xact_lock(hashtextextended('walk_in_join:' || p_request_id::text, 0));
    select * into v_existing from public.walk_in_queue_entries where request_id = p_request_id;
    if found then
        if v_existing.created_by is distinct from p_actor
            or (v_existing.request_hash is not null and v_existing.request_hash is distinct from v_hash) then
            raise exception using errcode = 'P0001', message = 'WALK_IN_REQUEST_CONFLICT';
        end if;
        return jsonb_build_object('entry', private.walk_in_entry_view(v_existing.id, v_as = 'client'), 'replayed', true);
    end if;

    if v_biz_id is null or v_branch is null or (v_as = 'staff' and v_staff is null)
        or length(coalesce(v_name, '')) > 100 or length(coalesce(v_phone, '')) > 32 or length(coalesce(v_email, '')) > 254 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if not exists (select 1 from public.branches br where br.id = v_branch and br.biz_id = v_biz_id and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if v_as = 'client' then
        v_client := p_actor;
    else
        perform private.walk_in_assert_actor(v_biz_id, v_branch, v_staff, p_actor, v_as);
        v_phone_e164 := public.normalize_booking_phone(v_phone);
        if v_client is not null then
            -- Only a client of this business, or the account whose confirmed contact was typed at the desk.
            if not exists (select 1 from public.bookings b where b.biz_id = v_biz_id and b.client_id = v_client)
               and not exists (select 1 from public.find_accounts_by_contact(v_email, ltrim(v_phone_e164, '+')) f
                                where f.id = v_client and (v_email is not null or v_phone_e164 is not null)) then
                raise exception using errcode = '22023', message = 'WALK_IN_CLIENT_UNKNOWN';
            end if;
            v_name := null;
            v_phone := null;
            v_phone_e164 := null;
        end if;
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
        -- 20261231690000: a number to call, by the rule of create_confirmed_booking (20261231670000): the one just typed, else the account's.
        if v_phone is not null then
            v_own_phone := public.normalize_booking_phone(v_phone);
            if v_own_phone is null then
                raise exception using errcode = 'P0001', message = 'WALK_IN_PHONE_INVALID';
            end if;
        end if;
        v_phone_e164 := coalesce(v_own_phone, private.client_contact_phone(v_client));
        if v_phone_e164 is null then
            raise exception using errcode = 'P0001', message = 'WALK_IN_PHONE_REQUIRED';
        end if;
        v_phone := v_phone_e164;
    elsif (v_client is not null and exists (select 1 from public.walk_in_queue_entries e
                                              where e.biz_id = v_biz_id and e.client_id = v_client
                                                and e.status in ('waiting', 'called', 'serving')))
       or (v_phone_e164 is not null and exists (select 1 from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
                                                  where e.biz_id = v_biz_id and v_phone_e164 in (e.client_phone_e164, b.client_phone)
                                                    and e.status in ('waiting', 'called', 'serving'))) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end if;

    -- The masters of this branch (home branch or working here today), locked in id order (the staff row is
    -- the lock of every booking command).
    select array_agg(st.id order by st.id) into v_candidates
      from public.staff st
     where st.biz_id = v_biz_id and st.is_active is true
       and (st.id = v_staff
            or (v_staff is null and (st.branch_id = v_branch or private.walk_in_staff_branch(st.id, v_day) = v_branch)));
    if v_candidates is null then
        raise exception using errcode = 'P0001', message = case when v_staff is null then 'WALK_IN_NO_STAFF_AVAILABLE' else 'WALK_IN_STAFF_UNAVAILABLE' end;
    end if;
    perform 1 from public.staff st where st.id = any(v_candidates) order by st.id for update;
    -- The places as they are this minute, not as the last run of the cron left them.
    perform private.walk_in_replan(c, v_day) from unnest(v_candidates) c;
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
            'confirmed', 'walk_in', v_client, case when v_client is null then v_name end, case when v_client is null or v_as = 'client' then v_phone end)
    returning id into v_booking;
    if jsonb_array_length(v_services) > 1 then
        insert into public.booking_services(booking_id, service_id, duration_min, order_index)
            select v_booking, (s->>'service_id')::uuid, (s->>'duration_min')::integer, (s->>'order_index')::integer
              from jsonb_array_elements(v_services) s;
    end if;
    begin
        insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, client_id, client_phone_e164,
                                                 origin, created_by, request_id, request_hash, duration_min)
        -- The number of a guest the desk added is one person in one queue. A client who joined is known by the account: a number somebody
        -- else typed must not keep them out, nor tell them who waits here.
        values (v_biz_id, v_branch, v_staff, v_booking, v_day, v_client, case when v_as <> 'client' then v_phone_e164 end,
                p_origin, p_actor, p_request_id, v_hash, v_minutes)
        returning id into v_entry;
    exception when unique_violation then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end;
    if v_own_phone is not null then
        -- Kept for the next time, as after a booking: a profile that has a working number keeps its own.
        insert into public.profiles as p (id, full_name, phone)
            select u.id, coalesce(u.raw_user_meta_data->>'full_name', u.email, 'Пользователь'), v_own_phone from auth.users u where u.id = v_client
            on conflict (id) do update set phone = excluded.phone where public.normalize_booking_phone(p.phone) is null;
    end if;
    perform private.walk_in_replan(v_staff, v_day);
    -- 20261231290000: who joined or was added, by whom.
    perform private.booking_created_event(v_booking, p_actor, 'queue', v_as = 'client');
    if v_as = 'client' then
        perform private.walk_in_enqueue(v_booking, 'queue_joined');
    end if;
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry, v_as = 'client'), 'replayed', false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.walk_in_preview(p_biz uuid, p_branch uuid, p_staff uuid, p_service_ids uuid[], p_actor uuid, p_origin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_as text := case when p_origin in ('client_app', 'client_web') then 'client' else p_origin end;
    v_biz public.businesses;
    v_day date;
    v_services jsonb;
    v_options jsonb;
    v_reason text;
    v_best jsonb;
    v_starts jsonb := '{}'::jsonb;
    v_more jsonb := '{}'::jsonb;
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
    if v_as = 'client' then
        -- 20261231690000: what a client weighs before joining: the first time that can be booked today for the same visit (with each
        -- master, and the earliest of them), and their own booking here later today (the queue does not replace it).
        select coalesce(jsonb_object_agg(f.staff_id, f.first_start), '{}'::jsonb) into v_starts
          from (select s.staff_id, min(s.start_at) as first_start
                  from public.get_public_branch_starts_v1(p_branch, v_day, 1, p_service_ids, null, null, p_staff, true) s
                 where s.staff_id is not null and s.start_at is not null group by s.staff_id) f;
        v_more := jsonb_build_object(
            'online_start', (select min(x.value::timestamptz) from jsonb_each_text(v_starts) x),
            'own_booking', (select jsonb_build_object('id', b.id, 'start_at', b.start_at, 'staff_name', st.full_name)
                              from public.bookings b left join public.staff st on st.id = b.staff_id
                             where b.biz_id = p_biz and b.client_id = p_actor and b.source is distinct from 'walk_in' and b.status = 'confirmed'
                               and b.for_other is not true and b.start_at > now()
                               and (b.start_at at time zone private.walk_in_business_tz(p_biz))::date = v_day
                             order by b.start_at limit 1));
    end if;
    select coalesce(jsonb_agg(private.walk_in_evaluate(p_biz, p_branch, st.id, v_services, v_as, v_day) order by st.id), '[]'::jsonb)
      into v_options
      from public.staff st
     where st.biz_id = p_biz and st.is_active is true
       and (st.id = p_staff
            or (p_staff is null and (st.branch_id = p_branch or private.walk_in_staff_branch(st.id, v_day) = p_branch)));
    if p_staff is not null then
        v_best := coalesce(v_options->0, jsonb_build_object('staff_id', p_staff, 'available', false, 'reason', 'staff_unavailable',
            'eta_start', null, 'position', null, 'waiting_count', null));
        return v_best || v_more || jsonb_build_object('options', '[]'::jsonb);
    end if;
    -- Only masters who work in this branch today are options of «any master».
    select coalesce(jsonb_agg(case when v_as = 'client' then o || jsonb_build_object('online_start', v_starts->(o->>'staff_id')) else o end), '[]'::jsonb)
      into v_options
      from jsonb_array_elements(v_options) o where o->>'reason' is distinct from 'not_working_today' and o->>'reason' is distinct from 'staff_unavailable';
    return private.walk_in_pick(p_biz, v_options) || v_more || jsonb_build_object('options', v_options);
end;
$function$
;

-- What is still ahead of a master today: asked before the shift is closed. The places of the queue end with the shift, the bookings by time
-- stay. A visit whose sum is in the shift already is over, whatever time it was booked for.
create or replace function public.staff_day_ahead(p_staff uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select jsonb_build_object(
        'waiting', (select count(*) from public.walk_in_queue_entries e where e.staff_id = st.id and e.queue_day = d.day and e.status in ('waiting', 'called')),
        'booked_ahead', x.total, 'next_booking_at', x.next_at)
      from public.staff st
      cross join lateral (select private.walk_in_business_day(st.biz_id) as day) d
      cross join lateral (
            select count(*) as total, min(b.start_at) as next_at from public.bookings b
             where b.staff_id = st.id and b.source is distinct from 'walk_in' and b.status in ('confirmed', 'paid') and b.start_at > now()
               and b.start_at < ((d.day + 1)::timestamp at time zone private.walk_in_business_tz(st.biz_id))
               and not exists (select 1 from public.staff_shift_items i where i.booking_id = b.id)) x
     where st.id = p_staff;
$function$;

CREATE OR REPLACE FUNCTION public.walk_in_staff_queue(p_biz uuid, p_branch uuid, p_staff uuid, p_actor uuid, p_as text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_biz public.businesses;
    v_day date;
    v_branch uuid := p_branch;
    v_day_over timestamptz;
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
    v_day_over := (v_day + 1)::timestamp at time zone private.walk_in_business_tz(p_biz);
    return jsonb_build_object(
        'queue_day', v_day,
        'settings', jsonb_build_object('mode', v_biz.walk_in_queue_mode, 'max_waiting', v_biz.walk_in_max_waiting,
            'max_wait_min', v_biz.walk_in_max_wait_min, 'call_timeout_min', v_biz.walk_in_call_timeout_min,
            'join_radius_m', v_biz.walk_in_join_radius_m, 'requires_shift', v_biz.walk_in_requires_shift,
            -- Without «Финансы» there are no shifts, so the screens do not say «Смена не открыта».
            'shifts', private.business_section_on(p_biz, 'finance')),
        'staff', coalesce((
            select jsonb_agg(jsonb_build_object(
                'staff_id', st.id, 'name', st.full_name,
                'working_today', d.branch_id is not null,
                'shift', (select sh.status from public.staff_shifts sh where sh.staff_id = st.id and sh.shift_date = v_day),
                'accepts', st.walk_in_enabled,
                -- For the question «Закрыть смену?»; over all branches, so only the master gets it.
                'ahead', case when p_as = 'staff' then public.staff_day_ahead(st.id) end,
                'delay_min', private.walk_in_delay(st.id, v_day),
                'day_end', case when d.branch_id is not null then private.walk_in_day_end(st.id, v_day) end,
                -- 20261231690000: the bookings by time around the queue: the one that is going on and the next ones.
                'bookings', coalesce((
                    select jsonb_agg(jsonb_build_object('id', x.id, 'start_at', x.start_at, 'end_at', x.end_at, 'status', x.status,
                                       'client_name', coalesce(x.client_name, (select p.full_name from public.profiles p where p.id = x.client_id))) order by x.start_at, x.id)
                      from (select b.* from public.bookings b
                             where b.staff_id = st.id and b.source is distinct from 'walk_in' and b.status in ('confirmed', 'paid')
                               and (p_as = 'staff' or b.branch_id = p_branch) and b.end_at > now() and b.start_at < v_day_over
                             order by b.start_at, b.id limit 3) x), '[]'::jsonb),
                -- «Не подошёл» within the hour: the person can still come back.
                'recent', coalesce((
                    select jsonb_agg(private.walk_in_entry_view(e.id, false) order by e.closed_at desc)
                      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
                     where e.staff_id = st.id and e.queue_day = v_day and e.status = 'skipped' and b.status = 'no_show'
                       and e.closed_at > now() - interval '60 minutes' and (p_as = 'staff' or e.branch_id = p_branch)), '[]'::jsonb),
                'entries', coalesce((
                    select jsonb_agg(private.walk_in_entry_view(e.id, false)
                                     order by array_position(array['serving', 'called', 'waiting'], e.status), e.serving_at, e.called_at, e.joined_at, e.id)
                      from public.walk_in_queue_entries e
                     where e.staff_id = st.id and e.queue_day = v_day and e.status in ('waiting', 'called', 'serving')
                       and (p_as = 'staff' or e.branch_id = p_branch)), '[]'::jsonb))
                order by st.full_name, st.id)
              from public.staff st
              left join lateral (select x.branch_id from public.resolve_staff_day(st.id, v_day) x
                                  where p_as = 'staff' or x.branch_id = p_branch limit 1) d on true
             where st.biz_id = p_biz and st.is_active is true
               and (p_staff is null or st.id = p_staff)
               and (p_as = 'staff' or (d.branch_id is not null and st.walk_in_enabled)
                    or exists (select 1 from public.walk_in_queue_entries e where e.staff_id = st.id and e.queue_day = v_day
                                 and e.branch_id = p_branch and e.status in ('waiting', 'called', 'serving')))), '[]'::jsonb));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.desk_command(p_key_hash text, p_unlock uuid, p_command text, p_args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare
    v_desk public.desk_unlocks := private.desk_begin(p_key_hash, p_unlock);
    v_tz text := public.finance_business_timezone(v_desk.biz_id);
    v_today date := (now() at time zone v_tz)::date;
    v_booking public.bookings;
    v_entry uuid;
    v_payload jsonb;
    v_result jsonb;
begin
    -- A booking is found by the branch of the laptop and the days of its screen; everything else answers as one that does not exist.
    if p_command in ('booking_history', 'booking_move_options', 'cancel_booking_by_business', 'move_booking_by_business', 'mark_booking_attendance_command', 'client_phone') then
        select b.* into v_booking from public.bookings b where b.id = (p_args ->> 'p_booking_id')::uuid and b.biz_id = v_desk.biz_id and b.branch_id = v_desk.branch_id
            and (b.start_at at time zone v_tz)::date between v_today - 7 and v_today + 60;
        if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    end if;

    case p_command
    when 'booking_history' then
        v_result := public.booking_history(v_booking.id, v_desk.user_id);
        -- The requests of the masters are decided by the owner and the administrators under their own accounts.
        v_result := jsonb_set(v_result, '{actions}', (v_result -> 'actions') || '{"can_decide": false, "can_withdraw": false, "can_request": false}'::jsonb);
    when 'booking_move_options' then
        v_result := public.booking_move_options(v_booking.id, v_desk.user_id, (p_args ->> 'p_day')::date);
    when 'cancel_booking_by_business' then
        if p_args ->> 'p_reason_code' is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
        v_result := public.cancel_booking_by_business(v_booking.id, v_desk.biz_id, v_desk.user_id, p_args ->> 'p_reason_code', p_args ->> 'p_reason_text');
    when 'move_booking_by_business' then
        v_result := public.move_booking_by_business((p_args ->> 'p_request_id')::uuid, v_booking.id, v_desk.biz_id, v_desk.user_id, (p_args ->> 'p_new_staff')::uuid,
            (p_args ->> 'p_new_start')::timestamptz, p_args ->> 'p_reason_code', p_args ->> 'p_reason_text', null,
            coalesce((p_args ->> 'p_client_told')::boolean, false), coalesce((p_args ->> 'p_client_reachable')::boolean, false));
    when 'mark_booking_attendance_command' then
        -- Sums are said to a manager, also when a manager opened the desk: here nobody is told them.
        v_result := public.mark_booking_attendance_command(v_booking.id, v_desk.biz_id, v_desk.user_id, (p_args ->> 'p_attended')::boolean)
            || '{"promotion_applied": false, "subscription_applied": false, "promotion_info": null}'::jsonb;
    when 'client_phone' then
        select b.* into v_booking from public.bookings b where b.id = v_booking.id for key share; -- before the lock of the log, as administrator_client_phone
        perform private.administrator_phone_opened(v_desk.user_id, v_booking.id, v_desk.biz_id);
        v_result := jsonb_build_object('phone', coalesce(nullif(btrim(v_booking.client_phone), ''), (select nullif(btrim(p.phone), '') from public.profiles p where p.id = v_booking.client_id)));
    when 'create_internal_booking_request' then
        v_payload := p_args -> 'p_payload';
        if jsonb_typeof(v_payload) is distinct from 'object' then raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST'; end if;
        if v_payload ->> 'client_id' is not null then raise exception using errcode = '22023', message = 'BOOKING_CLIENT_NOT_ALLOWED'; end if;
        if ((v_payload ->> 'start_at')::timestamptz at time zone v_tz)::date > v_today + 60 then
            raise exception using errcode = '22023', message = 'BOOKING_TOO_FAR_AHEAD';
        end if;
        v_result := public.create_internal_booking_request((p_args ->> 'p_request_id')::uuid,
            v_payload || jsonb_build_object('biz_id', v_desk.biz_id, 'branch_id', v_desk.branch_id, 'client_email', null), v_desk.user_id);
        -- On their own card a master reads the number: counted like an opened one, as for an administrator (who is counted by the command itself).
        if not public.finance_can_manage_business(v_desk.user_id, v_desk.biz_id) and private.booking_own_master(v_desk.user_id, v_desk.biz_id, (v_payload ->> 'staff_id')::uuid) then
            perform private.administrator_phone_opened(v_desk.user_id, (v_result ->> 'booking_id')::uuid, v_desk.biz_id);
        end if;
    when 'get_free_slots_service_day_v2' then
        if p_args ->> 'p_staff_id' is null or (p_args ->> 'p_day')::date not between v_today and v_today + 60 then
            raise exception using errcode = '22023', message = 'DESK_DAY';
        end if;
        select coalesce(jsonb_agg(to_jsonb(s) order by s.start_at), '[]'::jsonb) into v_result
          from public.get_free_slots_service_day_v2(v_desk.biz_id, (p_args ->> 'p_service_id')::uuid, (p_args ->> 'p_day')::date, 400, 15, (p_args ->> 'p_staff_id')::uuid) s
         where s.branch_id = v_desk.branch_id;
    when 'walk_in_staff_queue' then
        v_result := public.walk_in_staff_queue(v_desk.biz_id, v_desk.branch_id, null, v_desk.user_id, 'reception');
    when 'walk_in_join' then
        v_payload := p_args -> 'p_payload';
        if v_payload ->> 'client_id' is not null then raise exception using errcode = '22023', message = 'WALK_IN_CLIENT_UNKNOWN'; end if;
        v_result := public.walk_in_join((p_args ->> 'p_request_id')::uuid,
            v_payload || jsonb_build_object('biz_id', v_desk.biz_id, 'branch_id', v_desk.branch_id, 'client_email', null), v_desk.user_id, 'reception');
    when 'walk_in_command_recorded' then
        select e.id into v_entry from public.walk_in_queue_entries e where e.id = (p_args ->> 'p_entry_id')::uuid and e.branch_id = v_desk.branch_id;
        if v_entry is null then raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND'; end if;
        if p_args ->> 'p_action' = 'remove' and p_args ->> 'p_reason_code' is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
        v_result := public.walk_in_command_recorded(v_entry, p_args ->> 'p_action', v_desk.user_id, 'reception', p_args ->> 'p_reason_code', p_args ->> 'p_reason_text');
    when 'walk_in_call_next' then
        if not exists (select 1 from public.staff s where s.id = (p_args ->> 'p_staff_id')::uuid and s.biz_id = v_desk.biz_id
                          and private.walk_in_staff_branch(s.id, private.walk_in_business_day(v_desk.biz_id)) = v_desk.branch_id) then
            raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
        end if;
        v_result := public.walk_in_call_next((p_args ->> 'p_staff_id')::uuid, v_desk.user_id, 'reception',
            (p_args ->> 'p_finish')::uuid, (p_args ->> 'p_expected')::uuid);
        -- The first ticket of a master who moved today may belong to the other branch: an owner could call it, the desk does not.
        if not exists (select 1 from public.walk_in_queue_entries e where e.id = (v_result #>> '{entry,id}')::uuid and e.branch_id = v_desk.branch_id) then
            raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
        end if;
    else
        raise exception using errcode = '22023', message = 'DESK_COMMAND';
    end case;

    -- The board of the queue is read by a timer: it does not keep the screen open.
    perform private.desk_end(p_key_hash, p_unlock, p_command <> 'walk_in_staff_queue');
    return v_result;
end;
$function$
;

-- ---- «Отменить» on a place of the queue ----

-- «Отменить» in «Мои записи» or by a messenger answer: a person who waits or is called leaves the queue, and the history names them. False:
-- the booking is no such place (an ordinary one, a visit that goes on or has its sum in the shift) and the rules of a cancellation apply.
create or replace function private.walk_in_left_by_client(p_booking public.bookings, p_client uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_entry uuid;
begin
    if p_client is null or p_booking.source is distinct from 'walk_in' or p_booking.client_id is distinct from p_client then return false; end if;
    select e.id into v_entry from public.walk_in_queue_entries e where e.booking_id = p_booking.id and e.status in ('waiting', 'called');
    if v_entry is null or exists (select 1 from public.staff_shift_items i where i.booking_id = p_booking.id) then return false; end if;
    perform public.walk_in_command_recorded(v_entry, 'leave', p_client, 'client');
    return true;
end;
$$;

CREATE OR REPLACE FUNCTION public.cancel_booking(p_booking_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
declare
  v_booking public.bookings;
  v_actor uuid := auth.uid();
begin
  v_booking := public._assert_booking_transition_access(p_booking_id);
  if v_booking.status='cancelled' then return; end if;
  -- 20261231690000: the client gives up a place in the live queue: they leave it, also when their time has come.
  if private.walk_in_left_by_client(v_booking, v_actor) then return; end if;
  -- B-009: the business cancels with a reason, through cancel_booking_by_business.
  if v_actor is not null and v_booking.client_id is distinct from v_actor then
    raise exception using errcode='PT409',message='BOOKING_CHANGED';
  end if;
  if v_booking.status='paid' or v_booking.promotion_applied is not null
    or v_booking.subscription_applied is not null
    or exists(select 1 from public.staff_shift_items i where i.booking_id=p_booking_id) then
    raise exception using errcode='P0001',message='BOOKING_FINANCIAL_REVERSAL_REQUIRED';
  end if;
  if v_booking.status not in ('hold','confirmed') then
    raise exception using errcode='P0001',message='BOOKING_STATUS_NOT_CANCELLABLE';
  end if;
  -- R25-10: the client's own cancellation ends at the start of the visit.
  if v_actor is not null and v_booking.client_id = v_actor and v_booking.start_at <= now() then
    if not public.finance_can_manage_business(v_actor,v_booking.biz_id)
      and not public.has_branch_admin(v_booking.branch_id)
      and not public.is_super_admin()
      and not exists(select 1 from public.staff s where s.id=v_booking.staff_id
        and s.biz_id=v_booking.biz_id and s.user_id=v_actor and s.is_active) then
      raise exception using errcode='P0001',message='BOOKING_ALREADY_STARTED';
    end if;
  end if;
  update public.bookings set status='cancelled',expires_at=null where id=p_booking_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cancel_booking_by_client(p_booking_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare
    v_booking public.bookings;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    -- Somebody else's booking answers like one that does not exist.
    if p_actor_id is null or not exists (select 1 from public.bookings b where b.id = p_booking_id and b.client_id = p_actor_id) then
        raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND';
    end if;
    -- Locks staff, then the booking: the repeat and the start are read under them.
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if v_booking.status = 'cancelled' then return jsonb_build_object('ok', true, 'already_cancelled', true); end if;
    -- 20261231690000: a place in the live queue: the client leaves it, also when their time has come.
    if private.walk_in_left_by_client(v_booking, p_actor_id) then return jsonb_build_object('ok', true, 'already_cancelled', false); end if;
    if v_booking.start_at <= now() then
        raise exception using errcode = 'P0001', message = 'BOOKING_ALREADY_STARTED';
    end if;
    perform set_config('kezek.booking_actor', p_actor_id::text, true);
    perform public.cancel_booking(p_booking_id);
    perform set_config('kezek.booking_actor', '', true);
    return jsonb_build_object('ok', true, 'already_cancelled', false);
end;
$function$
;

-- ---- The list and the day of «Записи» ----

CREATE OR REPLACE FUNCTION public.dashboard_bookings_page(p_biz_id uuid, p_status text DEFAULT 'notCancelled'::text, p_branch_id uuid DEFAULT NULL::uuid, p_staff_id uuid DEFAULT NULL::uuid, p_start_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_start_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_actor uuid := auth.uid();
    v_statuses public.booking_status[];
    v_exclude_cancelled boolean := false;
    v_raw text := left(nullif(btrim(coalesce(p_search, '')), ''), 100);
    v_pattern text;
    v_hex text;
    v_id_prefix text;
    v_digits text;
    v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
    v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
    v_result jsonb;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'DASHBOARD_BOOKINGS_FORBIDDEN' using errcode = '42501';
    end if;

    case coalesce(p_status, 'notCancelled')
        when 'notCancelled' then v_exclude_cancelled := true;
        when 'any' then null;
        when 'holdConfirmed' then v_statuses := array['hold', 'confirmed']::public.booking_status[];
        when 'hold', 'confirmed', 'paid', 'cancelled', 'no_show' then v_statuses := array[p_status]::public.booking_status[];
        else raise exception 'DASHBOARD_BOOKINGS_BAD_STATUS' using errcode = '22023';
    end case;

    if v_raw is not null then
        -- a literal substring: the backslash is the LIKE escape character
        v_pattern := '%' || replace(replace(replace(v_raw, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
        -- the list shows '#' and the first 8 characters of the id; dashes are ignored
        v_hex := replace(lower(ltrim(v_raw, '#')), '-', '');
        if v_hex ~ '^[0-9a-f]{4,32}$' then
            v_id_prefix := v_hex;
        end if;
        -- phones are stored as +996555123456 and as free text from the desk (0555 12-34-56)
        if v_raw ~ '^[0-9 ()+.-]+$' and length(regexp_replace(v_raw, '[^0-9]', '', 'g')) >= 3 then
            v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
        end if;
    end if;

    with matched as (
        select b.id, b.start_at
          from public.bookings b
         where b.biz_id = p_biz_id
           and (v_statuses is null or b.status = any (v_statuses))
           and (not v_exclude_cancelled or b.status <> 'cancelled')
           and (p_branch_id is null or b.branch_id = p_branch_id)
           and (p_staff_id is null or b.staff_id = p_staff_id)
           and (p_start_from is null or b.start_at >= p_start_from)
           and (p_start_before is null or b.start_at < p_start_before)
           and (v_raw is null
                or (v_id_prefix is not null and replace(b.id::text, '-', '') like v_id_prefix || '%')
                or b.client_name ilike v_pattern
                or b.client_phone ilike v_pattern
                or (v_digits is not null
                    and regexp_replace(coalesce(b.client_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
                or (b.client_id is not null and nullif(btrim(b.client_name), '') is null
                    and exists (select 1 from public.profiles pr
                                 where pr.id = b.client_id and pr.full_name ilike v_pattern))
                or exists (select 1 from public.staff s
                            where s.id = b.staff_id and s.biz_id = p_biz_id and s.full_name ilike v_pattern)
                or exists (select 1 from public.services sv
                            where sv.id = b.service_id and sv.biz_id = p_biz_id
                              and (sv.name_ru ilike v_pattern or sv.name_ky ilike v_pattern or sv.name_en ilike v_pattern))
                or exists (select 1 from public.booking_services bs
                             join public.services sv on sv.id = bs.service_id
                            where bs.booking_id = b.id and sv.biz_id = p_biz_id
                              and (sv.name_ru ilike v_pattern or sv.name_ky ilike v_pattern or sv.name_en ilike v_pattern)))
    ), page as (
        select m.id, m.start_at
          from matched m
         order by m.start_at desc, m.id desc
         limit v_limit offset v_offset
    )
    select jsonb_build_object(
        'total', (select count(*) from matched),
        'rows', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'id', b.id,
                       'status', b.status,
                       'start_at', b.start_at,
                       'end_at', b.end_at,
                       'branch_id', b.branch_id,
                       'staff_id', b.staff_id,
                       'client_id', b.client_id,
                       'client_name', coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(pr.full_name), '')),
                       'client_phone', b.client_phone,
                       -- 20261231660000: until when «Выполнено» or «Не пришёл» may be corrected; null when it may not.
                       'correctable_until', private.booking_correctable_until(b),
                       -- 20261231690000: a visit of the live queue; its time moves with the queue.
                       'walk_in', b.source is not distinct from 'walk_in',
                       'service', case when sv.id is null then null
                                       else jsonb_build_object('name_ru', sv.name_ru, 'name_ky', sv.name_ky, 'name_en', sv.name_en) end,
                       'staff_name', st.full_name,
                       'booking_services', coalesce((
                           select jsonb_agg(jsonb_build_object(
                                      'duration_min', bs.duration_min,
                                      'service', case when s2.id is null then null
                                                      else jsonb_build_object('name_ru', s2.name_ru, 'name_ky', s2.name_ky, 'name_en', s2.name_en) end)
                                  order by bs.order_index nulls last, bs.id)
                             from public.booking_services bs
                             left join public.services s2 on s2.id = bs.service_id
                            where bs.booking_id = b.id), '[]'::jsonb))
                   order by p.start_at desc, p.id desc)
              from page p
              join public.bookings b on b.id = p.id
              left join public.services sv on sv.id = b.service_id
              left join public.staff st on st.id = b.staff_id
              left join public.profiles pr on pr.id = b.client_id and nullif(btrim(b.client_name), '') is null
        ), '[]'::jsonb))
      into v_result;

    return v_result;
end;
$function$
;

-- ---- What the plan replaces, and who may call what ----

drop function if exists private.walk_in_pull_forward(uuid, date);
drop function if exists private.walk_in_earliest_fit(uuid, uuid, date, timestamptz, integer, uuid);

revoke all on function private.walk_in_windows(uuid, date, timestamptz, uuid[]), private.walk_in_fit(tstzmultirange, timestamptz, integer),
    private.walk_in_room(tstzmultirange, timestamptz), private.walk_in_day_end(uuid, date), private.walk_in_delay(uuid, date),
    private.walk_in_conflict(uuid), private.walk_in_finish(uuid), private.walk_in_attended(uuid, uuid), private.walk_in_replan(uuid, date),
    private.walk_in_follow_booking(), private.walk_in_left_by_client(public.bookings, uuid), private.walk_in_told_by(uuid)
    from public, anon, authenticated, service_role;
revoke all on function public.walk_in_call_next(uuid, uuid, text, uuid, uuid), public.staff_day_ahead(uuid) from public, anon, authenticated;
grant execute on function public.walk_in_call_next(uuid, uuid, text, uuid, uuid), public.staff_day_ahead(uuid) to service_role;

comment on function private.walk_in_replan(uuid, date) is
    'Puts every active ticket of a master where its visit will really happen (docs/WALK_IN_QUEUE.md). The caller holds the staff row.';
comment on function public.walk_in_call_next(uuid, uuid, text, uuid, uuid) is
    'Calls the next person of a master. p_finish: the visit «Готово, следующий» ends; p_expected: the ticket the screen shows as next. A second tap or a screen that is behind changes nothing.';
comment on function public.walk_in_command(uuid, text, uuid, text) is
    'One step of a ticket: call, start, done, skip, remove, leave, return. Service role only; the actor is checked again here.';

commit;
