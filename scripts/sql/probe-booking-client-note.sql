-- Probe of 20261231760000_booking_client_note: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (one synthetic
-- business, its people and visits), always rolled back at the end; it locks no existing row and sends nothing (the queued
-- messages go with the rollback). Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-booking-client-note.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_other uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_second uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_staff2 uuid := gen_random_uuid();
    v_cut uuid := gen_random_uuid(); v_wash uuid := gen_random_uuid(); v_free uuid := gen_random_uuid();
    v_phone text := '+99655' || lpad((random() * 9999999)::bigint::text, 7, '0'); v_secret text := repeat('a1', 32);
    v_request uuid; v_mine uuid; v_guest uuid; v_none uuid; v_day date; v_payload jsonb; v_result jsonb; v_case record; v_row record; v_message text; v_seen text; v_count integer;
    v_open jsonb := '[{"start":"08:00","end":"22:00"}]';
begin
    if has_function_privilege('anon', 'private.booking_client_note(jsonb)', 'execute') or has_function_privilege('authenticated', 'private.booking_client_note(jsonb)', 'execute')
       or has_function_privilege('authenticated', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.anonymize_old_bookings_pii(integer)', 'execute')
       or not has_function_privilege('service_role', 'public.anonymize_old_bookings_pii(integer)', 'execute')
       or has_function_privilege('anon', 'public.dashboard_bookings_page(uuid,text,uuid,uuid,timestamptz,timestamptz,text,integer,integer)', 'execute')
       or not has_function_privilege('authenticated', 'public.dashboard_bookings_page(uuid,text,uuid,uuid,timestamptz,timestamptz,text,integer,integer)', 'execute')
       or has_column_privilege('authenticated', 'public.bookings', 'client_note', 'update') or has_column_privilege('authenticated', 'public.bookings', 'client_note', 'insert')
       or not has_column_privilege('authenticated', 'public.bookings', 'client_note', 'select') then
        raise exception 'PROBE: grants differ';
    end if;

    foreach v_user in array array[v_owner, v_client, v_other, v_master, v_second] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
        insert into public.profiles(id, full_name, phone) values (v_user, 'Probe', '0555 11-22-33')
            on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone;
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz)
        values (v_biz, v_owner, 'Probe note', 'probe-' || left(v_biz::text, 13), true, 'Asia/Bishkek');
    insert into public.user_roles(user_id, role_id, biz_id) select v_owner, r.id, v_biz from public.roles r where r.key = 'owner' on conflict do nothing;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active, user_id)
        values (v_staff, v_biz, v_branch, 'Probe Master', true, v_master), (v_staff2, v_biz, v_branch, 'Probe Second', true, v_second);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active)
        values (v_cut, v_biz, v_branch, 'Стрижка', 15, 100, 100, true), (v_wash, v_biz, v_branch, 'Мытьё', 15, 50, 80, true), (v_free, v_biz, v_branch, 'Консультация', 15, 0, 0, true);
    insert into public.service_staff(service_id, staff_id, is_active)
        select s, m, true from unnest(array[v_cut, v_wash, v_free]) s, unnest(array[v_staff, v_staff2]) m on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from)
        select v_biz, m, v_branch, (now() at time zone 'Asia/Bishkek')::date from unnest(array[v_staff, v_staff2]) m;
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select m, v_biz, v_branch, 'week', (now() at time zone 'Asia/Bishkek')::date, (select jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)) from generate_series(1, 7) d), 1, private.day_off_system_actor()
          from unnest(array[v_staff, v_staff2]) m;

    v_day := (now() at time zone 'Asia/Bishkek')::date + 2;
    v_payload := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'service_id', v_cut, 'staff_id', v_staff);

    -- Not a text, or longer than a wish may be: refused, and nothing is left behind.
    foreach v_message in array array['5', '{"text":"x"}', '["x"]', 'true', to_jsonb(repeat('я', 301))::text] loop
        begin
            perform public.create_confirmed_booking(gen_random_uuid(), v_payload
                || jsonb_build_object('start_at', (v_day + time '09:00') at time zone 'Asia/Bishkek', 'client_note', v_message::jsonb), null, v_client);
            raise exception 'PROBE: % was taken', left(v_message, 20);
        exception when invalid_parameter_value then
            if sqlerrm <> 'INVALID_BOOKING_REQUEST' then raise exception 'PROBE: % was answered with %', left(v_message, 20), sqlerrm; end if;
        end;
    end loop;
    if exists (select 1 from public.bookings where biz_id = v_biz) then raise exception 'PROBE: a refused booking left something behind'; end if;

    -- What is stored: one line, nothing typed is null.
    for v_case in select row_number() over () as n, c.* from (values
        (E'  Позвоните,\n\tесли  задержусь\r\n', 'Позвоните, если задержусь'), (repeat('я', 300), repeat('я', 300)), (E' \n ', null), ('', null), ('<b>тихо</b> 🙂', '<b>тихо</b> 🙂')) c(typed, stored) loop
        v_result := public.create_confirmed_booking(gen_random_uuid(), v_payload
            || jsonb_build_object('start_at', (v_day + time '10:00' + v_case.n * interval '30 minutes') at time zone 'Asia/Bishkek', 'client_note', v_case.typed), null, v_client);
        select client_note, notification_revision into v_row from public.bookings where id = (v_result ->> 'booking_id')::uuid;
        if v_row.client_note is distinct from v_case.stored then raise exception 'PROBE: «%» was stored as «%»', left(v_case.typed, 40), v_row.client_note; end if;
    end loop;

    -- One person has five visits ahead in a place at the most (20261231920000): these five go, the next ones are booked.
    delete from public.bookings where biz_id = v_biz;

    -- Installed apps and the previous site send no wish at all.
    v_result := public.create_confirmed_booking(gen_random_uuid(), v_payload || jsonb_build_object('start_at', (v_day + time '13:00') at time zone 'Asia/Bishkek'), null, v_client);
    v_none := (v_result ->> 'booking_id')::uuid;
    if (select client_note from public.bookings where id = v_none) is not null then raise exception 'PROBE: a wish nobody typed'; end if;

    -- The answer was lost and the client changed the wish or removed it: the same booking, the wish as it was left, no other message to anybody.
    v_request := gen_random_uuid();
    v_payload := v_payload || jsonb_build_object('start_at', (v_day + time '14:00') at time zone 'Asia/Bishkek', 'services', jsonb_build_array(
        jsonb_build_object('service_id', v_cut, 'duration_min', 15, 'order_index', 0), jsonb_build_object('service_id', v_wash, 'duration_min', 15, 'order_index', 1)));
    v_result := public.create_confirmed_booking(v_request, v_payload || '{"client_note":"Первое"}', null, v_client);
    v_mine := (v_result ->> 'booking_id')::uuid;
    select b.notification_revision, (select count(*) from public.booking_notification_outbox o where o.booking_id = b.id) as queued into v_row from public.bookings b where b.id = v_mine;
    if public.create_confirmed_booking(v_request, v_payload, null, v_client) is distinct from v_result then raise exception 'PROBE: a repeat is another booking'; end if;
    if (select client_note from public.bookings where id = v_mine) is not null then raise exception 'PROBE: a removed wish is still on the booking'; end if;
    if public.create_confirmed_booking(v_request, v_payload || '{"client_note":"Второе"}', null, v_client) is distinct from v_result then raise exception 'PROBE: a repeat is another booking'; end if;
    if (select client_note from public.bookings where id = v_mine) is distinct from 'Второе' then raise exception 'PROBE: the last wish is not on the booking'; end if;
    if (select (b.notification_revision, (select count(*) from public.booking_notification_outbox o where o.booking_id = b.id)) from public.bookings b where b.id = v_mine)
        is distinct from (v_row.notification_revision, v_row.queued) then raise exception 'PROBE: a changed wish sent a message'; end if;

    -- A guest.
    v_payload := v_payload || jsonb_build_object('start_at', (v_day + time '15:00') at time zone 'Asia/Bishkek', 'client_name', 'Гость', 'client_phone', v_phone, 'client_note', 'Без разговоров');
    v_guest := (public.create_confirmed_booking(gen_random_uuid(), v_payload, v_secret, null) ->> 'booking_id')::uuid;
    if (select concat_ws('|', source, client_note) from public.bookings where id = v_guest) <> 'guest|Без разговоров' then raise exception 'PROBE: the wish of a guest is lost'; end if;

    -- Who reads it: the client their own, the master of the visit, the owner. Nobody else.
    for v_case in select * from (values ('client', v_client, v_mine, 'Второе'), ('master', v_master, v_mine, 'Второе'), ('owner', v_owner, v_mine, 'Второе'), ('master of the guest', v_master, v_guest, 'Без разговоров'),
        ('another client', v_other, v_mine, null), ('another master', v_second, v_mine, null), ('nobody signed in', null, v_guest, null)) c(who, id, booking, reads) loop
        perform set_config('request.jwt.claims', case when v_case.id is null then '{"role":"anon"}' else jsonb_build_object('sub', v_case.id, 'role', 'authenticated')::text end, true),
            set_config('request.jwt.claim.sub', coalesce(v_case.id::text, ''), true),
            set_config('role', case when v_case.id is null then 'anon' else 'authenticated' end, true);
        select b.client_note into v_seen from public.bookings b where b.id = v_case.booking;
        perform set_config('role', 'postgres', true);
        if v_seen is distinct from v_case.reads then raise exception 'PROBE: % reads «%»', v_case.who, v_seen; end if;
    end loop;

    -- The owner's list: the wish and the price of all the services together; no price is null, not zero.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_owner::text, true), set_config('role', 'authenticated', true);
    v_result := public.dashboard_bookings_page(v_biz, 'any', p_limit => 100);
    perform set_config('role', 'postgres', true);
    select count(*) into v_count from jsonb_array_elements(v_result -> 'rows') r
     where (r ->> 'id' = v_mine::text and r ->> 'client_note' = 'Второе' and (r ->> 'price_from')::numeric = 150 and (r ->> 'price_to')::numeric = 180)
        or (r ->> 'id' = v_none::text and r ->> 'client_note' is null and (r ->> 'price_from')::numeric = 100 and (r ->> 'price_to')::numeric = 100);
    if v_count <> 2 then raise exception 'PROBE: the list of the owner is %', v_result; end if;
    update public.bookings set service_id = v_free where id = v_none;
    if not public.dashboard_bookings_page(v_biz, 'any', p_search => left(v_none::text, 8)) -> 'rows' -> 0 @> '{"price_from": null, "price_to": null}' then
        raise exception 'PROBE: a visit without a price has one';
    end if;

    -- It goes with the client's other data: an account deleted, a guest erased by the salon. Another edit of the booking keeps it.
    update public.bookings set client_name = 'Другое имя' where id in (v_mine, v_guest);
    if (select count(*) from public.bookings where id in (v_mine, v_guest) and client_note is not null) <> 2 then raise exception 'PROBE: an ordinary edit erased the wish'; end if;
    update public.bookings set client_id = null where id = v_mine;
    update public.bookings set client_name = 'Удалённый пользователь', client_phone = null where id = v_guest;
    if exists (select 1 from public.bookings where id in (v_mine, v_guest) and client_note is not null) then raise exception 'PROBE: the wish outlived the client''s data'; end if;

    raise notice 'PROBE OK: what the client asks for is on the booking, for its people only, and leaves with the client''s data';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: booking client note; rolled back' else 'PROBE FAILED: see the error above' end as probe;
