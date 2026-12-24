-- Probe of step 9 of docs/design/SCHEDULE_SIMPLIFICATION.md: 20261231360000_staff_time_off_requests («Попросить выходной», the
-- owner's decision through create_staff_absence and the notices to the master and the owner).
-- For the live database after the file.
-- Safe to run any time: short timeouts, only rows it creates itself (synthetic accounts, one business, one branch, three masters,
-- one visit), always rolled back at the end; it locks no existing row and sends no message (the outbox rows it queues roll back).
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-schedule-step9.sql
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

-- Rows of the requests table one account sees through RLS (the API role and the JWT subject of the app).
create function pg_temp.visible(p_user uuid, p_biz uuid) returns int language plpgsql as $$
declare v_count int;
begin
    perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    select count(*) into v_count from public.staff_time_off_requests where biz_id = p_biz;
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '', true);
    return v_count;
end $$;

-- Outbox rows of the business for one event, as «recipients from..to»: the tried ones first, then by recipient (one transaction: one now()).
create function pg_temp.notices(p_biz uuid, p_event text) returns text language sql as $$
    select coalesce(string_agg(array_to_string(o.recipient_user_ids, ',') || ' ' || coalesce(o.payload ->> 'from', '-') || '..' || coalesce(o.payload ->> 'to', '-'),
        '; ' order by o.status = 'pending', array_to_string(o.recipient_user_ids, ','), o.payload ->> 'from'), '')
    from public.day_off_notification_outbox o where o.biz_id = p_biz and o.event = p_event
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid();
    v_ann uuid := gen_random_uuid(); v_bek uuid := gen_random_uuid(); v_cyc uuid := gen_random_uuid(); v_user uuid; v_role text;
    v_biz uuid := gen_random_uuid(); v_north uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_c uuid := gen_random_uuid();
    v_today date := (now() at time zone 'Asia/Bishkek')::date;
    v_hours constant jsonb := '{"intervals":[{"start":"09:00","end":"20:00"}],"breaks":[]}';
    v_week jsonb; v_json jsonb; v_text text; v_req uuid; v_req2 uuid; v_booking uuid; v_count int;
    c_request constant text := 'select public.request_staff_time_off(%L, %L, %L, %L, %L, %L)';
    c_decide constant text := 'select public.decide_staff_time_off_request(%L, %L, %L, %L::boolean, %L, %L::boolean, false)';
begin
    -- ---------------------------------------------------------------- 0. grants and RLS
    foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
        foreach v_text in array array['public.request_staff_time_off(uuid,uuid,uuid,date,date,text)', 'public.cancel_staff_time_off_request(uuid,uuid,uuid)',
                                      'public.decide_staff_time_off_request(uuid,uuid,uuid,boolean,text,boolean,boolean)'] loop
            if has_function_privilege(v_role, v_text, 'execute') <> (v_role = 'service_role') then raise exception 'PROBE: grants of % for %', v_text, v_role; end if;
        end loop;
        if has_function_privilege(v_role, 'private.schedule_change_notice(uuid,date,date,uuid)', 'execute') then raise exception 'PROBE: % runs the notice helper', v_role; end if;
        if has_table_privilege(v_role, 'public.staff_time_off_requests', 'insert, update, delete, truncate') then raise exception 'PROBE: % writes the requests', v_role; end if;
        if has_table_privilege(v_role, 'public.staff_time_off_requests', 'select') <> (v_role <> 'anon') then raise exception 'PROBE: select of the requests for %', v_role; end if;
    end loop;
    if not (select relrowsecurity from pg_class where oid = 'public.staff_time_off_requests'::regclass) then raise exception 'PROBE: RLS is off'; end if;

    foreach v_user in array array[v_owner, v_coowner, v_admin, v_ann, v_bek, v_cyc] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz, v_owner, 'Probe step 9', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 1);
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select v_biz, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values (v_north, v_biz, 'Probe North', true);
    -- A second owner by the role owner (the business-wide role admin was retired in 20261231510000).
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, id from public.roles where key = 'owner';
    insert into public.branch_admins(branch_id, user_id) values (v_north, v_admin);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (v_a, v_biz, v_north, 'Probe Ann', v_ann, true), (v_b, v_biz, v_north, 'Probe Bek', v_bek, true), (v_c, v_biz, v_north, 'Probe Cycle', v_cyc, true);
    insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active) values
        (v_cut, v_biz, v_north, 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_a, true) on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_north, d, '[{"start":"08:00","end":"22:00"}]', '[]' from generate_series(0, 6) d;

    -- ---------------------------------------------------------------- 1. the owner saves a week: the master is told, once per save
    select jsonb_object_agg(k::text, v_hours) into v_week from generate_series(1, 7) k;
    v_json := public.publish_staff_schedule(v_a, v_biz, v_owner, 0, 'week', v_today, v_north, v_week, null);
    if not (v_json ->> 'ok')::boolean then raise exception 'PROBE: week not saved %', v_json; end if;
    perform public.publish_staff_schedule(v_b, v_biz, v_owner, 0, 'week', v_today, v_north, v_week, null);
    if pg_temp.notices(v_biz, 'schedule_changed') <> least(v_ann::text, v_bek::text) || ' ' || v_today || '..-; ' || greatest(v_ann::text, v_bek::text) || ' ' || v_today || '..-' then
        raise exception 'PROBE: week notices %', pg_temp.notices(v_biz, 'schedule_changed');
    end if;
    -- A day of the same master merges into his notice that was not tried yet.
    perform public.publish_staff_schedule(v_a, v_biz, v_owner, 1, 'day', v_today + 2, v_north, jsonb_build_object('day', v_hours), null);
    if (select count(*) from public.day_off_notification_outbox where biz_id = v_biz and event = 'schedule_changed') <> 2 then
        raise exception 'PROBE: a second notice instead of a merge';
    end if;
    -- Once tried, a new change is a new notice; a past absence (created as the system) says nothing.
    update public.day_off_notification_outbox set status = 'sent', attempts = 1, sent_at = now() where biz_id = v_biz;
    perform public.publish_staff_schedule(v_a, v_biz, v_owner, 2, 'day', v_today + 3, v_north, jsonb_build_object('day', v_hours), null);
    if pg_temp.notices(v_biz, 'schedule_changed') not like '%; ' || v_ann || ' ' || (v_today + 3) || '..' || (v_today + 3) then
        raise exception 'PROBE: a day notice %', pg_temp.notices(v_biz, 'schedule_changed');
    end if;
    update public.day_off_notification_outbox set status = 'sent', attempts = 1, sent_at = now() where biz_id = v_biz;

    -- ---------------------------------------------------------------- 2. the request: who, dates, overlaps
    v_text := pg_temp.refusal(format(c_request, v_bek, v_biz, v_a, v_today + 5, v_today + 6, null));
    if v_text <> '42501 TIME_OFF_REQUEST_FORBIDDEN' then raise exception 'PROBE: asked for another master: %', v_text; end if;
    v_text := pg_temp.refusal(format(c_request, v_owner, v_biz, v_a, v_today + 5, v_today + 6, null));
    if v_text <> '42501 TIME_OFF_REQUEST_FORBIDDEN' then raise exception 'PROBE: asked by the owner: %', v_text; end if;
    foreach v_text in array array[
        format(c_request, v_ann, v_biz, v_a, v_today - 1, v_today + 1, null),
        format(c_request, v_ann, v_biz, v_a, v_today + 3, v_today + 2, null),
        format(c_request, v_ann, v_biz, v_a, v_today, v_today + 93, null),
        format(c_request, v_ann, v_biz, v_a, v_today + 1, v_today + 1, repeat('x', 241))] loop
        if pg_temp.refusal(v_text) <> '22023 TIME_OFF_REQUEST_INVALID' then raise exception 'PROBE: % -> %', v_text, pg_temp.refusal(v_text); end if;
    end loop;
    execute format(c_request, v_ann, v_biz, v_a, v_today + 5, v_today + 7, '  Свадьба сестры ') into v_json;
    v_req := (v_json ->> 'id')::uuid;
    if v_json ->> 'status' is distinct from 'pending' or v_json ->> 'comment' is distinct from 'Свадьба сестры' then raise exception 'PROBE: request %', v_json; end if;
    v_text := pg_temp.refusal(format(c_request, v_ann, v_biz, v_a, v_today + 7, v_today + 8, null));
    if v_text <> 'PT409 TIME_OFF_REQUEST_OVERLAP' then raise exception 'PROBE: an overlapping request: %', v_text; end if;
    -- The owner and a co-owner by the role are told; nobody else.
    if pg_temp.notices(v_biz, 'time_off_requested') <> (select array_to_string(array(select u from unnest(array[v_owner, v_coowner]) u order by u), ','))
            || ' ' || (v_today + 5) || '..' || (v_today + 7) then
        raise exception 'PROBE: request notice %', pg_temp.notices(v_biz, 'time_off_requested');
    end if;

    -- RLS: the master sees his own, the owner and the old admin all, another master and the branch administrator nothing.
    execute format(c_request, v_bek, v_biz, v_b, v_today + 10, v_today + 10, null) into v_json;
    v_req2 := (v_json ->> 'id')::uuid;
    if pg_temp.visible(v_ann, v_biz) <> 1 or pg_temp.visible(v_bek, v_biz) <> 1 or pg_temp.visible(v_owner, v_biz) <> 2
       or pg_temp.visible(v_coowner, v_biz) <> 2 or pg_temp.visible(v_admin, v_biz) <> 0 then
        raise exception 'PROBE: RLS % % % % %', pg_temp.visible(v_ann, v_biz), pg_temp.visible(v_bek, v_biz), pg_temp.visible(v_owner, v_biz),
            pg_temp.visible(v_coowner, v_biz), pg_temp.visible(v_admin, v_biz);
    end if;
    if (select count(*) from public.staff_time_off_requests r where r.id = v_req and r.staff_id = v_a and r.biz_id = v_biz) <> 1 then
        raise exception 'PROBE: request row';
    end if;

    -- ---------------------------------------------------------------- 3. decline, withdraw, decided twice
    v_text := pg_temp.refusal(format(c_decide, v_admin, v_biz, v_req2, false, null, false));
    if v_text <> '42501 TIME_OFF_REQUEST_FORBIDDEN' then raise exception 'PROBE: decided by a branch administrator: %', v_text; end if;
    v_text := pg_temp.refusal(format(c_decide, v_bek, v_biz, v_req2, true, null, false));
    if v_text <> '42501 TIME_OFF_REQUEST_FORBIDDEN' then raise exception 'PROBE: decided by the master: %', v_text; end if;
    execute format(c_decide, v_owner, v_biz, v_req2, false, 'Этот день занят', false) into v_json;
    if v_json -> 'request' ->> 'status' is distinct from 'declined' or v_json -> 'request' ->> 'decision_note' is distinct from 'Этот день занят' then raise exception 'PROBE: decline %', v_json; end if;
    if pg_temp.notices(v_biz, 'time_off_request_declined') <> v_bek || ' ' || (v_today + 10) || '..' || (v_today + 10) then
        raise exception 'PROBE: decline notice %', pg_temp.notices(v_biz, 'time_off_request_declined');
    end if;
    v_text := pg_temp.refusal(format(c_decide, v_owner, v_biz, v_req2, true, null, false));
    if v_text <> 'PT409 TIME_OFF_REQUEST_DECIDED' then raise exception 'PROBE: decided twice: %', v_text; end if;
    v_text := pg_temp.refusal(format('select public.cancel_staff_time_off_request(%L, %L, %L)', v_bek, v_biz, v_req2));
    if v_text <> 'PT409 TIME_OFF_REQUEST_DECIDED' then raise exception 'PROBE: withdrew a declined request: %', v_text; end if;
    v_text := pg_temp.refusal(format('select public.cancel_staff_time_off_request(%L, %L, %L)', v_bek, v_biz, v_req));
    if v_text <> '42501 TIME_OFF_REQUEST_FORBIDDEN' then raise exception 'PROBE: withdrew another master''s request: %', v_text; end if;
    execute format(c_request, v_bek, v_biz, v_b, v_today + 11, v_today + 11, null) into v_json;
    perform public.cancel_staff_time_off_request(v_bek, v_biz, (v_json ->> 'id')::uuid);
    if (select status from public.staff_time_off_requests where id = (v_json ->> 'id')::uuid) <> 'cancelled' then raise exception 'PROBE: withdraw'; end if;

    -- ---------------------------------------------------------------- 4. approve over a booking: refused with the list, then closed
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name, client_phone)
    values (v_biz, v_north, v_cut, v_a, (v_today + 6 + time '10:00') at time zone 'Asia/Bishkek', (v_today + 6 + time '10:30') at time zone 'Asia/Bishkek',
            'confirmed', 'web', 'Probe', '+996555000111') returning id into v_booking;
    v_text := pg_temp.refusal(format(c_decide, v_owner, v_biz, v_req, true, null, false));
    if v_text not like 'P0001 SCHEDULE_BOOKING_CONFLICT%' then raise exception 'PROBE: approved over a booking: %', v_text; end if;
    if (select status from public.staff_time_off_requests where id = v_req) <> 'pending'
       or exists (select 1 from public.staff_time_off where staff_id = v_a and cancelled_at is null) then
        raise exception 'PROBE: a refused approval left something behind';
    end if;
    execute format(c_decide, v_owner, v_biz, v_req, true, null, true) into v_json;
    if v_json -> 'request' ->> 'status' is distinct from 'approved' or (v_json -> 'absence' ->> 'open_bookings')::int is distinct from 1 then raise exception 'PROBE: approve %', v_json; end if;
    if (select t.date_from::text || '..' || t.date_to || ' ' || t.open_bookings_accepted || ' ' || coalesce(t.reason, '-') || ' ' || (t.created_by = v_owner)
          from public.staff_time_off t join public.staff_time_off_requests r on r.time_off_id = t.id where r.id = v_req)
       <> (v_today + 5) || '..' || (v_today + 7) || ' true Свадьба сестры true' then
        raise exception 'PROBE: the absence of the approved request';
    end if;
    if public.schedule_effective_day(v_a, v_today + 6) ->> 'source' is distinct from 'absence' then raise exception 'PROBE: the day is not closed'; end if;
    if (select count(*) from public.bookings where id = v_booking and status = 'confirmed') <> 1 then raise exception 'PROBE: the booking changed'; end if;
    -- «Выходной согласован», and no second «График изменён» for the same absence.
    if pg_temp.notices(v_biz, 'time_off_request_approved') <> v_ann || ' ' || (v_today + 5) || '..' || (v_today + 7)
       or exists (select 1 from public.day_off_notification_outbox where biz_id = v_biz and event = 'schedule_changed' and status = 'pending') then
        raise exception 'PROBE: approve notices % / %', pg_temp.notices(v_biz, 'time_off_request_approved'), pg_temp.notices(v_biz, 'schedule_changed');
    end if;
    -- Days already off cannot be asked again; the owner cancelling the absence tells the master.
    v_text := pg_temp.refusal(format(c_request, v_ann, v_biz, v_a, v_today + 7, v_today + 8, null));
    if v_text <> 'PT409 TIME_OFF_REQUEST_ALREADY_OFF' then raise exception 'PROBE: asked for days already off: %', v_text; end if;
    update public.staff_time_off set cancelled_at = now(), cancelled_by = v_owner where staff_id = v_a and cancelled_at is null;
    if pg_temp.notices(v_biz, 'schedule_changed') not like '%; ' || v_ann || ' ' || (v_today + 5) || '..' || (v_today + 7) then
        raise exception 'PROBE: cancel notice %', pg_temp.notices(v_biz, 'schedule_changed');
    end if;

    -- ---------------------------------------------------------------- 5. a cycle schedule: approval closes the days of the cycle
    perform public.publish_staff_schedule(v_c, v_biz, v_owner, 0, 'week', v_today, v_north,
        jsonb_build_object('1', v_hours, '2', v_hours, '3', '{"intervals":[],"breaks":[]}'::jsonb, '4', '{"intervals":[],"breaks":[]}'::jsonb), 4::smallint);
    execute format(c_request, v_cyc, v_biz, v_c, v_today + 4, v_today + 7, null) into v_json;
    execute format(c_decide, v_owner, v_biz, (v_json ->> 'id')::uuid, true, null, false) into v_json;
    if v_json -> 'request' ->> 'status' is distinct from 'approved' then raise exception 'PROBE: cycle approve %', v_json; end if;
    select count(*) into v_count from generate_series(4, 7) i where public.schedule_effective_day(v_c, v_today + i) ->> 'source' = 'absence';
    if v_count <> 4 or public.schedule_effective_day(v_c, v_today + 8) ->> 'source' is distinct from 'week'
       or jsonb_array_length(public.schedule_effective_day(v_c, v_today + 8) -> 'intervals') is distinct from 1 then
        raise exception 'PROBE: cycle days % / %', v_count, public.schedule_effective_day(v_c, v_today + 8);
    end if;

    -- ---------------------------------------------------------------- 6. an ended request, the limit
    insert into public.staff_time_off_requests(biz_id, staff_id, date_from, date_to, created_by, created_at)
    values (v_biz, v_b, v_today - 3, v_today - 2, v_bek, now() - interval '5 days') returning id into v_req2;
    v_text := pg_temp.refusal(format(c_decide, v_owner, v_biz, v_req2, true, null, false));
    if v_text <> 'PT409 TIME_OFF_REQUEST_PAST' then raise exception 'PROBE: approved an ended request: %', v_text; end if;
    for i in 1 .. 10 loop execute format(c_request, v_bek, v_biz, v_b, v_today + 20 + i, v_today + 20 + i, null); end loop;
    v_text := pg_temp.refusal(format(c_request, v_bek, v_biz, v_b, v_today + 40, v_today + 40, null));
    if v_text <> 'PT409 TIME_OFF_REQUEST_LIMIT' then raise exception 'PROBE: an eleventh request: %', v_text; end if;

    raise notice 'PROBE OK: a master asks, the owner is told; overlaps, days off and the limit refused; decline, withdraw and approval through create_staff_absence (bookings listed, closed with them, a cycle); RLS; the master hears of every change once';
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: schedule step 9; rolled back' else 'PROBE FAILED: see the error above' end as probe;
