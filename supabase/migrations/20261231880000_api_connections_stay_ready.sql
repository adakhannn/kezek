-- The connections between the API server and the database stay ready (docs/BUGS.md B-105, 29 December 2026).
--
-- What was slow: PostgREST does not use a connection again after 30 idle seconds, it opens a new one, and a page asks up to ten questions at
-- once. So the first page after half a minute of silence, for a small service almost every visit, opened ten connections, and each of them
-- read the descriptions, the access rules and the indexes of the main tables anew. On the live site a question of such a page took 0.8-1.8 s
-- instead of 0.05. The sign-in service closes its connection after a minute too.
--
-- What changes: every 20 seconds, from 7 in the morning till midnight in Bishkek, the database calls GET /api/cron/api-connections of the
-- site, and the site asks ten small questions at once, so that all ten connections are used before they expire. The question,
-- public.api_connection_ready(), prepares a connection when it is new (PostgREST also replaces them by age, twice an hour) and does nothing
-- when it is not. The database cannot ask without the site: Supabase closes the local addresses of the machine to it.
--
-- Where Vault has no address of the site (local and CI databases) private.call_cron_endpoint calls nobody.
--
-- ORDER: after 20261231860000, whose lists it asks, and after the site that has the address (before it the timer gets 404).
-- Off at once: select cron.unschedule('kezek_api_connections');
-- Rollback: select cron.unschedule('kezek_api_connections'); drop function public.api_connection_ready();
-- Tests: scripts/test-api-connections-isolated.cjs.
begin;

create function public.api_connection_ready()
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_claims text := current_setting('request.jwt.claims', true);
begin
    if current_setting('kezek.connection_ready', true) = 'yes' then
        return 'kept';
    end if;

    -- An id no account has: the checks of who asks are prepared as for a signed-in person, and every answer below is empty.
    perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000000"}', true);
    -- Who asks, as every question of a page wants to know.
    perform public.user_lifecycle_access_allowed(), public.is_super_admin(),
        private.viewer_owner_biz_ids(), private.viewer_role_biz_ids(), private.viewer_owned_biz_ids(), private.viewer_staff_biz_ids(),
        private.viewer_active_staff_ids(), private.viewer_booked_branch_ids(), private.viewer_booked_staff_ids(), private.viewer_booked_service_ids();
    -- «Мои записи».
    perform 1
       from public.bookings b
       left join public.booking_services bs on bs.booking_id = b.id
       left join public.services s on s.id = bs.service_id
       left join public.staff m on m.id = b.staff_id
       left join public.branches br on br.id = b.branch_id
       left join public.businesses z on z.id = b.biz_id
       left join public.reviews r on r.booking_id = b.id
      where b.client_id = auth.uid() and b.start_at > now()
      order by b.start_at
      limit 1;
    -- The masters of a place with their services.
    perform 1
       from public.staff m
       left join public.profiles p on p.id = m.user_id
       left join public.service_staff l on l.staff_id = m.id
       left join public.services s on s.id = l.service_id
      where m.biz_id = auth.uid() and m.is_active
      limit 1;
    -- Whose cabinet it is.
    perform 1
       from public.user_roles ur
       join public.roles r on r.id = ur.role_id
       join public.businesses z on z.id = ur.biz_id
       left join public.user_current_business c on c.biz_id = z.id
       left join public.branch_admins a on a.user_id = ur.user_id
       left join public.business_sections x on x.biz_id = z.id
      where ur.user_id = auth.uid()
      limit 1;

    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform set_config('kezek.connection_ready', 'yes', false);
    return 'ready';
end;
$$;

comment on function public.api_connection_ready() is
    'Prepares a new connection of the API server for the questions of a page: reads nothing, answers «ready» once and «kept» after that. Asked by GET /api/cron/api-connections.';

revoke all on function public.api_connection_ready() from public, anon, authenticated;
grant execute on function public.api_connection_ready() to service_role;

-- A database without the extensions (the isolated suites) has no timers.
do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'cron') then
        perform cron.schedule('kezek_api_connections', '20 seconds',
            $job$select private.call_cron_endpoint('/api/cron/api-connections')
       where extract(hour from now() at time zone 'Asia/Bishkek') >= 7$job$);
    end if;
end;
$$;

commit;
