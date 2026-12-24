-- Probe of step 8 of docs/design/SCHEDULE_SIMPLIFICATION.md: 20261231340000_schedule_last_save_wins (the last saved week wins; a
-- permanent transfer moves the week) and 20261231340100_end_absence_early («Выйти раньше»), with
-- 20261231340200 (its refusal is PT409). For the live database after the three files.
-- Safe to run any time: short timeouts, only rows it creates itself (synthetic accounts, one business, two branches, three masters,
-- one visit), always rolled back at the end; it locks no existing row and queues no message.
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-schedule-step8.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

create function pg_temp.refusal(p_sql text) returns text language plpgsql as $$
declare v_message text := 'none';
begin
    begin
        execute p_sql;
    exception when others then v_message := sqlerrm;
    end;
    return v_message;
end $$;

-- The plan of a day as one text: branch, hours and breaks.
create function pg_temp.plan(p_staff uuid, p_day date) returns text language sql as $$
    select concat_ws(' ', d ->> 'branch_id', d ->> 'source', d -> 'intervals', d -> 'breaks') from public.schedule_planned_day(p_staff, p_day) d
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid();
    v_master uuid := gen_random_uuid(); v_stranger uuid := gen_random_uuid(); v_user uuid; v_role text;
    v_biz uuid := gen_random_uuid(); v_north uuid := gen_random_uuid(); v_south uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_saver uuid := gen_random_uuid(); v_mover uuid := gen_random_uuid(); v_sick uuid := gen_random_uuid();
    v_today date := (now() at time zone 'Asia/Bishkek')::date; v_sunday date;
    v_week jsonb; v_json jsonb; v_text text; v_rev bigint; v_booking uuid; v_absence uuid; v_rest uuid; v_mismatch int;
    c_book constant text := 'insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name, client_phone)
        values (%L, %L, %L, %L, %L::timestamp at time zone ''Asia/Bishkek'', %L::timestamp at time zone ''Asia/Bishkek'' + interval ''30 minutes'', ''confirmed'', ''web'', ''Probe'', ''+996555000111'') returning id';
    c_transfer constant text := 'select public.transfer_staff_home(%L, %L, %L, %L, %L)';
    c_end constant text := 'select public.end_staff_absence_early(%L, %L, %L, %L)';
begin
    foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
        if has_function_privilege(v_role, 'public.end_staff_absence_early(uuid,uuid,uuid,uuid)', 'execute') <> (v_role = 'service_role') then
            raise exception 'PROBE: grants of end_staff_absence_early for %', v_role;
        end if;
    end loop;

    foreach v_user in array array[v_owner, v_coowner, v_admin, v_master, v_stranger] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz, v_owner, 'Probe step 8', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 2);
    -- Where the billing is launched (prod) the free plan allows two masters and one branch: a trial of a bigger plan.
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select v_biz, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values (v_north, v_biz, 'Probe North', true), (v_south, v_biz, 'Probe South', true);
    -- A second owner by the role owner (the business-wide role admin was retired in 20261231510000).
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, id from public.roles where key = 'owner';
    insert into public.branch_admins(branch_id, user_id) values (v_north, v_admin), (v_south, v_admin);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (v_saver, v_biz, v_north, 'Probe Saver', null, true), (v_mover, v_biz, v_north, 'Probe Mover', v_master, true),
        (v_sick, v_biz, v_north, 'Probe Sick', null, true);
    insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active) values
        (v_cut, v_biz, v_north, 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_mover, true) on conflict do nothing;
    -- North is open 08:00-22:00 every day; South 10:00-18:00, closed on Sundays.
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_north, d, '[{"start":"08:00","end":"22:00"}]', '[]' from generate_series(0, 6) d;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_south, d, case when d = 0 then '[]' else '[{"start":"10:00","end":"18:00"}]' end::jsonb, '[]' from generate_series(0, 6) d;

    -- ---------------------------------------------------------------- 1. the last save wins
    -- Saved first: from day 10, 09:00-12:00. Saved later: from today, 14:00-18:00. Saved last: from day 20, 10:00-11:00 in South.
    select jsonb_object_agg(k::text, '{"intervals":[{"start":"09:00","end":"12:00"}],"breaks":[]}'::jsonb) into v_week from generate_series(1, 7) k;
    v_json := public.publish_staff_schedule(v_saver, v_biz, v_owner, 0, 'week', v_today + 10, v_north, v_week);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the first week %', v_json; end if;
    select jsonb_object_agg(k::text, '{"intervals":[{"start":"14:00","end":"18:00"}],"breaks":[]}'::jsonb) into v_week from generate_series(1, 7) k;
    v_json := public.publish_staff_schedule(v_saver, v_biz, v_owner, 1, 'week', v_today, v_north, v_week);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the second week %', v_json; end if;
    if pg_temp.plan(v_saver, v_today + 12) <> v_north || ' week [{"end": "18:00", "start": "14:00"}] []' then
        raise exception 'PROBE: a later save with an earlier start does not win: %', pg_temp.plan(v_saver, v_today + 12);
    end if;
    if public.read_staff_schedule_draft(v_saver, v_biz, v_today + 12, 'week') -> 'days' -> '1' -> 'intervals' is distinct from '[{"start":"14:00","end":"18:00"}]' then
        raise exception 'PROBE: the week form shows another week';
    end if;
    -- South is closed on Sundays: the week has none.
    select jsonb_object_agg(k::text, case when k = 7 then '{"intervals":[],"breaks":[]}' else '{"intervals":[{"start":"10:00","end":"11:00"}],"breaks":[]}' end::jsonb)
        into v_week from generate_series(1, 7) k;
    v_json := public.publish_staff_schedule(v_saver, v_biz, v_owner, 2, 'week', v_today + 20, v_south, v_week);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the planned week %', v_json; end if;
    -- A planned week saved last still takes over on its date (unless South is closed that day).
    if pg_temp.plan(v_saver, v_today + 19) <> v_north || ' week [{"end": "18:00", "start": "14:00"}] []'
       or (extract(dow from v_today + 22) <> 0 and pg_temp.plan(v_saver, v_today + 22) <> v_south || ' week [{"end": "11:00", "start": "10:00"}] []') then
        raise exception 'PROBE: the planned week: % / %', pg_temp.plan(v_saver, v_today + 19), pg_temp.plan(v_saver, v_today + 22);
    end if;
    -- «Вернуть обычный день» takes the branch of the week in force.
    v_json := public.reset_staff_schedule_day(v_saver, v_biz, v_owner, 3, v_today + 22);
    if not (v_json ->> 'ok')::boolean or (select branch_id from public.staff_schedule_versions where staff_id = v_saver and revision = 4) <> v_south then
        raise exception 'PROBE: the day return %', v_json;
    end if;

    -- ---------------------------------------------------------------- 2. a permanent transfer moves the week
    -- Saved first, from day 14: dead (the week from today was saved later). From today 09:00-20:00 with breaks 12:00-13:00 and
    -- 19:00-19:30. Planned from day 7, 08:00-12:00. One visit in North on day 2.
    select jsonb_object_agg(k::text, '{"intervals":[{"start":"21:00","end":"22:00"}],"breaks":[]}'::jsonb) into v_week from generate_series(1, 7) k;
    perform public.publish_staff_schedule(v_mover, v_biz, v_owner, 0, 'week', v_today + 14, v_north, v_week);
    select jsonb_object_agg(k::text, '{"intervals":[{"start":"09:00","end":"20:00"}],"breaks":[{"start":"12:00","end":"13:00"},{"start":"19:00","end":"19:30"}]}'::jsonb)
        into v_week from generate_series(1, 7) k;
    perform public.publish_staff_schedule(v_mover, v_biz, v_owner, 1, 'week', v_today, v_north, v_week);
    select jsonb_object_agg(k::text, '{"intervals":[{"start":"08:00","end":"12:00"}],"breaks":[]}'::jsonb) into v_week from generate_series(1, 7) k;
    v_json := public.publish_staff_schedule(v_mover, v_biz, v_owner, 2, 'week', v_today + 7, v_north, v_week);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the weeks of the mover %', v_json; end if;
    v_booking := null;
    execute format(c_book, v_biz, v_north, v_cut, v_mover, v_today + 2 + time '10:00', v_today + 2 + time '10:00') into v_booking;

    foreach v_user in array array[v_master, v_admin, v_stranger] loop
        v_text := pg_temp.refusal(format(c_transfer, v_mover, v_biz, v_user, v_north, v_south));
        if v_text <> 'SCHEDULE_FORBIDDEN' then raise exception 'PROBE: transferred by %: %', v_user, v_text; end if;
    end loop;
    v_json := public.transfer_staff_home(v_mover, v_biz, v_owner, v_north, v_south);
    if v_json ->> 'note' is distinct from 'HOME_BRANCH_CHANGED_SCHEDULE_MOVED' or (v_json ->> 'moved_weeks')::int is distinct from 2
       or v_json -> 'left_bookings' is distinct from jsonb_build_object('total', 1, 'ids', jsonb_build_array(v_booking)) then
        raise exception 'PROBE: the transfer answered %', v_json;
    end if;
    if (select branch_id from public.staff where id = v_mover) <> v_south
       or (select status::text from public.bookings where id = v_booking) <> 'confirmed' then raise exception 'PROBE: the transfer itself'; end if;
    v_sunday := v_today + ((7 - extract(dow from v_today)::int) % 7);
    for i in 0 .. 6 loop
        if v_today + i = v_sunday then continue; end if;
        if pg_temp.plan(v_mover, v_today + i) <> v_south || ' week [{"end": "18:00", "start": "10:00"}] [{"end": "13:00", "start": "12:00"}]' then
            raise exception 'PROBE: day % after the transfer: %', i, pg_temp.plan(v_mover, v_today + i);
        end if;
    end loop;
    if v_sunday < v_today + 7 and pg_temp.plan(v_mover, v_sunday) <> v_south || ' week [] []' then
        raise exception 'PROBE: the closed Sunday of South: %', pg_temp.plan(v_mover, v_sunday);
    end if;
    -- The planned week moved from its own date, cut to South; the dead week stays dead.
    if pg_temp.plan(v_mover, v_today + 15) <> v_south || ' week [{"end": "12:00", "start": "10:00"}] []' and v_today + 15 <> v_sunday + 14 then
        raise exception 'PROBE: the planned week after the transfer: %', pg_temp.plan(v_mover, v_today + 15);
    end if;
    -- The next week saved by hand starts from the revisions the transfer used.
    if public.read_staff_schedule_draft(v_mover, v_biz, v_today + 1, 'week') ->> 'branchId' is distinct from v_south::text then raise exception 'PROBE: the week form after the transfer'; end if;

    -- ---------------------------------------------------------------- 3. the two copies of the calculation agree
    select count(*) into v_mismatch from private.schedule_planned_days(array[v_saver, v_mover], v_today - 1, v_today + 30) p
        where p.planned::text <> public.schedule_planned_day(p.staff_id, p.day)::text;
    if v_mismatch <> 0 then raise exception 'PROBE: private.schedule_planned_days differs from schedule_planned_day on % days', v_mismatch; end if;

    -- ---------------------------------------------------------------- 4. «Выйти раньше»
    select jsonb_object_agg(k::text, '{"intervals":[{"start":"09:00","end":"18:00"}],"breaks":[]}'::jsonb) into v_week from generate_series(1, 7) k;
    perform public.publish_staff_schedule(v_sick, v_biz, v_owner, 0, 'week', v_today, v_north, v_week);
    insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, reason, created_by)
        values (v_biz, v_sick, v_today - 3, v_today + 5, 'Probe sick', v_owner) returning id into v_absence;
    if public.schedule_effective_day(v_sick, v_today) ->> 'source' is distinct from 'absence' then raise exception 'PROBE: the absence is not in force'; end if;
    foreach v_user in array array[v_admin, v_stranger] loop
        v_text := pg_temp.refusal(format(c_end, v_user, v_biz, v_sick, v_absence));
        if v_text <> 'SCHEDULE_FORBIDDEN' then raise exception 'PROBE: ended early by %: %', v_user, v_text; end if;
    end loop;
    v_text := pg_temp.refusal(format(c_end, v_owner, v_biz, v_mover, v_absence));
    if v_text <> 'ABSENCE_NOT_FOUND' then raise exception 'PROBE: another master''s absence: %', v_text; end if;
    v_json := public.end_staff_absence_early(v_coowner, v_biz, v_sick, v_absence);
    v_rest := (v_json -> 'remainder' ->> 'id')::uuid;
    if (v_json ->> 'works_from')::date is distinct from v_today or (v_json -> 'remainder' ->> 'date_from')::date is distinct from v_today - 3
       or (v_json -> 'remainder' ->> 'date_to')::date is distinct from v_today - 1 then raise exception 'PROBE: ended early %', v_json; end if;
    if not exists (select 1 from public.staff_time_off where id = v_absence and cancelled_by = v_coowner and cancelled_at is not null)
       or not exists (select 1 from public.staff_time_off where id = v_rest and ended_early_from = v_absence and created_by = v_coowner
                          and reason = 'Probe sick' and cancelled_at is null) then raise exception 'PROBE: the history of the early end'; end if;
    if public.schedule_effective_day(v_sick, v_today) ->> 'source' = 'absence' or public.schedule_effective_day(v_sick, v_today + 5) ->> 'source' = 'absence'
       or public.schedule_effective_day(v_sick, v_today - 1) ->> 'source' is distinct from 'absence' then raise exception 'PROBE: the days after the early end'; end if;
    v_text := pg_temp.refusal(format(c_end, v_owner, v_biz, v_sick, v_absence));
    if v_text <> 'ABSENCE_CHANGED' then raise exception 'PROBE: ended twice: %', v_text; end if;
    -- 20261231340200: a business refusal, PT409; never 40001, which PostgREST retries without end.
    begin
        perform public.end_staff_absence_early(v_owner, v_biz, v_sick, v_absence);
        v_text := 'none';
    exception when others then v_text := sqlstate;
    end;
    if v_text <> 'PT409' then raise exception 'PROBE: the code of ended twice: %', v_text; end if;
    v_text := pg_temp.refusal(format(c_end, v_owner, v_biz, v_sick, v_rest));
    if v_text <> 'ABSENCE_OVER' then raise exception 'PROBE: the remainder ended again: %', v_text; end if;
    -- Starting today: cancelled whole. Starting later: that is «Отменить».
    insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, created_by) values (v_biz, v_sick, v_today, v_today + 1, v_owner) returning id into v_absence;
    v_json := public.end_staff_absence_early(v_owner, v_biz, v_sick, v_absence);
    if v_json -> 'remainder' is distinct from 'null'::jsonb or not exists (select 1 from public.staff_time_off where id = v_absence and cancelled_at is not null)
       or exists (select 1 from public.staff_time_off where ended_early_from = v_absence) then raise exception 'PROBE: an absence of today %', v_json; end if;
    insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, created_by) values (v_biz, v_sick, v_today + 3, v_today + 4, v_owner) returning id into v_absence;
    v_text := pg_temp.refusal(format(c_end, v_owner, v_biz, v_sick, v_absence));
    if v_text <> 'SCHEDULE_INVALID' then raise exception 'PROBE: a future absence ended early: %', v_text; end if;

    raise notice 'PROBE OK: the last saved week wins, a transfer moves the week and lists the bookings left behind, an absence ends early, both copies agree';
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: schedule step 8; rolled back' else 'PROBE FAILED: see the error above' end as probe;
