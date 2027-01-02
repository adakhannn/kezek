-- Probe of 20270102150000 («Принять клиента» and the QR of a visit, docs/WALK_IN_QUEUE.md §17): for the live database after the
-- migration, and in CI on the full chain (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates
-- itself (one synthetic business in a zone where it is 11 o'clock now), always rolled back at the end; it locks no existing row and sends
-- nothing. Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-take-client.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

create function pg_temp.said(p_sql text) returns text language plpgsql as $$
declare v_answer text;
begin
    execute p_sql into v_answer;
    return 'ok ' || coalesce(v_answer, 'null');
exception when others then return sqlerrm;
end;
$$;
create function pg_temp.must(p_what text, p_ok boolean) returns void language plpgsql as $$
begin
    if p_ok is not true then raise exception 'PROBE: %', p_what; end if;
end;
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_other uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid(); v_beard uuid := gen_random_uuid();
    v_tz text; v_today date; v_now timestamptz := date_trunc('minute', now()); v_text text; v_body jsonb; v_key uuid := gen_random_uuid(); v_shift uuid;
    v_answer jsonb; v_entry uuid; v_booking uuid; v_booked uuid; v_open jsonb := '[{"start":"00:00","end":"23:59"}]';
    c_hash constant text := repeat('a', 64);
begin
    foreach v_text in array array['public.walk_in_take(uuid,jsonb,uuid,boolean)', 'public.visit_claim_issue(uuid,uuid,text)', 'public.visit_claim_state(text,uuid)', 'public.visit_claim(text,uuid)'] loop
        perform pg_temp.must('grants of ' || v_text, not has_function_privilege('anon', v_text, 'execute') and not has_function_privilege('authenticated', v_text, 'execute')
            and has_function_privilege('service_role', v_text, 'execute'));
    end loop;
    perform pg_temp.must('grants of the shift line', not has_function_privilege('service_role', 'private.walk_in_shift_line(uuid)', 'execute'));

    select z.name into v_tz from pg_timezone_names z where z.name ~ '^Etc/GMT[-+][0-9]+$' and extract(hour from now() at time zone z.name) = 11 order by z.name limit 1;
    v_today := (now() at time zone v_tz)::date;
    foreach v_user in array array[v_owner, v_master, v_client, v_other] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.profiles(id, full_name, phone) values (v_client, 'Probe Client', '+996700112233') on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone;
    -- The live queue is off: the button does not need it.
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, walk_in_queue_mode) values (v_biz, v_owner, 'Probe take', 'probe-' || left(v_biz::text, 13), true, v_tz, 'off');
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true);
    insert into public.staff(id, biz_id, branch_id, user_id, full_name, is_active) values (v_staff, v_biz, v_branch, v_master, 'Probe Master', true);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active)
        values (v_cut, v_biz, v_branch, 'Стрижка', 30, 400, 600, true), (v_beard, v_biz, v_branch, 'Борода', 20, 300, 300, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true) on conflict (service_id, staff_id) do update set is_active = true;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_biz, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    v_body := jsonb_build_object('biz_id', v_biz, 'staff_id', v_staff, 'service_ids', jsonb_build_array(v_cut));

    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff, v_branch, v_today - 30);

    -- «Мастер свободен, проходите»: nobody is in the chair and no booking goes on.
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_staff, v_now - interval '5 minutes', v_now + interval '5 minutes', 'confirmed', 'web', 'Probe On Time') returning id into v_booked;
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, off_calendar, client_name)
        values (v_biz, v_branch, v_cut, v_staff, v_now, v_now + interval '30 minutes', 'confirmed', 'walk_in', true, 'Probe Waits') returning id into v_booking;
    insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, origin, created_by, request_id, request_hash, duration_min)
        values (v_biz, v_branch, v_staff, v_booking, v_today, 'staff', v_master, gen_random_uuid(), repeat('e', 32), 30) returning id into v_entry;
    perform pg_temp.must('not free: a booking goes on', (private.walk_in_entry_view(v_entry, true) ->> 'master_free')::boolean is false);
    delete from public.bookings where id = v_booked;
    perform pg_temp.must('free', (private.walk_in_entry_view(v_entry, true) ->> 'master_free')::boolean);
    update public.walk_in_queue_entries set status = 'called', called_at = now() where id = v_entry;
    perform pg_temp.must('nobody in the chair yet', (public.staff_day_ahead(v_staff) ->> 'serving')::integer = 0);
    delete from public.walk_in_queue_entries where id = v_entry;
    delete from public.bookings where id = v_booking;

    -- A master whose days are not set yet: the client is there, the work is done all the same.
    v_answer := public.walk_in_take(gen_random_uuid(), v_body, v_master, false);
    perform pg_temp.must('a master without a schedule: ' || v_answer::text, v_answer #>> '{entry,status}' = 'serving');
    perform public.walk_in_command_recorded((v_answer #>> '{entry,id}')::uuid, 'done', v_master, 'staff');
    perform pg_temp.must('no shift, no line', not exists (select 1 from public.staff_shift_items i where i.booking_id = (v_answer #>> '{entry,booking_id}')::uuid));

    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_staff, v_biz, v_branch, 'week', v_today - 30, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;
    insert into public.staff_shifts(staff_id, biz_id, branch_id, shift_date, status, opened_at) values (v_staff, v_biz, v_branch, v_today, 'open', now()) returning id into v_shift;

    -- Who may not, and what the master does not do.
    perform pg_temp.must('only the master', pg_temp.said(format('select public.walk_in_take(%L, %L, %L)::text', gen_random_uuid(), v_body, v_client)) = 'WALK_IN_FORBIDDEN');
    perform pg_temp.must('a service of others', pg_temp.said(format('select public.walk_in_take(%L, %L, %L)::text', gen_random_uuid(), v_body || jsonb_build_object('service_ids', jsonb_build_array(v_beard)), v_master)) = 'WALK_IN_SERVICE_NOT_PERFORMED');

    -- A booking is near: it is said first, and nothing has begun.
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_staff, v_now + interval '20 minutes', v_now + interval '50 minutes', 'confirmed', 'web', 'Probe Booked') returning id into v_booked;
    v_answer := public.walk_in_take(v_key, v_body, v_master, false);
    perform pg_temp.must('asks about the booking: ' || v_answer::text, v_answer #>> '{asks,booking,client_name}' = 'Probe Booked' and v_answer #>> '{asks,minutes}' = '30' and v_answer -> 'entry' = 'null'::jsonb);
    perform pg_temp.must('nothing has begun', not exists (select 1 from public.walk_in_queue_entries where request_id = v_key));
    v_answer := public.walk_in_take(v_key, v_body, v_master, true);
    v_entry := (v_answer #>> '{entry,id}')::uuid; v_booking := (v_answer #>> '{entry,booking_id}')::uuid;
    perform pg_temp.must('begins all the same', v_answer #>> '{entry,status}' = 'serving');
    perform pg_temp.must('the booking keeps its time', (select status = 'confirmed' and start_at = v_now + interval '20 minutes' from public.bookings where id = v_booked));
    v_answer := public.walk_in_take(v_key, v_body, v_master, true);
    perform pg_temp.must('the second tap is the same visit', (v_answer ->> 'replayed')::boolean and v_answer #>> '{entry,id}' = v_entry::text);

    -- The QR: once, by one person, never by the master.
    perform pg_temp.must('a QR of others', pg_temp.said(format('select public.visit_claim_issue(%L, %L, %L)::text', v_entry, v_client, c_hash)) = 'WALK_IN_FORBIDDEN');
    perform public.visit_claim_issue(v_entry, v_master, repeat('c', 64));
    perform public.visit_claim_issue(v_entry, v_master, c_hash);
    perform pg_temp.must('the former QR is gone', public.visit_claim_state(repeat('c', 64), null) is null and public.visit_claim_state(c_hash, null) ->> 'status' = 'open');
    perform pg_temp.must('not by the master', pg_temp.said(format('select public.visit_claim(%L, %L)::text', c_hash, v_master)) = 'VISIT_OWN');
    perform pg_temp.must('the client', public.visit_claim(c_hash, v_client) ->> 'status' = 'yours');
    perform pg_temp.must('the visit is in the base of the client', (select client_id from public.bookings where id = v_booking) = v_client);
    perform pg_temp.must('a second reading', public.visit_claim(c_hash, v_client) ->> 'status' = 'yours');
    perform pg_temp.must('nobody else', pg_temp.said(format('select public.visit_claim(%L, %L)::text', c_hash, v_other)) = 'VISIT_TAKEN');
    perform pg_temp.must('others read nothing', public.visit_claim_state(c_hash, v_other) = '{"status":"taken"}'::jsonb);

    -- Somebody waits meanwhile: the master is not free, and the shift that closes knows of the visit.
    update public.bookings set status = 'cancelled' where id = v_booked;
    perform pg_temp.must('in the chair', (public.staff_day_ahead(v_staff) ->> 'serving')::integer = 1);

    -- «Готово»: the service is in the shift, once, with the price of the catalogue.
    perform public.walk_in_command_recorded(v_entry, 'done', v_master, 'staff');
    perform public.walk_in_command_recorded(v_entry, 'done', v_master, 'staff');
    perform pg_temp.must('a line of the shift', (select count(*) = 1 and min(service_amount) = 500 and min(service_name) = 'Стрижка' from public.staff_shift_items where booking_id = v_booking and shift_id = v_shift));
    perform pg_temp.must('«Выполнено» waits for the shift', (select status from public.bookings where id = v_booking) = 'confirmed');

    -- The next one ends the former. Whoever scans after the shift was closed still gets the visit.
    v_answer := public.walk_in_take(gen_random_uuid(), v_body || '{"client_name":"Гость","client_phone":"0700 11 22 34"}', v_master, true);
    v_entry := (v_answer #>> '{entry,id}')::uuid; v_booking := (v_answer #>> '{entry,booking_id}')::uuid;
    v_answer := public.walk_in_take(gen_random_uuid(), v_body, v_master, true);
    perform pg_temp.must('the next one ends the former', v_answer -> 'finished' ? v_entry::text);
    perform pg_temp.must('two lines and their sum', (select count(*) = 2 from public.staff_shift_items where shift_id = v_shift) and (select total_amount from public.staff_shifts where id = v_shift) = 1000);
    perform pg_temp.must('the number in one form', (select client_phone from public.bookings where id = v_booking) = '+996700112234');
    perform public.visit_claim_issue(v_entry, v_master, repeat('d', 64));
    update public.bookings set status = 'paid' where id = v_booking;
    -- Signed in through Google, no profile yet: the name of that account takes the place of what the master typed.
    delete from public.profiles where id = v_other;
    update auth.users set raw_user_meta_data = '{"name":"Probe Google"}' where id = v_other;
    perform pg_temp.must('a visit that is done', public.visit_claim(repeat('d', 64), v_other) ->> 'status' = 'yours');
    perform pg_temp.must('the name of the account', (select client_name from public.bookings where id = v_booking) = 'Probe Google');
    update public.walk_in_queue_entries set claim_until = now() - interval '1 minute', client_id = null where id = v_entry;
    perform pg_temp.must('an old QR', public.visit_claim_state(repeat('d', 64), v_client) = '{"status":"old"}'::jsonb
        and pg_temp.said(format('select public.visit_claim(%L, %L)::text', repeat('d', 64), v_client)) = 'VISIT_LINK_OLD');

    raise notice 'PROBE OK: take a client; rolling back';
    perform pg_advisory_lock(20270102, pg_backend_pid());
end;
$probe$;

rollback;
select case when pg_advisory_unlock(20270102, pg_backend_pid())
    then 'PROBE OK: take a client; rolled back' else 'PROBE FAILED: see the error above' end as probe;
