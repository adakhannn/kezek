-- Probe of 20261231770000_sold_package_keeps_the_known_name: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (two synthetic businesses,
-- their people, visits and sales), always rolled back at the end; it locks no existing row and sends nothing. Prints «PROBE OK …» as a
-- notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-sold-package-name.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '15s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_named uuid := gen_random_uuid(); v_booked uuid := gen_random_uuid(); v_phoned uuid := gen_random_uuid();
    v_listed uuid := gen_random_uuid(); v_again uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_nameless uuid := gen_random_uuid(); v_new uuid := gen_random_uuid(); v_known uuid := gen_random_uuid(); v_guest uuid := gen_random_uuid();
    v_biz uuid := gen_random_uuid(); v_other uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_far uuid := gen_random_uuid();
    v_staff uuid := gen_random_uuid(); v_away uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid(); v_trim uuid := gen_random_uuid();
    v_plan uuid := gen_random_uuid(); v_far_plan uuid := gen_random_uuid(); v_digits text := lpad((random() * 999999)::bigint::text, 6, '0'); v_user record; v_case record; v_when text; v_sold jsonb; v_card jsonb;
    c_sale constant text := 'public.sell_visit_package(uuid,uuid,uuid,uuid,text,uuid,uuid,boolean,numeric,text,text)';
begin
    if has_function_privilege('anon', c_sale, 'execute') or has_function_privilege('authenticated', c_sale, 'execute')
       or not has_function_privilege('service_role', c_sale, 'execute')
       or has_function_privilege('anon', 'private.account_name_in_business(uuid,uuid)', 'execute')
       or has_function_privilege('authenticated', 'private.account_name_in_business(uuid,uuid)', 'execute')
       or has_function_privilege('service_role', 'private.account_name_in_business(uuid,uuid)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;
    -- The name the salon knows the client by is not for the client's own session; the rest of the package is.
    if has_column_privilege('authenticated', 'public.client_visit_packages', 'client_name', 'select') or has_column_privilege('anon', 'public.client_visit_packages', 'client_name', 'select')
       or not has_column_privilege('authenticated', 'public.client_visit_packages', 'remaining_visits', 'select')
       or not has_column_privilege('service_role', 'public.client_visit_packages', 'client_name', 'select') then
        raise exception 'PROBE: who reads the name on a sold package';
    end if;

    -- Accounts without a name in the profile, all but the owner and the first; some have a confirmed phone.
    for v_user in select * from (values (v_owner, 'Владелец', null), (v_named, '  Имя из профиля ', null), (v_booked, null, null), (v_phoned, ' ', '9965501' || right(v_digits, 5)),
        (v_listed, null, '9965502' || right(v_digits, 5)), (v_again, null, null), (v_master, null, null), (v_nameless, '', null), (v_new, null, '9965503' || right(v_digits, 5)),
        (v_known, null, '9965504' || right(v_digits, 5)), (v_guest, null, '9965505' || right(v_digits, 5))) u(id, name, phone) loop
        insert into auth.users(id, aud, role, email, phone, phone_confirmed_at)
            values (v_user.id, 'authenticated', 'authenticated', 'probe-' || v_user.id || '@example.invalid', v_user.phone, case when v_user.phone is not null then now() end);
        insert into public.profiles(id, full_name) values (v_user.id, v_user.name) on conflict (id) do update set full_name = excluded.full_name;
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved)
        values (v_biz, v_owner, 'Probe name', 'probe-' || left(v_biz::text, 13), false), (v_other, v_owner, 'Probe other', 'probe-' || left(v_other::text, 13), false);
    insert into public.user_roles(user_id, role_id, biz_id) select v_owner, r.id, b from public.roles r, unnest(array[v_biz, v_other]) b where r.key = 'owner' on conflict do nothing;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', true), (v_far, v_other, 'Probe', true);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active, user_id) values (v_staff, v_biz, v_branch, 'Probe', true, v_master), (v_away, v_other, v_far, 'Probe', true, null);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active)
        values (v_cut, v_biz, v_branch, 'Probe', 30, 0, 0, true), (v_trim, v_other, v_far, 'Probe', 30, 0, 0, true);
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff, v_branch, current_date - 60), (v_other, v_away, v_far, current_date - 60);
    insert into public.visit_package_plans(id, biz_id, name_ru, visit_count, validity_days, discount_type, discount_value)
        values (v_plan, v_biz, 'Probe', 5, 30, 'percent', 10), (v_far_plan, v_other, 'Probe', 5, 30, 'percent', 10);
    -- Cancelled visits of the past: they hold no time and ask for no schedule. The salon next door knows everybody by another name.
    insert into public.bookings(biz_id, branch_id, staff_id, service_id, client_id, client_name, client_phone, status, start_at, end_at)
        select v_biz, v_branch, v_staff, v_cut, b.client, b.name, b.phone, 'cancelled'::public.booking_status, now() - b.days * interval '1 day', now() - b.days * interval '1 day' + interval '30 minutes'
          from (values (v_named, 'Имя из записи', null, 1), (v_booked, 'Прежнее имя', null, 9), (v_booked, ' Имя последней записи ', null, 5), (v_booked, ' ', null, 3), (v_booked, null, null, 2),
                       (v_phoned, null, null, 1), (null, 'Имя гостя', '0550 1' || right(v_digits, 5), 20), (null, 'Имя до входа', '0550 5' || right(v_digits, 5), 20), (v_listed, null, null, 1), (v_master, 'Имя мастера', null, 4), (v_nameless, null, null, 1)) b(client, name, phone, days)
        union all
        select v_other, v_far, v_away, v_trim, a, 'Имя у соседей', null, 'cancelled'::public.booking_status, now() - interval '1 day', now() - interval '1 day' + interval '30 minutes'
          from unnest(array[v_named, v_booked, v_phoned, v_listed, v_again, v_master, v_nameless, v_new]) a;
    insert into public.business_clients(biz_id, phone_e164, imported_name, imported_at)
        values (v_biz, '+9965502' || right(v_digits, 5), 'Имя из списка', now()), (v_biz, '+9965504' || right(v_digits, 5), 'Имя по номеру', now()), (v_other, '+9965503' || right(v_digits, 5), 'Имя у соседей', now());
    insert into public.client_visit_packages(client_id, client_name, plan_id, remaining_visits, visits_total, valid_until, purchased_at)
        values (v_again, 'Имя с прошлого пакета', v_plan, 0, 5, current_date - 10, now() - interval '40 days'), (v_again, 'Имя у соседей', v_far_plan, 0, 5, current_date - 10, now() - interval '20 days');

    -- card: when the card of the account opens. The last three are found by phone at the desk: their first visit here is still ahead.
    for v_case in select * from (values ('with a profile', v_named, 'before', 'Имя из профиля', null), ('booked by name', v_booked, 'before', 'Имя последней записи', null), ('a guest before', v_phoned, 'before', 'Имя гостя', null),
        ('from the owner''s list', v_listed, 'before', 'Имя из списка', null), ('with a package before', v_again, 'before', 'Имя с прошлого пакета', null), ('a master', v_master, 'never', 'Имя мастера', null),
        ('without a name', v_nameless, 'before', null, null), ('never here', v_new, 'after', null, '3'), ('known by phone', v_known, 'after', 'Имя по номеру', '4'), ('a guest until now', v_guest, 'after', 'Имя до входа', '5')) c(who, id, card, name, phone) loop
        if private.account_name_in_business(v_biz, v_case.id) is distinct from v_case.name then
            raise exception 'PROBE: the client % is «%»', v_case.who, private.account_name_in_business(v_biz, v_case.id);
        end if;
        foreach v_when in array array['before', 'after'] loop
            -- The card calls the client the same: asked before the sale, so that the name on this package does not answer for itself.
            if v_case.card = v_when then
                perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_owner::text, true), set_config('role', 'authenticated', true);
                v_card := public.business_client_card(v_biz, 'a:' || v_case.id);
                perform set_config('role', 'postgres', true);
                if v_card -> 'client' ->> 'name' is distinct from v_case.name then raise exception 'PROBE: the card calls the client % «%»', v_case.who, v_card -> 'client' ->> 'name'; end if;
            end if;
            exit when v_when = 'after';
            v_sold := public.sell_visit_package(v_biz, v_owner, v_case.id, v_plan, p_branch_id => v_branch, p_request_id => gen_random_uuid(), p_client_phone => '+996550' || v_case.phone || right(v_digits, 5));
        end loop;
        if v_sold -> 'package' ->> 'client_name' is distinct from v_case.name then
            raise exception 'PROBE: the client % was sold to as «%»', v_case.who, v_sold -> 'package' ->> 'client_name';
        end if;
    end loop;

    raise notice 'PROBE OK: a package is sold under the name the client''s card shows, never under the name of another business';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: the name of a sold package; rolled back' else 'PROBE FAILED: see the error above' end as probe;
