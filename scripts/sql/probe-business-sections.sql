-- Probe of 20261231180000_business_sections for the live database, after the migration. Safe to run any time: short
-- timeouts, only rows it creates itself (a synthetic owner, master, branch and business), always rolled back at the end.
-- It takes no lock on existing rows. Prints one line «PROBE OK …», or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-business-sections.sql
-- A client that runs one statement batch (the SQL editor) works too: the failure is an exception, the transaction is gone.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_stranger uuid := gen_random_uuid(); v_biz uuid := gen_random_uuid();
    v_real bigint; v_json jsonb; v_denied boolean;
begin
    -- Shape: RLS on, clients reach nothing, the service role reads and calls.
    if not (select c.relrowsecurity from pg_class c where c.oid = 'public.business_sections'::regclass) then
        raise exception 'PROBE: RLS is off';
    end if;
    if has_table_privilege('anon', 'public.business_sections', 'select,insert,update,delete')
       or has_table_privilege('authenticated', 'public.business_sections', 'select,insert,update,delete')
       or has_function_privilege('anon', 'public.set_business_section(uuid,text,boolean,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.set_business_section(uuid,text,boolean,uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.business_sections_for_member(uuid,uuid,uuid)', 'execute')
       or has_table_privilege('service_role', 'public.business_sections', 'insert,update,delete')
       or not has_table_privilege('service_role', 'public.business_sections', 'select')
       or not has_function_privilege('service_role', 'public.set_business_section(uuid,text,boolean,uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.business_sections_for_member(uuid,uuid,uuid)', 'execute') then
        raise exception 'PROBE: grants differ';
    end if;
    select count(*) into v_real from public.business_sections;

    insert into auth.users(id, aud, role, email) values
        (v_owner, 'authenticated', 'authenticated', 'probe-' || v_owner || '@example.invalid'),
        (v_stranger, 'authenticated', 'authenticated', 'probe-' || v_stranger || '@example.invalid');
    insert into public.businesses(id, owner_id, name, slug, is_approved)
        values (v_biz, v_owner, 'Probe sections', 'probe-' || left(v_biz::text, 13), false);

    if private.business_section_on(v_biz, 'supplies') is not true then raise exception 'PROBE: a missing row is not on'; end if;
    v_json := public.set_business_section(v_biz, 'supplies', false, v_owner);
    if (v_json ->> 'is_on')::boolean or private.business_section_on(v_biz, 'supplies') then raise exception 'PROBE: not switched off'; end if;
    if not private.business_section_on(v_biz, 'reports') then raise exception 'PROBE: another section changed'; end if;
    v_json := public.business_sections_for_member(v_owner, v_biz);
    if not (v_json ->> 'can_edit')::boolean or jsonb_array_length(v_json -> 'rows') is distinct from 1 then raise exception 'PROBE: member read %', v_json; end if;
    v_denied := false;
    begin perform public.set_business_section(v_biz, 'supplies', true, v_stranger); exception when insufficient_privilege then v_denied := true; end;
    if not v_denied then raise exception 'PROBE: a stranger switched a section'; end if;
    v_denied := false;
    begin perform public.business_sections_for_member(v_stranger, v_biz); exception when insufficient_privilege then v_denied := true; end;
    if not v_denied then raise exception 'PROBE: a stranger read the sections'; end if;
    perform public.set_business_section(v_biz, 'supplies', true, v_owner);
    if not private.business_section_on(v_biz, 'supplies') then raise exception 'PROBE: not switched on again'; end if;
    if pg_get_functiondef('public.enqueue_supply_reminders(integer)'::regprocedure) not like '%business_section_on(sr.biz_id, ''supplies'')%' then
        raise exception 'PROBE: the reminders do not check the section';
    end if;
    if (select count(*) from public.business_sections where biz_id <> v_biz) <> v_real then raise exception 'PROBE: other rows changed'; end if;
    raise notice 'PROBE OK: grants, missing row = on, owner only, off and on, reminders; rows of real businesses: %', v_real;
end;
$probe$;

rollback;
