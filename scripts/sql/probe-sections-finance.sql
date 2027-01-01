-- Probe of 20261231250000_sections_finance for the live database, after the migration. Safe to run any time: short
-- timeouts, only rows it creates itself (a synthetic owner, master, client, business, branch, plan, booking), always rolled
-- back at the end. It takes no lock on existing rows. Prints «PROBE OK …» as a notice and as the result row, or stops at the
-- first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-sections-finance.sql
-- A client that runs one statement batch (the SQL editor) works too: the failure is an exception, the transaction is gone.
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '15s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_biz uuid := gen_random_uuid();
    v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_plan uuid := gen_random_uuid(); v_package uuid := gen_random_uuid();
    v_shift uuid := gen_random_uuid(); v_visit uuid := gen_random_uuid(); v_service uuid := gen_random_uuid();
    v_real bigint; v_day date := (now() at time zone 'Asia/Bishkek')::date; v_json jsonb; v_refused integer := 0; v_case text; v_payout uuid := gen_random_uuid(); v_before uuid := gen_random_uuid();
begin
    -- Shape: RLS on, clients reach nothing, five triggers (the fifth is of 20261231930000_gift_certificates).
    if not (select c.relrowsecurity from pg_class c where c.oid = 'public.business_finance_off_periods'::regclass) then
        raise exception 'PROBE: RLS is off';
    end if;
    if has_table_privilege('anon', 'public.business_finance_off_periods', 'select,insert,update,delete')
       or has_table_privilege('authenticated', 'public.business_finance_off_periods', 'select,insert,update,delete')
       or has_table_privilege('service_role', 'public.business_finance_off_periods', 'insert,update,delete')
       or has_function_privilege('authenticated', 'public.business_finance_obligations(uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.read_finance_off_periods(uuid,uuid,date,date,uuid,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.mark_booking_attendance_command(uuid,uuid,uuid,boolean)', 'execute')
       or not has_function_privilege('service_role', 'public.business_finance_obligations(uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.read_finance_off_periods(uuid,uuid,date,date,uuid,uuid)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;
    if (select count(*) from pg_trigger t where t.tgname like 'enforce_finance_on_%' and not t.tgisinternal and t.tgenabled = 'O') <> 5 then
        raise exception 'PROBE: triggers differ';
    end if;
    select (select count(*) from public.business_sections) + (select count(*) from public.business_finance_off_periods) into v_real;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    insert into auth.users(id, aud, role, email) values
        (v_owner, 'authenticated', 'authenticated', 'probe-' || v_owner || '@example.invalid'),
        (v_master, 'authenticated', 'authenticated', 'probe-' || v_master || '@example.invalid'),
        (v_client, 'authenticated', 'authenticated', 'probe-' || v_client || '@example.invalid');
    insert into public.businesses(id, owner_id, name, slug, is_approved)
        values (v_biz, v_owner, 'Probe finance', 'probe-' || left(v_biz::text, 13), false);
    -- Where the billing is launched (prod) the free plan limits masters and branches: a trial of a bigger one, as in booking-move-checks.sql.
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select v_biz, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', false);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values (v_staff, v_biz, v_branch, 'Probe', v_master, true);
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff, v_branch, v_day - 1) on conflict do nothing;
    insert into public.visit_package_plans(id, biz_id, name_ru, visit_count, validity_days, discount_type, discount_value, price)
        values (v_plan, v_biz, 'Probe', 5, 30, 'percent', 100, 2500);
    insert into public.client_visit_packages(id, client_id, plan_id, remaining_visits, visits_total, valid_until, sale_price, payment_method)
        values (v_package, v_client, v_plan, 5, 5, v_day + 30, 2500, 'cash');
    insert into public.staff_shifts(id, staff_id, biz_id, branch_id, shift_date, opened_at, status)
        values (v_shift, v_staff, v_biz, v_branch, v_day, now(), 'open');

    -- «За всё время» asks from 2020: nothing to name yet, for the owner and for the master himself.
    if public.read_finance_off_periods(v_biz, v_owner, '2020-01-01', v_day) <> '{"off_now": false, "whole": false, "periods": []}'::jsonb
       or public.read_finance_off_periods(v_biz, v_master, '2020-01-01', v_day, null, v_staff) <> '{"off_now": false, "whole": false, "periods": []}'::jsonb then
        raise exception 'PROBE: periods of a business that never switched finance off';
    end if;

    -- Refused while a shift is open, then while the master is owed, then while a prepaid package has visits left.
    foreach v_case in array array['shift', 'debt', 'package'] loop
        begin
            perform public.set_business_section(v_biz, 'finance', false, v_owner);
        exception when sqlstate 'PT409' then
            if sqlerrm = 'SECTION_FINANCE_OPEN' then v_refused := v_refused + 1; end if;
        end;
        if v_case = 'shift' then
            update public.staff_shifts set status = 'closed', closed_at = now(), total_amount = 1000, master_share = 600, salon_share = 400 where id = v_shift;
            v_json := public.business_finance_obligations(v_biz);
            if v_json #>> '{debts,0,amount}' is distinct from '600.00' then raise exception 'PROBE: debt %', v_json; end if;
        elsif v_case = 'debt' then
            perform public.record_staff_payout(v_biz, v_owner, v_staff, 'payout', 600, 'cash', null, null, v_branch, v_payout);
        else
            update public.client_visit_packages set remaining_visits = 0 where id = v_package;
        end if;
    end loop;
    if v_refused <> 3 then raise exception 'PROBE: the switch was refused % times of 3', v_refused; end if;

    perform public.set_business_section(v_biz, 'finance', false, v_owner);
    v_refused := 0;
    foreach v_case in array array['shift', 'reopen', 'topup', 'payout', 'sale'] loop
        begin
            if v_case = 'shift' then
                insert into public.staff_shifts(staff_id, biz_id, branch_id, shift_date, opened_at, status) values (v_staff, v_biz, v_branch, v_day - 1, now(), 'open');
            elsif v_case = 'reopen' then
                update public.staff_shifts set status = 'open', closed_at = null where id = v_shift;
            elsif v_case = 'topup' then
                update public.staff_shifts set topup_amount = 1 where id = v_shift;
            elsif v_case = 'payout' then
                perform public.record_staff_payout(v_biz, v_owner, v_staff, 'payout', 1, 'cash', null, null, v_branch, gen_random_uuid());
            else
                insert into public.client_visit_packages(client_id, plan_id, remaining_visits, visits_total, valid_until, sale_price, payment_method)
                    values (v_client, v_plan, 5, 5, v_day + 30, 2500, 'cash');
            end if;
        exception when sqlstate 'PT409' then
            if sqlerrm = 'SECTION_OFF' then v_refused := v_refused + 1; end if;
        end;
    end loop;
    if v_refused <> 5 then raise exception 'PROBE: only % of 5 changes were refused', v_refused; end if;
    v_json := public.record_staff_payout(v_biz, v_owner, v_staff, 'payout', 600, 'cash', null, null, v_branch, v_payout);
    if v_json ->> 'replayed' is distinct from 'true' then raise exception 'PROBE: the retry of a payout %', v_json; end if;

    -- The master marks his own visit; somebody else does not; the period names it.
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to) values (v_service, v_biz, v_branch, 'Probe', 30, 1, 1);
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_name, client_phone, status, start_at, end_at, source)
        values (v_visit, v_biz, v_branch, v_service, v_staff, 'Probe', '+996700000000', 'confirmed', now() - interval '1 minute', now() + interval '29 minutes', 'dashboard');
    begin
        perform public.mark_booking_attendance_command(v_visit, v_biz, v_client, true);
        raise exception 'PROBE: a stranger marked the visit';
    exception when insufficient_privilege then null;
    end;
    -- A visit of a day before the switch is for a manager.
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_name, client_phone, status, start_at, end_at, source)
        values (v_before, v_biz, v_branch, v_service, v_staff, 'Probe', '+996700000000', 'confirmed', now() - interval '25 hours', now() - interval '24 hours 30 minutes', 'dashboard');
    begin
        perform public.mark_booking_attendance_command(v_before, v_biz, v_master, true);
        raise exception 'PROBE: the master marked a visit of an earlier day';
    exception when sqlstate 'PT409' then
        if sqlerrm <> 'ATTENDANCE_BEFORE_FINANCE_OFF' then raise; end if;
    end;
    if public.mark_booking_attendance_command(v_visit, v_biz, v_master, true) ->> 'status' is distinct from 'paid' then raise exception 'PROBE: the visit was not marked'; end if;
    v_json := public.read_finance_off_periods(v_biz, v_owner, v_day - 1, v_day);
    if v_json ->> 'off_now' is distinct from 'true' or v_json #>> '{periods,0,visits}' is distinct from '1' then raise exception 'PROBE: periods %', v_json; end if;
    v_json := public.read_finance_off_periods(v_biz, v_master, '2020-01-01', v_day, null, v_staff);
    if v_json ->> 'whole' is distinct from 'false' or v_json #>> '{periods,0,visits}' is distinct from '1' then raise exception 'PROBE: all time %', v_json; end if;

    perform public.set_business_section(v_biz, 'finance', true, v_owner);
    if exists (select 1 from public.business_finance_off_periods where biz_id = v_biz and off_to is null) then raise exception 'PROBE: the period stayed open'; end if;
    update public.staff_shifts set status = 'open', closed_at = null where id = v_shift;
    -- Seconds across midnight are not named; whole days are, and a refund among them is money.
    insert into public.business_finance_off_periods(biz_id, off_from, off_to) values
        (v_biz, ((v_day - 50)::timestamp at time zone 'Asia/Bishkek') - interval '5 seconds', ((v_day - 50)::timestamp at time zone 'Asia/Bishkek') + interval '5 seconds'),
        (v_biz, (v_day - 45)::timestamp at time zone 'Asia/Bishkek', (v_day - 42)::timestamp at time zone 'Asia/Bishkek');
    v_json := public.read_finance_off_periods(v_biz, v_owner, v_day - 52, v_day - 40);
    if jsonb_array_length(v_json -> 'periods') is distinct from 1 or v_json #>> '{periods,0,from}' is distinct from (v_day - 45)::text
       or v_json #>> '{periods,0,to}' is distinct from (v_day - 43)::text then raise exception 'PROBE: short periods %', v_json; end if;
    if public.read_finance_off_periods(v_biz, v_owner, v_day - 45, v_day - 43) ->> 'whole' is distinct from 'true' then raise exception 'PROBE: whole'; end if;
    update public.client_visit_packages set purchased_at = now() - interval '60 days', cancelled_at = (v_day - 44)::timestamp at time zone 'Asia/Bishkek',
        cancelled_by = v_owner, cancel_reason = 'Probe', refund_amount = 2500 where id = v_package;
    if public.read_finance_off_periods(v_biz, v_owner, v_day - 45, v_day - 43) ->> 'whole' is distinct from 'false' then raise exception 'PROBE: a refund is money'; end if;
    if (select count(*) from public.business_sections where biz_id <> v_biz) + (select count(*) from public.business_finance_off_periods where biz_id <> v_biz) <> v_real then
        raise exception 'PROBE: other rows changed';
    end if;
    raise notice 'PROBE OK: grants, triggers, 3 refusals of the switch, 5 changes refused, a payout retried, the master marks his visit, the period is named; rows of real businesses: %', v_real;
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: finance section; rolled back' else 'PROBE FAILED: see the error above' end as probe;
