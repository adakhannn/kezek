-- A service the salon switched off is visible only to the people who need it: the third table of 20261119080000_inactive_rows_visibility.sql
-- (branches and staff got the same rule in November). Found on 22 December 2026 while cleaning the policies (audit A11).
--
-- "read services of approved business" let anyone, anon included, read every service of an approved business, the switched-off ones with
-- their draft prices too. The site and the app never show them (every public query asks for active = true), but a direct request to the
-- database returned them. Now:
--   the public reads the active services of an approved business;
--   a client also reads the services of their own bookings, hidden later or not: the history of the cabinet and of the app embeds the name
--   with the client's own session (bookings.service_id and booking_services.service_id);
--   the owner (businesses.owner_id), anyone with a role in the business and its masters read all of its services, approved or not.
-- Writing does not change. service_staff_select reads services with the caller's own rights, so who performs a hidden service is hidden too.
--
-- The client rule goes through a SECURITY DEFINER helper, as viewer_booked_branch: a policy that queried bookings directly would recurse.
-- Locks: ACCESS EXCLUSIVE on services for milliseconds; lock_timeout 800 ms, if the table is busy the file rolls back whole.
-- Rollback: supabase/rollback/20261231540000_previous_policies.sql. Probe: scripts/sql/probe-hidden-services.sql.
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';

create or replace function private.viewer_booked_service(p_service_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select exists (select 1 from public.bookings b where b.client_id = auth.uid() and b.service_id = p_service_id)
        or exists (select 1 from public.bookings b join public.booking_services bs on bs.booking_id = b.id
                    where b.client_id = auth.uid() and bs.service_id = p_service_id);
$$;
revoke all on function private.viewer_booked_service(uuid) from public;
grant execute on function private.viewer_booked_service(uuid) to authenticated;

drop policy if exists "read services of approved business" on public.services;
drop policy if exists "Public can view active services" on public.services;
create policy "Public can view active services" on public.services
    for select to anon, authenticated
    using (active = true and biz_id in (select b.id from public.businesses b where b.is_approved = true));
drop policy if exists "Clients can view services of own bookings" on public.services;
create policy "Clients can view services of own bookings" on public.services
    for select to authenticated
    using (private.viewer_booked_service(id));
drop policy if exists "Members can view services of own business" on public.services;
create policy "Members can view services of own business" on public.services
    for select to authenticated
    using (
        exists (select 1 from public.businesses b where b.id = services.biz_id and b.owner_id = (select auth.uid()))
        or exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.biz_id = services.biz_id)
        or exists (select 1 from public.staff s where s.user_id = (select auth.uid()) and s.biz_id = services.biz_id)
    );

commit;
