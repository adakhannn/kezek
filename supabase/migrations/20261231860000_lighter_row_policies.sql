-- The row policies of the busiest tables ask who the viewer is once per query (bug B-104, 28 December 2026). No right of anyone changes.
--
-- What was slow: a policy that reads another protected table (bookings, staff, user_roles, businesses) drags the policies of that table into
-- every plan, and those drag the next ones. «Мои записи» asks one question about seven tables; its plan held 550 nested checks (104 now) and
-- took 135 ms and more to prepare on a laptop (15 now), again for every question. The answer itself takes 5-10 ms. When a few people pressed
-- at once, the two processors of the live database were busy with preparing only, and questions ended with 57014.
--
-- What changes:
-- 1. Lists of the viewer: private.viewer_*_ids() gather the businesses, masters, services and branches of the person who asks. They are
--    SECURITY DEFINER (no policies inside), take no arguments and answer only about auth.uid(); schema private is closed to the API, so
--    nobody can call them by name. A policy compares a column with a list in a scalar subquery: Postgres asks it once per query, never per
--    row (a function asked per row was tried and dropped: 20 000 rows took a second).
-- 2. The policies of bookings, booking_services, reviews, businesses, branches, services, staff, service_staff and user_roles use the lists.
--    Names, commands and roles stay, except booking_services: its three policies for reading (owner, client, master) become one, because
--    together they said «who sees the booking sees its services», and now it says so.
-- 3. user_lifecycle_access_allowed(), is_super_admin() and has_role(text, uuid) ask the same inside plpgsql: a function in sql is planned
--    anew at every call, plpgsql keeps the plan for the connection. The first one runs before every request of the API.
-- 4. private.viewer_booked_branch/staff/service(uuid) go: the lists replaced them, nothing else used them.
--
-- Two questions are no longer asked, so two answers get narrower; production has no such rows (29 December 2026): a link between a service and
-- a master of different businesses (possible only when an owner of both moves the service) was open to the owner of the master's business too,
-- and a role «owner» without a business opened the role rows without a business and every link. Rows asked for without ORDER BY may come in
-- another order: the plans are different.
--
-- Locks: ACCESS EXCLUSIVE on nine tables until commit, some 40 ms. All nine are taken at once and without waiting: if anybody is in one of
-- them, the file ends there and then («could not obtain lock») and nobody else waits; run it again. Taken one by one, they could deadlock
-- with a booking being made, and Postgres might have ended the booking. Old and new versions of the site and the app work on both sides.
--
-- Rollback: supabase/rollback/20261231860000_previous_policies.sql, then supabase migration repair --status reverted 20261231860000.
-- Probe before and after applying: scripts/sql/probe-a11-step2.sql (25 tables x 8 people, synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';
lock table public.reviews, public.service_staff, public.user_roles, public.branches, public.services, public.staff, public.businesses,
    public.booking_services, public.bookings in access exclusive mode nowait;

-- 1. The same questions as before, with plans that live as long as the connection.
create or replace function public.user_lifecycle_access_allowed()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if auth.uid() is null then return true; end if;
    return exists (
        select 1 from auth.users u where u.id = auth.uid() and coalesce(u.banned_until, now()) <= now()
            and not exists (select 1 from public.user_suspensions s where s.user_id = u.id)
            and (not exists (select 1 from public.user_lifecycle_commands c where c.user_id = u.id)
                or exists (select 1 from auth.sessions s where s.user_id = u.id and s.id::text = auth.jwt() ->> 'session_id'))
    );
end;
$$;

create or replace function public.is_super_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return auth.uid() is not null and (
        exists (select 1 from public.user_global_roles g join public.roles r on r.id = g.role_id
                 where g.user_id = auth.uid() and r.scope = 'platform' and r.key = 'super_admin')
        or exists (select 1 from public.super_admins_legacy l where l.user_id = auth.uid())
        or exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id
                    where u.user_id = auth.uid() and u.biz_id is null and r.key = 'super_admin')
    );
end;
$$;

create or replace function public.has_role(p_role_key text, p_biz_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
    return exists (
        select 1
          from public.user_roles ur
          join public.roles r on r.id = ur.role_id
         where ur.user_id = auth.uid()
           and r.key = p_role_key
           and (p_biz_id is null and ur.biz_id is null or ur.biz_id = p_biz_id)
    );
end;
$$;

-- 2. Lists of the viewer: always an array, empty for a visitor without an account.
create function private.viewer_owner_biz_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return array(select ur.biz_id from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = auth.uid() and ur.biz_id is not null and r.key = 'owner');
end;
$$;
comment on function private.viewer_owner_biz_ids() is 'Businesses where the viewer holds the role owner (the owner and co-owners).';

create function private.viewer_role_biz_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return array(select ur.biz_id from public.user_roles ur where ur.user_id = auth.uid() and ur.biz_id is not null);
end;
$$;
comment on function private.viewer_role_biz_ids() is 'Businesses where the viewer holds any role.';

create function private.viewer_owned_biz_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return array(select b.id from public.businesses b where b.owner_id = auth.uid());
end;
$$;
comment on function private.viewer_owned_biz_ids() is 'Businesses that name the viewer as their owner (businesses.owner_id).';

create function private.viewer_staff_biz_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return array(select s.biz_id from public.staff s where s.user_id = auth.uid());
end;
$$;
comment on function private.viewer_staff_biz_ids() is 'Businesses with a card of the viewer as a master, dismissed cards included.';

create function private.viewer_active_staff_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return array(select s.id from public.staff s where s.user_id = auth.uid() and s.is_active);
end;
$$;
comment on function private.viewer_active_staff_ids() is 'Cards of the viewer as a working master.';

create function private.viewer_booked_branch_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return array(select distinct b.branch_id from public.bookings b where b.client_id = auth.uid() and b.branch_id is not null);
end;
$$;
comment on function private.viewer_booked_branch_ids() is 'Branches of the viewer''s own bookings: the history keeps their names after they close.';

create function private.viewer_booked_staff_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return array(select distinct b.staff_id from public.bookings b where b.client_id = auth.uid() and b.staff_id is not null);
end;
$$;
comment on function private.viewer_booked_staff_ids() is 'Masters of the viewer''s own bookings: the history keeps their names after they leave.';

create function private.viewer_booked_service_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return array(select b.service_id from public.bookings b where b.client_id = auth.uid() and b.service_id is not null
                 union
                 select bs.service_id from public.bookings b join public.booking_services bs on bs.booking_id = b.id where b.client_id = auth.uid());
end;
$$;
comment on function private.viewer_booked_service_ids() is 'Services of the viewer''s own bookings: the history keeps their names after they are switched off.';

revoke all on function private.viewer_owner_biz_ids(), private.viewer_role_biz_ids(), private.viewer_owned_biz_ids(), private.viewer_staff_biz_ids(),
    private.viewer_active_staff_ids(), private.viewer_booked_branch_ids(), private.viewer_booked_staff_ids(), private.viewer_booked_service_ids() from public;
grant execute on function private.viewer_owner_biz_ids(), private.viewer_role_biz_ids(), private.viewer_owned_biz_ids(), private.viewer_staff_biz_ids(),
    private.viewer_active_staff_ids(), private.viewer_booked_branch_ids(), private.viewer_booked_staff_ids(), private.viewer_booked_service_ids() to authenticated;
-- service_staff_select is a policy for everyone, visitors included; for them the list is empty.
grant execute on function private.viewer_role_biz_ids() to anon;

-- 3. The policies, quiet tables first.
alter policy "Users can select own reviews" on public.reviews
    using (client_id = (select auth.uid())
        -- The owner of the master's business, if they see the booking: bookings and staff answer by their own policies.
        or exists (select 1 from public.bookings b join public.staff s on s.id = b.staff_id
                    where b.id = reviews.booking_id and s.biz_id = any ((select private.viewer_owned_biz_ids())::uuid[])));

alter policy service_staff_select on public.service_staff
    using (
        exists (
            select 1 from public.services s
             where s.id = service_staff.service_id
               and (exists (select 1 from public.businesses b where b.id = s.biz_id and b.is_approved = true)
                    or s.biz_id = any ((select private.viewer_role_biz_ids())::uuid[]))
        )
        or (select public.is_super_admin())
    );

alter policy user_roles_manage_by_biz_admin on public.user_roles
    using (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]))
    with check (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]));
alter policy user_roles_manage_super on public.user_roles
    using ((select public.has_role('super_admin', null::uuid)))
    with check ((select public.has_role('super_admin', null::uuid)));
alter policy user_roles_select_self_or_super on public.user_roles
    using (user_id = (select auth.uid()) or (select public.has_role('super_admin', null::uuid)));

alter policy "Business owners can manage own branches" on public.branches
    using (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.is_super_admin()))
    with check (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.is_super_admin()));
alter policy "Clients can view branches of own bookings" on public.branches
    using (id = any ((select private.viewer_booked_branch_ids())::uuid[]));
alter policy "Members can view branches of own business" on public.branches
    using (biz_id = any ((select private.viewer_owned_biz_ids())::uuid[])
        or biz_id = any ((select private.viewer_role_biz_ids())::uuid[])
        or biz_id = any ((select private.viewer_staff_biz_ids())::uuid[]));

alter policy "Business owners can manage own services" on public.services
    using (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.is_super_admin()))
    with check (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.is_super_admin()));
alter policy "Clients can view services of own bookings" on public.services
    using (id = any ((select private.viewer_booked_service_ids())::uuid[]));
alter policy "Members can view services of own business" on public.services
    using (biz_id = any ((select private.viewer_owned_biz_ids())::uuid[])
        or biz_id = any ((select private.viewer_role_biz_ids())::uuid[])
        or biz_id = any ((select private.viewer_staff_biz_ids())::uuid[]));

alter policy "Business owners can manage own staff" on public.staff
    using (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.is_super_admin()))
    with check (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.is_super_admin()));
alter policy "Clients can view staff of own bookings" on public.staff
    using (id = any ((select private.viewer_booked_staff_ids())::uuid[]));
alter policy "Members can view staff of own business" on public.staff
    using (biz_id = any ((select private.viewer_owned_biz_ids())::uuid[])
        or biz_id = any ((select private.viewer_role_biz_ids())::uuid[]));

alter policy "Business owners can view own businesses" on public.businesses
    using (owner_id = (select auth.uid())
        or id = any ((select private.viewer_owner_biz_ids())::uuid[])
        or (select public.is_super_admin()));
alter policy "manage businesses by role" on public.businesses
    using (id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.has_role('super_admin', null::uuid)))
    with check (id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.has_role('super_admin', null::uuid)));

drop policy "Business owners can view booking_services" on public.booking_services;
drop policy "Clients can view own booking_services" on public.booking_services;
drop policy "Staff can view booking_services" on public.booking_services;
create policy "Who sees the booking can view its services" on public.booking_services
    for select to authenticated
    using (exists (select 1 from public.bookings b where b.id = booking_services.booking_id));

alter policy "Business owners can view own bookings" on public.bookings
    using (biz_id = any ((select private.viewer_owner_biz_ids())::uuid[]) or (select public.is_super_admin()));
alter policy "Staff can view own bookings" on public.bookings
    using (staff_id = any ((select private.viewer_active_staff_ids())::uuid[]));

-- 4. Replaced by the lists; the drop fails if a policy still needs one of them.
drop function private.viewer_booked_branch(uuid);
drop function private.viewer_booked_staff(uuid);
drop function private.viewer_booked_service(uuid);

commit;
