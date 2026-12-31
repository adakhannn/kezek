-- Probe of 20261231920000_booking_whatsapp_and_ai_limits: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (two synthetic businesses, their people,
-- visits and messages), always rolled back at the end; it sends nothing. The one row it may share with the site is today's sum of the home page's
-- chat, for a moment. Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-booking-whatsapp-and-ai-limits.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

-- A quarter of an hour of its own for every visit, so nothing below is refused for the time.
create temporary sequence probe_quarter;
create function pg_temp.visit(p_biz uuid) returns jsonb language sql volatile as $f$
    select jsonb_build_object('biz_id', s.biz_id, 'branch_id', s.branch_id, 'service_id', v.id, 'staff_id', s.id,
        'start_at', ((now() at time zone 'Asia/Bishkek')::date + 2 + time '06:00' + nextval('probe_quarter') * interval '15 minutes') at time zone 'Asia/Bishkek')
      from public.staff s join public.services v on v.biz_id = s.biz_id where s.biz_id = p_biz $f$;
-- Books as the site does; p_refused is the answer the database has to give, null = the visit has to be made.
create function pg_temp.books(p_what text, p_who uuid, p_biz uuid, p_refused text default null) returns uuid language plpgsql as $f$
declare
    v_request uuid := gen_random_uuid(); v_id uuid; v_answer text;
begin
    begin
        v_id := (public.create_confirmed_booking(v_request, pg_temp.visit(p_biz), null, p_who) ->> 'booking_id')::uuid;
    exception when raise_exception then v_answer := sqlerrm;
    end;
    if v_answer is distinct from p_refused or (v_id is null) <> (p_refused is not null)
       or exists (select 1 from public.booking_creation_requests r where r.request_id = v_request) <> (v_id is not null) then
        raise exception 'PROBE: %: answered % instead of %', p_what, coalesce(v_answer, 'a visit'), coalesce(p_refused, 'a visit');
    end if;
    return v_id;
end $f$;

-- The switch of Telegram. «refused» and «wrote» are the two updates of the site (lib/notifications/telegramRecipients.ts); «on» and «off» are the person saving the
-- profile, who tries to write the date too.
create function pg_temp.telegram(p_who uuid, p_step text) returns text language plpgsql as $f$
begin
    if p_step = 'refused' then
        update public.profiles set notify_telegram = false, telegram_closed_at = now() where id = p_who and not (notify_telegram is false);
    elsif p_step = 'wrote' then
        update public.profiles set notify_telegram = true, telegram_closed_at = null where id = p_who and telegram_closed_at is not null;
    else
        perform set_config('request.jwt.claims', jsonb_build_object('sub', p_who, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', p_who::text, true), set_config('role', 'authenticated', true);
        update public.profiles set notify_telegram = (p_step = 'on'), telegram_closed_at = now() - interval '1 year' where id = p_who;
        if not found then raise exception 'PROBE: the person could not save the profile'; end if;
        perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
    end if;
    return (select case when notify_telegram then 'on' else 'off' end || case when telegram_closed_at is null then '' when telegram_closed_at > now() - interval '1 day'
        then ' by Telegram' else ' by a date of the person' end from public.profiles where id = p_who);
end $f$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_desk uuid := gen_random_uuid();
    v_client uuid := gen_random_uuid(); v_other uuid := gen_random_uuid(); v_regular uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_second uuid := gen_random_uuid(); v_place uuid; v_branch uuid; v_staff uuid; v_cut uuid;
    v_open jsonb := '[{"start":"00:00","end":"23:59"}]'; v_day date := (now() at time zone 'Asia/Bishkek')::date;
    v_midnight timestamptz := date_trunc('day', now() at time zone 'Asia/Bishkek') at time zone 'Asia/Bishkek';
    v_request uuid := gen_random_uuid(); v_payload jsonb; v_booking uuid; v_event uuid; v_quota int; v_before jsonb; v_after jsonb; v_role text; v_name text;
begin
    -- Nobody but the booking command counts the visits of an account; the rest belongs to the server, and the two tables to their functions.
    foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
        if has_function_privilege(v_role, 'public.assert_client_booking_limits(uuid,uuid)', 'execute') then raise exception 'PROBE: % may ask for the limits', v_role; end if;
        foreach v_name in array array['public.home_assistant_record_usage(bigint)', 'public.ai_spending(timestamptz)', 'public.ai_spending_told(date,bigint)'] loop
            if has_function_privilege(v_role, v_name, 'execute') <> (v_role = 'service_role') then raise exception 'PROBE: grants of % differ for %', v_name, v_role; end if;
        end loop;
        foreach v_name in array array['public.home_assistant_usage', 'public.ai_spending_alerts'] loop
            if has_table_privilege(v_role, v_name, 'select') <> (v_role = 'service_role') or has_table_privilege(v_role, v_name, 'insert, update, delete, truncate')
               or not (select relrowsecurity from pg_class where oid = v_name::regclass) then raise exception 'PROBE: rights on % differ for %', v_name, v_role; end if;
        end loop;
    end loop;

    foreach v_user in array array[v_owner, v_master, v_desk, v_client, v_other, v_regular] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
        insert into public.profiles(id, full_name, phone) values (v_user, 'Probe', '+996555000199') on conflict (id) do update set phone = excluded.phone;
    end loop;
    foreach v_place in array array[v_biz, v_second] loop
        v_branch := gen_random_uuid(); v_staff := gen_random_uuid(); v_cut := gen_random_uuid();
        insert into public.businesses(id, owner_id, name, slug, is_approved, tz) values (v_place, v_owner, 'Probe limits', 'probe-' || left(v_place::text, 13), true, 'Asia/Bishkek');
        insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_place, 'Probe', true);
        insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values (v_staff, v_place, v_branch, 'Probe Master', case when v_place = v_biz then v_master end, true);
        insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (v_cut, v_place, v_branch, 'Стрижка', 15, 100, 100, true);
        insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true) on conflict do nothing;
        insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_place, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
        insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_place, v_staff, v_branch, v_day - 5);
        insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
            select v_staff, v_place, v_branch, 'week', v_day - 5, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;
        if v_place = v_biz then insert into public.branch_admins(branch_id, user_id) values (v_branch, v_desk); end if;
    end loop;

    -- Five future visits in one place and not a sixth; the first request, sent once more, still answers with its visit.
    v_payload := pg_temp.visit(v_biz);
    v_booking := (public.create_confirmed_booking(v_request, v_payload, null, v_client) ->> 'booking_id')::uuid;
    for i in 2..5 loop perform pg_temp.books('visit ' || i || ' of five', v_client, v_biz); end loop;
    perform pg_temp.books('the sixth visit', v_client, v_biz, 'CLIENT_BUSINESS_LIMIT');
    if public.create_confirmed_booking(v_request, v_payload, null, v_client) ->> 'booking_id' is distinct from v_booking::text then raise exception 'PROBE: the repeated request has another answer'; end if;
    -- Another place and another person are not touched, and the visit itself may be moved.
    perform pg_temp.books('another place', v_client, v_second);
    perform pg_temp.books('another person', v_other, v_biz);
    if not (public.reschedule_booking_request(gen_random_uuid(), v_booking, (pg_temp.visit(v_biz) ->> 'start_at')::timestamptz, v_client) ->> 'rescheduled')::boolean then raise exception 'PROBE: the visit was not moved'; end if;

    -- A cancelled visit gives its place back, but stays one of the ten of the day; one made before midnight does not.
    perform public.cancel_booking_by_business(v_booking, v_biz, v_owner, 'mistake', null);
    perform pg_temp.books('after a cancellation', v_client, v_biz);
    for i in 8..10 loop perform pg_temp.books('visit ' || i || ' of the day', v_client, v_second); end loop;
    perform pg_temp.books('the eleventh visit of the day', v_client, v_second, 'CLIENT_DAILY_LIMIT');
    update public.bookings set created_at = v_midnight - interval '1 minute' where id = v_booking;
    perform pg_temp.books('with one of yesterday', v_client, v_second);
    perform pg_temp.books('and the day is full again', v_client, v_second, 'CLIENT_BUSINESS_LIMIT');

    -- What does not count: visits the place wrote down, a hold that ran out, a place in the live queue, a visit that is over.
    for i in 1..6 loop
        perform public.create_internal_booking_request(gen_random_uuid(), pg_temp.visit(v_biz) || jsonb_build_object('mode', 'simple', 'duration_min', 15, 'client_id', v_regular), v_owner);
    end loop;
    perform set_config('app.booking_source', 'online', true);
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_id, start_at, end_at, status, expires_at, source, created_at)
        select s.biz_id, s.branch_id, v.id, s.id, v_regular, x.t, x.t + interval '15 minutes', x.status::public.booking_status, x.expires, x.source, v_midnight - interval '1 day'
          from public.staff s join public.services v on v.biz_id = s.biz_id
          cross join (values ((v_day + 3 + time '10:00') at time zone 'Asia/Bishkek', 'hold', now() - interval '1 minute', 'web'),
                             ((v_day + 3 + time '11:00') at time zone 'Asia/Bishkek', 'confirmed', null, 'walk_in'),
                             ((v_day - 2 + time '12:00') at time zone 'Asia/Bishkek', 'confirmed', null, 'web')) x(t, status, expires, source)
         where s.biz_id = v_biz;
    perform set_config('app.booking_source', '', true);
    if (select count(*) filter (where created_via = 'staff') || '/' || count(*) filter (where created_via = 'online') from public.bookings where client_id = v_regular) <> '6/3' then
        raise exception 'PROBE: the visits of the place are not told from those of the person';
    end if;
    for i in 1..5 loop perform pg_temp.books('own visit ' || i || ' beside those of the place', v_regular, v_biz); end loop;
    perform pg_temp.books('own sixth visit beside those of the place', v_regular, v_biz, 'CLIENT_BUSINESS_LIMIT');

    -- The people of the place book on the client's page as many as it needs; in another place they are clients like everyone.
    foreach v_user in array array[v_owner, v_master, v_desk] loop
        for i in 1..6 loop perform pg_temp.books('own person, visit ' || i, v_user, v_biz); end loop;
    end loop;
    for i in 7..10 loop perform pg_temp.books('a master elsewhere, visit ' || i || ' of the day', v_master, v_second); end loop;
    perform pg_temp.books('a master elsewhere, the eleventh', v_master, v_second, 'CLIENT_DAILY_LIMIT');
    perform pg_temp.books('and at home as before', v_master, v_biz);

    -- WhatsApp while Kelchi is free: the number of the settings, for each business apart, and nothing else is limited.
    if not private.billing_launched() then
        select whatsapp_prelaunch_quota into v_quota from public.billing_settings where id;
        if (select (e.whatsapp_monthly_quota is not distinct from v_quota) and num_nonnulls(e.max_active_staff, e.max_branches) = 0 and 'finance' = any (e.features) from private.business_effective_plan(v_biz) e) is not true then
            raise exception 'PROBE: the plan before the launch is %', private.business_effective_plan(v_biz);
        end if;
        if public.business_whatsapp_allowance(v_biz) is distinct from v_quota or public.review_request_whatsapp_allowed(v_biz) <> (v_quota > 0) then
            raise exception 'PROBE: a new business may send %', public.business_whatsapp_allowance(v_biz);
        end if;
        insert into public.booking_notification_outbox(booking_id, booking_revision, event_type, status) values (v_booking, 990, 'confirm', 'sent') returning id into v_event;
        -- Twelve to WhatsApp, two of them never went out; eight to Telegram.
        insert into public.booking_notification_deliveries(event_id, delivery_key, channel, payload, status)
            select v_event, 'probe:' || encode(sha256(convert_to(n::text, 'UTF8')), 'hex'), case when n <= 12 then 'whatsapp' else 'telegram' end, '{}', case when n <= 2 then 'failed' else 'sent' end from generate_series(1, 20) n;
        v_after := public.business_entitlements(v_biz);
        if public.business_whatsapp_allowance(v_biz) is distinct from greatest(v_quota - 10, 0) or public.business_whatsapp_allowance(v_second) is distinct from v_quota
           or (v_after -> 'usage' ->> 'whatsapp_this_month')::int is distinct from 10 or (v_after -> 'limits' ->> 'whatsapp_monthly')::int is distinct from v_quota then
            raise exception 'PROBE: after ten messages % are left, the tariff page says %', public.business_whatsapp_allowance(v_biz), v_after;
        end if;
        if v_quota between 13 and 500 then
            insert into public.booking_notification_deliveries(event_id, delivery_key, channel, payload)
                select v_event, 'probe:' || encode(sha256(convert_to('more' || n, 'UTF8')), 'hex'), 'whatsapp', '{}' from generate_series(1, v_quota - 12) n;
            if public.business_whatsapp_allowance(v_biz) <> 2 or public.review_request_whatsapp_allowed(v_biz) then raise exception 'PROBE: the last fifth is not kept for bookings'; end if;
        end if;
    end if;

    -- Telegram that went off because the bot could not write comes back with a message to the bot. What the person switched off does not, and a turn of the
    -- switch by the person ends the story of the refusal.
    update public.profiles set telegram_id = -20261231920000, telegram_verified = true where id = v_client;
    foreach v_name in array array['refused: off by Telegram', 'off: off by Telegram', 'refused: off by Telegram', 'wrote: on', 'wrote: on', 'refused: off by Telegram', 'on: on', 'off: off',
        'refused: off', 'wrote: off', 'on: on'] loop
        if pg_temp.telegram(v_client, split_part(v_name, ': ', 1)) is distinct from split_part(v_name, ': ', 2) then
            raise exception 'PROBE: Telegram after «%» is %', v_name, (select notify_telegram || ' ' || coalesce(telegram_closed_at::text, 'no date') from public.profiles where id = v_client);
        end if;
    end loop;

    -- What the AI costs: the four places it works in, this month only.
    v_before := public.ai_spending();
    perform public.home_assistant_record_usage(1200), public.home_assistant_record_usage(null);
    insert into public.client_assistant_usage(biz_id, client_id, status, cost_micro_usd, created_at) values (v_biz, v_client, 'answered', 300, now()), (v_biz, v_client, 'answered', 7000, now() - interval '40 days');
    insert into public.assistant_usage(biz_id, actor_id, status, cost_micro_usd, created_at) values (v_biz, v_owner, 'answered', 40, now()), (v_biz, v_owner, 'answered', 7000, now() - interval '40 days');
    insert into public.weekly_digests(biz_id, week_start, cost_micro_usd, advice_settled_at) values (v_biz, date '2026-01-05', 5, now()), (v_biz, date '2026-01-12', 7000, now() - interval '40 days');
    v_after := public.ai_spending();
    if (select jsonb_object_agg(k, (v_after ->> k)::bigint - (v_before ->> k)::bigint) from unnest(array['client_chat', 'home_chat', 'cabinet', 'weekly_tips', 'total']) k)
         is distinct from '{"client_chat": 300, "home_chat": 1200, "cabinet": 40, "weekly_tips": 5, "total": 1545}'::jsonb
       or v_after ->> 'month' is distinct from date_trunc('month', v_day)::date::text
       or (v_after ->> 'alert_from')::bigint is distinct from (select ai_alert_micro_usd from public.billing_settings where id) then
        raise exception 'PROBE: the AI cost % and then %', v_before, v_after;
    end if;
    if (select u.messages from public.home_assistant_usage u where u.day = v_day) < 2 then raise exception 'PROBE: the messages of the home page are not counted'; end if;
    -- A month that is over ends with its last day: what the next one costs is not in it.
    insert into public.client_assistant_usage(biz_id, client_id, status, cost_micro_usd, created_at) values (v_biz, v_client, 'answered', 1, '2021-02-28 23:59:59+06'), (v_biz, v_client, 'answered', 7000, '2021-03-01 00:00+06');
    insert into public.home_assistant_usage(day, messages, cost_micro_usd) values ('2021-02-28', 1, 20), ('2021-03-01', 1, 7000);
    insert into public.assistant_usage(biz_id, actor_id, status, cost_micro_usd, created_at) values (v_biz, v_owner, 'answered', 300, '2021-02-28 23:59:59+06'), (v_biz, v_owner, 'answered', 7000, '2021-03-01 00:00+06');
    insert into public.weekly_digests(biz_id, week_start, cost_micro_usd, advice_settled_at) values (v_biz, date '2021-02-15', 4000, '2021-02-28 23:59:59+06'), (v_biz, date '2021-02-22', 7000, '2021-03-01 00:00+06');
    v_after := public.ai_spending(timestamptz '2021-02-10 12:00+06');
    if (select jsonb_object_agg(k, v_after -> k) from unnest(array['month', 'client_chat', 'home_chat', 'cabinet', 'weekly_tips', 'total']) k)
         is distinct from '{"month": "2021-02-01", "client_chat": 1, "home_chat": 20, "cabinet": 300, "weekly_tips": 4000, "total": 4321}'::jsonb then
        raise exception 'PROBE: February cost %', v_after;
    end if;
    -- The sum the administrators know about only grows, and each month begins from nothing.
    perform public.ai_spending_told(date '2001-02-01', 500), public.ai_spending_told(date '2001-02-01', 200);
    if (public.ai_spending(timestamptz '2001-02-10 12:00+06') ->> 'told')::bigint <> 500 or (public.ai_spending(timestamptz '2001-03-10 12:00+06') ->> 'told')::bigint <> 0 then
        raise exception 'PROBE: the sum the administrators know about is wrong';
    end if;

    raise notice 'PROBE OK: five future visits in a place and ten a day, the place itself without a limit, WhatsApp by the settings, a closed chat of Telegram, the cost of the AI';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: limits of bookings, WhatsApp and the AI alarm; rolled back' else 'PROBE FAILED: see the error above' end as probe;
