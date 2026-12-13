-- bookings.created_via for older bookings, from signals that prove who made the booking, and the super-admin
-- «Запуск» report reading the same column as the owner «Отчёты» (both now count online / staff-made alike).
--
-- 1. Backfill, only rows where created_via is null (a set row is never touched). Precedence:
--    a. the booking's walk-in queue entry: origin client_app / client_web = online, reception / staff = staff
--       (walk_in_join writes the booking and its entry in one transaction; as in 20261229100000);
--    b. bookings.source = 'guest': online (written only by the public guest form, create_confirmed_booking);
--    c. the booking's creation receipt in booking_creation_requests (20261110101000 onwards), by the caller_hash
--       namespace, each used by one writer only:
--         'user:' || bookings.client_id    -> online: create_confirmed_booking for a signed-in client, which books
--                                             for its own caller (hold_slot / _hold_[complex_]slot_for_actor);
--         'internal:' || a known account   -> staff: create_internal_booking_request (cabinet, reception, master),
--                                             which calls create_internal_[complex_]booking.
--       A booking with receipts of both kinds stays null (cannot happen; guarded anyway).
--    Rejected, because they can misclassify or say nothing (checked on prod 13.12.2026):
--       'reschedule:' receipts - reschedule_booking_request on an existing booking; not who created it (the launch
--                                report counted an earliest one as online);
--       'guest:' receipts      - the guest secret is not stored, so such a hash cannot be told from the hash of an
--                                account that no longer exists; guest-form bookings are covered by source = 'guest';
--       source = 'walk_in' without a queue entry - the origin lives on the entry only;
--       funnel_events booking_success (public / quickdesk) - browser telemetry; the public beacon was
--                                unauthenticated and could name any booking;
--       analytics_events booking_created - source 'system' for every writer, no actor;
--       notification outbox, promotion / package uses, client notes - no creator recorded.
--    Everything else stays null («источник неизвестен»).
--    Row by row: the UPDATE fires the bookings row triggers. bookings_created_via (BEFORE UPDATE OF created_via)
--    keeps the old value unless kezek.booking_created_via = 'walk_in_entry', set below for this transaction as in
--    20261229100000. booking_notification_revision_guard keeps notification_revision (no status / time / staff /
--    branch / business / service change), so booking_notification_enqueue_trigger returns without enqueueing; the
--    analytics, review-request, rating, hold-release and walk-in status triggers are UPDATE OF other columns and do
--    not fire. bookings_branch_guard, check_explicit_schedule_booking and tenant_reference_guard re-check the row; a
--    row that fails (an old booking of a master who has since moved) keeps null with a warning instead of failing
--    the migration. Idempotent: a second run finds nothing to set.
-- 2. public.admin_launch_report(p_days): bookings online = created_via 'online', staffMade = created_via 'staff'
--    (was: the earliest idempotency receipt, source and walk-in entry, inferred in the report; a 'reschedule:' or
--    'guest:' earliest receipt was miscounted). Same signature, ACL and result shape.
--
-- Rollback: the backfilled values carry no marker. To undo, in one transaction set
-- kezek.booking_created_via = 'walk_in_entry' and `update public.bookings set created_via = null
-- where created_at < '<apply time>' and created_via is not null`, then re-run the backfill block of 20261229100000.
-- admin_launch_report: create or replace it with the body of 20261229110000_admin_launch_and_privacy.sql (ACL kept).
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Backfill
-- ---------------------------------------------------------------------------------------------------------------

-- The rows to set and the value each gets (also used by the rolled-back prod probe).
create or replace function private.bookings_created_via_backfill_rows()
returns table (booking_id uuid, via text)
language sql
stable
set search_path = pg_catalog, public
as $$
    with accounts as (
        select u.id from auth.users u
        union select s.user_id from public.staff s where s.user_id is not null
        union select ur.user_id from public.user_roles ur where ur.user_id is not null
        union select z.owner_id from public.businesses z where z.owner_id is not null
        union select p.id from public.profiles p
    ), internal_hash as (
        select encode(sha256(convert_to('internal:' || a.id::text, 'UTF8')), 'hex') as hash from accounts a
    ), receipt_kind as (
        select q.booking_id,
               bool_or(b.client_id is not null
                       and q.caller_hash = encode(sha256(convert_to('user:' || b.client_id::text, 'UTF8')), 'hex')) as online,
               bool_or(q.caller_hash in (select h.hash from internal_hash h)) as staff
          from public.booking_creation_requests q
          join public.bookings b on b.id = q.booking_id
         where b.created_via is null
         group by q.booking_id
    ), classified as (
        select b.id,
               case
                   when e.origin in ('client_app', 'client_web') then 'online'
                   when e.origin is not null then 'staff'
                   when b.source = 'guest' then 'online'
                   when rk.online and not rk.staff then 'online'
                   when rk.staff and not rk.online then 'staff'
               end as via
          from public.bookings b
          left join public.walk_in_queue_entries e on e.booking_id = b.id
          left join receipt_kind rk on rk.booking_id = b.id
         where b.created_via is null
    )
    select c.id, c.via from classified c where c.via is not null;
$$;
revoke all on function private.bookings_created_via_backfill_rows() from public, anon, authenticated;

do $$
declare
    r record;
    v_set integer := 0;
    v_skipped integer := 0;
begin
    perform set_config('kezek.booking_created_via', 'walk_in_entry', true);
    for r in select * from private.bookings_created_via_backfill_rows() loop
        begin
            update public.bookings set created_via = r.via where id = r.booking_id and created_via is null;
            v_set := v_set + 1;
        exception when others then
            v_skipped := v_skipped + 1;
            raise warning 'created_via backfill skipped booking %: %', r.booking_id, sqlstate;
        end;
    end loop;
    perform set_config('kezek.booking_created_via', '', true);
    raise notice 'created_via backfill: % set, % skipped', v_set, v_skipped;
end
$$;

drop function private.bookings_created_via_backfill_rows();

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The «Запуск» report reads created_via
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.admin_launch_report(p_days integer)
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
    created_kind as (
        -- Who made the booking: bookings.created_via (20261229100000, backfilled by 20261229130000), as the owner
        -- «Отчёты». Null (an older booking whose origin cannot be proven) counts in created only.
        select (b.created_at at time zone v_tz)::date as day, b.created_via
          from public.bookings b
         where b.created_at >= v_start and b.created_at < v_end and b.status <> 'hold'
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
               (select count(*) from created_kind k where k.day = d.day and k.created_via = 'online') as online,
               (select count(*) from created_kind k where k.day = d.day and k.created_via = 'staff') as staff_made,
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
            'online', (select count(*) from created_kind where created_via = 'online'),
            'staffMade', (select count(*) from created_kind where created_via = 'staff'),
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
 'Super-admin «Запуск» report for the last 7 or 30 Bishkek days (applications, client accounts, bookings with online / staff-made from bookings.created_via, visits, active and quiet businesses, health). Service role only; the route checks is_super_admin.';

commit;
