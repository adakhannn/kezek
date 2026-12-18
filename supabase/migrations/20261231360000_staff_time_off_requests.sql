-- Step 9 of docs/design/SCHEDULE_SIMPLIFICATION.md: «Попросить выходной» and a notice to the master when the schedule changes
-- (problem 12 «Мастер не узнаёт об изменениях»).
--
-- 1. public.staff_time_off_requests: a master asks for days off (from, to, comment); the owner approves or declines. Status
--    pending -> approved | declined (the owner) | cancelled (the master withdraws). A pending request whose last day has passed
--    is shown as expired; nothing rewrites it. RLS on: a master reads the rows of his own cards, the owner (and the old role
--    admin) the rows of the business. No API role writes the table: the three commands below do.
-- 2. public.request_staff_time_off(actor, biz, staff, from, to, comment): only the master of that card (staff.user_id), active;
--    from today (business zone) to at most 92 days later and within a year; refuses a range that overlaps his own pending
--    request (PT409 TIME_OFF_REQUEST_OVERLAP) or a day he is already off (PT409 TIME_OFF_REQUEST_ALREADY_OFF), more than 10
--    pending requests (PT409 TIME_OFF_REQUEST_LIMIT). Queues «Просьба о выходном» to the owner (event time_off_requested).
-- 3. public.cancel_staff_time_off_request(actor, biz, request): the master withdraws his pending request.
-- 4. public.decide_staff_time_off_request(actor, biz, request, approve, note, close_with_bookings, confirm_over_rule): the owner
--    (schedule_actor_can_manage). Decline: status declined, notice to the master. Approve: public.create_staff_absence with
--    all its checks (absence overlap, bookings — SCHEDULE_BOOKING_CONFLICT with the list, or «Закрыть и решить позже» through
--    close_with_bookings, the day-off group rule through confirm_over_rule); its refusals leave the request pending. A request
--    that has started is approved from today; one that has ended is refused (PT409 TIME_OFF_REQUEST_PAST).
-- 5. Notices through public.day_off_notification_outbox (its worker, push + Telegram, quiet hours 22:00-09:00 local): the event
--    check gains time_off_requested, time_off_request_approved, time_off_request_declined and schedule_changed.
--    schedule_changed: after-insert trigger on staff_schedule_versions (a week, a cycle, a day, «Вернуть обычный график», a
--    transfer) and after insert / cancel of an absence (kind 'absence') on staff_time_off, when the author is not the master
--    himself nor the system. Changes of one master merge into his notice that has not been tried yet (one notice for «Выйти
--    раньше», a transfer of several weeks or several saves made at night). Days that have passed are not announced. A picked
--    or assigned day off (kind 'day_off') keeps its own notices; an approved request sends «Выходной согласован» instead.
--
-- Error codes: 22023 TIME_OFF_REQUEST_INVALID, 42501 TIME_OFF_REQUEST_FORBIDDEN, P0002 TIME_OFF_REQUEST_NOT_FOUND, PT409 for the
-- business refusals above and TIME_OFF_REQUEST_DECIDED. Never 40001/40P01 (PostgREST retries those without end).
--
-- Locks: a new table; ACCESS EXCLUSIVE on day_off_notification_outbox for the check and the index (a few rows), SHARE ROW
-- EXCLUSIVE on staff_schedule_versions and staff_time_off for the triggers (milliseconds). lock_timeout 800 ms
-- (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
-- Order: after 20261231350100. The live site on this database: unchanged, except that the master now gets a push / Telegram
-- notice when the owner saves his schedule from the site or the app (the site sends it right after the save once the new site is
-- out; before that, at the next run of the day-off worker).
--
-- Rollback:
--   drop trigger staff_schedule_versions_change_notice on public.staff_schedule_versions;
--   drop trigger staff_time_off_change_notice on public.staff_time_off;
--   drop function public.decide_staff_time_off_request(uuid, uuid, uuid, boolean, text, boolean, boolean);
--   drop function public.cancel_staff_time_off_request(uuid, uuid, uuid);
--   drop function public.request_staff_time_off(uuid, uuid, uuid, date, date, text);
--   drop function private.schedule_notice_on_version(); drop function private.schedule_notice_on_time_off();
--   drop function private.schedule_change_notice(uuid, date, date, uuid);
--   drop table public.staff_time_off_requests;   -- the requests are lost; approved ones stay as ordinary absences
--   delete from public.day_off_notification_outbox
--    where event in ('time_off_requested', 'time_off_request_approved', 'time_off_request_declined', 'schedule_changed');
--   drop index public.day_off_notification_outbox_schedule_changed;
--   alter table public.day_off_notification_outbox drop constraint day_off_notification_outbox_event_check,
--     add constraint day_off_notification_outbox_event_check check (event in ('day_freed', 'assigned_by_manager',
--       'released_by_manager', 'frozen_week_changed', 'weekly_summary'));
--   supabase migration repair --status reverted 20261231360000
--
-- Probe: scripts/sql/probe-schedule-step9.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. the table
create table public.staff_time_off_requests (
    id            uuid primary key default gen_random_uuid(),
    biz_id        uuid not null references public.businesses(id) on delete cascade,
    staff_id      uuid not null references public.staff(id) on delete cascade,
    date_from     date not null,
    date_to       date not null,
    comment       text check (comment is null or length(comment) between 1 and 240),
    status        text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
    created_by    uuid not null,
    created_at    timestamptz not null default now(),
    decided_by    uuid,
    decided_at    timestamptz,
    decision_note text check (decision_note is null or length(decision_note) between 1 and 240),
    time_off_id   uuid references public.staff_time_off(id) on delete set null,
    constraint staff_time_off_requests_dates check (date_to >= date_from and date_to - date_from <= 92),
    constraint staff_time_off_requests_decided check ((status = 'pending') = (decided_at is null) and (status = 'pending') = (decided_by is null))
);
create index staff_time_off_requests_staff on public.staff_time_off_requests (staff_id, created_at desc);
create index staff_time_off_requests_pending on public.staff_time_off_requests (biz_id, date_from) where status = 'pending';
create index staff_time_off_requests_time_off on public.staff_time_off_requests (time_off_id) where time_off_id is not null;
comment on table public.staff_time_off_requests is
    'A master asks for days off; the owner approves (an absence through create_staff_absence, time_off_id) or declines. Written only by request_staff_time_off, cancel_staff_time_off_request and decide_staff_time_off_request.';

create trigger tenant_reference_guard before insert or update on public.staff_time_off_requests
    for each row execute function private.tenant_reference_guard('staff_id:staff', 'time_off_id:staff_time_off');

alter table public.staff_time_off_requests enable row level security;
revoke all on table public.staff_time_off_requests from public, anon, authenticated, service_role;
grant select on table public.staff_time_off_requests to authenticated, service_role;

create policy staff_time_off_requests_select_own on public.staff_time_off_requests for select to authenticated
    using (staff_id in (select s.id from public.staff s where s.user_id = (select auth.uid())));
create policy staff_time_off_requests_select_owner on public.staff_time_off_requests for select to authenticated
    using (biz_id in (select b.id from public.businesses b where b.owner_id = (select auth.uid())
                      union all
                      select ur.biz_id from public.user_roles ur join public.roles r on r.id = ur.role_id
                       where ur.user_id = (select auth.uid()) and r.key in ('owner', 'admin')));

-- ---------------------------------------------------------------- 2. the outbox events
alter table public.day_off_notification_outbox drop constraint day_off_notification_outbox_event_check;
alter table public.day_off_notification_outbox add constraint day_off_notification_outbox_event_check
    check (event in ('day_freed', 'assigned_by_manager', 'released_by_manager', 'frozen_week_changed', 'weekly_summary',
                     'time_off_requested', 'time_off_request_approved', 'time_off_request_declined', 'schedule_changed'));
create index day_off_notification_outbox_schedule_changed on public.day_off_notification_outbox ((payload ->> 'staffId'))
    where event = 'schedule_changed' and status = 'pending';

-- ---------------------------------------------------------------- 3. the schedule-change notice
-- The master of p_staff learns that someone else changed his days p_from..p_to (null: from p_from on). Merges into his notice that
-- has not been tried yet; skips a master without an account, an inactive one, his own change, the system and days that have passed.
create function private.schedule_change_notice(p_staff uuid, p_from date, p_to date, p_actor uuid) returns void
    language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_biz uuid; v_user uuid; v_active boolean; v_tz text; v_today date; v_from date; v_id uuid; v_payload jsonb;
begin
    if p_staff is null or p_from is null or p_actor is null or p_actor = private.day_off_system_actor() then return; end if;
    -- An approved request announces itself (time_off_request_approved).
    if coalesce(current_setting('kezek.time_off_request_staff', true), '') = p_staff::text then return; end if;
    select s.biz_id, s.user_id, s.is_active, coalesce(b.tz, 'Asia/Bishkek') into v_biz, v_user, v_active, v_tz
      from public.staff s join public.businesses b on b.id = s.biz_id where s.id = p_staff;
    if not found or v_user is null or v_active is not true or v_user = p_actor then return; end if;
    v_today := (private.day_off_now() at time zone v_tz)::date;
    if p_to is not null and p_to < v_today then return; end if;
    v_from := greatest(p_from, v_today);
    select o.id, o.payload into v_id, v_payload from public.day_off_notification_outbox o
     where o.event = 'schedule_changed' and o.status = 'pending' and o.attempts = 0 and o.biz_id = v_biz
       and o.payload ->> 'staffId' = p_staff::text
     order by o.created_at desc limit 1
       for update skip locked;
    if v_id is not null then
        update public.day_off_notification_outbox set
            payload = jsonb_build_object('staffId', p_staff,
                'from', least((v_payload ->> 'from')::date, v_from),
                'to', case when p_to is null or v_payload ->> 'to' is null then null else greatest((v_payload ->> 'to')::date, p_to) end),
            updated_at = now()
         where id = v_id;
        return;
    end if;
    perform private.day_off_enqueue(v_biz, 'schedule_changed', null,
        jsonb_build_object('staffId', p_staff, 'from', v_from, 'to', p_to), array[v_user], 'schedule_changed:' || gen_random_uuid());
end;
$$;

create function private.schedule_notice_on_version() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    perform private.schedule_change_notice(new.staff_id, new.effective_from,
        case when new.kind = 'day' then new.effective_from end, new.created_by);
    return null;
end;
$$;

create function private.schedule_notice_on_time_off() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    if new.kind is distinct from 'absence' then return null; end if;
    if tg_op = 'INSERT' then
        perform private.schedule_change_notice(new.staff_id, new.date_from, new.date_to, new.created_by);
    elsif old.cancelled_at is null and new.cancelled_at is not null then
        perform private.schedule_change_notice(new.staff_id, new.date_from, new.date_to, new.cancelled_by);
    end if;
    return null;
end;
$$;

create trigger staff_schedule_versions_change_notice after insert on public.staff_schedule_versions
    for each row execute function private.schedule_notice_on_version();
create trigger staff_time_off_change_notice after insert or update of cancelled_at on public.staff_time_off
    for each row execute function private.schedule_notice_on_time_off();

-- ---------------------------------------------------------------- 4. the commands
create function public.request_staff_time_off(p_actor uuid, p_biz uuid, p_staff uuid, p_from date, p_to date, p_comment text)
    returns jsonb language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s' as $$
declare
    v_staff public.staff%rowtype;
    v_tz text;
    v_today date;
    v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
    v_row public.staff_time_off_requests%rowtype;
begin
    if p_actor is null or p_biz is null or p_staff is null or p_from is null or p_to is null or length(coalesce(p_comment, '')) > 240 then
        raise exception using errcode = '22023', message = 'TIME_OFF_REQUEST_INVALID';
    end if;
    -- Serializes the requests of one master; NO KEY UPDATE does not wait for bookings (KEY SHARE).
    select * into v_staff from public.staff where id = p_staff and biz_id = p_biz for no key update;
    if not found or v_staff.is_active is not true then
        raise exception using errcode = 'P0002', message = 'TIME_OFF_REQUEST_NOT_FOUND';
    end if;
    if v_staff.user_id is distinct from p_actor then
        raise exception using errcode = '42501', message = 'TIME_OFF_REQUEST_FORBIDDEN';
    end if;
    select coalesce(b.tz, 'Asia/Bishkek') into v_tz from public.businesses b where b.id = p_biz;
    v_today := (private.day_off_now() at time zone coalesce(v_tz, 'Asia/Bishkek'))::date;
    if p_from < v_today or p_to < p_from or p_to - p_from > 92 or p_to > v_today + 366 then
        raise exception using errcode = '22023', message = 'TIME_OFF_REQUEST_INVALID';
    end if;
    if exists (select 1 from public.staff_time_off_requests r where r.staff_id = p_staff and r.status = 'pending'
               and r.date_to >= v_today and r.date_from <= p_to and r.date_to >= p_from) then
        raise exception using errcode = 'PT409', message = 'TIME_OFF_REQUEST_OVERLAP';
    end if;
    if exists (select 1 from public.staff_time_off t where t.staff_id = p_staff and t.cancelled_at is null
               and t.date_from <= p_to and t.date_to >= p_from) then
        raise exception using errcode = 'PT409', message = 'TIME_OFF_REQUEST_ALREADY_OFF';
    end if;
    if (select count(*) from public.staff_time_off_requests r where r.staff_id = p_staff and r.status = 'pending' and r.date_to >= v_today) >= 10 then
        raise exception using errcode = 'PT409', message = 'TIME_OFF_REQUEST_LIMIT';
    end if;
    insert into public.staff_time_off_requests (biz_id, staff_id, date_from, date_to, comment, created_by)
    values (p_biz, p_staff, p_from, p_to, v_comment, p_actor) returning * into v_row;
    perform private.day_off_enqueue(p_biz, 'time_off_requested', null,
        jsonb_build_object('requestId', v_row.id, 'staffId', p_staff, 'from', p_from, 'to', p_to),
        private.day_off_manager_ids(p_biz), 'time_off_requested:' || v_row.id);
    return to_jsonb(v_row);
end;
$$;

create function public.cancel_staff_time_off_request(p_actor uuid, p_biz uuid, p_request uuid)
    returns jsonb language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s' as $$
declare v_row public.staff_time_off_requests%rowtype;
begin
    if p_actor is null or p_biz is null or p_request is null then
        raise exception using errcode = '22023', message = 'TIME_OFF_REQUEST_INVALID';
    end if;
    select * into v_row from public.staff_time_off_requests where id = p_request and biz_id = p_biz for update;
    if not found then raise exception using errcode = 'P0002', message = 'TIME_OFF_REQUEST_NOT_FOUND'; end if;
    if not exists (select 1 from public.staff s where s.id = v_row.staff_id and s.biz_id = p_biz and s.user_id = p_actor) then
        raise exception using errcode = '42501', message = 'TIME_OFF_REQUEST_FORBIDDEN';
    end if;
    if v_row.status <> 'pending' then raise exception using errcode = 'PT409', message = 'TIME_OFF_REQUEST_DECIDED'; end if;
    update public.staff_time_off_requests set status = 'cancelled', decided_by = p_actor, decided_at = now()
     where id = p_request returning * into v_row;
    return to_jsonb(v_row);
end;
$$;

create function public.decide_staff_time_off_request(p_actor uuid, p_biz uuid, p_request uuid, p_approve boolean, p_note text default null,
    p_close_with_bookings boolean default false, p_confirm_over_rule boolean default false)
    returns jsonb language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s' as $$
declare
    v_row public.staff_time_off_requests%rowtype;
    v_user uuid;
    v_tz text;
    v_today date;
    v_note text := nullif(btrim(coalesce(p_note, '')), '');
    v_absence jsonb;
begin
    if p_actor is null or p_biz is null or p_request is null or p_approve is null or length(coalesce(p_note, '')) > 240 then
        raise exception using errcode = '22023', message = 'TIME_OFF_REQUEST_INVALID';
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'TIME_OFF_REQUEST_FORBIDDEN';
    end if;
    -- The request row first: only these commands lock it; create_staff_absence then takes its own order (branch locks, staff).
    select * into v_row from public.staff_time_off_requests where id = p_request and biz_id = p_biz for update;
    if not found then raise exception using errcode = 'P0002', message = 'TIME_OFF_REQUEST_NOT_FOUND'; end if;
    if v_row.status <> 'pending' then raise exception using errcode = 'PT409', message = 'TIME_OFF_REQUEST_DECIDED'; end if;
    select s.user_id into v_user from public.staff s where s.id = v_row.staff_id;
    if p_approve then
        select coalesce(b.tz, 'Asia/Bishkek') into v_tz from public.businesses b where b.id = p_biz;
        v_today := (private.day_off_now() at time zone coalesce(v_tz, 'Asia/Bishkek'))::date;
        if v_row.date_to < v_today then raise exception using errcode = 'PT409', message = 'TIME_OFF_REQUEST_PAST'; end if;
        perform set_config('kezek.time_off_request_staff', v_row.staff_id::text, true);
        v_absence := public.create_staff_absence(p_actor, p_biz, v_row.staff_id, greatest(v_row.date_from, v_today), v_row.date_to,
            v_row.comment, coalesce(p_confirm_over_rule, false), coalesce(p_close_with_bookings, false));
        perform set_config('kezek.time_off_request_staff', '', true);
        -- A refusal returned as data (the day-off group rule, the master's picked days): the request stays pending.
        if not coalesce((v_absence ->> 'ok')::boolean, false) then return v_absence; end if;
        update public.staff_time_off_requests set status = 'approved', decided_by = p_actor, decided_at = now(),
               decision_note = v_note, time_off_id = (v_absence ->> 'id')::uuid
         where id = p_request returning * into v_row;
    else
        update public.staff_time_off_requests set status = 'declined', decided_by = p_actor, decided_at = now(), decision_note = v_note
         where id = p_request returning * into v_row;
    end if;
    perform private.day_off_enqueue(p_biz, case when p_approve then 'time_off_request_approved' else 'time_off_request_declined' end, null,
        jsonb_build_object('requestId', v_row.id, 'staffId', v_row.staff_id, 'from', v_row.date_from, 'to', v_row.date_to, 'note', v_note),
        array[v_user], 'time_off_request:' || v_row.id || ':' || v_row.status);
    return jsonb_build_object('ok', true, 'request', to_jsonb(v_row), 'absence', v_absence);
end;
$$;

comment on function public.request_staff_time_off(uuid, uuid, uuid, date, date, text) is
    'A master asks for days off (step 9): only his own active card; PT409 OVERLAP / ALREADY_OFF / LIMIT; queues time_off_requested to the owner.';
comment on function public.cancel_staff_time_off_request(uuid, uuid, uuid) is 'The master withdraws his pending request.';
comment on function public.decide_staff_time_off_request(uuid, uuid, uuid, boolean, text, boolean, boolean) is
    'The owner approves (create_staff_absence with its checks; its refusals leave the request pending) or declines a request; notice to the master.';

-- ---------------------------------------------------------------- 5. grants
do $$
declare v_signature text;
begin
    foreach v_signature in array array[
        'private.schedule_change_notice(uuid, date, date, uuid)', 'private.schedule_notice_on_version()', 'private.schedule_notice_on_time_off()',
        'public.request_staff_time_off(uuid, uuid, uuid, date, date, text)', 'public.cancel_staff_time_off_request(uuid, uuid, uuid)',
        'public.decide_staff_time_off_request(uuid, uuid, uuid, boolean, text, boolean, boolean)'] loop
        execute format('alter function %s owner to postgres', v_signature);
        execute format('revoke all on function %s from public, anon, authenticated, service_role', v_signature);
        if v_signature like 'public.%' then execute format('grant execute on function %s to service_role', v_signature); end if;
    end loop;
end;
$$;

commit;
