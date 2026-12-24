-- Probe of 20261231310000_branch_closures (a branch closed for dates): for the live database after the migration, and in CI on the full
-- chain (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (synthetic accounts, two
-- businesses, three branches, two masters, their visits), always rolled back at the end; it locks no existing row and queues no reminder.
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-branch-closures.sql
-- A client that runs one statement batch (the SQL editor) works too: the failure is an exception, the transaction is gone.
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

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_admin2 uuid := gen_random_uuid();
    v_master uuid := gen_random_uuid(); v_stranger uuid := gen_random_uuid(); v_user uuid; v_role text; v_fn text;
    v_biz uuid := gen_random_uuid(); v_far uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_branch2 uuid := gen_random_uuid(); v_branch3 uuid := gen_random_uuid();
    v_staff uuid := gen_random_uuid(); v_staff2 uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid(); v_cut2 uuid := gen_random_uuid();
    v_today date := (now() at time zone 'Asia/Bishkek')::date; v_day date := (now() at time zone 'Asia/Bishkek')::date + 2;
    v_open jsonb := '[{"start":"08:00","end":"22:00"}]'; v_work jsonb := '{"intervals":[{"start":"08:00","end":"22:00"}],"breaks":[]}';
    v_week jsonb; v_json jsonb; v_text text; v_before text; v_days text;
    v_first uuid; v_second uuid; v_later uuid; v_south uuid; v_old uuid; v_hold uuid; v_ids uuid[];
    c_book constant text := 'insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name, client_phone, expires_at)
        values (%L, %L, %L, %L, %L::timestamp at time zone ''Asia/Bishkek'', %L::timestamp at time zone ''Asia/Bishkek'' + interval ''30 minutes'', %L, ''web'', ''Probe'', ''+996555000111'', %L) returning id';
    c_close constant text := 'select public.close_branches(%L, %L, %L, %L, %L, %L, %L)';
begin
    foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
        if has_table_privilege(v_role, 'public.branch_closures', 'select, insert, update, delete, truncate') then raise exception 'PROBE: % reads or writes the table', v_role; end if;
        foreach v_fn in array array['public.close_branches(uuid,uuid,uuid[],date,date,text,boolean)', 'public.open_branch_closures(uuid,uuid,uuid[])',
            'public.branch_closures_for_manager(uuid,uuid)', 'public.branch_closures_ahead(uuid[],date)'] loop
            if has_function_privilege(v_role, v_fn, 'execute') <> (v_role = 'service_role') then raise exception 'PROBE: grants of % for %', v_fn, v_role; end if;
        end loop;
        if has_function_privilege(v_role, 'private.booking_in_closed_branch(uuid,uuid,timestamptz,timestamptz)', 'execute')
           or has_function_privilege(v_role, 'private.branch_closure_on(uuid,date)', 'execute') then raise exception 'PROBE: private functions for %', v_role; end if;
    end loop;
    if not (select relrowsecurity from pg_class where oid = 'public.branch_closures'::regclass) then raise exception 'PROBE: RLS is off'; end if;

    foreach v_user in array array[v_owner, v_coowner, v_admin, v_admin2, v_master, v_stranger] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz, v_owner, 'Probe branches', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 2), (v_far, v_stranger, 'Probe far', 'probe-' || left(v_far::text, 13), false, 'Asia/Bishkek', 1);
    -- Where the billing is launched (prod) the free plan allows two masters and one branch: a trial of a bigger plan.
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select b, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p cross join unnest(array[v_biz, v_far]) b where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe 1', true), (v_branch2, v_biz, 'Probe 2', true), (v_branch3, v_far, 'Probe 3', true);
    -- A second owner by the role owner (the business-wide role admin was retired in 20261231510000).
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, id from public.roles where key = 'owner';
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_admin), (v_branch2, v_admin2);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (v_staff, v_biz, v_branch, 'Probe Master', v_master, true), (v_staff2, v_biz, v_branch, 'Probe Second', null, true);
    insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active) values
        (v_cut, v_biz, v_branch, 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true), (v_cut2, v_biz, v_branch2, 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true), (v_cut, v_staff2, true), (v_cut2, v_staff, true) on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, b, d, v_open, '[]' from unnest(array[v_branch, v_branch2]) b cross join generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff2, v_branch, v_today);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_staff2, v_biz, v_branch, 'week', v_today, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;
    select jsonb_object_agg(k::text, v_work) into v_week from generate_series(1, 7) k;
    v_json := public.publish_staff_schedule(v_staff, v_biz, v_owner, 0, 'week', v_today, v_branch, v_week);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the week %', v_json; end if;
    -- The same master is in the second branch the day after.
    v_json := public.publish_staff_schedule(v_staff, v_biz, v_owner, 1, 'day', v_day + 1, v_branch2, jsonb_build_object('day', v_work));
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the day in the other branch %', v_json; end if;
    v_days := (select string_agg(public.schedule_effective_day(s, v_today + i)::text, '|' order by s, i) from unnest(array[v_staff, v_staff2]) s, generate_series(0, 9) i);

    -- Two visits of the first master on the closed day, one a week later, one in the other branch; a visit and a hold of the second master.
    execute format(c_book, v_biz, v_branch, v_cut, v_staff, v_day + time '10:00', v_day + time '10:00', 'confirmed', null) into v_first;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff, v_day + time '12:00', v_day + time '12:00', 'confirmed', null) into v_second;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff, v_day + 4 + time '10:00', v_day + 4 + time '10:00', 'confirmed', null) into v_later;
    execute format(c_book, v_biz, v_branch2, v_cut2, v_staff, v_day + 1 + time '10:00', v_day + 1 + time '10:00', 'confirmed', null) into v_south;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff2, v_day + time '10:00', v_day + time '10:00', 'confirmed', null) into v_old;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff2, v_day + time '15:00', v_day + time '15:00', 'hold', now() + interval '2 minutes') into v_hold;
    v_before := (select string_agg(md5(b::text), ',' order by b.id) from public.bookings b where b.biz_id = v_biz)
        || (select count(*) from public.booking_notification_outbox o join public.bookings b on b.id = o.booking_id where b.biz_id = v_biz);
    if not exists (select 1 from public.get_public_branch_starts_v1(v_branch, v_day, 1) s where s.start_at is not null) then raise exception 'PROBE: no free time before the closure'; end if;

    -- 1. Not for a master, an administrator of this or the other branch, a stranger, nobody; not for a branch of another business; not over bookings by mistake.
    foreach v_user in array array[v_master, v_admin, v_admin2, v_stranger, null] loop
        v_text := pg_temp.refusal(format(c_close, v_user, v_biz, array[v_branch], v_day, v_day, null, true));
        if v_text <> 'SCHEDULE_FORBIDDEN' then raise exception 'PROBE: closed by %: %', coalesce(v_user::text, 'nobody'), v_text; end if;
    end loop;
    v_text := pg_temp.refusal(format(c_close, v_owner, v_biz, array[v_branch, v_branch3], v_day, v_day, null, true));
    if v_text <> 'SCHEDULE_INVALID_BRANCH' then raise exception 'PROBE: the branch of another business: %', v_text; end if;
    v_text := pg_temp.refusal(format(c_close, v_owner, v_biz, null, v_day, v_day + 1, null, false));
    if v_text <> 'SCHEDULE_BOOKING_CONFLICT' or exists (select 1 from public.branch_closures where biz_id = v_biz) then raise exception 'PROBE: closed over bookings: %', v_text; end if;

    -- 2. A manager closes one branch for two days: the visits stay as they were, no message is queued.
    v_json := public.close_branches(v_coowner, v_biz, array[v_branch], v_day, v_day + 1, 'Probe repair', true);
    if v_json ->> 'open_bookings' is distinct from '4' or jsonb_array_length(v_json -> 'ids') is distinct from 1 then raise exception 'PROBE: closing %', v_json; end if;
    v_ids := array(select x::uuid from jsonb_array_elements_text(v_json -> 'ids') x);
    if v_before <> (select string_agg(md5(b::text), ',' order by b.id) from public.bookings b where b.biz_id = v_biz)
        || (select count(*) from public.booking_notification_outbox o join public.bookings b on b.id = o.booking_id where b.biz_id = v_biz) then
        raise exception 'PROBE: closing touched a booking or queued a message';
    end if;

    -- 3. Nobody finds free time there and nothing lands there; the other branch works, with the same master.
    if exists (select 1 from public.get_public_branch_starts_v1(v_branch, v_day, 2)) then raise exception 'PROBE: the public page offers a closed branch'; end if;
    if not exists (select 1 from public.get_public_branch_starts_v1(v_branch, v_day + 2, 1) s where s.start_at is not null)
       or not exists (select 1 from public.get_public_branch_starts_v1(v_branch2, v_day + 1, 1) s where s.start_at is not null) then raise exception 'PROBE: an open day or branch is closed'; end if;
    if exists (select 1 from public.get_free_slots_service_day_v2(v_biz, v_cut, v_day, 200, 15, v_staff)) then raise exception 'PROBE: slots in a closed branch'; end if;
    foreach v_user in array array[v_staff, v_staff2] loop
        v_text := pg_temp.refusal(format(c_book, v_biz, v_branch, v_cut, v_user, v_day + time '17:00', v_day + time '17:00', 'confirmed', null));
        if v_text <> 'SCHEDULE_OUTSIDE_WORKING_HOURS' then raise exception 'PROBE: a new booking: %', v_text; end if;
        v_text := pg_temp.refusal(format(c_book, v_biz, v_branch, v_cut, v_user, v_day + time '17:00', v_day + time '17:00', 'hold', now() + interval '2 minutes'));
        if v_text <> 'SCHEDULE_OUTSIDE_WORKING_HOURS' then raise exception 'PROBE: a new hold: %', v_text; end if;
    end loop;
    v_text := pg_temp.refusal(format('update public.bookings set status = ''confirmed'', expires_at = null where id = %L', v_hold));
    if v_text <> 'SCHEDULE_OUTSIDE_WORKING_HOURS' then raise exception 'PROBE: a hold confirmed: %', v_text; end if;
    v_text := pg_temp.refusal(format('select public.move_booking_by_business(%L, %L, %L, %L, %L, %L, ''mistake'')', gen_random_uuid(), v_later, v_biz, v_owner, v_staff,
        (v_day + time '16:00') at time zone 'Asia/Bishkek'));
    if v_text = 'none' then raise exception 'PROBE: a visit moved into a closed branch'; end if;
    v_json := public.schedule_effective_day(v_staff, v_day);
    if v_json ->> 'branch_closed' is distinct from 'true' or (v_json ->> 'branch_closed_until')::date is distinct from v_day + 1 or v_json ->> 'branch_closed_note' is distinct from 'Probe repair'
       or v_json ->> 'source' is distinct from 'week' or v_json -> 'intervals' is distinct from '[]' then raise exception 'PROBE: the day of the master %', v_json; end if;
    if public.read_staff_schedule_draft(v_staff, v_biz, v_day, 'day') -> 'days' -> 'day' -> 'intervals' is distinct from v_open then raise exception 'PROBE: the form lost the plan of the day'; end if;
    if jsonb_array_length(public.schedule_effective_day(v_staff, v_day + 1) -> 'intervals') = 0 then raise exception 'PROBE: the other branch is closed too'; end if;

    -- 4. «Нужно решить» and the reminders.
    v_json := public.bookings_to_decide(v_owner, v_biz);
    if v_json ->> 'total' is distinct from '3' or v_json -> 'bookings' -> 0 ->> 'branch_closed' is distinct from 'true' or v_json::text like '%' || v_south || '%' or v_json::text like '%' || v_later || '%'
       or public.bookings_to_decide(v_admin, v_biz) ->> 'total' is distinct from '3' then raise exception 'PROBE: the list %', left(v_json::text, 700); end if;
    foreach v_user in array array[v_admin2, v_master, v_stranger, null] loop
        if public.bookings_to_decide(v_user, v_biz) ->> 'total' is distinct from '0' then raise exception 'PROBE: the list is shown to %', coalesce(v_user::text, 'nobody'); end if;
    end loop;
    if not public.booking_day_closed(v_first) or not public.booking_day_closed(v_old) or public.booking_day_closed(v_later) or public.booking_day_closed(v_south) then raise exception 'PROBE: booking_day_closed'; end if;
    if pg_get_functiondef('public.enqueue_booking_reminders(integer)'::regprocedure) not like '%private.booking_in_closed_branch(%' then raise exception 'PROBE: reminders ignore closed branches'; end if;

    -- 5. The lists of the cabinet and of the clients; all branches over an older closure add only the open days.
    v_json := public.close_branches(v_owner, v_biz, null, v_day, v_day + 2, null, true);
    if jsonb_array_length(v_json -> 'ids') is distinct from 2 or v_json ->> 'open_bookings' is distinct from '1' then raise exception 'PROBE: all branches %', v_json; end if;
    v_ids := v_ids || array(select x::uuid from jsonb_array_elements_text(v_json -> 'ids') x);
    if pg_temp.refusal(format(c_close, v_owner, v_biz, array[v_branch], v_day, v_day + 2, null, true)) <> 'BRANCH_ALREADY_CLOSED' then raise exception 'PROBE: closed twice'; end if;
    if jsonb_array_length(public.branch_closures_for_manager(v_coowner, v_biz) -> 'items') is distinct from 3 or jsonb_array_length(public.branch_closures_ahead(array[v_branch], v_day)) is distinct from 2
       or pg_temp.refusal(format('select public.branch_closures_for_manager(%L, %L)', v_admin, v_biz)) <> 'SCHEDULE_FORBIDDEN'
       or (public.schedule_effective_day(v_staff2, v_day) ->> 'branch_closed_until')::date is distinct from v_day + 2 then raise exception 'PROBE: the lists of closures'; end if;

    -- 6. Decided one by one, then the branches are open again: every day is what it was and contains its visits.
    perform public.move_booking_by_business(gen_random_uuid(), v_first, v_biz, v_owner, v_staff, (v_day + 4 + time '12:00') at time zone 'Asia/Bishkek', 'master_unavailable');
    perform public.cancel_booking_by_business(v_old, v_biz, v_owner, 'mistake', null);
    if public.bookings_to_decide(v_owner, v_biz) ->> 'total' is distinct from '2' then raise exception 'PROBE: settled visits stay in the list'; end if;
    if pg_temp.refusal(format('select public.open_branch_closures(%L, %L, %L)', v_stranger, v_far, v_ids)) <> 'BRANCH_CLOSURE_NOT_FOUND'
       or pg_temp.refusal(format('select public.open_branch_closures(%L, %L, %L)', v_admin, v_biz, v_ids)) <> 'SCHEDULE_FORBIDDEN' then raise exception 'PROBE: opened by somebody else'; end if;
    v_json := public.open_branch_closures(v_coowner, v_biz, v_ids);
    if v_json ->> 'opened' is distinct from '3' or public.bookings_to_decide(v_owner, v_biz) ->> 'total' is distinct from '0'
       or v_days <> (select string_agg(public.schedule_effective_day(s, v_today + i)::text, '|' order by s, i) from unnest(array[v_staff, v_staff2]) s, generate_series(0, 9) i)
       or not public.schedule_contains_booking(v_staff, v_branch, (v_day + time '12:00') at time zone 'Asia/Bishkek', (v_day + time '12:30') at time zone 'Asia/Bishkek') then
        raise exception 'PROBE: the schedule after opening differs';
    end if;

    raise notice 'PROBE OK: only a manager closes a branch, nothing new lands there, the other branch works, the visits are listed until settled, opening gives every day back';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: branch closures; rolled back' else 'PROBE FAILED: see the error above' end as probe;
