-- Probe of 20261231270000_management_rights_follow_owner: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (synthetic accounts, two
-- businesses, their cards and one visit), always rolled back at the end; it locks no existing row. Prints «PROBE OK …» as a notice
-- and as the result row, or stops at the first failed check. The notice also counts the owners without the role owner: 0 is right.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-management-rights.sql
-- A client that runs one statement batch (the SQL editor) works too: the failure is an exception, the transaction is gone.
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_manager uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_desk uuid := gen_random_uuid();
    v_master uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_other_owner uuid := gen_random_uuid();
    v_biz uuid := gen_random_uuid(); v_other_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_branch2 uuid := gen_random_uuid(); v_other_branch uuid := gen_random_uuid();
    v_owner_card uuid := gen_random_uuid(); v_admin_card uuid := gen_random_uuid(); v_desk_card uuid := gen_random_uuid(); v_master_card uuid := gen_random_uuid(); v_other_card uuid := gen_random_uuid();
    v_service uuid := gen_random_uuid(); v_booking uuid := gen_random_uuid(); v_user uuid; v_start timestamptz; v_case text; v_message text; v_count integer;
begin
    -- Grants and policies: no client session inserts branches, no policy of staff or whatsapp_messages asks for a branch admin.
    if has_table_privilege('anon', 'public.branches', 'insert') or has_any_column_privilege('anon', 'public.branches', 'insert')
       or has_table_privilege('authenticated', 'public.branches', 'insert') or has_any_column_privilege('authenticated', 'public.branches', 'insert')
       or not has_table_privilege('service_role', 'public.branches', 'insert') or not has_table_privilege('authenticated', 'public.branches', 'select') then
        raise exception 'PROBE: grants of branches differ';
    end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('staff', 'whatsapp_messages')
                  and coalesce(qual, '') || coalesce(with_check, '') like '%branch_admin%') then
        raise exception 'PROBE: a policy still relies on a branch admin';
    end if;
    -- grant_branch_admin and revoke_branch_admin are there until 20261231300000 (probe-administrators.sql checks that they are gone).
    if to_regprocedure('public.grant_branch_admin(uuid,uuid)') is not null and (has_function_privilege('anon', 'public.grant_branch_admin(uuid,uuid)', 'execute')
       or has_function_privilege('anon', 'public.revoke_branch_admin(uuid,uuid)', 'execute')
       or not has_function_privilege('authenticated', 'public.grant_branch_admin(uuid,uuid)', 'execute')) then
        raise exception 'PROBE: grants of the branch commands differ';
    end if;
    if has_function_privilege('authenticated', 'private.staff_rights_follow_card()', 'execute')
       or has_function_privilege('authenticated', 'private.staff_removal_guard()', 'execute') then
        raise exception 'PROBE: grants of functions differ';
    end if;

    -- The guard names the same columns as the trigger that takes the rights: staff_guard_client_write answers a moved card first.
    if (select count(*) from pg_trigger t where t.tgrelid = 'public.staff'::regclass and t.tgname in ('staff_removal_guard', 'staff_rights_follow_card')
           and t.tgenabled = 'O' and (select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid = t.tgrelid and a.attnum = any(t.tgattr))
               = array['biz_id', 'is_active', 'user_id']
           and (t.tgname <> 'staff_removal_guard' or pg_get_triggerdef(t.oid) like '%new.biz_id IS DISTINCT FROM old.biz_id%')) <> 2 then
        raise exception 'PROBE: the triggers of staff differ';
    end if;

    foreach v_user in array array[v_owner, v_manager, v_admin, v_desk, v_master, v_client, v_other_owner] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz, v_owner, 'Probe rights', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 2),
        (v_other_biz, v_other_owner, 'Probe other', 'probe-' || left(v_other_biz::text, 13), false, 'Asia/Bishkek', 1);
    -- Where the billing is launched (prod) the free plan allows two masters and one branch: a trial of a bigger plan.
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select v_biz, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values
        (v_branch, v_biz, 'Probe 1', true), (v_branch2, v_biz, 'Probe 2', true), (v_other_branch, v_other_biz, 'Probe other', true);
    insert into public.user_roles(user_id, biz_id, role_id)
        select x.user_id, x.biz_id, r.id from (values (v_owner, v_biz, 'owner'), (v_other_owner, v_other_biz, 'owner')) x(user_id, biz_id, key) join public.roles r on r.key = x.key
        on conflict do nothing;
    -- The manager is an administrator of all branches here and in the other business, the admin one of the second branch with a card: the
    -- business-wide role admin they held before was retired in 20261231510000 (audit A11), and nobody else manages a business but its owners.
    insert into public.business_admins(biz_id, user_id, all_branches, granted_by) values (v_biz, v_manager, true, v_owner), (v_other_biz, v_manager, true, v_other_owner);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (v_owner_card, v_biz, v_branch, 'Probe Owner', v_owner, true), (v_admin_card, v_biz, v_branch, 'Probe Admin', v_admin, true),
        (v_desk_card, v_biz, v_branch, 'Probe Desk', v_desk, true), (v_master_card, v_biz, v_branch, 'Probe Master', v_master, true),
        (v_other_card, v_other_biz, v_other_branch, 'Probe Desk elsewhere', v_desk, true);
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_desk), (v_branch2, v_desk), (v_other_branch, v_desk),
        (v_branch, v_manager), (v_branch2, v_manager), (v_other_branch, v_manager), (v_branch2, v_admin);
    insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active)
        values (v_service, v_biz, v_branch, 'Стрижка', 'Чач кыркуу', 'Haircut', 30, 100, 100, true);
    v_start := ((now() at time zone 'Asia/Bishkek')::date + 2 + time '10:00') at time zone 'Asia/Bishkek';
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
        select v_biz, v_branch, d, '[{"start":"08:00","end":"22:00"}]', '[]' from generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from)
        values (v_biz, v_master_card, v_branch, (now() at time zone 'Asia/Bishkek')::date);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_master_card, v_biz, v_branch, 'week', (now() at time zone 'Asia/Bishkek')::date, jsonb_object_agg(d::text, jsonb_build_object('intervals', '[{"start":"08:00","end":"22:00"}]'::jsonb, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name)
        values (v_booking, v_biz, v_branch, v_service, v_master_card, v_start, v_start + interval '30 minutes', 'confirmed', v_client, 'Probe Client');
    insert into public.whatsapp_messages(whatsapp_message_id, from_phone, message_type, message_text, message_timestamp, biz_id)
        values ('probe-' || v_booking, '+996555000111', 'text', 'probe', now(), v_biz);

    -- Direct requests of a signed-in manager and branch admin.
    foreach v_case in array array['manager grants', 'manager revokes', 'manager removes the branch admin', 'manager removes the admin',
        'manager removes the owner card', 'manager moves the admin card', 'manager inserts a branch', 'owner inserts a branch', 'admin grants', 'other owner grants'] loop
        continue when to_regprocedure('public.grant_branch_admin(uuid,uuid)') is null and (v_case like '%grants' or v_case = 'manager revokes');
        v_user := case when v_case like 'manager%' then v_manager when v_case like 'admin%' then v_admin when v_case like 'owner%' then v_owner else v_other_owner end;
        perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true),
                set_config('request.jwt.claim.sub', v_user::text, true);
        v_message := null;
        begin
            set local role authenticated;
            case v_case
                when 'manager grants', 'admin grants', 'other owner grants' then perform public.grant_branch_admin(v_branch, v_master);
                when 'manager revokes' then perform public.revoke_branch_admin(v_branch, v_desk);
                when 'manager removes the branch admin' then update public.staff set is_active = false where id = v_desk_card;
                when 'manager removes the admin' then update public.staff set is_active = false where id = v_admin_card;
                when 'manager removes the owner card' then update public.staff set user_id = null where id = v_owner_card;
                when 'manager moves the admin card' then update public.staff set biz_id = v_other_biz where id = v_admin_card;
                else insert into public.branches(biz_id, name) values (v_biz, 'Probe 3');
            end case;
            -- An administrator has no policy of staff: the row is not even seen.
            get diagnostics v_count = row_count;
            if v_count = 0 and v_case like 'manager%' and v_case not like '%branch' then v_message := 'NOT_SEEN'; end if;
        exception when insufficient_privilege then v_message := sqlerrm;
        end;
        reset role;
        if v_message is null or v_message not similar to (case when v_case like '%branch' then '%permission denied%' when v_case like '%moves the admin card' then '(STAFF_REMOVAL_OWNER_ONLY|STAFF_FIELD_READ_ONLY|NOT_SEEN)'
            when v_case like '%removes%' then '(STAFF_REMOVAL_OWNER_ONLY|NOT_SEEN)' else 'BRANCH_ADMIN_FORBIDDEN' end) then
            raise exception 'PROBE: % was answered with %', v_case, v_message;
        end if;
    end loop;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_desk, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_desk::text, true);
    set local role authenticated;
    update public.staff set full_name = 'Probe renamed' where id = v_master_card;
    get diagnostics v_count = row_count;
    if v_count <> 0 or exists (select 1 from public.whatsapp_messages where biz_id = v_biz) then
        raise exception 'PROBE: a branch admin edits a card or reads the messages of the business';
    end if;
    reset role;

    -- The owner gives and takes a branch, switches off own card and still reads the bookings and the messages.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_owner::text, true);
    set local role authenticated;
    if to_regprocedure('public.grant_branch_admin(uuid,uuid)') is not null then
        perform public.grant_branch_admin(v_branch, v_master);
        perform public.revoke_branch_admin(v_branch, v_master);
    end if;
    update public.staff set is_active = false where id = v_owner_card;
    get diagnostics v_count = row_count;
    if v_count <> 1 or not exists (select 1 from public.bookings where id = v_booking) or not exists (select 1 from public.whatsapp_messages where biz_id = v_biz) then
        raise exception 'PROBE: the owner without a card does not read the business';
    end if;
    reset role;
    if not exists (select 1 from public.businesses where id = v_biz and owner_id = v_owner)
       or (select array_agg(r.key order by r.key) from public.user_roles u join public.roles r on r.id = u.role_id where u.user_id = v_owner and u.biz_id = v_biz)
           is distinct from array['owner']::text[] then
        raise exception 'PROBE: the owner lost a role or kept the role staff';
    end if;

    -- Nothing taken from anyone so far; then the branch admin is dismissed (service role, like the site) and refused at once.
    if (select count(*) from public.branch_admins where user_id = v_desk) <> 3 or not public._internal_booking_actor_allowed(v_desk, v_biz, v_branch, v_master_card) then
        raise exception 'PROBE: the branch admin lost rights too early';
    end if;
    update public.staff set full_name = 'Probe Desk 2', branch_id = v_branch where id = v_desk_card;
    if (select count(*) from public.branch_admins where user_id = v_desk) <> 3 then raise exception 'PROBE: an ordinary edit took the branches'; end if;
    update public.staff set is_active = false where id = v_desk_card;
    if (select array_agg(branch_id) from public.branch_admins where user_id = v_desk) is distinct from array[v_other_branch]
       or exists (select 1 from public.user_roles u where u.user_id = v_desk and u.biz_id = v_biz)
       or not exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id where u.user_id = v_desk and u.biz_id = v_other_biz and r.key = 'staff') then
        raise exception 'PROBE: a dismissal kept rights here or took them in the other business';
    end if;
    foreach v_case in array array['create', 'cancel', 'move'] loop
        v_message := null;
        begin
            if v_case = 'create' then
                perform public.create_internal_booking_request(gen_random_uuid(), jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'staff_id', v_master_card,
                    'service_id', v_service, 'mode', 'simple', 'duration_min', 30, 'start_at', v_start + interval '2 hours', 'client_name', 'Probe'), v_desk);
            elsif v_case = 'cancel' then perform public.cancel_booking_by_business(v_booking, v_biz, v_desk, 'mistake', null);
            else perform public.move_booking_by_business(gen_random_uuid(), v_booking, v_biz, v_desk, v_master_card, v_start + interval '3 hours', 'mistake');
            end if;
        exception when insufficient_privilege then v_message := sqlerrm;
        end;
        if v_message is distinct from 'BOOKING_FORBIDDEN' then raise exception 'PROBE: % of a dismissed branch admin: %', v_case, v_message; end if;
    end loop;

    -- A right given after the dismissal is a separate decision; a closed or deleted card takes manager and admin, here only.
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_desk);
    update public.staff set is_active = false, full_name = 'Probe Desk 3' where id = v_desk_card;
    if not exists (select 1 from public.branch_admins where branch_id = v_branch and user_id = v_desk) then raise exception 'PROBE: a later right was taken'; end if;
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_admin);
    perform public.delete_staff_without_history(v_biz, v_admin_card);
    if exists (select 1 from public.branch_admins where user_id = v_admin)
       or exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id where u.user_id = v_admin and u.biz_id = v_biz and r.key <> 'client') then
        raise exception 'PROBE: a deleted card left rights';
    end if;
    insert into public.staff(biz_id, branch_id, full_name, user_id, is_active) values (v_biz, v_branch, 'Probe Manager', v_manager, true);
    update public.staff set is_active = false where biz_id = v_biz and user_id = v_manager;
    if exists (select 1 from public.business_admins where user_id = v_manager and biz_id = v_biz)
       or exists (select 1 from public.branch_admins where user_id = v_manager and branch_id in (v_branch, v_branch2))
       or not exists (select 1 from public.business_admins where user_id = v_manager and biz_id = v_other_biz)
       or not exists (select 1 from public.branch_admins where user_id = v_manager and branch_id = v_other_branch) then
        raise exception 'PROBE: the card form left the administrator or took them in the other business';
    end if;

    select count(*) into v_count from public.businesses b where b.owner_id is not null and not exists (
        select 1 from public.user_roles u join public.roles r on r.id = u.role_id where u.biz_id = b.id and u.user_id = b.owner_id and r.key = 'owner');
    raise notice 'PROBE OK: rights go with the card, only the owner gives and takes them, the owner keeps the business, another business is untouched; owners without the role owner: %', v_count;
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: management rights; rolled back' else 'PROBE FAILED: see the error above' end as probe;
