-- Super-admin analytics rework (CONTRACT «Super admin», 2026-12-13): the «Запуск» report, a funnel
-- aggregated in SQL, and privacy retention for the telemetry tables.
--
-- New (service role only; the web routes check is_super_admin before calling them):
--   * public.admin_launch_report(p_days integer) -> jsonb. Period 7 or 30 days ending today, by Bishkek day,
--     half-open [day 00:00, next day 00:00) in Asia/Bishkek. Live from the tables, no snapshots:
--       applications   business_registration_applications created in the period, by their current status
--                      (new/contacted = pending, approved, rejected);
--       clientAccounts auth.users created in the period, minus the team (staff accounts, business owners,
--                      super admins) and anonymous users;
--       bookings       created = bookings created in the period (holds excluded); online = made by the client
--                      (guest form: source 'guest'; signed-in client: its idempotency receipt is in the client's
--                      own 'user:' or 'reschedule:' namespace; walk-in queue: joined by the client in the app or
--                      on the site); staffMade = a walk-in ticket of the reception or a master, or a receipt of
--                      anyone else (reception, dashboard, master). Only the booking's earliest receipt counts: a
--                      reschedule adds a second receipt to the same booking. Older rows without a receipt are neither, so
--                      online + staffMade may be less than created. done / noShow = visits (start_at) in the
--                      period with status paid / no_show;
--       businesses     approved = businesses.is_approved; active = approved with a non-cancelled booking created
--                      or visited, or a shift line, in the last 7 days; quiet = approved with no booking and no
--                      shift line in the last 14 days (at most 50 listed, newest approval first; no contacts);
--       health         notification outbox rows stuck > 15 min and failed in 24 h (booking + shift outboxes),
--                      failed cron runs in 24 h, API 5xx in 24 h (api_request_metrics).
--   * public.admin_funnel_report(p_from date, p_to date, p_biz_id uuid, p_source text) -> jsonb. Distinct
--     sessions and events per funnel step over funnel_events, Bishkek day bounds, at most 366 days. Replaces the
--     route's unbounded row read (PostgREST max_rows cut it at 1000 rows).
-- Changed:
--   * public.cleanup_old_api_metrics(p_keep_days): successful rows after p_keep_days (as before), error rows
--     after 90 days (were kept forever), ip_address and user_agent blanked after 30 days. Signature and ACL kept;
--     search_path pinned.
--   * funnel_events: at most one booking_success per booking (partial unique index). The website now records
--     it on the server when the booking is created; the browser beacon stays only for the staff desk.
-- One-off cleanup (privacy):
--   * analytics_events metadata keys userId / telegram_id removed (userId is copied into the empty client_id
--     column first);
--   * funnel_events.referrer cut to origin + path (query strings and fragments removed);
--   * api_request_metrics: addresses older than 30 days blanked, error rows older than 90 days deleted;
--   * duplicate booking_success rows of one booking removed (the earliest stays) before the unique index.
--
-- Rollback: drop function public.admin_launch_report(integer), public.admin_funnel_report(date, date, uuid, text);
-- drop index public.funnel_events_booking_success_once; restore cleanup_old_api_metrics from
-- 20261009110000_prod_baseline.sql and re-run its ACL lines from 20261110132000_privileged_maintenance_acl.sql.
-- The one-off cleanup is not reversible by design (removed keys, query strings, duplicates, blanked addresses).
begin;

set local lock_timeout = '5s';

-- ---------------------------------------------------------------- launch report
create function public.admin_launch_report(p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_tz constant text := 'Asia/Bishkek';
    v_now timestamptz := now();
    v_today date := (now() at time zone 'Asia/Bishkek')::date;
    v_from date;
    v_start timestamptz;
    v_end timestamptz;
    v_result jsonb;
begin
    if p_days is null or p_days not in (7, 30) then
        raise exception using errcode = '22023', message = 'ADMIN_LAUNCH_INVALID_PERIOD';
    end if;
    v_from := v_today - (p_days - 1);
    v_start := v_from::timestamp at time zone v_tz;
    v_end := (v_today + 1)::timestamp at time zone v_tz;

    with days as (
        select d::date as day from generate_series(v_from::timestamp, v_today::timestamp, interval '1 day') d
    ),
    team as (
        select s.user_id as id from public.staff s where s.user_id is not null
        union select b.owner_id from public.businesses b where b.owner_id is not null
        union select unnest(public.super_admin_user_ids())
    ),
    apps as (
        select (a.created_at at time zone v_tz)::date as day,
               case when a.status in ('new', 'contacted') then 'pending' else a.status end as status
          from public.business_registration_applications a
         where a.created_at >= v_start and a.created_at < v_end
    ),
    accounts as (
        select (u.created_at at time zone v_tz)::date as day
          from auth.users u
         where u.created_at >= v_start and u.created_at < v_end
           and u.is_anonymous is not true
           and not exists (select 1 from team t where t.id = u.id)
    ),
    created as (
        select b.id, (b.created_at at time zone v_tz)::date as day, b.source, b.client_id
          from public.bookings b
         where b.created_at >= v_start and b.created_at < v_end and b.status <> 'hold'
    ),
    created_kind as (
        -- One row per booking: a rescheduled booking holds a second receipt (the reschedule) on the same id,
        -- so only the earliest receipt, the one that created the booking, says who made it.
        select c.day,
               coalesce(c.source = 'guest'
                or w.origin in ('client_app', 'client_web')
                or (c.client_id is not null and r.caller_hash in (
                    encode(sha256(convert_to('user:' || c.client_id::text, 'UTF8')), 'hex'),
                    encode(sha256(convert_to('reschedule:' || c.client_id::text, 'UTF8')), 'hex'))), false) as online,
               (coalesce(c.source = 'walk_in', false) or w.origin is not null or r.caller_hash is not null) as has_origin
          from created c
          left join lateral (
                select q.caller_hash
                  from public.booking_creation_requests q
                 where q.booking_id = c.id
                 order by q.created_at, q.request_id
                 limit 1) r on true
          left join public.walk_in_queue_entries w on w.booking_id = c.id
    ),
    visits as (
        select (b.start_at at time zone v_tz)::date as day, b.status
          from public.bookings b
         where b.start_at >= v_start and b.start_at < v_end and b.status in ('paid', 'no_show')
    ),
    by_day as (
        select d.day,
               (select count(*) from apps a where a.day = d.day) as applications,
               (select count(*) from accounts a where a.day = d.day) as client_accounts,
               (select count(*) from created_kind k where k.day = d.day) as bookings_created,
               (select count(*) from created_kind k where k.day = d.day and k.online) as online,
               (select count(*) from created_kind k where k.day = d.day and not k.online and k.has_origin) as staff_made,
               (select count(*) from visits v where v.day = d.day and v.status = 'paid') as done,
               (select count(*) from visits v where v.day = d.day and v.status = 'no_show') as no_show
          from days d
    ),
    approved as (
        select b.id, b.name, b.slug, coalesce(a.reviewed_at, b.created_at) as approved_at
          from public.businesses b
          left join public.business_registration_applications a on a.id = b.source_application_id
         where b.is_approved is true
    ),
    activity as (
        select ap.id,
               exists (select 1 from public.bookings b
                        where b.biz_id = ap.id and b.status not in ('cancelled', 'hold')
                          and (b.created_at >= v_now - interval '7 days'
                               or (b.start_at >= v_now - interval '7 days' and b.start_at < v_now)))
               or exists (select 1 from public.staff_shifts s join public.staff_shift_items i on i.shift_id = s.id
                           where s.biz_id = ap.id and i.created_at >= v_now - interval '7 days') as active7,
               exists (select 1 from public.bookings b
                        where b.biz_id = ap.id and b.status <> 'hold'
                          and (b.created_at >= v_now - interval '14 days'
                               or (b.start_at >= v_now - interval '14 days' and b.start_at < v_now)))
               or exists (select 1 from public.staff_shifts s join public.staff_shift_items i on i.shift_id = s.id
                           where s.biz_id = ap.id and i.created_at >= v_now - interval '14 days') as active14
          from approved ap
    )
    select jsonb_build_object(
        'period', jsonb_build_object('from', v_from, 'to', v_today, 'tz', v_tz, 'days', p_days),
        'applications', jsonb_build_object(
            'total', (select count(*) from apps),
            'pending', (select count(*) from apps where status = 'pending'),
            'approved', (select count(*) from apps where status = 'approved'),
            'rejected', (select count(*) from apps where status = 'rejected')),
        'clientAccounts', (select count(*) from accounts),
        'bookings', jsonb_build_object(
            'created', (select count(*) from created_kind),
            'online', (select count(*) from created_kind where online),
            'staffMade', (select count(*) from created_kind where not online and has_origin),
            'done', (select count(*) from visits where status = 'paid'),
            'noShow', (select count(*) from visits where status = 'no_show')),
        'businesses', jsonb_build_object(
            'approved', (select count(*) from approved),
            'active', (select count(*) from activity where active7),
            'quietTotal', (select count(*) from activity where not active14),
            'quiet', coalesce((
                select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'slug', q.slug, 'approvedAt', q.approved_at)
                                 order by q.approved_at desc nulls last, q.id)
                  from (select ap.id, ap.name, ap.slug, ap.approved_at
                          from approved ap join activity ac on ac.id = ap.id
                         where not ac.active14
                         order by ap.approved_at desc nulls last, ap.id
                         limit 50) q), '[]'::jsonb)),
        'byDay', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'date', d.day, 'applications', d.applications, 'clientAccounts', d.client_accounts,
                       'bookingsCreated', d.bookings_created, 'online', d.online, 'staffMade', d.staff_made,
                       'done', d.done, 'noShow', d.no_show) order by d.day)
              from by_day d), '[]'::jsonb),
        'health', jsonb_build_object(
            'outboxStuck',
                (select count(*) from public.booking_notification_outbox o
                  where o.attempts < 8 and o.created_at >= v_now - interval '30 days'
                    and o.available_at <= v_now - interval '15 minutes'
                    and (o.status = 'pending' or (o.status = 'processing' and o.lease_until <= v_now)))
              + (select count(*) from public.shift_notification_outbox o
                  where o.next_attempt_at <= v_now - interval '15 minutes'
                    and (o.status = 'pending' or (o.status = 'processing' and o.lease_expires_at < v_now))),
            'outboxFailed24h',
                (select count(*) from public.booking_notification_outbox o
                  where o.status = 'failed' and o.completed_at >= v_now - interval '24 hours')
              + (select count(*) from public.shift_notification_outbox o
                  where o.status = 'failed' and o.updated_at >= v_now - interval '24 hours'),
            'cronFailed24h',
                (select count(*) from public.cron_executions c
                  where c.outcome = 'failed' and c.completed_at >= v_now - interval '24 hours'),
            'api5xx24h',
                (select count(*) from public.api_request_metrics m
                  where m.status_code >= 500 and m.created_at >= v_now - interval '24 hours'))
    ) into v_result;

    return v_result;
end;
$$;

revoke all on function public.admin_launch_report(integer) from public, anon, authenticated;
grant execute on function public.admin_launch_report(integer) to service_role;
comment on function public.admin_launch_report(integer) is
 'Super-admin «Запуск» report for the last 7 or 30 Bishkek days (applications, client accounts, bookings, visits, active and quiet businesses, health). Service role only; the route checks is_super_admin.';

-- ---------------------------------------------------------------- funnel report
create function public.admin_funnel_report(p_from date, p_to date, p_biz_id uuid default null, p_source text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_tz constant text := 'Asia/Bishkek';
    v_start timestamptz;
    v_end timestamptz;
    v_result jsonb;
begin
    if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 365 then
        raise exception using errcode = '22023', message = 'ADMIN_FUNNEL_INVALID_PERIOD';
    end if;
    if p_source is not null and p_source not in ('public', 'quickdesk') then
        raise exception using errcode = '22023', message = 'ADMIN_FUNNEL_INVALID_SOURCE';
    end if;
    v_start := p_from::timestamp at time zone v_tz;
    v_end := (p_to + 1)::timestamp at time zone v_tz;

    with events as (
        select e.event_type, e.session_id
          from public.funnel_events e
         where e.created_at >= v_start and e.created_at < v_end
           and (p_biz_id is null or e.biz_id = p_biz_id)
           and (p_source is null or e.source = p_source)
    ),
    steps(step, position) as (
        values ('business_view', 1), ('branch_select', 2), ('service_select', 3),
               ('staff_select', 4), ('slot_select', 5), ('booking_success', 6)
    )
    select jsonb_build_object(
        'period', jsonb_build_object('from', p_from, 'to', p_to, 'tz', v_tz),
        'totalEvents', (select count(*) from events),
        'steps', (select jsonb_agg(jsonb_build_object(
                         'step', s.step,
                         'sessions', (select count(distinct e.session_id) from events e where e.event_type = s.step),
                         'events', (select count(*) from events e where e.event_type = s.step))
                         order by s.position)
                    from steps s)
    ) into v_result;

    return v_result;
end;
$$;

revoke all on function public.admin_funnel_report(date, date, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_funnel_report(date, date, uuid, text) to service_role;
comment on function public.admin_funnel_report(date, date, uuid, text) is
 'Booking funnel (funnel_events) per step: distinct sessions and events, Bishkek day bounds, at most 366 days. Service role only; the route checks is_super_admin.';

-- ---------------------------------------------------------------- api_request_metrics retention
create or replace function public.cleanup_old_api_metrics(p_keep_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_now timestamptz := now();
    v_keep integer := greatest(coalesce(p_keep_days, 30), 1);
    v_deleted integer := 0;
    v_count integer;
begin
    -- Successful requests: after p_keep_days.
    delete from public.api_request_metrics
     where created_at < v_now - make_interval(days => v_keep) and status_code < 400;
    get diagnostics v_count = row_count;
    v_deleted := v_deleted + v_count;

    -- Errors: after 90 days (they used to be kept forever, with the caller's address).
    delete from public.api_request_metrics
     where created_at < v_now - interval '90 days' and status_code >= 400;
    get diagnostics v_count = row_count;
    v_deleted := v_deleted + v_count;

    -- Addresses and browsers are kept for a month at most.
    update public.api_request_metrics
       set ip_address = null, user_agent = null
     where created_at < v_now - interval '30 days'
       and (ip_address is not null or user_agent is not null);

    return v_deleted;
end;
$$;

revoke all on function public.cleanup_old_api_metrics(integer) from public, anon, authenticated;
grant execute on function public.cleanup_old_api_metrics(integer) to service_role;
comment on function public.cleanup_old_api_metrics(integer) is
 'Retention of api_request_metrics: successful rows after p_keep_days, errors after 90 days, ip_address/user_agent blanked after 30 days. Returns the number of deleted rows.';

-- ---------------------------------------------------------------- one-off privacy cleanup
update public.analytics_events
   set client_id = (metadata ->> 'userId')::uuid
 where client_id is null
   and metadata ? 'userId'
   and (metadata ->> 'userId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

update public.analytics_events
   set metadata = metadata - 'userId' - 'telegram_id'
 where metadata ?| array['userId', 'telegram_id'];

update public.funnel_events
   set referrer = left(split_part(split_part(referrer, '#', 1), '?', 1), 256)
 where referrer ~ '[?#]';

update public.api_request_metrics
   set ip_address = null, user_agent = null
 where created_at < now() - interval '30 days'
   and (ip_address is not null or user_agent is not null);

delete from public.api_request_metrics
 where created_at < now() - interval '90 days' and status_code >= 400;

-- ---------------------------------------------------------------- one booking_success per booking
delete from public.funnel_events e
 using public.funnel_events keep
 where e.event_type = 'booking_success' and keep.event_type = 'booking_success'
   and e.booking_id is not null and keep.booking_id = e.booking_id
   and (keep.created_at, keep.id) < (e.created_at, e.id);

create unique index funnel_events_booking_success_once
    on public.funnel_events (booking_id)
 where event_type = 'booking_success' and booking_id is not null;

commit;
