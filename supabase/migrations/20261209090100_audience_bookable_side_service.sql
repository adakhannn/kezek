-- «Для кого», review of 20261209090000_audience_split (docs/AUDIENCE_SPLIT.md): the catalog list for one
-- side must not show a salon where that side cannot really book.
--
-- public_bookable_business_ids_for(p_audience) required only *some active service* for the side, while
-- business_is_bookable (20261130090000) requires an active service performed by an active master with a
-- schedule, and the two were not tied. A unisex salon whose only men's service has no master was listed
-- for men, and their booking dead-ended at the master step.
--
-- A business is now listed for side X when it is bookable (public_bookable_business_ids) and
--   * an active service whose effective audience (the salon's unless it is `all`, else the service's) is
--     X or `all` is performed (service_staff.is_active) by an active master of the business who has a
--     schedule: the very condition of business_is_bookable, applied to that service; or
--   * it has an upcoming booking (not cancelled, not a no-show) of such a service, single
--     (bookings.service_id) or complex (booking_services): a salon kept visible only by its bookings stays
--     findable for the side its clients booked, and only for that side.
-- NULL still answers public_bookable_business_ids(); other values raise 22023 INVALID_AUDIENCE.
-- The bookable list is read once into a variable instead of per row.
--
-- Same signature, owner, SECURITY DEFINER and pinned search_path; grants restated. Rollback: re-run the
-- function part of 20261209090000_audience_split.sql. Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

create or replace function public.public_bookable_business_ids_for(p_audience text)
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_bookable uuid[];
begin
    v_bookable := public.public_bookable_business_ids();
    if p_audience is null then
        return v_bookable;
    end if;
    if p_audience not in ('women', 'men') then
        raise exception using errcode = '22023', message = 'INVALID_AUDIENCE';
    end if;
    return (
        select coalesce(array_agg(b.id order by b.id), '{}'::uuid[])
        from public.businesses b
        where b.id = any(v_bookable)
          and (
              exists (
                  select 1
                  from public.services s
                  join public.service_staff ss on ss.service_id = s.id and ss.is_active is true
                  join public.staff st on st.id = ss.staff_id and st.biz_id = b.id and st.is_active is true
                  where s.biz_id = b.id
                    and s.active is true
                    and (case when b.audience = 'all' then s.audience else b.audience end) in (p_audience, 'all')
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
              or exists (
                  select 1
                  from public.bookings bk
                  join public.services s on s.biz_id = b.id
                       and (s.id = bk.service_id
                            or exists (select 1 from public.booking_services bs where bs.booking_id = bk.id and bs.service_id = s.id))
                  where bk.biz_id = b.id
                    and bk.start_at > now()
                    and bk.status not in ('cancelled', 'no_show')
                    and (case when b.audience = 'all' then s.audience else b.audience end) in (p_audience, 'all')
              )
          )
    );
end;
$$;

comment on function public.public_bookable_business_ids_for(text) is
    'The catalog list for one side (women or men): bookable businesses where an active service for that side or for all is performed by an active master with a schedule, or with an upcoming booking of such a service. NULL = public_bookable_business_ids().';

revoke all on function public.public_bookable_business_ids_for(text) from public;
grant execute on function public.public_bookable_business_ids_for(text) to anon, authenticated, service_role;

commit;
