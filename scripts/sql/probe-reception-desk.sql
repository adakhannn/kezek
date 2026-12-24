-- Probe of 20261231320000_reception_desk: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (two synthetic businesses, their people,
-- laptops and visits), always rolled back at the end; it locks no existing row and sends nothing (the queued messages go with the rollback).
-- The keys, the PIN races and the terms have a suite of their own: scripts/test-reception-desk-isolated.mjs.
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-reception-desk.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

-- What a command answered: 'ok …' or the message of its refusal. For this session only.
create function pg_temp.said(p_sql text) returns text language plpgsql as $$
declare v_answer text;
begin
    execute p_sql into v_answer;
    return 'ok ' || coalesce(v_answer, 'null');
exception when others then return sqlerrm;
end;
$$;
create function pg_temp.desk(p_key text, p_unlock uuid, p_command text, p_args jsonb) returns text language sql as $$
    select pg_temp.said(format('select public.desk_command(%L, %L, %L, %L)::text', p_key, p_unlock, p_command, p_args));
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_platform uuid := gen_random_uuid();
    v_other_owner uuid := gen_random_uuid(); v_user uuid; v_biz uuid := gen_random_uuid(); v_other_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_branch2 uuid := gen_random_uuid();
    v_other_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_staff2 uuid := gen_random_uuid(); v_far_staff uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_far_cut uuid := gen_random_uuid(); v_past uuid := gen_random_uuid(); v_past2 uuid := gen_random_uuid(); v_future uuid := gen_random_uuid(); v_next uuid := gen_random_uuid();
    v_far uuid := gen_random_uuid(); v_old uuid := gen_random_uuid(); v_new uuid;
    v_tz text := 'Asia/Bishkek'; v_today date := (now() at time zone 'Asia/Bishkek')::date; v_day date; v_at timestamptz; v_case record; v_text text; v_json jsonb; v_desk uuid; v_mine uuid; v_device uuid; v_payload jsonb;
    v_open jsonb := '[{"start":"00:00","end":"23:59"}]'; v_pin text := 'scrypt$' || repeat('a', 60); v_label text := repeat('a', 12); v_count integer;
    v_hash text[] := array(select encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex') from generate_series(1, 12)); v_key text := v_hash[1];
begin
    -- Grants: the tables are for nobody, not even the server; the functions are for the server.
    for v_text in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'desk\_%' loop
        if (select not c.relrowsecurity from pg_class c where c.oid = ('public.' || v_text)::regclass)
           or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_any_column_privilege(r, 'public.' || v_text, 'select,insert,update')
                or has_table_privilege(r, 'public.' || v_text, 'delete,truncate')) then raise exception 'PROBE: % is open', v_text; end if;
    end loop;
    for v_case in select p.oid::regprocedure::text as name, n.nspname as place from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname in ('public', 'private') and (p.proname ~ '(^|_)desk(_|$)') and p.proname <> 'administrator_desk' loop
        if has_function_privilege('anon', v_case.name, 'execute') or has_function_privilege('authenticated', v_case.name, 'execute')
           or has_function_privilege('service_role', v_case.name, 'execute') <> (v_case.place = 'public') then raise exception 'PROBE: grants of % differ', v_case.name; end if;
    end loop;

    foreach v_user in array array[v_owner, v_admin, v_master, v_client, v_platform, v_other_owner] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.user_global_roles(user_id, role_id) select v_platform, r.id from public.roles r where r.key = 'super_admin' and r.scope = 'platform';
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit, walk_in_queue_mode, walk_in_requires_shift) values
        (v_biz, v_owner, 'Probe desk', 'probe-' || left(v_biz::text, 13), true, v_tz, 5, 'staff', false),
        (v_other_biz, v_other_owner, 'Probe other', 'probe-' || left(v_other_biz::text, 13), false, v_tz, 5, 'off', false);
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select v_biz, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe 1', true), (v_branch2, v_biz, 'Probe 2', true), (v_other_branch, v_other_biz, 'Probe other', true);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (v_staff, v_biz, v_branch, 'Probe Master', v_master, true), (v_staff2, v_biz, v_branch, 'Probe Second', null, true), (v_far_staff, v_biz, v_branch2, 'Probe Far', null, true);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values
        (v_cut, v_biz, v_branch, 'Стрижка', 15, 100, 100, true), (v_far_cut, v_biz, v_branch2, 'Стрижка', 15, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true), (v_cut, v_staff2, true), (v_far_cut, v_far_staff, true) on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_biz, b, d, v_open, '[]' from generate_series(0, 6) d, unnest(array[v_branch, v_branch2]) b;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) select v_biz, s.id, s.branch_id, v_today - 60 from public.staff s where s.biz_id = v_biz;
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select s.id, v_biz, s.branch_id, 'week', v_today - 60, w.days, 1, private.day_off_system_actor()
          from public.staff s, (select jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)) as days from generate_series(1, 7) d) w where s.biz_id = v_biz;
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_admin);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    -- The flag is off: nothing can be connected, nobody has a PIN to set.
    perform public.desk_pair_start(v_hash[2], v_hash[3]);
    if public.desk_enabled(v_biz) or public.desk_overview(v_biz, v_owner, v_label) <> '{"enabled": false}'::jsonb or public.desk_pin_places(v_admin, v_label) <> '[]'::jsonb
       or pg_temp.said(format('select public.desk_pair_approve(%L, %L, %L, %L, %L)::text', v_biz, v_owner, v_hash[3], v_branch, 'Probe')) <> 'DESK_OFF'
       or pg_temp.said(format('select public.set_desk_pin(%L, %L, %L, %L)::text', v_biz, v_admin, v_pin, v_label)) <> 'DESK_PIN_NOT_YOURS'
       or pg_temp.said(format('select public.set_desk_enabled(%L, %L, true)::text', v_biz, v_owner)) <> 'DESK_FORBIDDEN' or not public.set_desk_enabled(v_biz, v_platform, true) then
        raise exception 'PROBE: the desk is there without the flag';
    end if;

    -- Only the owner of this business connects, marks and resets.
    for v_case in select * from (values ('the administrator', v_admin), ('the master', v_master), ('another owner', v_other_owner), ('the platform', v_platform), ('nobody', null::uuid)) c(who, actor) loop
        foreach v_text in array array[format('select public.desk_overview(%L, %L, %L)::text', v_biz, v_case.actor, v_label), format('select public.desk_pair_preview(%L, %L, %L)::text', v_biz, v_case.actor, v_hash[3]),
            format('select public.desk_pair_approve(%L, %L, %L, %L, %L)::text', v_biz, v_case.actor, v_hash[3], v_branch, 'Probe'), format('select public.set_desk_people(%L, %L, %L, array[%L]::uuid[], true)::text', v_biz, v_case.actor, v_branch, v_master),
            format('select public.reset_desk_pin(%L, %L, %L)::text', v_biz, v_case.actor, v_admin), format('select public.desk_device_change(%L, %L, %L, %L)::text', v_biz, v_case.actor, gen_random_uuid(), 'disconnect')] loop
            if pg_temp.said(v_text) <> 'DESK_OWNER_ONLY' then raise exception 'PROBE: % was answered %', v_case.who, pg_temp.said(v_text); end if;
        end loop;
    end loop;
    if pg_temp.said(format('select public.desk_pair_approve(%L, %L, %L, %L, %L)::text', v_biz, v_owner, v_hash[3], v_other_branch, 'Probe')) <> 'DESK_BRANCH'
       or pg_temp.said(format('select public.set_desk_people(%L, %L, %L, array[%L]::uuid[], true)::text', v_biz, v_owner, v_branch, v_client)) <> 'DESK_PERSON'
       or public.desk_pair_claim(v_hash[2], v_key) <> 'waiting' or not public.desk_pair_approve(v_biz, v_owner, v_hash[3], v_branch, 'Probe laptop')
       or public.desk_pair_claim(v_hash[2], v_key) <> 'connected' or public.desk_pair_claim(v_hash[2], v_key) <> 'connected' or public.desk_pair_claim(v_hash[2], v_hash[4]) <> 'expired' then
        raise exception 'PROBE: connecting differs';
    end if;
    perform public.set_desk_people(v_biz, v_owner, v_branch, array[v_master, v_owner], true);
    if pg_temp.said(format('select public.set_desk_pin(%L, %L, %L, %L)::text', v_biz, v_client, v_pin, v_label)) <> 'DESK_PIN_NOT_YOURS' or not public.set_desk_pin(v_biz, v_admin, v_pin, v_label)
       or not public.set_desk_pin(v_biz, v_master, v_pin, v_label) or not public.set_desk_pin(v_biz, v_owner, v_pin, v_label) then raise exception 'PROBE: whose PIN it is differs'; end if;
    v_json := public.desk_session(v_key, null, v_label);
    if v_json ->> 'status' is distinct from 'ready' or jsonb_array_length(v_json -> 'people') is distinct from 3 or v_json::text ~ 'scrypt|example.invalid|[0-9a-f]{64}' then raise exception 'PROBE: the laptop is told %', v_json; end if;
    if public.desk_overview(v_biz, v_owner, v_label)::text ~ 'scrypt|[0-9a-f]{64}' then raise exception 'PROBE: the owner is told a secret'; end if;

    -- Visits. Noon of a day, so that the probe does not depend on the hour it runs at.
    v_day := v_today + 2;
    v_at := (v_day + time '12:00') at time zone v_tz;
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name, client_phone) values
        (v_past, v_biz, v_branch, v_cut, v_staff2, v_at - interval '4 days', v_at - interval '4 days' + interval '15 minutes', 'confirmed', v_client, 'Probe Secret', '+996555000151'),
        (v_past2, v_biz, v_branch, v_cut, v_staff2, v_at - interval '4 days' + interval '1 hour', v_at - interval '4 days' + interval '75 minutes', 'confirmed', null, 'Probe Secret', '+996555000152'),
        (v_future, v_biz, v_branch, v_cut, v_staff2, v_at, v_at + interval '15 minutes', 'confirmed', null, 'Probe Secret', '+996555000153'),
        (v_next, v_biz, v_branch, v_cut, v_staff2, v_at + interval '1 hour', v_at + interval '75 minutes', 'confirmed', null, 'Probe Secret', '+996555000154'),
        (v_far, v_biz, v_branch2, v_far_cut, v_far_staff, v_at, v_at + interval '15 minutes', 'confirmed', null, 'Probe Secret', '+996555000155'),
        (v_old, v_biz, v_branch, v_cut, v_staff2, v_at - interval '10 days', v_at - interval '10 days' + interval '15 minutes', 'confirmed', null, 'Probe Secret', '+996555000156');

    -- The closed screen: hours and busy times, and nothing about the clients.
    v_json := public.desk_locked_day(v_key, v_day);
    if v_json::text ~ 'Secret|996|Стрижка|Probe Far' or v_json::text ~ v_future::text or v_json -> 'closed' is distinct from 'null'::jsonb
       or (select jsonb_array_length(s -> 'busy') from jsonb_array_elements(v_json -> 'staff') s where s ->> 'name' = 'Probe Second') <> 2 then raise exception 'PROBE: the closed screen shows %', v_json; end if;
    perform public.close_branches(v_owner, v_biz, array[v_branch], v_today + 20, v_today + 21, 'Ремонт', true);
    if public.desk_locked_day(v_key, v_today + 20) #>> '{closed,note}' is distinct from 'Ремонт' then raise exception 'PROBE: a closed branch looks open'; end if;

    -- Nothing works without an open screen: no unlock, a pending one, one of another laptop.
    v_desk := (public.desk_pin_attempt(v_key, v_admin, v_label) ->> 'unlock')::uuid;
    for v_case in select * from (values ('nothing', null::uuid), ('a made up one', gen_random_uuid()), ('an attempt that was not checked', v_desk)) c(what, unlock) loop
        if pg_temp.desk(v_key, v_case.unlock, 'booking_history', jsonb_build_object('p_booking_id', v_future)) <> 'DESK_LOCKED'
           or pg_temp.said(format('select public.desk_context(%L, %L)::text', v_key, v_case.unlock)) <> 'DESK_LOCKED' then raise exception 'PROBE: % opens the desk', v_case.what; end if;
    end loop;
    -- The number of an unlock in the transaction is only a pointer.
    perform set_config('kezek.desk_unlock', v_desk::text, true);
    if private.booking_team_access(v_master, v_biz, v_branch) then raise exception 'PROBE: an attempt gives access'; end if;
    if public.desk_pin_result(v_key, v_desk, true) ->> 'status' is distinct from 'open' then raise exception 'PROBE: the right PIN does not open'; end if;
    if private.booking_team_access(v_master, v_biz, v_branch) or private.booking_team_access(v_client, v_biz, v_branch) or not private.desk_actor(v_admin, v_branch)
       or private.desk_actor(v_admin, v_branch2) then raise exception 'PROBE: an open screen gives access to another person or branch'; end if;
    -- A wrong PIN is told to its person at the next unlock; a PIN of another secret is neither compared nor counted.
    if public.desk_pin_result(v_key, (public.desk_pin_attempt(v_key, v_owner, v_label) ->> 'unlock')::uuid, false) ->> 'left' is distinct from '4'
       or public.desk_pin_result(v_key, (public.desk_pin_attempt(v_key, v_owner, v_label) ->> 'unlock')::uuid, true) ->> 'missed' is distinct from '1'
       or public.desk_pin_attempt(v_key, v_owner, repeat('b', 12)) <> '{"status": "renew"}'::jsonb or (select failures from public.desk_pins where biz_id = v_biz and user_id = v_owner) <> 0
       then raise exception 'PROBE: the wrong PINs are not told, or another secret costs an attempt'; end if;
    perform set_config('kezek.desk_unlock', '', true);
    if private.desk_actor(v_admin, v_branch) then raise exception 'PROBE: the desk is open outside of its command'; end if;

    -- The same row for everybody: a master, the administrator and the owner work alike, only in this branch and on the days of the screen.
    for v_case in select * from (values ('the administrator', v_admin), ('a master', v_master), ('the owner', v_owner)) c(who, actor) loop
        v_desk := (public.desk_pin_attempt(v_key, v_case.actor, v_label) ->> 'unlock')::uuid;
        perform public.desk_pin_result(v_key, v_desk, true);
        if public.desk_context(v_key, v_desk) ->> 'user_id' is distinct from v_case.actor::text then raise exception 'PROBE: % opened it as somebody else', v_case.who; end if;
        v_text := pg_temp.desk(v_key, v_desk, 'booking_history', jsonb_build_object('p_booking_id', v_future));
        if v_text !~ '"can_cancel": true' or v_text !~ '"can_move": true' or v_text ~ '"can_decide": true|"can_request": true|"can_withdraw": true|996555' then raise exception 'PROBE: % sees %', v_case.who, v_text; end if;
        foreach v_user in array array[v_far, v_old, gen_random_uuid()] loop
            foreach v_text in array array['booking_history', 'booking_move_options', 'cancel_booking_by_business', 'move_booking_by_business', 'mark_booking_attendance_command', 'client_phone'] loop
                if pg_temp.desk(v_key, v_desk, v_text, jsonb_build_object('p_booking_id', v_user, 'p_biz_id', v_biz, 'p_actor_id', v_owner, 'p_day', v_day, 'p_reason_code', 'mistake', 'p_attended', true)) <> 'BOOKING_NOT_FOUND' then
                    raise exception 'PROBE: % reaches a booking that is not of this desk by %', v_case.who, v_text; end if;
            end loop;
        end loop;
        if pg_temp.desk(v_key, v_desk, 'cancel_booking_by_business', jsonb_build_object('p_booking_id', v_future)) <> 'BOOKING_REASON_INVALID'
           or pg_temp.desk(v_key, v_desk, 'close_branches', '{}') <> 'DESK_COMMAND' or pg_temp.desk(v_key, v_desk, 'delete_booking', '{}') <> 'DESK_COMMAND' then raise exception 'PROBE: % runs too much', v_case.who; end if;
        if (pg_temp.desk(v_key, v_desk, 'get_free_slots_service_day_v2', jsonb_build_object('p_service_id', v_cut, 'p_day', v_day, 'p_staff_id', v_staff2, 'p_biz_id', v_other_biz))) not like 'ok [{%'
           or pg_temp.desk(v_key, v_desk, 'get_free_slots_service_day_v2', jsonb_build_object('p_service_id', v_far_cut, 'p_day', v_day, 'p_staff_id', v_far_staff)) <> 'ok []' then
            raise exception 'PROBE: the free times of % differ', v_case.who; end if;
        if pg_temp.desk(v_key, v_desk, 'walk_in_staff_queue', '{}') not like 'ok {%' then raise exception 'PROBE: % does not see the queue: %', v_case.who, pg_temp.desk(v_key, v_desk, 'walk_in_staff_queue', '{}'); end if;
    end loop;

    -- A master at the desk: not their own visits, by name, «у стойки». The author and the place in the request are not read.
    v_mine := (public.desk_pin_attempt(v_key, v_master, v_label) ->> 'unlock')::uuid;
    perform public.desk_pin_result(v_key, v_mine, true);
    select count(*) into v_count from public.bookings;
    v_payload := jsonb_build_object('biz_id', v_other_biz, 'branch_id', v_branch2, 'service_id', v_cut, 'staff_id', v_staff2, 'mode', 'simple', 'duration_min', 15, 'start_at', v_at + interval '3 hours', 'client_name', 'Probe Guest', 'client_phone', '+996555000157');
    v_json := public.desk_command(v_key, v_mine, 'create_internal_booking_request', jsonb_build_object('p_request_id', gen_random_uuid(), 'p_actor_id', v_owner, 'p_payload', v_payload));
    v_new := (v_json ->> 'booking_id')::uuid;
    if (select b.biz_id::text || b.branch_id from public.bookings b where b.id = v_new) is distinct from v_biz::text || v_branch or (select count(*) from public.bookings) <> v_count + 1 then raise exception 'PROBE: the desk booked elsewhere'; end if;
    if pg_temp.desk(v_key, v_mine, 'create_internal_booking_request', jsonb_build_object('p_request_id', gen_random_uuid(), 'p_payload', v_payload || jsonb_build_object('client_id', v_client))) <> 'BOOKING_CLIENT_NOT_ALLOWED'
       or pg_temp.desk(v_key, v_mine, 'create_internal_booking_request', jsonb_build_object('p_request_id', gen_random_uuid(), 'p_payload', v_payload || jsonb_build_object('start_at', v_at + interval '70 days'))) <> 'BOOKING_TOO_FAR_AHEAD'
       or pg_temp.desk(v_key, v_mine, 'create_internal_booking_request', jsonb_build_object('p_request_id', gen_random_uuid(), 'p_payload', v_payload || jsonb_build_object('service_id', v_far_cut, 'staff_id', v_far_staff))) like 'ok%'
       or pg_temp.desk(v_key, v_mine, 'create_internal_booking_request', jsonb_build_object('p_request_id', gen_random_uuid(), 'p_payload', v_payload || jsonb_build_object('start_at', (v_today + 20 + time '12:00') at time zone v_tz))) like 'ok%' then
        raise exception 'PROBE: the desk books what it must not'; end if;
    if pg_temp.desk(v_key, v_mine, 'move_booking_by_business', jsonb_build_object('p_request_id', gen_random_uuid(), 'p_booking_id', v_next, 'p_actor_id', v_owner, 'p_new_staff', v_staff2, 'p_new_start', v_at + interval '5 hours', 'p_reason_code', 'mistake', 'p_client_told', true)) not like 'ok {%'
       or pg_temp.desk(v_key, v_mine, 'cancel_booking_by_business', jsonb_build_object('p_booking_id', v_future, 'p_actor_id', v_owner, 'p_reason_code', 'client_asked')) not like 'ok {%' then raise exception 'PROBE: a master at the desk does not move or cancel: %', pg_temp.desk(v_key, v_mine, 'move_booking_by_business', jsonb_build_object('p_request_id', gen_random_uuid(), 'p_booking_id', v_next, 'p_new_staff', v_staff2, 'p_new_start', v_at + interval '6 hours', 'p_reason_code', 'mistake', 'p_client_told', true)); end if;
    perform public.desk_command(v_key, v_mine, 'mark_booking_attendance_command', jsonb_build_object('p_booking_id', v_past, 'p_attended', true));
    update public.bookings set promotion_applied = '{"promotion_title":"Probe","discount_amount":10,"final_amount":90}'::jsonb where id = v_past;
    v_json := public.desk_command(v_key, v_mine, 'mark_booking_attendance_command', jsonb_build_object('p_booking_id', v_past, 'p_attended', true));
    if v_json ->> 'status' is distinct from 'paid' or v_json -> 'promotion_info' is distinct from 'null'::jsonb or v_json ->> 'promotion_applied' is distinct from 'false'
       or public.desk_command(v_key, v_mine, 'mark_booking_attendance_command', jsonb_build_object('p_booking_id', v_past2, 'p_attended', false)) ->> 'status' is distinct from 'no_show' then raise exception 'PROBE: a visit marked at the desk answers %', v_json; end if;
    if public.desk_command(v_key, v_mine, 'client_phone', jsonb_build_object('p_booking_id', v_past)) ->> 'phone' is distinct from '+996555000151' then raise exception 'PROBE: the desk does not open a number'; end if;
    if (select count(*) from public.business_admin_log where actor_id = v_master and action = 'phone' and booking_id = v_past) <> 1 then raise exception 'PROBE: a number is opened without the log'; end if;
    select d.id into v_device from public.desk_devices d where d.biz_id = v_biz;
    for v_case in select * from (values (v_new, 'created'), (v_next, 'moved'), (v_future, 'cancelled'), (v_past, 'attended'), (v_past2, 'no_show')) c(booking, kind) loop
        if not exists (select 1 from public.booking_events e where e.booking_id = v_case.booking and e.kind = v_case.kind and e.actor_id = v_master and e.via = 'desk' and e.desk_device_id = v_device) then
            raise exception 'PROBE: the history of % says %', v_case.kind, (select jsonb_agg(to_jsonb(e)) from public.booking_events e where e.booking_id = v_case.booking); end if;
    end loop;
    if not public.booking_history(v_next, v_owner) -> 'events' @> '[{"via": "desk"}]'::jsonb then raise exception 'PROBE: the history does not show the desk: %', public.booking_history(v_next, v_owner); end if;
    -- What an account does itself is not «у стойки», also in the transaction after a command of the desk.
    perform public.cancel_booking_by_business(v_new, v_biz, v_owner, 'mistake', null);
    if exists (select 1 from public.booking_events e where e.booking_id = v_new and e.kind = 'cancelled' and (e.via = 'desk' or e.desk_device_id is not null)) then raise exception 'PROBE: the desk stays in the transaction'; end if;

    -- One log and one limit of numbers for both places: 50 in a day.
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name, client_phone)
        select gen_random_uuid(), v_biz, v_branch, v_cut, v_staff2, v_at + n * interval '20 minutes', v_at + n * interval '20 minutes' + interval '15 minutes', 'cancelled', 'Probe limit', '+996555000158' from generate_series(1, 50) n;
    select count(*) filter (where pg_temp.desk(v_key, v_mine, 'client_phone', jsonb_build_object('p_booking_id', b.id)) = 'ADMINISTRATOR_PHONE_LIMIT') into v_count from public.bookings b where b.client_name = 'Probe limit' and b.biz_id = v_biz;
    if v_count <> 1 then raise exception 'PROBE: the daily limit of numbers let % through', 50 - v_count; end if;

    -- The queue of this branch.
    v_json := public.desk_command(v_key, v_mine, 'walk_in_join', jsonb_build_object('p_request_id', gen_random_uuid(), 'p_payload',
        jsonb_build_object('biz_id', v_other_biz, 'branch_id', v_branch2, 'service_ids', jsonb_build_array(v_cut), 'staff_id', v_staff2, 'client_name', 'Probe Ticket', 'client_phone', '+996555000159')));
    v_new := (v_json #>> '{entry,id}')::uuid;
    if (select e.branch_id from public.walk_in_queue_entries e where e.id = v_new) is distinct from v_branch then raise exception 'PROBE: the ticket is not of this branch: %', v_json; end if;
    if pg_temp.desk(v_key, v_mine, 'walk_in_command_recorded', jsonb_build_object('p_entry_id', v_new, 'p_action', 'remove')) <> 'BOOKING_REASON_INVALID'
       or pg_temp.desk(v_key, v_mine, 'walk_in_call_next', jsonb_build_object('p_staff_id', v_far_staff)) <> 'WALK_IN_NOT_FOUND'
       or pg_temp.desk(v_key, v_mine, 'walk_in_call_next', jsonb_build_object('p_staff_id', v_staff2)) not like 'ok {%'
       or pg_temp.desk(v_key, v_mine, 'walk_in_command_recorded', jsonb_build_object('p_entry_id', v_new, 'p_action', 'remove', 'p_reason_code', 'client_asked')) not like 'ok {%' then
        raise exception 'PROBE: the queue at the desk differs: % / %', pg_temp.desk(v_key, v_mine, 'walk_in_call_next', jsonb_build_object('p_staff_id', v_staff2)),
            pg_temp.desk(v_key, v_mine, 'walk_in_command_recorded', jsonb_build_object('p_entry_id', v_new, 'p_action', 'remove', 'p_reason_code', 'client_asked')); end if;

    -- Every way to lose the desk stops the next command: the person, the PIN, the flag, the laptop.
    for v_case in select * from (values
        ('unmarked', format('select public.set_desk_people(%L, %L, %L, array[%L]::uuid[], false)', v_biz, v_owner, v_branch, v_master), 'DESK_LOCKED'),
        ('dismissed', format('update public.staff set is_active = false where id = %L', v_staff), 'DESK_LOCKED'),
        ('unlinked', format('update public.staff set user_id = null where id = %L', v_staff), 'DESK_LOCKED'),
        ('suspended', format('insert into public.user_suspensions(user_id) values (%L)', v_master), 'DESK_LOCKED'),
        ('being blocked', format('insert into public.user_lifecycle_commands(user_id, actor_id, action) values (%L, %L, ''block'')', v_master, v_platform), 'DESK_LOCKED'),
        ('blocked', format('insert into public.user_lifecycle_commands(user_id, actor_id, action) values (%L, %L, ''block'');
            update auth.users u set raw_app_meta_data = coalesce(u.raw_app_meta_data, ''{}'') || jsonb_build_object(''kezek_lifecycle_command'', c.command_id) from public.user_lifecycle_commands c where c.user_id = u.id and u.id = %1$L;
            update auth.users set banned_until = now() + interval ''1 day'' where id = %1$L', v_master, v_platform), 'DESK_LOCKED'),
        ('PIN reset', format('select public.reset_desk_pin(%L, %L, %L)', v_biz, v_owner, v_master), 'DESK_LOCKED'),
        ('a new PIN', format('select public.set_desk_pin(%L, %L, %L, %L)', v_biz, v_master, v_pin, v_label), 'DESK_LOCKED'),
        ('closed', format('select public.desk_lock(%L, %L)', v_key, v_mine), 'DESK_LOCKED'),
        ('branch switched off', format('update public.branches set is_active = false where id = %L', v_branch), 'DESK_OFF'),
        ('flag', format('select public.set_desk_enabled(%L, %L, false)', v_biz, v_platform), 'DESK_OFF'),
        ('laptop disconnected', format('select public.desk_device_change(%L, %L, %L, %L)', v_biz, v_owner, v_device, 'disconnect'), 'DESK_DEVICE')) c(what, change, answer) loop
        begin
            execute v_case.change;
            v_text := pg_temp.desk(v_key, v_mine, 'booking_history', jsonb_build_object('p_booking_id', v_next)) || ' ' || pg_temp.said(format('select public.desk_activity(%L, %L)::text', v_key, v_mine));
            raise exception using errcode = 'PRB01', message = v_text;
        exception when sqlstate 'PRB01' then
            if sqlerrm <> v_case.answer || ' ' || v_case.answer then raise exception 'PROBE: % was answered %', v_case.what, sqlerrm; end if;
        end;
    end loop;
    -- The removed administrator too, and their PIN goes with the last branch.
    v_desk := (public.desk_pin_attempt(v_key, v_admin, v_label) ->> 'unlock')::uuid;
    perform public.desk_pin_result(v_key, v_desk, true);
    delete from public.branch_admins where user_id = v_admin;
    if pg_temp.desk(v_key, v_desk, 'booking_history', jsonb_build_object('p_booking_id', v_next)) <> 'DESK_LOCKED' or exists (select 1 from public.desk_pins where user_id = v_admin)
       or public.desk_pin_attempt(v_key, v_admin, v_label) ->> 'status' is distinct from 'person' then raise exception 'PROBE: a removed administrator keeps the desk'; end if;

    raise notice 'PROBE OK: closed without the flag, only the owner connects, one branch, an author by the PIN, no client on the closed screen, every removal works at once';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261232, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261232, pg_backend_pid())
    then 'PROBE OK: the reception desk; rolled back' else 'PROBE FAILED: see the error above' end as probe;
