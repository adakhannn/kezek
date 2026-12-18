-- The business role «Менеджер» (key manager) is retired, step 2 of 2 (owner's decision of 18 December 2026; step 1 is
-- 20261231330000_retire_manager_role_rights.sql, the functions).
--
-- 1. If any account still holds the role, the file stops and changes nothing: such a person has to be moved by a decision of the owner
--    first (to an administrator of branches or to nobody). On production there were 0 (17 December 2026).
-- 2. The row of public.roles with key manager is deleted. Deleted, not kept with a refusal on insert: a kept row is a role the platform
--    panel lists and offers, and the policies that still name the key would keep a live door. user_roles points at roles with
--    ON DELETE RESTRICT, so 1 is checked by the database too.
-- 3. A check on public.roles refuses the key manager, so the role cannot come back through the platform panel's editor of roles
--    (create or rename) or a hand-made insert. Without a row nobody can be given it: user_roles needs a role_id.
-- Not changed: rows of history that already name manager (business_role_applications.requested_role, booking_events.actor_role) keep
-- their values and checks; the site and the app show such a row as the old business-wide role «администратор».
--
-- Locks, until commit: ACCESS EXCLUSIVE on roles (a check that scans its 6 rows) and a read of user_roles and user_global_roles for the
-- foreign keys. Every policy that joins roles waits for milliseconds. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the
-- file rolls back whole, run it again.
--
-- Rollback, in one transaction (step 1 can stay, or be rolled back after this):
--   alter table public.roles drop constraint roles_key_not_manager;
--   insert into public.roles (id, key, name, description, is_system, scope)
--     values ('<the id printed by this file as a notice>', 'manager', 'Менеджер', 'Менеджер бизнеса', true, 'business');
--   (nothing refers to the old id after this file, so gen_random_uuid() works as well)
--   then supabase migration repair --status reverted 20261231330100.
--
-- Probe after applying: scripts/sql/probe-retire-manager-role.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '30s';

do $retire$
declare
    v_role uuid;
    v_holders integer;
begin
    select id into v_role from public.roles where key = 'manager';
    if v_role is null then
        raise notice 'retire manager: no role row';
        return;
    end if;
    select (select count(*) from public.user_roles where role_id = v_role)
         + (select count(*) from public.user_global_roles where role_id = v_role) into v_holders;
    if v_holders > 0 then
        raise exception 'retire manager: % accounts hold the role; move them first', v_holders;
    end if;
    raise notice 'retire manager: deleting the role row %', v_role;
    delete from public.roles where id = v_role;
end;
$retire$;

alter table public.roles add constraint roles_key_not_manager check (key <> 'manager');
comment on constraint roles_key_not_manager on public.roles is
    'The business role manager was retired on 18 December 2026: a business has its owner and administrators of branches. 20261231330100.';

commit;
