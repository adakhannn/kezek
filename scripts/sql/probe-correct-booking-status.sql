-- Probe of 20261231660000_correct_booking_status: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (one synthetic business,
-- its people, visits and shifts), always rolled back at the end; it locks no existing row and sends nothing (the queued messages
-- go with the rollback). Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-correct-booking-status.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '30s';
set local idle_in_transaction_session_timeout = '30s';

-- «ok <answer>», or the refusal; a refused call leaves nothing.
create function pg_temp.said(p_sql text) returns text language plpgsql as $$
declare v text;
begin
    execute p_sql into v;
    return 'ok ' || coalesce(v, '');
exception when others then return sqlerrm;
end;
$$;
-- Everything a correction could touch, to the last column.
create function pg_temp.everything(p_biz uuid) returns text language sql as $$
    select md5(jsonb_build_object(
        'bookings', (select jsonb_agg(to_jsonb(b) order by b.id) from public.bookings b where b.biz_id = p_biz),
        'shifts', (select jsonb_agg(to_jsonb(s) order by s.id) from public.staff_shifts s where s.biz_id = p_biz),
        'lines', (select jsonb_agg(to_jsonb(i) order by i.id) from public.staff_shift_items i join public.staff_shifts s on s.id = i.shift_id where s.biz_id = p_biz),
        'sums', (select jsonb_agg(to_jsonb(a) order by a.id) from public.staff_shift_aggregates a where a.biz_id = p_biz),
        'packages', (select jsonb_agg(to_jsonb(c) order by c.id) from public.client_visit_packages c join public.visit_package_plans p on p.id = c.plan_id where p.biz_id = p_biz),
        'uses', (select jsonb_agg(to_jsonb(u) order by u.id) from public.client_visit_package_uses u join public.bookings b on b.id = u.booking_id where b.biz_id = p_biz),
        'promotions', (select jsonb_agg(to_jsonb(u) order by u.id) from public.client_promotion_usage u where u.biz_id = p_biz),
        'undone', (select jsonb_agg(to_jsonb(r) order by r.id) from public.promotion_use_reverts r where r.biz_id = p_biz),
        'events', (select jsonb_agg(to_jsonb(e) order by e.id) from public.booking_events e where e.biz_id = p_biz),
        'queue', (select jsonb_agg(to_jsonb(q) order by q.id) from public.walk_in_queue_entries q where q.biz_id = p_biz),
        'log', (select count(*) from public.staff_finance_operation_logs l where l.biz_id = p_biz),
        'messages', (select count(*) from public.booking_notification_outbox o join public.bookings b on b.id = o.booking_id where b.biz_id = p_biz))::text);
$$;
-- turnover | materials | discount | tips | master | salon | hourly minimum | addition to it
create function pg_temp.money(p_shift uuid) returns text language sql as $$
    select concat_ws('|', trunc(total_amount), trunc(consumables_amount), trunc(discount_amount), trunc(tips_amount), trunc(master_share), trunc(salon_share),
        trunc(guaranteed_amount), trunc(topup_amount)) from public.staff_shifts where id = p_shift;
$$;
create function pg_temp.correct(p_booking uuid, p_biz uuid, p_actor uuid, p_attended boolean, p_apply boolean, p_amount numeric default null, p_method text default null, p_revision bigint default null)
returns text language sql as $$
    select pg_temp.said(format('select public.correct_booking_status_command(%L, %L, %L, %L, ''Probe reason'', %L, %L, %L, %L)::text',
        p_booking, p_biz, p_actor, p_attended, p_apply, p_amount, p_method, p_revision));
$$;
-- The line of a visit, but for its own number.
create function pg_temp.line(p_booking uuid) returns jsonb language sql as $$
    select to_jsonb(i) - 'id' from public.staff_shift_items i where i.booking_id = p_booking;
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_desk uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_stranger uuid := gen_random_uuid();
    v_with_package uuid := gen_random_uuid(); v_newcomer uuid := gen_random_uuid(); v_newcomer2 uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_other_biz uuid := gen_random_uuid();
    v_closed_staff uuid := gen_random_uuid(); v_open_staff uuid := gen_random_uuid(); v_free_staff uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_plan uuid := gen_random_uuid(); v_package uuid := gen_random_uuid(); v_second_package uuid := gen_random_uuid(); v_promo uuid := gen_random_uuid();
    v_shift uuid := gen_random_uuid(); v_open_shift uuid := gen_random_uuid();
    v_guest uuid := gen_random_uuid(); v_pack uuid := gen_random_uuid(); v_first uuid := gen_random_uuid(); v_gone uuid := gen_random_uuid();
    v_opened uuid := gen_random_uuid(); v_free uuid := gen_random_uuid(); v_waiting uuid := gen_random_uuid(); v_cancelled uuid := gen_random_uuid(); v_taker uuid := gen_random_uuid(); v_missed uuid := gen_random_uuid();
    v_day date; v_at timestamptz; v_until timestamptz; v_before text; v_text text; v_case record; v_json jsonb; v_seen jsonb; v_line jsonb; v_row record;
    v_call text := 'public.correct_booking_status_command(uuid,uuid,uuid,boolean,text,boolean,numeric,text,bigint)';
begin
    if has_function_privilege('anon', v_call, 'execute') or has_function_privilege('authenticated', v_call, 'execute') or not has_function_privilege('service_role', v_call, 'execute')
       or has_function_privilege('authenticated', 'private.booking_correction_until(uuid)', 'execute')
       or has_function_privilege('authenticated', 'private.booking_correctable_until(public.bookings)', 'execute')
       or has_function_privilege('authenticated', 'public.booking_history(uuid,uuid)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;

    foreach v_user in array array[v_owner, v_coowner, v_desk, v_master, v_stranger, v_with_package, v_newcomer, v_newcomer2] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.profiles(id, full_name) values (v_newcomer, 'Probe Newcomer') on conflict (id) do update set full_name = excluded.full_name;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz) values
        (v_biz, v_owner, 'Probe correction', 'probe-' || left(v_biz::text, 13), true, 'Asia/Bishkek'),
        (v_other_biz, v_stranger, 'Probe other', 'probe-' || left(v_other_biz::text, 13), true, 'Asia/Bishkek');
    delete from public.business_sections where biz_id = v_biz;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true);
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, r.id from public.roles r where r.key = 'owner';
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_desk);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active, percent_master, percent_salon, hourly_rate) values
        (v_closed_staff, v_biz, v_branch, 'Probe Closed', v_master, true, 60, 40, 100), (v_open_staff, v_biz, v_branch, 'Probe Open', null, true, 60, 40, null),
        (v_free_staff, v_biz, v_branch, 'Probe Free', null, true, 60, 40, null);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (v_cut, v_biz, v_branch, 'Стрижка', 60, 1000, 1000, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_closed_staff, true), (v_cut, v_open_staff, true), (v_cut, v_free_staff, true) on conflict do nothing;
    insert into public.branch_promotions(id, biz_id, branch_id, promotion_type, params, title_ru, title_ky) values
        (v_promo, v_biz, v_branch, 'first_visit_discount', '{"discount_percent": 20}', 'Первый визит', 'Биринчи келүү');
    insert into public.visit_package_plans(id, biz_id, name_ru, visit_count, validity_days, discount_type, discount_value, service_id, price)
        values (v_plan, v_biz, 'Пять стрижек', 5, 60, 'percent', 0, v_cut, 5000);
    insert into public.client_visit_packages(id, client_id, plan_id, remaining_visits, visits_total, valid_until, purchased_at, sale_price, payment_method, discount_type, discount_value, kind, plan_name_ru)
        values (v_package, v_with_package, v_plan, 5, 5, current_date + 30, now() - interval '10 days', 5000, 'cash', 'percent', 0, 'prepaid', 'Пять стрижек');

    -- Yesterday: one master closed the shift, another did not, the third had none.
    v_day := (now() at time zone 'Asia/Bishkek')::date - 1;
    v_at := (v_day + time '10:00') at time zone 'Asia/Bishkek';
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from)
        select v_biz, s, v_branch, v_day - 7 from unnest(array[v_closed_staff, v_open_staff, v_free_staff]) s;
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name, client_phone) values
        (v_guest, v_biz, v_branch, v_cut, v_closed_staff, v_at, v_at + interval '1 hour', 'confirmed', null, 'Probe Guest', '+996555000151'),
        (v_pack, v_biz, v_branch, v_cut, v_closed_staff, v_at + interval '1 hour', v_at + interval '2 hours', 'confirmed', v_with_package, 'Probe Package', '+996555000152'),
        (v_first, v_biz, v_branch, v_cut, v_closed_staff, v_at + interval '2 hours', v_at + interval '3 hours', 'confirmed', v_newcomer, null, '+996555000153'),
        (v_gone, v_biz, v_branch, v_cut, v_closed_staff, v_at + interval '3 hours', v_at + interval '4 hours', 'confirmed', null, 'Probe Gone', '+996555000154'),
        (v_opened, v_biz, v_branch, v_cut, v_open_staff, v_at, v_at + interval '1 hour', 'confirmed', null, 'Probe Opened', '+996555000155'),
        (v_missed, v_biz, v_branch, v_cut, v_open_staff, v_at + interval '1 hour', v_at + interval '2 hours', 'confirmed', null, 'Probe Missed', '+996555000159'),
        (v_free, v_biz, v_branch, v_cut, v_free_staff, v_at, v_at + interval '1 hour', 'confirmed', v_newcomer2, 'Probe Free', '+996555000156'),
        (v_waiting, v_biz, v_branch, v_cut, v_free_staff, v_at + interval '1 hour', v_at + interval '2 hours', 'confirmed', null, 'Probe Waiting', '+996555000157'),
        (v_cancelled, v_biz, v_branch, v_cut, v_free_staff, v_at + interval '2 hours', v_at + interval '3 hours', 'cancelled', null, 'Probe Cancelled', '+996555000158');
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into public.staff_shifts(id, staff_id, biz_id, branch_id, shift_date, status, opened_at) values
        (v_shift, v_closed_staff, v_biz, v_branch, v_day, 'open', v_at - interval '1 hour'), (v_open_shift, v_open_staff, v_biz, v_branch, v_day, 'open', v_at - interval '1 hour');
    perform public.mark_booking_attendance_command(v_gone, v_biz, v_owner, false);
    perform public.mark_booking_attendance_command(v_opened, v_biz, v_owner, true);
    perform public.mark_booking_attendance_command(v_missed, v_biz, v_owner, false);
    perform public.mark_booking_attendance_command(v_free, v_biz, v_desk, false);
    perform public.save_staff_shift_command(v_closed_staff, v_biz, v_day, jsonb_build_array(
        jsonb_build_object('clientId', gen_random_uuid(), 'bookingId', v_guest, 'clientName', 'Probe Guest', 'serviceName', 'Стрижка', 'serviceAmount', 1000, 'consumablesAmount', 50, 'tipAmount', 100, 'paymentMethod', 'cash'),
        jsonb_build_object('clientId', gen_random_uuid(), 'bookingId', v_pack, 'clientName', 'Probe Package', 'serviceName', 'Стрижка', 'serviceAmount', 1000, 'paymentMethod', 'cash'),
        jsonb_build_object('clientId', gen_random_uuid(), 'bookingId', v_first, 'clientName', 'Probe Newcomer', 'serviceName', 'Стрижка', 'serviceAmount', 1000, 'paymentMethod', 'card')), v_owner, false, (select ledger_revision from public.staff_shifts where id = v_shift), v_shift);
    perform public.save_staff_shift_command(v_open_staff, v_biz, v_day, jsonb_build_array(
        jsonb_build_object('clientId', gen_random_uuid(), 'bookingId', v_opened, 'clientName', 'Probe Opened', 'serviceName', 'Стрижка', 'serviceAmount', 700, 'tipAmount', 20, 'paymentMethod', 'cash'),
        jsonb_build_object('clientId', gen_random_uuid(), 'clientName', 'Probe Walk-in', 'serviceName', 'Стрижка', 'serviceAmount', 300, 'paymentMethod', 'cash')), v_owner, false, (select ledger_revision from public.staff_shifts where id = v_open_shift), v_open_shift);
    select * into v_row from public.staff_shifts where id = v_shift;
    perform public.close_staff_shift_command(v_shift, v_owner, v_row.ledger_revision, '{"percent_master":60,"percent_salon":40,"hourly_rate":100}'::jsonb,
        jsonb_build_object('totalAmount', 2800, 'totalConsumables', 50, 'totalDiscount', 200, 'hoursWorked', 8, 'closedAt', v_at + interval '7 hours'));
    if pg_temp.money(v_shift) is distinct from '2800|50|200|100|1800|1050|800|0' or (select remaining_visits from public.client_visit_packages where id = v_package) is distinct from 4
       or (select string_agg(status::text, ',' order by start_at) from public.bookings where staff_id = v_closed_staff) is distinct from 'paid,paid,paid,no_show' then
        raise exception 'PROBE: the closed shift is not the expected one: %', pg_temp.money(v_shift);
    end if;

    -- Who sees what: the owner may correct, the administrator and the master read until when.
    for v_case in select * from (values (v_owner, true), (v_coowner, true), (v_desk, false), (v_master, false)) c(who, allowed) loop
        v_json := public.booking_history(v_guest, v_case.who) -> 'correction';
        if v_json ->> 'to' is distinct from 'no_show' or (v_json ->> 'allowed')::boolean is distinct from v_case.allowed
           or (v_json ->> 'until')::timestamptz not between now() + interval '23 hours 59 minutes' and now() + interval '24 hours 1 minute' then
            raise exception 'PROBE: the history answers %', v_json;
        end if;
    end loop;
    v_until := (v_json ->> 'until')::timestamptz;
    if public.booking_history(v_gone, v_owner) -> 'correction' ->> 'to' is distinct from 'paid' or public.booking_history(v_waiting, v_owner) -> 'correction' is distinct from 'null'::jsonb
       or public.booking_history(v_cancelled, v_owner) -> 'correction' is distinct from 'null'::jsonb then raise exception 'PROBE: what may be corrected differs'; end if;
    select jsonb_object_agg(r ->> 'id', r -> 'correctable_until') into v_json from jsonb_array_elements(public.dashboard_bookings_page(v_biz, 'any') -> 'rows') r;
    if (v_json ->> v_guest::text)::timestamptz is distinct from v_until or v_json -> (v_gone::text) = 'null'::jsonb or v_json -> (v_waiting::text) is distinct from 'null'::jsonb or v_json -> (v_cancelled::text) is distinct from 'null'::jsonb then
        raise exception 'PROBE: the list answers %', v_json;
    end if;

    -- A preview, a refusal: not one column changes.
    v_before := pg_temp.everything(v_biz);
    for v_case in select * from (values
        ('an administrator', v_guest, v_biz, v_desk, 'BOOKING_FORBIDDEN'), ('the master', v_guest, v_biz, v_master, 'BOOKING_FORBIDDEN'), ('nobody', v_guest, v_biz, null::uuid, 'BOOKING_FORBIDDEN'),
        ('an owner of another business', v_guest, v_biz, v_stranger, 'BOOKING_FORBIDDEN'), ('the same through their own', v_guest, v_other_biz, v_stranger, 'BOOKING_FORBIDDEN'),
        ('a visit nobody finished', v_waiting, v_biz, v_owner, 'CORRECTION_NOT_FINISHED'), ('a cancelled booking', v_cancelled, v_biz, v_owner, 'CORRECTION_NOT_FINISHED'),
        ('no booking', gen_random_uuid(), v_biz, v_owner, 'BOOKING_NOT_FOUND'), ('without the shift one saw', v_guest, v_biz, v_owner, 'SHIFT_STALE')) c(who, booking, biz, actor, refusal) loop
        v_text := pg_temp.correct(v_case.booking, v_case.biz, v_case.actor, false, true);
        if v_text is distinct from v_case.refusal then raise exception 'PROBE: % got %', v_case.who, v_text; end if;
    end loop;
    select ledger_revision into v_row from public.staff_shifts where id = v_shift;
    if pg_temp.correct(v_guest, v_biz, v_owner, false, true, null, null, v_row.ledger_revision - 1) is distinct from 'SHIFT_STALE'
       or pg_temp.correct(v_gone, v_biz, v_owner, true, true, null, null, v_row.ledger_revision) is distinct from 'CORRECTION_AMOUNT_REQUIRED'
       or pg_temp.correct(v_gone, v_biz, v_owner, true, true, -1, 'cash', v_row.ledger_revision) is distinct from 'CORRECTION_AMOUNT_INVALID'
       or pg_temp.correct(v_gone, v_biz, v_owner, true, true, 'NaN', 'cash', v_row.ledger_revision) is distinct from 'CORRECTION_AMOUNT_INVALID'
       or pg_temp.correct(v_gone, v_biz, v_owner, true, true, 500, 'package', v_row.ledger_revision) is distinct from 'CORRECTION_AMOUNT_INVALID'
       or pg_temp.said(format('select public.correct_booking_status_command(%L, %L, %L, false, '' '')::text', v_guest, v_biz, v_owner)) is distinct from 'CORRECTION_REASON_REQUIRED' then
        raise exception 'PROBE: a wrong call was taken';
    end if;
    foreach v_user in array array[v_guest, v_pack, v_first, v_gone, v_opened, v_free] loop
        v_text := pg_temp.correct(v_user, v_biz, v_owner, (select status::text = 'no_show' from public.bookings where id = v_user), false);
        if v_text not like 'ok %' then raise exception 'PROBE: a preview was refused: %', v_text; end if;
    end loop;
    if pg_temp.everything(v_biz) is distinct from v_before then raise exception 'PROBE: a preview or a refusal left something'; end if;

    -- A visit with money, tips and materials leaves the closed shift; the shift is counted by its own hours and terms.
    v_line := pg_temp.line(v_guest);
    v_seen := substr(pg_temp.correct(v_guest, v_biz, v_owner, false, false), 4)::jsonb;
    if v_seen #>> '{shift,before,total}' is distinct from '2800.00' or v_seen ->> 'money' is distinct from 'moved' or v_seen #>> '{shift,status}' is distinct from 'closed' or v_seen #>> '{line,tips}' is distinct from '100.00' or v_seen -> 'sum' is distinct from 'null'::jsonb
       or v_seen -> 'benefit' is distinct from 'null'::jsonb or (v_seen ->> 'applied')::boolean or (v_seen ->> 'until')::timestamptz is distinct from v_until then raise exception 'PROBE: the preview says %', v_seen; end if;
    v_json := substr(pg_temp.correct(v_guest, v_biz, v_owner, false, true, null, null, (v_seen #>> '{shift,revision}')::bigint), 4)::jsonb;
    if not (v_json ->> 'applied')::boolean or v_json - 'applied' is distinct from v_seen - 'applied' then raise exception 'PROBE: the preview promised % and got %', v_seen, v_json; end if;
    if pg_temp.money(v_shift) is distinct from '1800|0|200|0|1200|600|800|0' or (select status::text from public.bookings where id = v_guest) is distinct from 'no_show'
       or exists (select 1 from public.staff_shift_items where booking_id = v_guest)
       or exists (select 1 from public.staff_shift_aggregates where staff_id = v_closed_staff and (total_master is distinct from 1200 or total_salon is distinct from 600 or total_amount is distinct from 1800)) then
        raise exception 'PROBE: after «Не пришёл» the shift says %', pg_temp.money(v_shift);
    end if;
    if coalesce(current_setting('kezek.status_correction', true), '') || coalesce(current_setting('kezek.booking_actor', true), '') || coalesce(current_setting('kezek.promotion_base', true), '') is distinct from '' then
        raise exception 'PROBE: a flag stayed on';
    end if;
    v_json := public.booking_history(v_guest, v_desk);
    if (select jsonb_agg(jsonb_build_array(e ->> 'kind', e -> 'correction', e ->> 'actor_role')) from jsonb_array_elements(v_json -> 'events') e)
        is distinct from '[["attended", false, "owner"], ["no_show", true, "owner"]]'::jsonb or (v_json -> 'correction' ->> 'until')::timestamptz is distinct from v_until then
        raise exception 'PROBE: the history tells %', v_json;
    end if;
    -- The answer to a repeated request, without money moving twice.
    v_before := pg_temp.everything(v_biz);
    v_json := substr(pg_temp.correct(v_guest, v_biz, v_owner, false, true), 4)::jsonb;
    if not (v_json ->> 'already')::boolean or pg_temp.everything(v_biz) is distinct from v_before then raise exception 'PROBE: a repeat answered %', v_json; end if;

    -- And back, by a co-owner: the visit returns as it was, its tips and materials too, and no sum is asked. The day does not start again.
    v_seen := substr(pg_temp.correct(v_guest, v_biz, v_coowner, true, false), 4)::jsonb;
    if v_seen -> 'sum' is distinct from 'null'::jsonb or not (v_seen #>> '{line,restored}')::boolean or v_seen #>> '{line,tips}' is distinct from '100.00' or v_seen #>> '{shift,after,total}' is distinct from '2800.00' then
        raise exception 'PROBE: the way back asks for something: %', v_seen;
    end if;
    if pg_temp.correct(v_guest, v_biz, v_coowner, true, true) is distinct from 'SHIFT_STALE' then raise exception 'PROBE: a line returned to a shift nobody saw'; end if;
    v_text := pg_temp.correct(v_guest, v_biz, v_coowner, true, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
    if v_text not like 'ok %' or pg_temp.money(v_shift) is distinct from '2800|50|200|100|1800|1050|800|0' or pg_temp.line(v_guest) is distinct from v_line
       or (public.booking_history(v_guest, v_owner) -> 'correction' ->> 'until')::timestamptz is distinct from v_until then
        raise exception 'PROBE: there and back is not the same: % %, % and %', v_text, pg_temp.money(v_shift), v_line, pg_temp.line(v_guest);
    end if;
    -- The kept line names nobody and is told to nobody.
    if (select count(*) filter (where shift_line is not null) || '/' || count(*) filter (where shift_line::text ~ 'client_name|Probe Guest') from public.booking_events where booking_id = v_guest) is distinct from '1/0'
       or public.booking_history(v_guest, v_owner)::text ~ 'shift_line|consumables' then raise exception 'PROBE: the kept line says too much'; end if;
    -- Out again and back at another price: the tips and the materials return all the same.
    perform pg_temp.correct(v_guest, v_biz, v_owner, false, true, null, null, (select ledger_revision from public.staff_shifts where id = v_shift));
    v_text := pg_temp.correct(v_guest, v_biz, v_owner, true, true, 900, 'card', (select ledger_revision from public.staff_shifts where id = v_shift));
    if v_text not like 'ok %' or pg_temp.money(v_shift) is distinct from '2700|50|200|100|1740|1010|800|0'
       or (select concat_ws('|', client_name, service_name, trunc(service_amount), payment_method, trunc(tip_amount), trunc(consumables_amount)) from public.staff_shift_items where booking_id = v_guest) is distinct from 'Probe Guest|Стрижка|900|card|100|50' then
        raise exception 'PROBE: after «Выполнено» the shift says %, %', pg_temp.money(v_shift), v_text;
    end if;

    -- A package visit goes back to the client and is debited again by the correction back, from the same package: not from one that ends sooner.
    v_line := pg_temp.line(v_pack);
    v_seen := substr(pg_temp.correct(v_pack, v_biz, v_owner, false, false), 4)::jsonb;
    if v_seen -> 'benefit' ->> 'kind' is distinct from 'package' or v_seen -> 'benefit' ->> 'name_ru' is distinct from 'Пять стрижек' then raise exception 'PROBE: the package is not named: %', v_seen; end if;
    perform pg_temp.correct(v_pack, v_biz, v_owner, false, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
    if pg_temp.money(v_shift) is distinct from '1700|50|200|100|1140|610|800|0' or (select remaining_visits from public.client_visit_packages where id = v_package) is distinct from 5
       or (select subscription_applied from public.bookings where id = v_pack) is not null
       or not (select status_correction and reverted_by = v_owner and revert_reason = 'Probe reason' from public.client_visit_package_uses where booking_id = v_pack) then
        raise exception 'PROBE: the package visit did not come back: %', pg_temp.money(v_shift);
    end if;
    insert into public.client_visit_packages(id, client_id, plan_id, remaining_visits, visits_total, valid_until, purchased_at, sale_price, payment_method, discount_type, discount_value, kind, plan_name_ru)
        values (v_second_package, v_with_package, v_plan, 5, 5, current_date + 5, now() - interval '20 days', 5000, 'cash', 'percent', 0, 'prepaid', 'Пять стрижек');
    v_seen := substr(pg_temp.correct(v_pack, v_biz, v_owner, true, false), 4)::jsonb;
    -- A free visit still uses the prepaid package.
    if substr(pg_temp.correct(v_pack, v_biz, v_owner, true, false, 0, 'cash'), 4)::jsonb #>> '{benefit,kind}' is distinct from 'package' then raise exception 'PROBE: a sum of nothing hid the package'; end if;
    v_text := pg_temp.correct(v_pack, v_biz, v_owner, true, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
    if v_text not like 'ok %' or pg_temp.money(v_shift) is distinct from '2700|50|200|100|1740|1010|800|0' or pg_temp.line(v_pack) is distinct from v_line or v_line ->> 'payment_method' is distinct from 'package' or v_seen -> 'benefit' ->> 'kind' is distinct from 'package'
       or (select string_agg(remaining_visits::text, ',' order by purchased_at desc) from public.client_visit_packages where id in (v_package, v_second_package)) is distinct from '4,5' then
        raise exception 'PROBE: the package visit was not debited again: % %', pg_temp.money(v_shift), v_text;
    end if;

    -- A promotion is undone and applies again.
    v_line := pg_temp.line(v_first);
    v_seen := substr(pg_temp.correct(v_first, v_biz, v_owner, false, false), 4)::jsonb;
    if v_seen -> 'benefit' is distinct from '{"kind": "promotion", "name_ru": "Первый визит", "name_ky": "Биринчи келүү", "name_en": null}'::jsonb then raise exception 'PROBE: the promotion is not named: %', v_seen; end if;
    perform pg_temp.correct(v_first, v_biz, v_owner, false, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
    if pg_temp.money(v_shift) is distinct from '1900|50|0|100|1140|810|800|0' or exists (select 1 from public.client_promotion_usage where booking_id = v_first)
       or not exists (select 1 from public.promotion_use_reverts where booking_id = v_first and reverted_by = v_owner) then raise exception 'PROBE: the promotion stayed: %', pg_temp.money(v_shift); end if;
    v_seen := substr(pg_temp.correct(v_first, v_biz, v_owner, true, false), 4)::jsonb;
    if v_seen -> 'sum' is distinct from 'null'::jsonb or v_seen #>> '{benefit,kind}' is distinct from 'promotion' then raise exception 'PROBE: the promotion asks for a sum: %', v_seen; end if;
    begin
        -- A sum given is the price before the promotion. A free visit does not use it.
        perform pg_temp.correct(v_first, v_biz, v_owner, true, true, 500, 'card', (v_seen #>> '{shift,revision}')::bigint);
        v_text := pg_temp.money(v_shift) || '/' || (select concat_ws('|', client_name, trunc(service_amount), trunc(discount_amount), trunc(benefit_base)) from public.staff_shift_items where booking_id = v_first);
        raise exception 'PROBE_BACK';
    exception when raise_exception then if sqlerrm <> 'PROBE_BACK' then raise; end if;
    end;
    if v_text is distinct from '2300|50|100|100|1440|910|800|0/Probe Newcomer|400|100|500' then raise exception 'PROBE: a promotion on another price says %', v_text; end if;
    v_json := substr(pg_temp.correct(v_first, v_biz, v_owner, true, false, 0, 'cash'), 4)::jsonb;
    if v_json #>> '{line,amount}' is distinct from '0.00' or v_json -> 'benefit' is distinct from 'null'::jsonb or v_json #>> '{shift,after,total}' is distinct from '1900.00' then raise exception 'PROBE: a free visit is priced: %', v_json; end if;
    begin
        -- The dates of the promotion changed meanwhile and leave this day out: the visit is not what it was, so the price is asked,
        -- the one before the promotion offered. (Switched off after the visit it would still be the client's.)
        update public.branch_promotions set valid_to = v_day - 1 where id = v_promo;
        v_json := substr(pg_temp.correct(v_first, v_biz, v_owner, true, false), 4)::jsonb;
        v_text := pg_temp.correct(v_first, v_biz, v_owner, true, true, null, null, (v_seen #>> '{shift,revision}')::bigint)
            || '/' || left(pg_temp.correct(v_first, v_biz, v_owner, true, true, 1000, 'card', (v_seen #>> '{shift,revision}')::bigint), 2) || '/' || pg_temp.money(v_shift);
        raise exception 'PROBE_BACK';
    exception when raise_exception then if sqlerrm <> 'PROBE_BACK' then raise; end if;
    end;
    if v_json -> 'sum' is distinct from '{"base": 1000}'::jsonb or (v_json #>> '{line,restored}')::boolean or v_json #>> '{line,payment_method}' is distinct from 'card' or v_json -> 'benefit' is distinct from 'null'::jsonb
       or v_text is distinct from 'CORRECTION_AMOUNT_REQUIRED/ok/2900|50|0|100|1740|1210|800|0' then raise exception 'PROBE: without the promotion % and %', v_json, v_text; end if;
    perform pg_temp.correct(v_first, v_biz, v_owner, true, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
    if pg_temp.money(v_shift) is distinct from '2700|50|200|100|1740|1010|800|0' or pg_temp.line(v_first) is distinct from v_line or v_line ->> 'discount_amount' is distinct from '200.00' then
        raise exception 'PROBE: the promotion did not come back: %', pg_temp.money(v_shift);
    end if;

    -- «Не пришёл» before the close becomes «Выполнено», a visit of the live queue too; outside the hours of today's schedule as well.
    update public.bookings set source = 'walk_in' where id = v_gone;
    insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, origin, created_by, status, closed_at, close_reason, request_id)
        values (v_biz, v_branch, v_closed_staff, v_gone, v_day, 'staff', v_owner, 'skipped', now(), 'no_show', gen_random_uuid());
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_closed_staff, v_biz, v_branch, 'week', v_day - 7, jsonb_object_agg(d::text, '{"intervals": [{"start":"08:00","end":"09:00"}], "breaks": []}'::jsonb), 1, private.day_off_system_actor() from generate_series(1, 7) d;
    if pg_temp.said(format('update public.bookings set status = ''paid'' where id = %L returning 1', v_gone)) is distinct from 'SCHEDULE_OUTSIDE_WORKING_HOURS' then raise exception 'PROBE: the schedule check is off without a correction'; end if;
    v_seen := substr(pg_temp.correct(v_gone, v_biz, v_owner, true, false), 4)::jsonb;
    if v_seen -> 'sum' is distinct from '{"base": 1000}'::jsonb or v_seen #>> '{shift,after,total}' is distinct from '3700.00' then raise exception 'PROBE: without a sum the price list is offered: %', v_seen; end if;
    begin
        -- Reopened while the window was open: the sum typed there has no place in an open shift and is not dropped in silence.
        update public.staff_shifts set status = 'open' where id = v_shift;
        v_text := pg_temp.correct(v_gone, v_biz, v_owner, true, true, 500, 'transfer', (v_seen #>> '{shift,revision}')::bigint)
            || '/' || (substr(pg_temp.correct(v_gone, v_biz, v_owner, true, false, 500), 4)::jsonb ->> 'money');
        -- And closed again: the window that saw it open asked for no sum.
        select ledger_revision into v_row from public.staff_shifts where id = v_shift;
        update public.staff_shifts set status = 'closed' where id = v_shift;
        v_text := v_text || '/' || pg_temp.correct(v_gone, v_biz, v_owner, true, true, null, null, v_row.ledger_revision);
        raise exception 'PROBE_BACK';
    exception when raise_exception then if sqlerrm <> 'PROBE_BACK' then raise; end if;
    end;
    if v_text is distinct from 'SHIFT_STALE/to_enter/SHIFT_STALE' then raise exception 'PROBE: a shift reopened or closed meanwhile answers %', v_text; end if;
    v_text := pg_temp.correct(v_gone, v_biz, v_owner, true, true, 500, 'transfer', (v_seen #>> '{shift,revision}')::bigint);
    if v_text not like 'ok %' or pg_temp.money(v_shift) is distinct from '3200|50|200|100|2040|1210|800|0'
       or (select status || coalesce(close_reason, '-') from public.walk_in_queue_entries where booking_id = v_gone) is distinct from 'done-' then raise exception 'PROBE: a visit that was missed is not paid: % %', v_text, pg_temp.money(v_shift); end if;

    -- An empty shift falls to the hourly minimum, which the salon adds.
    v_before := pg_temp.said('select 1');
    begin
        foreach v_user in array array[v_guest, v_pack, v_first, v_gone] loop
            v_seen := substr(pg_temp.correct(v_user, v_biz, v_owner, false, false), 4)::jsonb;
            perform pg_temp.correct(v_user, v_biz, v_owner, false, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
        end loop;
        v_text := pg_temp.money(v_shift);
        raise exception 'PROBE_BACK';
    exception when raise_exception then if sqlerrm <> 'PROBE_BACK' then raise; end if;
    end;
    if v_text is distinct from '0|0|0|0|800|-800|800|800' then raise exception 'PROBE: an empty shift says %', v_text; end if;

    -- The time went to somebody else. A visit of the live queue took place all the same (over their booking, off the calendar), an
    -- ordinary booking stays «Не пришёл».
    v_seen := substr(pg_temp.correct(v_gone, v_biz, v_owner, false, false), 4)::jsonb;
    perform pg_temp.correct(v_gone, v_biz, v_owner, false, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
    delete from public.staff_schedule_versions where staff_id = v_closed_staff;
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name) values
        (v_taker, v_biz, v_branch, v_cut, v_closed_staff, v_at + interval '3 hours 30 minutes', v_at + interval '4 hours 30 minutes', 'confirmed', 'Probe Taker');
    begin
        perform pg_temp.correct(v_gone, v_biz, v_owner, true, true, 500, 'cash', (select ledger_revision from public.staff_shifts where id = v_shift));
        select string_agg(b.status || '/' || b.off_calendar, ', ' order by b.id = v_taker) into v_text from public.bookings b where b.id in (v_gone, v_taker);
        raise exception 'PROBE_BACK';
    exception when raise_exception then if sqlerrm <> 'PROBE_BACK' then raise; end if;
    end;
    if v_text is distinct from 'paid/true, confirmed/false' then raise exception 'PROBE: a visit of the queue in a taken time says %', v_text; end if;
    update public.bookings set source = 'web' where id = v_gone;
    v_before := pg_temp.everything(v_biz);
    if pg_temp.correct(v_gone, v_biz, v_owner, true, false) is distinct from 'CORRECTION_TIME_TAKEN' or pg_temp.correct(v_gone, v_biz, v_owner, true, true, 500, 'cash', (select ledger_revision from public.staff_shifts where id = v_shift)) is distinct from 'CORRECTION_TIME_TAKEN'
       or pg_temp.everything(v_biz) is distinct from v_before then raise exception 'PROBE: two visits at one time'; end if;
    delete from public.bookings where id = v_taker;

    -- A closed shift is still closed to every other write, the flag of another booking included.
    foreach v_text in array array['', v_gone::text] loop
        perform set_config('kezek.status_correction', v_text, true);
        if pg_temp.said(format('insert into public.staff_shift_items(shift_id, service_amount) values (%L, 10) returning 1', v_shift)) is distinct from 'SHIFT_CLOSED'
           or pg_temp.said(format('delete from public.staff_shift_items where booking_id = %L returning 1', v_guest)) is distinct from 'SHIFT_CLOSED'
           or pg_temp.said(format('update public.staff_shift_items set service_amount = 1 where booking_id = %L returning 1', v_guest)) is distinct from 'SHIFT_CLOSED' then raise exception 'PROBE: a closed shift takes a line'; end if;
    end loop;
    perform set_config('kezek.status_correction', '', true);

    -- An open shift: the line leaves with its tips, the other line stays; back again, it returns.
    v_line := pg_temp.line(v_opened);
    v_text := pg_temp.money(v_open_shift);
    v_seen := substr(pg_temp.correct(v_opened, v_biz, v_owner, false, false), 4)::jsonb;
    perform pg_temp.correct(v_opened, v_biz, v_owner, false, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
    if (select concat_ws('|', trunc(total_amount), trunc(tips_amount), trunc(master_share), trunc(salon_share)) from public.staff_shifts where id = v_open_shift) is distinct from '300|0|180|120' then raise exception 'PROBE: the open shift kept the visit'; end if;
    v_seen := substr(pg_temp.correct(v_opened, v_biz, v_owner, true, false), 4)::jsonb;
    perform pg_temp.correct(v_opened, v_biz, v_owner, true, true, null, null, (v_seen #>> '{shift,revision}')::bigint);
    if v_seen ->> 'money' is distinct from 'moved' or v_seen -> 'sum' is distinct from 'null'::jsonb or v_seen #>> '{shift,status}' is distinct from 'open' or pg_temp.money(v_open_shift) is distinct from v_text or pg_temp.line(v_opened) is distinct from v_line then
        raise exception 'PROBE: the open shift did not get the visit back: % %', v_seen, pg_temp.money(v_open_shift);
    end if;
    -- A visit marked «Не пришёл» at once was never in the shift: the way to «Выполнено» writes no money.
    v_json := substr(pg_temp.correct(v_missed, v_biz, v_owner, true, true), 4)::jsonb;
    if v_json ->> 'money' is distinct from 'to_enter' or v_json -> 'line' is distinct from 'null'::jsonb or v_json -> 'sum' is distinct from 'null'::jsonb or v_json #>> '{shift,status}' is distinct from 'open' or v_json #> '{shift,after}' is distinct from 'null'::jsonb
       or pg_temp.money(v_open_shift) is distinct from v_text or (select status::text from public.bookings where id = v_missed) is distinct from 'paid' then
        raise exception 'PROBE: the open shift answered %', v_json;
    end if;
    -- «Не пришёл», yet the visit was entered into the open shift by hand: its money is there already and stays as it is.
    perform pg_temp.correct(v_opened, v_biz, v_owner, false, true, null, null, (select ledger_revision from public.staff_shifts where id = v_open_shift));
    perform public.save_staff_shift_command(v_open_staff, v_biz, v_day, jsonb_build_array(
        jsonb_build_object('clientId', gen_random_uuid(), 'bookingId', v_opened, 'clientName', 'Probe Opened', 'serviceName', 'Стрижка', 'serviceAmount', 700, 'paymentMethod', 'cash'),
        jsonb_build_object('clientId', gen_random_uuid(), 'clientName', 'Probe Walk-in', 'serviceName', 'Стрижка', 'serviceAmount', 300, 'paymentMethod', 'cash')), v_owner, false, (select ledger_revision from public.staff_shifts where id = v_open_shift), v_open_shift);
    v_json := substr(pg_temp.correct(v_opened, v_biz, v_owner, true, true), 4)::jsonb;
    if v_json ->> 'money' is distinct from 'entered' or v_json -> 'line' is distinct from 'null'::jsonb or v_json #> '{shift,after}' is distinct from 'null'::jsonb
       or (select trunc(total_amount) from public.staff_shifts where id = v_open_shift) is distinct from 1000 or (select status::text from public.bookings where id = v_opened) is distinct from 'paid' then
        raise exception 'PROBE: a visit entered by hand answered %', v_json;
    end if;

    -- No shift that day: the status and what the client is due.
    v_json := substr(pg_temp.correct(v_free, v_biz, v_owner, true, true), 4)::jsonb;
    if v_json -> 'shift' is distinct from 'null'::jsonb or v_json ->> 'money' is distinct from 'none' or v_json #>> '{benefit,kind}' is distinct from 'promotion' or (select promotion_applied ->> 'final_amount' from public.bookings where id = v_free) is distinct from '800.00' then raise exception 'PROBE: without a shift %', v_json; end if;

    -- The client wrote about the visit: they were there.
    insert into public.reviews(booking_id, client_id, rating) values (v_free, v_newcomer2, 2);
    if pg_temp.correct(v_free, v_biz, v_owner, false, true) is distinct from 'CORRECTION_HAS_REVIEW' or public.booking_history(v_free, v_owner) -> 'correction' is distinct from 'null'::jsonb then raise exception 'PROBE: a bad review can be taken off'; end if;
    delete from public.reviews where booking_id = v_free;
    -- A day has passed since the first mark; the correction above does not count.
    update public.booking_events set created_at = created_at - interval '24 hours 1 minute' where booking_id = v_free and kind = 'no_show';
    if pg_temp.correct(v_free, v_biz, v_owner, false, true) is distinct from 'CORRECTION_TOO_LATE' or public.booking_history(v_free, v_owner) -> 'correction' is distinct from 'null'::jsonb then raise exception 'PROBE: a day later it is still open'; end if;

    -- «Финансы» off: the money of a closed shift stays, so does the status that depends on it.
    insert into public.business_sections(biz_id, section, is_on) values (v_biz, 'finance', false);
    v_before := pg_temp.everything(v_biz);
    if pg_temp.correct(v_guest, v_biz, v_owner, false, false) is distinct from 'SECTION_OFF' or pg_temp.everything(v_biz) is distinct from v_before then raise exception 'PROBE: money moved with «Финансы» off'; end if;
    if pg_temp.correct(v_gone, v_biz, v_owner, true, true, 500, 'cash') is distinct from 'SHIFT_STALE' then raise exception 'PROBE: a sum was dropped with «Финансы» off'; end if;
    v_json := substr(pg_temp.correct(v_gone, v_biz, v_owner, true, true), 4)::jsonb;
    if v_json -> 'sum' is distinct from 'null'::jsonb or v_json ->> 'money' is distinct from 'none' or (select status::text from public.bookings where id = v_gone) is distinct from 'paid' or exists (select 1 from public.staff_shift_items where booking_id = v_gone) then raise exception 'PROBE: with «Финансы» off %', v_json; end if;
    delete from public.business_sections where biz_id = v_biz;

    -- The money for this package was given back already.
    update public.client_visit_packages set cancelled_at = now(), cancelled_by = v_owner, cancel_reason = 'probe', refund_amount = 0, remaining_visits = 0 where id = v_package;
    if pg_temp.correct(v_pack, v_biz, v_owner, false, false) is distinct from 'PACKAGE_CANCELLED' then raise exception 'PROBE: a visit went back to a cancelled package'; end if;

    raise notice 'PROBE OK: the owner corrects a finished visit within a day; closed and open shifts, packages, promotions, sums, history; nobody else and nothing else';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: status correction; rolled back' else 'PROBE FAILED: see the error above' end as probe;
