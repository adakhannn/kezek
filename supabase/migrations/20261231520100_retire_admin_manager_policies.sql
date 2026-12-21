-- The retired business roles admin (20261231510000) and manager (20261231330000, 20261231330100) leave the RLS policies, step 2 of audit
-- A11 (docs/AUDIT_2026-12-21.md), part 2 of 2; part 1 is 20261231520000_retire_admin_manager_functions.sql. No row of public.roles can
-- have either key (roles_key_not_admin, roles_key_not_manager), so every condition that names them is never true. This file changes no
-- right of a live role: the owner (businesses.owner_id), a co-owner (the role owner), an administrator of branches (business_admins,
-- branch_admins), a master (staff), a client and a super administrator read, update and delete the same rows as before
-- (scripts/sql/probe-a11-step2.sql: 25 tables x 8 people, before and after).
--
-- 1. 35 policies on 24 tables only lose the dead keys (alter policy: same name, command and roles; the expressions are the live ones from
--    pg_policies). For example r.key = ANY (ARRAY['owner', 'admin', 'manager']) becomes r.key = 'owner', and has_role('admin', biz_id) and
--    has_role('manager', biz_id) leave an OR.
-- 2. service_staff had 7 overlapping permissive policies (3 for all commands by an owner, 2 for super administrators, 2 for reading); they
--    become one per action: service_staff_select (to public: an approved business, any member of the business, and everyone who may
--    change), service_staff_insert, service_staff_update, service_staff_delete (to authenticated: an owner of the service's business, an
--    owner of the master's business, a super administrator). Permissive policies of one command are joined by OR, for USING and WITH CHECK
--    separately, so the union is the same set of rows; the restrictive kezek_lifecycle_access stays. The old service_staff_write and
--    service_staff_read were subsets of the owner policy; super_all was to public, but is_super_admin() is false without auth.uid().
-- Not changed: the other overlaps (working_hours, branches, businesses, services, staff, staff_shifts and others still have two or more
-- permissive policies per command) are step 3 of A11.
--
-- Locks, until commit: ACCESS EXCLUSIVE on the 25 tables whose policies change, for milliseconds each. The quiet tables come first and the
-- busiest last (working_hours, branches, services, staff, user_roles, businesses, booking_services, bookings), so those are held for the
-- shortest time. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if a table is busy the file rolls back whole, run it again; apply in a
-- quiet minute. The old site and app work on the database after this file and the new site on the database before it: the rights are the
-- same.
--
-- Rollback, in one transaction: section 2 and 3 of supabase/rollback/20261231520000_previous_definitions.sql (the 35 policies and the 7
-- service_staff policies as they were, generated from pg_policies of a local database with every migration up to 20261231510000), then
-- supabase migration repair --status reverted 20261231520100.
--
-- Probe after applying: scripts/sql/probe-a11-step2.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public;

-- 1. Policies that only lose the dead keys (35); names and commands stay. Quiet tables first.

alter policy "Biz owners/admins/managers can manage branch promotions" on public.branch_promotions
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business owners and managers can delete branch working hours" on public.branch_working_hours
  using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))))))));

alter policy "Business owners and managers can insert branch working hours" on public.branch_working_hours
  with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))))))));

alter policy "Business owners and managers can select branch working hours" on public.branch_working_hours
  using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))))))));

alter policy "Business owners and managers can update branch working hours" on public.branch_working_hours
  using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))))))))
  with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))))))));

alter policy "Business managers can view business_daily_stats" on public.business_daily_stats
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business managers can view business_hourly_load" on public.business_hourly_load
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Biz owners/admins/managers can view promotion usage" on public.client_promotion_usage
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Biz owners/admins/managers can view referrals" on public.client_referrals
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Biz can view visit package uses" on public.client_visit_package_uses
  using (((EXISTS ( SELECT 1
   FROM (client_visit_packages cvp
     JOIN visit_package_plans p ON ((p.id = cvp.plan_id)))
  WHERE ((cvp.id = client_visit_package_uses.client_visit_package_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text))))))) OR is_super_admin()));

alter policy "Biz can manage client visit packages" on public.client_visit_packages
  using (((EXISTS ( SELECT 1
   FROM visit_package_plans p
  WHERE ((p.id = client_visit_packages.plan_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text))))))) OR is_super_admin()))
  with check (((EXISTS ( SELECT 1
   FROM visit_package_plans p
  WHERE ((p.id = client_visit_packages.plan_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text))))))) OR is_super_admin()));

alter policy "Managers can view audit log for their biz" on public.finance_settings_audit_log
  using ((EXISTS ( SELECT 1
   FROM user_roles_with_user ur
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = finance_settings_audit_log.biz_id) AND (ur.role_key = 'owner'::text)))));

alter policy "Business managers can manage staff_branch_assignments" on public.staff_branch_assignments
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business managers can manage staff_schedule_rules" on public.staff_schedule_rules
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business owners can manage staff shift items" on public.staff_shift_items
  using (((EXISTS ( SELECT 1
   FROM (((staff_shifts sh
     JOIN staff s ON ((s.id = sh.staff_id)))
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((sh.id = staff_shift_items.shift_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((EXISTS ( SELECT 1
   FROM (((staff_shifts sh
     JOIN staff s ON ((s.id = sh.staff_id)))
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((sh.id = staff_shift_items.shift_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business owners can manage staff shifts" on public.staff_shifts
  using (((EXISTS ( SELECT 1
   FROM ((staff s
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((s.id = staff_shifts.staff_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((EXISTS ( SELECT 1
   FROM ((staff s
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((s.id = staff_shifts.staff_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business managers can manage staff_time_off" on public.staff_time_off
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "staff_time_off_requests_select_owner" on public.staff_time_off_requests
  using ((biz_id IN ( SELECT b.id
   FROM businesses b
  WHERE (b.owner_id = ( SELECT auth.uid() AS uid))
UNION ALL
 SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((r.id = ur.role_id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))));

alter policy "Biz owners/admins/managers can manage visit package plans" on public.visit_package_plans
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- 2. service_staff: 7 overlapping permissive policies become one per action.

drop policy "Business owners can manage service_staff" on public.service_staff;

drop policy "Super admins can manage all service_staff" on public.service_staff;

drop policy "manage service_staff by role" on public.service_staff;

drop policy "service_staff_write" on public.service_staff;

drop policy "super_all" on public.service_staff;

drop policy "read service_staff of approved business" on public.service_staff;

drop policy "service_staff_read" on public.service_staff;

create policy service_staff_select on public.service_staff as permissive for select to public
  using (exists (select 1 from public.services s join public.businesses b on b.id = s.biz_id where s.id = service_staff.service_id and b.is_approved = true)
      or exists (select 1 from public.user_roles ur join public.services s on s.id = service_staff.service_id
                 where ur.user_id = (select auth.uid()) and ur.biz_id = s.biz_id)
      or exists (select 1 from public.services svc join public.user_roles ur on ur.biz_id = svc.biz_id join public.roles r on r.id = ur.role_id
                 where svc.id = service_staff.service_id and ur.user_id = (select auth.uid()) and r.key = 'owner')
      or public.has_role('owner'::text, (select st.biz_id from public.staff st where st.id = service_staff.staff_id))
      or (select public.is_super_admin()));

create policy service_staff_insert on public.service_staff as permissive for insert to authenticated
  with check (exists (select 1 from public.services svc join public.user_roles ur on ur.biz_id = svc.biz_id join public.roles r on r.id = ur.role_id
                 where svc.id = service_staff.service_id and ur.user_id = (select auth.uid()) and r.key = 'owner')
      or public.has_role('owner'::text, (select st.biz_id from public.staff st where st.id = service_staff.staff_id))
      or (select public.is_super_admin()));

create policy service_staff_update on public.service_staff as permissive for update to authenticated
  using (exists (select 1 from public.services svc join public.user_roles ur on ur.biz_id = svc.biz_id join public.roles r on r.id = ur.role_id
                 where svc.id = service_staff.service_id and ur.user_id = (select auth.uid()) and r.key = 'owner')
      or public.has_role('owner'::text, (select st.biz_id from public.staff st where st.id = service_staff.staff_id))
      or (select public.is_super_admin()))
  with check (exists (select 1 from public.services svc join public.user_roles ur on ur.biz_id = svc.biz_id join public.roles r on r.id = ur.role_id
                 where svc.id = service_staff.service_id and ur.user_id = (select auth.uid()) and r.key = 'owner')
      or public.has_role('owner'::text, (select st.biz_id from public.staff st where st.id = service_staff.staff_id))
      or (select public.is_super_admin()));

create policy service_staff_delete on public.service_staff as permissive for delete to authenticated
  using (exists (select 1 from public.services svc join public.user_roles ur on ur.biz_id = svc.biz_id join public.roles r on r.id = ur.role_id
                 where svc.id = service_staff.service_id and ur.user_id = (select auth.uid()) and r.key = 'owner')
      or public.has_role('owner'::text, (select st.biz_id from public.staff st where st.id = service_staff.staff_id))
      or (select public.is_super_admin()));

-- 3. The rest of section 1: the busiest tables last (16 policies), bookings at the very end.

alter policy "manage working hours by role" on public.working_hours
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_role(( SELECT auth.uid() AS uid), biz_id, 'owner'::text))))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_role(( SELECT auth.uid() AS uid), biz_id, 'owner'::text))));

alter policy "manage working_hours by role" on public.working_hours
  using ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "Business owners can manage own branches" on public.branches
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business owners can view own branches" on public.branches
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "manage branches by role" on public.branches
  using ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "Business owners can manage own services" on public.services
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business owners can view own services" on public.services
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "manage services by role" on public.services
  using ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "Business owners can manage own staff" on public.staff
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "Business owners can view own staff" on public.staff
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "manage staff by role" on public.staff
  using ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "user_roles_manage_by_biz_admin" on public.user_roles
  using ((has_role('owner'::text, biz_id)))
  with check ((has_role('owner'::text, biz_id)));

alter policy "Business owners can view own businesses" on public.businesses
  using (((owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = businesses.id) AND (r.key = 'owner'::text)))) OR is_super_admin()));

alter policy "manage businesses by role" on public.businesses
  using ((has_role('owner'::text, id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "Business owners can view booking_services" on public.booking_services
  using ((EXISTS ( SELECT 1
   FROM bookings b
  WHERE ((b.id = booking_services.booking_id) AND ((b.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin())))));

alter policy "Business owners can view own bookings" on public.bookings
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

commit;
