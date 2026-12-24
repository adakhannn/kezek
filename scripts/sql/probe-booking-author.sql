-- Probe of 20261231290000_booking_author: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (one synthetic business, its people and
-- visits), always rolled back at the end; it locks no existing row and sends nothing (the queued messages go with the rollback).
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-booking-author.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_desk uuid := gen_random_uuid(); v_master uuid := gen_random_uuid();
    v_client uuid := gen_random_uuid(); v_stranger uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_old uuid := gen_random_uuid(); v_booking uuid; v_request uuid; v_tz text; v_day date; v_payload jsonb; v_result jsonb; v_history jsonb; v_case record; v_message text;
    v_open jsonb := '[{"start":"00:00","end":"23:59"}]'; v_secret text := repeat('b', 64);
begin
    if has_function_privilege('authenticated', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.create_internal_booking_request(uuid,jsonb,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.walk_in_join(uuid,jsonb,uuid,text)', 'execute')
       or has_function_privilege('authenticated', 'public.booking_history(uuid,uuid)', 'execute')
       or has_function_privilege('service_role', 'private.booking_created_event(uuid,uuid,text,boolean)', 'execute')
       or not has_function_privilege('service_role', 'public.create_internal_booking_request(uuid,jsonb,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.walk_in_join(uuid,jsonb,uuid,text)', 'execute')
       or not has_function_privilege('service_role', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.booking_history(uuid,uuid)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;

    -- A time zone where it is the middle of the day now: the live queue needs some day left.
    select z into v_tz from unnest(array['Asia/Bishkek', 'UTC', 'America/New_York', 'Pacific/Auckland']) with ordinality x(z, n)
     where extract(hour from now() at time zone z) between 6 and 18 order by n limit 1;
    foreach v_user in array array[v_owner, v_coowner, v_desk, v_master, v_client, v_stranger] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.profiles(id, full_name) values (v_client, 'Probe Client'), (v_desk, 'Probe Desk')
        on conflict (id) do update set full_name = excluded.full_name;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz) values (v_biz, v_owner, 'Probe author', 'probe-' || left(v_biz::text, 13), true, v_tz);
    update public.businesses set walk_in_queue_mode = 'clients', walk_in_requires_shift = false, walk_in_join_radius_m = null where id = v_biz;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true);
    -- A second owner by the role owner (the business-wide role admin was retired in 20261231510000).
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, r.id from public.roles r where r.key = 'owner';
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_desk);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values (v_staff, v_biz, v_branch, 'Probe Master', v_master, true);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (v_cut, v_biz, v_branch, 'Стрижка', 15, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true) on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_biz, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
    v_day := (now() at time zone v_tz)::date;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff, v_branch, v_day);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_staff, v_biz, v_branch, 'week', v_day, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;

    -- Everyone who can make a booking, each way: who the history names. A repeat of the request writes nothing more.
    for v_case in select * from (values
        ('guest', null::uuid, 1, 'client', 'client', null), ('client', v_client, 2, 'client', 'client', null),
        ('internal', v_owner, 3, 'owner', 'cabinet', null), ('internal', v_coowner, 4, 'owner', 'cabinet', null),
        ('internal', v_desk, 5, 'branch_admin', 'cabinet', 'Probe Desk'), ('internal', v_master, 6, 'master', 'cabinet', 'Probe Master'),
        ('client_web', v_client, 7, 'client', 'queue', null), ('reception', v_desk, 8, 'branch_admin', 'queue', 'Probe Desk'),
        ('staff', v_master, 9, 'master', 'queue', 'Probe Master')) c(way, actor, n, role, via, name) loop
        v_request := gen_random_uuid();
        v_payload := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'service_id', v_cut, 'staff_id', v_staff, 'mode', 'simple', 'duration_min', 15,
            'start_at', (v_day + 2 + time '10:00' + v_case.n * interval '30 minutes') at time zone v_tz,
            'client_name', 'Probe Guest', 'client_phone', '+99655500013' || v_case.n, 'service_ids', jsonb_build_array(v_cut));
        for i in 1..2 loop
            v_result := case v_case.way
                when 'guest' then public.create_confirmed_booking(v_request, v_payload, v_secret, null)
                when 'client' then public.create_confirmed_booking(v_request, v_payload, null, v_client)
                when 'internal' then public.create_internal_booking_request(v_request, v_payload, v_case.actor)
                else public.walk_in_join(v_request, v_payload, v_case.actor, v_case.way) end;
        end loop;
        v_booking := coalesce(v_result ->> 'booking_id', v_result -> 'entry' ->> 'booking_id')::uuid;
        v_history := public.booking_history(v_booking, v_owner);
        if v_history -> 'created_by' is distinct from jsonb_build_object('actor_role', v_case.role, 'via', v_case.via, 'actor_name', v_case.name)
            and not (v_case.role = 'owner' and v_history -> 'created_by' ->> 'actor_role' = v_case.role and v_history -> 'created_by' ->> 'via' = v_case.via) then
            raise exception 'PROBE: % by % is remembered as %', v_case.way, v_case.role, v_history -> 'created_by';
        end if;
        if v_history -> 'events' is distinct from '[]'::jsonb then raise exception 'PROBE: the list got something an installed app may not know: %', v_history -> 'events'; end if;
        if (select count(*) from public.booking_events where booking_id = v_booking and kind = 'created' and actor_id is not distinct from v_case.actor) <> 1 then
            raise exception 'PROBE: % wrote another number of events or another author', v_case.way;
        end if;
    end loop;

    -- A booking of before this file has no author; a later change does not give it one.
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id)
        values (v_old, v_biz, v_branch, v_cut, v_staff, (v_day + 3 + time '10:00') at time zone v_tz, (v_day + 3 + time '10:15') at time zone v_tz, 'confirmed', v_client);
    perform public.cancel_booking_by_business(v_old, v_biz, v_coowner, 'mistake', null);
    v_history := public.booking_history(v_old, v_master);
    if v_history -> 'created_by' is distinct from 'null'::jsonb or jsonb_array_length(v_history -> 'events') is distinct from 1 or v_history -> 'events' -> 0 ->> 'kind' is distinct from 'cancelled' then
        raise exception 'PROBE: an old booking has another history: %', v_history;
    end if;

    -- A refused booking leaves nothing, and a stranger reads nothing.
    begin
        perform public.create_internal_booking_request(gen_random_uuid(), v_payload, v_stranger);
    exception when insufficient_privilege then v_message := sqlerrm;
    end;
    if v_message is distinct from 'BOOKING_FORBIDDEN' or exists (select 1 from public.booking_events where actor_id = v_stranger) then
        raise exception 'PROBE: a stranger was answered with %', v_message;
    end if;
    v_message := null;
    begin
        perform public.booking_history(v_old, v_stranger);
    exception when insufficient_privilege then v_message := sqlerrm;
    end;
    if v_message is distinct from 'BOOKING_FORBIDDEN' then raise exception 'PROBE: a stranger reads the history'; end if;

    raise notice 'PROBE OK: every way of booking names its author once, the list of events is as before, old bookings have no author';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: booking author; rolled back' else 'PROBE FAILED: see the error above' end as probe;
