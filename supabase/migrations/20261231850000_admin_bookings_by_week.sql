-- «Записи по неделям» of the admin tab «Запуск» (docs/analytics/ADMIN_LAUNCH.md): who really keeps the bookings in
-- Kelchi. For every approved business, the visits of each week, Monday to Sunday by the Bishkek day of the visit
-- (start_at): total, and online = made by the client (bookings.created_via, as in admin_launch_report). Cancelled
-- bookings and holds are left out; a visit nobody came to is counted, it was in the calendar. The last week of the
-- answer is the current one: it holds what is already booked till Sunday.
--
-- New, read only, service role only (the route checks the super admin): public.admin_bookings_by_week(p_weeks) -> jsonb
--   { tz, weeks: [monday, ...oldest first], businesses: [{ id, name, slug, inCatalog, weeks: [{ total, online }, ...] }] }
--
-- ORDER: before the site that calls it; without the function the page shows its other numbers and says that this table
-- was not read. Needs businesses.in_catalog (20261231840000).
-- Rollback: drop function public.admin_bookings_by_week(integer);
-- Tests: scripts/test-admin-launch-isolated.cjs.
begin;

set local lock_timeout = '5s';

create or replace function public.admin_bookings_by_week(p_weeks integer default 6)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_tz constant text := 'Asia/Bishkek';
    v_this_monday date := date_trunc('week', now() at time zone 'Asia/Bishkek')::date;
    v_from date;
    v_result jsonb;
begin
    if p_weeks is null or p_weeks not between 2 and 12 then
        raise exception using errcode = '22023', message = 'ADMIN_WEEKS_INVALID_PERIOD';
    end if;
    v_from := v_this_monday - 7 * (p_weeks - 1);

    with weeks as (
        select n, v_from + 7 * n as monday from generate_series(0, p_weeks - 1) as n
    ),
    visits as (
        select b.biz_id,
               ((b.start_at at time zone v_tz)::date - v_from) / 7 as n,
               count(*) as total,
               count(*) filter (where b.created_via = 'online') as online
          from public.bookings b
         where b.start_at >= v_from::timestamp at time zone v_tz
           and b.start_at < (v_this_monday + 7)::timestamp at time zone v_tz
           and b.status not in ('cancelled', 'hold')
         group by 1, 2
    )
    select jsonb_build_object(
        'tz', v_tz,
        'weeks', (select jsonb_agg(w.monday order by w.n) from weeks w),
        'businesses', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'id', p.id, 'name', p.name, 'slug', p.slug, 'inCatalog', p.in_catalog,
                       'weeks', (select jsonb_agg(jsonb_build_object('total', coalesce(v.total, 0), 'online', coalesce(v.online, 0)) order by w.n)
                                   from weeks w left join visits v on v.biz_id = p.id and v.n = w.n)) order by p.name, p.id)
              from public.businesses p
             where p.is_approved is true), '[]'::jsonb))
      into v_result;
    return v_result;
end;
$$;

comment on function public.admin_bookings_by_week(integer) is
    'Visits of each week (Bishkek, Monday to Sunday) by approved business, without cancelled ones and holds: total and made by the client. For the super admin.';

revoke all on function public.admin_bookings_by_week(integer) from public, anon, authenticated;
grant execute on function public.admin_bookings_by_week(integer) to service_role;

commit;
