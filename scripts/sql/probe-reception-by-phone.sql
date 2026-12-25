-- Probe of 20261231790000_reception_by_phone (docs/RECEPTION_DESK.md): for the live database after the migration, and in CI on the full
-- chain (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (one synthetic business in a zone
-- where it is 11 o'clock now, its people and tablet), always rolled back at the end; it locks no existing row and sends nothing. Two phones at one
-- moment are in scripts/test-queue-and-slots-db.mjs; the grants of every desk and queue function in probe-reception-desk.sql and probe-queue-and-slots.sql.
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-reception-by-phone.sql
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
-- A press on the phone.
create function pg_temp.pressed(p_code text, p_user uuid, p_as text, p_number integer default null, p_name text default null, p_phone text default null, p_locale text default 'ru')
returns text language sql as $$
    select pg_temp.said(format('select public.desk_code_use(%L, %L, %L, %L, %L, %L, %L)::text', p_code, p_user, p_as, p_number, p_name, p_phone, p_locale));
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_outsider uuid := gen_random_uuid(); v_platform uuid := gen_random_uuid();
    v_client uuid := gen_random_uuid(); v_new uuid := gen_random_uuid(); v_absent uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_tz text; v_today date; v_now timestamptz := date_trunc('minute', now()); v_open jsonb := '[{"start":"00:00","end":"23:59"}]';
    v_hash text[] := array(select encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex') from generate_series(1, 12));
    v_key text := v_hash[1]; v_page text := v_hash[2]; v_code text := v_hash[3]; v_code2 text := v_hash[4]; v_code3 text := v_hash[5]; v_code4 text := v_hash[6];
    v_device uuid; v_visit uuid; v_unlock uuid; v_entry uuid; v_event uuid; v_booking uuid; v_request uuid := gen_random_uuid(); v_json jsonb; v_row jsonb; v_text text; v_case record; v_at timestamptz;
    v_ok constant text := 'ok {"status": "open"}';
begin
    -- A zone where it is 11:xx now, so the working day leaves room on both sides at any hour.
    select z.name into v_tz from pg_timezone_names z where z.name ~ '^Etc/GMT[-+][0-9]+$' and extract(hour from now() at time zone z.name) = 11 order by z.name limit 1;
    v_today := (now() at time zone v_tz)::date;
    foreach v_user in array array[v_owner, v_admin, v_master, v_outsider, v_platform, v_client, v_new, v_absent] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.user_global_roles(user_id, role_id) select v_platform, r.id from public.roles r where r.key = 'super_admin' and r.scope = 'platform';
    -- The first of them signed up a minute ago: no number, and the address stands where the name should.
    insert into public.profiles(id, full_name, phone) values (v_new, 'probe@example.invalid', null), (v_client, 'Айгуль Secret', '+996700112233'), (v_absent, 'Азиз', '+996700112244')
        on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone;
    -- «Очередь ведёт салон», a place on the map, open shifts asked for: nothing of that is asked at the tablet.
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit, walk_in_queue_mode, walk_in_requires_shift, walk_in_max_wait_min, walk_in_join_radius_m)
        values (v_biz, v_owner, 'Probe tablet', 'probe-' || left(v_biz::text, 13), true, v_tz, 5, 'staff', true, 480, 100);
    insert into public.branches(id, biz_id, name, is_active, coords) values (v_branch, v_biz, 'Probe', true, 'SRID=4326;POINT(72.7985 40.5283)');
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values (v_a, v_biz, v_branch, 'Probe At work', v_master, true), (v_b, v_biz, v_branch, 'Probe Shift later', v_outsider, true);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (v_cut, v_biz, v_branch, 'Стрижка', 30, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_a, true), (v_cut, v_b, true) on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_biz, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) select v_biz, s, v_branch, v_today - 30 from unnest(array[v_a, v_b]) s;
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select s, v_biz, v_branch, 'week', v_today - 30, w.days, 1, private.day_off_system_actor()
          from unnest(array[v_a, v_b]) s, (select jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)) as days from generate_series(1, 7) d) w;
    insert into public.staff_shifts(id, staff_id, biz_id, branch_id, shift_date, opened_at, status) values (gen_random_uuid(), v_a, v_biz, v_branch, v_today, now() - interval '2 hours', 'open');
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_admin);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    perform public.set_desk_enabled(v_biz, v_platform, true);
    perform public.desk_pair_start(v_hash[7], v_hash[8]);
    perform public.desk_pair_approve(v_biz, v_owner, v_hash[8], v_branch, 'Probe tablet');
    perform public.desk_pair_claim(v_hash[7], v_key);
    select d.id into strict v_device from public.desk_devices d where d.biz_id = v_biz;

    -- ------------------------------------------------ the door
    if pg_temp.said(format('select public.desk_door_code(%L, %L, %L, 47)::text', v_hash[9], v_page, v_code)) is distinct from 'DESK_DEVICE'
       or not public.desk_door_code(v_key, v_page, v_code, 47)
       or public.desk_door(v_key, v_page, null, false) is distinct from '{"moved": false, "opened": null, "over": false, "renew": false, "seen": null}'::jsonb
       or public.desk_door(v_key, v_hash[9], null, false) is distinct from '{"moved": true}'::jsonb then raise exception 'PROBE: the door of the tablet differs: %', public.desk_door(v_key, v_page, null, false); end if;
    v_json := public.desk_code_state(v_code, null);
    if v_json is distinct from jsonb_build_object('status', 'ready', 'business_name', 'Probe tablet', 'business_slug', 'probe-' || left(v_biz::text, 13), 'branch_name', 'Probe', 'device_name', 'Probe tablet',
            'time_zone', v_tz, 'queue', true, 'masters', 2, 'busy', false, 'asleep', false, 'person', null)
       or public.desk_code_state(v_hash[9], v_client) is distinct from '{"status": "old"}'::jsonb or public.desk_door(v_key, v_page, null, false) ->> 'seen' is distinct from '0' then
        raise exception 'PROBE: a phone that has read the code is told %', v_json; end if;

    -- ------------------------------------------------ somebody who has just signed up
    v_json := public.desk_code_state(v_code, v_new) -> 'person';
    if v_json is distinct from '{"name": null, "phone": false, "team": false, "numbers": null, "opened": null, "queued": null, "booking": null}'::jsonb then raise exception 'PROBE: a new person is told %', v_json; end if;
    for v_case in select * from (values
        ('nobody', null::uuid, 'Нурлан', '+996700112255', 'DESK_COMMAND'),
        ('without a number', v_new, 'Нурлан', null, 'WALK_IN_PHONE_REQUIRED'),
        ('with half of a number', v_new, 'Нурлан', '12', 'WALK_IN_PHONE_INVALID'),
        ('without a name', v_new, null, '+996700112255', 'DESK_NAME_REQUIRED'),
        ('with an address for a name', v_new, 'probe@example.invalid', '+996700112255', 'DESK_NAME_REQUIRED')) c(who, actor, name, phone, answer) loop
        v_text := pg_temp.pressed(v_code, v_case.actor, 'client', null, v_case.name, v_case.phone);
        if v_text is distinct from v_case.answer then raise exception 'PROBE: % was answered %', v_case.who, v_text; end if;
    end loop;
    v_text := pg_temp.pressed(v_code, v_new, 'client', null, '  Нурлан   Secret ', '0700 11 22 55', 'ky');
    if v_text is distinct from v_ok or (select p.full_name || ' ' || p.phone from public.profiles p where p.id = v_new) is distinct from 'Нурлан Secret +996700112255' then
        raise exception 'PROBE: a new person was answered %', v_text; end if;

    -- The tablet learns of it, the first word of the name only, and again until it says that it shows the screen.
    v_json := public.desk_door(v_key, v_page, null, false);
    v_visit := (v_json #>> '{opened,id}')::uuid;
    if v_json is distinct from jsonb_build_object('moved', false, 'opened', jsonb_build_object('as', 'client', 'id', v_visit, 'name', 'Нурлан', 'locale', 'ky'), 'over', false, 'renew', false, 'seen', 0)
       or v_visit is null or public.desk_door(v_key, v_page, null, false) is distinct from v_json then raise exception 'PROBE: the tablet is offered %', v_json; end if;
    if public.desk_code_state(v_code, v_new) #> '{person,opened}' is distinct from '{"as": "client", "shown": false}'::jsonb or public.desk_code_state(v_code, v_new) ->> 'busy' is distinct from 'false'
       or public.desk_code_state(v_code, v_client) ->> 'busy' is distinct from 'true' or public.desk_code_state(v_code, v_client) #>> '{person,opened}' is not null
       or pg_temp.pressed(v_code, v_client, 'client') is distinct from 'DESK_TAKEN' then raise exception 'PROBE: a taken tablet is free, or its person is not told: %', public.desk_code_state(v_code, v_new); end if;
    if public.desk_door(v_key, v_page, v_visit, false) is distinct from '{"moved": false, "opened": null, "over": false, "renew": false, "seen": 0}'::jsonb
       or public.desk_code_state(v_code, v_new) #>> '{person,opened,shown}' is distinct from 'true' then raise exception 'PROBE: a shown screen is not known as shown'; end if;
    -- Pressed again: the same screen. A page that shows it stays as it is, one that has lost it gets it back.
    if pg_temp.pressed(v_code, v_new, 'client', null, 'Другое имя', '+996700999999') is distinct from v_ok or public.desk_door(v_key, v_page, null, false) #>> '{opened,id}' is distinct from v_visit::text
       or public.desk_door(v_key, v_page, v_visit, false) -> 'opened' is distinct from 'null'::jsonb or (select count(*) from public.desk_visits v where v.device_id = v_device) <> 1
       or (select p.full_name || ' ' || p.phone from public.profiles p where p.id = v_new) is distinct from 'Нурлан Secret +996700112255' then raise exception 'PROBE: a second press differs'; end if;
    -- Its terms; then the tablet is free, and the old screen does nothing more.
    for v_case in select * from (values
        ('not shown for half a minute', 'offered_at = clock_timestamp() - interval ''31 seconds'''), ('left alone', 'last_action_at = clock_timestamp() - interval ''91 seconds'''),
        ('open for ten minutes', 'opened_at = clock_timestamp() - interval ''601 seconds''')) c(what, change) loop
        begin
            execute format('update public.desk_visits set %s where id = %L', v_case.change, v_visit);
            v_text := pg_temp.said(format('select public.desk_visit_context(%L, %L)::text', v_key, v_visit)) || ' ' || (public.desk_door(v_key, v_page, v_visit, true) ->> 'over') || ' ' || pg_temp.pressed(v_code, v_client, 'client');
            raise exception using errcode = 'PRB01', message = v_text;
        exception when sqlstate 'PRB01' then
            if sqlerrm is distinct from 'DESK_VISIT_OVER true ' || v_ok then raise exception 'PROBE: a screen % was answered %', v_case.what, sqlerrm; end if;
        end;
    end loop;
    -- A question without a touch does not keep it open, a touch does.
    update public.desk_visits set last_action_at = clock_timestamp() - interval '60 seconds' where id = v_visit returning last_action_at into v_at;
    perform public.desk_door(v_key, v_page, v_visit, false);
    if (select last_action_at from public.desk_visits where id = v_visit) is distinct from v_at then raise exception 'PROBE: the poll keeps a screen open'; end if;
    perform public.desk_door(v_key, v_page, v_visit, true);
    if (select last_action_at from public.desk_visits where id = v_visit) <= v_at then raise exception 'PROBE: a touch does not keep a screen open'; end if;

    -- ------------------------------------------------ the client at the tablet
    v_json := public.desk_visit_context(v_key, v_visit);
    if v_json is distinct from jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'business_name', 'Probe tablet', 'branch_name', 'Probe', 'time_zone', v_tz, 'name', 'Нурлан', 'locale', 'ru', 'last_service_ids', '[]'::jsonb) then
        raise exception 'PROBE: the screen is told %', v_json; end if;
    -- No right of the team, no right without the row, nothing from afar.
    perform set_config('kezek.desk_visit', v_visit::text, true);
    if private.booking_team_access(v_new, v_biz, v_branch) or private.desk_actor(v_new, v_branch) or private.desk_free_times(v_biz) or private.desk_visit_device(v_biz, v_new) is distinct from v_device
       or private.desk_visit_device(v_biz, v_client) is not null or private.desk_visit_device(gen_random_uuid(), v_new) is not null then raise exception 'PROBE: a client''s screen gives too much'; end if;
    perform set_config('kezek.desk_visit', gen_random_uuid()::text, true);
    if private.desk_visit_device(v_biz, v_new) is not null then raise exception 'PROBE: a made up screen is a tablet'; end if;
    perform set_config('kezek.desk_visit', '', true);
    v_json := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'staff_id', v_a, 'service_ids', jsonb_build_array(v_cut));
    if pg_temp.said(format('select public.walk_in_join(%L, %L, %L, %L)::text', gen_random_uuid(), v_json, v_new, 'client_web')) is distinct from 'WALK_IN_DISABLED'
       or public.walk_in_preview(v_biz, v_branch, null, array[v_cut], v_new, 'client_web') ->> 'reason' is distinct from 'disabled'
       or pg_temp.said(format('select public.desk_command(%L, %L, %L, %L)::text', v_key, v_visit, 'walk_in_staff_queue', '{}')) is distinct from 'DESK_LOCKED'
       or pg_temp.said(format('select public.desk_visit_preview(%L, %L, null, array[%L]::uuid[])::text', v_key, gen_random_uuid(), v_cut)) is distinct from 'DESK_VISIT_OVER' then
        raise exception 'PROBE: a client reaches the queue past the tablet'; end if;

    -- One master is busy for an hour, the other has not opened the shift: both can be chosen, «Любой мастер» is the one at work.
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (v_biz, v_branch, v_cut, v_a, v_now - interval '10 minutes', v_now + interval '50 minutes', 'confirmed', 'web', 'Probe Booked');
    v_json := public.desk_visit_preview(v_key, v_visit, null, array[v_cut]);
    if v_json ->> 'staff_id' is distinct from v_a::text or v_json ->> 'available' is distinct from 'true' or v_json ? 'online_start' or jsonb_array_length(v_json -> 'options') is distinct from 2
       or not (v_json -> 'options') @> jsonb_build_array(jsonb_build_object('staff_id', v_a, 'shift_open', true), jsonb_build_object('staff_id', v_b, 'available', true, 'shift_open', false)) then
        raise exception 'PROBE: the masters at the tablet are %', v_json; end if;
    begin
        insert into public.staff_shifts(id, staff_id, biz_id, branch_id, shift_date, opened_at, closed_at, status) values (gen_random_uuid(), v_b, v_biz, v_branch, v_today, now() - interval '2 hours', now() - interval '1 hour', 'closed');
        raise exception using errcode = 'PRB01', message = pg_temp.said(format('select public.desk_visit_join(%L, %L, %L, %L, array[%L]::uuid[])::text', v_key, v_visit, gen_random_uuid(), v_b, v_cut));
    exception when sqlstate 'PRB01' then
        if sqlerrm is distinct from 'WALK_IN_SHIFT_CLOSED' then raise exception 'PROBE: a master who has gone home was answered %', sqlerrm; end if;
    end;

    v_json := public.desk_visit_join(v_key, v_visit, v_request, v_b, array[v_cut]);
    v_entry := (v_json #>> '{entry,id}')::uuid;
    if v_json ->> 'replayed' is distinct from 'false' or not exists (select 1 from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id where e.id = v_entry and e.client_id = v_new
            and e.staff_id = v_b and e.branch_id = v_branch and e.origin = 'client_web' and e.desk_device_id = v_device and e.status = 'waiting' and b.client_phone = '+996700112255')
       or not exists (select 1 from public.booking_notification_outbox o where o.id = (v_json ->> 'notify_event_id')::uuid and o.event_type = 'queue_joined' and o.booking_id = (v_json #>> '{entry,booking_id}')::uuid)
       or not exists (select 1 from public.booking_events x where x.booking_id = (v_json #>> '{entry,booking_id}')::uuid and x.kind = 'created' and x.actor_id = v_new and x.actor_role = 'client' and x.via = 'desk' and x.desk_device_id = v_device)
       or (select v.end_reason from public.desk_visits v where v.id = v_visit) is distinct from 'joined' then raise exception 'PROBE: the place taken at the tablet is %', v_json; end if;
    -- The answer was lost and the tablet asks again; another request finds the screen closed; the phone knows the place.
    if public.desk_visit_join(v_key, v_visit, v_request, v_b, array[v_cut]) is distinct from jsonb_build_object('entry', private.walk_in_entry_view(v_entry, true), 'replayed', true)
       or pg_temp.said(format('select public.desk_visit_join(%L, %L, %L, %L, array[%L]::uuid[])::text', v_key, v_visit, gen_random_uuid(), v_a, v_cut)) is distinct from 'DESK_VISIT_OVER'
       or public.desk_door(v_key, v_page, v_visit, true) ->> 'over' is distinct from 'true' or public.desk_code_state(v_code, v_new) #>> '{person,queued,here}' is distinct from 'true'
       or public.desk_code_state(v_code, v_new) #>> '{person,queued,entry_id}' is distinct from v_entry::text or pg_temp.pressed(v_code, v_new, 'client') is distinct from 'WALK_IN_ALREADY_QUEUED' then
        raise exception 'PROBE: after the place is taken the tablet or the phone differ: %', public.desk_code_state(v_code, v_new); end if;

    -- ------------------------------------------------ «Я у мастера»
    if pg_temp.said(format('select public.walk_in_client_here(%L, %L)::text', v_entry, v_new)) is distinct from 'WALK_IN_INVALID_TRANSITION' then raise exception 'PROBE: somebody who waits says that they are at the master'; end if;
    perform public.walk_in_command(v_entry, 'skip', v_owner, 'reception');
    if public.walk_in_client_entries(v_new) #>> '{0,here_until}' is null or pg_temp.said(format('select public.walk_in_client_here(%L, %L)::text', v_entry, v_client)) is distinct from 'WALK_IN_NOT_FOUND' then
        raise exception 'PROBE: «Я у мастера» is offered to the wrong person: %', public.walk_in_client_entries(v_new); end if;
    v_json := public.walk_in_client_here(v_entry, v_new);
    v_event := (v_json ->> 'notify_event_id')::uuid;
    if v_json #>> '{entry,here_at}' is null or v_json #>> '{entry,here_until}' is not null or (select o.event_type from public.booking_notification_outbox o where o.id = v_event) is distinct from 'queue_here'
       or public.walk_in_queue_skip_reason(v_event) is not null or public.walk_in_client_here(v_entry, v_new) is distinct from v_json || '{"notify_event_id": null}'::jsonb
       or public.claim_booking_notification(v_event, 60) ->> 'status' is distinct from 'processing' then raise exception 'PROBE: «Я у мастера» was answered %', v_json; end if;
    v_json := public.desk_day(v_biz, v_branch, v_today, v_owner);
    if not v_json -> 'claims' @> jsonb_build_array(jsonb_build_object('entry_id', v_entry, 'status', 'skipped', 'staff_name', 'Probe Shift later', 'client_name', 'Нурлан Secret', 'tablet', true, 'called', false)) then
        raise exception 'PROBE: the owner is not told who says to be here: %', v_json -> 'claims'; end if;
    perform public.walk_in_command(v_entry, 'return', v_owner, 'reception');
    if public.walk_in_queue_skip_reason(v_event) is distinct from 'queue_state_changed' or public.desk_day(v_biz, v_branch, v_today, v_owner) -> 'claims' is distinct from '[]'::jsonb then
        raise exception 'PROBE: a place brought back is still a complaint'; end if;
    perform public.walk_in_command(v_entry, 'start', v_owner, 'reception');

    -- ------------------------------------------------ who missed two calls is refused from afar and taken at the tablet
    for i in 1..2 loop
        insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id)
            values (v_biz, v_branch, v_cut, v_a, v_now - i * interval '1 day', v_now - i * interval '1 day' + interval '30 minutes', 'no_show', 'walk_in', v_absent) returning id into v_booking;
        insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, client_id, origin, created_by, status, joined_at, closed_at, close_reason, request_id)
            values (v_biz, v_branch, v_a, v_booking, v_today - i, v_absent, 'client_web', v_absent, 'skipped', now() - i * interval '1 day', now() - i * interval '1 day', 'no_show', gen_random_uuid());
    end loop;
    if private.walk_in_client_refusal(v_biz, v_absent, v_today) is distinct from 'blocked' then raise exception 'PROBE: two missed calls do not count from afar'; end if;
    begin
        update public.walk_in_queue_entries set client_here_at = closed_at where client_id = v_absent and queue_day = v_today - 1;
        raise exception using errcode = 'PRB01', message = coalesce(private.walk_in_client_refusal(v_biz, v_absent, v_today), 'taken');
    exception when sqlstate 'PRB01' then
        if sqlerrm is distinct from 'taken' then raise exception 'PROBE: a miss the client denies counts: %', sqlerrm; end if;
    end;
    v_text := pg_temp.pressed(v_code, v_absent, 'client');
    v_visit := (public.desk_door(v_key, v_page, null, false) #>> '{opened,id}')::uuid;
    if v_text is distinct from v_ok or public.desk_visit_preview(v_key, v_visit, v_a, array[v_cut]) ->> 'available' is distinct from 'true' then raise exception 'PROBE: the tablet does not take somebody who stands there: %', v_text; end if;
    begin
        insert into public.user_suspensions(user_id) values (v_absent);
        raise exception using errcode = 'PRB01', message = pg_temp.said(format('select public.desk_visit_context(%L, %L)::text', v_key, v_visit)) || ' ' || pg_temp.pressed(v_code, v_absent, 'client');
    exception when sqlstate 'PRB01' then
        if sqlerrm is distinct from 'DESK_VISIT_OVER DESK_FORBIDDEN' then raise exception 'PROBE: a suspended account was answered %', sqlerrm; end if;
    end;
    if not public.desk_visit_close(v_key, v_visit) or public.desk_visit_close(v_key, v_visit) or public.desk_door(v_key, v_page, v_visit, true) ->> 'over' is distinct from 'true' then raise exception 'PROBE: «Закрыть» on the tablet differs'; end if;

    -- ------------------------------------------------ the work screen
    if exists (select 1 from generate_series(10, 99) n cross join lateral (select private.desk_code_numbers(row(v_code, v_device, n, now(), null)::public.desk_codes) as shown) c
                where not n = any(c.shown) or cardinality(c.shown) <> 3 or exists (select 1 from unnest(c.shown) with ordinality x(v, i) where x.v not between 30 * x.i - 20 and 30 * x.i + 9)) then
        raise exception 'PROBE: the numbers to choose from give the right one away, or miss it'; end if;
    perform public.set_desk_people(v_biz, v_owner, v_branch, array[v_master], true);
    perform public.desk_door_code(v_key, v_page, v_code2, 52);
    v_json := public.desk_code_state(v_code2, v_master) -> 'person';
    if v_json ->> 'team' is distinct from 'true' or not (v_json -> 'numbers') @> '[52]'::jsonb or public.desk_code_state(v_code2, v_master) #> '{person,numbers}' is distinct from v_json -> 'numbers'
       or public.desk_code_state(v_code, v_master) #> '{person,numbers}' is distinct from 'null'::jsonb or public.desk_code_state(v_code2, v_outsider) #>> '{person,team}' is distinct from 'false'
       or public.desk_code_state(v_code2, v_outsider) #> '{person,numbers}' is distinct from 'null'::jsonb then raise exception 'PROBE: a master is offered %', v_json; end if;
    -- An older code, somebody else, the wrong number; after it the right one does not help, and a client still may use the code.
    if pg_temp.pressed(v_code, v_master, 'work', 47) is distinct from 'DESK_QR_OLD' or pg_temp.pressed(v_code2, v_outsider, 'work', 52) is distinct from 'DESK_NOT_TEAM'
       or pg_temp.pressed(v_code2, v_client, 'work', 52) is distinct from 'DESK_NOT_TEAM' or pg_temp.pressed(v_code2, v_master, 'work', 53) is distinct from 'ok {"status": "wrong_number"}'
       or pg_temp.pressed(v_code2, v_master, 'work', 52) is distinct from 'DESK_QR_OLD' or public.desk_code_state(v_code2, v_master) #> '{person,numbers}' is distinct from 'null'::jsonb
       or pg_temp.pressed(v_code2, v_client, 'client') is distinct from v_ok or not public.desk_close_mine(v_client) or public.desk_close_mine(v_client) then raise exception 'PROBE: the number of the tablet is not asked'; end if;
    if public.desk_door(v_key, v_page, null, false) ->> 'renew' is distinct from 'true' then raise exception 'PROBE: the tablet keeps a code that was refused'; end if;
    perform public.desk_door_code(v_key, v_page, v_code3, 88);
    v_text := pg_temp.pressed(v_code3, v_master, 'work', 88, null, null, 'ky');
    v_json := public.desk_door(v_key, v_page, null, false);
    v_unlock := (v_json #>> '{opened,id}')::uuid;
    if v_text is distinct from v_ok or v_unlock is null or v_json #>> '{opened,as}' is distinct from 'work' or v_json #>> '{opened,locale}' is distinct from 'ky' or v_json #>> '{opened,name}' is null
       or public.desk_code_state(v_code3, v_master) #> '{person,opened}' is distinct from '{"as": "work", "shown": false}'::jsonb then raise exception 'PROBE: the work screen was answered % and offered as %', v_text, v_json; end if;
    if public.desk_door(v_key, v_page, v_unlock, false) is distinct from '{"moved": false, "opened": null, "over": false, "renew": false, "seen": 0}'::jsonb or public.desk_code_state(v_code3, v_master) #>> '{person,opened,shown}' is distinct from 'true'
       or pg_temp.said(format('select public.desk_command(%L, %L, %L, %L)::text', v_key, v_unlock, 'walk_in_staff_queue', '{}')) not like 'ok {%' or pg_temp.pressed(v_code3, v_client, 'client') is distinct from 'DESK_TAKEN' then
        raise exception 'PROBE: the work screen does not work'; end if;
    -- Offered and never shown: it does not keep the tablet from the next person.
    begin
        update public.desk_unlocks set last_action_at = clock_timestamp() - interval '31 seconds', offered_at = clock_timestamp() - interval '31 seconds' where id = v_unlock;
        raise exception using errcode = 'PRB01', message = pg_temp.pressed(v_code3, v_client, 'client');
    exception when sqlstate 'PRB01' then
        if sqlerrm is distinct from v_ok then raise exception 'PROBE: a work screen nobody saw keeps the tablet: %', sqlerrm; end if;
    end;
    -- «Закрыть» on the phone.
    if not public.desk_close_mine(v_master) or public.desk_door(v_key, v_page, v_unlock, false) ->> 'over' is distinct from 'true'
       or pg_temp.said(format('select public.desk_command(%L, %L, %L, %L)::text', v_key, v_unlock, 'walk_in_staff_queue', '{}')) is distinct from 'DESK_LOCKED' then raise exception 'PROBE: the phone does not close the work screen'; end if;
    -- The owner needs no mark, and taking one away closes nothing.
    v_text := pg_temp.pressed(v_code3, v_owner, 'work', 88);
    v_unlock := (public.desk_door(v_key, v_page, null, false) #>> '{opened,id}')::uuid;
    perform public.set_desk_people(v_biz, v_owner, v_branch, array[v_owner], true);
    perform public.set_desk_people(v_biz, v_owner, v_branch, array[v_owner], false);
    if v_text is distinct from v_ok or pg_temp.said(format('select public.desk_context(%L, %L)::text', v_key, v_unlock)) not like 'ok {%' then raise exception 'PROBE: the owner was answered %', v_text; end if;
    perform public.desk_lock(v_key, v_unlock);
    v_json := public.desk_overview(v_biz, v_owner, null) -> 'openings';
    if jsonb_array_length(v_json) is distinct from 2 or v_json #>> '{0,device_name}' is distinct from 'Probe tablet' or v_json #>> '{0,until}' is null then raise exception 'PROBE: the openings are %', v_json; end if;

    -- ------------------------------------------------ the day of the branch
    -- The support of the platform is not a stranger: it sees the day as it sees the bookings (private.booking_team_access).
    foreach v_user in array array[v_master, v_outsider, v_client, null::uuid] loop
        if pg_temp.said(format('select public.desk_day(%L, %L, %L, %L)::text', v_biz, v_branch, v_today, v_user)) is distinct from 'DESK_FORBIDDEN' then raise exception 'PROBE: the day of the branch is open to a stranger'; end if;
    end loop;
    v_json := public.desk_day(v_biz, v_branch, null, v_admin);
    if v_json ->> 'day' is distinct from v_today::text then raise exception 'PROBE: without a day the page shows %', v_json ->> 'day'; end if;
    select s into v_row from jsonb_array_elements(v_json -> 'staff') s where s ->> 'id' = v_b::text;
    if v_row #>> '{now,state}' is distinct from 'queue' or v_row #>> '{now,client_name}' is distinct from 'Нурлан Secret' or v_row -> 'shift' is distinct from 'null'::jsonb
       or not (v_row -> 'counts') @> '{"served": 1, "waiting": 0, "no_show": 0, "ahead": 0, "unmarked": 0, "ways": {"tablet": 1, "phone": 0, "online": 0, "master": 0, "team": 0}}'::jsonb then raise exception 'PROBE: the day of a master with a client is %', v_row; end if;
    select s into v_row from jsonb_array_elements(v_json -> 'staff') s where s ->> 'id' = v_a::text;
    -- Two hours of the shift, ten minutes of them with a client.
    if v_row #>> '{now,state}' is distinct from 'booking' or v_row ->> 'work_min' is distinct from '120' or (v_row ->> 'free_min')::integer not between 109 and 110 or v_row #>> '{counts,ahead}' is distinct from '1'
       or v_row ->> 'shift' is distinct from 'open' or jsonb_array_length(v_row -> 'gaps') is distinct from 1 or v_json ->> 'shifts' is distinct from 'true' or v_json ->> 'queue' is distinct from 'true' then raise exception 'PROBE: the day of a master at work is %', v_row; end if;
    if exists (select 1 from jsonb_array_elements(v_json -> 'staff') s where (select sum(w.value::integer) from jsonb_each_text(s #> '{counts,ways}') w) is distinct from
            (s #>> '{counts,served}')::integer + (s #>> '{counts,unmarked}')::integer + (s #>> '{counts,ahead}')::integer + (s #>> '{counts,waiting}')::integer) then raise exception 'PROBE: the ways do not add up: %', v_json; end if;
    select s into v_row from jsonb_array_elements(public.desk_day(v_biz, v_branch, v_today - 1, v_owner) -> 'staff') s where s ->> 'id' = v_a::text;
    if v_row -> 'now' is distinct from 'null'::jsonb or v_row #>> '{counts,no_show}' is distinct from '1' or v_row ->> 'work_min' is distinct from '1439' or v_row ->> 'free_min' is distinct from '1439' then raise exception 'PROBE: yesterday is %', v_row; end if;

    -- ------------------------------------------------ the end of a code and of a tablet
    perform public.desk_door_code(v_key, v_page, v_code4, 15);
    update public.desk_codes set created_at = created_at - interval '11 minutes' where code_hash = v_code4;
    if pg_temp.pressed(v_code4, v_owner, 'work', 15) is distinct from 'DESK_QR_OLD' or public.desk_code_state(v_code4, v_owner) #> '{person,numbers}' is distinct from 'null'::jsonb
       or public.desk_code_state(v_code4, v_client) ->> 'status' is distinct from 'ready' then raise exception 'PROBE: ten minutes later the code is as good for the team as before'; end if;
    update public.desk_codes set created_at = created_at - interval '20 minutes' where code_hash = v_code4;
    if public.desk_code_state(v_code4, v_client) is distinct from '{"status": "old"}'::jsonb or pg_temp.pressed(v_code4, v_client, 'client') is distinct from 'DESK_QR_OLD' then raise exception 'PROBE: a code lives longer than half an hour'; end if;
    update public.desk_devices set last_seen_at = now() - interval '2 minutes' where id = v_device;
    if public.desk_code_state(v_code3, v_client) ->> 'asleep' is distinct from 'true' or pg_temp.pressed(v_code3, v_client, 'client') is distinct from 'DESK_ASLEEP' then raise exception 'PROBE: a tablet that is switched off opens'; end if;
    perform public.desk_device_change(v_biz, v_owner, v_device, 'disconnect');
    if public.desk_code_state(v_code3, v_client) is distinct from '{"status": "off"}'::jsonb or pg_temp.pressed(v_code3, v_client, 'client') is distinct from 'DESK_OFF'
       or pg_temp.said(format('select public.desk_door(%L, %L, null, false)::text', v_key, v_page)) is distinct from 'DESK_DEVICE' then raise exception 'PROBE: a disconnected tablet answers'; end if;

    raise notice 'PROBE OK: the phone says who came, the tablet shows it to one page, a client gets no right of the team, the team chooses the number, the owner sees the day';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261279, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261279, pg_backend_pid())
    then 'PROBE OK: the reception by phone; rolled back' else 'PROBE FAILED: see the error above' end as probe;
