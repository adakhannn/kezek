-- Probe of 20261231210000_sections_packages_promotions for the live database, after the migration. Safe to run any time:
-- short timeouts, only rows it creates itself (a synthetic owner, client, business, branch, service, master, package and
-- promotions), always rolled back at the end. It takes no lock on existing rows. Prints «PROBE OK …» as a notice and
-- as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-sections-packages-promotions.sql
-- A client that runs one statement batch (the SQL editor) works too: the failure is an exception, the transaction is gone.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_biz uuid := gen_random_uuid();
    v_branch uuid := gen_random_uuid(); v_plan uuid := gen_random_uuid(); v_package uuid := gen_random_uuid();
    v_promo uuid := gen_random_uuid();
    v_real bigint; v_active bigint; v_stops bigint; v_json jsonb; v_refused integer := 0; v_case text;
begin
    -- Shape: RLS on, clients reach nothing, four triggers (the fourth is of 20261231930000_gift_certificates).
    if not (select c.relrowsecurity from pg_class c where c.oid = 'public.promotion_section_stops'::regclass) then
        raise exception 'PROBE: RLS is off';
    end if;
    if has_table_privilege('anon', 'public.promotion_section_stops', 'select,insert,update,delete')
       or has_table_privilege('authenticated', 'public.promotion_section_stops', 'select,insert,update,delete')
       or has_table_privilege('service_role', 'public.promotion_section_stops', 'insert,update,delete')
       or has_function_privilege('authenticated', 'public.business_section_obligations(uuid)', 'execute')
       or has_function_privilege('anon', 'public.init_business_sections(uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.init_business_sections(uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.business_section_obligations(uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.init_business_sections(uuid)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;
    if (select count(*) from pg_trigger t where t.tgname like 'enforce_section_on_%' and not t.tgisinternal and t.tgenabled = 'O') <> 4 then
        raise exception 'PROBE: triggers differ';
    end if;
    select count(*) into v_real from public.business_sections;
    select count(*) into v_active from public.branch_promotions where is_active;
    select count(*) into v_stops from public.promotion_section_stops;

    insert into auth.users(id, aud, role, email) values
        (v_owner, 'authenticated', 'authenticated', 'probe-' || v_owner || '@example.invalid'),
        (v_client, 'authenticated', 'authenticated', 'probe-' || v_client || '@example.invalid');
    insert into public.businesses(id, owner_id, name, slug, is_approved)
        values (v_biz, v_owner, 'Probe sections', 'probe-' || left(v_biz::text, 13), false);
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe', false);
    insert into public.visit_package_plans(id, biz_id, name_ru, visit_count, validity_days, discount_type, discount_value)
        values (v_plan, v_biz, 'Probe', 5, 30, 'percent', 10);
    insert into public.client_visit_packages(id, client_id, plan_id, remaining_visits, visits_total, valid_until)
        values (v_package, v_client, v_plan, 5, 5, current_date + 30);
    insert into public.branch_promotions(id, biz_id, branch_id, promotion_type, params, title_ru)
        values (v_promo, v_biz, v_branch, 'first_visit_discount', '{"discount_percent": 10}', 'Probe');

    v_json := public.business_section_obligations(v_biz);
    if (v_json ->> 'packages', v_json ->> 'package_clients', v_json ->> 'package_visits', v_json ->> 'promotions') is distinct from ('1', '1', '5', '1') then
        raise exception 'PROBE: counts %', v_json;
    end if;
    perform public.set_business_section(v_biz, 'visit_packages', false, v_owner);
    perform public.set_business_section(v_biz, 'promotions', false, v_owner);
    if (select is_active from public.branch_promotions where id = v_promo) or not exists (select 1 from public.promotion_section_stops where promotion_id = v_promo) then
        raise exception 'PROBE: the promotion was not stopped';
    end if;
    if not (select is_active from public.visit_package_plans where id = v_plan) then raise exception 'PROBE: the package type changed'; end if;
    foreach v_case in array array['sale', 'plan', 'promotion', 'restart'] loop
        begin
            if v_case = 'sale' then
                insert into public.client_visit_packages(client_id, plan_id, remaining_visits, visits_total, valid_until) values (v_client, v_plan, 5, 5, current_date + 30);
            elsif v_case = 'plan' then
                insert into public.visit_package_plans(biz_id, name_ru, visit_count, validity_days, discount_type, discount_value) values (v_biz, 'New', 5, 30, 'percent', 10);
            elsif v_case = 'promotion' then
                insert into public.branch_promotions(biz_id, branch_id, promotion_type, params, title_ru) values (v_biz, v_branch, 'first_visit_discount', '{"discount_percent": 10}', 'New');
            else
                update public.branch_promotions set is_active = true where id = v_promo;
            end if;
        exception when sqlstate 'PT409' then
            if sqlerrm = 'SECTION_OFF' then v_refused := v_refused + 1; end if;
        end;
    end loop;
    if v_refused <> 4 then raise exception 'PROBE: only % of 4 new rows were refused', v_refused; end if;
    -- What the client holds is still used, and the owner may still close it.
    update public.client_visit_packages set remaining_visits = 4 where id = v_package;
    perform public.set_business_section(v_biz, 'promotions', true, v_owner);
    perform public.set_business_section(v_biz, 'visit_packages', true, v_owner);
    if (select is_active from public.branch_promotions where id = v_promo) then raise exception 'PROBE: the promotion started by itself'; end if;
    -- An edit of the stopped promotion keeps the mark, a restart clears it: stopped by its own switch, it promises nothing.
    update public.branch_promotions set is_active = false, title_ru = 'Probe 2' where id = v_promo;
    if not exists (select 1 from public.promotion_section_stops where promotion_id = v_promo) then raise exception 'PROBE: an edit cleared the stop'; end if;
    update public.branch_promotions set is_active = true where id = v_promo;
    if exists (select 1 from public.promotion_section_stops where promotion_id = v_promo) then raise exception 'PROBE: a restart kept the stop'; end if;

    delete from public.business_sections where biz_id = v_biz;
    perform public.init_business_sections(v_biz);
    if (select string_agg(section, ',' order by section) from public.business_sections where biz_id = v_biz and not is_on) is distinct from 'gift_certificates,supplies,visit_packages' then
        raise exception 'PROBE: defaults of a new business differ';
    end if;
    if (select count(*) from public.business_sections where biz_id <> v_biz) <> v_real
       or (select count(*) from public.branch_promotions where is_active and biz_id <> v_biz) <> v_active
       or (select count(*) from public.promotion_section_stops where promotion_id <> v_promo) <> v_stops then
        raise exception 'PROBE: other rows changed';
    end if;
    raise notice 'PROBE OK: grants, triggers, counts, promotions stopped, 4 new rows refused, a restart clears the stop, a sold package still used, defaults; section rows of real businesses: %', v_real;
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: sections, packages, promotions; rolled back' else 'PROBE FAILED: see the error above' end as probe;
