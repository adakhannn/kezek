-- Checks of a move by the business (20261231220000) on the full schema: scripts/test-booking-events-db.mjs and the prod
-- probe of docs/BOOKING_CANCELLATION.md. The file opens its own transaction and rolls it back: run it whole, with
-- ON_ERROR_STOP. Synthetic accounts and two synthetic businesses only; the locks are on their own rows. Any failed check
-- stops it with FAILED. Success: the last result, after the rollback, is «booking move checks passed» with 0 and 0 rows left.
-- coowner is a second owner by the role owner of user_roles: the business-wide manager these checks used to make with the role admin,
-- retired in 20261231510000 (audit A11).
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '30s';
create temporary table t_ids (name text primary key, id uuid not null default gen_random_uuid()) on commit drop;
insert into t_ids (name) select unnest(array['owner', 'coowner', 'coowner2', 'branchadmin', 'otheradmin', 'master', 'master2', 'master3', 'other', 'client', 'stranger',
    'biz', 'biz2', 'branch', 'branch2', 'staff', 'staff2', 'staff3', 'staff4', 'service', 'service2', 'plan', 'package', 'promo']);
create function pg_temp.i(p_name text) returns uuid language sql stable as $$ select id from pg_temp.t_ids where name = p_name $$;
-- A business-local time: p_day days from today at p_time.
create function pg_temp.at(p_day integer, p_time text) returns timestamptz language sql stable as $$
    select ((now() at time zone 'Asia/Bishkek')::date + p_day + p_time::time) at time zone 'Asia/Bishkek' $$;
create function pg_temp.book(p_start timestamptz, p_staff text default 'staff', p_client uuid default null, p_status text default 'confirmed', p_source text default 'web', p_minutes integer default 30)
returns uuid language plpgsql as $$
declare v uuid;
begin
    insert into public.bookings (biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, client_name, client_phone)
    values (pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('service'), pg_temp.i(p_staff), p_start, p_start + make_interval(mins => p_minutes),
            p_status::public.booking_status, p_source, p_client, 'Проверка', case when p_client is null then '+996555000111' end)
    returning id into v;
    return v;
end $$;
create function pg_temp.same(p_what text, p_got text, p_want text) returns void language plpgsql as $$
begin
    if p_got is distinct from p_want then raise exception 'FAILED %: got [%], want [%]', p_what, p_got, p_want; end if;
end $$;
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
create function pg_temp.move(p_booking uuid, p_who text, p_staff text, p_start timestamptz, p_code text default 'master_unavailable', p_text text default null,
    p_request uuid default null, p_told boolean default false, p_reachable boolean default true, p_key uuid default gen_random_uuid()) returns text language sql as $$
    select pg_temp.as_user(null, format('select public.move_booking_by_business(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)', p_key, p_booking, pg_temp.i('biz'),
        pg_temp.i(p_who), pg_temp.i(p_staff), p_start, p_code, p_text, p_request, p_told, p_reachable)) $$;
create function pg_temp.place(p_booking uuid) returns text language sql stable as $$
    select (select t.name from pg_temp.t_ids t where t.id = b.staff_id) || ' ' || to_char(b.start_at at time zone 'Asia/Bishkek', 'HH24:MI') || '-' || to_char(b.end_at at time zone 'Asia/Bishkek', 'HH24:MI')
      from public.bookings b where b.id = p_booking $$;
create function pg_temp.ev(p_booking uuid) returns text language sql stable as $$
    select string_agg(concat_ws('/', kind, actor_role, via, coalesce(reason_code, '-'), coalesce(reason_text, '-'), client_told), ' ' order by created_at, id)
      from public.booking_events where booking_id = p_booking $$;
create function pg_temp.mail(p_booking uuid) returns text language sql stable as $$
    select string_agg(event_type || ':' || status, ' ' order by booking_revision, event_type) from public.booking_notification_outbox where booking_id = p_booking $$;
-- A message of the booking's current confirmation to the install of p_who (the key as the site makes it).
create function pg_temp.told(p_booking uuid, p_who text, p_status text) returns void language sql as $$
    insert into public.booking_notification_deliveries (event_id, delivery_key, channel, payload, status)
    select o.id, 'push:' || encode(sha256(convert_to(t.token, 'UTF8')), 'hex'), 'push', '{}', p_status
      from public.bookings k join public.booking_notification_outbox o on o.booking_id = k.id and o.booking_revision = k.notification_revision and o.event_type = 'confirm'
      join public.push_tokens t on t.user_id = pg_temp.i(p_who) where k.id = p_booking;
    update public.booking_notification_outbox o set status = 'sent' from public.bookings k
     where k.id = p_booking and o.booking_id = k.id and o.booking_revision = k.notification_revision and o.event_type = 'confirm' $$;
-- The free starts of a master on a day as «HH:MM …»; null: the master is not offered.
create function pg_temp.starts(p_booking uuid, p_day integer, p_staff text, p_from text default '00:00', p_to text default '24:00') returns text language sql stable as $$
    select coalesce((select string_agg(to_char(x::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI'), ' ' order by x::timestamptz) from jsonb_array_elements_text(m -> 'starts') x
            where (x::timestamptz at time zone 'Asia/Bishkek')::time >= p_from::time and (x::timestamptz at time zone 'Asia/Bishkek')::time < p_to::time), '-')
      from jsonb_array_elements(public.booking_move_options(p_booking, pg_temp.i('coowner2'), (now() at time zone 'Asia/Bishkek')::date + p_day) -> 'staff') m
     where (m ->> 'id')::uuid = pg_temp.i(p_staff) $$;
create function pg_temp.can_move(p_booking uuid, p_who text) returns text language sql stable as $$
    select public.booking_history(p_booking, pg_temp.i(p_who)) -> 'actions' ->> 'can_move' $$;

insert into auth.users (id, email) select id, name || '-' || left(id::text, 8) || '@booking-move.kezek.test' from t_ids
 where name in ('owner', 'coowner', 'coowner2', 'branchadmin', 'otheradmin', 'master', 'master2', 'master3', 'other', 'client', 'stranger');
insert into public.businesses (id, name, slug, tz, owner_id, is_approved, branch_limit)
values (pg_temp.i('biz'), 'Move check', 'move-check-' || left(pg_temp.i('biz')::text, 8), 'Asia/Bishkek', pg_temp.i('owner'), false, 2),
       (pg_temp.i('biz2'), 'Move check 2', 'move-check-' || left(pg_temp.i('biz2')::text, 8), 'Asia/Bishkek', pg_temp.i('other'), false, 1);
-- Where the billing is launched (prod) the free plan allows two masters: the synthetic businesses get a trial of a bigger one.
insert into public.business_subscriptions (biz_id, plan_code, status, trial_ends_at)
select b.id, p.code, 'trialing', now() + interval '1 day' from public.businesses b, public.billing_plans p
 where b.id in (pg_temp.i('biz'), pg_temp.i('biz2')) and p.code = 'salon'
on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
insert into public.branches (id, biz_id, name, is_active) values (pg_temp.i('branch'), pg_temp.i('biz'), 'Центр', true), (pg_temp.i('branch2'), pg_temp.i('biz'), 'Юг', true);
insert into public.user_roles (user_id, biz_id, role_id) select pg_temp.i(x.name), pg_temp.i('biz'), k.id from public.roles k cross join (values ('coowner'), ('coowner2')) x(name) where k.key = 'owner';
insert into public.branch_admins (branch_id, user_id) values (pg_temp.i('branch'), pg_temp.i('branchadmin')), (pg_temp.i('branch2'), pg_temp.i('otheradmin'));
-- staff3 does not do the service; staff4 works in the other branch.
insert into public.staff (id, biz_id, branch_id, full_name, is_active, user_id)
values (pg_temp.i('staff'), pg_temp.i('biz'), pg_temp.i('branch'), 'Айгуль', true, pg_temp.i('master')), (pg_temp.i('staff2'), pg_temp.i('biz'), pg_temp.i('branch'), 'Бермет', true, pg_temp.i('master2')),
       (pg_temp.i('staff3'), pg_temp.i('biz'), pg_temp.i('branch'), 'Вера', true, pg_temp.i('master3')), (pg_temp.i('staff4'), pg_temp.i('biz'), pg_temp.i('branch2'), 'Гүлнара', true, null);
insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from)
select biz_id, id, branch_id, current_date - 5 from public.staff where biz_id = pg_temp.i('biz');
insert into public.services (id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to)
values (pg_temp.i('service'), pg_temp.i('biz'), pg_temp.i('branch'), 'Стрижка', 30, true, 500, 500), (pg_temp.i('service2'), pg_temp.i('biz'), pg_temp.i('branch'), 'Окрашивание', 60, true, 1500, 1500);
insert into public.service_staff (service_id, staff_id, is_active)
select pg_temp.i(v.service), pg_temp.i(v.staff), true from (values ('service', 'staff'), ('service', 'staff2'), ('service', 'staff4'), ('service2', 'staff'), ('service2', 'staff3')) v(service, staff);
insert into public.branch_working_hours (biz_id, branch_id, day_of_week, intervals, breaks)
select b.biz_id, b.id, d, '[{"start":"00:00","end":"23:59"}]', '[]' from public.branches b, generate_series(0, 6) d where b.biz_id = pg_temp.i('biz');
-- A published week, every day alike, inside the branch hours. Written as the system: nobody is told about it.
insert into public.staff_schedule_versions (staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
select s.id, s.biz_id, s.branch_id, 'week', current_date - 30, (select jsonb_object_agg(d::text, '{"intervals":[{"start":"10:00","end":"18:00"}],"breaks":[{"start":"13:00","end":"14:00"}]}'::jsonb) from generate_series(1, 7) d), 1, private.day_off_system_actor()
from public.staff s where s.biz_id = pg_temp.i('biz');

-- Who may move, and what is refused before anything changes.
do $$
declare b uuid; v_who text; v_revision bigint;
begin
    b := pg_temp.book(pg_temp.at(3, '10:00'), 'staff', pg_temp.i('client'));
    select notification_revision into v_revision from public.bookings where id = b;
    foreach v_who in array array['master', 'master2', 'otheradmin', 'other', 'client', 'stranger'] loop
        perform pg_temp.same('a move by ' || v_who, pg_temp.move(b, v_who, 'staff', pg_temp.at(3, '11:00')), 'BOOKING_FORBIDDEN');
        perform pg_temp.same('the times for ' || v_who, pg_temp.as_user(null, format('select public.booking_move_options(%L, %L, current_date)', b, pg_temp.i(v_who))), 'BOOKING_FORBIDDEN');
    end loop;
    perform pg_temp.as_user(null, format('select public.set_booking_cancel_by(%L, %L, %L)', pg_temp.i('biz'), pg_temp.i('owner'), 'masters'));
    perform pg_temp.same('a master who may cancel does not move', pg_temp.move(b, 'master', 'staff', pg_temp.at(3, '11:00')) || pg_temp.can_move(b, 'master'), 'BOOKING_FORBIDDENfalse');
    foreach v_who in array array['owner', 'coowner', 'coowner2', 'branchadmin'] loop
        perform pg_temp.same('the button of ' || v_who, pg_temp.can_move(b, v_who), 'true');
    end loop;
    perform pg_temp.same('another business', pg_temp.as_user(null, format('select public.move_booking_by_business(%L, %L, %L, %L, %L, %L, %L)', gen_random_uuid(), b, pg_temp.i('biz2'), pg_temp.i('other'), pg_temp.i('staff'), pg_temp.at(3, '11:00'), 'mistake')), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('no reason', pg_temp.move(b, 'coowner2', 'staff', pg_temp.at(3, '11:00'), null), 'BOOKING_REASON_INVALID');
    perform pg_temp.same('a short text', pg_temp.move(b, 'coowner2', 'staff', pg_temp.at(3, '11:00'), 'other', ' 1 '), 'BOOKING_REASON_INVALID');
    perform pg_temp.same('nothing changes', pg_temp.move(b, 'coowner2', 'staff', pg_temp.at(3, '10:00')), 'RESCHEDULE_SAME_TIME');
    perform pg_temp.same('the past', pg_temp.move(b, 'coowner2', 'staff', pg_temp.at(-1, '11:00')), 'SLOT_IN_PAST');
    perform pg_temp.same('too far', pg_temp.move(b, 'coowner2', 'staff', pg_temp.at(400, '11:00')), 'BOOKING_TOO_FAR_AHEAD');
    perform pg_temp.same('before work', pg_temp.move(b, 'coowner2', 'staff', pg_temp.at(3, '09:30')), 'SCHEDULE_OUTSIDE_WORKING_HOURS');
    perform pg_temp.same('past the end of the day', pg_temp.move(b, 'coowner2', 'staff', pg_temp.at(3, '17:45')), 'SCHEDULE_OUTSIDE_WORKING_HOURS');
    perform pg_temp.same('into the break', pg_temp.move(b, 'coowner2', 'staff', pg_temp.at(3, '12:45')), 'SCHEDULE_OUTSIDE_WORKING_HOURS');
    perform pg_temp.same('a master without the service', pg_temp.move(b, 'coowner2', 'staff3', pg_temp.at(3, '11:00')), 'STAFF_DOES_NOT_PERFORM_SERVICE');
    perform pg_temp.same('a master of another branch', pg_temp.move(b, 'coowner2', 'staff4', pg_temp.at(3, '11:00')), 'SCHEDULE_OUTSIDE_WORKING_HOURS');
    insert into public.staff_time_off (staff_id, biz_id, date_from, date_to) values (pg_temp.i('staff2'), pg_temp.i('biz'), (pg_temp.at(5, '00:00') at time zone 'Asia/Bishkek')::date, (pg_temp.at(5, '00:00') at time zone 'Asia/Bishkek')::date);
    perform pg_temp.same('a day off', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(5, '11:00')), 'SCHEDULE_OUTSIDE_WORKING_HOURS');
    update public.staff set is_active = false where id = pg_temp.i('staff2');
    perform pg_temp.same('a dismissed master', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(3, '11:00')), 'staff not found or inactive');
    update public.staff set is_active = true where id = pg_temp.i('staff2');
    perform pg_temp.book(pg_temp.at(3, '15:00'), 'staff2');
    perform pg_temp.same('a taken time', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(3, '14:45')), 'time slot is already booked');
    perform pg_temp.same('nobody to write to', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(3, '11:00'), p_reachable => false), 'BOOKING_MOVE_CLIENT_UNREACHABLE');
    perform pg_temp.same('still where it was', concat_ws(' ', pg_temp.place(b), pg_temp.ev(b), (select notification_revision - v_revision from public.bookings where id = b)), 'staff 10:00-10:30 0');

    update public.bookings set promotion_applied = '{"discount_percent":10}' where id = b;
    perform pg_temp.same('a benefit', pg_temp.move(b, 'owner', 'staff', pg_temp.at(3, '11:00')) || pg_temp.can_move(b, 'owner'), 'BOOKING_FINANCIAL_REVERSAL_REQUIREDfalse');
    perform pg_temp.same('a visit that began', pg_temp.move(pg_temp.book(pg_temp.at(-1, '11:00')), 'owner', 'staff', pg_temp.at(3, '11:00')), 'BOOKING_ALREADY_STARTED');
    perform pg_temp.same('a queue ticket', pg_temp.move(pg_temp.book(pg_temp.at(2, '10:00'), p_source => 'walk_in'), 'owner', 'staff', pg_temp.at(3, '11:00')), 'WALK_IN_RESCHEDULE_NOT_ALLOWED');
    perform pg_temp.same('waiting for a confirmation', pg_temp.move(pg_temp.book(pg_temp.at(2, '11:00'), p_status => 'hold'), 'owner', 'staff', pg_temp.at(3, '11:00')), 'BOOKING_STATUS_NOT_RESCHEDULABLE');
    perform pg_temp.same('cancelled', pg_temp.move(pg_temp.book(pg_temp.at(2, '12:00'), p_status => 'cancelled'), 'owner', 'staff', pg_temp.at(3, '11:00')), 'BOOKING_STATUS_NOT_RESCHEDULABLE');
end $$;

-- Another time, another master, both: one line of the history and one message each; a repeat; the notice.
do $$
declare b uuid; n jsonb; v_key uuid := gen_random_uuid(); v_event uuid; v_plain uuid;
begin
    b := pg_temp.book(pg_temp.at(4, '10:00'), 'staff', pg_temp.i('client'), p_minutes => 45);
    perform pg_temp.same('moved', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(4, '11:15'), 'other', E'  Замена\n мастера ', p_key => v_key), '');
    perform pg_temp.same('the length stays', pg_temp.place(b), 'staff2 11:15-12:00');
    perform pg_temp.same('a repeat', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(4, '11:15'), 'other', E'Замена мастера', p_key => v_key), '');
    perform pg_temp.same('the key for another time', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(4, '16:00'), 'other', 'Замена мастера', p_key => v_key), 'BOOKING_REQUEST_CONFLICT');
    perform pg_temp.same('the key of another person', pg_temp.move(b, 'owner', 'staff2', pg_temp.at(4, '11:15'), 'other', 'Замена мастера', p_key => v_key), 'BOOKING_REQUEST_CONFLICT');
    perform pg_temp.same('one line', pg_temp.ev(b), 'moved/owner/cabinet/other/Замена мастера/f');
    perform pg_temp.same('the old message is over, one new', pg_temp.mail(b), 'confirm:pending confirm:pending');
    perform pg_temp.same('the author is not left for the next command', coalesce(current_setting('kezek.booking_actor', true), '') || coalesce(current_setting('kezek.booking_reason', true), ''), '');
    n := public.booking_move_notice(b);
    perform pg_temp.same('the notice', concat_ws(' ', to_char((n ->> 'old_start_at')::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI'), to_char((n ->> 'start_at')::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI'),
        n ->> 'old_staff_name', n ->> 'new_staff_name', n ->> 'staff_changed', n ->> 'reason_code', n ->> 'reason_text', n ->> 'actor_role'), '10:00 11:15 Айгуль Бермет true other Замена мастера owner');
    perform pg_temp.same('the old master', n -> 'old_master' ->> 'user_id', pg_temp.i('master')::text);
    perform pg_temp.same('the managers', (select string_agg(t.name, ' ' order by t.name) from jsonb_array_elements_text(n -> 'manager_ids') x join t_ids t on t.id = x::uuid), 'branchadmin coowner coowner2 owner');
    select o.id into v_event from public.booking_notification_outbox o join public.bookings k on k.id = o.booking_id and k.notification_revision = o.booking_revision where o.booking_id = b;
    perform pg_temp.same('sent at once', (public.claim_booking_notification(v_event, 90) ->> 'event_type'), 'confirm');
    v_plain := pg_temp.book(pg_temp.at(4, '17:00'));
    select o.id into v_event from public.booking_notification_outbox o where o.booking_id = v_plain;
    perform pg_temp.same('an ordinary confirmation waits for the cron', public.claim_booking_notification(v_event, 90)::text, null);

    -- Moved again before the client heard: from the time they know. Back to it: an ordinary confirmation.
    perform pg_temp.same('again', pg_temp.move(b, 'owner', 'staff2', pg_temp.at(4, '16:00'), 'client_asked'), '');
    n := public.booking_move_notice(b);
    perform pg_temp.same('from what the client knows', concat_ws(' ', to_char((n ->> 'old_start_at')::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI'), to_char((n ->> 'start_at')::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI'), n ->> 'old_staff_name', n ->> 'reason_code'), '10:00 16:00 Айгуль client_asked');
    perform pg_temp.same('and back', pg_temp.move(b, 'owner', 'staff', pg_temp.at(4, '10:00'), 'mistake'), '');
    perform pg_temp.same('nothing changed for the client', public.booking_move_notice(b)::text, null);
    -- The client heard this one, on their own phone: the next starts from it.
    insert into public.push_tokens (user_id, token, platform) values (pg_temp.i('client'), 'ExponentPushToken[client' || left(b::text, 8) || ']', 'android'),
        (pg_temp.i('coowner2'), 'ExponentPushToken[coowner2' || left(b::text, 8) || ']', 'android');
    perform pg_temp.told(b, 'client', 'sent');
    perform pg_temp.move(b, 'owner', 'staff', pg_temp.at(4, '11:00'), 'mistake');
    n := public.booking_move_notice(b);
    perform pg_temp.same('from the place told', to_char((n ->> 'old_start_at')::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI') || (n ->> 'staff_changed'), '10:00false');
    -- The next message reached only coowner2, the client's failed: they still know 10:00.
    perform pg_temp.told(b, 'coowner2', 'sent');
    perform pg_temp.told(b, 'client', 'failed');
    update public.booking_notification_outbox set status = 'failed' where booking_id = b;
    perform pg_temp.move(b, 'owner', 'staff', pg_temp.at(4, '11:30'), 'mistake');
    perform pg_temp.same('a failed message and one to the team are not heard', to_char((public.booking_move_notice(b) ->> 'old_start_at')::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI'), '10:00');
    perform pg_temp.told(b, 'client', 'ambiguous');
    perform pg_temp.move(b, 'owner', 'staff', pg_temp.at(4, '11:00'), 'mistake');
    perform pg_temp.same('one that may have arrived is heard', to_char((public.booking_move_notice(b) ->> 'old_start_at')::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI'), '11:30');
    -- Payloads are pruned after 30 days: only the state of the event is left.
    delete from public.booking_notification_deliveries d using public.booking_notification_outbox o where o.id = d.event_id and o.booking_id = b;
    update public.booking_notification_outbox set status = 'sent', payloads_pruned_at = now() where booking_id = b;
    perform pg_temp.same('a pruned message that was sent is heard', private.booking_client_heard((select id from public.booking_notification_outbox where booking_id = b limit 1), pg_temp.i('client'))::text, 'true');
    perform pg_temp.same('another master at the same time', pg_temp.move(b, 'owner', 'staff2', pg_temp.at(4, '11:00'), 'mistake'), '');
    perform pg_temp.same('is a change of master', (select kind || (old_start_at is null)::text from public.booking_events where booking_id = b order by created_at desc, notification_revision desc limit 1), 'staff_changedtrue');

    -- The client refuses: their cancellation, marked as following the move.
    perform pg_temp.same('the client cancels', pg_temp.as_user(pg_temp.i('client'), format('select public.cancel_booking(%L)', b)), '');
    perform pg_temp.same('after the move', (public.booking_cancellation(b) ->> 'after_move') || (select string_agg(x ->> 'kind', ',') from jsonb_array_elements(public.booking_history(b, pg_temp.i('owner')) -> 'events') x where (x ->> 'after_move')::boolean), 'truecancelled');
    perform pg_temp.same('nothing left to say', public.booking_move_notice(b)::text, null);

    -- The client moves it on: no longer the business's move, and a later cancellation is an ordinary one.
    update public.businesses set is_approved = true where id = pg_temp.i('biz');
    b := pg_temp.book(pg_temp.at(6, '10:00'), 'staff', pg_temp.i('client'));
    perform pg_temp.move(b, 'owner', 'staff', pg_temp.at(6, '11:00'), 'mistake');
    perform pg_temp.same('the client chooses another time', pg_temp.as_user(null, format('select public.reschedule_booking_request(%L, %L, %L, %L)', gen_random_uuid(), b, pg_temp.at(6, '12:00'), pg_temp.i('client'))), '');
    update public.businesses set is_approved = false where id = pg_temp.i('biz');
    perform pg_temp.same('their own move has no reason', pg_temp.ev(b) || coalesce(public.booking_move_notice(b)::text, ''), 'moved/owner/cabinet/mistake/-/f moved/client/client/-/-');
    perform pg_temp.as_user(pg_temp.i('client'), format('select public.cancel_booking(%L)', b));
    perform pg_temp.same('an ordinary cancellation', public.booking_cancellation(b) ->> 'after_move', 'false');
end $$;

-- Close to the visit the salon calls the client itself; a change of master at the same time is only a message.
do $$
declare b uuid; v_start timestamptz; v_day integer;
begin
    insert into public.staff_schedule_versions (staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v.staff_id, v.biz_id, v.branch_id, 'week', v.effective_from, (select jsonb_object_agg(d::text, '{"intervals":[{"start":"00:00","end":"23:59"}],"breaks":[]}'::jsonb) from generate_series(1, 7) d), 2, v.created_by
          from public.staff_schedule_versions v where v.biz_id = pg_temp.i('biz');
    -- Both starts must fall on one business day: late in the evening the check uses tomorrow's night and is skipped.
    v_start := date_trunc('minute', now()) + interval '90 minutes';
    if (v_start at time zone 'Asia/Bishkek')::date = ((v_start + interval '4 hours') at time zone 'Asia/Bishkek')::date then
        b := pg_temp.book(v_start, 'staff', pg_temp.i('client'));
        perform pg_temp.same('an hour and a half before', pg_temp.move(b, 'owner', 'staff', v_start + interval '3 hours'), 'BOOKING_MOVE_CLIENT_SOON');
        perform pg_temp.same('another master, the same time', pg_temp.move(b, 'owner', 'staff2', v_start), '');
        perform pg_temp.same('told by phone', pg_temp.move(b, 'owner', 'staff2', v_start + interval '3 hours', p_told => true, p_reachable => false), '');
        perform pg_temp.same('and recorded', pg_temp.ev(b), 'staff_changed/owner/cabinet/master_unavailable/-/f moved/owner/cabinet/master_unavailable/-/t');
        perform pg_temp.same('earlier than the visit', pg_temp.move(b, 'owner', 'staff2', v_start + interval '1 minute'), 'BOOKING_MOVE_CLIENT_SOON');
    end if;
    delete from public.staff_schedule_versions where biz_id = pg_temp.i('biz') and revision = 2;
end $$;

-- The free starts are exactly what the command accepts.
do $$
declare b uuid; d uuid; m jsonb; x text; v_checked integer := 0;
begin
    b := pg_temp.book(pg_temp.at(7, '10:20'), 'staff', p_minutes => 60);
    perform pg_temp.book(pg_temp.at(7, '15:00'), 'staff2');
    insert into public.bookings (biz_id, branch_id, service_id, staff_id, start_at, end_at, status, expires_at, client_name)
    values (pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('service'), pg_temp.i('staff2'), pg_temp.at(7, '16:00'), pg_temp.at(7, '16:30'), 'hold', now() + interval '5 minutes', 'Проверка');
    perform pg_temp.same('its own master: over the booking itself, around the break', pg_temp.starts(b, 7, 'staff'), '10:00 10:15 10:30 10:45 11:00 11:15 11:30 11:45 12:00 14:00 14:15 14:30 14:45 15:00 15:15 15:30 15:45 16:00 16:15 16:30 16:45 17:00');
    perform pg_temp.same('another master: also the very same time, not over visits', pg_temp.starts(b, 7, 'staff2'), '10:00 10:15 10:20 10:30 10:45 11:00 11:15 11:30 11:45 12:00 14:00 16:30 16:45 17:00');
    perform pg_temp.same('no service, another branch', concat(pg_temp.starts(b, 7, 'staff3'), pg_temp.starts(b, 7, 'staff4')), '');
    perform pg_temp.same('a day off', coalesce(pg_temp.starts(b, 5, 'staff2'), 'not offered'), 'not offered');
    for m, x in select s, t from jsonb_array_elements(public.booking_move_options(b, pg_temp.i('owner'), (pg_temp.at(7, '00:00') at time zone 'Asia/Bishkek')::date) -> 'staff') s, jsonb_array_elements_text(s -> 'starts') t loop
        begin
            perform public.move_booking_by_business(gen_random_uuid(), b, pg_temp.i('biz'), pg_temp.i('owner'), (m ->> 'id')::uuid, x::timestamptz, 'mistake');
            raise exception 'taken back';
        exception when others then
            perform pg_temp.same('the command takes ' || x, sqlerrm, 'taken back');
        end;
        v_checked := v_checked + 1;
    end loop;
    perform pg_temp.same('all of them', v_checked::text, '36');

    -- A visit of two services needs a master who does both.
    d := pg_temp.book(pg_temp.at(7, '17:00'), 'staff', p_minutes => 60);
    insert into public.booking_services (booking_id, service_id, duration_min, order_index) values (d, pg_temp.i('service'), 30, 0), (d, pg_temp.i('service2'), 30, 1);
    perform pg_temp.same('not one of them', concat(pg_temp.starts(d, 7, 'staff2'), pg_temp.starts(d, 7, 'staff3')) || pg_temp.move(d, 'owner', 'staff2', pg_temp.at(7, '11:30')), 'STAFF_DOES_NOT_PERFORM_SERVICE');
    update public.bookings set status = 'cancelled' where id = d;
    perform pg_temp.same('not movable: no list', pg_temp.as_user(null, format('select public.booking_move_options(%L, %L, current_date)', d, pg_temp.i('owner'))), 'BOOKING_STATUS_NOT_RESCHEDULABLE');
end $$;

-- The price never rises silently: a package and a promotion by the date of the visit.
do $$
declare b uuid; v_today date := (now() at time zone 'Asia/Bishkek')::date;
begin
    insert into public.branch_promotions (id, branch_id, biz_id, promotion_type, params, title_ru, is_active, valid_from, valid_to)
    values (pg_temp.i('promo'), pg_temp.i('branch'), pg_temp.i('biz'), 'first_visit_discount', '{"discount_percent": 20}', 'Первый визит', true, v_today - 5, v_today + 9);
    b := pg_temp.book(pg_temp.at(8, '10:00'), 'staff', pg_temp.i('client'));
    perform pg_temp.same('with the promotion', private.booking_expected_amount(b)::numeric(10, 2)::text, '400.00');
    perform pg_temp.same('within the promotion', pg_temp.move(b, 'owner', 'staff', pg_temp.at(9, '10:00')), '');
    perform pg_temp.same('after it ends', pg_temp.move(b, 'owner', 'staff', pg_temp.at(10, '10:00')), 'BOOKING_MOVE_PRICE_RISES');
    perform pg_temp.same('not moved', pg_temp.place(b) || ' ' || (select (start_at = pg_temp.at(9, '10:00'))::text from public.bookings where id = b), 'staff 10:00-10:30 true');
    insert into public.visit_package_plans (id, biz_id, name_ru, visit_count, validity_days, discount_type, discount_value, is_active)
    values (pg_temp.i('plan'), pg_temp.i('biz'), 'Карта', 5, 90, 'percent', 50, true);
    insert into public.client_visit_packages (id, client_id, plan_id, remaining_visits, valid_until, visits_total, purchased_at, created_at)
    values (pg_temp.i('package'), pg_temp.i('client'), pg_temp.i('plan'), 5, v_today + 12, 5, now() - interval '2 days', now() - interval '2 days');
    perform pg_temp.same('with the card', private.booking_expected_amount(b)::numeric(10, 2)::text, '250.00');
    perform pg_temp.same('while the card is valid', pg_temp.move(b, 'owner', 'staff', pg_temp.at(12, '10:00')), '');
    perform pg_temp.same('after it ends', pg_temp.move(b, 'owner', 'staff', pg_temp.at(13, '10:00')), 'BOOKING_MOVE_PRICE_RISES');
    perform pg_temp.same('no visit was used', (select remaining_visits::text from public.client_visit_packages where id = pg_temp.i('package')), '5');
    perform pg_temp.same('cheaper is fine', pg_temp.move(b, 'owner', 'staff2', pg_temp.at(9, '11:00')), '');
end $$;

-- «Не смогу принять»: settled by the move; a stale one is said so.
do $$
declare b uuid; r uuid; o uuid;
begin
    b := pg_temp.book(pg_temp.at(11, '10:00'));
    perform public.request_booking_cancel(b, pg_temp.i('master'), 'other', 'Семейные дела');
    select id into r from public.booking_cancel_requests where booking_id = b;
    perform pg_temp.same('a wrong request', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(11, '10:00'), p_request => gen_random_uuid()), 'CANCEL_REQUEST_CLOSED');
    perform pg_temp.same('given to another master', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(11, '10:00'), p_request => r), '');
    perform pg_temp.same('the request', (select concat_ws('/', status, decided_by = pg_temp.i('coowner2')) from public.booking_cancel_requests where id = r), 'closed/t');
    perform pg_temp.same('the master''s words are not the client''s reason', (public.booking_move_notice(b) ->> 'reason_code') || coalesce(public.booking_move_notice(b) ->> 'reason_text', ''), 'master_unavailable');
    perform pg_temp.same('a second person of the business', pg_temp.move(b, 'owner', 'staff', pg_temp.at(11, '12:00'), p_request => r), 'CANCEL_REQUEST_CLOSED');
    select id into o from public.booking_notification_outbox where booking_id = b and event_type = 'cancel_request';
    perform pg_temp.same('its message has nothing to say', public.booking_cancel_request_notice(o)::text, null);
    perform pg_temp.same('the new master may ask', pg_temp.as_user(null, format('select public.request_booking_cancel(%L, %L, %L)', b, pg_temp.i('master2'), 'master_unavailable')), '');
end $$;

-- The client's own times (20261231640000): the booking being moved does not stand in its own way; only for its client and the server.
do $$
declare b uuid; v_day date := (pg_temp.at(20, '00:00') at time zone 'Asia/Bishkek')::date; v_error text := '';
begin
    b := pg_temp.book(pg_temp.at(20, '10:30'), 'staff', pg_temp.i('client'), p_minutes => 60);
    perform pg_temp.book(pg_temp.at(20, '12:00'), 'staff');
    perform set_config('request.jwt.claim.sub', pg_temp.i('client')::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.i('client'), 'role', 'authenticated')::text, true);
    -- 10:00–18:00 with a break at 13:00: around the visit itself, not its own start, not over 12:00–12:30 of another client.
    perform pg_temp.same('the client''s times of the morning', (select string_agg(to_char(x::timestamptz at time zone 'Asia/Bishkek', 'HH24:MI'), ' ' order by x::timestamptz)
        from jsonb_array_elements_text(public.client_booking_move_starts(b, v_day)) x where (x::timestamptz at time zone 'Asia/Bishkek')::time < '14:00'), '10:00 10:15 10:45 11:00');
    perform pg_temp.same('the client''s last time of the day', (select to_char(max(x::timestamptz) at time zone 'Asia/Bishkek', 'HH24:MI')
        from jsonb_array_elements_text(public.client_booking_move_starts(b, v_day)) x), '17:00');
    perform pg_temp.same('nothing in the past', public.client_booking_move_starts(b, v_day - 40)::text, '[]');
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    -- The command takes such a time; it asks for an approved business.
    update public.businesses set is_approved = true where id = pg_temp.i('biz');
    perform pg_temp.same('a small move by the client', pg_temp.as_user(null, format('select public.reschedule_booking_request(%L, %L, %L, %L)', gen_random_uuid(), b, pg_temp.at(20, '10:45'), pg_temp.i('client'))), '');
    perform pg_temp.same('the client''s new place', pg_temp.place(b), 'staff 10:45-11:45');
    update public.businesses set is_approved = false where id = pg_temp.i('biz');
    perform pg_temp.same('the client may ask', pg_temp.as_user(pg_temp.i('client'), format('select public.client_booking_move_starts(%L, %L)', b, v_day)), '');
    perform pg_temp.same('the server may ask', pg_temp.as_user(null, format('select public.client_booking_move_starts(%L, %L)', b, v_day)), '');
    perform pg_temp.same('another client', pg_temp.as_user(pg_temp.i('stranger'), format('select public.client_booking_move_starts(%L, %L)', b, v_day)), 'BOOKING_NOT_FOUND');
    b := pg_temp.book(pg_temp.at(21, '10:30'), 'staff');
    perform pg_temp.same('a booking without an account', pg_temp.as_user(pg_temp.i('client'), format('select public.client_booking_move_starts(%L, %L)', b, v_day)), 'BOOKING_NOT_FOUND');
    perform pg_temp.same('closed without a sign-in', has_function_privilege('anon', 'public.client_booking_move_starts(uuid,date)', 'execute')::text, 'false');
end $$;

-- Closed to browsers; the typed text goes with the client.
do $$
declare b uuid; f text;
begin
    foreach f in array array['move_booking_by_business(uuid,uuid,uuid,uuid,uuid,timestamptz,text,text,uuid,boolean,boolean)', 'booking_move_options(uuid,uuid,date)', 'booking_move_notice(uuid)',
        'booking_history(uuid,uuid)', 'booking_cancellation(uuid)', 'claim_booking_notification(uuid,integer)'] loop
        perform pg_temp.same('closed to browsers: ' || f, (has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute'))::text, 'false');
    end loop;
    b := pg_temp.book(pg_temp.at(14, '10:00'));
    perform pg_temp.same('moved', pg_temp.move(b, 'owner', 'staff', pg_temp.at(14, '11:00'), 'other', 'Личный текст', p_told => true, p_reachable => false), '');
    update public.bookings set client_name = 'Удалённый пользователь', client_phone = null where id = b;
    perform pg_temp.same('with the client', pg_temp.ev(b) || coalesce(public.booking_move_notice(b) ->> 'reason_text', ''), 'moved/owner/cabinet/other/-/t');
end $$;

-- «Финансы» are off (20261231250000): a move works as before and writes no money; the new master then says «Пришёл» himself.
create function pg_temp.money() returns text language sql stable as $$
    select md5(concat((select string_agg(x::text, '|' order by id) from public.staff_shifts x where biz_id = pg_temp.i('biz')),
        (select string_agg(x::text, '|' order by x.id) from public.staff_shift_items x join public.staff_shifts s on s.id = x.shift_id where s.biz_id = pg_temp.i('biz')),
        (select string_agg(x::text, '|' order by id) from public.staff_payouts x where biz_id = pg_temp.i('biz')),
        (select string_agg(x::text, '|' order by id) from public.client_visit_packages x where client_id = pg_temp.i('client')),
        (select string_agg(x::text, '|' order by x.id) from public.client_visit_package_uses x join public.bookings k on k.id = x.booking_id where k.biz_id = pg_temp.i('biz')),
        (select string_agg(k.promotion_applied::text, '|' order by k.id) from public.bookings k where k.biz_id = pg_temp.i('biz')))) $$;
do $$
declare b uuid; v_before text; v_today date := (now() at time zone 'Asia/Bishkek')::date;
begin
    perform public.set_business_section(pg_temp.i('biz'), 'finance', false, pg_temp.i('owner'));
    v_before := pg_temp.money();
    b := pg_temp.book(pg_temp.at(12, '15:00'), 'staff', pg_temp.i('client'));
    perform pg_temp.same('finance off: another master and time', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(12, '16:00')), '');
    perform pg_temp.same('finance off: the place', pg_temp.place(b), 'staff2 16:00-16:30');
    perform pg_temp.same('finance off: a discount still guards the client', pg_temp.move(b, 'coowner2', 'staff2', pg_temp.at(13, '16:00')), 'BOOKING_MOVE_PRICE_RISES');
    perform pg_temp.same('finance off: no money is written', pg_temp.money(), v_before);
    -- A visit of this hour: the new master works all day today.
    insert into public.staff_schedule_versions (staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v.staff_id, v.biz_id, v.branch_id, 'day', v_today, '{"day":{"intervals":[{"start":"00:00","end":"23:59"}],"breaks":[]}}', 2, v.created_by
          from public.staff_schedule_versions v where v.staff_id = pg_temp.i('staff2');
    update public.bookings set start_at = date_trunc('hour', now()), end_at = date_trunc('hour', now()) + interval '30 minutes' where id = b;
    perform pg_temp.same('not the old master', pg_temp.as_user(null, format('select public.mark_booking_attendance_command(%L, %L, %L, true)', b, pg_temp.i('biz'), pg_temp.i('master'))), 'BOOKING_FORBIDDEN');
    perform pg_temp.same('the new master', pg_temp.as_user(null, format('select public.mark_booking_attendance_command(%L, %L, %L, true)', b, pg_temp.i('biz'), pg_temp.i('master2'))), '');
    perform pg_temp.same('named, without a shift', public.read_finance_off_periods(pg_temp.i('biz'), pg_temp.i('owner'), v_today - 1, v_today) #>> '{periods,0,visits}'
        || (select count(*) from public.staff_shifts where biz_id = pg_temp.i('biz')), '10');
end $$;
rollback;
select 'booking move checks passed' as result,
    (select count(*) from public.businesses where slug like 'move-check-%') as businesses_left,
    (select count(*) from auth.users where email like '%@booking-move.kezek.test') as users_left;
