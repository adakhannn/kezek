-- Audit A11 step 3 (docs/AUDIT_2026-12-21.md): row policies that only repeat another policy go away, and the super administrator check
-- runs once per query. No right of anyone changes (scripts/sql/probe-a11-step2.sql: 25 tables x 8 people, before and after).
--
-- 1. 25 permissive policies are dropped. Permissive policies of one command are joined by OR, and a policy for all commands also counts
--    for reading, so a policy whose condition is a part of another one's for the same people adds nothing; the comment at each drop names
--    the policy that already covers it. Facts used: is_super_admin() is false without auth.uid(), so a super policy to public covers no
--    more than one to authenticated; has_role('super_admin', null) is one of the three cases of is_super_admin(); has_role('owner', x) is
--    the same join of user_roles and roles as "biz_id in (...)" (biz_id is NOT NULL in branches, services, staff and working_hours).
-- 2. 22 policies call is_super_admin() inside a scalar subquery: Postgres then asks it once per query, not once per row (alter policy: same
--    name, command and roles, the rest of the expression is the live one from pg_policies).
-- The overlaps that stay are different people (an owner, a master, a client, the public) and are kept apart on purpose: one long OR would
-- be harder to read and no cheaper. The restrictive kezek_lifecycle_access policies are not touched.
--
-- Locks, until commit: ACCESS EXCLUSIVE on 22 tables for milliseconds, quiet tables first, the busiest last. lock_timeout 800 ms: if a table
-- is busy the file rolls back whole, run it again in a quiet minute. Old and new versions of the site and the app work on both sides.
--
-- Rollback: supabase/rollback/20261231530000_previous_policies.sql, then supabase migration repair --status reverted 20261231530000.
-- Probe after applying: scripts/sql/probe-a11-step2.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public;

-- branch_promotions
alter policy "Biz owners/admins/managers can manage branch promotions" on public.branch_promotions
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- business_daily_stats
alter policy "Business managers can view business_daily_stats" on public.business_daily_stats
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- business_hourly_load
alter policy "Business managers can view business_hourly_load" on public.business_hourly_load
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- client_promotion_usage
alter policy "Biz owners/admins/managers can view promotion usage" on public.client_promotion_usage
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- client_referrals
alter policy "Biz owners/admins/managers can view referrals" on public.client_referrals
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- client_visit_package_uses
alter policy "Biz can view visit package uses" on public.client_visit_package_uses
  using (((EXISTS ( SELECT 1
   FROM (client_visit_packages cvp
     JOIN visit_package_plans p ON ((p.id = cvp.plan_id)))
  WHERE ((cvp.id = client_visit_package_uses.client_visit_package_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text))))))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- client_visit_packages
alter policy "Biz can manage client visit packages" on public.client_visit_packages
  using (((EXISTS ( SELECT 1
   FROM visit_package_plans p
  WHERE ((p.id = client_visit_packages.plan_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text))))))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((EXISTS ( SELECT 1
   FROM visit_package_plans p
  WHERE ((p.id = client_visit_packages.plan_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text))))))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- reviews
drop policy "reviews_select_self" on public.reviews; -- covered by Users can select own reviews

-- staff_branch_assignments
alter policy "Business managers can manage staff_branch_assignments" on public.staff_branch_assignments
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- staff_schedule_rules
alter policy "Business managers can manage staff_schedule_rules" on public.staff_schedule_rules
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- staff_time_off
alter policy "Business managers can manage staff_time_off" on public.staff_time_off
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- visit_package_plans
alter policy "Biz owners/admins/managers can manage visit package plans" on public.visit_package_plans
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- working_hours
drop policy "manage working hours by role" on public.working_hours; -- covered by manage working_hours by role
alter policy "super_all" on public.working_hours
  using (( SELECT is_super_admin() AS is_super_admin))
  with check (( SELECT is_super_admin() AS is_super_admin));

-- staff_shifts
drop policy "Staff shifts select own" on public.staff_shifts; -- covered by Staff shifts modify own
alter policy "Business owners can manage staff shifts" on public.staff_shifts
  using (((EXISTS ( SELECT 1
   FROM ((staff s
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((s.id = staff_shifts.staff_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((EXISTS ( SELECT 1
   FROM ((staff s
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((s.id = staff_shifts.staff_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- staff_shift_items
alter policy "Business owners can manage staff shift items" on public.staff_shift_items
  using (((EXISTS ( SELECT 1
   FROM (((staff_shifts sh
     JOIN staff s ON ((s.id = sh.staff_id)))
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((sh.id = staff_shift_items.shift_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((EXISTS ( SELECT 1
   FROM (((staff_shifts sh
     JOIN staff s ON ((s.id = sh.staff_id)))
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((sh.id = staff_shift_items.shift_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- branches
drop policy "super_all" on public.branches; -- covered by Business owners can manage own branches
drop policy "br_super_cud" on public.branches; -- covered by Business owners can manage own branches
drop policy "Super admins can manage all branches" on public.branches; -- covered by Business owners can manage own branches
drop policy "manage branches by role" on public.branches; -- covered by Business owners can manage own branches
drop policy "br_super_select" on public.branches; -- covered by Business owners can manage own branches
drop policy "Business owners can view own branches" on public.branches; -- covered by Business owners can manage own branches
alter policy "Business owners can manage own branches" on public.branches
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- services
drop policy "super_all" on public.services; -- covered by Business owners can manage own services
drop policy "Super admins can manage all services" on public.services; -- covered by Business owners can manage own services
drop policy "manage services by role" on public.services; -- covered by Business owners can manage own services
drop policy "Business owners can view own services" on public.services; -- covered by Business owners can manage own services
drop policy "Public can view active services" on public.services; -- covered by read services of approved business
alter policy "Business owners can manage own services" on public.services
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- staff
drop policy "super_all" on public.staff; -- covered by Business owners can manage own staff
drop policy "Super admins can manage all staff" on public.staff; -- covered by Business owners can manage own staff
drop policy "manage staff by role" on public.staff; -- covered by Business owners can manage own staff
drop policy "Business owners can view own staff" on public.staff; -- covered by Business owners can manage own staff
drop policy "staff_srv_cascade_upd" on public.staff; -- covered by srv_upd_staff (the same text)
alter policy "Business owners can manage own staff" on public.staff
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

-- user_roles
drop policy "me: select my roles" on public.user_roles; -- covered by user_roles_select_self_or_super
drop policy "roles_select_self" on public.user_roles; -- covered by user_roles_select_self_or_super

-- businesses
drop policy "super_all" on public.businesses; -- covered by Super admins can manage all businesses
drop policy "biz_super_cud" on public.businesses; -- covered by Super admins can manage all businesses
drop policy "biz_super_select" on public.businesses; -- covered by Super admins can manage all businesses
drop policy "read approved businesses" on public.businesses; -- covered by Public can view approved businesses
alter policy "Business owners can view own businesses" on public.businesses
  using (((owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = businesses.id) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));
alter policy "Super admins can manage all businesses" on public.businesses
  using (( SELECT is_super_admin() AS is_super_admin))
  with check (( SELECT is_super_admin() AS is_super_admin));

-- booking_services
alter policy "Business owners can view booking_services" on public.booking_services
  using ((EXISTS ( SELECT 1
   FROM bookings b
  WHERE ((b.id = booking_services.booking_id) AND ((b.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin))))));
alter policy "Super admins can manage all booking_services" on public.booking_services
  using (( SELECT is_super_admin() AS is_super_admin))
  with check (( SELECT is_super_admin() AS is_super_admin));

-- bookings
alter policy "Business owners can view own bookings" on public.bookings
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));

commit;
