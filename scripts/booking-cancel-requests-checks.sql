-- Checks of «Не смогу принять» and of who may cancel (20261231200000) on the full schema: scripts/test-booking-events-db.mjs
-- and the prod probe of docs/BOOKING_CANCELLATION.md. The file opens its own transaction and rolls it back: run it whole,
-- with ON_ERROR_STOP. Synthetic accounts and one synthetic business only; no whole-database function is called, so the
-- locks are on its own rows.
-- coowner is a second owner by the role owner of user_roles: the business-wide manager these checks used to make with the role admin,
-- retired in 20261231510000 (audit A11).
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
create temporary table t_ids (name text primary key, id uuid not null default gen_random_uuid()) on commit drop;
insert into t_ids (name) select unnest(array['owner', 'coowner', 'branchadmin', 'master', 'master2', 'other', 'client', 'stranger',
    'biz', 'biz2', 'branch', 'branch2', 'staff', 'staff2', 'service']);
create function pg_temp.i(p_name text) returns uuid language sql stable as $$ select id from pg_temp.t_ids where name = p_name $$;
create sequence pg_temp.t_slot;
create function pg_temp.book(p_hours integer default null, p_client uuid default null, p_status text default 'confirmed', p_source text default 'web')
returns uuid language plpgsql as $$
declare v uuid; v_start timestamptz;
begin
    v_start := date_trunc('hour', now()) + make_interval(hours => coalesce(p_hours, 24 + nextval('pg_temp.t_slot')::integer));
    insert into public.bookings (biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, client_name, client_phone)
    values (pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('service'), pg_temp.i('staff'), v_start, v_start + interval '30 minutes',
            p_status::public.booking_status, p_source, p_client, 'Проверка', case when p_client is null then '+996555000111' end)
    returning id into v;
    return v;
end $$;
create function pg_temp.ev(p_booking uuid) returns text language sql stable as $$
    select string_agg(concat_ws('/', kind, actor_role, via, coalesce(reason_code, '-'), coalesce(reason_text, '-')), ' ' order by created_at, id)
      from public.booking_events where booking_id = p_booking $$;
create function pg_temp.req(p_booking uuid) returns text language sql stable as $$
    select string_agg(status, ' ' order by created_at) from public.booking_cancel_requests where booking_id = p_booking $$;
create function pg_temp.last_req(p_booking uuid) returns uuid language sql stable as $$
    select id from public.booking_cancel_requests where booking_id = p_booking order by created_at desc limit 1 $$;
create function pg_temp.mail(p_booking uuid, p_type text) returns text language sql stable as $$
    select string_agg(status, ' ' order by created_at) from public.booking_notification_outbox where booking_id = p_booking and event_type = p_type $$;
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
create function pg_temp.ask(p_booking uuid, p_who text, p_code text default 'master_unavailable', p_text text default null) returns text language sql as $$
    select pg_temp.as_user(null, format('select public.request_booking_cancel(%L, %L, %L, %L)', p_booking, pg_temp.i(p_who), p_code, p_text)) $$;
create function pg_temp.withdraw(p_booking uuid, p_who text) returns text language sql as $$
    select pg_temp.as_user(null, format('select public.withdraw_booking_cancel_request(%L, %L)', p_booking, pg_temp.i(p_who))) $$;
create function pg_temp.decide(p_booking uuid, p_who text, p_decision text, p_code text default null, p_text text default null) returns text language sql as $$
    select pg_temp.as_user(null, format('select public.decide_booking_cancel_request(%L, %L, %L, %L, %L, %L)', p_booking, pg_temp.last_req(p_booking), pg_temp.i(p_who), p_decision, p_code, p_text)) $$;
create function pg_temp.cancel_by(p_booking uuid, p_who text, p_code text, p_text text default null) returns text language sql as $$
    select pg_temp.as_user(null, format('select public.cancel_booking_by_business(%L, %L, %L, %L, %L)', p_booking, pg_temp.i('biz'), pg_temp.i(p_who), p_code, p_text)) $$;
create function pg_temp.setting(p_who text, p_value text) returns text language sql as $$
    select pg_temp.as_user(null, format('select public.set_booking_cancel_by(%L, %L, %L)', pg_temp.i('biz'), pg_temp.i(p_who), p_value)) $$;
-- What booking_history lets the reader do, as letters: Cancel, Decide, Withdraw, Request; '-' for nothing.
create function pg_temp.may(p_booking uuid, p_who text) returns text language sql as $$
    select coalesce(nullif(concat(case when (a ->> 'can_cancel')::boolean then 'C' end, case when (a ->> 'can_decide')::boolean then 'D' end,
        case when (a ->> 'can_withdraw')::boolean then 'W' end, case when (a ->> 'can_request')::boolean then 'R' end), ''), '-')
      from (select public.booking_history(p_booking, pg_temp.i(p_who)) -> 'actions' as a) x $$;

insert into auth.users (id, email) select id, name || '-' || left(id::text, 8) || '@cancel-requests.kezek.test' from t_ids
 where name in ('owner', 'coowner', 'branchadmin', 'master', 'master2', 'other', 'client', 'stranger');
insert into public.businesses (id, name, slug, tz, owner_id, is_approved, branch_limit)
values (pg_temp.i('biz'), 'Requests check', 'requests-check-' || left(pg_temp.i('biz')::text, 8), 'Asia/Bishkek', pg_temp.i('owner'), false, 2),
       (pg_temp.i('biz2'), 'Requests check 2', 'requests-check-' || left(pg_temp.i('biz2')::text, 8), 'Asia/Bishkek', pg_temp.i('other'), false, 1);
insert into public.branches (id, biz_id, name, is_active) values (pg_temp.i('branch'), pg_temp.i('biz'), 'Центр', true), (pg_temp.i('branch2'), pg_temp.i('biz'), 'Юг', true);
insert into public.user_roles (user_id, biz_id, role_id) select pg_temp.i('coowner'), pg_temp.i('biz'), id from public.roles where key = 'owner';
insert into public.branch_admins (branch_id, user_id) values (pg_temp.i('branch'), pg_temp.i('branchadmin'));
insert into public.staff (id, biz_id, branch_id, full_name, is_active, user_id)
values (pg_temp.i('staff'), pg_temp.i('biz'), pg_temp.i('branch'), 'Айгуль', true, pg_temp.i('master')),
       (pg_temp.i('staff2'), pg_temp.i('biz'), pg_temp.i('branch'), 'Бермет', true, pg_temp.i('master2'));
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

-- Who may ask; asking changes nothing for the booking and the client.
do $$
declare b uuid; v_who text; v_revision bigint; v_event uuid; n jsonb;
begin
    b := pg_temp.book(null, pg_temp.i('client'));
    select notification_revision into v_revision from public.bookings where id = b;
    foreach v_who in array array['owner', 'coowner', 'branchadmin', 'master2', 'other', 'client', 'stranger'] loop
        perform pg_temp.same('a request by ' || v_who, pg_temp.ask(b, v_who), 'BOOKING_FORBIDDEN');
    end loop;
    perform pg_temp.same('no reason', pg_temp.ask(b, 'master', null), 'BOOKING_REASON_INVALID');
    perform pg_temp.same('empty text', pg_temp.ask(b, 'master', 'other', ' 1 '), 'BOOKING_REASON_INVALID');
    perform pg_temp.same('nothing written by refusals', coalesce(pg_temp.req(b), '') || coalesce(pg_temp.ev(b), ''), '');
    perform pg_temp.same('the master may ask', pg_temp.may(b, 'master'), 'R');
    perform pg_temp.same('the master asks', pg_temp.ask(b, 'master', 'other', E'  Семейные\n дела '), '');
    perform pg_temp.same('a double tap', pg_temp.ask(b, 'master', 'mistake'), '');
    perform pg_temp.same('one open request', pg_temp.req(b), 'open');
    perform pg_temp.same('one line', pg_temp.ev(b), 'cancel_requested/master/cabinet/other/Семейные дела');
    perform pg_temp.same('one message', pg_temp.mail(b, 'cancel_request'), 'pending');
    perform pg_temp.same('the booking is as it was', (select concat_ws('/', status, notification_revision = v_revision) from public.bookings where id = b), 'confirmed/t');
    perform pg_temp.same('no word to the client', pg_temp.mail(b, 'cancel'), null);
    perform pg_temp.same('what each may do', concat_ws(' ', pg_temp.may(b, 'owner'), pg_temp.may(b, 'coowner'), pg_temp.may(b, 'branchadmin'), pg_temp.may(b, 'master')), 'CD CD CD W');

    select id into v_event from public.booking_notification_outbox where booking_id = b and event_type = 'cancel_request';
    n := public.booking_cancel_request_notice(v_event);
    perform pg_temp.same('the message', concat_ws('/', n ->> 'staff_name', n ->> 'reason_code', n ->> 'reason_text'), 'Айгуль/other/Семейные дела');
    perform pg_temp.same('to whom', (select string_agg(t.name, ' ' order by t.name) from jsonb_array_elements_text(n -> 'recipients') x join t_ids t on t.id = x::uuid), 'branchadmin coowner owner');
    perform pg_temp.same('sent at once', (public.claim_booking_notification(v_event, 90) ->> 'event_type'), 'cancel_request');

    perform pg_temp.same('the co-owner''s list', (select string_agg(concat_ws('/', x ->> 'staff_name', x ->> 'service_name_ru', x ->> 'reason_text', x ->> 'can_decide', x ->> 'mine'), ' ')
        from jsonb_array_elements(public.booking_cancel_requests_open(pg_temp.i('biz'), pg_temp.i('coowner'))) x), 'Айгуль/Стрижка/Семейные дела/true/false');
    foreach v_who in array array['owner', 'branchadmin', 'master'] loop
        perform pg_temp.same('the list of ' || v_who, jsonb_array_length(public.booking_cancel_requests_open(pg_temp.i('biz'), pg_temp.i(v_who)))::text, '1');
    end loop;
    foreach v_who in array array['master2', 'other', 'client', 'stranger'] loop
        perform pg_temp.same('the list of ' || v_who, jsonb_array_length(public.booking_cancel_requests_open(pg_temp.i('biz'), pg_temp.i(v_who)))::text, '0');
    end loop;
    perform pg_temp.same('another business', jsonb_array_length(public.booking_cancel_requests_open(pg_temp.i('biz2'), pg_temp.i('other')))::text, '0');
    update public.branch_admins set branch_id = pg_temp.i('branch2') where user_id = pg_temp.i('branchadmin');
    perform pg_temp.same('another branch''s admin sees none', jsonb_array_length(public.booking_cancel_requests_open(pg_temp.i('biz'), pg_temp.i('branchadmin')))::text, '0');
    perform pg_temp.same('another branch''s admin decides nothing', pg_temp.decide(b, 'branchadmin', 'decline'), 'BOOKING_FORBIDDEN');
    update public.branch_admins set branch_id = pg_temp.i('branch') where user_id = pg_temp.i('branchadmin');

    foreach v_who in array array['master', 'master2', 'other', 'client', 'stranger'] loop
        perform pg_temp.same('a decision by ' || v_who, pg_temp.decide(b, v_who, 'accept', 'mistake'), 'BOOKING_FORBIDDEN');
    end loop;
    perform pg_temp.same('withdrawn by another', pg_temp.withdraw(b, 'coowner'), 'BOOKING_FORBIDDEN');
    perform pg_temp.same('accepted without a reason', pg_temp.decide(b, 'coowner', 'accept'), 'BOOKING_REASON_INVALID');
    perform pg_temp.same('an unknown decision', pg_temp.decide(b, 'coowner', 'move', 'mistake'), 'CANCEL_REQUEST_DECISION_INVALID');

    -- Accepted: cancelled with the co-owner's reason, the client is told now.
    perform pg_temp.same('accept', pg_temp.decide(b, 'coowner', 'accept', 'master_unavailable'), '');
    perform pg_temp.same('accept again', pg_temp.decide(b, 'owner', 'accept', 'mistake'), '');
    perform pg_temp.same('accepted', pg_temp.req(b), 'accepted');
    perform pg_temp.same('the history', pg_temp.ev(b), 'cancel_requested/master/cabinet/other/Семейные дела cancelled/owner/cabinet/master_unavailable/-');
    perform pg_temp.same('one message to everyone', pg_temp.mail(b, 'cancel'), 'pending');
    perform pg_temp.same('what the client may read', (public.booking_cancellation(b) ->> 'reason_code') || coalesce(public.booking_cancellation(b) ->> 'reason_text', ''), 'master_unavailable');
    perform pg_temp.same('nothing left to say', public.booking_cancel_request_notice(v_event)::text, null);
    perform pg_temp.same('too late to decline', pg_temp.decide(b, 'coowner', 'decline'), 'CANCEL_REQUEST_CLOSED');
    perform pg_temp.same('too late to withdraw', pg_temp.withdraw(b, 'master'), 'CANCEL_REQUEST_CLOSED');
    perform pg_temp.same('too late to ask', pg_temp.ask(b, 'master'), 'CANCEL_REQUEST_NOT_POSSIBLE');
    perform pg_temp.same('nobody may do anything', pg_temp.may(b, 'coowner') || pg_temp.may(b, 'master'), '--');
end $$;

-- Declined, withdrawn, and not for ever.
do $$
declare b uuid; v_event uuid; n jsonb; v_first uuid;
begin
    b := pg_temp.book();
    perform pg_temp.ask(b, 'master', 'business_closed');
    perform pg_temp.same('decline', pg_temp.decide(b, 'branchadmin', 'decline'), '');
    perform pg_temp.same('decline again', pg_temp.decide(b, 'owner', 'decline'), '');
    perform pg_temp.same('the booking stays', (select status::text from public.bookings where id = b), 'confirmed');
    perform pg_temp.same('the managers'' unsent message is dropped, the master gets one', pg_temp.mail(b, 'cancel_request') || ' ' || pg_temp.mail(b, 'cancel_request_declined'), 'obsolete pending');
    perform pg_temp.same('the client hears nothing', pg_temp.mail(b, 'cancel'), null);
    select id into v_event from public.booking_notification_outbox where booking_id = b and event_type = 'cancel_request_declined';
    n := public.booking_cancel_request_notice(v_event);
    perform pg_temp.same('only the master', n ->> 'recipients', json_build_array(pg_temp.i('master'))::jsonb::text);
    v_first := pg_temp.last_req(b);

    perform pg_temp.same('asks again', pg_temp.ask(b, 'master'), '');
    perform pg_temp.same('a new message', pg_temp.mail(b, 'cancel_request'), 'pending');
    perform pg_temp.same('the old answer is over', public.booking_cancel_request_notice(v_event)::text, null);
    perform pg_temp.same('a decision about the old request', pg_temp.as_user(null, format('select public.decide_booking_cancel_request(%L, %L, %L, %L, %L)', b, v_first, pg_temp.i('coowner'), 'accept', 'mistake')), 'CANCEL_REQUEST_CLOSED');
    perform pg_temp.same('a request of another booking', pg_temp.as_user(null, format('select public.decide_booking_cancel_request(%L, %L, %L, %L, %L)', pg_temp.book(), v_first, pg_temp.i('coowner'), 'accept', 'mistake')), 'CANCEL_REQUEST_NOT_FOUND');
    perform pg_temp.same('withdraw', pg_temp.withdraw(b, 'master'), '');
    perform pg_temp.same('withdraw again', pg_temp.withdraw(b, 'master'), '');
    perform pg_temp.same('its message is dropped', pg_temp.mail(b, 'cancel_request'), 'obsolete');
    perform pg_temp.ask(b, 'master');
    perform pg_temp.decide(b, 'coowner', 'decline');
    perform pg_temp.same('the fourth time', pg_temp.ask(b, 'master'), 'CANCEL_REQUEST_LIMIT');
    perform pg_temp.same('no button either', pg_temp.may(b, 'master'), '-');
    perform pg_temp.same('every step is in the history', (select string_agg(kind || '/' || actor_role, ' ' order by created_at, id) from public.booking_events where booking_id = b),
        'cancel_requested/master cancel_declined/branch_admin cancel_requested/master cancel_withdrawn/master cancel_requested/master cancel_declined/owner');
end $$;

-- B-023: a prepared message asks again, before it goes out, whether its person still has the access it was written for.
do $$
declare b uuid := pg_temp.book(); v_event uuid; v_lease uuid; v_out text;
begin
    perform pg_temp.ask(b, 'master');
    select id into v_event from public.booking_notification_outbox where booking_id = b and event_type = 'cancel_request';
    v_lease := (public.claim_booking_notification(v_event, 90) ->> 'lease_token')::uuid;
    perform public.prepare_booking_notification_deliveries(v_event, v_lease, (select jsonb_agg(jsonb_build_object(
            'key', 'email:' || repeat(n::text, 64), 'channel', 'email', 'payload', '{}'::jsonb) || case when who is null then '{}'::jsonb
                else jsonb_build_object('recipient', jsonb_build_object('userId', pg_temp.i(who), 'access', access)) end)
        from (values (0, null, null), (1, 'owner', 'manager'), (2, 'coowner', 'manager'), (3, 'branchadmin', 'desk'), (4, 'branchadmin', 'manager'),
            (5, 'master', 'staff'), (6, 'stranger', 'staff'), (7, 'owner', 'staff'), (8, 'coowner', 'desk'), (9, 'master2', 'staff')) x(n, who, access)));
    delete from public.user_roles where user_id = pg_temp.i('coowner') and biz_id = pg_temp.i('biz');
    update public.staff set is_active = false where id = pg_temp.i('staff2');
    select string_agg(public.begin_booking_notification_delivery(v_event, v_lease, 'email:' || repeat(n::text, 64)), ' ' order by n) into v_out from generate_series(0, 9) n;
    perform pg_temp.same('who still gets it', v_out, 'send send recipient_gone send recipient_gone send recipient_gone send recipient_gone recipient_gone');
    perform pg_temp.same('recorded, not retried', (select string_agg(distinct status || '/' || last_error_code || '/' || attempts, ' ') from public.booking_notification_deliveries
        where event_id = v_event and last_error_code is not null), 'failed/recipient_access_lost/0');
    perform pg_temp.same('asked again', public.begin_booking_notification_delivery(v_event, v_lease, 'email:' || repeat('2', 64)), 'failed');
    insert into public.user_roles (user_id, biz_id, role_id) select pg_temp.i('coowner'), pg_temp.i('biz'), id from public.roles where key = 'owner';
    update public.staff set is_active = true where id = pg_temp.i('staff2');
end $$;

-- The booking changes under an open request.
do $$
declare b uuid; v_event uuid; v_lease uuid;
begin
    b := pg_temp.book(null, null, 'hold');
    perform pg_temp.ask(b, 'master');
    select id into v_event from public.booking_notification_outbox where booking_id = b and event_type = 'cancel_request';
    v_lease := (public.claim_booking_notification(v_event, 90) ->> 'lease_token')::uuid;
    update public.bookings set status = 'confirmed' where id = b;
    perform pg_temp.same('a confirmation keeps the request', pg_temp.req(b), 'open');
    perform pg_temp.same('and its message current', (select (o.booking_revision = k.notification_revision)::text from public.booking_notification_outbox o
        join public.bookings k on k.id = o.booking_id where o.booking_id = b and o.event_type = 'cancel_request'), 'true');
    -- A worker that claimed the message before the confirmation still delivers it.
    perform public.prepare_booking_notification_deliveries(v_event, v_lease, '[{"key":"push:0000000000000000000000000000000000000000000000000000000000000000","channel":"push","payload":{}}]');
    perform pg_temp.same('claimed before, sent after', public.begin_booking_notification_delivery(v_event, v_lease, 'push:0000000000000000000000000000000000000000000000000000000000000000'), 'send');
    perform pg_temp.same('cancelled by another admin''s button', pg_temp.cancel_by(b, 'owner', 'client_asked'), '');
    perform pg_temp.same('closed with the booking', pg_temp.req(b), 'closed');
    perform pg_temp.same('too late to accept', pg_temp.decide(b, 'coowner', 'accept', 'mistake'), 'CANCEL_REQUEST_CLOSED');

    b := pg_temp.book();
    perform pg_temp.ask(b, 'master');
    update public.bookings set start_at = start_at + interval '15 minutes', end_at = end_at + interval '15 minutes' where id = b;
    perform pg_temp.same('closed by a move', pg_temp.req(b), 'closed');
    perform pg_temp.same('may ask about the new time', pg_temp.ask(b, 'master'), '');
    update public.bookings set staff_id = pg_temp.i('staff2') where id = b;
    perform pg_temp.same('closed by another master', pg_temp.req(b), 'closed closed');
    perform pg_temp.same('not the old master''s any more', pg_temp.ask(b, 'master'), 'BOOKING_FORBIDDEN');
    perform pg_temp.same('the new master''s', pg_temp.ask(b, 'master2'), '');

    -- The visit has started: the open request is over without a write. An hour ago by the clock: the visit lies inside one day at any hour.
    update public.bookings set start_at = date_trunc('hour', now()) - interval '1 hour', end_at = date_trunc('hour', now()) - interval '30 minutes' where id = b;
    update public.booking_cancel_requests set status = 'open', decided_at = null where booking_id = b and status = 'closed' and requested_by = pg_temp.i('master2');
    perform pg_temp.same('not in the list', (select count(*)::text from jsonb_array_elements(public.booking_cancel_requests_open(pg_temp.i('biz'), pg_temp.i('owner'))) x where x ->> 'booking_id' = b::text), '0');
    perform pg_temp.same('no decision after the start', pg_temp.decide(b, 'coowner', 'accept', 'mistake'), 'CANCEL_REQUEST_CLOSED');
    perform pg_temp.same('no button', pg_temp.may(b, 'coowner') || pg_temp.may(b, 'master2'), '--');
    perform pg_temp.same('a started visit', pg_temp.ask(pg_temp.book(-2), 'master'), 'CANCEL_REQUEST_NOT_POSSIBLE');
    perform pg_temp.same('a queue ticket', pg_temp.ask(pg_temp.book(null, null, 'confirmed', 'walk_in'), 'master'), 'CANCEL_REQUEST_NOT_POSSIBLE');

    -- Money: the refusal takes the decision back, the request stays open.
    b := pg_temp.book();
    perform pg_temp.ask(b, 'master');
    update public.bookings set promotion_applied = '{"discount_percent":10}' where id = b;
    perform pg_temp.same('money refusal', pg_temp.decide(b, 'coowner', 'accept', 'mistake'), 'BOOKING_FINANCIAL_REVERSAL_REQUIRED');
    perform pg_temp.same('still open', pg_temp.req(b), 'open');

    -- A dismissed master neither asks nor cancels; an open request is still the managers' to settle.
    update public.staff set is_active = false where id = pg_temp.i('staff');
    perform pg_temp.same('declined after the dismissal', pg_temp.decide(b, 'coowner', 'decline'), '');
    perform pg_temp.same('a dismissed master asks', pg_temp.ask(b, 'master'), 'BOOKING_FORBIDDEN');
    update public.staff set is_active = true where id = pg_temp.i('staff');
end $$;

-- The owner's setting: only the owner changes it; it covers a master's own bookings, before the start, with a reason.
do $$
declare b uuid; v_who text;
begin
    perform pg_temp.same('the default', (select booking_cancel_by from public.businesses where id = pg_temp.i('biz')), 'managers');
    b := pg_temp.book();
    perform pg_temp.same('a master by default', pg_temp.cancel_by(b, 'master', 'mistake'), 'BOOKING_FORBIDDEN');
    -- (coowner is an owner by the role: the setting is theirs too.)
    foreach v_who in array array['branchadmin', 'master', 'other', 'client', 'stranger'] loop
        perform pg_temp.same('the setting by ' || v_who, pg_temp.setting(v_who, 'masters'), 'BOOKING_SETTING_OWNER_ONLY');
    end loop;
    perform pg_temp.same('an unknown value', pg_temp.setting('owner', 'nobody'), 'BOOKING_SETTING_INVALID');
    perform pg_temp.as_user(pg_temp.i('owner'), format('update public.businesses set booking_cancel_by = ''masters'' where id = %L', pg_temp.i('biz')));
    perform pg_temp.same('a browser cannot write it', (select booking_cancel_by from public.businesses where id = pg_temp.i('biz')), 'managers');
    perform pg_temp.same('the owner', pg_temp.setting('owner', 'masters'), '');
    perform pg_temp.same('the buttons', pg_temp.may(b, 'master') || pg_temp.may(b, 'coowner'), 'CC');
    perform pg_temp.same('no reason', pg_temp.cancel_by(b, 'master', null), 'BOOKING_REASON_INVALID');
    foreach v_who in array array['master2', 'other', 'client', 'stranger'] loop
        perform pg_temp.same('still not ' || v_who, pg_temp.cancel_by(b, v_who, 'mistake'), 'BOOKING_FORBIDDEN');
    end loop;
    perform pg_temp.same('a master cancels', pg_temp.cancel_by(b, 'master', 'other', 'Отключили воду'), '');
    perform pg_temp.same('a repeat', pg_temp.cancel_by(b, 'master', 'mistake'), '');
    perform pg_temp.same('the history', pg_temp.ev(b), 'cancelled/master/cabinet/other/Отключили воду');
    perform pg_temp.same('the same message', pg_temp.mail(b, 'cancel'), 'pending');
    perform pg_temp.same('a started visit', pg_temp.cancel_by(pg_temp.book(-4), 'master', 'mistake'), 'CANCEL_REQUEST_NOT_POSSIBLE');
    perform pg_temp.same('a queue ticket', pg_temp.cancel_by(pg_temp.book(null, null, 'confirmed', 'walk_in'), 'master', 'mistake'), 'CANCEL_REQUEST_NOT_POSSIBLE');
    b := pg_temp.book();
    update public.staff set is_active = false where id = pg_temp.i('staff');
    perform pg_temp.same('a dismissed master', pg_temp.cancel_by(b, 'master', 'mistake'), 'BOOKING_FORBIDDEN');
    update public.staff set is_active = true where id = pg_temp.i('staff');
    -- Turned off again: an open request made before is settled as usual.
    perform pg_temp.same('back', pg_temp.setting('owner', 'managers'), '');
    perform pg_temp.same('a master after it', pg_temp.cancel_by(pg_temp.book(), 'master', 'mistake'), 'BOOKING_FORBIDDEN');
end $$;

-- The history names who closed the shift.
do $$
declare b uuid; sh public.staff_shifts; snap jsonb; v_today date := (now() at time zone 'Asia/Bishkek')::date; r record;
begin
    for r in select * from (values ('staff', 'coowner', 'attended/owner/shift/-/-'), ('staff2', 'master2', 'attended/master/shift/-/-')) x(card, actor, want) loop
        delete from public.bookings where staff_id = pg_temp.i(r.card);
        b := gen_random_uuid();
        insert into public.bookings (id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name, client_phone)
        values (b, pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('service'), pg_temp.i(r.card), v_today::timestamp at time zone 'Asia/Bishkek',
                (v_today::timestamp at time zone 'Asia/Bishkek') + interval '30 minutes', 'confirmed', 'Проверка', '+996555000111');
        perform pg_temp.same('shift of ' || r.card, pg_temp.as_user(null, format('select public.save_staff_shift_command(%L, %L, %L, %L, %L, true)', pg_temp.i(r.card), pg_temp.i('biz'), v_today,
            json_build_array(json_build_object('bookingId', b, 'clientName', 'Проверка', 'serviceName', 'Стрижка', 'serviceAmount', 500, 'consumablesAmount', 0)), pg_temp.i('coowner'))), '');
        select * into sh from public.staff_shifts where staff_id = pg_temp.i(r.card) and shift_date = v_today;
        snap := public.read_staff_shift_close_snapshot(pg_temp.i('biz'), pg_temp.i(r.card), sh.id);
        perform pg_temp.same('close of ' || r.card, pg_temp.as_user(null, format('select public.close_staff_shift_command(%L, %L, %s, %L, %L)', sh.id, pg_temp.i(r.actor), sh.ledger_revision, snap -> 'staff',
            json_build_object('totalAmount', 500, 'totalConsumables', 0, 'normalizedPercentMaster', 60, 'normalizedPercentSalon', 40, 'finalMasterShare', 300, 'finalSalonShare', 200,
                'hoursWorked', 1, 'hourlyRate', null, 'guaranteedAmount', 0, 'topupAmount', 0, 'closedAt', greatest(now(), sh.opened_at)))), '');
        perform pg_temp.same('who closed ' || r.card, pg_temp.ev(b), r.want);
        perform pg_temp.same('the author is not left for the next command', coalesce(current_setting('kezek.booking_actor', true), ''), '');
    end loop;
end $$;

-- Closed to browsers; the typed text goes with the client and with the master's account.
do $$
declare b uuid; c uuid; f text;
begin
    foreach f in array array['request_booking_cancel(uuid,uuid,text,text)', 'withdraw_booking_cancel_request(uuid,uuid)', 'decide_booking_cancel_request(uuid,uuid,uuid,text,text,text)',
        'cancel_booking_by_business(uuid,uuid,uuid,text,text)', 'booking_history(uuid,uuid)', 'booking_cancel_requests_open(uuid,uuid)', 'booking_cancel_request_notice(uuid)',
        'set_booking_cancel_by(uuid,uuid,text)', 'claim_booking_notification(uuid,integer)', 'close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb)'] loop
        perform pg_temp.same('closed to browsers: ' || f, (has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute'))::text, 'false');
    end loop;
    perform pg_temp.same('the table is closed', pg_temp.as_user(pg_temp.i('owner'), 'select 1 from public.booking_cancel_requests'), 'permission denied for table booking_cancel_requests');
    perform pg_temp.same('the service cannot write it', pg_temp.as_user(null, 'delete from public.booking_cancel_requests'), 'permission denied for table booking_cancel_requests');

    b := pg_temp.book();
    perform pg_temp.ask(b, 'master', 'other', 'Личный текст');
    update public.bookings set client_name = 'Удалённый пользователь', client_phone = null where id = b;
    perform pg_temp.same('with the client', concat_ws(' ', pg_temp.ev(b), (select coalesce(reason_text, '-') from public.booking_cancel_requests where booking_id = b)), 'cancel_requested/master/cabinet/other/- -');

    c := pg_temp.book();
    perform pg_temp.ask(c, 'master', 'other', 'Личный текст');
    update public.staff set user_id = null where id = pg_temp.i('staff');
    delete from public.user_roles where user_id = pg_temp.i('master');
    insert into public.account_deletion_requests (user_id, status, requested_at, scheduled_for) values (pg_temp.i('master'), 'pending', now() - interval '31 days', now() - interval '1 day');
    delete from auth.users where id = pg_temp.i('master');
    perform pg_temp.same('with the master''s account', concat_ws(' ', pg_temp.ev(c), (select concat_ws('/', status, coalesce(reason_text, '-'), requested_by is null) from public.booking_cancel_requests where booking_id = c)),
        'cancel_requested/master/cabinet/other/- open/-/t');
    perform pg_temp.same('the managers still settle it', pg_temp.decide(c, 'coowner', 'accept', 'master_unavailable'), '');
end $$;
rollback;
