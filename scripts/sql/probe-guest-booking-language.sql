-- Probe of 20261231260000_guest_booking_language: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (one synthetic
-- business, its master and visits), always rolled back at the end; it locks no existing row and sends nothing (the queued
-- messages go with the rollback). Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-guest-booking-language.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_user uuid; v_biz uuid := gen_random_uuid();
    v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_request uuid := gen_random_uuid(); v_day date; v_payload jsonb; v_result jsonb; v_first jsonb; v_locale text; v_case record;
    v_open jsonb := '[{"start":"08:00","end":"22:00"}]'; v_secret text := repeat('a', 64);
begin
    if has_function_privilege('anon', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.create_confirmed_booking(uuid,jsonb,text,uuid)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;

    foreach v_user in array array[v_owner, v_client] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.profiles(id, full_name) values (v_client, 'Probe Client') on conflict (id) do update set full_name = excluded.full_name;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz)
        values (v_biz, v_owner, 'Probe language', 'probe-' || left(v_biz::text, 13), true, 'Asia/Bishkek');
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active) values (v_staff, v_biz, v_branch, 'Probe Master', true);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active)
        values (v_cut, v_biz, v_branch, 'Стрижка', 30, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true) on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from)
        values (v_biz, v_staff, v_branch, (now() at time zone 'Asia/Bishkek')::date);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_staff, v_biz, v_branch, 'week', (now() at time zone 'Asia/Bishkek')::date, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;

    v_day := (now() at time zone 'Asia/Bishkek')::date + 2;
    v_payload := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'service_id', v_cut, 'staff_id', v_staff, 'client_name', 'Probe Guest');

    -- Each language is kept; an unknown one and none are «not known» and never refuse the booking (the old site).
    for v_case in select * from (values (0, 'ru', 'ru'), (1, 'ky', 'ky'), (2, 'en', 'en'), (3, 'de', null), (4, null, null)) c(n, sent, kept) loop
        v_result := public.create_confirmed_booking(gen_random_uuid(), v_payload || jsonb_build_object(
            'start_at', (v_day + time '10:00' + v_case.n * interval '30 minutes') at time zone 'Asia/Bishkek',
            'client_phone', '+99655500011' || v_case.n) || case when v_case.sent is null then '{}' else jsonb_build_object('client_locale', v_case.sent) end,
            v_secret, null);
        select client_locale into v_locale from public.bookings where id = (v_result ->> 'booking_id')::uuid and source = 'guest';
        if not found or v_locale is distinct from v_case.kept then raise exception 'PROBE: % is stored as %', v_case.sent, v_locale; end if;
    end loop;

    -- The same request again in another language: the same booking, its first language.
    v_payload := v_payload || jsonb_build_object('start_at', (v_day + time '15:00') at time zone 'Asia/Bishkek', 'client_phone', '+996555000119');
    v_first := public.create_confirmed_booking(v_request, v_payload || '{"client_locale":"ky"}', v_secret, null);
    v_result := public.create_confirmed_booking(v_request, v_payload || '{"client_locale":"en"}', v_secret, null);
    select client_locale into v_locale from public.bookings where id = (v_first ->> 'booking_id')::uuid;
    if v_result <> v_first or v_locale <> 'ky' then raise exception 'PROBE: a retry is another booking or changed the language'; end if;

    -- A client with an account: their profile keeps the language, the booking has none.
    v_result := public.create_confirmed_booking(gen_random_uuid(), v_payload || jsonb_build_object('client_locale', 'en',
        'start_at', (v_day + time '16:00') at time zone 'Asia/Bishkek'), null, v_client);
    select client_locale into v_locale from public.bookings where id = (v_result ->> 'booking_id')::uuid and client_id = v_client;
    if not found or v_locale is not null then raise exception 'PROBE: an account booking has a guest language'; end if;

    raise notice 'PROBE OK: the guest language is kept, unknown stays null, a retry is the same booking, an account has none';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: guest booking language; rolled back' else 'PROBE FAILED: see the error above' end as probe;
