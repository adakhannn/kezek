-- Rollback of 20261231530000_drop_redundant_policies.sql (audit A11 step 3): the dropped policies and the changed expressions as they were,
-- generated on 22 December 2026 from pg_policies of a local database with every migration up to 20261231520100. Not a migration: run it by
-- hand, then supabase migration repair --status reverted 20261231530000.
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public;

-- branch_promotions
alter policy "Biz owners/admins/managers can manage branch promotions" on public.branch_promotions
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- business_daily_stats
alter policy "Business managers can view business_daily_stats" on public.business_daily_stats
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- business_hourly_load
alter policy "Business managers can view business_hourly_load" on public.business_hourly_load
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- client_promotion_usage
alter policy "Biz owners/admins/managers can view promotion usage" on public.client_promotion_usage
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- client_referrals
alter policy "Biz owners/admins/managers can view referrals" on public.client_referrals
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- client_visit_package_uses
alter policy "Biz can view visit package uses" on public.client_visit_package_uses
  using (((EXISTS ( SELECT 1
   FROM (client_visit_packages cvp
     JOIN visit_package_plans p ON ((p.id = cvp.plan_id)))
  WHERE ((cvp.id = client_visit_package_uses.client_visit_package_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text))))))) OR is_super_admin()));

-- client_visit_packages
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

-- reviews
create policy "reviews_select_self" on public.reviews as permissive for select to public
  using ((client_id = ( SELECT auth.uid() AS uid)));

-- staff_branch_assignments
alter policy "Business managers can manage staff_branch_assignments" on public.staff_branch_assignments
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- staff_schedule_rules
alter policy "Business managers can manage staff_schedule_rules" on public.staff_schedule_rules
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- staff_time_off
alter policy "Business managers can manage staff_time_off" on public.staff_time_off
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- visit_package_plans
alter policy "Biz owners/admins/managers can manage visit package plans" on public.visit_package_plans
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- working_hours
create policy "manage working hours by role" on public.working_hours as permissive for all to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND has_role(( SELECT auth.uid() AS uid), biz_id, 'owner'::text)))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND has_role(( SELECT auth.uid() AS uid), biz_id, 'owner'::text)));
alter policy "super_all" on public.working_hours
  using (is_super_admin())
  with check (is_super_admin());

-- staff_shifts
create policy "Staff shifts select own" on public.staff_shifts as permissive for select to authenticated
  using ((EXISTS ( SELECT 1
   FROM staff s
  WHERE ((s.id = staff_shifts.staff_id) AND (s.user_id = ( SELECT auth.uid() AS uid)) AND (s.is_active = true)))));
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

-- staff_shift_items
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

-- branches
create policy "super_all" on public.branches as permissive for all to public
  using (is_super_admin())
  with check (is_super_admin());
create policy "br_super_cud" on public.branches as permissive for all to public
  using (is_super_admin())
  with check (is_super_admin());
create policy "Super admins can manage all branches" on public.branches as permissive for all to authenticated
  using (is_super_admin())
  with check (is_super_admin());
create policy "manage branches by role" on public.branches as permissive for all to authenticated
  using ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));
create policy "br_super_select" on public.branches as permissive for select to public
  using (is_super_admin());
create policy "Business owners can view own branches" on public.branches as permissive for select to authenticated
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));
alter policy "Business owners can manage own branches" on public.branches
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- services
create policy "super_all" on public.services as permissive for all to public
  using (is_super_admin())
  with check (is_super_admin());
create policy "Super admins can manage all services" on public.services as permissive for all to authenticated
  using (is_super_admin())
  with check (is_super_admin());
create policy "manage services by role" on public.services as permissive for all to authenticated
  using ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));
create policy "Business owners can view own services" on public.services as permissive for select to authenticated
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));
create policy "Public can view active services" on public.services as permissive for select to anon, authenticated
  using (((active = true) AND (biz_id IN ( SELECT businesses.id
   FROM businesses
  WHERE (businesses.is_approved = true)))));
alter policy "Business owners can manage own services" on public.services
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- staff
create policy "super_all" on public.staff as permissive for all to public
  using (is_super_admin())
  with check (is_super_admin());
create policy "Super admins can manage all staff" on public.staff as permissive for all to authenticated
  using (is_super_admin())
  with check (is_super_admin());
create policy "manage staff by role" on public.staff as permissive for all to authenticated
  using ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));
create policy "Business owners can view own staff" on public.staff as permissive for select to authenticated
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));
create policy "staff_srv_cascade_upd" on public.staff as permissive for update to public
  using ((( SELECT auth.role() AS role) = 'service_role'::text))
  with check (true);
alter policy "Business owners can manage own staff" on public.staff
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

-- user_roles
create policy "me: select my roles" on public.user_roles as permissive for select to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)));
create policy "roles_select_self" on public.user_roles as permissive for select to public
  using ((( SELECT auth.uid() AS uid) = user_id));

-- businesses
create policy "super_all" on public.businesses as permissive for all to public
  using (is_super_admin())
  with check (is_super_admin());
create policy "biz_super_cud" on public.businesses as permissive for all to public
  using (is_super_admin())
  with check (is_super_admin());
create policy "biz_super_select" on public.businesses as permissive for select to public
  using (is_super_admin());
create policy "read approved businesses" on public.businesses as permissive for select to public
  using ((is_approved = true));
alter policy "Business owners can view own businesses" on public.businesses
  using (((owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = businesses.id) AND (r.key = 'owner'::text)))) OR is_super_admin()));
alter policy "Super admins can manage all businesses" on public.businesses
  using (is_super_admin())
  with check (is_super_admin());

-- booking_services
alter policy "Business owners can view booking_services" on public.booking_services
  using ((EXISTS ( SELECT 1
   FROM bookings b
  WHERE ((b.id = booking_services.booking_id) AND ((b.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin())))));
alter policy "Super admins can manage all booking_services" on public.booking_services
  using (is_super_admin())
  with check (is_super_admin());

-- bookings
alter policy "Business owners can view own bookings" on public.bookings
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR is_super_admin()));

commit;
