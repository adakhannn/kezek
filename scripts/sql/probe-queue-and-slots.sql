-- Probe of 20261231680000 … 20261231740000 (the live queue next to bookings by time, docs/WALK_IN_QUEUE.md): for the
-- live database after the migrations, and in CI on the full chain (scripts/test-booking-events-db.mjs). Safe to run any time: short
-- timeouts, only rows it creates itself (one synthetic business in a zone where it is 11 o'clock now), always rolled back at the end; it
-- locks no existing row and sends nothing (the queued messages go with the rollback). Every case and the races have a suite of their own:
-- scripts/test-queue-and-slots-db.mjs. Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-queue-and-slots.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';
-- The queue follows a changed booking at the end of the transaction. This one ends with a rollback: here it follows at the end of a statement.
set constraints public.bookings_walk_in_follow immediate;

-- What a command answered: 'ok …' or the message of its refusal. For this session only.
create function pg_temp.said(p_sql text) returns text language plpgsql as $$
declare v_answer text;
begin
    execute p_sql into v_answer;
    return 'ok ' || coalesce(v_answer, 'null');
exception when others then return sqlerrm;
end;
$$;
-- Whether a visit stands so many minutes from now, on the calendar or off it. No such visit: false. Everything below compares with
-- «is distinct from» too: a check that comes out as null raises nothing.
create function pg_temp.stands(p_booking uuid, p_from integer, p_to integer, p_off boolean default false) returns boolean language sql as $$
    select exists (select 1 from public.bookings b
        where b.id = p_booking and b.off_calendar = p_off and abs(extract(epoch from b.start_at - now()) / 60 - p_from) <= 1 and abs(extract(epoch from b.end_at - now()) / 60 - p_to) <= 1);
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_silent uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid();
    v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_c uuid := gen_random_uuid(); v_d uuid := gen_random_uuid();
    v_masters uuid[] := array[v_a, v_b, v_c, v_d]; v_cut uuid := gen_random_uuid();
    v_tz text; v_today date; v_now timestamptz := date_trunc('minute', now()); v_text text; v_booked uuid; v_absent uuid; v_first jsonb; v_second jsonb; v_over jsonb; v_answer jsonb;
    v_open jsonb := '[{"start":"00:00","end":"23:59"}]'; v_place jsonb; v_tomorrow timestamptz; v_master uuid; v_next uuid; v_visit jsonb; v_request uuid := gen_random_uuid(); v_times integer; v_takers integer;
begin
    for v_text in select p.oid::regprocedure::text from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'walk\_in\_%' loop
        if has_function_privilege('anon', v_text, 'execute') or has_function_privilege('authenticated', v_text, 'execute')
           or has_function_privilege('service_role', v_text, 'execute') is distinct from (v_text not like 'private.%') then raise exception 'PROBE: grants of % differ', v_text; end if;
    end loop;
    if has_column_privilege('authenticated', 'public.staff', 'walk_in_enabled', 'select') or has_table_privilege('authenticated', 'public.walk_in_queue_entries', 'select')
       or not has_column_privilege('anon', 'public.businesses', 'walk_in_queue_mode', 'select') then raise exception 'PROBE: grants of the columns differ'; end if;

    -- A zone where it is 11:xx now, so the working day leaves room on both sides at any hour.
    select z.name into v_tz from pg_timezone_names z where z.name ~ '^Etc/GMT[-+][0-9]+$' and extract(hour from now() at time zone z.name) = 11 order by z.name limit 1;
    v_today := (now() at time zone v_tz)::date;
    foreach v_user in array array[v_owner, v_client, v_silent] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.profiles(id, full_name, phone) values (v_client, 'Probe Client', '+996700112233'), (v_silent, 'Probe Silent', null)
        on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, walk_in_queue_mode, walk_in_requires_shift, walk_in_max_wait_min)
        values (v_biz, v_owner, 'Probe queue', 'probe-' || left(v_biz::text, 13), true, v_tz, 'clients', false, 480);
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active) select s, v_biz, v_branch, 'Probe ' || n, true from unnest(v_masters) with ordinality x(s, n);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (v_cut, v_biz, v_branch, 'Стрижка', 30, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) select v_cut, s, true from unnest(v_masters) s on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_biz, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) select v_biz, s, v_branch, v_today - 30 from unnest(v_masters) s;
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select s, v_biz, v_branch, 'week', v_today - 30, w.days, 1, private.day_off_system_actor()
          from unnest(v_masters) s, (select jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)) as days from generate_series(1, 7) d) w;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    v_place := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'staff_id', v_a, 'service_ids', jsonb_build_array(v_cut));

    -- A booking by time comes first; the people without one stand behind it, in the order they came.
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_a, v_now + interval '1 minute', v_now + interval '61 minutes', 'confirmed', 'web', 'Probe Booked') returning id into v_booked;
    v_first := public.walk_in_join(gen_random_uuid(), v_place || '{"client_name":"Probe First"}', v_owner, 'reception') -> 'entry';
    -- One transaction has one clock: the first person came a little earlier.
    update public.walk_in_queue_entries set joined_at = joined_at - interval '3 minutes' where id = (v_first ->> 'id')::uuid;
    v_text := pg_temp.said(format('select public.walk_in_join(%L, %L, %L, %L)::text', gen_random_uuid(), v_place, v_silent, 'client_web'));
    if v_text is distinct from 'WALK_IN_PHONE_REQUIRED' then raise exception 'PROBE: a client without a phone was answered with %', v_text; end if;
    v_second := public.walk_in_join(gen_random_uuid(), v_place, v_client, 'client_web') -> 'entry';
    if not pg_temp.stands((v_first ->> 'booking_id')::uuid, 61, 91) or not pg_temp.stands((v_second ->> 'booking_id')::uuid, 91, 121)
       or v_second ->> 'people_ahead' is distinct from '1' or v_second ->> 'booked_ahead' is distinct from '1' then raise exception 'PROBE: the places behind a booking are wrong: %', v_second; end if;

    -- Its time is free: the people who wait get it at once.
    update public.bookings set status = 'cancelled' where id = v_booked;
    if not pg_temp.stands((v_first ->> 'booking_id')::uuid, 0, 30) or not pg_temp.stands((v_second ->> 'booking_id')::uuid, 30, 60) then
        raise exception 'PROBE: a cancelled booking did not bring the queue forward';
    end if;

    -- «Позвать следующего», pressed twice; «Начать» and «Готово» never cancel a visit.
    v_answer := public.walk_in_call_next(v_a, v_owner, 'reception', null, (v_first ->> 'id')::uuid);
    if v_answer #>> '{entry,status}' is distinct from 'called' or (public.walk_in_call_next(v_a, v_owner, 'reception', null, (v_first ->> 'id')::uuid) ->> 'changed') is distinct from 'false' then
        raise exception 'PROBE: a second press called somebody else';
    end if;
    perform public.walk_in_command((v_first ->> 'id')::uuid, 'start', v_owner, 'reception');
    perform public.walk_in_command((v_first ->> 'id')::uuid, 'done', v_owner, 'reception');
    if (select status from public.bookings where id = (v_first ->> 'booking_id')::uuid) is distinct from 'confirmed' or not pg_temp.stands((v_second ->> 'booking_id')::uuid, 0, 30) then
        raise exception 'PROBE: «Готово» is wrong';
    end if;

    -- «Не подошёл» and back; then the client leaves, and that is not a cancelled booking.
    perform public.walk_in_command((v_second ->> 'id')::uuid, 'skip', v_owner, 'reception');
    if (select status from public.bookings where id = (v_second ->> 'booking_id')::uuid) is distinct from 'no_show' then raise exception 'PROBE: «Не подошёл» is wrong'; end if;
    v_answer := public.walk_in_command((v_second ->> 'id')::uuid, 'return', v_owner, 'reception');
    if v_answer #>> '{entry,status}' is distinct from 'waiting' or (select status from public.bookings where id = (v_second ->> 'booking_id')::uuid) is distinct from 'confirmed' then raise exception 'PROBE: nobody came back: %', v_answer; end if;
    perform public.cancel_booking_by_client((v_second ->> 'booking_id')::uuid, v_client);
    if (select status from public.walk_in_queue_entries where id = (v_second ->> 'id')::uuid) is distinct from 'left' then raise exception 'PROBE: the client did not leave the queue'; end if;
    v_answer := public.business_reports(v_biz, v_owner, v_today, v_today, null, v_a) -> 'bookings';
    if v_answer ->> 'cancelled' is distinct from '1' then raise exception 'PROBE: the reports count a place in the queue as a cancellation: %', v_answer; end if;

    -- A visit over the time of a client who did not come: the booking keeps its time, nobody new books over the visit.
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_b, v_now - interval '10 minutes', v_now + interval '50 minutes', 'confirmed', 'web', 'Probe Absent') returning id into v_absent;
    v_over := public.walk_in_join(gen_random_uuid(), v_place || jsonb_build_object('staff_id', v_b, 'client_name', 'Probe Over'), v_owner, 'reception') -> 'entry';
    if not pg_temp.stands((v_over ->> 'booking_id')::uuid, 50, 80) then raise exception 'PROBE: the queue stands over a booking'; end if;
    v_answer := public.walk_in_command((v_over ->> 'id')::uuid, 'start', v_owner, 'reception');
    if v_answer #>> '{conflict,booking_id}' is distinct from v_absent::text or v_answer #>> '{conflict,kind}' is distinct from 'current' or not pg_temp.stands((v_over ->> 'booking_id')::uuid, 0, 30, true)
       or not pg_temp.stands(v_absent, -10, 50) then raise exception 'PROBE: a visit over a booking is wrong: %', v_answer; end if;
    v_text := pg_temp.said(format('insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name) values (%L, %L, %L, %L, %L, %L, ''confirmed'', ''web'', ''Probe Late'') returning id',
        v_biz, v_branch, v_cut, v_b, v_now + interval '10 minutes', v_now + interval '25 minutes'));
    if v_text like 'ok %' then raise exception 'PROBE: somebody booked over a visit that goes on'; end if;
    v_text := pg_temp.said(format('update public.bookings set off_calendar = true where id = %L returning id', v_absent));
    if v_text like 'ok %' then raise exception 'PROBE: an ordinary booking left the calendar'; end if;
    update public.bookings set status = 'no_show' where id = v_absent;
    if not pg_temp.stands((v_over ->> 'booking_id')::uuid, 0, 30) then raise exception 'PROBE: «Не пришёл» did not give the time to the visit'; end if;

    -- «Пришёл» never gives the booked time away: the client came late and waits, somebody from the queue goes on over their hour.
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_c, v_now - interval '20 minutes', v_now + interval '40 minutes', 'confirmed', 'web', 'Probe Late') returning id into v_booked;
    v_over := public.walk_in_join(gen_random_uuid(), v_place || jsonb_build_object('staff_id', v_c, 'client_name', 'Probe Over'), v_owner, 'reception') -> 'entry';
    update public.bookings set status = 'paid' where id = v_booked;
    v_answer := public.walk_in_command((v_over ->> 'id')::uuid, 'start', v_owner, 'reception');
    if v_answer #>> '{conflict,booking_id}' is distinct from v_booked::text or v_answer #>> '{conflict,status}' is distinct from 'paid' or not pg_temp.stands(v_booked, -20, 40) then
        raise exception 'PROBE: «Пришёл» gave the booked time away: %', v_answer;
    end if;

    -- A visit of which more than half has passed is over when the next one begins, and the request for a review follows it.
    update public.businesses set review_requests_enabled = true where id = v_biz;
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id)
        values (v_biz, v_branch, v_cut, v_d, v_now - interval '40 minutes', v_now + interval '20 minutes', 'confirmed', 'web', v_client) returning id into v_booked;
    v_over := public.walk_in_join(gen_random_uuid(), v_place || jsonb_build_object('staff_id', v_d, 'client_name', 'Probe Next'), v_owner, 'reception') -> 'entry';
    update public.bookings set status = 'paid' where id = v_booked;
    v_answer := public.walk_in_command((v_over ->> 'id')::uuid, 'start', v_owner, 'reception');
    if v_answer #>> '{conflict,booking_id}' is not null or not pg_temp.stands(v_booked, -40, 0) or not exists (select 1 from public.booking_notification_outbox o
        join public.bookings b on b.id = o.booking_id and b.notification_revision = o.booking_revision where o.booking_id = v_booked and o.event_type = 'review_request') then
        raise exception 'PROBE: the visit before the next one is wrong: %', v_answer;
    end if;

    -- A master who works by booking only.
    update public.staff set walk_in_enabled = false where id = v_a;
    v_answer := public.walk_in_preview(v_biz, v_branch, v_a, array[v_cut], v_client, 'client_web');
    if v_answer ->> 'available' is distinct from 'false' or v_answer ->> 'reason' is distinct from 'staff_unavailable' then raise exception 'PROBE: a master out of the queue takes people: %', v_answer; end if;

    -- «Любой мастер» in booking by time: every start once, and of the free masters the one with less booked time that day gets the client.
    if not has_function_privilege('anon', 'public.get_free_slots_any_master_v1(uuid, uuid, date, uuid[])', 'execute')
       or has_function_privilege('anon', 'private.staff_day_minutes(uuid, date)', 'execute') then raise exception 'PROBE: grants of the free times differ'; end if;
    v_tomorrow := (v_today + 1)::timestamp at time zone v_tz;
    select f.staff_id into v_master from public.get_free_slots_any_master_v1(v_biz, v_branch, v_today + 1, array[v_cut]) f where f.start_at = v_tomorrow + interval '10 hours';
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_master, v_tomorrow + interval '8 hours', v_tomorrow + interval '9 hours', 'confirmed', 'web', 'Probe Morning');
    select f.staff_id into v_next from public.get_free_slots_any_master_v1(v_biz, v_branch, v_today + 1, array[v_cut]) f where f.start_at = v_tomorrow + interval '10 hours';
    if v_next is null or v_next = v_master
       or exists (select 1 from public.get_free_slots_any_master_v1(v_biz, v_branch, v_today + 1, array[v_cut]) f group by f.start_at having count(*) > 1) then
        raise exception 'PROBE: «Любой мастер» does not share the work: % then %', v_master, v_next;
    end if;

    -- The master shown was booked while the client was choosing: another free one gets the client. The same request again, whoever is
    -- shown by then, is the same booking; a master the client chose is not replaced.
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_next, v_tomorrow + interval '10 hours', v_tomorrow + interval '10 hours 30 minutes', 'confirmed', 'web', 'Probe Faster');
    v_visit := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'service_id', v_cut, 'staff_id', v_next, 'start_at', v_tomorrow + interval '10 hours');
    v_answer := public.create_confirmed_booking(v_request, v_visit || '{"any_staff":true}', null, v_client);
    if (v_answer ->> 'staff_id')::uuid = v_next or public.create_confirmed_booking(v_request, v_visit || jsonb_build_object('any_staff', true, 'staff_id', v_master), null, v_client) is distinct from v_answer
       or not exists (select 1 from public.bookings b where b.id = (v_answer ->> 'booking_id')::uuid and b.staff_id = (v_answer ->> 'staff_id')::uuid
                         and b.start_at = v_tomorrow + interval '10 hours' and b.status = 'confirmed' and b.client_id = v_client) then
        raise exception 'PROBE: «Любой мастер» was booked wrong: %', v_answer;
    end if;
    v_text := pg_temp.said(format('select public.create_confirmed_booking(gen_random_uuid(), %L, null, %L)', v_visit, v_client));
    if v_text is distinct from 'time slot is already booked' then raise exception 'PROBE: a time that is taken was answered with %', v_text; end if;

    -- The ribbon of days counts the same times (and one row without a time: somebody works).
    if (select count(r.start_at) from public.get_public_branch_times_v1(v_branch, v_today, 3, array[v_cut], null, null, null, false) r where r.day = v_today + 1)
       is distinct from (select count(*) from public.get_free_slots_any_master_v1(v_biz, v_branch, v_today + 1, array[v_cut])) then raise exception 'PROBE: the ribbon and the times of a day differ'; end if;

    -- «Закрыть смену?» hears who is still ahead. Closed, the shift ends the day of that master for clients: nothing is offered, booked or
    -- queued any more, the owner books on. Opened again, it brings the times back.
    foreach v_text in array array['public.staff_day_ahead(uuid)', 'private.online_day_over(uuid, uuid, date, uuid)', 'private.books_for_every_master(uuid, uuid)'] loop
        if has_function_privilege('anon', v_text, 'execute') or has_function_privilege('authenticated', v_text, 'execute')
           or has_function_privilege('service_role', v_text, 'execute') is distinct from (v_text like 'public.%') then raise exception 'PROBE: grants of % differ', v_text; end if;
    end loop;
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_d, v_now + interval '4 hours', v_now + interval '5 hours', 'confirmed', 'web', 'Probe Evening');
    v_first := public.walk_in_join(gen_random_uuid(), v_place || jsonb_build_object('staff_id', v_d, 'client_name', 'Probe Waiting'), v_owner, 'reception') -> 'entry';
    v_answer := public.staff_day_ahead(v_d);
    if v_answer ->> 'waiting' is distinct from '1' or v_answer ->> 'booked_ahead' is distinct from '1' or (v_answer ->> 'next_booking_at')::timestamptz is distinct from v_now + interval '4 hours' then
        raise exception 'PROBE: who is still ahead of a master is wrong: %', v_answer;
    end if;
    select count(*) into v_times from public.get_free_slots_service_day_v2(v_biz, v_cut, v_today, 400, 15, v_d);
    insert into public.staff_shifts(staff_id, biz_id, branch_id, shift_date, opened_at, status) values (v_d, v_biz, v_branch, v_today, now() - interval '2 hours', 'open');
    if v_times = 0 or (select count(*) from public.get_free_slots_service_day_v2(v_biz, v_cut, v_today, 400, 15, v_d)) is distinct from v_times then raise exception 'PROBE: an open shift changed the free times'; end if;
    -- The salon page offers the queue while somebody still takes people today: v_c takes bookings only.
    select m.masters into v_takers from public.walk_in_masters_today(v_biz) m where m.branch_id = v_branch;
    if v_takers is distinct from 3 then raise exception 'PROBE: % masters take the queue today', v_takers; end if;
    update public.staff_shifts set status = 'closed', closed_at = now() where staff_id = v_d and shift_date = v_today;
    v_visit := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'service_id', v_cut, 'staff_id', v_d, 'start_at', date_trunc('hour', v_now) + interval '3 hours');
    v_text := pg_temp.said(format('select public.create_confirmed_booking(gen_random_uuid(), %L, null, %L)', v_visit, v_client));
    v_answer := public.walk_in_preview(v_biz, v_branch, v_d, array[v_cut], v_client, 'client_web');
    if exists (select 1 from public.get_free_slots_service_day_v2(v_biz, v_cut, v_today, 400, 15, v_d))
       or exists (select 1 from public.get_free_slots_any_master_v1(v_biz, v_branch, v_today, array[v_cut]) f where f.staff_id = v_d)
       or v_text is distinct from 'STAFF_NOT_BOOKABLE_ONLINE' or v_answer ->> 'reason' is distinct from 'shift_closed' then
        raise exception 'PROBE: a client still gets a master who closed the shift: %, %', v_text, v_answer;
    end if;
    if (select m.masters from public.walk_in_masters_today(v_biz) m where m.branch_id = v_branch) is distinct from 2 then raise exception 'PROBE: the salon page still counts a master who closed the shift'; end if;
    update public.businesses set walk_in_requires_shift = true where id = v_biz;
    if exists (select 1 from public.walk_in_masters_today(v_biz)) then raise exception 'PROBE: the salon page offers the queue without an open shift'; end if;
    update public.businesses set walk_in_requires_shift = false where id = v_biz;
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_owner)::text, true);
    if (select count(*) from public.get_free_slots_service_day_v2(v_biz, v_cut, v_today, 400, 15, v_d)) is distinct from v_times then raise exception 'PROBE: the owner cannot book after the shift'; end if;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update public.staff_shifts set status = 'open', closed_at = null where staff_id = v_d and shift_date = v_today;
    if (select count(*) from public.get_free_slots_service_day_v2(v_biz, v_cut, v_today, 400, 15, v_d)) is distinct from v_times then raise exception 'PROBE: the times did not come back with the shift'; end if;

    raise notice 'PROBE OK: queue and slots; rolling back';
    -- A session lock survives the rollback: it carries the verdict to the result row below.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: queue and slots; rolled back' else 'PROBE FAILED: see the error above' end as probe;
