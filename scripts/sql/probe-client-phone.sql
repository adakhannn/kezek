-- Probe of 20261231670000_client_phone_before_booking: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (one synthetic
-- business, its people and visits), always rolled back at the end; it locks no existing row and sends nothing (the queued
-- messages go with the rollback). Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-client-phone.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_none uuid := gen_random_uuid(); v_profile uuid := gen_random_uuid(); v_signin uuid := gen_random_uuid();
    v_whatsapp uuid := gen_random_uuid(); v_unproven uuid := gen_random_uuid(); v_words uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid(); v_wash uuid := gen_random_uuid();
    v_request uuid; v_day date; v_payload jsonb; v_two jsonb; v_result jsonb; v_again jsonb; v_row record; v_case record; v_message text; v_slot int := 0;
    v_open jsonb := '[{"start":"08:00","end":"22:00"}]';
begin
    if has_function_privilege('anon', 'private.client_contact_phone(uuid)', 'execute') or has_function_privilege('authenticated', 'private.client_contact_phone(uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.whatsapp_assistant_claim_draft(uuid,text)', 'execute')
       or has_function_privilege('authenticated', 'public.telegram_assistant_share_contact(text,jsonb,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.whatsapp_assistant_claim_draft(uuid,text)', 'execute')
       or not has_function_privilege('service_role', 'public.telegram_assistant_share_contact(text,jsonb,uuid)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;

    foreach v_user in array array[v_owner, v_none, v_profile, v_signin, v_whatsapp, v_unproven, v_words] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    -- The number an account signs in with is stored without «+». This one has no profile row yet.
    update auth.users set phone = '996' || lpad((random() * 999999999)::bigint::text, 9, '7') where id = v_signin;
    insert into public.profiles(id, full_name, phone, whatsapp_phone, whatsapp_verified) values
        (v_none, 'Probe None', null, null, false), (v_profile, 'Probe Profile', '0555 11-22-33', '+996700112233', true),
        (v_whatsapp, 'Probe WhatsApp', ' ', '+996700445566', true), (v_unproven, 'Probe Unproven', null, '+996700778899', false),
        (v_words, 'Probe Words', 'уточнить', null, false)
        on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone, whatsapp_phone = excluded.whatsapp_phone, whatsapp_verified = excluded.whatsapp_verified;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz)
        values (v_biz, v_owner, 'Probe phone', 'probe-' || left(v_biz::text, 13), true, 'Asia/Bishkek');
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active) values (v_staff, v_biz, v_branch, 'Probe Master', true);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active)
        values (v_cut, v_biz, v_branch, 'Стрижка', 15, 100, 100, true), (v_wash, v_biz, v_branch, 'Мытьё', 15, 50, 50, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true), (v_wash, v_staff, true) on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from)
        values (v_biz, v_staff, v_branch, (now() at time zone 'Asia/Bishkek')::date);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_staff, v_biz, v_branch, 'week', (now() at time zone 'Asia/Bishkek')::date, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;

    v_day := (now() at time zone 'Asia/Bishkek')::date + 2;
    v_payload := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'service_id', v_cut, 'staff_id', v_staff);
    v_two := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'staff_id', v_staff, 'services', jsonb_build_array(
        jsonb_build_object('service_id', v_cut, 'duration_min', 15, 'order_index', 0), jsonb_build_object('service_id', v_wash, 'duration_min', 15, 'order_index', 1)));

    -- Nobody to call: refused, and nothing is left behind, so the same request may be sent again with the number.
    for v_case in select * from (values (v_none, null, 'CLIENT_PHONE_REQUIRED'), (v_unproven, null, 'CLIENT_PHONE_REQUIRED'), (v_words, null, 'CLIENT_PHONE_REQUIRED'),
        (v_none, 'звоните маме', 'INVALID_CLIENT_PHONE'), (v_none, '+99655512', 'INVALID_CLIENT_PHONE'), (v_profile, '12', 'INVALID_CLIENT_PHONE')) c(who, typed, refusal) loop
        v_message := null;
        begin
            perform public.create_confirmed_booking(gen_random_uuid(), v_payload || jsonb_build_object('start_at', (v_day + time '09:00') at time zone 'Asia/Bishkek')
                || case when v_case.typed is null then '{}' else jsonb_build_object('client_phone', v_case.typed) end, null, v_case.who);
        exception when invalid_parameter_value then v_message := sqlerrm;
        end;
        if v_message is distinct from v_case.refusal then raise exception 'PROBE: «%» was answered with %', v_case.typed, v_message; end if;
    end loop;
    if exists (select 1 from public.bookings where biz_id = v_biz) or (select phone from public.profiles where id = v_words) <> 'уточнить' then
        raise exception 'PROBE: a refused booking left something behind';
    end if;

    -- What the business sees, and what the profile keeps: who, typed, several services, the booking's number, the profile after.
    for v_case in select * from (values
        (v_none, '0555 12-34-56', false, '+996555123456', '+996555123456'),        -- typed: the booking and the empty profile
        (v_none, null, true, '+996555123456', '+996555123456'),                    -- the next booking has it already
        (v_words, '+77011234567', true, '+77011234567', '+77011234567'),           -- words in the profile are not a number
        (v_profile, null, false, '+996555112233', '0555 11-22-33'),                -- the profile's before the WhatsApp one
        (v_profile, '+996555000000', true, '+996555000000', '0555 11-22-33'),      -- another number for this visit: the profile stays
        (v_whatsapp, null, false, '+996700445566', ' ')) c(who, typed, several, booked, kept) loop
        v_slot := v_slot + 1;
        v_request := gen_random_uuid();
        v_result := public.create_confirmed_booking(v_request, (case when v_case.several then v_two else v_payload end)
            || jsonb_build_object('start_at', (v_day + time '10:00' + v_slot * interval '45 minutes') at time zone 'Asia/Bishkek')
            || case when v_case.typed is null then '{}' else jsonb_build_object('client_phone', v_case.typed) end, null, v_case.who);
        select b.client_phone, b.client_name, b.for_other, b.status, p.phone into v_row from public.bookings b join public.profiles p on p.id = b.client_id
         where b.id = (v_result ->> 'booking_id')::uuid;
        if v_row.client_phone is distinct from v_case.booked or v_row.phone is distinct from v_case.kept or v_row.for_other or v_row.status <> 'confirmed' or v_row.client_name not like 'Probe %' then
            raise exception 'PROBE: case % gave %', v_slot, v_row;
        end if;
        -- The same request again without the number, or with it, is the same booking.
        v_again := public.create_confirmed_booking(v_request, (case when v_case.several then v_two else v_payload end)
            || jsonb_build_object('start_at', (v_day + time '10:00' + v_slot * interval '45 minutes') at time zone 'Asia/Bishkek')
            || (case when v_case.typed is null then '{"client_phone":"+996555999999"}' else '{}' end)::jsonb, null, v_case.who);
        if v_again is distinct from v_result then raise exception 'PROBE: a repeat of case % answered %', v_slot, v_again; end if;
    end loop;

    -- An account that signs in by phone and has no profile row books several services at once.
    v_result := public.create_confirmed_booking(gen_random_uuid(), v_two || jsonb_build_object('start_at', (v_day + time '16:00') at time zone 'Asia/Bishkek'), null, v_signin);
    if (select b.client_phone from public.bookings b where b.id = (v_result ->> 'booking_id')::uuid) is distinct from (select '+' || u.phone from auth.users u where u.id = v_signin)
       or not exists (select 1 from public.profiles where id = v_signin and phone like '+996%') then
        raise exception 'PROBE: the sign-in number is not on the booking';
    end if;

    -- A booking for someone else: their name, the number of the one who booked.
    v_result := public.create_confirmed_booking(gen_random_uuid(), v_payload || jsonb_build_object('start_at', (v_day + time '17:00') at time zone 'Asia/Bishkek', 'visitor_name', 'Мама'), null, v_profile);
    select b.client_phone, b.client_name, b.for_other into v_row from public.bookings b where b.id = (v_result ->> 'booking_id')::uuid;
    if v_row.client_phone <> '+996555112233' or v_row.client_name <> 'Мама' or not v_row.for_other then raise exception 'PROBE: a booking for someone else is %', v_row; end if;

    raise notice 'PROBE OK: a client books with a number the business can call, or is asked for it';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: client phone; rolled back' else 'PROBE FAILED: see the error above' end as probe;
