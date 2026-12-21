-- Probe of 20261231520000_retire_admin_manager_conditions (audit A11 step 2): run it before and after that file, on a local stack and on
-- the live database; both runs must print «PROBE OK». It shows that taking the retired keys admin and manager out of 20 functions and 35
-- policies, and joining the 7 policies of service_staff into one per action, changed no right of a live role.
-- Safe to run any time: short timeouts, only rows it creates itself (two synthetic businesses and their people), always rolled back at
-- the end; it locks no existing row and sends nothing.
--
-- How: two businesses, A (not approved) with an owner, a co-owner (the role owner), an administrator of its branch, a master and a
-- client, and B (approved) with its own owner. Each of the 25 tables whose policies the migration touches gets one row per business.
-- Then, signed in as each person (and as anon), the probe counts the rows of A and of B it can read, update and delete (every write is
-- undone at once), and tries one new row of service_staff. The result is a matrix of lines «table actor A:read/update/delete
-- B:read/update/delete»; it must equal the expected matrix below, which spells out who may do what (for example the owner and the
-- co-owner manage A only, the super administrator everything, a master reads the services and masters of A, a client only own rows).
-- Then the 20 functions are asked the same questions as in probe-retire-admin-role.sql.
-- Since 20261231540000 a client also reads the services of their own bookings («services client A:1»); before that file the line was A:0.
-- Prints «PROBE OK …» as a notice and as the result row, or stops with the lines that differ.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-a11-step2.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';
set local idle_in_transaction_session_timeout = '90s';

-- business_sections_for_member raises 42501 for a person outside the business: the SQLSTATE, or 'ok'.
create function pg_temp.a11_sections(p_actor uuid, p_biz uuid) returns text language plpgsql as $$
begin
    perform public.business_sections_for_member(p_actor, p_biz, null);
    return 'ok';
exception when others then return sqlstate;
end;
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_desk uuid := gen_random_uuid(); v_master uuid := gen_random_uuid();
    v_client uuid := gen_random_uuid(); v_outsider uuid := gen_random_uuid(); v_super uuid := gen_random_uuid(); v_owner_b uuid := gen_random_uuid();
    v_friend uuid := gen_random_uuid();
    v_biz uuid[] := array[gen_random_uuid(), gen_random_uuid()]; v_branch uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_service uuid[] := array[gen_random_uuid(), gen_random_uuid()]; v_staff uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_booking uuid[] := array[gen_random_uuid(), gen_random_uuid()]; v_promo uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_plan uuid[] := array[gen_random_uuid(), gen_random_uuid()]; v_package uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_shift uuid[] := array[gen_random_uuid(), gen_random_uuid()]; v_staff2 uuid := gen_random_uuid();
    v_day date := (now() at time zone 'Asia/Bishkek')::date + 3; v_start timestamptz;
    v_user uuid; i integer; v_actor record; v_table record; v_side integer; v_filter text; v_read text; v_update text; v_delete text;
    v_line text; v_got text[] := '{}'; v_expected text[]; v_missing text[]; v_extra text[]; v_insert text;
begin
    -- 1. People. The super administrator holds the platform role; the stranger and the friend (a referred client) hold nothing.
    foreach v_user in array array[v_owner, v_coowner, v_desk, v_master, v_client, v_outsider, v_super, v_owner_b, v_friend] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.user_global_roles(user_id, role_id) select v_super, r.id from public.roles r where r.key = 'super_admin';

    -- 2. Two businesses with one row in every table of the migration, written as the service (the money guards ask for an actor).
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz[1], v_owner, 'Probe A11 A', 'probe-a11-' || left(v_biz[1]::text, 8), false, 'Asia/Bishkek', 5),
        (v_biz[2], v_owner_b, 'Probe A11 B', 'probe-a11-' || left(v_biz[2]::text, 8), true, 'Asia/Bishkek', 5);
    insert into public.user_roles(user_id, biz_id, role_id)
        select x.u, x.b, r.id from (values (v_owner, v_biz[1]), (v_coowner, v_biz[1]), (v_owner_b, v_biz[2])) x(u, b)
        join public.roles r on r.key = 'owner' on conflict do nothing;
    for i in 1..2 loop
        insert into public.branches(id, biz_id, name, is_active) values (v_branch[i], v_biz[i], 'Probe A11 ' || i, true);
        insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active)
            values (v_staff[i], v_biz[i], v_branch[i], 'Probe A11 master ' || i, case when i = 1 then v_master end, true);
        insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active)
            values (v_service[i], v_biz[i], v_branch[i], 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true);
        insert into public.service_staff(service_id, staff_id) values (v_service[i], v_staff[i]);
        insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz[i], v_staff[i], v_branch[i], v_day);
        insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
            values (v_biz[i], v_branch[i], 1, '[{"start":"09:00","end":"18:00"}]', '[]');
        insert into public.working_hours(biz_id, staff_id, day_of_week, intervals, breaks)
            values (v_biz[i], v_staff[i], 1, '[{"start":"09:00","end":"18:00"}]', '[]');
        v_start := (v_day + time '10:00') at time zone 'Asia/Bishkek';
        insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name)
            values (v_booking[i], v_biz[i], v_branch[i], v_service[i], v_staff[i], v_start, v_start + interval '30 minutes', 'confirmed',
                    case when i = 1 then v_client end, 'Probe A11 client');
        insert into public.booking_services(booking_id, service_id, duration_min) values (v_booking[i], v_service[i], 30);
        insert into public.branch_promotions(id, branch_id, biz_id, promotion_type, title_ru, params, is_active)
            values (v_promo[i], v_branch[i], v_biz[i], 'birthday_discount', 'Проба', '{"discount_percent": 10}', false);
        insert into public.business_daily_stats(biz_id, date) values (v_biz[i], v_day);
        insert into public.business_hourly_load(biz_id, branch_id, date, hour) values (v_biz[i], v_branch[i], v_day, 10);
        insert into public.client_promotion_usage(client_id, branch_id, biz_id, promotion_id, promotion_type)
            values (v_client, v_branch[i], v_biz[i], v_promo[i], 'birthday_discount');
        insert into public.client_referrals(referrer_id, referred_id, branch_id, biz_id) values (v_client, v_friend, v_branch[i], v_biz[i]);
        insert into public.visit_package_plans(id, biz_id, name_ru, visit_count, validity_days, discount_type, discount_value)
            values (v_plan[i], v_biz[i], 'Проба', 5, 30, 'percent', 10);
        insert into public.client_visit_packages(id, client_id, plan_id, remaining_visits, valid_until, discount_type, discount_value, kind, plan_name_ru)
            values (v_package[i], v_client, v_plan[i], 5, v_day + 30, 'percent', 10, 'discount_card', 'Проба');
        insert into public.client_visit_package_uses(client_visit_package_id) values (v_package[i]);
        insert into public.finance_settings_audit_log(biz_id, staff_id) values (v_biz[i], v_staff[i]);
        insert into public.staff_schedule_rules(biz_id, staff_id, kind, branch_id, date_on, intervals)
            values (v_biz[i], v_staff[i], 'date', v_branch[i], v_day + 1, '[{"start":"09:00","end":"18:00"}]');
        insert into public.staff_shifts(id, staff_id, biz_id, branch_id, shift_date, opened_at, status)
            values (v_shift[i], v_staff[i], v_biz[i], v_branch[i], v_day - 5, now(), 'open');
        insert into public.staff_shift_items(shift_id) values (v_shift[i]);
        insert into public.staff_time_off(biz_id, staff_id, date_from, date_to) values (v_biz[i], v_staff[i], v_day + 10, v_day + 10);
        insert into public.staff_time_off_requests(biz_id, staff_id, date_from, date_to, created_by)
            values (v_biz[i], v_staff[i], v_day + 12, v_day + 12, coalesce(v_master, v_owner_b));
    end loop;
    -- The administrator of A's branch (20261231300000), and a second master of A for the new row of service_staff.
    insert into public.business_admins(biz_id, user_id, all_branches, granted_by) values (v_biz[1], v_desk, false, v_owner);
    insert into public.branch_admins(branch_id, user_id) values (v_branch[1], v_desk);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active) values (v_staff2, v_biz[1], v_branch[1], 'Probe A11 master 3', true);

    -- 3. Who reads, updates and deletes which rows. Each write is undone at once (the exception rolls its subtransaction back).
    for v_actor in select * from (values ('owner', v_owner), ('co-owner', v_coowner), ('administrator', v_desk), ('master', v_master),
                                         ('client', v_client), ('stranger', v_outsider), ('super', v_super), ('anon', null::uuid)) a(who, id) loop
        for v_table in select * from (values
            ('booking_services', 'booking_id = any(%1$L)', 'booking', 'id'), ('bookings', 'id = any(%1$L)', 'booking', 'id'),
            ('branch_promotions', 'biz_id = any(%1$L)', 'biz', 'id'), ('branch_working_hours', 'biz_id = any(%1$L)', 'biz', 'id'),
            ('branches', 'biz_id = any(%1$L)', 'biz', 'id'), ('business_daily_stats', 'biz_id = any(%1$L)', 'biz', 'biz_id'),
            ('business_hourly_load', 'biz_id = any(%1$L)', 'biz', 'biz_id'), ('businesses', 'id = any(%1$L)', 'biz', 'id'),
            ('client_promotion_usage', 'biz_id = any(%1$L)', 'biz', 'id'), ('client_referrals', 'biz_id = any(%1$L)', 'biz', 'id'),
            ('client_visit_package_uses', 'client_visit_package_id = any(%1$L)', 'package', 'id'),
            ('client_visit_packages', 'id = any(%1$L)', 'package', 'id'), ('finance_settings_audit_log', 'biz_id = any(%1$L)', 'biz', 'id'),
            ('service_staff', 'service_id = any(%1$L)', 'service', 'service_id'), ('services', 'biz_id = any(%1$L)', 'biz', 'id'),
            ('staff', 'biz_id = any(%1$L)', 'biz', 'id'), ('staff_branch_assignments', 'biz_id = any(%1$L)', 'biz', 'id'),
            ('staff_schedule_rules', 'biz_id = any(%1$L)', 'biz', 'id'), ('staff_shift_items', 'shift_id = any(%1$L)', 'shift', 'id'),
            ('staff_shifts', 'biz_id = any(%1$L)', 'biz', 'id'), ('staff_time_off', 'biz_id = any(%1$L)', 'biz', 'id'),
            ('staff_time_off_requests', 'biz_id = any(%1$L)', 'biz', 'id'), ('user_roles', 'biz_id = any(%1$L)', 'biz', 'id'),
            ('visit_package_plans', 'biz_id = any(%1$L)', 'biz', 'id'), ('working_hours', 'biz_id = any(%1$L)', 'biz', 'id')
        ) t(name, filter, ids, col) loop
            v_line := v_table.name || ' ' || v_actor.who;
            for v_side in 1..2 loop
                v_filter := format(v_table.filter, array[(case v_table.ids when 'biz' then v_biz when 'booking' then v_booking
                    when 'package' then v_package when 'service' then v_service else v_shift end)[v_side]]);
                perform set_config('request.jwt.claims', case when v_actor.id is null then '{"role":"anon"}'
                    else jsonb_build_object('sub', v_actor.id, 'role', 'authenticated')::text end, true),
                    set_config('request.jwt.claim.sub', coalesce(v_actor.id::text, ''), true),
                    set_config('role', case when v_actor.id is null then 'anon' else 'authenticated' end, true);
                begin
                    execute format('select count(*)::text from public.%I where %s', v_table.name, v_filter) into v_read;
                exception when others then v_read := sqlstate;
                end;
                begin
                    execute format('with u as (update public.%I set %I = %I where %s returning 1) select count(*)::text from u',
                        v_table.name, v_table.col, v_table.col, v_filter) into v_update;
                    raise exception using errcode = 'P0A11';
                exception when sqlstate 'P0A11' then null; when others then v_update := sqlstate;
                end;
                begin
                    execute format('with d as (delete from public.%I where %s returning 1) select count(*)::text from d', v_table.name, v_filter) into v_delete;
                    raise exception using errcode = 'P0A11';
                exception when sqlstate 'P0A11' then null; when others then v_delete := sqlstate;
                end;
                perform set_config('role', 'postgres', true);
                v_line := v_line || ' ' || case v_side when 1 then 'A' else 'B' end || ':' || v_read || '/' || v_update || '/' || v_delete;
            end loop;
            v_got := v_got || v_line;
        end loop;

        -- A new link of a service and a master of A.
        perform set_config('request.jwt.claims', case when v_actor.id is null then '{"role":"anon"}'
            else jsonb_build_object('sub', v_actor.id, 'role', 'authenticated')::text end, true),
            set_config('request.jwt.claim.sub', coalesce(v_actor.id::text, ''), true),
            set_config('role', case when v_actor.id is null then 'anon' else 'authenticated' end, true);
        begin
            insert into public.service_staff(service_id, staff_id) values (v_service[1], v_staff2);
            v_insert := 'ok';
            raise exception using errcode = 'P0A11';
        exception when sqlstate 'P0A11' then null; when others then v_insert := sqlstate;
        end;
        perform set_config('role', 'postgres', true);
        v_got := v_got || ('service_staff insert ' || v_actor.who || ' ' || v_insert);
    end loop;
    perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

    v_expected := string_to_array(replace($expected$
booking_services owner A:1/0/0 B:0/0/0
bookings owner A:1/42501/42501 B:0/42501/42501
branch_promotions owner A:1/1/23503 B:0/0/0
branch_working_hours owner A:1/1/1 B:0/0/0
branches owner A:1/1/42501 B:1/0/42501
business_daily_stats owner A:1/0/0 B:0/0/0
business_hourly_load owner A:1/0/0 B:0/0/0
businesses owner A:1/42501/42501 B:1/42501/42501
client_promotion_usage owner A:1/0/0 B:0/0/0
client_referrals owner A:1/0/0 B:0/0/0
client_visit_package_uses owner A:1/42501/42501 B:0/42501/42501
client_visit_packages owner A:1/42501/42501 B:0/42501/42501
finance_settings_audit_log owner A:1/0/0 B:0/0/0
service_staff owner A:1/1/1 B:1/0/0
services owner A:1/1/23503 B:1/0/0
staff owner A:2/2/42501 B:1/0/42501
staff_branch_assignments owner A:1/1/1 B:0/0/0
staff_schedule_rules owner A:1/1/1 B:0/0/0
staff_shift_items owner A:1/42501/42501 B:0/0/0
staff_shifts owner A:1/42501/42501 B:0/0/0
staff_time_off owner A:1/42501/42501 B:0/42501/42501
staff_time_off_requests owner A:1/42501/42501 B:0/42501/42501
user_roles owner A:3/42501/42501 B:0/42501/42501
visit_package_plans owner A:1/1/23503 B:0/0/0
working_hours owner A:1/1/1 B:1/0/0
service_staff insert owner ok
booking_services co-owner A:1/0/0 B:0/0/0
bookings co-owner A:1/42501/42501 B:0/42501/42501
branch_promotions co-owner A:1/1/23503 B:0/0/0
branch_working_hours co-owner A:1/1/1 B:0/0/0
branches co-owner A:1/1/42501 B:1/0/42501
business_daily_stats co-owner A:1/0/0 B:0/0/0
business_hourly_load co-owner A:1/0/0 B:0/0/0
businesses co-owner A:1/42501/42501 B:1/42501/42501
client_promotion_usage co-owner A:1/0/0 B:0/0/0
client_referrals co-owner A:1/0/0 B:0/0/0
client_visit_package_uses co-owner A:1/42501/42501 B:0/42501/42501
client_visit_packages co-owner A:1/42501/42501 B:0/42501/42501
finance_settings_audit_log co-owner A:1/0/0 B:0/0/0
service_staff co-owner A:1/1/1 B:1/0/0
services co-owner A:1/1/23503 B:1/0/0
staff co-owner A:2/2/42501 B:1/0/42501
staff_branch_assignments co-owner A:1/1/1 B:0/0/0
staff_schedule_rules co-owner A:1/1/1 B:0/0/0
staff_shift_items co-owner A:1/42501/42501 B:0/0/0
staff_shifts co-owner A:1/42501/42501 B:0/0/0
staff_time_off co-owner A:1/42501/42501 B:0/42501/42501
staff_time_off_requests co-owner A:1/42501/42501 B:0/42501/42501
user_roles co-owner A:3/42501/42501 B:0/42501/42501
visit_package_plans co-owner A:1/1/23503 B:0/0/0
working_hours co-owner A:1/1/1 B:1/0/0
service_staff insert co-owner ok
booking_services administrator A:0/0/0 B:0/0/0
bookings administrator A:0/42501/42501 B:0/42501/42501
branch_promotions administrator A:0/0/0 B:0/0/0
branch_working_hours administrator A:0/0/0 B:0/0/0
branches administrator A:0/0/42501 B:1/0/42501
business_daily_stats administrator A:0/0/0 B:0/0/0
business_hourly_load administrator A:0/0/0 B:0/0/0
businesses administrator A:0/42501/42501 B:1/42501/42501
client_promotion_usage administrator A:0/0/0 B:0/0/0
client_referrals administrator A:0/0/0 B:0/0/0
client_visit_package_uses administrator A:0/42501/42501 B:0/42501/42501
client_visit_packages administrator A:0/42501/42501 B:0/42501/42501
finance_settings_audit_log administrator A:0/0/0 B:0/0/0
service_staff administrator A:0/0/0 B:1/0/0
services administrator A:0/0/0 B:1/0/0
staff administrator A:0/0/42501 B:1/0/42501
staff_branch_assignments administrator A:0/0/0 B:0/0/0
staff_schedule_rules administrator A:0/0/0 B:0/0/0
staff_shift_items administrator A:0/0/0 B:0/0/0
staff_shifts administrator A:0/0/0 B:0/0/0
staff_time_off administrator A:0/42501/42501 B:0/42501/42501
staff_time_off_requests administrator A:0/42501/42501 B:0/42501/42501
user_roles administrator A:0/42501/42501 B:0/42501/42501
visit_package_plans administrator A:0/0/0 B:0/0/0
working_hours administrator A:0/0/0 B:1/0/0
service_staff insert administrator 42501
booking_services master A:1/0/0 B:0/0/0
bookings master A:1/42501/42501 B:0/42501/42501
branch_promotions master A:0/0/0 B:0/0/0
branch_working_hours master A:0/0/0 B:0/0/0
branches master A:1/0/42501 B:1/0/42501
business_daily_stats master A:0/0/0 B:0/0/0
business_hourly_load master A:0/0/0 B:0/0/0
businesses master A:0/42501/42501 B:1/42501/42501
client_promotion_usage master A:0/0/0 B:0/0/0
client_referrals master A:0/0/0 B:0/0/0
client_visit_package_uses master A:0/42501/42501 B:0/42501/42501
client_visit_packages master A:0/42501/42501 B:0/42501/42501
finance_settings_audit_log master A:0/0/0 B:0/0/0
service_staff master A:1/0/0 B:1/0/0
services master A:1/0/0 B:1/0/0
staff master A:2/0/42501 B:1/0/42501
staff_branch_assignments master A:0/0/0 B:0/0/0
staff_schedule_rules master A:1/0/0 B:0/0/0
staff_shift_items master A:1/42501/42501 B:0/0/0
staff_shifts master A:1/42501/42501 B:0/0/0
staff_time_off master A:0/42501/42501 B:0/42501/42501
staff_time_off_requests master A:1/42501/42501 B:0/42501/42501
user_roles master A:1/42501/42501 B:0/42501/42501
visit_package_plans master A:0/0/0 B:0/0/0
working_hours master A:1/0/0 B:1/0/0
service_staff insert master 42501
booking_services client A:1/0/0 B:0/0/0
bookings client A:1/42501/42501 B:0/42501/42501
branch_promotions client A:0/0/0 B:0/0/0
branch_working_hours client A:0/0/0 B:0/0/0
branches client A:1/0/42501 B:1/0/42501
business_daily_stats client A:0/0/0 B:0/0/0
business_hourly_load client A:0/0/0 B:0/0/0
businesses client A:0/42501/42501 B:1/42501/42501
client_promotion_usage client A:1/0/0 B:1/0/0
client_referrals client A:1/0/0 B:1/0/0
client_visit_package_uses client A:1/42501/42501 B:1/42501/42501
client_visit_packages client A:1/42501/42501 B:1/42501/42501
finance_settings_audit_log client A:0/0/0 B:0/0/0
service_staff client A:0/0/0 B:1/0/0
services client A:1/0/0 B:1/0/0
staff client A:1/0/42501 B:1/0/42501
staff_branch_assignments client A:0/0/0 B:0/0/0
staff_schedule_rules client A:0/0/0 B:0/0/0
staff_shift_items client A:0/0/0 B:0/0/0
staff_shifts client A:0/0/0 B:0/0/0
staff_time_off client A:0/42501/42501 B:0/42501/42501
staff_time_off_requests client A:0/42501/42501 B:0/42501/42501
user_roles client A:0/42501/42501 B:0/42501/42501
visit_package_plans client A:0/0/0 B:0/0/0
working_hours client A:0/0/0 B:1/0/0
service_staff insert client 42501
booking_services stranger A:0/0/0 B:0/0/0
bookings stranger A:0/42501/42501 B:0/42501/42501
branch_promotions stranger A:0/0/0 B:0/0/0
branch_working_hours stranger A:0/0/0 B:0/0/0
branches stranger A:0/0/42501 B:1/0/42501
business_daily_stats stranger A:0/0/0 B:0/0/0
business_hourly_load stranger A:0/0/0 B:0/0/0
businesses stranger A:0/42501/42501 B:1/42501/42501
client_promotion_usage stranger A:0/0/0 B:0/0/0
client_referrals stranger A:0/0/0 B:0/0/0
client_visit_package_uses stranger A:0/42501/42501 B:0/42501/42501
client_visit_packages stranger A:0/42501/42501 B:0/42501/42501
finance_settings_audit_log stranger A:0/0/0 B:0/0/0
service_staff stranger A:0/0/0 B:1/0/0
services stranger A:0/0/0 B:1/0/0
staff stranger A:0/0/42501 B:1/0/42501
staff_branch_assignments stranger A:0/0/0 B:0/0/0
staff_schedule_rules stranger A:0/0/0 B:0/0/0
staff_shift_items stranger A:0/0/0 B:0/0/0
staff_shifts stranger A:0/0/0 B:0/0/0
staff_time_off stranger A:0/42501/42501 B:0/42501/42501
staff_time_off_requests stranger A:0/42501/42501 B:0/42501/42501
user_roles stranger A:0/42501/42501 B:0/42501/42501
visit_package_plans stranger A:0/0/0 B:0/0/0
working_hours stranger A:0/0/0 B:1/0/0
service_staff insert stranger 42501
booking_services super A:1/1/1 B:1/1/1
bookings super A:1/42501/42501 B:1/42501/42501
branch_promotions super A:1/1/23503 B:1/1/23503
branch_working_hours super A:0/0/0 B:0/0/0
branches super A:1/1/42501 B:1/1/42501
business_daily_stats super A:1/0/0 B:1/0/0
business_hourly_load super A:1/0/0 B:1/0/0
businesses super A:1/42501/42501 B:1/42501/42501
client_promotion_usage super A:1/0/0 B:1/0/0
client_referrals super A:1/0/0 B:1/0/0
client_visit_package_uses super A:1/42501/42501 B:1/42501/42501
client_visit_packages super A:1/42501/42501 B:1/42501/42501
finance_settings_audit_log super A:0/0/0 B:0/0/0
service_staff super A:1/1/1 B:1/1/1
services super A:1/1/23503 B:1/1/23503
staff super A:2/2/42501 B:1/1/42501
staff_branch_assignments super A:1/1/1 B:1/1/1
staff_schedule_rules super A:1/1/1 B:1/1/1
staff_shift_items super A:1/42501/42501 B:1/42501/42501
staff_shifts super A:1/42501/42501 B:1/42501/42501
staff_time_off super A:1/42501/42501 B:1/42501/42501
staff_time_off_requests super A:0/42501/42501 B:0/42501/42501
user_roles super A:0/42501/42501 B:0/42501/42501
visit_package_plans super A:1/1/23503 B:1/1/23503
working_hours super A:1/1/1 B:1/1/1
service_staff insert super ok
booking_services anon A:0/0/0 B:0/0/0
bookings anon A:0/42501/42501 B:0/42501/42501
branch_promotions anon A:0/0/0 B:0/0/0
branch_working_hours anon A:0/0/0 B:0/0/0
branches anon A:0/0/42501 B:1/0/42501
business_daily_stats anon A:0/0/0 B:0/0/0
business_hourly_load anon A:0/0/0 B:0/0/0
businesses anon A:0/42501/42501 B:1/42501/42501
client_promotion_usage anon A:0/0/0 B:0/0/0
client_referrals anon A:0/0/0 B:0/0/0
client_visit_package_uses anon A:0/42501/42501 B:0/42501/42501
client_visit_packages anon A:42501/42501/42501 B:42501/42501/42501
finance_settings_audit_log anon A:0/0/0 B:0/0/0
service_staff anon A:0/0/0 B:1/0/0
services anon A:0/0/0 B:1/0/0
staff anon A:0/42501/42501 B:1/42501/42501
staff_branch_assignments anon A:0/0/0 B:0/0/0
staff_schedule_rules anon A:0/0/0 B:0/0/0
staff_shift_items anon A:0/0/0 B:0/0/0
staff_shifts anon A:0/0/0 B:0/0/0
staff_time_off anon A:0/42501/42501 B:0/42501/42501
staff_time_off_requests anon A:42501/42501/42501 B:42501/42501/42501
user_roles anon A:0/42501/42501 B:0/42501/42501
visit_package_plans anon A:0/0/0 B:0/0/0
working_hours anon A:0/0/0 B:1/0/0
service_staff insert anon 42501
$expected$, E'\r', ''), E'\n');
    select array_agg(x) into v_missing from unnest(v_expected) x where x <> '' and not (x = any(v_got));
    select array_agg(x) into v_extra from unnest(v_got) x where not (x = any(v_expected));
    if v_missing is not null or v_extra is not null then
        raise exception 'PROBE: the rights changed. Expected, not seen: %; seen, not expected: %',
            array_to_string(v_missing, E'\n'), array_to_string(v_extra, E'\n');
    end if;
    -- 4. The functions without the dead keys answer as before (the questions of probe-retire-admin-role.sql, on business A).
    for v_actor in select * from (values
        ('owner', v_owner, true, true, true, 'owner', true, true),
        ('co-owner', v_coowner, true, true, true, 'owner', true, true),
        ('administrator', v_desk, false, false, true, 'branch_admin', false, true),
        ('master', v_master, false, false, false, 'master', true, true),
        ('client', v_client, false, false, false, 'client', false, false),
        ('stranger', v_outsider, false, false, false, 'system', false, false)
    ) c(who, id, finance, schedule, chat, actor_role, team_member, sections) loop
        if public.finance_can_manage_business(v_actor.id, v_biz[1]) is distinct from v_actor.finance
           or public.schedule_actor_can_manage(v_actor.id, v_biz[1]) is distinct from v_actor.schedule
           or private.client_chat_can_answer(v_actor.id, v_biz[1]) is distinct from v_actor.chat
           or private.booking_actor_role(v_actor.id, v_biz[1], v_branch[1], v_client) is distinct from v_actor.actor_role
           or private.is_business_team_member(v_biz[1], v_actor.id, null) is distinct from v_actor.team_member
           or private.team_recipient_allowed(v_actor.id, 'desk', v_biz[1], v_branch[1]) is distinct from (v_actor.chat)
           or (pg_temp.a11_sections(v_actor.id, v_biz[1]) <> '42501') is distinct from v_actor.sections then
            raise exception 'PROBE: a function answers the % differently', v_actor.who;
        end if;
    end loop;
    if (select array_agg(x order by x) from unnest(private.day_off_manager_ids(v_biz[1])) x)
       is distinct from (select array_agg(x order by x) from unnest(array[v_owner, v_coowner]) x) then
        raise exception 'PROBE: the owner''s side of business A changed';
    end if;
    if (select array_agg(e.user_id || ':' || e.source order by e.source, e.user_id) from public.branch_admins_effective(v_branch[1]) e)
       is distinct from array[v_desk || ':branch_admin', v_owner || ':owner'] then
        raise exception 'PROBE: the administrators of the branch of A changed';
    end if;

    raise notice 'PROBE OK: 25 tables x 8 people and 9 functions answer as before A11 step 2';
end;
$probe$;

select 'PROBE OK: 25 tables x 8 people and 9 functions answer as before A11 step 2' as result;
rollback;
