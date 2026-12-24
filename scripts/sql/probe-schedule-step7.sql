-- Probe of step 7 of docs/design/SCHEDULE_SIMPLIFICATION.md: 20261231350000_schedule_cycles (cycle_length, the publication of a
-- shift cycle) and 20261231350100_schedule_cycle_days (both copies of the day calculation, the week form, the transfer).
-- For the live database after the two files.
-- Safe to run any time: short timeouts, only rows it creates itself (synthetic accounts, one business, two branches, five masters,
-- one visit), always rolled back at the end; it locks no existing row and queues no message.
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-schedule-step7.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

create function pg_temp.refusal(p_sql text) returns text language plpgsql as $$
declare v_message text := 'none';
begin
    begin
        execute p_sql;
    exception when others then v_message := sqlstate || ' ' || sqlerrm;
    end;
    return v_message;
end $$;

-- The plan of a day as one text: branch, source, hours and breaks.
create function pg_temp.plan(p_staff uuid, p_day date) returns text language sql as $$
    select concat_ws(' ', d ->> 'branch_id', d ->> 'source', d -> 'intervals', d -> 'breaks') from public.schedule_planned_day(p_staff, p_day) d
$$;

-- N days of a cycle: the first p_work work p_hours (a JSON day), the rest off.
create function pg_temp.cycle(p_length int, p_work int, p_hours jsonb) returns jsonb language sql as $$
    select jsonb_object_agg(k::text, case when k <= p_work then p_hours else '{"intervals":[],"breaks":[]}'::jsonb end) from generate_series(1, p_length) k
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_user uuid; v_role text;
    v_biz uuid := gen_random_uuid(); v_north uuid := gen_random_uuid(); v_south uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_two uuid := gen_random_uuid(); v_three uuid := gen_random_uuid(); v_mixed uuid := gen_random_uuid(); v_mover uuid := gen_random_uuid();
    v_busy uuid := gen_random_uuid();
    v_today date := (now() at time zone 'Asia/Bishkek')::date; v_day date; v_new_year date;
    v_hours constant jsonb := '{"intervals":[{"start":"09:00","end":"20:00"}],"breaks":[{"start":"13:00","end":"14:00"}]}';
    v_json jsonb; v_text text; v_week jsonb; v_booking uuid; v_count int; v_rev bigint;
    c_publish constant text := 'select public.publish_staff_schedule(%L, %L, %L, %s, %L, %L, %L, %L, %s::smallint)';
    c_book constant text := 'insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name, client_phone)
        values (%L, %L, %L, %L, %L::timestamp at time zone ''Asia/Bishkek'', %L::timestamp at time zone ''Asia/Bishkek'' + interval ''30 minutes'', ''confirmed'', ''web'', ''Probe'', ''+996555000111'') returning id';
begin
    -- ---------------------------------------------------------------- 0. the publication: one signature, service role only
    if to_regprocedure('public.publish_staff_schedule(uuid,uuid,uuid,bigint,text,date,uuid,jsonb)') is not null then
        raise exception 'PROBE: the eight-argument publish_staff_schedule is still there';
    end if;
    foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
        if has_function_privilege(v_role, 'public.publish_staff_schedule(uuid,uuid,uuid,bigint,text,date,uuid,jsonb,smallint)', 'execute') <> (v_role = 'service_role') then
            raise exception 'PROBE: grants of publish_staff_schedule for %', v_role;
        end if;
    end loop;

    foreach v_user in array array[v_owner, v_coowner, v_admin] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz, v_owner, 'Probe step 7', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 2);
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select v_biz, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values (v_north, v_biz, 'Probe North', true), (v_south, v_biz, 'Probe South', true);
    -- A second owner by the role owner (the business-wide role admin was retired in 20261231510000).
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, id from public.roles where key = 'owner';
    insert into public.branch_admins(branch_id, user_id) values (v_north, v_admin), (v_south, v_admin);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (v_two, v_biz, v_north, 'Probe Two', null, true), (v_three, v_biz, v_south, 'Probe Three', null, true),
        (v_mixed, v_biz, v_north, 'Probe Mixed', null, true), (v_mover, v_biz, v_north, 'Probe Mover', null, true),
        (v_busy, v_biz, v_north, 'Probe Busy', null, true);
    insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active) values
        (v_cut, v_biz, v_north, 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_busy, true) on conflict do nothing;
    -- North is open 08:00-22:00 every day; South 10:00-18:00 with a 12:00-12:30 lunch, closed on Sundays.
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_north, d, '[{"start":"08:00","end":"22:00"}]', '[]' from generate_series(0, 6) d;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_south, d, case when d = 0 then '[]' else '[{"start":"10:00","end":"18:00"}]' end::jsonb,
               case when d = 0 then '[]' else '[{"start":"12:00","end":"12:30"}]' end::jsonb from generate_series(0, 6) d;

    -- ---------------------------------------------------------------- 1. refusals
    -- Who: as for a week (schedule_actor_can_manage); a branch administrator has no schedule.
    v_text := pg_temp.refusal(format(c_publish, v_two, v_biz, v_admin, 0, 'week', v_today, v_north, pg_temp.cycle(4, 2, v_hours), 4));
    if v_text <> '42501 SCHEDULE_FORBIDDEN' then raise exception 'PROBE: published by a branch administrator: %', v_text; end if;
    foreach v_text in array array[
        format(c_publish, v_two, v_biz, v_owner, 0, 'week', v_today, v_north, pg_temp.cycle(1, 1, v_hours), 1),
        format(c_publish, v_two, v_biz, v_owner, 0, 'week', v_today, v_north, pg_temp.cycle(29, 2, v_hours), 29),
        format(c_publish, v_two, v_biz, v_owner, 0, 'week', v_today, v_north, pg_temp.cycle(5, 2, v_hours), 4),
        format(c_publish, v_two, v_biz, v_owner, 0, 'week', v_today, v_north, pg_temp.cycle(7, 2, v_hours), 4),
        format(c_publish, v_two, v_biz, v_owner, 0, 'day', v_today, v_north, jsonb_build_object('day', v_hours), 4),
        format(c_publish, v_two, v_biz, v_owner, 0, 'week', v_today - 1, v_north, pg_temp.cycle(4, 2, v_hours), 4)] loop
        if pg_temp.refusal(v_text) <> '22023 SCHEDULE_INVALID' then raise exception 'PROBE: accepted or refused otherwise: % -> %', v_text, pg_temp.refusal(v_text); end if;
    end loop;
    -- Outside every opening range of the branch (South opens 10:00-18:00 at most).
    v_text := pg_temp.refusal(format(c_publish, v_three, v_biz, v_owner, 0, 'week', v_today, v_south,
        pg_temp.cycle(6, 3, '{"intervals":[{"start":"07:00","end":"12:00"}],"breaks":[]}'), 6));
    if v_text <> '22023 SCHEDULE_OUTSIDE_BRANCH_HOURS' then raise exception 'PROBE: a cycle outside the branch: %', v_text; end if;
    v_text := pg_temp.refusal(format(c_publish, v_two, v_biz, v_owner, 5, 'week', v_today, v_north, pg_temp.cycle(4, 2, v_hours), 4));
    if v_text <> 'PT409 SCHEDULE_STALE' then raise exception 'PROBE: a stale revision: %', v_text; end if;

    -- ---------------------------------------------------------------- 2. 2/2 for 400 days, over a month and a year boundary
    v_json := public.publish_staff_schedule(v_two, v_biz, v_owner, 0, 'week', v_today, v_north, pg_temp.cycle(4, 2, v_hours), 4::smallint);
    if not (v_json ->> 'ok')::boolean or (select cycle_length from public.staff_schedule_versions where id = (v_json ->> 'id')::uuid) <> 4 then
        raise exception 'PROBE: 2/2 not saved %', v_json;
    end if;
    v_new_year := make_date(extract(year from v_today)::int + 1, 1, 1);
    for i in 0 .. 399 loop
        v_day := v_today + i;
        v_text := pg_temp.plan(v_two, v_day);
        if v_text <> v_north || ' week ' || (case when i % 4 < 2 then '[{"end": "20:00", "start": "09:00"}] [{"end": "14:00", "start": "13:00"}]' else '[] []' end) then
            raise exception 'PROBE: 2/2 on % (day % of the cycle): %', v_day, i % 4 + 1, v_text;
        end if;
    end loop;
    -- The days around the new year follow the count from the start, not the calendar.
    if (pg_temp.plan(v_two, v_new_year - 1) like '%[] []') = ((v_new_year - 1 - v_today) % 4 < 2)
       or (pg_temp.plan(v_two, v_new_year) like '%[] []') = ((v_new_year - v_today) % 4 < 2) then
        raise exception 'PROBE: 2/2 around the new year';
    end if;
    -- The week form gets the cycle and its day 1.
    v_json := public.read_staff_schedule_draft(v_two, v_biz, v_today + 10, 'week');
    if (v_json ->> 'cycleLength')::int is distinct from 4 or (v_json ->> 'cycleStart')::date is distinct from v_today or v_json -> 'days' -> '3' -> 'intervals' is distinct from '[]'::jsonb
       or v_json ->> 'source' is distinct from 'week' then raise exception 'PROBE: the cycle form %', v_json; end if;
    if public.read_staff_schedule_draft(v_mixed, v_biz, v_today, 'week') ? 'cycleLength' then raise exception 'PROBE: a master without a cycle got one'; end if;

    -- ---------------------------------------------------------------- 3. an absence, a branch closure, a day changed by hand win over the cycle
    insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, reason, created_by) values (v_biz, v_two, v_today + 1, v_today + 1, 'Probe sick', v_owner);
    if public.schedule_effective_day(v_two, v_today + 1) ->> 'source' is distinct from 'absence' or public.schedule_effective_day(v_two, v_today) -> 'intervals' = '[]'::jsonb then
        raise exception 'PROBE: an absence over the cycle';
    end if;
    insert into public.branch_closures(biz_id, branch_id, date_from, date_to, created_by) values (v_biz, v_north, v_today + 4, v_today + 4, v_owner);
    v_json := public.schedule_effective_day(v_two, v_today + 4);
    if not coalesce((v_json ->> 'branch_closed')::boolean, false) or v_json -> 'intervals' is distinct from '[]'::jsonb or v_json ->> 'source' is distinct from 'week'
       or public.schedule_planned_day(v_two, v_today + 4) -> 'intervals' = '[]'::jsonb then raise exception 'PROBE: a closed branch over the cycle %', v_json; end if;
    v_json := public.publish_staff_schedule(v_two, v_biz, v_owner, 1, 'day', v_today + 2, v_north, '{"day":{"intervals":[{"start":"10:00","end":"12:00"}],"breaks":[]}}'::jsonb);
    if pg_temp.plan(v_two, v_today + 2) <> v_north || ' day [{"end": "12:00", "start": "10:00"}] []' then raise exception 'PROBE: a day over the cycle: %', pg_temp.plan(v_two, v_today + 2); end if;
    v_json := public.reset_staff_schedule_day(v_two, v_biz, v_owner, 2, v_today + 2);
    if pg_temp.plan(v_two, v_today + 2) <> v_north || ' week [] []' then raise exception 'PROBE: back to the cycle: %', pg_temp.plan(v_two, v_today + 2); end if;

    -- ---------------------------------------------------------------- 4. 3/3 cut to the branch on the viewed day
    v_json := public.publish_staff_schedule(v_three, v_biz, v_owner, 0, 'week', v_today + 1, v_south,
        pg_temp.cycle(6, 3, '{"intervals":[{"start":"10:00","end":"18:00"}],"breaks":[{"start":"15:00","end":"15:15"}]}'), 6::smallint);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: 3/3 not saved %', v_json; end if;
    for i in 0 .. 30 loop
        v_day := v_today + i;
        v_text := pg_temp.plan(v_three, v_day);
        if i = 0 then
            if v_text <> v_south || ' unconfigured [] []' then raise exception 'PROBE: 3/3 before its start: %', v_text; end if;
        elsif (i - 1) % 6 >= 3 or extract(dow from v_day) = 0 then
            if public.schedule_effective_day(v_three, v_day) -> 'intervals' is distinct from '[]'::jsonb then raise exception 'PROBE: 3/3 works on % (off or Sunday)', v_day; end if;
        elsif v_text <> v_south || ' week [{"end": "18:00", "start": "10:00"}] [{"end": "15:15", "start": "15:00"}, {"end": "12:30", "start": "12:00"}]' then
            raise exception 'PROBE: 3/3 working day %: %', v_day, v_text;
        end if;
    end loop;

    -- ---------------------------------------------------------------- 5. the last save wins between a week and a cycle
    select jsonb_object_agg(k::text, '{"intervals":[{"start":"10:00","end":"11:00"}],"breaks":[]}'::jsonb) into v_week from generate_series(1, 7) k;
    perform public.publish_staff_schedule(v_mixed, v_biz, v_owner, 0, 'week', v_today, v_north, v_week);
    -- A cycle saved later from day 10 takes over on its date; a week saved after it from day 5 wins from day 5 on, the cycle never starts.
    perform public.publish_staff_schedule(v_mixed, v_biz, v_owner, 1, 'week', v_today + 10, v_north, pg_temp.cycle(2, 1, v_hours), 2::smallint);
    if pg_temp.plan(v_mixed, v_today + 9) <> v_north || ' week [{"end": "11:00", "start": "10:00"}] []'
       or pg_temp.plan(v_mixed, v_today + 10) <> v_north || ' week [{"end": "20:00", "start": "09:00"}] [{"end": "14:00", "start": "13:00"}]'
       or pg_temp.plan(v_mixed, v_today + 11) <> v_north || ' week [] []' then raise exception 'PROBE: a planned cycle after a week'; end if;
    if (public.read_staff_schedule_draft(v_mixed, v_biz, v_today, 'week') ? 'cycleLength')
       or (public.read_staff_schedule_draft(v_mixed, v_biz, v_today + 10, 'week') ->> 'cycleLength')::int is distinct from 2 then raise exception 'PROBE: the form of a planned cycle'; end if;
    select jsonb_object_agg(k::text, '{"intervals":[{"start":"12:00","end":"13:00"}],"breaks":[]}'::jsonb) into v_week from generate_series(1, 7) k;
    perform public.publish_staff_schedule(v_mixed, v_biz, v_owner, 2, 'week', v_today + 5, v_north, v_week);
    if pg_temp.plan(v_mixed, v_today + 11) <> v_north || ' week [{"end": "13:00", "start": "12:00"}] []' then raise exception 'PROBE: a week saved after the cycle'; end if;

    -- ---------------------------------------------------------------- 6. a cycle that would leave a visit outside refuses
    v_json := public.publish_staff_schedule(v_busy, v_biz, v_owner, 0, 'week', v_today, v_north, pg_temp.cycle(2, 2, v_hours), 2::smallint);
    execute format(c_book, v_biz, v_north, v_cut, v_busy, v_today + 3 + time '10:00', v_today + 3 + time '10:00') into v_booking;
    v_json := public.publish_staff_schedule(v_busy, v_biz, v_owner, 1, 'week', v_today, v_north, pg_temp.cycle(2, 1, v_hours), 2::smallint);
    if (v_json ->> 'ok')::boolean or v_json ->> 'error' is distinct from 'SCHEDULE_BOOKING_CONFLICT' or v_json -> 'conflicts' -> 0 ->> 'id' is distinct from v_booking::text then
        raise exception 'PROBE: a cycle over a visit %', v_json;
    end if;
    if (select count(*) from public.staff_schedule_versions where staff_id = v_busy) <> 1 then raise exception 'PROBE: the refused cycle was kept'; end if;

    -- ---------------------------------------------------------------- 7. a transfer moves a cycle with its phase
    -- A 3-day cycle that started 5 days ago (written as the publication would have then), work on its day 1 only.
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by, cycle_length)
        values (v_mover, v_biz, v_north, 'week', v_today - 5, pg_temp.cycle(3, 1, '{"intervals":[{"start":"08:00","end":"21:00"}],"breaks":[]}'), 1, v_owner, 3);
    v_json := public.transfer_staff_home(v_mover, v_biz, v_owner, v_north, v_south);
    if v_json ->> 'note' is distinct from 'HOME_BRANCH_CHANGED_SCHEDULE_MOVED' or (v_json ->> 'moved_weeks')::int is distinct from 1 then raise exception 'PROBE: the transfer %', v_json; end if;
    select revision into v_rev from public.staff_schedule_versions where staff_id = v_mover and kind = 'week' and branch_id = v_south and cycle_length = 3 and effective_from = v_today;
    if v_rev is null then raise exception 'PROBE: the moved cycle is not saved from today in South'; end if;
    for i in 0 .. 20 loop
        v_day := v_today + i;
        v_text := pg_temp.plan(v_mover, v_day);
        if (v_day - (v_today - 5)) % 3 = 0 and extract(dow from v_day) <> 0 then
            if v_text <> v_south || ' week [{"end": "18:00", "start": "10:00"}] [{"end": "12:30", "start": "12:00"}]' then raise exception 'PROBE: moved cycle, working %: %', v_day, v_text; end if;
        elsif public.schedule_effective_day(v_mover, v_day) -> 'intervals' is distinct from '[]'::jsonb then raise exception 'PROBE: moved cycle, off %: %', v_day, v_text;
        end if;
    end loop;
    -- Yesterday stays in North (the old row is not changed).
    if pg_temp.plan(v_mover, v_today - 2) not like v_north || ' week%' then raise exception 'PROBE: the past of the moved cycle: %', pg_temp.plan(v_mover, v_today - 2); end if;

    -- ---------------------------------------------------------------- 8. the two copies of the calculation agree
    select count(*) into v_count from private.schedule_planned_days(array[v_two, v_three, v_mixed, v_mover, v_busy], v_today - 6, v_today + 60) p
        where p.planned::text <> public.schedule_planned_day(p.staff_id, p.day)::text;
    if v_count <> 0 then raise exception 'PROBE: private.schedule_planned_days differs from schedule_planned_day on % days', v_count; end if;
    select count(*) into v_count from private.schedule_planned_days(array[v_two], v_new_year - 40, v_new_year + 40) p
        where p.planned::text <> public.schedule_planned_day(p.staff_id, p.day)::text;
    if v_count <> 0 then raise exception 'PROBE: the copies differ around the new year on % days', v_count; end if;

    raise notice 'PROBE OK: 2/2, 3/3 and a cycle of the owner are published, read in both copies alike, cut to the branch, under absences, closures and days; the last save wins; a transfer keeps the phase';
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: schedule step 7; rolled back' else 'PROBE FAILED: see the error above' end as probe;
