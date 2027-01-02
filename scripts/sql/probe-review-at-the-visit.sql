-- Probe of 20270102130000 (the review at the visit, busy elsewhere): for the live database after the migration. Safe to run any time: short
-- timeouts, only rows it creates itself, always rolled back; it locks no existing row and sends nothing (queued messages go with the rollback).
-- Every case: scripts/test-review-requests-isolated.cjs and scripts/test-queue-and-slots-db.mjs. Prints «PROBE OK», or stops at the first failed check.
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
do $probe$
declare
    v_user uuid := gen_random_uuid();
    v_owner uuid := gen_random_uuid();
    v_biz uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_branch uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_card uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_cut uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_day date := (now() at time zone 'Asia/Bishkek')::date + 3;
    v_at timestamptz := (v_day + time '15:00') at time zone 'Asia/Bishkek';
    v_hours jsonb := '[{"start":"09:00","end":"21:00"}]';
    v_week jsonb;
    v_times jsonb;
    v_booking uuid;
    v_said text;
begin
    insert into auth.users(id, aud, role, email) select u, 'authenticated', 'authenticated', 'probe-' || u || '@example.invalid' from unnest(array[v_user, v_owner]) u;
    select jsonb_object_agg(d::text, jsonb_build_object('intervals', v_hours, 'breaks', '[]'::jsonb)) into v_week from generate_series(1, 7) d;
    for i in 1 .. 2 loop
        insert into public.businesses(id, name, slug, tz, owner_id, is_approved, branch_limit) values (v_biz[i], 'Probe', 'probe-' || v_biz[i], 'Asia/Bishkek', v_owner, false, 1);
        insert into public.branches(id, biz_id, name, is_active) values (v_branch[i], v_biz[i], 'Probe', true);
        insert into public.staff(id, biz_id, branch_id, full_name, is_active, user_id) values (v_card[i], v_biz[i], v_branch[i], 'Probe', true, v_user);
        insert into public.services(id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to) values (v_cut[i], v_biz[i], v_branch[i], 'Probe', 30, true, 1, 1);
        insert into public.service_staff(service_id, staff_id, is_active) values (v_cut[i], v_card[i], true);
        insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_biz[i], v_branch[i], d, v_hours, '[]' from generate_series(0, 6) d;
        insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz[i], v_card[i], v_branch[i], v_day - 30);
        insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by) values (v_card[i], v_biz[i], v_branch[i], 'week', v_day - 30, v_week, 1, private.day_off_system_actor());
    end loop;
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name)
        values (v_biz[2], v_branch[2], v_cut[2], v_card[2], v_at, v_at + interval '30 minutes', 'confirmed', 'Probe') returning id into v_booking;
    -- One ahead cannot be reviewed; who is not its owner does not learn of it; the owner sees the time alone.
    if public.visit_can_be_reviewed(v_booking) then raise exception 'PROBE: a visit ahead can be reviewed'; end if;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    begin
        perform public.staff_elsewhere_times(v_biz[1], v_at - interval '1 hour', v_at + interval '1 hour');
        v_said := 'told';
    exception when insufficient_privilege then v_said := sqlerrm; end;
    if v_said is distinct from 'STAFF_ELSEWHERE_FORBIDDEN' then raise exception 'PROBE: a master learns the times of others: %', v_said; end if;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_times := public.staff_elsewhere_times(v_biz[1], v_at - interval '1 hour', v_at + interval '1 hour');
    if jsonb_array_length(v_times) <> 1 or v_times->0->>'staff_id' <> v_card[1]::text or (v_times->0->>'start_at')::timestamptz <> v_at
        or (select count(*) from jsonb_object_keys(v_times->0)) <> 3 then raise exception 'PROBE: the time elsewhere differs: %', v_times; end if;
    perform set_config('request.jwt.claims', '', true);
    if to_regprocedure('private.booking_has_review_guard()') is null or not exists (select 1 from pg_trigger where tgname = 'booking_has_review_guard' and tgrelid = 'public.bookings'::regclass and tgenabled = 'O')
        then raise exception 'PROBE: no guard of a review'; end if;
    if has_function_privilege('anon', 'public.staff_elsewhere_times(uuid, timestamptz, timestamptz)', 'execute') or has_function_privilege('authenticated', 'public.visit_can_be_reviewed(uuid)', 'execute')
        then raise exception 'PROBE: grants differ'; end if;
end;
$probe$;
select 'PROBE OK: the review at the visit, busy elsewhere' as result;
rollback;
