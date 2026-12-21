-- Probe of 20261231510000_retire_admin_role: for the live database after it, and in CI on the full chain (scripts/test-booking-events-db.mjs).
-- Safe to run any time: short timeouts, only rows it creates itself (one synthetic business and its people), always rolled back at the end; it
-- locks no existing row and sends nothing. It shows that the old business-wide role admin cannot be given or created again, that the other
-- roles stay, and that an owner, a co-owner by the role owner, an administrator of a branch, a master and a client keep the rights they had.
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-retire-admin-role.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

-- What a statement answered: 'ok …' or the SQLSTATE of its refusal. For this session only.
create function pg_temp.said(p_sql text) returns text language plpgsql as $$
declare v_answer text;
begin
    execute p_sql into v_answer;
    return 'ok ' || coalesce(v_answer, 'null');
exception when others then return sqlstate;
end;
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_desk uuid := gen_random_uuid(); v_master uuid := gen_random_uuid();
    v_client uuid := gen_random_uuid(); v_outsider uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid();
    v_case record; v_text text; v_count integer;
begin
    -- 1. The role is gone and cannot come back; the others stay.
    if exists (select 1 from public.roles where key = 'admin') then
        raise exception 'PROBE: the role admin is still there';
    end if;
    if not exists (select 1 from pg_constraint where conrelid = 'public.roles'::regclass and conname = 'roles_key_not_admin' and convalidated) then
        raise exception 'PROBE: nothing refuses the key admin';
    end if;
    v_text := pg_temp.said($$insert into public.roles (key, name, scope) values ('admin', 'Администратор', 'business') returning key$$);
    if v_text <> '23514' then raise exception 'PROBE: a new role admin was answered %', v_text; end if;
    v_text := pg_temp.said($$update public.roles set key = 'admin' where key = 'client' returning key$$);
    if v_text <> '23514' then raise exception 'PROBE: renaming a role to admin was answered %', v_text; end if;
    if (select count(*) from public.roles where key in ('owner', 'staff', 'client', 'super_admin')) <> 4 then
        raise exception 'PROBE: another role went with admin';
    end if;

    -- 2. One business: the owner, a co-owner by the role, an administrator of the branch, a master, a client and a stranger.
    foreach v_user in array array[v_owner, v_coowner, v_desk, v_master, v_client, v_outsider] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit)
        values (v_biz, v_owner, 'Probe retire admin', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 5);
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe 1', true);
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, r.id from public.roles r where r.key = 'owner';
    insert into public.business_admins(biz_id, user_id, all_branches, granted_by) values (v_biz, v_desk, false, v_owner);
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_desk);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values (v_staff, v_biz, v_branch, 'Probe Master', v_master, true);

    -- Nobody can be given the role: there is no row to point at.
    insert into public.user_roles(user_id, biz_id, role_id) select v_outsider, v_biz, r.id from public.roles r where r.key = 'admin';
    get diagnostics v_count = row_count;
    if v_count <> 0 or exists (select 1 from public.user_roles where user_id = v_outsider) then
        raise exception 'PROBE: the role admin was given';
    end if;

    -- 3. The rights of everyone else, as before the migration.
    for v_case in select * from (values
        ('owner', v_owner, true, true, true, true, 'owner', true),
        ('co-owner', v_coowner, true, true, true, true, 'owner', true),
        ('administrator', v_desk, false, false, true, true, 'branch_admin', false),
        ('master', v_master, false, false, false, true, 'master', true),
        ('client', v_client, false, false, false, false, 'client', false),
        ('stranger', v_outsider, false, false, false, false, 'system', false)
    ) c(who, actor, finance, schedule, team, internal, actor_role, team_member) loop
        if public.finance_can_manage_business(v_case.actor, v_biz) is distinct from v_case.finance
           or public.schedule_actor_can_manage(v_case.actor, v_biz) is distinct from v_case.schedule
           or private.booking_team_access(v_case.actor, v_biz, v_branch) is distinct from v_case.team
           or public._internal_booking_actor_allowed(v_case.actor, v_biz, v_branch, v_staff) is distinct from v_case.internal
           or private.booking_actor_role(v_case.actor, v_biz, v_branch, v_client) is distinct from v_case.actor_role
           or private.is_business_team_member(v_biz, v_case.actor, null) is distinct from v_case.team_member then
            raise exception 'PROBE: the rights of the % changed', v_case.who;
        end if;
    end loop;
    -- The owner's side that is told about days off, supplies, cancel requests and moves: both owners.
    if (select array_agg(x order by x) from unnest(private.day_off_manager_ids(v_biz)) x) is distinct from (select array_agg(x order by x) from unnest(array[v_owner, v_coowner]) x) then
        raise exception 'PROBE: the recipients of the owner''s side changed';
    end if;

    raise notice 'PROBE OK: the role admin is gone and refused; owner, co-owner, administrator, master and client keep their rights';
end;
$probe$;

select 'PROBE OK: the role admin is gone and refused; owner, co-owner, administrator, master and client keep their rights' as result;
rollback;
