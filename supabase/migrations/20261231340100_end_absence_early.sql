-- Step 8 of docs/design/SCHEDULE_SIMPLIFICATION.md, part 2: end an absence early («Выйти раньше», problem 8 of the design).
-- A master on sick leave until the 25th is back on the 20th: today nothing can open the 20th-25th, because an absence that has
-- started can be neither cancelled (the site refuses: «Начавшееся отсутствие нельзя отменить целиком») nor shortened (the trigger
-- guard_staff_absence_booking lets an UPDATE only cancel a row).
--
-- 1. staff_time_off.ended_early_from: the absence this row is the remainder of. Null for every row made before this file and for
--    every row made otherwise. The site hides the cancelled original whose remainder exists and marks the remainder.
-- 2. public.end_staff_absence_early(actor, biz, staff, time_off): the master works from today (the date of the business). In one
--    transaction, under the lock of the master's row (as every absence and booking command):
--      - the absence started before today: it is cancelled (cancelled_by = the actor) and the same absence is made again from its
--        first day through yesterday (reason and «closed with bookings» copied; created_by = the actor, ended_early_from =
--        the original). History keeps both rows; past days stay closed, as they were;
--      - the absence starts today: it is cancelled whole (there is no yesterday to keep), as the site's «Отменить» does;
--      - it starts later: SCHEDULE_INVALID (that is «Отменить»); it ended before today: ABSENCE_OVER; already cancelled: ABSENCE_CHANGED.
--    Only kind 'absence'. A picked day off (kind 'day_off') is one day and is released through release_day_off.
--    Rights: those of create_staff_absence, schedule_actor_can_manage (the owner, the old business role admin, the platform).
--    An administrator of branches does not create absences (docs/ADMINISTRATOR.md) and does not end them. A master does not create
--    his own absence (only a picked day off), so he cannot end one either.
--    Times that open again are bookable at once (resolve_staff_day reads absences live); nobody is notified.
--    Service role only: the site calls it after checking the session.
--
-- Locks, until commit: ACCESS EXCLUSIVE on staff_time_off (a nullable column without a default: no rewrite; the index is built on
-- a small table) and SHARE ROW EXCLUSIVE for its own foreign key. A booking command reads staff_time_off and waits for milliseconds.
-- lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
-- Order: any, before or after 20261231340000; this file before the site that offers «Выйти раньше» (the site's list reads the
-- column without failing when it is missing; the button answers «Не удалось изменить отсутствие» on a database without the function).
--
-- Rollback, in one transaction:
--   drop function public.end_staff_absence_early(uuid, uuid, uuid, uuid);
--   alter table public.staff_time_off drop column ended_early_from;
-- Remainders made meanwhile stay ordinary absences through yesterday, their originals stay cancelled. Then
-- supabase migration repair --status reverted 20261231340100 and regenerate the types.
--
-- Probe after applying: scripts/sql/probe-schedule-step8.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. the link of a remainder to its original
alter table public.staff_time_off add column ended_early_from uuid references public.staff_time_off(id) on delete set null;
comment on column public.staff_time_off.ended_early_from is
    'The absence this row is the remainder of: end_staff_absence_early cancelled it and made it again through yesterday. 20261231340100.';
create index staff_time_off_ended_early_from on public.staff_time_off(ended_early_from) where ended_early_from is not null;

-- ---------------------------------------------------------------- 2. the command
create function public.end_staff_absence_early(p_actor uuid, p_biz uuid, p_staff uuid, p_time_off uuid) returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    v_row public.staff_time_off%rowtype;
    v_rest public.staff_time_off%rowtype;
    v_today date;
begin
    if p_actor is null or p_biz is null or p_staff is null or p_time_off is null then
        raise exception using errcode = '22023', message = 'SCHEDULE_INVALID';
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'SCHEDULE_FORBIDDEN';
    end if;
    -- The lock order of every absence and booking command: the master's row first.
    perform 1 from public.staff where id = p_staff and biz_id = p_biz and is_active for update;
    if not found then raise exception using errcode = 'P0002', message = 'SCHEDULE_NOT_FOUND'; end if;
    select * into v_row from public.staff_time_off where id = p_time_off and staff_id = p_staff and biz_id = p_biz for update;
    if not found then raise exception using errcode = 'P0002', message = 'ABSENCE_NOT_FOUND'; end if;
    if v_row.cancelled_at is not null then raise exception using errcode = '40001', message = 'ABSENCE_CHANGED'; end if;
    if v_row.kind is distinct from 'absence' then raise exception using errcode = '22023', message = 'SCHEDULE_INVALID'; end if;
    v_today := (now() at time zone coalesce((select nullif(btrim(b.tz), '') from public.businesses b where b.id = p_biz), 'Asia/Bishkek'))::date;
    if v_row.date_to < v_today then raise exception using errcode = '22023', message = 'ABSENCE_OVER'; end if;
    if v_row.date_from > v_today then raise exception using errcode = '22023', message = 'SCHEDULE_INVALID'; end if;

    update public.staff_time_off set cancelled_at = now(), cancelled_by = p_actor where id = v_row.id;
    if v_row.date_from < v_today then
        insert into public.staff_time_off (biz_id, staff_id, date_from, date_to, reason, kind, created_by, open_bookings_accepted, ended_early_from)
        values (p_biz, p_staff, v_row.date_from, v_today - 1, v_row.reason, 'absence', p_actor, v_row.open_bookings_accepted, v_row.id)
        returning * into v_rest;
    end if;
    return jsonb_build_object('ok', true, 'works_from', v_today, 'cancelled_id', v_row.id,
        'remainder', case when v_rest.id is null then null else jsonb_build_object('id', v_rest.id, 'date_from', v_rest.date_from,
            'date_to', v_rest.date_to, 'reason', v_rest.reason, 'kind', v_rest.kind, 'created_at', v_rest.created_at,
            'cancelled_at', v_rest.cancelled_at) end);
end;
$$;
comment on function public.end_staff_absence_early(uuid, uuid, uuid, uuid) is
    '«Выйти раньше»: an absence that has started ends yesterday, the master works from today. Service role only. 20261231340100.';
revoke all on function public.end_staff_absence_early(uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.end_staff_absence_early(uuid, uuid, uuid, uuid) to service_role;

commit;
