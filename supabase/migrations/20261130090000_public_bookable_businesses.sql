-- Salon onboarding, package 3 («витрина и первая запись»): the public catalog shows a business only
-- when a client can really book it. Until now an approved business appeared on the home page, in
-- search, on the map and in the app right after approval, even with no branch, service or master,
-- and its page showed «Нет активных филиалов», zero counters and a «Позвонить» without a number.
--
-- business_is_bookable(biz) is the one rule every catalog list applies on the server (home, search,
-- map and nearby branches, GET /api/mobile/businesses) and the business page uses for its calm
-- «ещё готовится» state and the «Проверенный» badge. A business is bookable when it is approved and
--   * it has an active branch with working hours, and
--   * an active service is performed (service_staff.is_active) by an active master of the business
--     who has a schedule: a published week (explicit scheduling), a weekly/range rule still in force
--     or a dated rule from today on (legacy rules), or legacy working_hours.
-- The launch checklist (apps/web/src/lib/launchChecklist.ts) reads the same tables with the same
-- meaning of «has hours» and «has a schedule»; it is stricter (every branch, service and master), so
-- a business whose checklist is ready always passes this rule.
-- A business with an upcoming booking (not cancelled, not a no-show) always stays visible: its
-- clients must still find it even if the owner removed the last master's schedule.
--
-- SECURITY DEFINER: branch_working_hours, schedules and bookings are hidden from anon by RLS. The
-- functions return only a yes/no per approved business (the list of bookable approved businesses),
-- nothing the catalog does not already show.
begin;

set local lock_timeout = '5s';

create or replace function public.business_is_bookable(p_biz_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select exists (
        select 1
        from public.businesses b
        where b.id = p_biz_id
          and b.is_approved is true
          and (
              (
                  exists (
                      select 1
                      from public.branches br
                      where br.biz_id = b.id
                        and br.is_active is true
                        and exists (select 1 from public.branch_working_hours h where h.branch_id = br.id)
                  )
                  and exists (
                      select 1
                      from public.services s
                      join public.service_staff ss on ss.service_id = s.id and ss.is_active is true
                      join public.staff st on st.id = ss.staff_id and st.biz_id = b.id and st.is_active is true
                      where s.biz_id = b.id
                        and s.active is true
                        and (
                            exists (
                                select 1 from public.staff_schedule_versions v
                                where v.staff_id = st.id and v.biz_id = b.id and v.kind = 'week'
                            )
                            or exists (
                                select 1 from public.staff_schedule_rules r
                                where r.staff_id = st.id
                                  and r.biz_id = b.id
                                  and r.is_active is true
                                  and case
                                      when r.kind = 'date'
                                          then r.date_on >= (now() at time zone coalesce(nullif(b.tz, ''), 'Asia/Bishkek'))::date
                                      else r.date_to is null
                                          or r.date_to >= (now() at time zone coalesce(nullif(b.tz, ''), 'Asia/Bishkek'))::date
                                  end
                            )
                            or exists (
                                select 1 from public.working_hours w
                                where w.staff_id = st.id and w.biz_id = b.id
                            )
                        )
                  )
              )
              or exists (
                  select 1
                  from public.bookings bk
                  where bk.biz_id = b.id
                    and bk.start_at > now()
                    and bk.status not in ('cancelled', 'no_show')
              )
          )
    );
$$;

comment on function public.business_is_bookable(uuid) is
    'Salon onboarding package 3: an approved business a client can book (an active branch with hours and an active service performed by an active master with a schedule) or one with upcoming bookings. The public catalog shows only these.';

create or replace function public.public_bookable_business_ids()
returns uuid[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(b.id order by b.id), '{}'::uuid[])
    from public.businesses b
    where b.is_approved is true
      and public.business_is_bookable(b.id);
$$;

comment on function public.public_bookable_business_ids() is
    'The approved businesses the public catalog lists (business_is_bookable).';

revoke all on function public.business_is_bookable(uuid) from public;
revoke all on function public.public_bookable_business_ids() from public;
grant execute on function public.business_is_bookable(uuid) to anon, authenticated, service_role;
grant execute on function public.public_bookable_business_ids() to anon, authenticated, service_role;

commit;
