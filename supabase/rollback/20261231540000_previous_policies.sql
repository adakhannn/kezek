-- Rollback of 20261231540000_hidden_services_visibility.sql: the one policy it replaced, as it was. Not a migration: run it by hand, then
-- supabase migration repair --status reverted 20261231540000.
begin;
set local lock_timeout = '800ms';
drop policy if exists "Public can view active services" on public.services;
drop policy if exists "Clients can view services of own bookings" on public.services;
drop policy if exists "Members can view services of own business" on public.services;
create policy "read services of approved business" on public.services for select to public
    using ((exists (select 1 from public.businesses b where b.id = services.biz_id and b.is_approved = true))
        or (exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.biz_id = services.biz_id)));
drop function if exists private.viewer_booked_service(uuid);
commit;
