-- Cheaper crons: the forgotten-shift check stops reading the list of time zones, and the reminders are
-- queued by the database instead of a website call every 10 minutes.
--
-- 1. pg_catalog.pg_timezone_names reads every time zone file of the server on each use (0.2-0.3 s).
--    private.overdue_shift_work_due() (every 5 minutes) used it twice, claim_overdue_staff_shifts three
--    times. private.known_timezone_date() answers for Asia/Bishkek, the zone of every business so far,
--    without the list; another zone is still looked up in it, so the rule is the same: an exact name
--    from the list, anything else is a configuration error.
--
-- 2. kezek_booking_notifications called /api/cron/booking-notifications every 10 minutes even with empty
--    queues, only so that the worker would queue what is due by time. Each such call starts a sleeping
--    server: about 0.5 s of Vercel Active CPU, 144 times a day, a sixth of the Hobby limit. Now
--    kezek_booking_reminders queues the booking and review reminders in the database every 10 minutes,
--    and notification_work_due() sees them at the next even minute. The website is still called once an
--    hour without the check, at :00, for what depends on its settings: return reminders, supply
--    reminders (due from 18:00 and 10:00), the Sunday summary of days off (from 20:00) and pruning.
--    The worker keeps calling the same enqueue functions; they insert each reminder once.
--
-- Rollback: restore both functions from 20261231470000 and 20261125110000, then
--   select cron.unschedule('kezek_booking_reminders');
--   select cron.schedule('kezek_booking_notifications', '*/2 * * * *',
--     $job$select private.call_cron_endpoint('/api/cron/booking-notifications')
--           where extract(minute from now())::int % 10 = 0 or private.notification_work_due()$job$);
--   drop function private.known_timezone_date(timestamptz, text);
begin;

create or replace function private.known_timezone_date(p_at timestamptz, p_tz text)
returns date
language plpgsql
stable
set search_path = pg_catalog
as $$
declare v_tz text := coalesce(nullif(btrim(p_tz), ''), 'Asia/Bishkek');
begin
    if v_tz <> 'Asia/Bishkek' and not exists (select 1 from pg_catalog.pg_timezone_names where name = v_tz) then
        return null;
    end if;
    return (p_at at time zone v_tz)::date;
end;
$$;

revoke all on function private.known_timezone_date(timestamptz, text) from public, anon, authenticated;
comment on function private.known_timezone_date(timestamptz, text) is
    'The local date in a business time zone (empty = Asia/Bishkek); null when the zone is not in pg_timezone_names (20261231570000).';

create or replace function private.overdue_shift_work_due()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select exists (
        select 1 from public.staff_shifts sh
        join public.businesses b on b.id = sh.biz_id
        left join public.staff_shift_close_attempts a on a.shift_id = sh.id
        cross join lateral (select private.known_timezone_date(now(), b.tz) as today offset 0) z
        where sh.status = 'open'
          -- An unknown zone is work too: the worker reports it as a configuration error.
          and (z.today is null
               or (sh.shift_date < z.today
                   and (sh.reopened_at is null or sh.reopened_at <= now() - interval '12 hours')
                   and (a.shift_id is null or a.lease_until <= now()))));
$$;

create or replace function public.claim_overdue_staff_shifts(p_claim_token uuid, p_limit integer default 25, p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set statement_timeout = '10s'
set lock_timeout = '2s'
as $$
declare v_ids uuid[]; v_rows jsonb; v_more boolean; v_configuration_errors jsonb;
begin
    if p_claim_token is null or p_now is null or p_limit not between 1 and 100 then raise exception using errcode='22023',message='CLOSE_BATCH_INVALID'; end if;
    -- Old failures rotate behind never-attempted work; the lease prevents two
    -- schedulers claiming the same shift after the short row-lock transaction ends.
    -- A shift a manager reopened is left to them for 12 hours (R25-03).
    select coalesce(array_agg(id),'{}'::uuid[]) into v_ids from (
        select sh.id from public.staff_shifts sh join public.businesses b on b.id=sh.biz_id
        left join public.staff_shift_close_attempts a on a.shift_id=sh.id
        where sh.status='open' and sh.shift_date<private.known_timezone_date(p_now,b.tz)
            and (sh.reopened_at is null or sh.reopened_at<=p_now-interval '12 hours')
            and (a.shift_id is null or a.lease_until<=p_now)
        order by coalesce(a.attempted_at,'-infinity'::timestamptz),sh.shift_date,sh.id
        limit p_limit for update of sh skip locked
    ) selected;
    insert into public.staff_shift_close_attempts(shift_id,attempted_at,lease_until,claim_token)
        select unnest(v_ids),p_now,p_now+interval '5 minutes',p_claim_token
        on conflict(shift_id) do update set attempted_at=excluded.attempted_at,lease_until=excluded.lease_until,claim_token=excluded.claim_token;
    select coalesce(jsonb_agg(public.read_staff_shift_close_snapshot(sh.biz_id,sh.staff_id,sh.id) order by sh.shift_date,sh.id),'[]'::jsonb)
        into v_rows from public.staff_shifts sh where sh.id=any(v_ids);
    select exists(select 1 from public.staff_shifts sh join public.businesses b on b.id=sh.biz_id
        where sh.status='open' and sh.shift_date<private.known_timezone_date(p_now,b.tz)
        and (sh.reopened_at is null or sh.reopened_at<=p_now-interval '12 hours')
        and not(sh.id=any(v_ids))) into v_more;
    select coalesce(jsonb_agg(message),'[]'::jsonb) into v_configuration_errors from (
        select distinct b.id::text||': invalid_business_timezone' as message from public.businesses b join public.staff_shifts sh on sh.biz_id=b.id
        where sh.status='open' and private.known_timezone_date(p_now,b.tz) is null limit 25
    ) invalid;
    v_more:=v_more or jsonb_array_length(v_configuration_errors)>0;
    return jsonb_build_object('rows',v_rows,'hasMore',v_more,'configurationErrors',v_configuration_errors);
end;
$$;

-- Privileges are unchanged by CREATE OR REPLACE; restated for a reader of this file.
revoke all on function private.overdue_shift_work_due() from public, anon, authenticated;
revoke all on function public.claim_overdue_staff_shifts(uuid,integer,timestamptz) from public, anon, authenticated;
grant execute on function public.claim_overdue_staff_shifts(uuid,integer,timestamptz) to service_role;

do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'cron') then
        perform cron.schedule('kezek_booking_reminders', '1-59/10 * * * *',
            $job$select public.enqueue_booking_reminders(200), public.enqueue_review_reminders(200)$job$);
        perform cron.schedule('kezek_booking_notifications', '*/2 * * * *',
            $job$select private.call_cron_endpoint('/api/cron/booking-notifications')
                  where extract(minute from now())::int = 0 or private.notification_work_due()$job$);
    end if;
end;
$$;

commit;
