-- The old business role «Администратор» (key admin) is retired, step 1 of 2 (audit A11, docs/AUDIT_2026-12-21.md), the same way as
-- manager (20261231330000, 20261231330100). The role was business-wide and opened money; nobody has been given it since the site and the
-- app stopped offering it (apps/web/src/lib/businessMemberRoleKeys.ts). A business has its owner and administrators of chosen branches
-- (20261231300000, business_admins and branch_admins, docs/ADMINISTRATOR.md), which are not this role.
--
-- 1. If any account still holds the role, the file stops and changes nothing: such a person has to be moved by a decision of the owner
--    first (to an administrator of branches, to a co-owner or to nobody). On production there were 0 (21 December 2026: 0 rows of
--    user_roles, 0 of user_global_roles, 0 business_role_applications asking for it).
-- 2. The row of public.roles with key admin is deleted. user_roles points at roles with ON DELETE RESTRICT (1 is checked by the database
--    too); user_global_roles cascades, and has 0 such rows.
-- 3. A check on public.roles refuses the key admin, so the role cannot come back through the platform panel's editor of roles or a
--    hand-made insert. Without a row nobody can be given it: user_roles needs a role_id.
-- Not changed: rows of history that name admin (booking_events.actor_role, business_role_applications.requested_role) keep their values
-- and checks; the site and the app show them as the old business-wide role «администратор». The key super_admin is another role.
--
-- Step 2 (later, not here): the key is still named in policies and functions. After this file no row of roles can have it, so each such
-- branch is dead (never true), and rewriting them here would lock the busiest tables for nothing. Live on 21 December 2026:
--   34 policies   booking_services «Business owners can view booking_services»; bookings «Business owners can view own bookings»;
--                 branch_promotions «Biz owners/admins/managers can manage branch promotions»; branches «Business owners can manage own
--                 branches», «Business owners can view own branches», «manage branches by role»; business_daily_stats and
--                 business_hourly_load «Business managers can view …»; businesses «Business owners can view own businesses», «manage
--                 businesses by role»; client_promotion_usage «Biz owners/admins/managers can view promotion usage»; client_referrals
--                 «Biz owners/admins/managers can view referrals»; client_visit_package_uses «Biz can view visit package uses»;
--                 client_visit_packages «Biz can manage client visit packages»; service_staff «Business owners can manage service_staff»,
--                 «manage service_staff by role», service_staff_read, service_staff_write; services «Business owners can manage own
--                 services», «Business owners can view own services», «manage services by role»; staff «Business owners can manage own
--                 staff», «Business owners can view own staff», «manage staff by role»; staff_branch_assignments, staff_schedule_rules,
--                 staff_time_off «Business managers can manage …»; staff_shift_items «Business owners can manage staff shift items»;
--                 staff_shifts «Business owners can manage staff shifts»; staff_time_off_requests staff_time_off_requests_select_owner;
--                 user_roles user_roles_manage_by_biz_admin; visit_package_plans «Biz owners/admins/managers can manage visit package
--                 plans»; working_hours «manage working hours by role», «manage working_hours by role».
--   20 functions  private.booking_actor_role, client_card_resolve, client_chat_can_answer, day_off_manager_ids, is_business_team_member,
--                 is_business_team_phone, report_client_keys, staff_removal_guard, staff_rights_follow_card, team_recipient_allowed;
--                 public.booking_cancel_request_notice, booking_move_notice, branch_admins_effective, business_clients_page,
--                 business_sections_for_member, compute_staff_rankings, finance_can_manage_business, has_branch_admin, members_of_biz,
--                 schedule_actor_can_manage.
--   The key manager (retired 20261231330100) is still in 37 policies and 12 functions the same way. Step 2 rewrites both, one policy per
--   action (A11), with bodies copied from supabase/generated/function-definitions.sql.
--
-- Locks, until commit: ACCESS EXCLUSIVE on roles (a check that scans its 5 rows) and a read of user_roles and user_global_roles for the
-- foreign keys. Every policy that joins roles waits for milliseconds. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the
-- file rolls back whole, run it again. The old site and app work on this database: nobody held the role.
--
-- Rollback, in one transaction:
--   alter table public.roles drop constraint roles_key_not_admin;
--   insert into public.roles (id, key, name, description, is_system, scope)
--     values ('<the id printed by this file as a notice>', 'admin', '<name and description printed by this file>', true, 'business');
--   (nothing refers to the old id after this file, so gen_random_uuid() works as well)
--   then supabase migration repair --status reverted 20261231510000.
--
-- Probe after applying: scripts/sql/probe-retire-admin-role.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '30s';

do $retire$
declare
    v_role public.roles%rowtype;
    v_holders integer;
begin
    select * into v_role from public.roles where key = 'admin';
    if v_role.id is null then
        raise notice 'retire admin: no role row';
        return;
    end if;
    select (select count(*) from public.user_roles where role_id = v_role.id)
         + (select count(*) from public.user_global_roles where role_id = v_role.id) into v_holders;
    if v_holders > 0 then
        raise exception 'retire admin: % accounts hold the role; move them first', v_holders;
    end if;
    raise notice 'retire admin: deleting the role row % (name %, description %, is_system %, scope %)',
        v_role.id, v_role.name, v_role.description, v_role.is_system, v_role.scope;
    delete from public.roles where id = v_role.id;
end;
$retire$;

alter table public.roles add constraint roles_key_not_admin check (key <> 'admin');
comment on constraint roles_key_not_admin on public.roles is
    'The old business-wide role admin was retired on 21 December 2026 (audit A11): a business has its owner and administrators of branches. 20261231510000.';

commit;
