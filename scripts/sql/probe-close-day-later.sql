-- Probe of 20261231280000_close_day_with_bookings («Закрыть и решить позже»): for the live database after the migration, and in CI on the
-- full chain (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (synthetic
-- accounts, one business with two branches, two masters, their visits), always rolled back at the end; it locks no existing row and
-- queues no reminder. Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-close-day-later.sql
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
    v_master uuid := gen_random_uuid(); v_stranger uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_branch2 uuid := gen_random_uuid();
    v_staff uuid := gen_random_uuid(); v_staff2 uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_today date := (now() at time zone 'Asia/Bishkek')::date; v_day date := (now() at time zone 'Asia/Bishkek')::date + 2;
    v_open jsonb := '[{"start":"08:00","end":"22:00"}]'; v_work jsonb := '{"intervals":[{"start":"08:00","end":"22:00"}],"breaks":[]}';
    v_off jsonb := '{"intervals":[],"breaks":[]}'; v_week jsonb; v_json jsonb; v_text text; v_before text;
    v_first uuid; v_second uuid; v_third uuid; v_later uuid; v_old uuid; v_hold uuid; v_absence uuid;
    c_book constant text := 'insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name, client_phone, expires_at)
        values (%L, %L, %L, %L, %L::timestamp at time zone ''Asia/Bishkek'', %L::timestamp at time zone ''Asia/Bishkek'' + interval ''30 minutes'', %L, ''web'', ''Probe'', ''+996555000111'', %L) returning id';
begin
    if has_function_privilege('anon', 'public.bookings_to_decide(uuid,uuid,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.bookings_to_decide(uuid,uuid,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.bookings_to_decide(uuid,uuid,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.booking_day_closed(uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.booking_day_closed(uuid)', 'execute')
       or has_function_privilege('anon', 'public.create_staff_absence(uuid,uuid,uuid,date,date,text,boolean,boolean)', 'execute')
       or has_function_privilege('authenticated', 'public.create_staff_absence(uuid,uuid,uuid,date,date,text,boolean,boolean)', 'execute')
       or not has_function_privilege('service_role', 'public.create_staff_absence(uuid,uuid,uuid,date,date,text,boolean,boolean)', 'execute')
       or to_regprocedure('public.create_staff_absence(uuid,uuid,uuid,date,date,text,boolean)') is not null
       or has_function_privilege('authenticated', 'private.booking_on_closed_day(uuid,uuid,timestamptz,timestamptz)', 'execute')
       or has_function_privilege('service_role', 'private.schedule_keeps_booking(uuid,uuid,timestamptz,timestamptz)', 'execute')
       or has_table_privilege('authenticated', 'public.staff_time_off', 'insert, update, delete') then
        raise exception 'PROBE: grants differ';
    end if;

    foreach v_user in array array[v_owner, v_coowner, v_admin, v_admin2, v_master, v_stranger] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit)
        values (v_biz, v_owner, 'Probe close', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 2);
    -- Where the billing is launched (prod) the free plan allows two masters and one branch: a trial of a bigger plan.
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select v_biz, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe 1', true), (v_branch2, v_biz, 'Probe 2', true);
    -- A second owner by the role owner (the business-wide role admin was retired in 20261231510000).
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, id from public.roles where key = 'owner';
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_admin), (v_branch2, v_admin2);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (v_staff, v_biz, v_branch, 'Probe Master', v_master, true), (v_staff2, v_biz, v_branch, 'Probe Second', null, true);
    insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active)
        values (v_cut, v_biz, v_branch, 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true);
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, b, d, v_open, '[]' from unnest(array[v_branch, v_branch2]) b cross join generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff2, v_branch, v_today);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_staff2, v_biz, v_branch, 'week', v_today, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;
    select jsonb_object_agg(k::text, v_work) into v_week from generate_series(1, 7) k;
    v_json := public.publish_staff_schedule(v_staff, v_biz, v_owner, 0, 'week', v_today, v_branch, v_week);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the first week %', v_json; end if;

    -- The first master: two visits on the first closed day, one on the third, one after. The second one: a visit and a hold.
    execute format(c_book, v_biz, v_branch, v_cut, v_staff, v_day + time '10:00', v_day + time '10:00', 'confirmed', null) into v_first;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff, v_day + time '12:00', v_day + time '12:00', 'confirmed', null) into v_second;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff, v_day + 2 + time '10:00', v_day + 2 + time '10:00', 'confirmed', null) into v_third;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff, v_day + 3 + time '10:00', v_day + 3 + time '10:00', 'confirmed', null) into v_later;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff2, v_day + time '10:00', v_day + time '10:00', 'confirmed', null) into v_old;
    execute format(c_book, v_biz, v_branch, v_cut, v_staff2, v_day + time '15:00', v_day + time '15:00', 'hold', now() + interval '2 minutes') into v_hold;
    v_before := (select string_agg(md5(b::text), ',' order by b.id) from public.bookings b where b.biz_id = v_biz)
        || (select count(*) from public.booking_notification_outbox o join public.bookings b on b.id = o.booking_id where b.biz_id = v_biz);

    -- 1. Without the parameter the refusal is the old one. The master, a branch admin and a stranger cannot close with it either, nor write it past the command.
    v_text := pg_temp.refusal(format('select public.create_staff_absence(%L, %L, %L, %L, %L, null)', v_owner, v_biz, v_staff, v_day, v_day + 2));
    if v_text <> 'SCHEDULE_BOOKING_CONFLICT' then raise exception 'PROBE: an ordinary absence: %', v_text; end if;
    foreach v_user in array array[v_master, v_admin, v_stranger] loop
        v_text := pg_temp.refusal(format('select public.create_staff_absence(%L, %L, %L, %L, %L, null, false, true)', v_user, v_biz, v_staff, v_day, v_day + 2));
        if v_text <> 'DAY_OFF_FORBIDDEN' then raise exception 'PROBE: not a manager closed the day: %', v_text; end if;
    end loop;
    v_text := pg_temp.refusal(format('insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, created_by, open_bookings_accepted) values (%L, %L, %L, %L, %L, true)',
        v_biz, v_staff, v_day, v_day, v_master));
    if v_text <> 'SCHEDULE_FORBIDDEN' then raise exception 'PROBE: the row of a master: %', v_text; end if;
    v_text := pg_temp.refusal(format('insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, created_by, kind, open_bookings_accepted) values (%L, %L, %L, %L, %L, ''day_off'', true)',
        v_biz, v_staff, v_day, v_day, v_owner));
    if v_text not like '%staff_time_off_open_bookings_absence%' then raise exception 'PROBE: a picked day off over bookings: %', v_text; end if;
    if public.bookings_to_decide(v_owner, v_biz) ->> 'total' is distinct from '0' then raise exception 'PROBE: a list before any day is closed'; end if;

    -- 2. A manager closes three days of one master and a day of the other: the visits stay as they were, no message is queued.
    v_json := public.create_staff_absence(v_coowner, v_biz, v_staff, v_day, v_day + 2, 'probe', false, true);
    if v_json ->> 'ok' is distinct from 'true' or v_json ->> 'open_bookings' is distinct from '3' then raise exception 'PROBE: closing the days %', v_json; end if;
    v_absence := (v_json ->> 'id')::uuid;
    v_json := public.create_staff_absence(v_owner, v_biz, v_staff2, v_day, v_day, null, false, true);
    if v_json ->> 'open_bookings' is distinct from '1' then raise exception 'PROBE: closing the day of the second master %', v_json; end if;
    v_json := public.create_staff_absence(v_owner, v_biz, v_staff2, v_day + 5, v_day + 5, null, false, true);
    if v_json ->> 'open_bookings' is distinct from '0' or exists (select 1 from public.staff_time_off where id = (v_json ->> 'id')::uuid and open_bookings_accepted) then
        raise exception 'PROBE: an empty day is marked %', v_json;
    end if;
    if v_before <> (select string_agg(md5(b::text), ',' order by b.id) from public.bookings b where b.biz_id = v_biz)
        || (select count(*) from public.booking_notification_outbox o join public.bookings b on b.id = o.booking_id where b.biz_id = v_biz) then
        raise exception 'PROBE: closing touched a booking or queued a message';
    end if;

    -- 3. Nothing new lands there: a booking, a hold being confirmed, a move, a later end. A visit that ended earlier is not new.
    foreach v_user in array array[v_staff, v_staff2] loop
        v_text := pg_temp.refusal(format(c_book, v_biz, v_branch, v_cut, v_user, v_day + time '17:00', v_day + time '17:00', 'confirmed', null));
        if v_text <> 'SCHEDULE_OUTSIDE_WORKING_HOURS' then raise exception 'PROBE: a new booking on a closed day: %', v_text; end if;
        if exists (select 1 from public.resolve_staff_day(v_user, v_day) r where jsonb_array_length(r.intervals) > 0) then raise exception 'PROBE: the closed day has hours'; end if;
    end loop;
    v_text := pg_temp.refusal(format('update public.bookings set status = ''confirmed'', expires_at = null where id = %L', v_hold));
    if v_text <> 'SCHEDULE_OUTSIDE_WORKING_HOURS' then raise exception 'PROBE: a hold confirmed on a closed day: %', v_text; end if;
    v_text := pg_temp.refusal(format('select public.move_booking_by_business(%L, %L, %L, %L, %L, %L, ''mistake'')', gen_random_uuid(), v_later, v_biz, v_owner, v_staff,
        (v_day + time '16:00') at time zone 'Asia/Bishkek'));
    if v_text = 'none' then raise exception 'PROBE: a visit moved onto a closed day'; end if;
    v_text := pg_temp.refusal(format('update public.bookings set end_at = end_at + interval ''15 minutes'' where id = %L', v_first));
    if v_text <> 'SCHEDULE_OUTSIDE_WORKING_HOURS' then raise exception 'PROBE: a visit made longer on a closed day: %', v_text; end if;
    update public.bookings set end_at = end_at - interval '5 minutes' where id in (v_first, v_old);

    -- 4. «Нужно решить»: the visits of the closed days, earliest first, for the managers of their branch only, without a phone.
    v_json := public.bookings_to_decide(v_owner, v_biz);
    if v_json ->> 'total' is distinct from '4' or jsonb_array_length(v_json -> 'bookings') is distinct from 4 or (v_json -> 'bookings' -> 3 ->> 'id')::uuid is distinct from v_third
       or (v_json -> 'bookings' -> 3 ->> 'staff_id')::uuid is distinct from v_staff or v_json -> 'bookings' -> 3 ->> 'branch_name' is distinct from 'Probe 1'
       or v_json -> 'bookings' -> 3 ->> 'can_move' is distinct from 'true' or v_json -> 'bookings' -> 3 ->> 'queue' is distinct from 'false' or v_json -> 'bookings' -> 3 ->> 'client_name' is distinct from 'Probe'
       or v_json::text like '%996555%' or v_json::text like '%' || v_later || '%' or v_json::text like '%' || v_hold || '%' then
        raise exception 'PROBE: the list %', left(v_json::text, 900);
    end if;
    if public.bookings_to_decide(v_coowner, v_biz) ->> 'total' is distinct from '4' or public.bookings_to_decide(v_admin, v_biz) ->> 'total' is distinct from '4' then
        raise exception 'PROBE: a manager or the branch admin does not see the list';
    end if;
    if public.bookings_to_decide(v_owner, v_biz, v_staff) ->> 'total' is distinct from '3' or public.bookings_to_decide(v_owner, v_biz, v_staff2) ->> 'total' is distinct from '1' then
        raise exception 'PROBE: the list of one master';
    end if;
    foreach v_user in array array[v_admin2, v_master, v_stranger, null] loop
        v_json := public.bookings_to_decide(v_user, v_biz);
        if v_json <> '{"total":0,"bookings":[]}'::jsonb then raise exception 'PROBE: the list is shown to %', coalesce(v_user::text, 'nobody'); end if;
    end loop;

    -- 5. Reminders: the worker's question, the same rule in the queue, the days of the business's time zone.
    if not public.booking_day_closed(v_first) or not public.booking_day_closed(v_old) or public.booking_day_closed(v_later) or public.booking_day_closed(gen_random_uuid()) then
        raise exception 'PROBE: booking_day_closed';
    end if;
    if pg_get_functiondef('public.enqueue_booking_reminders(integer)'::regprocedure) not like '%private.booking_on_closed_day(%' then raise exception 'PROBE: reminders ignore closed days'; end if;
    if not private.booking_on_closed_day(v_staff, v_biz, (v_day + time '00:10') at time zone 'Asia/Bishkek', (v_day + time '00:40') at time zone 'Asia/Bishkek')
       or private.booking_on_closed_day(v_staff, v_biz, (v_day - 1 + time '23:00') at time zone 'Asia/Bishkek', v_day::timestamp at time zone 'Asia/Bishkek')
       or private.booking_on_closed_day(v_staff, v_biz, (v_day + 3)::timestamp at time zone 'Asia/Bishkek', (v_day + 3 + time '00:30') at time zone 'Asia/Bishkek') then
        raise exception 'PROBE: the edges of the closed days';
    end if;

    -- 6. The visits left there do not stop the same week, branch hours and a later day; a change that would lose them is still refused.
    v_json := public.publish_staff_schedule(v_staff, v_biz, v_owner, 1, 'week', v_today, v_branch, v_week);
    if v_json ->> 'ok' is distinct from 'true' then raise exception 'PROBE: an unrelated week %', v_json; end if;
    v_json := public.publish_staff_schedule(v_staff, v_biz, v_owner, 2, 'day', v_day, v_branch, jsonb_build_object('day', v_off));
    if v_json ->> 'total' is distinct from '2' then raise exception 'PROBE: the plan under the absence lost its visits %', v_json; end if;
    perform public.replace_branch_schedule(v_biz, v_branch, v_owner,
        (select jsonb_agg(jsonb_build_object('day_of_week', d, 'intervals', v_open, 'breaks', '[]'::jsonb)) from generate_series(0, 6) d));
    -- A transfer away from the visits is no longer refused (20261231340000): it names them in its answer. Undone at once, so the
    -- rest of the probe sees the master where he was.
    begin
        v_json := public.transfer_staff_home(v_staff2, v_biz, v_owner, v_branch, v_branch2);
        raise exception using errcode = 'PRBUN', message = v_json::text;
    exception when sqlstate 'PRBUN' then v_json := sqlerrm::jsonb;
    end;
    if v_json ->> 'note' is distinct from 'HOME_BRANCH_CHANGED_SCHEDULE_MOVED'
       or v_json -> 'left_bookings' is distinct from jsonb_build_object('total', 2, 'ids', jsonb_build_array(v_old, v_hold))
       or (select branch_id from public.staff where id = v_staff2) is distinct from v_branch then
        raise exception 'PROBE: a transfer away from the visits: %', v_json;
    end if;

    -- 7. Decided one by one: moved, cancelled, the rest by opening the days again.
    perform public.move_booking_by_business(gen_random_uuid(), v_first, v_biz, v_owner, v_staff, (v_day + 3 + time '12:00') at time zone 'Asia/Bishkek', 'master_unavailable');
    if public.bookings_to_decide(v_owner, v_biz) ->> 'total' is distinct from '3' then raise exception 'PROBE: a moved visit stays in the list'; end if;
    perform public.cancel_booking_by_business(v_second, v_biz, v_owner, 'mistake', null);
    if public.bookings_to_decide(v_owner, v_biz) ->> 'total' is distinct from '2' then raise exception 'PROBE: a cancelled visit stays in the list'; end if;
    update public.staff_time_off set cancelled_at = now(), cancelled_by = v_owner where id = v_absence;
    v_json := public.bookings_to_decide(v_owner, v_biz);
    if v_json ->> 'total' is distinct from '1' or (v_json -> 'bookings' -> 0 ->> 'id')::uuid is distinct from v_old or public.booking_day_closed(v_third)
       or not public.schedule_contains_booking(v_staff, v_branch, (v_day + 2 + time '10:00') at time zone 'Asia/Bishkek', (v_day + 2 + time '10:30') at time zone 'Asia/Bishkek') then
        raise exception 'PROBE: after the days are open again %', v_json;
    end if;

    raise notice 'PROBE OK: only a manager closes a day over bookings, nothing new lands there, the visits are listed until moved, cancelled or the day is open again, reminders wait';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: close the day and decide later; rolled back' else 'PROBE FAILED: see the error above' end as probe;
