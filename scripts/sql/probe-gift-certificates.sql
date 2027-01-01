-- Probe of 20261231930000_gift_certificates: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (one synthetic business,
-- its people, a visit, a shift and a certificate), always rolled back at the end; it locks no existing row and sends nothing.
-- What the synthetic fixture (scripts/test-gift-certificates-db.mjs) cannot show: a closed shift, «Не пришёл» and back, deletion and erasure.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-gift-certificates.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '30s';
set local idle_in_transaction_session_timeout = '30s';

create function pg_temp.said(p_sql text) returns text language plpgsql as $$
declare v text;
begin
    execute p_sql into v;
    return 'ok ' || coalesce(v, '');
exception when others then return sqlerrm;
end;
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_desk uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_shift uuid := gen_random_uuid(); v_visit uuid := gen_random_uuid(); v_item uuid; v_day date; v_at timestamptz;
    v_gift jsonb; v_json jsonb; v_row public.staff_shifts%rowtype; v_text text; v_money text; v_table text; v_fn text;
begin
    foreach v_table in array array['gift_certificates', 'gift_certificate_events'] loop
        if has_table_privilege('anon', 'public.' || v_table, 'select') or has_table_privilege('authenticated', 'public.' || v_table, 'select')
           or has_table_privilege('service_role', 'public.' || v_table, 'insert') or not (select relrowsecurity from pg_class where oid = ('public.' || v_table)::regclass) then
            raise exception 'PROBE: % is open', v_table;
        end if;
    end loop;
    for v_fn in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.proname ~ 'certificate' loop
        if has_function_privilege('anon', v_fn, 'execute') or has_function_privilege('authenticated', v_fn, 'execute') then raise exception 'PROBE: % is open', v_fn; end if;
    end loop;

    foreach v_user in array array[v_owner, v_master, v_desk] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz) values (v_biz, v_owner, 'Probe gift', 'probe-' || left(v_biz::text, 13), true, 'Asia/Bishkek');
    perform public.init_business_sections(v_biz);
    if private.business_section_on(v_biz, 'gift_certificates') then raise exception 'PROBE: a new business starts with the section on'; end if;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true);
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_desk);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active, percent_master, percent_salon) values (v_staff, v_biz, v_branch, 'Probe Master', v_master, true, 60, 40);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (v_cut, v_biz, v_branch, 'Стрижка', 60, 1000, 1000, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true) on conflict do nothing;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    v_text := format('select public.sell_gift_certificate(%L, %%L, 1500, ''cash'', null, ''Probe Guest'', null, %L)::text', v_biz, gen_random_uuid());
    if pg_temp.said(format(v_text, v_owner)) is distinct from 'SECTION_OFF' then raise exception 'PROBE: sold while the section is off'; end if;
    perform public.set_business_section(v_biz, 'gift_certificates', true, v_owner);
    if pg_temp.said(format(v_text, v_desk)) is distinct from 'FINANCE_FORBIDDEN' or pg_temp.said(format(v_text, v_master)) is distinct from 'FINANCE_FORBIDDEN' then raise exception 'PROBE: not the owner sold'; end if;
    v_gift := substr(pg_temp.said(format(v_text, v_owner)), 4)::jsonb -> 'certificate';
    -- The visit is yesterday's; so is the sale.
    update public.gift_certificates set sold_at = now() - interval '3 days' where id = (v_gift ->> 'id')::uuid;

    v_day := (now() at time zone 'Asia/Bishkek')::date - 1;
    v_at := (v_day + time '10:00') at time zone 'Asia/Bishkek';
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff, v_branch, v_day - 7);
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name, client_phone)
        values (v_visit, v_biz, v_branch, v_cut, v_staff, v_at, v_at + interval '1 hour', 'confirmed', 'Probe Guest', '+996555000161');
    insert into public.staff_shifts(id, staff_id, biz_id, branch_id, shift_date, status, opened_at) values (v_shift, v_staff, v_biz, v_branch, v_day, 'open', v_at - interval '1 hour');
    perform public.save_staff_shift_command(v_staff, v_biz, v_day, jsonb_build_array(jsonb_build_object('clientId', gen_random_uuid(), 'bookingId', v_visit, 'clientName', 'Probe Guest',
        'serviceName', 'Стрижка', 'serviceAmount', 1000, 'tipAmount', 100, 'paymentMethod', 'cash')), v_owner, false, (select ledger_revision from public.staff_shifts where id = v_shift), v_shift);
    select id into v_item from public.staff_shift_items where shift_id = v_shift;
    v_json := public.set_shift_line_certificate(v_biz, v_staff, v_master, v_item, v_gift ->> 'code', (select ledger_revision from public.staff_shifts where id = v_shift));
    if (v_json ->> 'certificateAmount')::numeric is distinct from 1000 or (v_json ->> 'left')::numeric is distinct from 500 then raise exception 'PROBE: taken off %', v_json; end if;

    select * into v_row from public.staff_shifts where id = v_shift;
    if (v_json ->> 'revision')::bigint is distinct from v_row.ledger_revision then raise exception 'PROBE: another revision'; end if;
    perform public.close_staff_shift_command(v_shift, v_owner, v_row.ledger_revision, '{"percent_master":60,"percent_salon":40,"hourly_rate":null}'::jsonb,
        jsonb_build_object('totalAmount', 1000, 'totalConsumables', 0, 'totalDiscount', 0, 'hoursWorked', 8, 'closedAt', v_at + interval '7 hours'));
    select concat_ws('|', trunc(total_amount), trunc(master_share), trunc(salon_share), trunc(tips_amount)) into v_money from public.staff_shifts where id = v_shift;
    if v_money is distinct from '1000|700|400|100' and v_money is distinct from '1000|600|400|100' then raise exception 'PROBE: the closed shift says %', v_money; end if;
    if pg_temp.said(format('select public.set_shift_line_certificate(%L, %L, %L, %L, null, %s)::text', v_biz, v_staff, v_master, v_item, v_row.ledger_revision + 1)) not in ('SHIFT_CLOSED', 'SHIFT_STALE') then
        raise exception 'PROBE: a closed shift was changed';
    end if;

    -- «Не пришёл»: the money is on the certificate again; and back: off it again, the line as it was.
    v_json := public.correct_booking_status_command(v_visit, v_biz, v_owner, false, 'Probe reason', false, null, null, null);
    v_json := public.correct_booking_status_command(v_visit, v_biz, v_owner, false, 'Probe reason', true, null, null, (v_json #>> '{shift,revision}')::bigint);
    if (public.read_gift_certificate(v_biz, v_owner, (v_gift ->> 'id')::uuid) ->> 'left')::numeric is distinct from 1500 then raise exception 'PROBE: the money did not return'; end if;
    if (select e.actor_id from public.gift_certificate_events e where e.certificate_id = (v_gift ->> 'id')::uuid order by e.at desc, e.id desc limit 1) is distinct from v_owner then raise exception 'PROBE: the journal does not know who corrected'; end if;
    -- Spent or expired meanwhile: the window says what the guest owes now.
    update public.gift_certificates set valid_until = v_day - 1 where id = (v_gift ->> 'id')::uuid;
    v_json := public.correct_booking_status_command(v_visit, v_biz, v_owner, true, 'Probe reason', false, null, null, null);
    if (v_json #>> '{line,certificate}')::numeric is distinct from 0 or (v_json #>> '{line,certificate_short}')::numeric is distinct from 1000 then raise exception 'PROBE: nothing is said about the lost part %', v_json -> 'line'; end if;
    update public.gift_certificates set valid_until = v_day + 300 where id = (v_gift ->> 'id')::uuid;
    v_json := public.correct_booking_status_command(v_visit, v_biz, v_owner, true, 'Probe reason', false, null, null, null);
    if (v_json #>> '{line,certificate}')::numeric is distinct from 1000 or (v_json #>> '{line,certificate_short}')::numeric is distinct from 0 then raise exception 'PROBE: the way back says %', v_json -> 'line'; end if;
    perform public.correct_booking_status_command(v_visit, v_biz, v_owner, true, 'Probe reason', true, null, null, (v_json #>> '{shift,revision}')::bigint);
    v_gift := public.read_gift_certificate(v_biz, v_owner, (v_gift ->> 'id')::uuid);
    if (v_gift ->> 'left')::numeric is distinct from 500 or jsonb_array_length(v_gift -> 'uses') is distinct from 1 then raise exception 'PROBE: after the way back %', v_gift; end if;
    if (select concat_ws('|', trunc(total_amount), trunc(master_share), trunc(salon_share), trunc(tips_amount)) from public.staff_shifts where id = v_shift) is distinct from v_money then raise exception 'PROBE: there and back is not the same'; end if;

    if (select (b ->> 'certificateAmount')::numeric from jsonb_array_elements(public.read_daily_cash_report(v_biz, v_owner, v_day) -> 'branches') b where (b ->> 'branchId')::uuid = v_branch) is distinct from 1000 then
        raise exception 'PROBE: the cash report does not know';
    end if;

    -- Cancelled, and a year later without names; the sums stay.
    v_gift := public.cancel_gift_certificate(v_biz, v_owner, (v_gift ->> 'id')::uuid, (v_gift ->> 'version')::integer, 'Probe refund', 500);
    update public.gift_certificates set cancelled_at = now() - interval '400 days', sold_at = now() - interval '401 days' where id = (v_gift ->> 'id')::uuid;
    perform public.forget_old_journals(365, 1000);
    if exists (select 1 from public.gift_certificates where id = (v_gift ->> 'id')::uuid and (recipient_name is not null or coalesce(cancel_reason, '') <> '' or refund_amount is distinct from 500)) then
        raise exception 'PROBE: the names stayed';
    end if;
    raise notice 'PROBE OK gift certificates';
end;
$probe$;
select 'PROBE OK gift certificates';
rollback;
