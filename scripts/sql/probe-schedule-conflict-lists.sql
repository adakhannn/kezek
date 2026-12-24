-- Probe of 20261231240000_schedule_conflict_lists and 20261231750000_past_visits_do_not_hold_the_schedule: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (synthetic
-- accounts, one business with two branches, two masters, their visits), always rolled back at the end; it locks no existing
-- row. Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-schedule-conflict-lists.sql
-- A client that runs one statement batch (the SQL editor) works too: the failure is an exception, the transaction is gone.
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid();
    v_admin2 uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_stranger uuid := gen_random_uuid();
    v_biz uuid := gen_random_uuid(); v_other_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_branch2 uuid := gen_random_uuid();
    v_staff uuid := gen_random_uuid(); v_staff2 uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid(); v_color uuid := gen_random_uuid();
    v_user uuid; v_day date; v_start timestamptz; v_open jsonb := '[{"start":"08:00","end":"22:00"}]';
    v_work jsonb := '{"intervals":[{"start":"08:00","end":"22:00"}],"breaks":[]}'; v_off jsonb := '{"intervals":[],"breaks":[]}';
    v_week jsonb; v_closed jsonb; v_json jsonb; v_rows jsonb; v_ids uuid[]; v_staff2_booking uuid; v_message text; v_detail text; v_case text;
    v_today date; v_master3 uuid := gen_random_uuid(); v_branch3 uuid := gen_random_uuid(); v_past uuid; v_now uuid;
begin
    if has_function_privilege('anon', 'public.schedule_conflict_bookings(uuid,uuid,uuid[])', 'execute')
       or has_function_privilege('authenticated', 'public.schedule_conflict_bookings(uuid,uuid,uuid[])', 'execute')
       or not has_function_privilege('service_role', 'public.schedule_conflict_bookings(uuid,uuid,uuid[])', 'execute')
       or has_function_privilege('authenticated', 'private.schedule_conflict_detail(uuid[])', 'execute')
       or has_function_privilege('anon', 'public.publish_staff_schedule(uuid,uuid,uuid,bigint,text,date,uuid,jsonb,smallint)', 'execute')
       or has_function_privilege('authenticated', 'public.replace_branch_schedule(uuid,uuid,uuid,jsonb)', 'execute')
       or has_function_privilege('authenticated', 'public.transfer_staff_home(uuid,uuid,uuid,uuid,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.replace_branch_schedule(uuid,uuid,uuid,jsonb)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;

    foreach v_user in array array[v_owner, v_coowner, v_admin, v_admin2, v_master, v_client, v_stranger] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.profiles(id, full_name) values (v_client, 'Probe Client') on conflict (id) do update set full_name = excluded.full_name;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz, v_owner, 'Probe schedule', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 2),
        (v_other_biz, v_stranger, 'Probe other', 'probe-' || left(v_other_biz::text, 13), false, 'Asia/Bishkek', 1);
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
    insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active) values
        (v_cut, v_biz, v_branch, 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true), (v_color, v_biz, v_branch, 'Окрашивание', 'Боёо', 'Color', 30, 100, 100, true);
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, b, d, v_open, '[]' from unnest(array[v_branch, v_branch2]) b cross join generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from)
        values (v_biz, v_staff2, v_branch, (now() at time zone 'Asia/Bishkek')::date);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_staff2, v_biz, v_branch, 'week', (now() at time zone 'Asia/Bishkek')::date, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;

    v_day := (now() at time zone 'Asia/Bishkek')::date + 2;
    select jsonb_object_agg(k::text, v_work) into v_week from generate_series(1, 7) k;
    v_json := public.publish_staff_schedule(v_staff, v_biz, v_owner, 0, 'week', v_day - 2, v_branch, v_week);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the first week %', v_json; end if;
    -- 23 visits of half an hour in a row: more than a list shows. The first has two services and a client with an account only.
    for n in 0..22 loop
        v_start := (v_day + time '08:00' + n * interval '30 minutes') at time zone 'Asia/Bishkek';
        insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name, client_phone)
        values (v_biz, v_branch, v_cut, v_staff, v_start, v_start + interval '30 minutes', 'confirmed',
                case when n = 0 then v_client end, case when n > 0 then 'Probe ' || n end, case when n > 0 then '+996555000111' end)
        returning array_append(v_ids, id) into v_ids;
    end loop;
    insert into public.booking_services(booking_id, service_id, duration_min, order_index) select v_ids[1], v_color, 15, 2
        where not exists (select 1 from public.booking_services where booking_id = v_ids[1] and service_id = v_color);
    insert into public.booking_services(booking_id, service_id, duration_min, order_index) select v_ids[1], v_cut, 15, 1
        where not exists (select 1 from public.booking_services where booking_id = v_ids[1] and service_id = v_cut);
    v_start := (v_day + time '10:00') at time zone 'Asia/Bishkek';
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name, client_phone)
        values (v_biz, v_branch, v_cut, v_staff2, v_start, v_start + interval '30 minutes', 'confirmed', 'Probe second', '+996555000112')
        returning id into v_staff2_booking;

    -- A single day and a week: the first 20 by time, the full count, nothing saved.
    foreach v_case in array array['day', 'week'] loop
        v_json := public.publish_staff_schedule(v_staff, v_biz, v_owner, 1, v_case, v_day, v_branch,
            case v_case when 'day' then jsonb_build_object('day', v_off) else (select jsonb_object_agg(k::text, v_off) from generate_series(1, 7) k) end);
        if v_json ->> 'error' is distinct from 'SCHEDULE_BOOKING_CONFLICT' or v_json ->> 'total' is distinct from '23'
           or jsonb_array_length(v_json -> 'conflicts') is distinct from 20 or (v_json -> 'conflicts' -> 0 ->> 'id')::uuid is distinct from v_ids[1]
           or (v_json -> 'conflicts' -> 19 ->> 'id')::uuid is distinct from v_ids[20] or v_json -> 'conflicts' -> 0 ->> 'start_at' is null then
            raise exception 'PROBE: % refusal %', v_case, v_json;
        end if;
    end loop;

    -- An absence, the hours of the branch: the same message as before, ids in the DETAIL, no names.
    select jsonb_agg(jsonb_build_object('day_of_week', d, 'intervals', '[]'::jsonb, 'breaks', '[]'::jsonb)) into v_closed from generate_series(0, 6) d;
    foreach v_case in array array['absence', 'absence command', 'branch'] loop
        v_message := null; v_detail := null;
        begin
            case v_case
                when 'absence' then insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, created_by) values (v_biz, v_staff, v_day, v_day, v_owner);
                when 'absence command' then perform public.create_staff_absence(v_owner, v_biz, v_staff, v_day, v_day + 3, 'probe', false);
                else perform public.replace_branch_schedule(v_biz, v_branch, v_owner, v_closed);
            end case;
        exception when raise_exception then get stacked diagnostics v_message = message_text, v_detail = pg_exception_detail;
        end;
        -- The hours of the branch hold the visit of the second master too.
        if v_message is distinct from 'SCHEDULE_BOOKING_CONFLICT' or v_detail::jsonb ->> 'total' is distinct from (case v_case when 'branch' then '24' else '23' end)
           or (v_detail::jsonb -> 'ids' ->> 0)::uuid is distinct from v_ids[1]
           or jsonb_array_length(v_detail::jsonb -> 'ids') > 20 or v_detail like '%Probe%' then
            raise exception 'PROBE: % refusal % %', v_case, v_message, v_detail;
        end if;
    end loop;
    if (select max(revision) from public.staff_schedule_versions where staff_id = v_staff) <> 1
       or exists (select 1 from public.staff_time_off where staff_id = v_staff) or (select branch_id from public.staff where id = v_staff2) <> v_branch
       or exists (select 1 from public.branch_working_hours where branch_id = v_branch and intervals <> v_open) then
        raise exception 'PROBE: a refused change was saved';
    end if;
    -- A transfer is no longer refused by bookings (20261231340000): it goes through and names the bookings it leaves
    -- uncovered in its answer, in the shape of the DETAIL above (the count and the first ids, no names).
    v_json := public.transfer_staff_home(v_staff2, v_biz, v_owner, v_branch, v_branch2);
    if v_json ->> 'note' is distinct from 'HOME_BRANCH_CHANGED_SCHEDULE_MOVED'
       or v_json -> 'left_bookings' is distinct from jsonb_build_object('total', 1, 'ids', jsonb_build_array(v_staff2_booking))
       or v_json::text like '%Probe%' or (select branch_id from public.staff where id = v_staff2) is distinct from v_branch2 then
        raise exception 'PROBE: transfer answer %', v_json;
    end if;

    -- The rows of the list, and who gets them.
    v_rows := public.schedule_conflict_bookings(v_owner, v_biz, v_ids);
    if jsonb_array_length(v_rows) is distinct from 20 or v_rows -> 0 ->> 'timezone' is distinct from 'Asia/Bishkek' or v_rows -> 0 ->> 'client_name' is distinct from 'Probe Client' or v_rows -> 1 ->> 'client_name' is distinct from 'Probe 1'
       or v_rows -> 0 ->> 'staff_name' is distinct from 'Probe Master' or jsonb_array_length(v_rows -> 0 -> 'services') is distinct from 2
       or v_rows -> 0 -> 'services' -> 1 ->> 'name_en' is distinct from 'Color' or v_rows -> 1 -> 'services' -> 0 ->> 'name_ky' is distinct from 'Чач кыркуу'
       or v_rows::text like '%996555%' then
        raise exception 'PROBE: rows %', left(v_rows::text, 900);
    end if;
    if jsonb_array_length(public.schedule_conflict_bookings(v_coowner, v_biz, v_ids[1:3])) is distinct from 3
       or jsonb_array_length(public.schedule_conflict_bookings(v_admin, v_biz, v_ids[1:3])) is distinct from 3 then
        raise exception 'PROBE: a manager or the branch admin does not see the list';
    end if;
    if public.schedule_conflict_bookings(v_master, v_biz, v_ids[1:2] || v_staff2_booking) @? ('$[*] ? (@.id == "' || v_staff2_booking || '")')::jsonpath
       or public.schedule_conflict_bookings(v_admin2, v_biz, v_ids) <> '[]'::jsonb
       or public.schedule_conflict_bookings(v_client, v_biz, v_ids) <> '[]'::jsonb
       or public.schedule_conflict_bookings(v_stranger, v_biz, v_ids) <> '[]'::jsonb
       or public.schedule_conflict_bookings(v_stranger, v_other_biz, v_ids) <> '[]'::jsonb
       or public.schedule_conflict_bookings(null, v_biz, v_ids) <> '[]'::jsonb then
        raise exception 'PROBE: a client is shown to someone who may not open the booking';
    end if;

    -- 20261231750000: today asks only about visits that are not over. The other business lives where it is 11:xx now.
    update public.businesses set tz = (select name from pg_timezone_names where name ~ '^Etc/GMT[-+][0-9]+$'
        and extract(hour from now() at time zone name) = 11 order by name limit 1) where id = v_other_biz;
    select (now() at time zone tz)::date into v_today from public.businesses where id = v_other_biz;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch3, v_other_biz, 'Probe 3', true);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active) values (v_master3, v_other_biz, v_branch3, 'Probe Third', true);
    insert into public.services(biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (v_other_biz, v_branch3, 'Стрижка', 30, 100, 100, true);
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_other_biz, v_branch3, d, v_open, '[]' from generate_series(0, 6) d;
    v_json := public.publish_staff_schedule(v_master3, v_other_biz, v_stranger, 0, 'week', v_today, v_branch3, v_week);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: the week of today %', v_json; end if;
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name)
        select v_other_biz, v_branch3, id, v_master3, now() - interval '70 minutes', now() - interval '40 minutes', 'confirmed', 'Probe past'
          from public.services where branch_id = v_branch3 returning id into v_past;
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name)
        select v_other_biz, v_branch3, id, v_master3, now() - interval '10 minutes', now() + interval '20 minutes', 'confirmed', 'Probe now'
          from public.services where branch_id = v_branch3 returning id into v_now;
    v_json := public.publish_staff_schedule(v_master3, v_other_biz, v_stranger, 1, 'day', v_today, v_branch3, jsonb_build_object('day', v_off));
    if v_json ->> 'error' is distinct from 'SCHEDULE_BOOKING_CONFLICT' or v_json ->> 'total' is distinct from '1'
       or (v_json -> 'conflicts' -> 0 ->> 'id')::uuid is distinct from v_now then
        raise exception 'PROBE: the visit that goes on now must refuse, the one that is over must not: %', v_json;
    end if;
    update public.bookings set status = 'cancelled' where id = v_now;
    v_json := public.publish_staff_schedule(v_master3, v_other_biz, v_stranger, 1, 'day', v_today, v_branch3, jsonb_build_object('day', v_off));
    if not coalesce((v_json ->> 'ok')::boolean, false) then raise exception 'PROBE: a visit that is over holds the day: %', v_json; end if;
    update public.bookings set status = 'paid' where id = v_past;

    raise notice 'PROBE OK: grants, day, week, absence, branch hours and transfer name the bookings (first 20 and the count), nothing refused is saved, only who may open a booking sees it, a visit that is over refuses nothing';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: schedule conflict lists; rolled back' else 'PROBE FAILED: see the error above' end as probe;
