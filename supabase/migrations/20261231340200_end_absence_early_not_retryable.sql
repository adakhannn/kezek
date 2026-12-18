-- «Выйти раньше» twice no longer hangs: public.end_staff_absence_early refuses an absence that is already cancelled with
-- SQLSTATE PT409, not 40001.
--
-- Bug (20261231340100): the refusal ABSENCE_CHANGED used errcode 40001 (serialization_failure). PostgREST (prod behaves like the
-- v13 line) re-runs a transaction that fails with 40001 again and again, so a second «Выйти раньше» on the same absence (two
-- tabs, a double tap) would hold the request and a connection for minutes instead of answering 409 (the bug and the rule of
-- 20261226090600, docs/FINANCE_RULES.md; scripts/live-schema.test.mjs fails CI on such a function). PT409 is not retried;
-- PostgREST answers it with HTTP 409 and the same message. The site maps the message ABSENCE_CHANGED to 409 «Отсутствие уже
-- изменено. Обновите страницу.» whatever the code (apps/web/src/lib/scheduling/timeOffServer.ts): no site change is needed.
--
-- The function is re-created with the same signature, body, attributes, search_path, owner and grants; only that one errcode
-- changes. No table, no data. The other functions of step 8 (20261231340000: transfer_staff_home and the week readers) raise
-- no 40001/40P01.
--
-- Locks: none on tables. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
-- Order: after 20261231340100.
--
-- Rollback: re-run, as create or replace, the block of public.end_staff_absence_early(uuid, uuid, uuid, uuid) from
--   git show bb52fec9:supabase/generated/function-definitions.sql
-- (or this file with 'PT409' replaced by '40001'), then supabase migration repair --status reverted 20261231340200.
-- Nothing is stored by this migration.
--
-- Probe after applying: scripts/sql/probe-schedule-step8.sql (synthetic rows only, always rolled back; it checks the code).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

create or replace function public.end_staff_absence_early(p_actor uuid, p_biz uuid, p_staff uuid, p_time_off uuid) returns jsonb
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
    -- 20261231340200: PT409, never 40001 (PostgREST retries 40001 without end).
    if v_row.cancelled_at is not null then raise exception using errcode = 'PT409', message = 'ABSENCE_CHANGED'; end if;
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
    '«Выйти раньше»: an absence that has started ends yesterday, the master works from today. Service role only. 20261231340100, PT409 20261231340200.';
-- create or replace keeps owner and grants; stated again so the file alone says who may call it.
revoke all on function public.end_staff_absence_early(uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.end_staff_absence_early(uuid, uuid, uuid, uuid) to service_role;

commit;
