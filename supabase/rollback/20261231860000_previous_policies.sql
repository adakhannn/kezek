-- Rollback of 20261231860000_lighter_row_policies.sql (bug B-104): the functions and policies as they were, generated on 29 December 2026
-- from the catalogue of a local database with every migration up to 20261231850000. Not a migration: run it by hand, then
-- supabase migration repair --status reverted 20261231860000. Safe to run twice. If a table is busy it ends at once with «could not obtain
-- lock» and changes nothing: run it again.
begin;
do $$
begin
    if to_regprocedure('public.api_connection_ready()') is not null then
        raise exception 'Roll back 20261231880000_api_connections_stay_ready first: its function asks the lists private.viewer_*_ids() that leave here';
    end if;
end $$;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public;
lock table public.reviews, public.service_staff, public.user_roles, public.branches, public.services, public.staff, public.businesses,
    public.booking_services, public.bookings in access exclusive mode nowait;

-- The checks of who the viewer is, as they were: in sql, planned anew at every call.
CREATE OR REPLACE FUNCTION public.user_lifecycle_access_allowed()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select auth.uid() is null or exists (
    select 1 from auth.users u where u.id=auth.uid() and coalesce(u.banned_until,now())<=now()
      and not exists(select 1 from public.user_suspensions s where s.user_id=u.id)
      and (not exists(select 1 from public.user_lifecycle_commands c where c.user_id=u.id)
        or exists(select 1 from auth.sessions s where s.user_id=u.id and s.id::text=auth.jwt()->>'session_id'))
  );
$function$
;

CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 select auth.uid() is not null and (
  exists(select 1 from public.user_global_roles g join public.roles r on r.id=g.role_id
   where g.user_id=auth.uid() and r.scope='platform' and r.key='super_admin')
  or exists(select 1 from public.super_admins_legacy l where l.user_id=auth.uid())
  or exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id
   where u.user_id=auth.uid() and u.biz_id is null and r.key='super_admin')
 );
$function$
;

CREATE OR REPLACE FUNCTION public.has_role(p_role_key text, p_biz_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists(
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and r.key = p_role_key
      and (p_biz_id is null and ur.biz_id is null or ur.biz_id = p_biz_id)
  );
$function$
;

-- The helpers the lists replaced.
CREATE OR REPLACE FUNCTION private.viewer_booked_branch(p_branch_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select exists (select 1 from public.bookings b where b.branch_id = p_branch_id and b.client_id = auth.uid());
$function$
;

CREATE OR REPLACE FUNCTION private.viewer_booked_staff(p_staff_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select exists (select 1 from public.bookings b where b.staff_id = p_staff_id and b.client_id = auth.uid());
$function$
;

CREATE OR REPLACE FUNCTION private.viewer_booked_service(p_service_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select exists (select 1 from public.bookings b where b.client_id = auth.uid() and b.service_id = p_service_id)
        or exists (select 1 from public.bookings b join public.booking_services bs on bs.booking_id = b.id
                    where b.client_id = auth.uid() and bs.service_id = p_service_id);
$function$
;
revoke all on function private.viewer_booked_branch(uuid), private.viewer_booked_staff(uuid), private.viewer_booked_service(uuid) from public;
grant execute on function private.viewer_booked_branch(uuid), private.viewer_booked_staff(uuid), private.viewer_booked_service(uuid) to authenticated;

drop policy if exists "Who sees the booking can view its services" on public.booking_services;
drop policy if exists "Business owners can view booking_services" on public.booking_services;
create policy "Business owners can view booking_services" on public.booking_services
    for select to authenticated
    using ((EXISTS ( SELECT 1
   FROM bookings b
  WHERE ((b.id = booking_services.booking_id) AND ((b.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin))))));
drop policy if exists "Clients can view own booking_services" on public.booking_services;
create policy "Clients can view own booking_services" on public.booking_services
    for select to authenticated
    using ((EXISTS ( SELECT 1
   FROM bookings b
  WHERE ((b.id = booking_services.booking_id) AND (b.client_id = ( SELECT auth.uid() AS uid))))));
drop policy if exists "Staff can view booking_services" on public.booking_services;
create policy "Staff can view booking_services" on public.booking_services
    for select to authenticated
    using ((EXISTS ( SELECT 1
   FROM (bookings b
     JOIN staff s ON ((s.id = b.staff_id)))
  WHERE ((b.id = booking_services.booking_id) AND (s.user_id = ( SELECT auth.uid() AS uid)) AND (s.is_active = true)))));

alter policy "Users can select own reviews" on public.reviews
    using (((client_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM ((bookings b
     JOIN staff s ON ((s.id = b.staff_id)))
     JOIN businesses biz ON ((biz.id = s.biz_id)))
  WHERE ((b.id = reviews.booking_id) AND (biz.owner_id = ( SELECT auth.uid() AS uid)))))));
alter policy service_staff_select on public.service_staff
    using (((EXISTS ( SELECT 1
   FROM (services s
     JOIN businesses b ON ((b.id = s.biz_id)))
  WHERE ((s.id = service_staff.service_id) AND (b.is_approved = true)))) OR (EXISTS ( SELECT 1
   FROM (user_roles ur
     JOIN services s ON ((s.id = service_staff.service_id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = s.biz_id)))) OR (EXISTS ( SELECT 1
   FROM ((services svc
     JOIN user_roles ur ON ((ur.biz_id = svc.biz_id)))
     JOIN roles r ON ((r.id = ur.role_id)))
  WHERE ((svc.id = service_staff.service_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR has_role('owner'::text, ( SELECT st.biz_id
   FROM staff st
  WHERE (st.id = service_staff.staff_id))) OR ( SELECT is_super_admin() AS is_super_admin)));
alter policy user_roles_manage_by_biz_admin on public.user_roles
    using (has_role('owner'::text, biz_id))
    with check (has_role('owner'::text, biz_id));
alter policy user_roles_manage_super on public.user_roles
    using (has_role('super_admin'::text, NULL::uuid))
    with check (has_role('super_admin'::text, NULL::uuid));
alter policy user_roles_select_self_or_super on public.user_roles
    using ((has_role('super_admin'::text, NULL::uuid) OR (( SELECT auth.uid() AS uid) = user_id)));
alter policy "Business owners can manage own branches" on public.branches
    using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
    with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));
alter policy "Clients can view branches of own bookings" on public.branches
    using (private.viewer_booked_branch(id));
alter policy "Members can view branches of own business" on public.branches
    using (((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branches.biz_id) AND (b.owner_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1
   FROM user_roles ur
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = branches.biz_id)))) OR (EXISTS ( SELECT 1
   FROM staff s
  WHERE ((s.user_id = ( SELECT auth.uid() AS uid)) AND (s.biz_id = branches.biz_id))))));
alter policy "Business owners can manage own services" on public.services
    using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
    with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));
alter policy "Clients can view services of own bookings" on public.services
    using (private.viewer_booked_service(id));
alter policy "Members can view services of own business" on public.services
    using (((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = services.biz_id) AND (b.owner_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1
   FROM user_roles ur
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = services.biz_id)))) OR (EXISTS ( SELECT 1
   FROM staff s
  WHERE ((s.user_id = ( SELECT auth.uid() AS uid)) AND (s.biz_id = services.biz_id))))));
alter policy "Business owners can manage own staff" on public.staff
    using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)))
    with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));
alter policy "Clients can view staff of own bookings" on public.staff
    using (private.viewer_booked_staff(id));
alter policy "Members can view staff of own business" on public.staff
    using (((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = staff.biz_id) AND (b.owner_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1
   FROM user_roles ur
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = staff.biz_id))))));
alter policy "Business owners can view own businesses" on public.businesses
    using (((owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = businesses.id) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));
alter policy "manage businesses by role" on public.businesses
    using ((has_role('owner'::text, id) OR has_role('super_admin'::text, NULL::uuid)))
    with check ((has_role('owner'::text, id) OR has_role('super_admin'::text, NULL::uuid)));
alter policy "Business owners can view own bookings" on public.bookings
    using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT is_super_admin() AS is_super_admin)));
alter policy "Staff can view own bookings" on public.bookings
    using ((EXISTS ( SELECT 1
   FROM staff s
  WHERE ((s.id = bookings.staff_id) AND (s.user_id = ( SELECT auth.uid() AS uid)) AND (s.is_active = true)))));

drop function if exists private.viewer_owner_biz_ids();
drop function if exists private.viewer_role_biz_ids();
drop function if exists private.viewer_owned_biz_ids();
drop function if exists private.viewer_staff_biz_ids();
drop function if exists private.viewer_active_staff_ids();
drop function if exists private.viewer_booked_branch_ids();
drop function if exists private.viewer_booked_staff_ids();
drop function if exists private.viewer_booked_service_ids();

commit;
