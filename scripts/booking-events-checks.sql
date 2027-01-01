-- Checks of the booking history and of who may cancel (20261231160000, 20261231170000) on the full schema: who, how and why for every path that changes a
-- booking, access, refusals and erasure. Run INSIDE a transaction that is rolled back (scripts/test-booking-events-db.mjs,
-- or the probe of docs/BOOKING_CANCELLATION.md): it creates synthetic accounts and one business and keeps nothing.
-- coowner is a second owner by the role owner of user_roles: the business-wide manager these checks used to make with the role admin,
-- retired in 20261231510000 (audit A11).
create temporary table t_ids (name text primary key, id uuid not null default gen_random_uuid()) on commit drop;
insert into t_ids (name) select unnest(array['owner', 'coowner', 'branchadmin', 'master', 'other', 'client', 'stranger', 'leaver',
    'biz', 'biz2', 'branch', 'staff', 'staff2', 'service']);
create function pg_temp.i(p_name text) returns uuid language sql stable as $$ select id from pg_temp.t_ids where name = p_name $$;

-- A confirmed booking at now + p_hours. Midnight of today belongs to the visit settled in the shift below, and between two and three in the
-- morning «two hours ago» is midnight (25.12.2026, SCHEDULE_SLOT_TAKEN in CI): a past visit that falls on it takes place at noon the day before.
create sequence pg_temp.t_slot;
create function pg_temp.book(p_hours integer default null, p_client uuid default null, p_status text default 'confirmed', p_source text default 'web')
returns uuid language plpgsql as $$
declare v uuid; v_start timestamptz;
begin
    v_start := date_trunc('hour', now()) + make_interval(hours => coalesce(p_hours, 24 + nextval('pg_temp.t_slot')::integer));
    if p_hours < 0 and (v_start at time zone 'Asia/Bishkek')::time = time '00:00' then v_start := v_start - interval '12 hours'; end if;
    insert into public.bookings (biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, client_name, client_phone)
    values (pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('service'), pg_temp.i('staff'), v_start, v_start + interval '30 minutes',
            p_status::public.booking_status, p_source, p_client, 'Проверка', case when p_client is null then '+996555000111' end)
    returning id into v;
    return v;
end $$;
-- The only event of a booking as text: kind/role/via/code/text.
create function pg_temp.ev(p_booking uuid) returns text language sql stable as $$
    select string_agg(concat_ws('/', kind, actor_role, via, coalesce(reason_code, '-'), coalesce(reason_text, '-')), ' ' order by created_at, id)
      from public.booking_events where booking_id = p_booking $$;
create function pg_temp.same(p_what text, p_got text, p_want text) returns void language plpgsql as $$
begin
    if p_got is distinct from p_want then raise exception 'FAILED %: got [%], want [%]', p_what, p_got, p_want; end if;
end $$;
-- Runs a statement as a signed-in account (null = the service role) and returns its error message, '' on success.
create function pg_temp.as_user(p_user uuid, p_sql text) returns text language plpgsql as $$
declare v_error text := '';
begin
    begin
        perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
        perform set_config('request.jwt.claims', case when p_user is null then '{"role":"service_role"}' else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true);
        execute 'set local role ' || case when p_user is null then 'service_role' else 'authenticated' end;
        execute p_sql;
    exception when others then v_error := sqlerrm;
    end;
    reset role;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    return v_error;
end $$;
create function pg_temp.cancel_by(p_booking uuid, p_actor uuid, p_code text, p_text text default null, p_biz uuid default null) returns text language sql as $$
    select pg_temp.as_user(null, format('select public.cancel_booking_by_business(%L, %L, %L, %L, %L)', p_booking, coalesce(p_biz, pg_temp.i('biz')), p_actor, p_code, p_text)) $$;

insert into auth.users (id, email) select id, name || '-' || left(id::text, 8) || '@booking-events.kezek.test' from t_ids
 where name in ('owner', 'coowner', 'branchadmin', 'master', 'other', 'client', 'stranger', 'leaver');
insert into public.businesses (id, name, slug, tz, owner_id, is_approved)
values (pg_temp.i('biz'), 'Events check', 'events-check-' || left(pg_temp.i('biz')::text, 8), 'Asia/Bishkek', pg_temp.i('owner'), true),
       (pg_temp.i('biz2'), 'Events check 2', 'events-check-' || left(pg_temp.i('biz2')::text, 8), 'Asia/Bishkek', pg_temp.i('other'), true);
insert into public.branches (id, biz_id, name, is_active) values (pg_temp.i('branch'), pg_temp.i('biz'), 'Центр', true);
insert into public.user_roles (user_id, biz_id, role_id) select pg_temp.i('coowner'), pg_temp.i('biz'), id from public.roles where key = 'owner';
insert into public.branch_admins (branch_id, user_id) values (pg_temp.i('branch'), pg_temp.i('branchadmin'));
insert into public.staff (id, biz_id, branch_id, full_name, is_active, user_id)
values (pg_temp.i('staff'), pg_temp.i('biz'), pg_temp.i('branch'), 'Айгуль', true, pg_temp.i('master')),
       (pg_temp.i('staff2'), pg_temp.i('biz'), pg_temp.i('branch'), 'Бермет', true, null);
insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from)
select biz_id, id, branch_id, current_date - 5 from public.staff where biz_id = pg_temp.i('biz');
insert into public.services (id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to)
values (pg_temp.i('service'), pg_temp.i('biz'), pg_temp.i('branch'), 'Стрижка', 30, true, 500, 500);
insert into public.service_staff (service_id, staff_id, is_active) values (pg_temp.i('service'), pg_temp.i('staff'), true), (pg_temp.i('service'), pg_temp.i('staff2'), true);
insert into public.branch_working_hours (biz_id, branch_id, day_of_week, intervals, breaks)
select b.biz_id, b.id, d, '[{"start":"00:00","end":"23:59"}]', '[]' from public.branches b, generate_series(0, 6) d where b.biz_id = pg_temp.i('biz');
-- A published week, every day alike, inside the branch hours. Written as the system: nobody is told about it.
insert into public.staff_schedule_versions (staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
select s.id, s.biz_id, s.branch_id, 'week', current_date - 30, (select jsonb_object_agg(d::text, '{"intervals":[{"start":"00:00","end":"23:59"}],"breaks":[]}'::jsonb) from generate_series(1, 7) d), 1, private.day_off_system_actor()
from public.staff s where s.biz_id = pg_temp.i('biz');

-- The business cancels: every role, every reason, the refusals.
do $$
declare b uuid; v text;
begin
    foreach v in array array['master_unavailable', 'client_asked', 'business_closed', 'mistake'] loop
        b := pg_temp.book();
        perform pg_temp.same('cancel ' || v, pg_temp.cancel_by(b, pg_temp.i('coowner'), v, 'ignored'), '');
        perform pg_temp.same('event ' || v, pg_temp.ev(b), 'cancelled/owner/cabinet/' || v || '/-');
    end loop;
    b := pg_temp.book();
    perform pg_temp.same('other', pg_temp.cancel_by(b, pg_temp.i('owner'), 'other', E'  Отключили\n  воду '), '');
    perform pg_temp.same('other event', pg_temp.ev(b), 'cancelled/owner/cabinet/other/Отключили воду');
    perform pg_temp.same('repeat', pg_temp.cancel_by(b, pg_temp.i('coowner'), 'mistake'), '');
    perform pg_temp.same('a repeat keeps the first reason', pg_temp.ev(b), 'cancelled/owner/cabinet/other/Отключили воду');
    perform pg_temp.same('one message', (select count(*)::text from public.booking_notification_outbox where booking_id = b and event_type = 'cancel'), '1');
    perform pg_temp.same('the message and the event share a revision', (select (o.booking_revision = e.notification_revision)::text
        from public.booking_notification_outbox o join public.booking_events e on e.booking_id = o.booking_id where o.booking_id = b and o.event_type = 'cancel'), 'true');
    b := pg_temp.book();
    perform pg_temp.same('branch admin', pg_temp.cancel_by(b, pg_temp.i('branchadmin'), 'business_closed'), '');
    perform pg_temp.same('branch admin event', pg_temp.ev(b), 'cancelled/branch_admin/cabinet/business_closed/-');
    b := pg_temp.book();
    perform pg_temp.same('an app of before the change sends no reason', pg_temp.cancel_by(b, pg_temp.i('coowner'), null), '');
    perform pg_temp.same('not stated', pg_temp.ev(b), 'cancelled/owner/cabinet/-/-');
    b := pg_temp.book();
    perform pg_temp.same('master', pg_temp.cancel_by(b, pg_temp.i('master'), 'mistake'), 'BOOKING_FORBIDDEN');
    perform pg_temp.same('client', pg_temp.cancel_by(b, pg_temp.i('client'), 'mistake'), 'BOOKING_FORBIDDEN');
    perform pg_temp.same('no actor', pg_temp.cancel_by(b, null, 'mistake'), 'BOOKING_FORBIDDEN');
    perform pg_temp.same('another owner', pg_temp.cancel_by(b, pg_temp.i('other'), 'mistake'), 'BOOKING_FORBIDDEN');
    perform pg_temp.same('another business', pg_temp.cancel_by(b, pg_temp.i('other'), 'mistake', null, pg_temp.i('biz2')), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('unknown reason', pg_temp.cancel_by(b, pg_temp.i('owner'), 'ill'), 'BOOKING_REASON_INVALID');
    perform pg_temp.same('empty text', pg_temp.cancel_by(b, pg_temp.i('owner'), 'other', '  1 '), 'BOOKING_REASON_INVALID');
    perform pg_temp.same('long text', pg_temp.cancel_by(b, pg_temp.i('owner'), 'other', repeat('я', 201)), 'BOOKING_REASON_INVALID');
    perform pg_temp.same('nothing written by refusals', pg_temp.ev(b), null);
    update public.bookings set promotion_applied = '{"discount_percent":10}' where id = b;
    perform pg_temp.same('money refusal', pg_temp.cancel_by(b, pg_temp.i('owner'), 'mistake'), 'BOOKING_FINANCIAL_REVERSAL_REQUIRED');
end $$;

-- The client's own cancellation, WhatsApp, and the site of before the change (a browser call without a reason).
do $$
declare b uuid; guest uuid; inbox uuid;
begin
    b := pg_temp.book(null, pg_temp.i('client'));
    perform pg_temp.same('client', pg_temp.as_user(pg_temp.i('client'), format('select public.cancel_booking(%L)', b)), '');
    perform pg_temp.same('client event', pg_temp.ev(b), 'cancelled/client/client/-/-');
    b := pg_temp.book(null, pg_temp.i('client'));
    -- «отмена 1» from a guest's own number: no account, still the client.
    insert into public.whatsapp_inbox (receiver, message_id, payload_hash, provider_timestamp, sender, message_type, message_text, command, booking_number, status, lease_token, lease_until)
    values ('1', 'events-' || b, repeat('a', 64), now(), '+996555000999', 'text', 'отмена', 'cancel', 1, 'processing', b, now() + interval '5 minutes') returning id into inbox;
    guest := pg_temp.book();
    update public.bookings set client_phone = '+996555000999' where id = guest;
    perform public.process_whatsapp_inbox(inbox, b, '1');
    perform pg_temp.same('whatsapp', pg_temp.ev(guest), 'cancelled/client/whatsapp/-/-');
    perform pg_temp.same('stranger', pg_temp.as_user(pg_temp.i('stranger'), format('select public.cancel_booking(%L)', b)), 'BOOKING_FORBIDDEN');
end $$;

-- A guest of the Telegram chat cancels and moves only the booking they confirmed there (20261231440000).
do $$
declare b uuid; own uuid; h text := repeat('ab', 32); v_start timestamptz; r uuid := gen_random_uuid(); v_first jsonb;
    c text := 'select public.cancel_booking_by_chat_guest(%L, %L)'; m text := 'select public.move_booking_by_chat_guest(%L, %L, %L, %L)';
begin
    b := pg_temp.book(); own := pg_temp.book(null, pg_temp.i('client'));
    insert into public.whatsapp_assistant_drafts (biz_id, phone_hash, payload, summary, status, booking_id, channel)
    select pg_temp.i('biz'), h, '{}', '{}', 'confirmed', x, 'telegram' from unnest(array[b, own]) x;
    -- Noon of a free day: «start + 90 minutes» ran past the end of the working day at some hours of the clock.
    v_start := (((now() at time zone 'Asia/Bishkek')::date + 20) + time '12:00') at time zone 'Asia/Bishkek';
    perform pg_temp.same('another chat', pg_temp.as_user(null, format(c, b, repeat('cd', 32))), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('no hash', pg_temp.as_user(null, format(c, b, null)), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('a booking of an account', pg_temp.as_user(null, format(c, own, h)), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('a browser cannot', (pg_temp.as_user(pg_temp.i('client'), format(c, b, h)) like 'permission denied%')::text, 'true');
    perform pg_temp.same('another chat moves nothing', pg_temp.as_user(null, format(m, gen_random_uuid(), b, v_start, repeat('cd', 32))), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('the past', pg_temp.as_user(null, format(m, gen_random_uuid(), b, now() - interval '1 hour', h)), 'SLOT_IN_PAST');
    perform pg_temp.same('the same time', pg_temp.as_user(null, format(m, gen_random_uuid(), b, (select start_at from public.bookings where id = b), h)), 'RESCHEDULE_SAME_TIME');
    v_first := public.move_booking_by_chat_guest(r, b, v_start, h);
    perform pg_temp.same('moved', (select (start_at = v_start)::text from public.bookings where id = b), 'true');
    perform pg_temp.same('a repeat answers the same', (public.move_booking_by_chat_guest(r, b, v_start, h) = v_first)::text, 'true');
    perform pg_temp.same('another move under the same id', pg_temp.as_user(null, format(m, r, b, v_start + interval '1 day', h)), 'BOOKING_REQUEST_CONFLICT');
    perform pg_temp.same('moved event', pg_temp.ev(b), 'moved/client/client/-/-');
    perform pg_temp.same('cancelled', pg_temp.as_user(null, format(c, b, h)), '');
    perform pg_temp.same('cancelled event', (select concat_ws('/', kind, actor_role, via) from public.booking_events where booking_id = b and kind = 'cancelled'), 'cancelled/client/client');
    perform pg_temp.same('a repeated cancel', public.cancel_booking_by_chat_guest(b, h) ->> 'already_cancelled', 'true');
    perform pg_temp.same('nothing to move any more', pg_temp.as_user(null, format(m, gen_random_uuid(), b, v_start, h)), 'BOOKING_STATUS_NOT_RESCHEDULABLE');
    b := pg_temp.book(-1);
    insert into public.whatsapp_assistant_drafts (biz_id, phone_hash, payload, summary, status, booking_id, channel) values (pg_temp.i('biz'), h, '{}', '{}', 'confirmed', b, 'telegram');
    perform pg_temp.same('started', pg_temp.as_user(null, format(c, b, h)), 'BOOKING_ALREADY_STARTED');
    perform pg_temp.same('started, move', pg_temp.as_user(null, format(m, gen_random_uuid(), b, v_start, h)), 'BOOKING_ALREADY_STARTED');
end $$;

-- A guest cancels from the page of the booking: the link and the end of the phone (20270102100000, W-024).
do $$
declare b uuid; own uuid; c text := 'select public.cancel_booking_by_guest(%L, %L)';
begin
    b := pg_temp.book(); own := pg_temp.book(null, pg_temp.i('client'));
    perform pg_temp.same('guest: another phone', pg_temp.as_user(null, format(c, b, '0112')), 'BOOKING_PHONE_MISMATCH');
    perform pg_temp.same('guest: three digits', pg_temp.as_user(null, format(c, b, '111')), 'BOOKING_PHONE_MISMATCH');
    perform pg_temp.same('guest: no digits', pg_temp.as_user(null, format(c, b, null)), 'BOOKING_PHONE_MISMATCH');
    perform pg_temp.same('guest: a pattern is not digits', pg_temp.as_user(null, format(c, b, '....')), 'BOOKING_PHONE_MISMATCH');
    perform pg_temp.same('guest: a booking of an account', pg_temp.as_user(null, format(c, own, '0111')), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('guest: no such booking', pg_temp.as_user(null, format(c, gen_random_uuid(), '0111')), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('guest: a browser cannot', (pg_temp.as_user(pg_temp.i('client'), format(c, b, '0111')) like 'permission denied%')::text, 'true');
    perform pg_temp.same('guest: nothing has changed', (select status::text from public.bookings where id = b), 'confirmed');
    perform pg_temp.same('guest: cancelled', pg_temp.as_user(null, format(c, b, '0111')), '');
    perform pg_temp.same('guest: the event', pg_temp.ev(b), 'cancelled/client/client/-/-');
    perform pg_temp.same('guest: a repeat', public.cancel_booking_by_guest(b, '0111') ->> 'already_cancelled', 'true');
    perform pg_temp.same('guest: started', pg_temp.as_user(null, format(c, pg_temp.book(-30), '0111')), 'BOOKING_ALREADY_STARTED');
end $$;

-- A booking keeps the price it was made at (20270102100000, W-025); an older one without a price follows the price list.
do $$
declare b uuid; two uuid; old uuid; extra uuid := gen_random_uuid(); s uuid := pg_temp.i('service');
begin
    insert into public.services (id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to)
    values (extra, pg_temp.i('biz'), pg_temp.i('branch'), 'Вторая', 15, true, 200, 400);
    b := pg_temp.book(); two := pg_temp.book(); old := pg_temp.book();
    insert into public.booking_services (booking_id, service_id, order_index, duration_min) values (two, s, 0, 15), (two, extra, 1, 15);
    update public.bookings set price_from = null, price_to = null where id = old;
    update public.services set price_from = 9000, price_to = 9000 where id in (s, extra);

    perform pg_temp.same('price: one service', private.booking_catalog_amount(b)::text, '500.00');
    perform pg_temp.same('price: two services', private.booking_catalog_amount(two)::text, '800.00');
    perform pg_temp.same('price: an older booking', private.booking_catalog_amount(old)::text, '9000.00');
    perform pg_temp.same('price: the page of an older booking', ((select services::text from public.booking_receipt_public(old)) ~ '"price_(from|to)" ?: ?9000')::text, 'true');
    perform pg_temp.same('price: the page of a guest', ((select services::text from public.booking_receipt_public(b)) ~ '"price_(from|to)" ?: ?9000')::text, 'false');
    perform pg_temp.same('price: the page of a guest, two services', ((select services::text from public.booking_receipt_public(two)) ~ '"price_(from|to)" ?: ?9000')::text, 'false');
    update public.bookings set service_id = s where id = b;
    perform pg_temp.same('price: the same service keeps it', private.booking_catalog_amount(b)::text, '500.00');
    b := pg_temp.book();
    perform pg_temp.same('price: a booking made after the change', private.booking_catalog_amount(b)::text, '9000.00');
    update public.services set price_from = 500, price_to = 500 where id = s;
end $$;

-- B-005: the answers to WhatsApp commands come in the language of the guest's latest booking, or of the account.
do $$
declare inbox uuid; v_text text; v_case record; v_profile uuid := pg_temp.i('client');
    function_missing text;
begin
    for v_case in select * from (values ('ky', 'Алдыдагы активдүү'), ('en', 'No upcoming bookings'), ('ru', 'Активных предстоящих'), (null, 'Активных предстоящих')) c(locale, expected) loop
        insert into public.profiles (id, whatsapp_phone, whatsapp_verified, preferred_locale) values (v_profile, '+996555000888', true, v_case.locale)
            on conflict (id) do update set whatsapp_phone = excluded.whatsapp_phone, whatsapp_verified = true, preferred_locale = excluded.preferred_locale;
        update public.bookings set client_locale = null where client_id = v_profile;
        update public.bookings set status = 'cancelled' where client_id = v_profile and status::text in ('hold', 'confirmed', 'paid') and start_at >= now();
        insert into public.whatsapp_inbox (receiver, message_id, payload_hash, provider_timestamp, sender, message_type, message_text, command, status, lease_token, lease_until)
        values ('1', gen_random_uuid()::text, repeat('a', 64), now(), '+996555000888', 'text', 'remind', 'remind', 'processing', gen_random_uuid(), now() + interval '5 minutes') returning id into inbox;
        v_text := public.process_whatsapp_inbox(inbox, (select lease_token from public.whatsapp_inbox where id = inbox), '1') #>> '{payload,text,body}';
        perform pg_temp.same('reply language ' || coalesce(v_case.locale, 'unknown'), (v_text like v_case.expected || '%')::text, 'true');
    end loop;
    update public.bookings set client_locale = 'ky' where client_phone = '+996555000999';
    insert into public.whatsapp_inbox (receiver, message_id, payload_hash, provider_timestamp, sender, message_type, message_text, command, status, lease_token, lease_until)
    values ('1', gen_random_uuid()::text, repeat('a', 64), now(), '+996555000999', 'text', 'жардам', 'help', 'processing', gen_random_uuid(), now() + interval '5 minutes') returning id into inbox;
    v_text := public.process_whatsapp_inbox(inbox, (select lease_token from public.whatsapp_inbox where id = inbox), '1') #>> '{payload,text,body}';
    perform pg_temp.same('guest reply language', (v_text like 'Буйруктар:%')::text, 'true');
    select string_agg(distinct k, ', ') into function_missing from regexp_matches((select prosrc from pg_proc where oid = 'public.process_whatsapp_inbox(uuid,uuid,text)'::regprocedure), 'whatsapp_inbox_text\(locale,''(\w+)''\)', 'g') m(g), unnest(m.g) k,
        unnest(array['ru', 'ky', 'en']) l where private.whatsapp_inbox_text(l, k) is null;
    perform pg_temp.same('every text in three languages', function_missing, null);
end $$;

-- Attendance names its author; a correction is «restored»; a move and another master are recorded with both values.
do $$
declare b uuid; v_old timestamptz;
begin
    b := pg_temp.book(-3);
    perform pg_temp.same('no-show', pg_temp.as_user(null, format('select public.mark_booking_attendance_command(%L, %L, %L, false)', b, pg_temp.i('biz'), pg_temp.i('coowner'))), '');
    perform pg_temp.same('no-show event', pg_temp.ev(b), 'no_show/owner/cabinet/-/-');
    b := pg_temp.book(-6);
    perform pg_temp.same('attended', pg_temp.as_user(null, format('select public.mark_booking_attendance_command(%L, %L, %L, true)', b, pg_temp.i('biz'), pg_temp.i('owner'))), '');
    perform pg_temp.same('attended event', pg_temp.ev(b), 'attended/owner/cabinet/-/-');
    perform set_config('kezek.booking_actor', '', true);
    b := pg_temp.book();
    select start_at into v_old from public.bookings where id = b;
    update public.bookings set start_at = start_at + interval '15 minutes', end_at = end_at + interval '15 minutes' where id = b;
    update public.bookings set staff_id = pg_temp.i('staff2') where id = b;
    update public.bookings set client_name = 'Другое имя', status = status where id = b;
    perform pg_temp.same('moved, then another master, nothing for a no-op', pg_temp.ev(b), 'moved/system/job/-/- staff_changed/system/job/-/-');
    perform pg_temp.same('both values', (select bool_and(case kind when 'moved' then old_start_at = v_old and new_start_at > old_start_at and old_staff_id is null
        else old_staff_id = pg_temp.i('staff') and new_staff_id = pg_temp.i('staff2') and old_start_at is null end)::text from public.booking_events where booking_id = b), 'true');
end $$;

-- A visit settled in the master's shift.
do $$
declare b uuid; sh public.staff_shifts; snap jsonb; v_today date := (now() at time zone 'Asia/Bishkek')::date;
begin
    b := pg_temp.book(0);
    -- The visit moves to midnight: an earlier check may have booked that hour.
    delete from public.bookings where staff_id = pg_temp.i('staff') and id <> b and start_at < now();
    update public.bookings set start_at = v_today::timestamp at time zone 'Asia/Bishkek', end_at = (v_today::timestamp at time zone 'Asia/Bishkek') + interval '30 minutes' where id = b;
    delete from public.booking_events where booking_id = b;
    perform pg_temp.same('shift', pg_temp.as_user(null, format('select public.save_staff_shift_command(%L, %L, %L, %L, %L, true)', pg_temp.i('staff'), pg_temp.i('biz'), v_today,
        json_build_array(json_build_object('bookingId', b, 'clientName', 'Проверка', 'serviceName', 'Стрижка', 'serviceAmount', 500, 'consumablesAmount', 0)), pg_temp.i('coowner'))), '');
    select * into sh from public.staff_shifts where staff_id = pg_temp.i('staff') and shift_date = v_today;
    snap := public.read_staff_shift_close_snapshot(pg_temp.i('biz'), pg_temp.i('staff'), sh.id);
    perform pg_temp.same('shift close', pg_temp.as_user(null, format('select public.close_staff_shift_command(%L, %L, %s, %L, %L)', sh.id, pg_temp.i('coowner'), sh.ledger_revision, snap -> 'staff',
        json_build_object('totalAmount', 500, 'totalConsumables', 0, 'normalizedPercentMaster', 60, 'normalizedPercentSalon', 40, 'finalMasterShare', 300, 'finalSalonShare', 200,
            'hoursWorked', 1, 'hourlyRate', null, 'guaranteedAmount', 0, 'topupAmount', 0, 'closedAt', greatest(now(), sh.opened_at)))), '');
    -- Who closed it: booking-cancel-requests-checks.sql (20261231200000).
    perform pg_temp.same('shift event', pg_temp.ev(b), 'attended/owner/shift/-/-');
end $$;

-- A reason is for one booking: another booking changed in the same transaction does not inherit it.
do $$
declare b uuid; b2 uuid;
begin
    b := pg_temp.book(); b2 := pg_temp.book();
    perform set_config('kezek.booking_reason', jsonb_build_object('booking_id', b, 'code', 'mistake')::text, true);
    update public.bookings set status = 'cancelled' where id = b2;
    perform set_config('kezek.booking_reason', '', true);
    perform pg_temp.same('no borrowed reason', pg_temp.ev(b2), 'cancelled/system/job/-/-');
end $$;

-- An expired hold released by a new booking is the system's doing, whoever books.
do $$
declare b uuid; v_start timestamptz;
begin
    b := pg_temp.book(null, null, 'hold');
    update public.bookings set expires_at = now() - interval '1 minute' where id = b returning start_at into v_start;
    perform set_config('request.jwt.claim.sub', pg_temp.i('client')::text, true);
    insert into public.bookings (biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id)
    values (pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('service'), pg_temp.i('staff'), v_start, v_start + interval '30 minutes', 'confirmed', pg_temp.i('client'));
    perform set_config('request.jwt.claim.sub', '', true);
    perform pg_temp.same('released hold', pg_temp.ev(b), 'cancelled/system/job/-/-');
end $$;

-- The queue: «Убрать» with a reason, «Не подошёл», and the client leaving.
do $$
declare b uuid; e uuid; r record;
begin
    update public.businesses set walk_in_queue_mode = 'staff' where id = pg_temp.i('biz');
    for r in select * from (values ('remove', 'coowner', 'reception', 'client_asked', 'cancelled/owner/queue/client_asked/-'),
                                   ('remove', 'coowner', 'reception', null, 'cancelled/owner/queue/-/-'),
                                   ('skip', 'master', 'staff', 'mistake', 'no_show/master/queue/-/-'),
                                   ('leave', 'client', 'client', null, 'cancelled/client/queue/-/-')) x(action, actor, as_role, code, want) loop
        b := pg_temp.book(null, pg_temp.i('client'), 'confirmed', 'walk_in');
        insert into public.walk_in_queue_entries (biz_id, branch_id, staff_id, booking_id, queue_day, client_id, origin, created_by, request_id)
        select biz_id, branch_id, staff_id, id, (start_at at time zone 'Asia/Bishkek')::date, client_id, 'reception', pg_temp.i('coowner'), gen_random_uuid() from public.bookings where id = b
        returning id into e;
        perform pg_temp.same('queue ' || r.action, pg_temp.as_user(null, format('select public.walk_in_command_recorded(%L, %L, %L, %L, %L)', e, r.action, pg_temp.i(r.actor), r.as_role, r.code)), '');
        perform pg_temp.same('queue event ' || r.action, pg_temp.ev(b), r.want);
    end loop;
end $$;

-- What the screens read: access, names for the team, nothing before the migration.
do $$
declare b uuid; h jsonb; r record;
begin
    b := pg_temp.book(null, pg_temp.i('client'));
    perform pg_temp.same('not cancelled', public.booking_cancellation(b)::text, null);
    perform pg_temp.cancel_by(b, pg_temp.i('coowner'), 'other', 'Отключили воду');
    h := public.booking_cancellation(b);
    perform pg_temp.same('cancellation', concat_ws('/', h ->> 'actor_role', h ->> 'reason_code', h ->> 'reason_text', h ->> 'actor_id' = pg_temp.i('coowner')::text, h ->> 'biz_slug' is not null), 'owner/other/Отключили воду/t/t');
    for r in select * from (values ('owner', ''), ('coowner', ''), ('branchadmin', ''), ('master', ''), ('client', 'BOOKING_FORBIDDEN'), ('stranger', 'BOOKING_FORBIDDEN'), ('other', 'BOOKING_FORBIDDEN')) x(who, want) loop
        perform pg_temp.same('history for ' || r.who, pg_temp.as_user(null, format('select public.booking_history(%L, %L)', b, pg_temp.i(r.who))), r.want);
    end loop;
    h := public.booking_history(b, pg_temp.i('owner'));
    perform pg_temp.same('history', concat_ws('/', jsonb_array_length(h -> 'events'), h #>> '{events,0,kind}', h #>> '{events,0,reason_text}'), '1/cancelled/Отключили воду');
    perform pg_temp.same('table closed', pg_temp.as_user(pg_temp.i('owner'), 'select 1 from public.booking_events'), 'permission denied for table booking_events');
    perform pg_temp.same('service cannot write', pg_temp.as_user(null, 'delete from public.booking_events'), 'permission denied for table booking_events');
    for r in select f from unnest(array['cancel_booking_by_business(uuid,uuid,uuid,text,text)', 'cancel_booking_by_client(uuid,uuid)', 'walk_in_command_recorded(uuid,text,uuid,text,text,text)',
        'booking_cancellation(uuid)', 'booking_history(uuid,uuid)']) f loop
        perform pg_temp.same('closed to browsers: ' || r.f, (has_function_privilege('anon', 'public.' || r.f, 'execute') or has_function_privilege('authenticated', 'public.' || r.f, 'execute'))::text, 'false');
    end loop;
end $$;

-- 20261231170000: a signed-in session cancels only its own booking; the business goes through cancel_booking_by_business.
do $$
declare b uuid; r record;
begin
    for r in select * from (values ('owner', 'BOOKING_CHANGED'), ('coowner', 'BOOKING_CHANGED'), ('branchadmin', 'BOOKING_CHANGED'),
                                   ('master', 'BOOKING_CHANGED'), ('stranger', 'BOOKING_FORBIDDEN'), ('other', 'BOOKING_FORBIDDEN')) x(who, want) loop
        b := pg_temp.book();
        perform pg_temp.same('direct call by ' || r.who, pg_temp.as_user(pg_temp.i(r.who), format('select public.cancel_booking(%L)', b)), r.want);
        perform pg_temp.same('untouched by ' || r.who, (select status::text from public.bookings where id = b) || coalesce(pg_temp.ev(b), ''), 'confirmed');
    end loop;
    perform pg_temp.same('the command still cancels it', pg_temp.cancel_by(b, pg_temp.i('coowner'), 'client_asked'), '');
    perform pg_temp.same('a repeat from a session is silent', pg_temp.as_user(pg_temp.i('coowner'), format('select public.cancel_booking(%L)', b)), '');
    -- The co-owner's own visit to the salon, also after its start (20261125150000).
    b := pg_temp.book(-2, pg_temp.i('coowner'));
    perform pg_temp.same('a co-owner cancels an own visit', pg_temp.as_user(pg_temp.i('coowner'), format('select public.cancel_booking(%L)', b)), '');
    perform pg_temp.same('the server without a session', pg_temp.as_user(null, format('select public.cancel_booking(%L)', pg_temp.book())), '');
end $$;

-- 20261231400000: the client cancels from a messenger, named by the server.
do $$
declare b uuid; r record;
begin
    b := pg_temp.book(null, pg_temp.i('client'));
    for r in select * from (values ('owner'), ('coowner'), ('master'), ('stranger')) x(who) loop
        perform pg_temp.same('not the booking of ' || r.who, pg_temp.as_user(null, format('select public.cancel_booking_by_client(%L, %L)', b, pg_temp.i(r.who))), 'BOOKING_NOT_FOUND');
    end loop;
    perform pg_temp.same('nobody', pg_temp.as_user(null, format('select public.cancel_booking_by_client(%L, null)', b)), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('closed to a session', pg_temp.as_user(pg_temp.i('client'), format('select public.cancel_booking_by_client(%L, %L)', b, pg_temp.i('client'))), 'permission denied for function cancel_booking_by_client');
    perform pg_temp.same('untouched', (select status::text from public.bookings where id = b) || coalesce(pg_temp.ev(b), ''), 'confirmed');
    perform pg_temp.same('the client', pg_temp.as_user(null, format('select public.cancel_booking_by_client(%L, %L)', b, pg_temp.i('client'))), '');
    perform pg_temp.same('the client in the history', pg_temp.ev(b), 'cancelled/client/client/-/-');
    perform pg_temp.same('a repeat', public.cancel_booking_by_client(b, pg_temp.i('client')) ->> 'already_cancelled', 'true');
    b := pg_temp.book(-2, pg_temp.i('client'));
    perform pg_temp.same('after the start', pg_temp.as_user(null, format('select public.cancel_booking_by_client(%L, %L)', b, pg_temp.i('client'))), 'BOOKING_ALREADY_STARTED');
end $$;

-- Personal data: the typed reason goes with the client (guest deletion, account deletion, retention); the author with their account.
do $$
declare b uuid; guest uuid; old uuid;
begin
    guest := pg_temp.book();
    perform pg_temp.cancel_by(guest, pg_temp.i('coowner'), 'other', 'Личный текст');
    update public.bookings set client_name = 'Удалённый пользователь', client_phone = null where id = guest;
    perform pg_temp.same('guest data deleted', pg_temp.ev(guest), 'cancelled/owner/cabinet/other/-');

    b := pg_temp.book(null, pg_temp.i('leaver'));
    perform pg_temp.cancel_by(b, pg_temp.i('coowner'), 'other', 'Личный текст');
    insert into public.account_deletion_requests (user_id, status, requested_at, scheduled_for) values (pg_temp.i('leaver'), 'pending', now() - interval '31 days', now() - interval '1 day');
    perform public.finalize_due_account_deletions(200);
    perform pg_temp.same('the account is gone', (select count(*)::text from auth.users where id = pg_temp.i('leaver')), '0');
    perform pg_temp.same('account deleted', pg_temp.ev(b), 'cancelled/owner/cabinet/other/-');

    old := pg_temp.book();
    perform pg_temp.cancel_by(old, pg_temp.i('coowner'), 'other', 'Старый текст');
    update public.bookings set client_name = null, client_phone = null, client_note = 'Старое пожелание' where id = old;
    perform pg_temp.same('text before retention', pg_temp.ev(old), 'cancelled/owner/cabinet/other/Старый текст');
    perform public.anonymize_old_bookings_pii(-400);
    perform pg_temp.same('retention', pg_temp.ev(old), 'cancelled/owner/cabinet/other/-');
    perform pg_temp.same('retention of the wish', (select coalesce(client_note, '-') from public.bookings where id = old), '-');

    perform pg_temp.same('author named', (select count(*)::text from public.booking_events where booking_id = old and actor_id is not null), '1');
    update public.booking_events set actor_id = pg_temp.i('stranger') where booking_id = old;
    delete from public.profiles where id = pg_temp.i('stranger');
    insert into public.account_deletion_requests (user_id, status, requested_at, scheduled_for) values (pg_temp.i('stranger'), 'pending', now() - interval '31 days', now() - interval '1 day');
    delete from auth.users where id = pg_temp.i('stranger');
    perform pg_temp.same('author erased, role kept', (select concat_ws('/', actor_role, (actor_id is null)::text) from public.booking_events where booking_id = old), 'owner/true');
end $$;
